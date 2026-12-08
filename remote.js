// Ad lists that update from the Buckler Shield website without a new version
// (loaded by background.js via importScripts). Uses getSettings() from background.js.
//
// rules.json contains DATA only, never code, and can only add blocking:
//   blockDomains        ad / pop-up domains to block (like rules/ads.json)
//   bettingTokens       betting brands whose pop-ups are closed on every site (like AD_LANDING)
//   scamPhrases         wording of fake notification cards (plain text, not regex)
//   adLoaderSelectors   CSS selectors of ad scripts whose floating box is removed
// If the download fails or the file is invalid, the last good list is kept.

const REMOTE_URL = 'https://itsnpl.com/buckler-shield/rules.json';
const REMOTE_REFRESH_MIN = 6 * 60;
const DYN_DOMAINS_ID = 1000;     // dynamic rule ids 1000… belong to this file
const DYN_BETTING_FIRST = 1100;
const DYN_LAST = 1999;
const LIMITS = { blockDomains: 5000, bettingTokens: 200, scamPhrases: 300, adLoaderSelectors: 100 };

let remoteBetting = null; // RegExp from bettingTokens, used by isAdLanding() in background.js

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Keep only well-formed entries; anything else in the file is ignored.
function cleanRules(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const list = (key, ok) => (Array.isArray(raw[key]) ? raw[key] : [])
    .filter((v) => typeof v === 'string').map((v) => v.trim()).filter(ok).slice(0, LIMITS[key]);
  return {
    version: Number(raw.version) || 0,
    blockDomains: [...new Set(list('blockDomains', (d) => /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,24}$/.test(d)))],
    bettingTokens: [...new Set(list('bettingTokens', (t) => /^[a-z0-9-]{3,30}$/.test(t)))],
    scamPhrases: list('scamPhrases', (p) => p.length >= 8 && p.length <= 120),
    adLoaderSelectors: list('adLoaderSelectors', (s) => s.length <= 200 && /^script\[/.test(s)),
  };
}

function setBetting(tokens) {
  remoteBetting = tokens.length ? new RegExp(`(^|[.-])(${tokens.map(escapeRe).join('|')})([.-]|$)`, 'i') : null;
}

// Turn the lists into network blocking rules (only while the extension is on).
async function applyRemoteRules() {
  const s = await getSettings();
  const { remoteRules } = await chrome.storage.local.get('remoteRules');
  const r = remoteRules?.data;
  setBetting(r?.bettingTokens || []);
  const old = (await chrome.declarativeNetRequest.getDynamicRules())
    .filter((x) => x.id >= DYN_DOMAINS_ID && x.id <= DYN_LAST).map((x) => x.id);
  const add = [];
  if (s.enabled && r) {
    if (r.blockDomains.length) {
      add.push({ id: DYN_DOMAINS_ID, priority: 1, action: { type: 'block' }, condition: { requestDomains: r.blockDomains } });
    }
    const types = ['script', 'image', 'sub_frame', 'media', 'xmlhttprequest', 'ping'];
    let id = DYN_BETTING_FIRST;
    for (const t of r.bettingTokens) {
      for (const sep of ['.', '-']) {
        if (id > DYN_LAST) break;
        add.push({ id: id++, priority: 1, action: { type: 'block' },
          condition: { urlFilter: `||${t}${sep}`, domainType: 'thirdParty', resourceTypes: types } });
      }
    }
  }
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old, addRules: add }).catch((e) => {
    console.warn('[Buckler] could not apply updated ad list', e);
  });
}

async function refreshRemoteRules() {
  try {
    const res = await fetch(REMOTE_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = cleanRules(await res.json());
    if (!data) throw new Error('invalid file');
    await chrome.storage.local.set({ remoteRules: { data, updated: Date.now() } });
  } catch (e) {
    console.debug('[Buckler] ad list update skipped:', e.message); // keep the last good list
  }
  await applyRemoteRules();
}

chrome.alarms.create('remote-rules', { periodInMinutes: REMOTE_REFRESH_MIN });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'remote-rules') refreshRemoteRules(); });
chrome.runtime.onInstalled.addListener(() => refreshRemoteRules());
chrome.runtime.onStartup.addListener(async () => {
  const { remoteRules } = await chrome.storage.local.get('remoteRules');
  if (!remoteRules || Date.now() - remoteRules.updated > REMOTE_REFRESH_MIN * 60000) refreshRemoteRules();
  else applyRemoteRules();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled) applyRemoteRules();
});
// The service worker restarts often: rebuild the betting matcher from storage each time.
chrome.storage.local.get('remoteRules').then(({ remoteRules }) => setBetting(remoteRules?.data?.bettingTokens || []));
