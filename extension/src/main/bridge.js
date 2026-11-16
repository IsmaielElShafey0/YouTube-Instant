// MAIN-world bridge. Runs in YouTube's own JS context so it can read ytcfg / ytInitialData, drive YouTube's
// SPA router and talk to the real player (#movie_player). It exposes a tiny RPC + event stream to the
// isolated-world extension code over DOM CustomEvents whose `detail` is always a JSON string.
(() => {
  'use strict';
  if (window.top !== window || window.__ytiBridgeInstalled) return;
  window.__ytiBridgeInstalled = true;

  const TO_MAIN = 'yti:to-main';
  const TO_ISO = 'yti:to-iso';
  const initialPath = location.pathname;
  const initialVideoId = currentVideoIdFromUrl();
  let initialDataConsumed = false;
  let lastPage = null;          // { url, pageType, response } from the latest navigation
  let navSeq = 0;
  let appReady = false;         // YouTube's router handles yt-navigate only after its first navigation finished

  // YouTube's page-data objects are network JSON, but the app may hang functions, DOM nodes or back-references
  // on them. Serialize defensively: drop functions/nodes and break true cycles (ancestor stack), keep shared refs.
  function safeStringify(value) {
    const stack = [];
    return JSON.stringify(value, function (key, v) {
      while (stack.length && stack[stack.length - 1] !== this) stack.pop();
      if (typeof v === 'function' || typeof v === 'symbol') return undefined;
      if (v && typeof v === 'object') {
        if (v instanceof Node || v === window) return undefined;
        if (stack.includes(v)) return undefined;
        stack.push(v);
      }
      return v;
    });
  }

  const send = (msg) => {
    let detail;
    try { detail = safeStringify(msg); } catch (e) { detail = JSON.stringify({ id: msg.id, ok: false, error: 'unserializable: ' + e.message }); }
    document.dispatchEvent(new CustomEvent(TO_ISO, { detail }));
  };
  const push = (event, data) => send({ event, data });

  // YouTube animates its own page changes with view transitions. While Instant covers that page they only cost
  // time (each one re-styles the whole watch page on every DOM change), so they are off while Instant is active.
  const vtOwn = Object.getOwnPropertyDescriptor(document, 'startViewTransition');
  let vtOff = false;
  function syncViewTransitions() {
    const off = document.documentElement.classList.contains('yti-active');
    if (off === vtOff) return;
    vtOff = off;
    try {
      if (off) Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true, writable: true });
      else if (vtOwn) Object.defineProperty(document, 'startViewTransition', vtOwn);
      else delete document.startViewTransition;
    } catch { /* keep YouTube's */ }
  }
  new MutationObserver(syncViewTransitions).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const active = () => document.documentElement.classList.contains('yti-active');

  // Instant's immersive mode is full screen on <html>. YouTube takes any page full screen as its own: it moves the
  // player into its full-screen layout, where (pinned to our stage) its control bar shrinks to 100 px. While
  // Instant is active the change goes to Instant only (this listener runs before YouTube's, at document_start),
  // except the end of a full screen YouTube itself is still laid out for (Instant opened as it ended): YouTube
  // must see that one, or it keeps its full-screen layout after Instant.
  const ytFullscreenLayout = () => !!document.querySelector('ytd-watch-flexy[fullscreen], #movie_player.ytp-fullscreen');
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    window.addEventListener(type, (e) => {
      if (!active()) return;
      if (!document.fullscreenElement && ytFullscreenLayout()) return;
      e.stopImmediatePropagation();
      if (type === 'fullscreenchange') push('fullscreen', { on: !!document.fullscreenElement });
    }, true);
  }

  function cfg(key) {
    try {
      const c = window.ytcfg;
      if (!c) return undefined;
      if (typeof c.get === 'function') { const v = c.get(key); if (v !== undefined) return v; }
      return c.data_ ? c.data_[key] : undefined;
    } catch { return undefined; }
  }

  async function waitFor(fn, timeoutMs = 15000, stepMs = 50) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      let v;
      try { v = fn(); } catch { v = undefined; }
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(stepMs);
    }
  }

  function pageTypeFromPath(path) {
    if (path === '/' || path === '') return 'browse';
    if (path.startsWith('/watch')) return 'watch';
    if (path.startsWith('/results')) return 'search';
    if (path.startsWith('/shorts')) return 'shorts';
    if (path.startsWith('/playlist')) return 'playlist';
    if (path.startsWith('/@') || path.startsWith('/channel/') || path.startsWith('/c/') || path.startsWith('/user/')) return 'channel';
    return 'browse';
  }

  // The watch page's player. A watch page loaded in full starts it outside YouTube's app (body > #player), where it
  // already plays (a pre-roll too), until the app moves it into ytd-watch-flexy, seconds later: the same element.
  function watchPlayer() {
    return document.querySelector('ytd-watch-flexy #movie_player') || document.querySelector('body > #player #movie_player') || null;
  }

  // A yt-navigate sent before YouTube's router runs is dropped without a trace: such a request waits here until
  // YouTube reports its first page (yt-page-data-updated / yt-navigate-finish).
  let queuedNav = null;
  const routerReady = () => appReady;

  function sendNav(ep, url) {
    const app = document.querySelector('ytd-app');
    if (app) app.dispatchEvent(new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: { endpoint: ep } }));
    else location.assign(url);
  }

  function onAppReady() {
    appReady = true;
    const q = queuedNav;
    if (!q) return;
    // After YouTube has finished handling its own event. A newer request sent meanwhile wins (navigate() clears
    // the queue), and one for an Instant that was closed meanwhile is dropped.
    setTimeout(() => {
      if (queuedNav !== q) return;
      queuedNav = null;
      if (active() || q.commit) sendNav(q.ep, q.url);
    }, 0);
  }

  function currentVideoIdFromUrl() {
    try {
      const u = new URL(location.href);
      return u.pathname === '/watch' ? u.searchParams.get('v') : null;
    } catch { return null; }
  }

  // ---------------------------------------------------------------- RPC methods
  const methods = {
    ping() { return 'pong'; },

    async getConfig() {
      const ctx = await waitFor(() => cfg('INNERTUBE_CONTEXT'));
      if (!ctx) throw new Error('ytcfg not available');
      const context = JSON.parse(JSON.stringify(ctx));
      return {
        loggedIn: !!cfg('LOGGED_IN'),
        clientName: cfg('INNERTUBE_CLIENT_NAME') || context.client?.clientName || 'WEB',
        clientNameId: String(cfg('INNERTUBE_CONTEXT_CLIENT_NAME') || 1),
        clientVersion: cfg('INNERTUBE_CONTEXT_CLIENT_VERSION') || cfg('INNERTUBE_CLIENT_VERSION') || context.client?.clientVersion,
        apiKey: cfg('INNERTUBE_API_KEY') || null,
        context,
        visitorData: cfg('VISITOR_DATA') || context.client?.visitorData || null,
        eomVisitorData: cfg('EOM_VISITOR_DATA') || null,
        serializedDelegationContext: cfg('INNERTUBE_CONTEXT_SERIALIZED_DELEGATION_CONTEXT') || null,
        sessionIndex: cfg('SESSION_INDEX') ?? 0,
        delegatedSessionId: cfg('DELEGATED_SESSION_ID') || null,
        userSessionId: cfg('USER_SESSION_ID') || null,
        hl: context.client?.hl || cfg('HL') || 'en',
        gl: context.client?.gl || cfg('GL') || 'US',
        initialPath,
        path: location.pathname,
        pageType: lastPage?.pageType || pageTypeFromPath(location.pathname),
      };
    },

    /** ytInitialData of the very first page load, only if that page was the Home feed (one-shot). */
    async getInitialHomeData() {
      if (initialPath !== '/' || initialDataConsumed) return null;
      const data = await waitFor(() => window.ytInitialData, 8000);
      initialDataConsumed = true;
      return data || null;
    },

    /** Data of the page currently shown (search results, channel, playlist, home...). */
    async getPageData() {
      if (lastPage && lastPage.response) return lastPage;
      const data = await waitFor(() => window.ytInitialData, 5000);
      return { url: location.href, pageType: pageTypeFromPath(location.pathname), response: data || null };
    },

    /**
     * Navigate YouTube's SPA to a watch page. Returns the navigation sequence number. Until YouTube's app runs
     * (a slow first load can take 20 s+) the request waits in `queuedNav` and is sent once it does.
     */
    navigate({ videoId, endpoint, startSeconds }) {
      if (!/^[\w-]{11}$/.test(videoId || '')) throw new Error('bad video id');
      const src = (endpoint && endpoint.watchEndpoint) || {};
      const watchEndpoint = { videoId };
      if (typeof src.params === 'string') watchEndpoint.params = src.params;
      if (typeof src.playerParams === 'string') watchEndpoint.playerParams = src.playerParams;
      const start = Math.max(0, Math.floor(Number(startSeconds) || 0));
      if (start > 0) watchEndpoint.startTimeSeconds = start;
      const url = `/watch?v=${videoId}${start > 0 ? `&t=${start}s` : ''}`;
      const ep = {
        commandMetadata: { webCommandMetadata: { url, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } },
        watchEndpoint,
      };
      navSeq += 1;
      if (!routerReady()) { queuedNav = { ep, url }; return navSeq; }
      queuedNav = null;
      sendNav(ep, url);
      return navSeq;
    },

    /** Forget a navigation still waiting for YouTube's app (Instant closed, or its feed replaced). */
    cancelNavigate() { queuedNav = null; return true; },

    /** Instant was closed to keep watching on YouTube: a navigation still waiting goes out anyway. */
    commitNavigate() { if (queuedNav) queuedNav.commit = true; return true; },

    /** YouTube's verdict on the video in its player (age check, sign-in, region): { status, reason } or null. */
    playability({ videoId }) {
      const idOf = (r) => (r && r.videoDetails && r.videoDetails.videoId) || null;
      let pr = null;
      try {
        const p = document.querySelector('#movie_player');
        pr = p && typeof p.getPlayerResponse === 'function' ? p.getPlayerResponse() : null;
      } catch { /* not ready */ }
      if (idOf(pr) !== videoId) pr = null;
      // The page load's own data, for the video it was loaded with (a refused video may come without its details).
      if (!pr && initialVideoId === videoId) pr = window.ytInitialPlayerResponse || null;
      const ps = pr && pr.playabilityStatus;
      return ps ? { status: ps.status || null, reason: ps.reason || null } : null;
    },

    /** Whether YouTube's player, wherever it is (watch page, miniplayer), is playing with sound, ads included. */
    audible() {
      const v = document.querySelector('#movie_player video');
      return !!(v && !v.paused && !v.ended && !v.muted && v.volume > 0);
    },

    player({ method, args }) {
      const allowed = new Set([
        'playVideo', 'pauseVideo', 'seekTo', 'seekBy', 'mute', 'unMute', 'isMuted', 'setVolume', 'getVolume',
        'setPlaybackRate', 'getPlaybackRate', 'getAvailablePlaybackRates', 'getCurrentTime', 'getDuration',
        'getPlayerState', 'preloadVideoById', 'getVideoAspectRatio', 'getVideoLoadedFraction',
      ]);
      if (!allowed.has(method)) throw new Error('method not allowed: ' + method);
      const p = watchPlayer();
      if (!p || typeof p[method] !== 'function') throw new Error('player not ready');
      const res = p[method](...(Array.isArray(args) ? args : []));
      return res === undefined ? null : res;
    },

    snapshot() { return snapshot(); },

    /** Click the native like/dislike button of the watch page (keeps YouTube's own state in sync). */
    async nativeRate({ kind, videoId }) {
      if (currentVideoIdFromUrl() !== videoId) return { ok: false, reason: 'mismatch' };
      const sel = kind === 'dislike'
        ? 'ytd-watch-metadata dislike-button-view-model button'
        : 'ytd-watch-metadata like-button-view-model button';
      const btn = await waitFor(() => document.querySelector(sel), 2000);
      if (!btn) return { ok: false, reason: 'no-button' };
      const before = btn.getAttribute('aria-pressed') === 'true';
      btn.click();
      const changed = await waitFor(() => (btn.getAttribute('aria-pressed') === 'true') !== before, 2500, 100);
      return { ok: !!changed, pressed: btn.getAttribute('aria-pressed') === 'true' };
    },
  };

  document.addEventListener(TO_MAIN, async (e) => {
    let msg;
    try { msg = JSON.parse(e.detail); } catch { return; }
    if (!msg || typeof msg.method !== 'string' || !Object.prototype.hasOwnProperty.call(methods, msg.method)) {
      if (msg && msg.id) send({ id: msg.id, ok: false, error: 'unknown method' });
      return;
    }
    try {
      const result = await methods[msg.method](msg.args || {});
      send({ id: msg.id, ok: true, result });
    } catch (err) {
      send({ id: msg.id, ok: false, error: String((err && err.message) || err) });
    }
  });

  // ---------------------------------------------------------------- player state stream
  function snapshot() {
    const p = watchPlayer();
    if (!p || typeof p.getPlayerState !== 'function') return null;
    let data = {};
    try { data = p.getVideoData() || {}; } catch { /* not ready */ }
    const call = (m, d = null) => { try { const v = p[m](); return v === undefined ? d : v; } catch { return d; } };
    return {
      videoId: data.video_id || null,
      state: call('getPlayerState', -1),
      time: call('getCurrentTime', 0),
      duration: call('getDuration', 0),
      muted: call('isMuted', false),
      volume: call('getVolume', 100),
      rate: call('getPlaybackRate', 1),
      loaded: call('getVideoLoadedFraction', 0),
      aspect: call('getVideoAspectRatio', null),
      ad: p.classList.contains('ad-showing'),
      isLive: !!data.isLive,
    };
  }

  let boundPlayer = null;
  let lastSent = '';
  function emitState(force) {
    const s = snapshot();
    if (!s) return;
    const key = `${s.videoId}|${s.state}|${s.ad}|${s.muted}`;
    if (force || key !== lastSent) { lastSent = key; push('player-state', s); }
  }

  function bindPlayer() {
    const p = watchPlayer();
    if (!p || p === boundPlayer || typeof p.addEventListener !== 'function') return;
    boundPlayer = p;
    try { p.addEventListener('onStateChange', () => emitState(true)); } catch { /* old API */ }
    new MutationObserver(() => emitState(false)).observe(p, { attributes: true, attributeFilter: ['class'] });
    emitState(true);
  }

  // Ticks only while Instant is active and the tab is visible. The player is bound in a hidden tab too: its state
  // changes still reach Instant (it may only have become the watch player after the tab was hidden).
  setInterval(() => {
    if (!active()) return;
    bindPlayer();
    if (document.hidden) return;
    const s = snapshot();
    if (s) push('player-tick', s);
    emitState(false);
  }, 250);

  // ---------------------------------------------------------------- navigation events
  document.addEventListener('yt-page-data-updated', onAppReady);

  document.addEventListener('yt-navigate-start', (e) => {
    const d = e.detail || {};
    const url = d.url || d.endpoint?.commandMetadata?.webCommandMetadata?.url || null;
    push('navigate-start', { url, pageType: d.pageType || null, videoId: d.endpoint?.watchEndpoint?.videoId || null });
  });

  let finishes = 0;
  document.addEventListener('yt-navigate-finish', (e) => {
    onAppReady();
    const d = e.detail || {};
    const resp = d.response || {};
    const pageType = d.pageType || resp.page || pageTypeFromPath(location.pathname);
    lastPage = { url: location.href, pageType, response: resp.response || null };
    bindPlayer();
    // initial: YouTube's app reporting the page this document was loaded with (its first report, with no
    // navigation of its own before it), not a navigation.
    const msg = { url: location.href, pageType, videoId: currentVideoIdFromUrl(), initial: finishes++ === 0 };
    if (pageType === 'watch') {
      msg.response = resp.response || null;
      const pr = resp.playerResponse || null;
      msg.player = pr ? {
        playabilityStatus: pr.playabilityStatus ? {
          status: pr.playabilityStatus.status || null,
          reason: pr.playabilityStatus.reason || null,
        } : null,
        videoDetails: pr.videoDetails ? {
          videoId: pr.videoDetails.videoId,
          lengthSeconds: pr.videoDetails.lengthSeconds,
          isLive: !!pr.videoDetails.isLive,
          isLiveContent: !!pr.videoDetails.isLiveContent,
          title: pr.videoDetails.title,
          author: pr.videoDetails.author,
          channelId: pr.videoDetails.channelId,
        } : null,
      } : null;
    }
    push('navigate-finish', msg);
  });

  push('bridge-ready', { initialPath });
})();
