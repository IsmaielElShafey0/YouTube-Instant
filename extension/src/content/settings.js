// User settings: chrome.storage.sync is the source of truth; a few flags are mirrored into the page's
// localStorage so the document_start boot code can read them synchronously (to avoid a flash of YouTube).
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.settings) return;

  const DEFAULTS = Object.freeze({
    autoStart: true,          // open Instant automatically when youtube.com home loads
    defaultFeed: 'home',      // 'home' | 'subscriptions' | 'watchlater'
    hideWatched: true,        // skip videos you've already watched (>= 90%)
    hideLive: false,          // skip live streams
    minDurationSec: 120,      // skip videos shorter than this (0 = any length)
    startMode: 'beginning',   // 'beginning' | 'hot' (jump to the Most-replayed moment)
    resumePartial: true,      // continue partially watched videos where you left off
    autoAdvance: true,        // go to the next video when one ends
    skipUnplayable: true,     // auto-skip videos that can't play (age/region/members-only)
    showLauncher: true,       // floating "Instant" button on regular YouTube pages
    autoHideOverlay: true,    // fade the info overlay while a video plays and the mouse is idle
    keepOverlayHidden: false, // the overlay hidden with O / the eye button stays hidden on the next videos
    searchLength: 'any',      // 'any' | 'medium' | 'long' (search feeds)
    breakReminderMin: 0,      // 0 = off; otherwise remind after N minutes of browsing
    singleKeys: true,         // single-letter shortcuts (O, Q, H, S, D, X, R …); arrows and Esc always work
    seenMemory: true,         // don't re-show videos skipped within 8 s during the last 14 days
    thumbnailMode: false,     // show the video's thumbnail in place of the picture while it plays (T, or the top bar)
    accent: 'ruby',           // accent colour: one of ACCENTS
  });
  const ACCENTS = Object.freeze(['ruby', 'sunset', 'emerald', 'ocean', 'violet', 'rose']);
  const MIRROR_KEY = 'yti:boot';
  const LOCAL_DEFAULTS = Object.freeze({ onboarded: false });

  const area = () => (globalThis.chrome && chrome.storage && chrome.storage.sync) || null;
  const local = () => (globalThis.chrome && chrome.storage && chrome.storage.local) || null;

  const emitter = new YTI.util.Emitter();
  let current = { ...DEFAULTS };
  let localState = { ...LOCAL_DEFAULTS };
  let loaded = null;

  function sanitize(obj) {
    const out = {};
    for (const key of Object.keys(DEFAULTS)) {
      const def = DEFAULTS[key];
      const val = obj ? obj[key] : undefined;
      out[key] = typeof val === typeof def ? val : def;
    }
    if (!['home', 'subscriptions', 'watchlater'].includes(out.defaultFeed)) out.defaultFeed = 'home';
    if (!['beginning', 'hot'].includes(out.startMode)) out.startMode = 'beginning';
    if (!['any', 'medium', 'long'].includes(out.searchLength)) out.searchLength = 'any';
    if (!ACCENTS.includes(out.accent)) out.accent = 'ruby';
    out.minDurationSec = Math.max(0, Math.min(3600, Math.round(out.minDurationSec)));
    out.breakReminderMin = Math.max(0, Math.min(600, Math.round(out.breakReminderMin)));
    return out;
  }

  function mirror() {
    try { localStorage.setItem(MIRROR_KEY, JSON.stringify({ autoStart: current.autoStart })); } catch { /* storage blocked */ }
  }

  function load() {
    if (loaded) return loaded;
    loaded = new Promise((resolve) => {
      const s = area();
      if (!s) { resolve(current); return; }
      s.get('settings', (res) => {
        current = sanitize(res && res.settings);
        mirror();
        const l = local();
        if (!l) { resolve(current); return; }
        l.get('state', (r2) => {
          localState = { ...LOCAL_DEFAULTS, ...((r2 && r2.state) || {}) };
          resolve(current);
        });
      });
    });
    if (globalThis.chrome && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'sync' && changes.settings) {
          // Not `current`: set() in this tab has already applied the new values to it.
          const prev = sanitize(changes.settings.oldValue);
          current = sanitize(changes.settings.newValue);
          mirror();
          emitter.emit('change', { settings: current, prev });
        }
      });
    }
    return loaded;
  }

  function get() { return current; }

  async function set(patch) {
    current = sanitize({ ...current, ...patch });
    mirror();
    const s = area();
    if (s) await new Promise((r) => s.set({ settings: current }, r));
    return current;
  }

  function getLocal(key) { return localState[key]; }
  async function setLocal(patch) {
    localState = { ...localState, ...patch };
    const l = local();
    if (l) await new Promise((r) => l.set({ state: localState }, r));
  }

  /** Synchronous best-effort read for document_start (before chrome.storage answers). */
  function bootHint() {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(MIRROR_KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
  }

  YTI.settings = { DEFAULTS, ACCENTS, load, get, set, getLocal, setLocal, bootHint, on: (t, f) => emitter.on(t, f) };
})();
