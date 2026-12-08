const DEFAULTS = { enabled: true, allSites: false, youtube: true, phishing: true, blockTabs: true, scamAds: true, sites: ['onlyflix.to'] };
const YT_MATCHES = ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*'];
const WATCH_MS = 8000;

const getSettings = () => chrome.storage.local.get(DEFAULTS);

function siteOf(host) {
  const p = host.replace(/^www\./, '').split('.');
  if (p.length <= 2) return p.join('.');
  const tld = p[p.length - 1], sld = p[p.length - 2];
  if (tld.length === 2 && ['co', 'com', 'net', 'org', 'gov', 'edu', 'ac'].includes(sld)) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}

function hostOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname : null;
  } catch { return null; }
}

function isProtected(url, s) {
  const host = url && hostOf(url);
  if (!s.enabled || !host) return false;
  if (s.allSites) return true;
  const site = siteOf(host);
  return s.sites.some((d) => siteOf(d) === site);
}

// ---- Register the page shield for protected sites (runs before the site's scripts)
async function syncContentScripts() {
  const s = await getSettings();
  const old = await chrome.scripting.getRegisteredContentScripts().catch(() => []);
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: old.map((c) => c.id) }).catch(() => {});
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: [s.enabled && 'ads', s.enabled && s.youtube && 'youtube'].filter(Boolean),
    disableRulesetIds: [!s.enabled && 'ads', !(s.enabled && s.youtube) && 'youtube'].filter(Boolean),
  }).catch(() => {});
  if (!s.enabled) return;
  if (s.youtube) {
    const yt = { matches: YT_MATCHES, runAt: 'document_start', allFrames: true, persistAcrossSessions: true };
    await chrome.scripting.registerContentScripts([
      { id: 'yt-relay', js: ['relay.js'], ...yt },
      { id: 'youtube', js: ['youtube.js'], css: ['youtube.css'], world: 'MAIN', ...yt },
    ]);
  }
  const matches = s.allSites ? ['<all_urls>'] : s.sites.flatMap((d) => [`*://${d}/*`, `*://*.${d}/*`]);
  if (!matches.length) return;
  const common = { matches, runAt: 'document_start', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true };
  await chrome.scripting.registerContentScripts([{ id: 'relay', js: ['relay.js'], ...common }, {
    id: 'shield',
    js: s.blockTabs ? ['shield.js'] : ['allow-tabs.js', 'shield.js'],
    css: ['shield.css'],
    matches,
    runAt: 'document_start',
    allFrames: true,
    matchOriginAsFallback: true,
    world: 'MAIN',
    persistAcrossSessions: true,
  }]);
}
chrome.runtime.onInstalled.addListener(syncContentScripts);
chrome.runtime.onStartup.addListener(syncContentScripts);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.enabled || changes.allSites || changes.sites || changes.youtube || changes.blockTabs)) syncContentScripts();
});

// ---- The video player usually lives in an iframe on another domain: shield it too
chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId === 0 || !hostOf(d.url)) return;
  const s = await getSettings();
  if (s.allSites || isProtected(d.url, s)) return; // already covered by the registered script
  const tab = await chrome.tabs.get(d.tabId).catch(() => null);
  if (!tab || !isProtected(tab.url, s)) return;
  const target = { tabId: d.tabId, frameIds: [d.frameId] };
  chrome.scripting.executeScript({ target, files: ['relay.js'], injectImmediately: true }).catch(() => {});
  chrome.scripting.executeScript({
    target,
    files: s.blockTabs ? ['shield.js'] : ['allow-tabs.js', 'shield.js'],
    world: 'MAIN',
    injectImmediately: true,
  }).catch(() => {});
});

// ---- Close tabs/windows that a protected site opens to another domain
const watched = new Map(); // new tabId -> { srcSite, sourceTabId, until, adOnly }

// Betting / casino sites that pop-under ad networks open (1xBet, Melbet…). Pop-ups and
// tab redirects to these are blocked on every site, unless the user clicked a link to them.
const AD_LANDING = /(^|[.-])(1xbet|1x-bet|1xbit|melbet|22bet|mostbet|1win|betwinner|linebet|megapari|paripesa|betandyou|helabet|888starz|parimatch|4rabet|dafabet|betway|bet365|betano|stake|bcgame|bc-game|pin-up|pinup|vulkan|joycasino|jvspin|1xslots|starda)([.-]|$)/i;
const isAdLanding = (host) => !!host && (AD_LANDING.test(host) || !!remoteBetting?.test(host)); // remoteBetting: remote.js

// ---- Blocked-item stats: per tab (for the popup) and all-time totals
let queue = Promise.resolve();

function record(tabId, kind, detail) {
  if (tabId == null || tabId < 0) return;
  detail = (detail && hostOf(detail)) || detail || '';
  queue = queue.then(async () => {
    const key = `stats_${tabId}`;
    const st = (await chrome.storage.session.get(key))[key] || { counts: {}, log: [] };
    st.counts[kind] = (st.counts[kind] || 0) + 1;
    st.log.unshift({ t: Date.now(), kind, detail });
    st.log.length = Math.min(st.log.length, 30);
    const { totals = {} } = await chrome.storage.local.get('totals');
    totals[kind] = (totals[kind] || 0) + 1;
    await chrome.storage.session.set({ [key]: st });
    await chrome.storage.local.set({ totals });
    await updateBadge(tabId, st);
  }).catch(() => {});
}

