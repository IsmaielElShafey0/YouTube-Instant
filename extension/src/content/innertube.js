// Minimal InnerTube client (YouTube's internal API) that signs requests exactly like YouTube web does, so the
// calls run as the signed-in user. Requests are same-origin from the page, so the browser attaches cookies and
// the correct Origin header itself; nothing is sent anywhere except www.youtube.com.
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.innertube) return;

  const ORIGIN = location.origin;
  const SEARCH_PARAMS = { any: 'EgIQAQ==', medium: 'EgQQARgF', long: 'EgQQARgC' }; // videos only (+ 3–20 min / > 20 min)

  class InnertubeError extends Error {
    constructor(message, { status = 0, endpoint = '', loggedOut = false } = {}) {
      super(message);
      this.name = 'InnertubeError';
      this.status = status;
      this.endpoint = endpoint;
      this.loggedOut = loggedOut;
    }
  }

  function cookie(name) {
    for (const part of document.cookie.split(';')) {
      const p = part.trim();
      const i = p.indexOf('=');
      if (i > 0 && p.slice(0, i) === name) return p.slice(i + 1);
    }
    return null;
  }

  async function sha1Hex(text) {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * "SAPISIDHASH <ts>_<sha1>[_u] SAPISID1PHASH … SAPISID3PHASH …" — the SHA-1 input is
   * "[USER_SESSION_ID ]<ts> <cookie> <origin>"; the "_u" suffix is added only when the session id was hashed in.
   */
  async function authorization(cfg) {
    const main = cookie('SAPISID') || cookie('__Secure-3PAPISID');
    const p1 = cookie('__Secure-1PAPISID');
    const p3 = cookie('__Secure-3PAPISID');
    if (!main && !p1 && !p3) return null;
    const ts = Math.floor(Date.now() / 1000);
    const user = cfg.userSessionId ? String(cfg.userSessionId) : '';
    const prefix = user ? `${user} ` : '';
    const suffix = user ? '_u' : '';
    const out = [];
    for (const [scheme, sid] of [['SAPISIDHASH', main], ['SAPISID1PHASH', p1], ['SAPISID3PHASH', p3]]) {
      if (sid) out.push(`${scheme} ${ts}_${await sha1Hex(`${prefix}${ts} ${sid} ${ORIGIN}`)}${suffix}`);
    }
    return out.join(' ');
  }

  function buildContext(cfg) {
    const ctx = JSON.parse(JSON.stringify(cfg.context || {}));
    delete ctx.clickTracking;
    if (cfg.delegatedSessionId) {
      ctx.user = ctx.user || {};
      ctx.user.onBehalfOfUser = cfg.delegatedSessionId;
      if (cfg.serializedDelegationContext) ctx.user.serializedDelegationContext = cfg.serializedDelegationContext;
    }
    return ctx;
  }

  async function headersFor(cfg, auth) {
    const h = {
      'Content-Type': 'application/json',
      'X-Youtube-Bootstrap-Logged-In': String(!!cfg.loggedIn),
      'X-Youtube-Client-Name': String(cfg.clientNameId || 1),
      'X-Youtube-Client-Version': String(cfg.clientVersion || ''),
    };
    if (cfg.eomVisitorData) h['X-Goog-EOM-Visitor-Id'] = cfg.eomVisitorData;
    else if (cfg.visitorData) h['X-Goog-Visitor-Id'] = cfg.visitorData;
    if (auth && cfg.loggedIn) {
      const a = await authorization(cfg);
      if (a) {
        h.Authorization = a;
        h['X-Goog-AuthUser'] = String(Number(cfg.sessionIndex) || 0);
        h['X-Origin'] = ORIGIN;
        if (cfg.delegatedSessionId) h['X-Goog-PageId'] = cfg.delegatedSessionId;
      }
    }
    return h;
  }

  let cfgPromise = null;
  function init(force = false) {
    if (!cfgPromise || force) {
      cfgPromise = YTI.bridge.ready()
        .then(() => YTI.bridge.call('getConfig'))
        .then((cfg) => { api.config = cfg; api.loggedIn = !!cfg.loggedIn; return cfg; })
        .catch((e) => { cfgPromise = null; throw e; });
    }
    return cfgPromise;
  }

  const isLoggedOutResponse = (json) =>
    !!(json && json.responseContext && json.responseContext.mainAppWebResponseContext &&
       json.responseContext.mainAppWebResponseContext.loggedOut === true);

  /** POST /youtubei/v1/<endpoint>. One retry on network errors / 5xx. */
  async function call(endpoint, body, { auth = true, signal, requireAuth = false } = {}) {
    const cfg = await init();
    const payload = JSON.stringify({ context: buildContext(cfg), ...(body || {}) });
    let lastError = null;
    let useAuth = auth;
    for (let attempt = 0; attempt < 2; attempt++) {
      let res;
      try {
        res = await fetch(`${ORIGIN}/youtubei/v1/${endpoint}?prettyPrint=false`, {
          method: 'POST', mode: 'same-origin', credentials: 'same-origin',
          headers: await headersFor(cfg, useAuth), body: payload, signal,
        });
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        lastError = e;
        if (attempt === 0) { await YTI.util.sleep(500); continue; }
        throw new InnertubeError(`${endpoint}: network error`, { endpoint });
      }
      if (res.status >= 500 && attempt === 0) { lastError = new InnertubeError(`${endpoint}: HTTP ${res.status}`, { status: res.status, endpoint }); await YTI.util.sleep(500); continue; }
      if (res.status === 401 && useAuth && !requireAuth && attempt === 0) {
        // A rejected signature should not break read-only calls: retry them anonymously.
        YTI.warn(`${endpoint}: signed request rejected (401), retrying without account`);
        useAuth = false;
        continue;
      }
      let json = null;
      try { json = await res.json(); } catch { /* non-JSON body */ }
      if (!res.ok || !json || json.error) {
        throw new InnertubeError(`${endpoint}: HTTP ${res.status}`, { status: res.status, endpoint, loggedOut: res.status === 401 });
      }
      if (requireAuth && isLoggedOutResponse(json)) {
        throw new InnertubeError(`${endpoint}: not signed in`, { status: res.status, endpoint, loggedOut: true });
      }
      const vd = json.responseContext && json.responseContext.visitorData;
      if (vd && !cfg.eomVisitorData) cfg.visitorData = vd;
      return json;
    }
    throw lastError || new InnertubeError(`${endpoint}: failed`, { endpoint });
  }

  const api = {
    InnertubeError,
    config: null,
    loggedIn: false,
    init,
    call,
    isLoggedOutResponse,
    searchParams: (length) => SEARCH_PARAMS[length] || SEARCH_PARAMS.any,

    browse: (browseId, params) => call('browse', params ? { browseId, params } : { browseId }),
    browseContinuation: (token) => call('browse', { continuation: token }),
    search: (query, params) => call('search', params ? { query, params } : { query }),
    searchContinuation: (token) => call('search', { continuation: token }),
    next: (videoId) => call('next', { videoId, racyCheckOk: false, contentCheckOk: false }),
    nextContinuation: (token) => call('next', { continuation: token }),

    feedback: (tokens) => call('feedback', {
      feedbackTokens: tokens, isFeedbackTokenUnencrypted: false, shouldMerge: tokens.length > 1,
    }, { requireAuth: true }),

    async setWatchLater(videoId, add) {
      const action = add
        ? { addedVideoId: videoId, action: 'ACTION_ADD_VIDEO' }
        : { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: videoId };
      const json = await call('browse/edit_playlist', { playlistId: 'WL', actions: [action] }, { requireAuth: true });
      if (json.status && json.status !== 'STATUS_SUCCEEDED') throw new InnertubeError(`edit_playlist: ${json.status}`, { endpoint: 'browse/edit_playlist' });
      return json;
    },

    /** kind: 'like' | 'dislike' | 'removelike'; params are the likeEndpoint params from /next when known. */
    rate: (videoId, kind, params) => call(`like/${kind}`, params ? { target: { videoId }, params } : { target: { videoId } }, { requireAuth: true }),

    subscribe: (channelId, params) => call('subscription/subscribe', params ? { channelIds: [channelId], params } : { channelIds: [channelId] }, { requireAuth: true }),
  };

  YTI.innertube = api;
})();
