// Runs in the extension's isolated world next to shield.js and forwards its
// "blocked something" reports to the background for the popup's counters.
(() => {
  if (window.__streamShieldRelay) return;
  window.__streamShieldRelay = true;
  window.addEventListener('__stream_shield_report', (e) => {
    try {
      const { kind, detail } = JSON.parse(e.detail);
      const msg = kind === 'allow' ? { type: 'allowNav', hosts: detail } : { type: 'blocked', kind, detail };
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {}
  });
})();
