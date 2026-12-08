// Runs in YouTube's own JS world (MAIN) at document_start.
// 1) Strips ad instructions from the player data before the player reads it.
// 2) Fast-forwards / skips any ad that still starts.
// 3) Removes the "ad blockers are not allowed" pop-up and resumes the video.
(() => {
  if (window.__streamShieldYT) return;
  try { Object.defineProperty(window, '__streamShieldYT', { value: true }); } catch { return; }

  const log = (...a) => console.debug('[Buckler · YouTube]', ...a);
  const nativeDispatch = EventTarget.prototype.dispatchEvent;
  const report = (kind, detail) => {
    try {
      const data = JSON.stringify({ kind, detail: String(detail || '') });
      nativeDispatch.call(window, new CustomEvent('__stream_shield_report', { detail: data }));
    } catch {}
  };

  // ---- 1. Remove ad data from player responses
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];

  const prune = (o) => {
    if (!o || typeof o !== 'object') return false;
    let hit = false;
    if (Array.isArray(o)) {
      for (const x of o) hit = prune(x) || hit;
      return hit;
    }
    for (const k of AD_KEYS) {
      if (k in o) { delete o[k]; hit = true; }
    }
    if (o.playerResponse) hit = prune(o.playerResponse) || hit;
    return hit;
  };
  const pruneAndReport = (o, where) => {
    try {
      if (prune(o)) { log('removed video ads', where); report('yt_removed', `video ads removed (${where})`); }
    } catch {}
    return o;
  };

  // Page's first player data: `var ytInitialPlayerResponse = {...}`
  let initialResponse;
  try {
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      get: () => initialResponse,
      set: (v) => { initialResponse = pruneAndReport(v, 'page load'); },
    });
  } catch {}

  // Later videos come through fetch().json() or JSON.parse()
  const AD_TEXT = /"(adPlacements|adSlots|playerAds)"/;
  const nativeParse = JSON.parse;
  JSON.parse = function (text, reviver) {
    const out = nativeParse.call(this, text, reviver);
    if (out && typeof out === 'object' && typeof text === 'string' && AD_TEXT.test(text)) {
      pruneAndReport(out, 'next video');
    }
    return out;
  };
  const nativeJson = Response.prototype.json;
  Response.prototype.json = function () {
    const url = this.url || '';
    return nativeJson.call(this).then((o) =>
      /\/youtubei\/v1\/(player|next|browse)|\/watch\?/.test(url) ? pruneAndReport(o, 'next video') : o);
  };

  // ---- 2. Skip ads that still play (e.g. ads stitched into the video stream)
  let adActive = false;
  let saved = null;
  const SKIP_BUTTONS = '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-slot button';

  const handleAds = () => {
    const player = document.querySelector('#movie_player, .html5-video-player');
    if (!player) return;
    const video = player.querySelector('video');
    const showing = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');

    if (showing && video) {
      if (!adActive) {
        adActive = true;
        saved = { muted: video.muted, rate: video.playbackRate };
        log('ad started — skipping');
        report('yt_skipped', 'video ad skipped');
      }
      video.muted = true;
      try { video.playbackRate = 16; } catch {}
      if (Number.isFinite(video.duration) && video.duration > 0) video.currentTime = Math.max(0, video.duration - 0.1);
      document.querySelector(SKIP_BUTTONS)?.click();
    } else if (adActive && !showing) {
      adActive = false;
      if (video && saved) { video.muted = saved.muted; video.playbackRate = saved.rate; }
      saved = null;
    }
  };

  // ---- 3. "Ad blockers are not allowed" pop-up
  const handleEnforcement = () => {
    const msg = document.querySelector('ytd-enforcement-message-view-model');
    if (!msg) return;
    (msg.closest('tp-yt-paper-dialog') || msg).remove();
    document.querySelectorAll('tp-yt-iron-overlay-backdrop').forEach((b) => b.remove());
    document.querySelector('#movie_player video')?.play().catch(() => {});
    log('removed ad-blocker warning');
    report('yt_warning', 'ad-blocker warning removed');
  };

  setInterval(() => { handleAds(); handleEnforcement(); }, 250);
})();
