// Runs in the page's own JS world (MAIN) at document_start on protected sites,
// including the video player's iframes. Blocks pop-ups / click-hijacking while
// letting normal clicks (play, pause, seek, fullscreen) reach the player.
(() => {
  if (window.__streamShield) return;
  try { Object.defineProperty(window, '__streamShield', { value: true }); } catch { return; }

  // Set by allow-tabs.js when the user turned off "Block new tabs & pop-ups".
  const allowTabs = window.__streamShieldAllowTabs === true;
  const log = (...a) => console.debug('[Buckler]', ...a);
  // Tell relay.js (extension world) what was blocked, so the popup can count it.
  let nativeDispatch = EventTarget.prototype.dispatchEvent;
  const report = (kind, detail) => {
    try {
      const data = JSON.stringify({ kind, detail: String(detail || '').slice(0, 300) });
      nativeDispatch.call(window, new CustomEvent('__stream_shield_report', { detail: data }));
    } catch {}
  };

  const siteOf = (host) => {
    const p = host.replace(/^www\./, '').split('.');
    if (p.length <= 2) return p.join('.');
    const tld = p[p.length - 1], sld = p[p.length - 2];
    if (tld.length === 2 && ['co', 'com', 'net', 'org', 'gov', 'edu', 'ac'].includes(sld)) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  };
  const mySite = siteOf(location.hostname);

  const isExternal = (href) => {
    try {
      const u = new URL(href, location.href);
      if (!/^https?:$/.test(u.protocol)) return false;
      return siteOf(u.hostname) !== mySite;
    } catch { return false; }
  };

  // ---- 1. window.open → harmless fake window (so ad scripts don't crash the player)
  const fakeWindow = () => {
    const w = {
      closed: false, opener: null, name: '',
      focus() {}, blur() {}, close() { this.closed = true; }, postMessage() {},
      document: { write() {}, writeln() {}, open() {}, close() {}, body: null },
      location: { href: 'about:blank', assign() {}, replace() {}, reload() {} },
    };
    w.window = w.self = w;
    return w;
  };
  const blockedOpen = function open(url) {
    log('blocked window.open', url); report('window_open', url);
    return fakeWindow();
  };
  const nativeToString = Function.prototype.toString;
  const patchWindow = (w) => {
    try {
      if (w.open === blockedOpen) return;
      Object.defineProperty(w, 'open', { value: blockedOpen, writable: false, configurable: false });
    } catch { /* cross-origin or already locked */ }
  };
  if (!allowTabs) patchWindow(window);
  try {
    Function.prototype.toString = new Proxy(nativeToString, {
      apply(target, thisArg, args) {
        if (thisArg === blockedOpen) return 'function open() { [native code] }';
        return Reflect.apply(target, thisArg, args);
      },
    });
  } catch {}

  // Ad scripts grab a clean window.open from a fresh iframe — patch those too.
  const patchGetter = (proto, prop) => {
    const d = Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.get) return;
    Object.defineProperty(proto, prop, {
      configurable: true, enumerable: d.enumerable,
      get() {
        const v = d.get.call(this);
        if (v && !allowTabs) patchWindow(prop === 'contentDocument' ? v.defaultView : v);
        return v;
      },
    });
  };
  patchGetter(HTMLIFrameElement.prototype, 'contentWindow');
  patchGetter(HTMLIFrameElement.prototype, 'contentDocument');

  // ---- 2. Programmatic link clicks (a.click() / dispatchEvent) that open new tabs
  const isNewTabLink = (a) => {
    const t = (a.getAttribute('target') || document.querySelector('base[target]')?.target || '').toLowerCase();
    return t && t !== '_self' && t !== '_parent' && t !== '_top';
  };
  // New-tab links are bad unless new tabs are allowed; same-tab links are bad if they leave the site.
  const badLink = (a) => a && a.href && (isNewTabLink(a) ? !allowTabs : isExternal(a.href));

  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (badLink(this)) { log('blocked scripted link click', this.href); report('fake_click', this.href); return; }
    return nativeAnchorClick.call(this);
  };
  EventTarget.prototype.dispatchEvent = function (ev) {
    if (ev && ev.type === 'click' && this instanceof Element) {
      const a = this.closest('a[href]');
      if (badLink(a)) { log('blocked synthetic click', a.href); report('fake_click', a.href); return false; }
    }
    return nativeDispatch.call(this, ev);
  };
  const nativeSubmit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () {
    const t = (this.getAttribute('target') || '').toLowerCase();
    if (!allowTabs && t && t !== '_self' && isExternal(this.action)) { log('blocked form popup', this.action); report('window_open', this.action); return; }
    return nativeSubmit.call(this);
  };

  // ---- 3. Invisible full-screen "click catcher" overlays
  const hasMedia = (el) => el.matches('video, iframe, canvas, button, input') ||
    !!el.querySelector('video, iframe, canvas, button, input, img, svg');
  const isTransparent = (cs) =>
    parseFloat(cs.opacity) < 0.05 ||
    ((cs.backgroundColor === 'transparent' || /rgba\(.*,\s*0\)$/.test(cs.backgroundColor)) && cs.backgroundImage === 'none');

  const isAdOverlay = (el) => {
    if (!(el instanceof HTMLElement) || el === document.body || el === document.documentElement) return false;
    if (document.fullscreenElement && document.fullscreenElement.contains(el)) return false;
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
    const r = el.getBoundingClientRect();
    if (r.width < innerWidth * 0.5 || r.height < innerHeight * 0.5) return false;
    const link = el.closest('a[href]');
    const z = parseInt(cs.zIndex, 10) || 0;
    // Player UI layers are position:absolute, low z-index and not links; ad catchers are
    // fixed/huge z-index or a link to another site.
    const suspicious = (link && isExternal(link.href)) || (cs.position === 'fixed' && z >= 1000);
    if (!suspicious) return false;
    if (el.textContent.trim() || hasMedia(el)) return false;
    return isTransparent(cs) || (link && isExternal(link.href) && z >= 1000);
  };

  const kill = (el) => {
    log('removed overlay', el); report('overlay', el.closest('a[href]')?.href || el.tagName.toLowerCase());
    el.style.setProperty('display', 'none', 'important');
    el.style.setProperty('pointer-events', 'none', 'important');
    el.remove();
  };

  const scan = () => {
    if (!document.body) return;
    for (const el of document.querySelectorAll('body > div, body > a, body > span, a[target="_blank"]')) {
      if (isAdOverlay(el)) kill(el);
    }
  };

  // A real click on a visible link is the user's choice: tell the background to let
  // that navigation / new tab through instead of treating it as a redirect or pop-up.
  const allowLink = (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const a = e.target.closest('a[href]');
    if (!a || !a.href) return;
    if (!allowTabs && isNewTabLink(a) && isExternal(a.href)) return; // blocked by the click handler
    const hosts = [];
    try {
      const u = new URL(a.href, location.href);
      if (!/^https?:$/.test(u.protocol)) return;
      hosts.push(u.hostname);
      // Unwrap redirect links like google.com/url?q=https://real-site/…
      for (const k of ['q', 'url', 'u', 'target', 'dest', 'redirect']) {
        const v = u.searchParams.get(k);
        if (v && /^https?:\/\//i.test(v)) hosts.push(new URL(v).hostname);
      }
    } catch { return; }
    report('allow', hosts.join(','));
  };

  // Catch the user's real click before page scripts see it.
  let forwardTo = null;
  const onPointerDown = (e) => {
    if (!e.isTrusted) return;
    for (const el of e.composedPath()) {
      if (el instanceof HTMLElement && isAdOverlay(el)) {
        kill(el);
        forwardTo = document.elementFromPoint(e.clientX, e.clientY);
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    }
    allowLink(e);
  };
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('mousedown', onPointerDown, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Enter') allowLink(e); }, true);

  window.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    if (forwardTo) {
      // Overlay was removed on pointerdown — pass the click to what's underneath (e.g. play button).
      const target = forwardTo; forwardTo = null;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (target && target.isConnected && target.tagName !== 'IFRAME') {
        const a = target.closest('a[href]');
        if (!badLink(a)) nativeDispatch.call(target, new MouseEvent('click', e));
      }
      return;
    }
    // Real click on a link that would open another site in a new tab: stop the navigation
    // only. Don't stop propagation, so player handlers on the same element still run.
    const a = e.target instanceof Element && e.target.closest('a[href]');
    if (!allowTabs && a && isNewTabLink(a) && isExternal(a.href)) {
      log('blocked new-tab link', a.href); report('fake_click', a.href);
      e.preventDefault();
    }
  }, true);

  // ---- 4. Script redirects of the whole tab to another site (the "tab-under" fallback
  // ad scripts use once pop-ups are blocked). Real link clicks are userInitiated → allowed.
  if (window === window.top && window.navigation) {
    navigation.addEventListener('navigate', (e) => {
      if (e.userInitiated || !e.cancelable) return;
      if (e.navigationType === 'reload' || e.navigationType === 'traverse') return;
      if (!isExternal(e.destination.url)) return;
      log('blocked redirect', e.destination.url); report('redirect', e.destination.url);
      e.preventDefault();
    });
  }

  // ---- 5. Notification-permission spam
  try {
    if (window.Notification) {
      Notification.requestPermission = () => { report('notification', location.hostname); return Promise.resolve('denied'); };
    }
  } catch {}

  // ---- 6. Keep sweeping for overlays injected later
  const start = () => {
    scan();
    new MutationObserver(() => scan()).observe(document.documentElement, { childList: true, subtree: true });
    setInterval(scan, 1500);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
