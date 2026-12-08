// Runs on every site (isolated world, after page load), next to phish-core.js.
// 1) Warns before you type a password somewhere unsafe.
// 2) Warns when a link's text shows one site but it really goes to another.
(async () => {
  if (window.__streamShieldGuard) return;
  window.__streamShieldGuard = true;

  const { enabled = true, phishing = true } = await chrome.storage.local.get(['enabled', 'phishing']);
  if (!enabled || !phishing) return;

  const report = (kind, detail) => chrome.runtime.sendMessage({ type: 'blocked', kind, detail }).catch(() => {});
  const siteOf = PhishCore.siteOf;

  // ---- Banner (shadow DOM so the page's CSS can't hide or restyle it)
  function banner(title, lines) {
    if (document.getElementById('__stream_shield_banner')) return;
    const host = document.createElement('div');
    host.id = '__stream_shield_banner';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        .b { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
             width: min(560px, calc(100vw - 32px)); background: #b3261e; color: #fff; border-radius: 12px;
             padding: 14px 16px; font: 14px/1.45 system-ui, sans-serif; box-shadow: 0 10px 30px rgba(0,0,0,.35); }
        .t { font-weight: 700; font-size: 15px; margin-bottom: 4px; }
        ul { margin: 4px 0 8px; padding-left: 18px; }
        button { font: inherit; border: 0; border-radius: 6px; padding: 6px 12px; cursor: pointer; background: #fff; color: #b3261e; font-weight: 600; }
      </style>
      <div class="b" role="alert">
        <div class="t"></div><ul></ul><button>I understand</button>
      </div>`;
    root.querySelector('.t').textContent = '🛡️ ' + title;
    const ul = root.querySelector('ul');
    for (const l of lines) { const li = document.createElement('li'); li.textContent = l; ul.append(li); }
    root.querySelector('button').onclick = () => host.remove();
    document.documentElement.append(host);
  }

  // ---- 1. Password fields
  let passwordChecked = false;
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (passwordChecked || !(el instanceof HTMLInputElement) || el.type !== 'password') return;
    passwordChecked = true;

    const issues = [];
    const here = location.hostname;
    if (location.protocol === 'http:' && !PhishCore.isPrivate(here)) {
      issues.push('This page is not encrypted (http://). Anyone on your network could see what you type.');
    }
    const v = PhishCore.check(location.href);
    if (v.score >= 40) issues.push(...v.reasons);
    const action = el.form?.getAttribute('action') ? el.form.action : '';
    if (action) {
      try {
        const to = new URL(action);
        if (/^https?:$/.test(to.protocol) && siteOf(to.hostname) !== siteOf(here)) {
          issues.push(`This form sends your password to a different site: ${to.hostname}`);
        }
        if (to.protocol === 'http:' && location.protocol === 'https:') {
          issues.push('This form sends your password without encryption.');
        }
      } catch {}
    }
    if (!issues.length) return;
    banner('Careful before typing your password here', issues);
    report('phish_password', here);
  }, true);

  // ---- 1b. Nepal banking: fake login pages on unofficial sites
  // If a page presents itself as a Nepal bank/wallet (title, heading, logo) but isn't on that
  // bank's official domain, lock its password / PIN / OTP fields and block form submission.
  const SENSITIVE = 'input[type=password], input[autocomplete="one-time-code"], input[name*=otp i], input[id*=otp i], ' +
    'input[name*=pin i], input[id*=pin i], input[name*=cvv i], input[placeholder*=otp i], input[placeholder*=pin i], input[placeholder*=password i]';

  function claimedBank() {
    const bits = [
      document.title,
      document.querySelector('meta[property="og:site_name"]')?.content,
      document.querySelector('meta[property="og:title"]')?.content,
      ...[...document.querySelectorAll('h1, h2, header img[alt], form img[alt], img[alt*=logo i], img[src*=logo i]')]
        .slice(0, 20).map((e) => e.alt || e.src?.split('/').pop() || e.textContent),
    ].filter(Boolean).join(' | ');
    return PhishCore.nepalMention(bits);
  }

  if (!PhishCore.nepalOfficial(location.hostname) && !PhishCore.isPrivate(location.hostname)) {
    let lockedBank = null;
    const lock = () => {
      const fields = document.querySelectorAll(SENSITIVE);
      if (!fields.length) return;
      const bank = lockedBank || claimedBank();
      if (!bank) return;
      for (const f of fields) {
        if (f.dataset.ssLocked) continue;
        f.dataset.ssLocked = '1';
        f.readOnly = true;
        f.style.setProperty('outline', '3px solid #b3261e', 'important');
        f.placeholder = '🔒 Locked by Buckler Shield';
      }
      if (!lockedBank) {
        lockedBank = bank;
        report('nepal_bank_blocked', `${location.hostname} (pretends to be ${bank})`);
        const real = PhishCore.nepalDomainOf(bank);
        bankBanner(bank, real);
      }
    };
    const bankBanner = (bank, real) => {
      banner(`This is NOT the real ${bank} website`, [
        `This page looks like ${bank}, but it is on ${location.hostname}.`,
        real ? `The real ${bank} website is ${real}. Open it by typing the address yourself.` : `Use ${bank}'s official app or website instead.`,
        'Your password, PIN and OTP fields have been locked so they can\'t be stolen.',
        'Never share your OTP or MPIN with anyone, not even someone claiming to be from the bank.',
      ]);
    };
    document.addEventListener('submit', (e) => {
      if (lockedBank) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    document.addEventListener('keydown', (e) => {
      if (lockedBank && e.target instanceof HTMLInputElement && e.target.dataset.ssLocked) e.preventDefault();
    }, true);
    lock();
    let pending = false;
    new MutationObserver(() => {
      if (pending) return;
      pending = true;
      setTimeout(() => { pending = false; lock(); }, 400);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  // ---- 2. Links whose text lies about where they go
  const DOMAIN_TEXT = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,24})(?:[/:?#]\S*)?$/i;

  // Unwrap redirect links like google.com/url?q=https://real-site/…
  function realTarget(href) {
    try {
      const u = new URL(href);
      for (const k of ['q', 'url', 'u', 'target', 'dest', 'redirect']) {
        const v = u.searchParams.get(k);
        if (v && /^https?:\/\//i.test(v)) return new URL(v);
      }
      return u;
    } catch { return null; }
  }

  document.addEventListener('click', (e) => {
    if (!e.isTrusted || e.defaultPrevented) return;
    const a = e.target instanceof Element && e.target.closest('a[href]');
    if (!a) return;
    const text = (a.innerText || '').trim();
    const m = text.length < 200 && text.match(DOMAIN_TEXT);
    if (!m) return;
    const shown = m[1].toLowerCase();
    const real = realTarget(a.href);
    if (!real || !/^https?:$/.test(real.protocol)) return;
    if (siteOf(shown) === siteOf(real.hostname)) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    report('phish_link', `${shown} → ${real.hostname}`);
    const ok = confirm(
      `🛡️ Buckler Shield: this link is disguised.\n\n` +
      `It shows:  ${shown}\nBut really goes to:  ${real.hostname}\n\n` +
      `This is a common phishing trick. Open it anyway?`);
    if (!ok) return;
    const newTab = a.target && a.target !== '_self' || e.ctrlKey || e.metaKey;
    if (newTab) window.open(a.href, '_blank', 'noopener');
    else location.href = a.href;
  }, true);
})();
