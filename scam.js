// Runs on every site (isolated world). Removes fake "notification" / scam boxes that
// float over pages and video players: "Your premium account is activated!",
// "Virus detected", "You won…", "Press Allow to continue"…
(async () => {
  if (window.__streamShieldScam) return;
  window.__streamShieldScam = true;

  const { enabled = true, scamAds = true, remoteRules } = await chrome.storage.local.get(['enabled', 'scamAds', 'remoteRules']);
  const extra = remoteRules?.data || {}; // lists updated from the Buckler Shield website
  if (!enabled) return;

  // A real click on a visible link is the user's choice: tell the background, so a tab or
  // navigation to that site (even a betting site) isn't closed as a pop-up.
  const allowLink = (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const a = e.target.closest('a[href]');
    if (!a) return;
    const r = a.getBoundingClientRect();
    const huge = r.width * r.height > innerWidth * innerHeight * 0.5;
    const visible = (a.textContent || '').trim() || a.querySelector('img, svg, picture');
    if (huge || !visible) return; // invisible full-page "click catcher" links are ads, not choices
    const hosts = [];
    try {
      const u = new URL(a.href, location.href);
      if (!/^https?:$/.test(u.protocol)) return;
      hosts.push(u.hostname);
      for (const k of ['q', 'url', 'u', 'target', 'dest', 'redirect']) {
        const v = u.searchParams.get(k);
        if (v && /^https?:\/\//i.test(v)) hosts.push(new URL(v).hostname);
      }
    } catch { return; }
    chrome.runtime.sendMessage({ type: 'allowNav', hosts: hosts.join(',') }).catch(() => {});
  };
  addEventListener('pointerdown', allowLink, true);
  addEventListener('keydown', (e) => { if (e.key === 'Enter') allowLink(e); }, true);

  if (!scamAds) return;

  const SCAM = new RegExp([
    'premium (account|membership|access) (is |has been )?(activated|approved|unlocked)',
    "you('ve| have)? (won|been selected)", 'congratulations[,!]? you', 'claim (your )?(prize|reward|gift)',
    'lucky (visitor|winner)', 'virus(es)? (detected|found)',
    'your (phone|device|computer|system|iphone|android) (is|has been|may be) (infected|hacked|damaged|at risk)',
    '(press|click|tap) (allow|accept|ok) to (continue|watch|verify|play|download)',
    'confirm (that )?you are not a robot', 'update (your )?(video )?(player|flash|browser) to (continue|watch|play)',
    'girls? (near|in your area)', 'singles? (near|in your area)', 'hot (girls|singles|moms)',
    'follow the instructions? on the next page',
    // Updated wording from the website (plain text, matched case-insensitively)
    ...(extra.scamPhrases || []).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')),
  ].join('|'), 'i');
  const PROTECT = 'video, iframe[src*="player"], input[type=password]';

  const report = (detail, kind = 'fake_alert') => chrome.runtime.sendMessage({ type: 'blocked', kind, detail }).catch(() => {});

  const isScamBox = (el) => {
    if (!(el instanceof HTMLElement) || el === document.body || el === document.documentElement) return false;
    if (el.matches(PROTECT) || el.querySelector(PROTECT)) return false;
    const cs = getComputedStyle(el);
    const z = parseInt(cs.zIndex, 10) || 0;
    if (cs.position !== 'fixed' && !(cs.position === 'absolute' && z >= 100)) return false;
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.width > innerWidth * 0.9 || r.height > innerHeight * 0.8) return false;
    const text = el.textContent || '';
    return text.length < 600 && SCAM.test(text);
  };

  // Banner ads (Adsterra "atOptions … invoke.js") sit in floating boxes with a close button.
  // The ad script itself is blocked; remove the floating box it would have filled.
  const validSelector = (sel) => { try { document.querySelector(sel); return true; } catch { return false; } };
  const AD_LOADER = ['script[src*="/invoke.js"]', 'script[src*="/tag.min.js"]',
    ...(extra.adLoaderSelectors || []).filter(validSelector)].join(', ');
  const killAdBoxes = () => {
    const loaders = [...document.querySelectorAll(AD_LOADER)];
    for (const s of document.querySelectorAll('script:not([src])')) {
      if (/\batOptions\s*=|aclib\.run(Pop|Banner|Interstitial)/.test(s.textContent)) loaders.push(s);
    }
    for (const s of loaders) {
      let box = null;
      for (let el = s.parentElement, i = 0; el && el !== document.body && i < 5; el = el.parentElement, i++) {
        const pos = getComputedStyle(el).position;
        if (pos === 'fixed' || pos === 'sticky') { box = el; break; }
      }
      if (box && !box.querySelector(PROTECT)) {
        console.debug('[Buckler] removed floating ad box', box);
        box.remove();
        report('floating banner ad', 'overlay');
      }
    }
  };

  // Ad cards often live in a (closed) shadow root attached to an element on <body>,
  // where page-level text and selectors can't see them. Content scripts can open them.
  const shadowOf = (el) => {
    try { return chrome.dom?.openOrClosedShadowRoot?.(el) || el.shadowRoot; } catch { return el.shadowRoot; }
  };
  const scanShadows = () => {
    for (const host of document.querySelectorAll('body > *, html > *, body > * > *')) {
      const root = shadowOf(host);
      if (!root || !SCAM.test(root.textContent || '')) continue;
      const inner = [...root.querySelectorAll('*')].find((el) => isScamBox(el));
      const cs = getComputedStyle(host);
      if (!inner && cs.position !== 'fixed' && !isScamBox(host)) continue;
      if (host.querySelector(PROTECT) || root.querySelector(PROTECT)) continue;
      console.debug('[Buckler] removed fake notification (shadow)', host);
      report((root.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80));
      host.remove();
    }
  };

  const scan = () => {
    if (!document.body) return;
    killAdBoxes();
    scanShadows();
    // Cheap gate: only look closer when scam wording is somewhere on the page.
    if (!SCAM.test(document.body.textContent || '')) return;
    // A small ad iframe whose whole content is the scam box: hide this frame's page.
    if (window !== window.top && innerWidth < 700 && innerHeight < 400 && !document.querySelector(PROTECT)) {
      document.documentElement.style.setProperty('display', 'none', 'important');
      report(location.hostname);
      return;
    }
    for (const el of document.body.querySelectorAll('*')) {
      if (!el.isConnected || !isScamBox(el)) continue;
      console.debug('[Buckler] removed fake notification', el);
      report(el.textContent.trim().replace(/\s+/g, ' ').slice(0, 80));
      el.remove();
    }
  };

  // Re-check when the page changes, at most once every 700 ms.
  let timer = null;
  const schedule = () => { if (!timer) timer = setTimeout(() => { timer = null; scan(); }, 700); };
  scan();
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();