async function updateBadge(tabId, st) {
  if (!st) {
    const key = `stats_${tabId}`;
    st = (await chrome.storage.session.get(key))[key];
  }
  const total = st ? Object.values(st.counts).reduce((a, b) => a + b, 0) : 0;
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#d93025' }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: total ? (total > 999 ? '999+' : String(total)) : '' }).catch(() => {});
}

// Sites the user just clicked a real link to, per tab: those navigations / new tabs are allowed.
const ALLOW_MS = 10000;
const allowed = new Map(); // tabId -> { sites: Set, until }
const userClicked = (tabId, host) => {
  const a = allowed.get(tabId);
  return !!a && Date.now() < a.until && a.sites.has(siteOf(host));
};

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!sender.tab) return;
  if (msg?.type === 'blocked') record(sender.tab.id, msg.kind, msg.detail);
  if (msg?.type === 'allowNav') {
    const sites = String(msg.hosts || '').split(',').filter(Boolean).map(siteOf);
    allowed.set(sender.tab.id, { sites: new Set(sites), until: Date.now() + ALLOW_MS });
  }
});

// Ad requests stopped by rules/ads.json (this event works for unpacked extensions).
chrome.declarativeNetRequest.onRuleMatchedDebug?.addListener((info) => {
  record(info.request.tabId, 'network', info.request.url);
});

function checkTab(tabId, url) {
  const w = watched.get(tabId);
  if (!w) return;
  if (Date.now() > w.until) { watched.delete(tabId); return; }
  const host = url && hostOf(url);
  if (!host) return; // about:blank etc. — wait for the real URL
  if (siteOf(host) === w.srcSite) return; // same site (e.g. you middle-clicked another movie)
  // On unprotected sites only betting/casino pop-ups are closed; keep watching through
  // the ad network's redirects until one shows up or the time runs out.
  if (w.adOnly && !isAdLanding(host)) return;
  watched.delete(tabId);
  if (userClicked(w.sourceTabId, host)) return; // the user clicked a link to this site
  chrome.tabs.remove(tabId).catch(() => {});
  chrome.tabs.update(w.sourceTabId, { active: true }).catch(() => {});
  chrome.tabs.get(w.sourceTabId)
    .then((t) => chrome.windows.update(t.windowId, { focused: true }))
    .catch(() => {});
  record(w.sourceTabId, 'popup_tab', url);
}

chrome.webNavigation.onCreatedNavigationTarget.addListener(async (d) => {
  const s = await getSettings();
  const src = await chrome.tabs.get(d.sourceTabId).catch(() => null);
  if (!s.enabled || !s.blockTabs || !src || !hostOf(src.url)) return;
  const adOnly = !isProtected(src.url, s);
  watched.set(d.tabId, { srcSite: siteOf(hostOf(src.url)), sourceTabId: d.sourceTabId, until: Date.now() + WATCH_MS, adOnly });
  checkTab(d.tabId, d.url);
});

// ---- Undo redirects of a protected tab to another site (e.g. a YouTube video or ad page).
// Typing a URL, bookmarks, reload and back/forward are always allowed.
const USER_TRANSITIONS = new Set(['typed', 'auto_bookmark', 'generated', 'keyword', 'reload', 'start_page', 'auto_toplevel']);

async function guardRedirect(d) {
  const key = `last_${d.tabId}`;
  const prev = (await chrome.storage.session.get(key))[key];
  const s = await getSettings();
  const host = hostOf(d.url);
  const userNav = USER_TRANSITIONS.has(d.transitionType) ||
    d.transitionQualifiers.some((q) => q === 'forward_back' || q === 'from_address_bar');
  const leaving = prev && host && !userNav && !userClicked(d.tabId, host) && siteOf(host) !== siteOf(hostOf(prev));
  // Protected sites: any redirect to another site. Every site: redirects to betting/casino ads.
  if (leaving && (isProtected(prev, s) || (s.enabled && s.blockTabs && isAdLanding(host) && !isAdLanding(hostOf(prev))))) {
    chrome.tabs.update(d.tabId, { url: prev }).catch(() => {});
    record(d.tabId, 'redirect', d.url);
    return;
  }
  if (host) await chrome.storage.session.set({ [key]: d.url });
}

chrome.webNavigation.onBeforeNavigate.addListener((d) => { if (d.frameId === 0) checkTab(d.tabId, d.url); });
chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId !== 0) return;
  updateBadge(d.tabId); // Brave clears tab badges on navigation
  checkTab(d.tabId, d.url);
  if (!watched.has(d.tabId)) guardRedirect(d);
});
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.url) checkTab(tabId, info.url); });
chrome.tabs.onRemoved.addListener((tabId) => {
  watched.delete(tabId);
  allowed.delete(tabId);
  chrome.storage.session.remove([`stats_${tabId}`, `last_${tabId}`]);
});

// ---- Phishing & malware protection
importScripts('phish-core.js', 'phish.js', 'remote.js');
