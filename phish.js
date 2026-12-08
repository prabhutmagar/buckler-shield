// Phishing & malware protection (loaded by background.js via importScripts).
// Uses getSettings(), record(), hostOf() from background.js and PhishCore from phish-core.js.

const FEEDS = [
  { name: 'OpenPhish', url: 'https://openphish.com/feed.txt', type: 'urls' },
  { name: 'URLhaus', url: 'https://urlhaus.abuse.ch/downloads/text_online/', type: 'urls' },
  { name: 'Phishing.Database', url: 'https://raw.githubusercontent.com/Phishing-Database/Phishing.Database/master/phishing-domains-ACTIVE.txt', type: 'hosts' },
];
// Shared platforms where anyone can publish: only block the exact listed address, never the whole site.
const SHARED_HOSTS = new Set([
  'sites.google.com', 'docs.google.com', 'drive.google.com', 'forms.gle', 'storage.googleapis.com',
  'firebasestorage.googleapis.com', 'telegra.ph', 'dropbox.com', 'www.dropbox.com', 'onedrive.live.com',
  '1drv.ms', 'forms.office.com', 'github.com', 'raw.githubusercontent.com', 'gist.github.com',
  'bit.ly', 't.co', 'tinyurl.com', 'linktr.ee', 'ipfs.io', 'cloudflare-ipfs.com', 'paste.page',
  'notion.so', 'canva.com', 'www.canva.com', 'figma.com', 'www.figma.com', 'discord.com', 'cdn.discordapp.com',
]);
const REFRESH_MIN = 6 * 60;
const WARN_SCORE = 60;

let feedHosts = null; // Set of hosts
let feedUrls = null;  // Set of exact URLs (for shared hosts)
let feedLoading = null;

const stripUrl = (url) => { try { const u = new URL(url); return (u.host + u.pathname).replace(/\/$/, '').toLowerCase(); } catch { return null; } };

async function refreshFeeds() {
  const hosts = new Set(), urls = new Set();
  const status = {};
  for (const f of FEEDS) {
    try {
      const res = await fetch(f.url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const lines = (await res.text()).split('\n');
      let n = 0;
      for (let line of lines) {
        line = line.trim();
        if (!line || line.startsWith('#')) continue;
        if (f.type === 'hosts') { hosts.add(line.toLowerCase()); n++; continue; }
        let u; try { u = new URL(line); } catch { continue; }
        const h = u.hostname.toLowerCase();
        if (SHARED_HOSTS.has(h)) urls.add(stripUrl(line)); else hosts.add(h);
        n++;
      }
      status[f.name] = n;
    } catch (e) {
      status[f.name] = `failed (${e.message})`;
    }
  }
  if (!hosts.size && !urls.size) return; // keep the old list if every download failed
  for (const h of SHARED_HOSTS) hosts.delete(h);
  feedHosts = hosts; feedUrls = urls;
  await chrome.storage.local.set({
    phishHosts: [...hosts].join('\n'),
    phishUrls: [...urls].join('\n'),
    phishFeedInfo: { updated: Date.now(), status, total: hosts.size + urls.size },
  });
}

async function loadFeeds() {
  if (feedHosts) return;
  if (!feedLoading) {
    feedLoading = (async () => {
      const { phishHosts = '', phishUrls = '' } = await chrome.storage.local.get(['phishHosts', 'phishUrls']);
      feedHosts = new Set(phishHosts ? phishHosts.split('\n') : []);
      feedUrls = new Set(phishUrls ? phishUrls.split('\n') : []);
    })();
  }
  await feedLoading;
}

async function feedMatch(url) {
  await loadFeeds();
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  if (feedUrls.has(stripUrl(url))) return true;
  if (SHARED_HOSTS.has(host)) return false;
  // The host itself or any parent up to the registrable domain (login.evil.xyz → evil.xyz)
  const site = PhishCore.siteOf(host);
  for (let h = host; h && h.length >= site.length; h = h.slice(h.indexOf('.') + 1)) {
    if (feedHosts.has(h)) return true;
    if (!h.includes('.')) break;
  }
  return false;
}

async function isAllowed(host) {
  const { phishTrusted = [] } = await chrome.storage.local.get('phishTrusted');
  const { phishAllowOnce = [] } = await chrome.storage.session.get('phishAllowOnce');
  return phishTrusted.includes(host) || phishAllowOnce.includes(host);
}

// Full verdict for a URL: heuristics + threat feeds.
async function verdict(url) {
  const host = hostOf(url);
  if (!host || PhishCore.isPrivate(host)) return null;
  const v = PhishCore.check(url); // also flags fake bank pages on sites.google.com etc.
  if (!v.nepal && await isAllowed(host)) return null;
  if (!PhishCore.isOfficial(PhishCore.siteOf(host)) && await feedMatch(url)) {
    v.score += 100;
    v.reasons.unshift('This address is on a public list of known phishing or malware sites.');
  }
  return v.score >= WARN_SCORE ? v : null;
}

// ---- Warning page before a dangerous site loads
chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
  if (d.frameId !== 0 || !hostOf(d.url)) return;
  const s = await getSettings();
  if (!s.enabled || !s.phishing) return;
  const v = await verdict(d.url);
  if (!v) return;
  const page = chrome.runtime.getURL('warning.html') +
    `?u=${encodeURIComponent(d.url)}&r=${encodeURIComponent(JSON.stringify(v.reasons))}` +
    (v.nepal ? `&bank=${encodeURIComponent(v.nepal)}&real=${encodeURIComponent(PhishCore.nepalDomainOf(v.nepal) || '')}` : '');
  chrome.tabs.update(d.tabId, { url: page }).catch(() => {});
  record(d.tabId, v.nepal ? 'nepal_bank_blocked' : 'phish_blocked', d.url);
});

