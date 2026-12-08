const DEFAULTS = { enabled: true, allSites: false, youtube: true, phishing: true, blockTabs: true, scamAds: true, sites: ['onlyflix.to'] };
const $ = (id) => document.getElementById(id);

const KINDS = {
  popup_tab:    '🗙 Pop-up tabs closed',
  window_open:  '🪟 Pop-up windows blocked',
  redirect:     '↩️ Redirects stopped',
  fake_click:   '🔗 Hidden link clicks blocked',
  overlay:      '👻 Invisible overlays removed',
  notification: '🔔 Notification prompts blocked',
  yt_removed:   '▶️ YouTube ads removed',
  yt_skipped:   '⏭️ YouTube ads skipped',
  fake_alert:   '📢 Fake notification ads removed',
  yt_warning:   '⚠️ YouTube ad-block warnings removed',
  nepal_bank_blocked: '🏦 Fake Nepal bank/wallet sites blocked',
  phish_blocked:    '🎣 Phishing sites blocked',
  phish_password:   '🔑 Unsafe password fields flagged',
  phish_link:       '🪤 Disguised links caught',
  malware_download: '🦠 Dangerous downloads stopped',
};

function siteOf(host) {
  const p = host.replace(/^www\./, '').split('.');
  if (p.length <= 2) return p.join('.');
  const tld = p[p.length - 1], sld = p[p.length - 2];
  if (tld.length === 2 && ['co', 'com', 'net', 'org', 'gov', 'edu', 'ac'].includes(sld)) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}

const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
};

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const s = await chrome.storage.local.get(DEFAULTS);
  let site = null;
  try {
    const u = new URL(tab.url);
    if (/^https?:$/.test(u.protocol)) site = siteOf(u.hostname);
  } catch {}

  $('site').textContent = site || 'Not a web page';

  // Nepal banking: verified-official badge, or a warning if the site imitates a bank
  if (site) {
    const host = new URL(tab.url).hostname;
    const official = PhishCore.nepalOfficial(host);
    const v = PhishCore.check(tab.url);
    const badge = $('bankBadge');
    if (official) {
      badge.hidden = false;
      badge.style.cssText += ';background:#e6f4ea;color:#137333';
      badge.textContent = `✅ Verified official ${official} website`;
    } else if (v.nepal && v.score >= 60) {
      badge.hidden = false;
      badge.style.cssText += ';background:#fce8e6;color:#b3261e';
      badge.textContent = `⚠️ NOT the real ${v.nepal} website`;
    }
  }
  $('enabled').checked = s.enabled;
  $('allSites').checked = s.allSites;
  $('youtube').checked = s.youtube;
  $('phishing').checked = s.phishing;
  $('blockTabs').checked = s.blockTabs;
  $('scamAds').checked = s.scamAds;
  $('protect').checked = !!site && s.sites.includes(site);
  $('protect').disabled = !site;

  const key = `stats_${tab.id}`;

  async function render() {
    const st = (await chrome.storage.session.get(key))[key] || { counts: {}, log: [] };
    const { totals = {} } = await chrome.storage.local.get('totals');

    $('total').textContent = Object.values(st.counts).reduce((a, b) => a + b, 0);
    $('allTime').textContent = Object.values(totals).reduce((a, b) => a + b, 0);

    const stats = $('stats');
    stats.replaceChildren();
    for (const [kind, label] of Object.entries(KINDS)) {
      const n = st.counts[kind] || 0;
      stats.append(el('span', null, label), el('span', n ? '' : 'zero', n));
    }

    const log = $('log');
    log.replaceChildren();
    if (!st.log.length) log.append(el('li', 'empty', 'Nothing blocked yet on this tab.'));
    for (const item of st.log) {
      const li = el('li');
      li.append(el('span', 't', ago(item.t)), el('div', null, KINDS[item.kind] || item.kind));
      if (item.detail) li.append(el('div', 'd', item.detail));
      log.append(li);
    }
  }
  await render();
  renderFeed();
  chrome.storage.onChanged.addListener(render); // live update while the popup is open

  async function renderFeed() {
    const { phishFeedInfo: f } = await chrome.storage.local.get('phishFeedInfo');
    $('feed').textContent = f
      ? `${f.total.toLocaleString()} known bad sites · updated ${ago(f.updated)}`
      : 'Threat list not downloaded yet';
  }
  $('refreshFeed').onclick = async () => {
    $('feed').textContent = 'Updating…';
    await chrome.runtime.sendMessage({ type: 'phishRefresh' });
    renderFeed();
  };

  const changed = () => { $('reload').style.display = 'block'; };

  $('protect').onchange = async (e) => {
    const { sites } = await chrome.storage.local.get(DEFAULTS);
    const next = e.target.checked ? [...new Set([...sites, site])] : sites.filter((d) => d !== site);
    await chrome.storage.local.set({ sites: next });
    changed();
  };
  $('enabled').onchange = async (e) => { await chrome.storage.local.set({ enabled: e.target.checked }); changed(); };
  $('phishing').onchange = async (e) => { await chrome.storage.local.set({ phishing: e.target.checked }); changed(); };
  $('blockTabs').onchange = async (e) => { await chrome.storage.local.set({ blockTabs: e.target.checked }); changed(); };
  $('scamAds').onchange = async (e) => { await chrome.storage.local.set({ scamAds: e.target.checked }); changed(); };
  $('youtube').onchange = async (e) => { await chrome.storage.local.set({ youtube: e.target.checked }); changed(); };
  $('allSites').onchange = async (e) => { await chrome.storage.local.set({ allSites: e.target.checked }); changed(); };
  $('feedback').hidden = !FEEDBACK.formId; // shown once the Google Form is set up
  $('feedback').onclick = () => {
    const url = chrome.runtime.getURL('feedback.html') + (site ? `?url=${encodeURIComponent(tab.url)}` : '');
    chrome.tabs.create({ url });
    window.close();
  };
  $('reload').onclick = () => { chrome.tabs.reload(tab.id); window.close(); };
  $('reset').onclick = async () => {
    await chrome.storage.session.remove(key);
    chrome.action.setBadgeText({ tabId: tab.id, text: '' });
  };
})();
