// Runs on every site (isolated world). Removes fake "notification" / scam boxes that
// float over pages and video players: "Your premium account is activated!",
// "Virus detected", "You won…", "Press Allow to continue"…
(async () => {
  if (window.__streamShieldScam) return;
  window.__streamShieldScam = true;

  const { enabled = true, scamAds = true } = await chrome.storage.local.get(['enabled', 'scamAds']);
  if (!enabled || !scamAds) return;

  const SCAM = new RegExp([
    'premium (account|membership|access) (is |has been )?(activated|approved|unlocked)',
    "you('ve| have)? (won|been selected)", 'congratulations[,!]? you', 'claim (your )?(prize|reward|gift)',
    'lucky (visitor|winner)', 'virus(es)? (detected|found)',
    'your (phone|device|computer|system|iphone|android) (is|has been|may be) (infected|hacked|damaged|at risk)',
    '(press|click|tap) (allow|accept|ok) to (continue|watch|verify|play|download)',
    'confirm (that )?you are not a robot', 'update (your )?(video )?(player|flash|browser) to (continue|watch|play)',
    'girls? (near|in your area)', 'singles? (near|in your area)', 'hot (girls|singles|moms)',
    'follow the instructions? on the next page',
  ].join('|'), 'i');
  const PROTECT = 'video, iframe[src*="player"], input[type=password]';

  const report = (detail) => chrome.runtime.sendMessage({ type: 'blocked', kind: 'fake_alert', detail }).catch(() => {});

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

  const scan = () => {
    if (!document.body) return;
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
