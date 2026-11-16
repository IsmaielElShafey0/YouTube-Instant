// Drives YouTube's own watch-page player through the bridge and turns its raw state stream into
// feed-level events for the current ("expected") video.
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.PlayerController) return;

  const PLAYING = 1, ENDED = 0, PAUSED = 2, BUFFERING = 3, UNSTARTED = -1, CUED = 5;

  function pageTypeOf(nav) {
    if (nav.pageType) return nav.pageType;
    const url = nav.url || '';
    return /^(https:\/\/www\.youtube\.com)?\/watch\b/.test(url) ? 'watch' : 'other';
  }

  /**
   * Events: tick(snapshot) state(snapshot) started({videoId, ad}) ended({videoId}) digest({videoId, digest})
   * unplayable({videoId, status, reason}) muted-autoplay({videoId}) stalled({videoId, ad}) foreign({videoId, url})
   * left-watch({url, pageType}) nav-error({videoId, error})
   */
  class PlayerController extends YTI.util.Emitter {
    constructor() {
      super();
      this.expectedId = null;
      this.snapshot = null;
      this.startedFor = null;
      this.endedFor = null;
      this.digestFor = null;
      this.refusedFor = null;     // video id 'unplayable' was emitted for
      this.pendingNavId = null;   // video id of a navigation we initiated and has not started yet
      this.inflight = new Map();  // videoId → when we asked for it; a superseded one finishing late is not "foreign"
      this.lastFinish = null;     // the most recent watch navigate-finish (for adopting a video YouTube already loaded)
      this.navStartedFor = null;  // video id of the latest watch navigation YouTube actually began
      this.seq = 0;
      this.watchdog = 0;
      YTI.bridge.on('player-tick', (s) => this._onSnapshot(s, true));
      YTI.bridge.on('player-state', (s) => this._onSnapshot(s, false));
      YTI.bridge.on('navigate-start', (d) => this._onNavStart(d));
      YTI.bridge.on('navigate-finish', (d) => this._onNavFinish(d));
    }

    _reset(videoId) {
      this.expectedId = videoId;
      this.startedFor = null;
      this.endedFor = null;
      this.digestFor = null;
      this.refusedFor = null;
      clearTimeout(this.watchdog);
    }

    /** Navigate YouTube to the item's watch page. */
    async open(item, { startSeconds = 0 } = {}) {
      this._reset(item.id);
      this.pendingNavId = item.id;
      this.navStartedFor = null;
      this.inflight.set(item.id, Date.now());
      const seq = ++this.seq;
      try {
        await YTI.bridge.call('navigate', { videoId: item.id, endpoint: item.endpoint || null, startSeconds });
      } catch (error) {
        if (seq === this.seq) this.emit('nav-error', { videoId: item.id, error });
      }
    }

    /**
     * Take over the video YouTube is already showing (no navigation). Used when Instant starts on a watch page
     * or when YouTube navigated by itself (autoplay, end-screen click, browser back).
     */
    async adopt(videoId, { fetchDigest = true } = {}) {
      this._reset(videoId);
      this.pendingNavId = null;
      ++this.seq;
      if (!fetchDigest) {
        // YouTube navigated by itself. When that navigation already finished, take its data now; otherwise
        // started/digest arrive with it.
        const f = this.lastFinish;
        if (f && f.videoId === videoId) {
          const playable = f.response ? this._emitDigest(videoId, f.response, f.player || null) : true;
          if (playable) this._armWatchdog(videoId);
        }
        return;
      }
      let s = this.snapshot;
      try { s = (await YTI.bridge.call('snapshot')) || s; } catch { /* keep the last one */ }
      if (this.expectedId !== videoId) return;
      if (s && s.videoId === videoId) {
        this.snapshot = s;
        // A video that is already loaded counts as started even when it is paused or over (its end screen shows,
        // and the next tick reports 'ended').
        if (this.startedFor !== videoId && [PLAYING, PAUSED, BUFFERING, ENDED].includes(s.state)) {
          this.startedFor = videoId;
          this.emit('started', { videoId, ad: !!s.ad });
        }
      }
      // Whether YouTube refused this video (age check, sign-in, region) is in its own page load's player data, or,
      // before YouTube's app reported that page (right after a reload), in the player itself.
      const f = this.lastFinish;
      let player = f && f.videoId === videoId ? f.player || null : null;
      if (!player || !player.playabilityStatus) {
        let ps = null;
        try { ps = await YTI.bridge.call('playability', { videoId }); } catch { /* unknown */ }
        if (this.expectedId !== videoId) return;
        if (ps) player = Object.assign({}, player, { playabilityStatus: ps });
      }
      const ps = player && player.playabilityStatus;
      const refused = !!(ps && ps.status && ps.status !== 'OK');
      if (!refused && this.startedFor !== videoId) this._armWatchdog(videoId);   // never nudge (or mute) a refusal
      // A fresh /next response: YouTube mutates its own page data in place (comments it has loaded, sidebar
      // pages), and its like / subscription state there dates from the page load.
      let response = null;
      try { response = await YTI.innertube.next(videoId); } catch { /* fall back to the page's data */ }
      if (!response) {
        try {
          const page = await YTI.bridge.call('getPageData');
          if (page && page.pageType === 'watch') response = page.response;
        } catch { /* digest is optional */ }
      }
      if (this.expectedId !== videoId) return;
      if (response) this._emitDigest(videoId, response, player);
      else if (refused) this._refused(videoId, ps);
    }

    /** Emits 'digest' (and 'unplayable' when YouTube refuses the video). Returns false only for an unplayable one. */
    _emitDigest(videoId, response, player) {
      let digest = null;
      try { digest = YTI.parsers.parseWatch(response, player); } catch (e) { YTI.warn('parseWatch failed', e); }
      if (!digest) return true;
      if (digest.videoId && digest.videoId !== videoId) return true;
      this.digestFor = videoId;
      this.emit('digest', { videoId, digest });
      const status = digest.playability && digest.playability.status;
      if (status && status !== 'OK') { this._refused(videoId, { status, reason: digest.playability.reason }); return false; }
      return true;
    }

    /** 'unplayable', once per video we expect: after a reload both adopt() and YouTube's page report carry it. */
    _refused(videoId, ps) {
      if (this.refusedFor === videoId) return;
      this.refusedFor = videoId;
      this.emit('unplayable', { videoId, ...ps });
    }

    /**
     * Forget the pending video, its autoplay watchdog and a navigation still waiting for YouTube's app (Instant was
     * closed, or its feed replaced). keepNav: Instant was closed to keep watching that video on YouTube, so a waiting
     * navigation still goes out once YouTube's app runs.
     */
    stop({ keepNav = false } = {}) {
      clearTimeout(this.watchdog);
      this.seq++;
      this.expectedId = null;
      this.pendingNavId = null;
      YTI.bridge.call(keepNav ? 'commitNavigate' : 'cancelNavigate').catch(() => {});
    }

    /** One of our own recent navigations, superseded by a newer one (fast swipes): not a foreign video. */
    _isStaleOwn(videoId) {
      const t = this.inflight.get(videoId);
      return t !== undefined && Date.now() - t < 10000;
    }

    _onNavStart(d) {
      const type = pageTypeOf(d);
      if (type !== 'watch') { this.emit('left-watch', { url: d.url, pageType: d.pageType }); return; }
      if (d.videoId) this.navStartedFor = d.videoId;
      if (d.videoId && d.videoId !== this.pendingNavId && d.videoId !== this.expectedId && !this._isStaleOwn(d.videoId)) {
        this.emit('foreign', { videoId: d.videoId, url: d.url });
      }
    }

    _onNavFinish(d) {
      const type = pageTypeOf(d);
      if (type !== 'watch') return; // left-watch is reported on navigate-start
      if (!d.videoId) return;
      const staleOwn = this._isStaleOwn(d.videoId);
      this.inflight.delete(d.videoId);
      for (const [id, t] of this.inflight) if (Date.now() - t > 10000) this.inflight.delete(id);
      this.lastFinish = d;
      if (d.videoId !== this.expectedId) {
        // YouTube's app reporting the page it was loaded with (after a reload) is no navigation: Instant may already
        // have moved on from that page's video (a swipe right after the reload, its navigation still queued).
        if (d.videoId !== this.pendingNavId && !staleOwn && !d.initial) this.emit('foreign', { videoId: d.videoId, url: d.url });
        return;
      }
      this.pendingNavId = null;
      let playable = true;
      if (d.response) playable = this._emitDigest(d.videoId, d.response, d.player || null);
      else if (d.player && d.player.playabilityStatus && d.player.playabilityStatus.status && d.player.playabilityStatus.status !== 'OK') {
        this._refused(d.videoId, d.player.playabilityStatus);
        playable = false;
      }
      // Nothing to nudge (or mute) for a video YouTube refused, also not by a watchdog adopt() armed before this.
      if (playable) this._armWatchdog(d.videoId);
      else clearTimeout(this.watchdog);
    }

    /** If YouTube did not start playback on its own (autoplay policy), nudge it; finally fall back to muted autoplay. */
    _armWatchdog(videoId) {
      clearTimeout(this.watchdog);
      const seq = this.seq;
      const stillWaiting = () => seq === this.seq && this.expectedId === videoId && this.startedFor !== videoId
        && document.documentElement.classList.contains('yti-active');   // never touch regular YouTube's player
      const idle = () => {
        const s = this.snapshot;
        return !s || s.videoId !== videoId || [UNSTARTED, CUED, PAUSED].includes(s.state);
      };
      this.watchdog = setTimeout(async () => {
        if (!stillWaiting() || !idle()) return;
        try { await this.play(); } catch { /* ignore */ }
        this.watchdog = setTimeout(async () => {
          if (!stillWaiting() || !idle()) return;
          // An ad that won't start is left to the viewer (YouTube's own ad controls); ads are never muted by us, so
          // neither is a player whose state is unknown (it may be in an ad).
          if (!this.snapshot) return;
          if (this.snapshot.ad) { this.emit('stalled', { videoId, ad: true }); return; }
          try { await this.mute(); await this.play(); } catch { return; }
          this.emit('muted-autoplay', { videoId });
        }, 1800);
      }, 2500);
    }

    _onSnapshot(s, isTick) {
      if (!s) return;
      this.snapshot = s;
      const id = this.expectedId;
      if (id && s.videoId === id) {
        if (this.startedFor !== id && (s.state === PLAYING || (s.state === BUFFERING && (s.ad || s.time > 0.2)))) {
          this.startedFor = id;
          this.pendingNavId = null;
          clearTimeout(this.watchdog);
          this.emit('started', { videoId: id, ad: !!s.ad });
        }
        if (s.state === ENDED && !s.ad && this.endedFor !== id && this.startedFor === id) {
          this.endedFor = id;
          this.emit('ended', { videoId: id });
        } else if (s.state === PLAYING && this.endedFor === id) {
          this.endedFor = null;   // replayed after its end: leaving it is a skip again, and its next end counts
        }
      }
      this.emit(isTick ? 'tick' : 'state', s);
    }

    get isPlaying() { return !!this.snapshot && this.snapshot.state === PLAYING; }

    play() { return YTI.bridge.player('playVideo'); }
    pause() { return YTI.bridge.player('pauseVideo'); }
    toggle() { return this.isPlaying ? this.pause() : this.play(); }
    seek(sec) { return YTI.bridge.player('seekTo', Math.max(0, sec), true); }
    seekBy(sec) { return YTI.bridge.player('seekBy', sec); }
    mute() { return YTI.bridge.player('mute'); }
    unmute() { return YTI.bridge.player('unMute'); }
    setRate(rate) { return YTI.bridge.player('setPlaybackRate', rate); }
    preload(videoId) { return YTI.bridge.player('preloadVideoById', videoId).catch(() => null); }
  }

  PlayerController.STATES = { PLAYING, ENDED, PAUSED, BUFFERING, UNSTARTED, CUED };
  YTI.PlayerController = PlayerController;
})();