// Fake Nepal bank / wallet apps (e.g. "eSewa_update.apk" from a random site)
const APP_FILE = /\.(apk|xapk|apks|exe|msi|scr|bat|dmg|pkg)$/i;
function fakeBankApp(url, filename) {
  const name = (filename || '').split(/[\\/]/).pop();
  const host = hostOf(url);
  if (!APP_FILE.test(name) && !APP_FILE.test(new URL(url).pathname)) return null;
  if (host && (PhishCore.nepalOfficial(host) || /(^|\.)play\.google\.com$|(^|\.)apps\.apple\.com$/.test(host))) return null;
  return PhishCore.nepalMention(name) || PhishCore.nepalMention(decodeURIComponent(new URL(url).pathname));
}

async function blockDownload(item, title, message, kind, url) {
  chrome.downloads.cancel(item.id).catch(() => {});
  chrome.downloads.erase({ id: item.id }).catch(() => {});
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) record(tab.id, kind, url);
  chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon128.png', title, message });
}

chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.filename?.current) return;
  const s = await getSettings();
  if (!s.enabled || !s.phishing) return;
  const [item] = await chrome.downloads.search({ id: delta.id });
  if (!item) return;
  const url = item.finalUrl || item.url;
  const bank = fakeBankApp(url, delta.filename.current);
  if (bank) blockDownload(item, `Fake ${bank} app blocked`,
    `This app file doesn't come from ${bank}'s official site. Install ${bank} only from Google Play, the App Store or ${PhishCore.nepalDomainOf(bank) || 'its official website'}.`,
    'malware_download', url);
});

// ---- Cancel downloads from dangerous addresses
chrome.downloads.onCreated.addListener(async (item) => {
  const s = await getSettings();
  if (!s.enabled || !s.phishing) return;
  const url = item.finalUrl || item.url;
  const v = (await verdict(url)) || (item.referrer && await verdict(item.referrer));
  if (!v) return;
  blockDownload(item, 'Dangerous download blocked',
    `Buckler Shield stopped a download from ${hostOf(url) || 'an unsafe site'}. ${v.reasons[0]}`, 'malware_download', url);
});

// ---- Messages from warning.html and guard.js
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === 'phishAllow' && msg.host) {
    (async () => {
      if (msg.always) {
        const { phishTrusted = [] } = await chrome.storage.local.get('phishTrusted');
        await chrome.storage.local.set({ phishTrusted: [...new Set([...phishTrusted, msg.host])] });
      } else {
        const { phishAllowOnce = [] } = await chrome.storage.session.get('phishAllowOnce');
        await chrome.storage.session.set({ phishAllowOnce: [...new Set([...phishAllowOnce, msg.host])] });
      }
      reply({ ok: true });
    })();
    return true;
  }
  if (msg?.type === 'phishRefresh') {
    Promise.all([refreshFeeds(), refreshRemoteRules()]).then(() => chrome.storage.local.get('phishFeedInfo')).then(reply);
    return true;
  }
});

// ---- Keep the threat lists fresh
chrome.alarms.create('phish-feeds', { periodInMinutes: REFRESH_MIN });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'phish-feeds') refreshFeeds(); });
chrome.runtime.onInstalled.addListener(() => refreshFeeds());
chrome.runtime.onStartup.addListener(async () => {
  const { phishFeedInfo } = await chrome.storage.local.get('phishFeedInfo');
  if (!phishFeedInfo || Date.now() - phishFeedInfo.updated > REFRESH_MIN * 60000) refreshFeeds();
});
