// The controller: lifecycle (activate / deactivate), feed + navigation, input (wheel, keys, touch),
// player events, account actions and messages from the popup/background.
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.app) return;

  const { formatTime, copyText, isTypingTarget, sleep } = YTI.util;
  const DISMISS_KEY = 'yti:dismissed';
  const LAUNCHER_KEY = 'yti:launcher-hidden';
  const RESUME_KEY = 'yti:resume';    // the open feed, so a reload (F5, tab discard) comes back to Instant
  const SLIDE_LOCK_MS = 340;
  const DIGEST_CACHE = 30;
  const QUICK_SKIP_SEC = 8;           // dwell below this counts as a quick skip
  const INVESTED_SEC = 20;            // watched this long: a single wheel notch no longer swipes it away
  const SEEN_DAYS = 14;
  const SEEN_MAX = 5000;
  const STREAK_BREAK = 15;            // quick skips in a row before we suggest something else
  const HANDS_OFF_LIMIT = 3;          // auto-advances in a row without input before we stop
  const UNPLAYABLE_LIMIT = 3;         // videos in a row YouTube refused before we stop skipping by ourselves
  const ADVANCE_COUNTDOWN_SEC = 4;
  const LOAD_SLOW_MS = 15000;
  const SLEEP_STEPS = [null, 15, 30, 60, 'video'];   // the sleep timer button goes through these (minutes; the end of the video)

  const S = {
    inited: false,
    active: false,
    starting: false,
    startGen: 0,            // counts activations: a start closed meanwhile stops at its next step
    view: null,
    player: null,
    feed: null,
    source: null,
    homeChips: [],
    index: -1,
    item: null,
    digest: null,
    digests: new Map(),
    rating: null,
    saved: null,
    subscribed: null,
    comments: null,
    commentsFor: null,
    pendingComments: false,
    navLockedUntil: 0,
    sliding: false,
    loadTimer: 0,
    preloadTimer: 0,
    idleTimer: 0,
    unplayableTimer: 0,
    hotDone: new Set(),
    notInterested: new Set(),
    pageType: null,
    immersive: false,
    wheel: { accum: 0, lastTs: 0, locked: false, lockedAt: 0, hinted: null, hintTimer: 0 },
    touch: null,
    stats: { startedAt: 0, sampled: 0, liked: 0, saved: 0, activeMs: 0, lastTick: 0, remindedAt: 0 },
    breakTimer: 0,
    lastAspect: 16 / 9,
    positions: new Map(),   // videoId → last playback second (Back returns to the exact moment)
    dwellStart: 0,          // when the current video started playing (performance.now())
    advanceTimer: 0,
    handsOff: 0,            // consecutive auto-advances without user input
    quickSkips: 0,
    streakPending: false,   // show "Nothing landing?" once the next video plays
    unplayableRun: 0,       // videos in a row that YouTube refused to play
    waitingForMore: false,
    adWait: null,           // id of the current video while its own ad plays (its load timer restarts after the ad)
    leftId: null,           // the video just swiped away from, until the player shows another one
    adopting: false,        // starting on a watch page: its video, shown while the feed loads, becomes the first item
    consentAnswer: null,    // resolves the first-run notice while it waits for an answer
    cardPause: null,        // a card paused the video: 'pending', then 'paused' once YouTube reports the pause
    quietPending: false,    // hidden tab: another tab started playing while this one was in an ad (pause after it)
    seen: new Map(),        // videoId → timestamp of a quick skip (persisted, 14 days)
    wantCoach: false,       // show the swipe coach once the first video really plays
    sleep: { mode: 'off', mins: 0, at: 0, timer: 0, tries: 0 },   // sleep timer: 'off' | 'time' (pause at `at`) | 'video' (stop when it ends)
  };

  const settings = () => YTI.settings.get();
  const session = {
    get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* blocked */ } },
  };
  const loggedIn = () => !!(YTI.innertube && YTI.innertube.loggedIn);
  /** This page load is a reload, a Back / Forward return or a restored tab — not a link or a typed address. */
  const reloaded = () => {
    try {
      if (document.wasDiscarded) return true;
      const t = (performance.getEntriesByType('navigation')[0] || {}).type;
      return t === 'reload' || t === 'back_forward';
    } catch { return false; }
  };

  // ------------------------------------------------------------------ sources
  const SOURCE_LABELS = { home: 'For you', subscriptions: 'Subscriptions', watchlater: 'Watch later' };

  function defaultSource() {
    let type = settings().defaultFeed;
    if (!loggedIn() && type !== 'home') type = 'home';
    return { type, label: SOURCE_LABELS[type] };
  }

  function tabsModel() {
    const li = loggedIn();
    const hint = 'Sign in to YouTube to use this feed';
    return [
      { id: 'home', label: 'For you' },
      { id: 'subscriptions', label: 'Subscriptions', disabled: !li, hint: li ? undefined : hint },
      { id: 'watchlater', label: 'Watch later', disabled: !li, hint: li ? undefined : hint },
    ];
  }

  function renderTabs() {
    const src = S.source;
    const tabIds = ['home', 'subscriptions', 'watchlater'];
    const active = src && (tabIds.includes(src.type) ? src.type : src.type === 'chip' ? 'home' : null);
    let pill = null;
    if (src && src.type === 'search') pill = { kind: 'search', text: src.query };
    else if (src && src.type === 'related') pill = { kind: 'related', text: src.label };
    else if (src && src.type === 'page') pill = { kind: 'page', text: src.label };
    S.view.setTabs({ tabs: tabsModel(), active, source: pill });
    const showChips = src && (src.type === 'home' || src.type === 'chip');
    S.view.setChips(showChips ? S.homeChips : [], src && src.type === 'chip' ? src.chipToken : null);
  }

  // ------------------------------------------------------------------ lifecycle
  async function init() {
    if (S.inited) return;
    S.inited = true;
    await YTI.settings.load();
    S.player = new YTI.PlayerController();
    bindPlayer();
    S.view = new YTI.View(viewHandlers());
    S.view.setKeepClear(settings().keepOverlayHidden);
    S.view.setCover(settings().thumbnailMode);
    S.view.setAccent(settings().accent);
    S.view.mount();
    bindInput();
    bindMessages();
    YTI.settings.on('change', onSettingsChanged);
    YTI.bridge.on('navigate-finish', onAnyNavigateFinish);
    YTI.bridge.on('fullscreen', onFullscreenChange);
    YTI.bridge.ready().catch((e) => YTI.warn(e.message));

    loadSeen();
    bindTabs();
    // The open feed is kept for a reload only: a tab that left YouTube with Instant open and later follows a link
    // back here gets regular YouTube.
    if (!reloaded()) session.set(RESUME_KEY, null);

    // Until YouTube's app reports the page (seconds on a slow load): from the address, as the bridge does.
    const path = location.pathname;
    S.pageType = path === '/' ? 'browse' : path.startsWith('/watch') ? 'watch' : path.startsWith('/results') ? 'search'
      : path.startsWith('/playlist') ? 'playlist' : path.startsWith('/shorts') ? 'shorts'
      : /^\/(@|channel\/|c\/|user\/)/.test(path) ? 'channel' : null;
    // Back to a page the browser kept in its back/forward cache (no new page load): the same rules as a load.
    window.addEventListener('pageshow', (e) => { if (e.persisted) startUnasked().then((started) => { if (!started) updateLauncher(); }); });
    if (!(await startUnasked())) {
      document.documentElement.classList.remove('yti-booting');
      updateLauncher();
    }
  }

  /**
   * Start without a click: auto-start on Home, or come back after a reload (F5, a restored or discarded tab) while
   * Instant was open. Never in a tab the user hasn't looked at yet (opened in the background), and an auto-start
   * never adds a second soundtrack while another YouTube tab is playing. Resolves to true when Instant started.
   */
  let unasked = null;
  function startUnasked() {
    if (!unasked) unasked = (async () => {
      const plan = () => {
        if (S.active || S.starting || session.get(DISMISS_KEY)) return null;
        const path = location.pathname, watch = path.startsWith('/watch');
        // Back after a reload wherever Instant was open (also a page it was started on, showing a card).
        if (session.get(RESUME_KEY) !== null) return { source: savedSource(), fromCurrent: watch };
        // Not over a video the user keeps watching in YouTube's miniplayer while browsing Home.
        if (path === '/' && settings().autoStart && !miniplayerUp()) return { source: null, fromCurrent: false, auto: true };
        return null;
      };
      if (!plan()) return false;
      await whenVisible();
      let p = plan();
      let gate = null;
      if (p && p.auto) {
        const ask = askOtherTabs();
        if (await ask.quick) { YTI.log('another YouTube tab is playing: no auto-start'); return false; }
        gate = ask.settled;
      }
      p = plan();
      if (!p) return false;
      await activate(p.source, { fromCurrent: p.fromCurrent, gate: p.auto ? gate : null });
      return S.active;
    })().finally(() => { unasked = null; });
    return unasked;
  }

  function whenVisible() {
    if (!document.hidden) return Promise.resolve();
    return new Promise((resolve) => {
      const onVis = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', onVis); resolve(); } };
      document.addEventListener('visibilitychange', onVis);
    });
  }

  /**
   * The feed to come back to after a reload (sessionStorage survives reloads, tab discards and session restore).
   * A topic chip comes back as For you, swiped search results as that search; a swiped channel or playlist page
   * can't be rebuilt, so it comes back as the default feed.
   */
  function rememberSource(src) {
    let keep = { type: null };
    if (src && ['home', 'subscriptions', 'watchlater', 'search', 'related'].includes(src.type)) {
      keep = { type: src.type, label: src.label || null, query: src.query || null, videoId: src.videoId || null };
    } else if (src && src.type === 'chip') keep = { type: 'home' };
    else if (src && src.type === 'page' && src.query) keep = { type: 'search', query: src.query };
    session.set(RESUME_KEY, JSON.stringify(keep));
  }

  function savedSource() {
    let s = null;
    try { s = JSON.parse(session.get(RESUME_KEY) || 'null'); } catch { /* corrupt: use the default feed */ }
    if (!s || typeof s !== 'object') return null;
    if (['home', 'subscriptions', 'watchlater'].includes(s.type)) return { type: s.type, label: SOURCE_LABELS[s.type] };
    if (s.type === 'search' && typeof s.query === 'string' && s.query) return { type: 'search', query: s.query, label: s.query };
    if (s.type === 'related' && /^[\w-]{11}$/.test(s.videoId || '')) return { type: 'related', videoId: s.videoId, label: String(s.label || 'this video') };
    return null;
  }

  /**
   * gate (an auto-start only): resolves true when another YouTube tab answered late that it plays with sound; the
   * start then stops before its first video plays.
   */
  async function activate(source, { fromCurrent = false, gate = null } = {}) {
    if (S.starting && S.active) return;   // a start that was closed again (still unwinding) doesn't block a new one
    if (S.active) { if (source) await startFeed(source); return; }
    const gen = ++S.startGen;
    const live = () => S.active && gen === S.startGen;   // false once closed (or started again) meanwhile
    S.starting = true;
    S.active = true;
    // Nothing of the last session counts until this one has its own feed (e.g. a 'foreign' page report meanwhile).
    S.feed = null;
    S.item = null;
    S.index = -1;
    S.adopting = fromCurrent;
    S.stats = { startedAt: Date.now(), sampled: 0, liked: 0, saved: 0, activeMs: 0, lastTick: Date.now(), remindedAt: 0 };
    session.set(DISMISS_KEY, null);
    // A late yes closes it at once, whatever it shows by then (loading, a card), as long as no video of its own plays.
    if (gate) gate.then((yes) => { if (yes && live() && !S.item) { YTI.log('another YouTube tab is playing: no auto-start'); deactivate({ reason: 'quiet' }); } });
    try {
      const v = S.view;
      // Any full screen now is YouTube's (its player, or its whole page): it would stay above the feed. YouTube must
      // see it end, so this waits for the change before html.yti-active is set (from then on the bridge keeps
      // full-screen changes from YouTube); otherwise YouTube stays in its full-screen layout, even after Instant.
      if (document.fullscreenElement) {
        const left = new Promise((r) => {
          const done = () => { if (document.fullscreenElement) return; document.removeEventListener('fullscreenchange', done); r(); };
          document.addEventListener('fullscreenchange', done);
          setTimeout(() => { document.removeEventListener('fullscreenchange', done); r(); }, 1000);
        });
        if (await document.exitFullscreen().then(() => true, () => false)) await left;
        if (!live()) return;   // closed again meanwhile (the shortcut pressed twice): nothing of Instant is up yet
      }
      v.showLauncher({ visible: false });
      v.setActive(true);
      document.documentElement.classList.remove('yti-booting');
      // The page's own video, or its ad (Instant started on a watch page), stays in view while the feed loads.
      const sn = S.player.snapshot;
      v.setPlayerReady(!!(fromCurrent && sn && (sn.ad || pageVideoShown(sn))));
      if (fromCurrent && sn && sn.ad) noteAd(sn);
      v.setLoading({ text: 'Loading your feed…' });
      v.layout();
      await YTI.bridge.ready();
      if (!live()) return;
      // YouTube's miniplayer has the player: a watch navigation would only load into it, with no page change for
      // Instant to follow. Its video goes back to its watch page first (where Instant takes it over, see launch()).
      if (miniplayerUp() && !(await expandMiniplayer()) && live()) closeMiniplayer();
      if (!live()) return;
      if (!(await firstRunConsent()) || !live()) return;
      try { await YTI.innertube.init(); } catch (e) { YTI.warn('innertube init failed', e); }
      if (!live()) return;   // closed while starting: no feed (its first video would play on regular YouTube)
      // Resolved only now: whether the user is signed in is known after innertube.init().
      if (!source || (!loggedIn() && ['subscriptions', 'watchlater'].includes(source.type))) source = defaultSource();
      startBreakTimer();
      await startFeed(source, { adoptCurrent: fromCurrent, gate });
      // The swipe coach appears once the first video really plays (not over a sign-in message or an ad).
      if (live()) S.wantCoach = !YTI.settings.getLocal('onboarded');
    } catch (e) {
      YTI.warn('activation failed', e);
      if (!live()) return;
      S.view.setLoading(null);
      S.view.showMessage({
        kind: 'error', title: 'Instant could not start',
        text: 'Something went wrong while loading. You can retry or go back to YouTube.',
        actions: [{ id: 'retry', label: 'Retry', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
      });
    } finally {
      if (gen === S.startGen) S.starting = false;
    }
  }

  /**
   * First use in this browser: before the YouTube sign-in is used, Instant says what it handles and asks (the Chrome
   * Web Store's disclosure rule). Resolves true once agreed, false on "Not now" or if Instant is closed.
   */
  function firstRunConsent() {
    if (YTI.settings.getLocal('consented')) return Promise.resolve(true);
    S.view.setLoading(null);
    S.view.showMessage({
      kind: 'signin', title: 'Before you start',
      text: 'Instant uses your YouTube sign-in in this browser to load your feeds, and to like, save or subscribe when you ask. Your settings and the videos you skip stay in this browser. Nothing goes anywhere but YouTube.',
      actions: [{ id: 'consent', label: 'Agree and start', primary: true }, { id: 'exit', label: 'Not now' }],
    });
    return new Promise((resolve) => { S.consentAnswer = resolve; });
  }

  /** YouTube's miniplayer holds the player (it went to another page with the video still playing). */
  const miniplayerUp = () => !!document.querySelector('ytd-miniplayer #movie_player');

  /** The video in the address (a watch page), else null. */
  function addressVideoId() {
    try { return new URL(location.href).searchParams.get('v'); } catch { return null; }
  }

  /** The page's own video (not its ad) in the player, playing or paused: Instant is about to take it over. */
  function pageVideoShown(s) {
    const { PLAYING, PAUSED, BUFFERING } = YTI.PlayerController.STATES;
    return !!s && !s.ad && !!s.videoId && s.videoId === addressVideoId() && [PLAYING, PAUSED, BUFFERING].includes(s.state);
  }

  /** The miniplayer's own "Expand" button: back to its watch page. Resolves once YouTube reports it (false after 4 s). */
  function expandMiniplayer() {
    const btn = document.querySelector('ytd-miniplayer #movie_player .ytp-miniplayer-expand-watch-page-button');
    if (!btn) return Promise.resolve(false);
    return new Promise((resolve) => {
      let timer = 0, off = null;
      const done = (ok) => { clearTimeout(timer); if (off) off(); resolve(ok); };
      off = YTI.bridge.on('navigate-finish', (d) => { if (d && d.pageType === 'watch') done(true); });
      timer = setTimeout(() => done(false), 4000);
      btn.click();
    });
  }

  function closeMiniplayer() {
    const btn = document.querySelector('ytd-miniplayer #movie_player .ytp-miniplayer-close-button');
    if (btn) btn.click();
  }

  function deactivate({ reason = 'user' } = {}) {
    if (!S.active) return;
    S.active = false;
    // Back from signing in, Home starts Instant again (with the personal feed the sign-in card promised); so does a
    // later trip to Home after an auto-start that stopped by itself ('quiet': another tab plays).
    if (reason !== 'signin' && reason !== 'quiet') session.set(DISMISS_KEY, '1');
    session.set(RESUME_KEY, null);
    clearTimers();
    clearInterval(S.breakTimer);
    setSleep(null);
    // Its autoplay watchdog must not touch regular YouTube's player. A first navigation still waiting for YouTube's
    // app is dropped, except when the user keeps watching this video on YouTube (Enter, "Open on YouTube").
    S.player.stop({ keepNav: reason === 'commit' });
    const v = S.view;
    dropAsk();   // YouTube's Ask panel stays open on its own watch page
    v.closeDrawer();
    v.showHelp(false);
    v.showSettings(false);
    v.showOnboarding(false);
    S.wantCoach = false;
    S.streakPending = false;
    S.quietPending = false;
    S.adopting = false;
    if (S.consentAnswer) { S.consentAnswer(false); S.consentAnswer = null; }
    v.showMessage(null);
    v.setLoading(null);
    v.setAd(false);   // closed during an ad: the next start begins without it
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    S.immersive = false;
    v.setImmersive(false);
    v.setYtMenu(false);
    switchMiniplayerRow(false);
    v.setActive(false);
    document.documentElement.classList.remove('yti-booting', 'yti-player-hidden');
    window.dispatchEvent(new Event('resize'));
    const { sampled, startedAt } = S.stats;
    if (reason !== 'left' && sampled >= 3) {
      const min = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
      v.toast(`Sampled ${sampled} videos in ${min} min${S.stats.saved ? ` · saved ${S.stats.saved}` : ''}`);
    }
    updateLauncher();
  }

  function clearTimers() {
    clearTimeout(S.loadTimer);
    clearTimeout(S.preloadTimer);
    clearTimeout(S.idleTimer);
    clearTimeout(S.unplayableTimer);
    clearTimeout(S.advanceTimer);
    S.advanceTimer = 0;
  }

  // ------------------------------------------------------------------ feed
  /**
   * fresh: fetched anew, not from the page's own data (the refresh button); skip: video ids to leave out (those
   * the feed being replaced has already shown).
   */
  async function startFeed(source, { adoptCurrent = false, keepCurrent = false, gate = null, fresh = false, skip = null } = {}) {
    const v = S.view;
    const keep = keepCurrent && S.item ? S.item : null;
    clearTimers();
    v.showMessage(null);
    v.closeDrawer();
    S.adopting = !!adoptCurrent;
    S.source = source;
    S.streakPending = false;
    rememberSource(source);
    renderTabs();
    if (!keep) {
      // Silence the previous feed's video while the new feed loads, and drop its navigation if YouTube's app
      // hasn't run yet (an empty or failed new feed must not play the old feed's first video behind its card).
      if (S.item && !adoptCurrent) S.player.pause().catch(() => {});
      const snap = S.player.snapshot;
      S.leftId = S.item && !adoptCurrent && snap && snap.videoId ? snap.videoId : null;
      S.player.stop();
      S.item = null;
      S.index = -1;
      // The page Instant started on stays in view while the feed loads: its ad (as in the tick handler), unlike the ad
      // of a video left, and the video it takes over.
      v.setPlayerReady(!!(snap && (snap.ad ? !leftAd(snap) && (adoptCurrent || S.starting) : adoptCurrent && pageVideoShown(snap))));
      v.setLoading({ text: source.type === 'search' ? `Searching “${source.query}”…` : `Loading ${source.label || 'your feed'}…` });
    }
    const useSeen = settings().seenMemory && !['watchlater', 'page'].includes(source.type);
    const feed = new YTI.Feed(source, {
      fresh,
      exclude: { has: (id) => S.notInterested.has(id) || (useSeen && seenRecently(id)) || (!!skip && skip.has(id)) },
    });
    S.feed = feed;
    feed.on('items', () => { if (S.feed === feed) refreshCounter(); });
    try {
      await feed.start();
    } catch (e) {
      if (S.feed !== feed || !S.active) return;
      YTI.warn('feed failed', e);
      feed.failed = true;
      v.setLoading(null);
      // A video Instant started on (its watch page, or "More like this") goes on playing, in Instant rather than
      // under the card; ↓ tries the feed again (go()).
      const current = keep || (adoptCurrent ? await adoptCurrentVideo() : null);
      if (S.feed !== feed || !S.active) return;
      if (current) {
        S.index = 0;
        feed.insertAt(0, current);
        renderCurrent({ navigate: false });
        if (!keep) S.player.adopt(current.id);
        v.toast(source.type === 'related' ? 'Couldn’t load similar videos — ↓ tries again' : 'Couldn’t load this feed — ↓ tries again');
        return;
      }
      v.showMessage({
        kind: 'error', title: 'Couldn’t load this feed', text: 'Check your connection and try again.',
        actions: [{ id: 'retry', label: 'Try again', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
      });
      return;
    }
    if (S.feed !== feed || !S.active) return;
    if ((source.type === 'home') && feed.chips && feed.chips.length) S.homeChips = feed.chips;
    renderTabs();
    v.setLoading(null);

    if (keep) {
      S.index = 0;
      feed.insertAt(0, keep);
      renderCurrent({ navigate: false });
      return;
    }
    if (adoptCurrent) {
      const adopted = await adoptCurrentVideo();
      if (S.feed !== feed || !S.active) return;
      if (adopted) {
        if (!feed.items.length && source.type === 'home') {
          // Nothing on Home (signed out without watch activity, or watch history off): swipe on through this
          // video's related videos, not a one-video feed.
          await startFeed({ type: 'related', videoId: adopted.id, label: adopted.title || 'this video' }, { adoptCurrent: true });
          return;
        }
        S.index = 0;
        feed.insertAt(0, adopted);
        renderCurrent({ navigate: false });
        S.player.adopt(adopted.id);
        return;
      }
    }
    if (!feed.items.length) { showEmpty(feed); return; }
    // An auto-start that heard late from another YouTube tab playing with sound stops before its first video.
    if (gate && await gate) {
      if (S.feed === feed && S.active) { YTI.log('another YouTube tab is playing: no auto-start'); deactivate({ reason: 'quiet' }); }
      return;
    }
    if (S.feed !== feed || !S.active) return;
    await go(0, { direction: 0 });
  }

  function showEmpty(feed) {
    const v = S.view;
    v.setPlayerReady(false);
    const topics = ['Documentaries', 'Podcasts', 'Science explained', 'Tech reviews', 'Cooking', 'Travel', 'History', 'Comedy'];
    const t = S.source && S.source.type;
    if (t === 'home' && !loggedIn()) {
      v.showMessage({
        kind: 'signin', title: 'Sign in for your personal feed',
        text: 'Signed out, YouTube builds a Home feed only after this browser has watched a few videos. Pick a topic to start swiping now, or sign in to YouTube.',
        actions: [{ id: 'signin', label: 'Sign in to YouTube', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
        topics,
      });
    } else if (t === 'home' || t === 'chip') {
      const n = feed.nudge;
      v.showMessage({
        kind: 'empty', title: (n && n.title) || 'Your Home feed is empty',
        text: (n && n.subtitle) || 'YouTube has no recommendations for you yet (is watch history turned off?). Try your subscriptions or a topic.',
        actions: [{ id: 'subscriptions', label: 'Subscriptions', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
        topics,
      });
    } else if (t === 'watchlater') {
      v.showMessage({ kind: 'empty', title: 'Watch later is empty', text: 'Save videos with S while you swipe and they will show up here.', actions: [{ id: 'home', label: 'Go to For you', primary: true }] });
    } else if (t === 'search') {
      v.showMessage({ kind: 'empty', title: 'No videos found', text: `Nothing long-form matched “${S.source.query}”. Try another search.`, actions: [{ id: 'home', label: 'Go to For you', primary: true }], topics });
    } else {
      v.showMessage({ kind: 'empty', title: 'Nothing to show', text: 'This feed has no playable long-form videos.', actions: [{ id: 'home', label: 'Go to For you', primary: true }] });
    }
  }

  async function adoptCurrentVideo() {
    try {
      const page = await YTI.bridge.call('getPageData');
      if (!page || page.pageType !== 'watch') return null;
      const d = page.response ? YTI.parsers.parseWatch(page.response, null) : null;
      const urlId = addressVideoId();
      // Only the item comes from the page: its digest (comments token, like state) can be stale, so the player
      // controller fetches a fresh one when it adopts the video.
      if (d && d.videoId && (!urlId || d.videoId === urlId)) return itemFromDigest(d);
      // No data for this page (YouTube's miniplayer expanded back to it): the video alone; its details come with the
      // digest the controller fetches.
      return /^[\w-]{11}$/.test(urlId || '') ? itemFromDigest({ videoId: urlId }) : null;
    } catch { return null; }
  }

  function itemFromDigest(d, base) {
    const id = d.videoId;
    return Object.assign({
      id, title: '', channel: { id: null, name: '', avatar: null, verified: false },
      thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, movingThumb: null, durationText: null, durationSec: null,
      viewsText: null, publishedText: null, isLive: false, isUpcoming: false, isMembersOnly: false, watchedPercent: 0,
      endpoint: { watchEndpoint: { videoId: id } }, feedback: { notInterested: null, dontRecommend: null }, inWatchLater: null,
    }, base || {}, {
      title: (base && base.title) || d.title || '',
      channel: (base && base.channel && base.channel.name) ? base.channel : {
        id: d.channel && d.channel.id, name: (d.channel && d.channel.name) || '', avatar: d.channel && d.channel.avatar,
        verified: !!(d.channel && d.channel.verified),
      },
      viewsText: (base && base.viewsText) || d.viewsText || null,
      publishedText: (base && base.publishedText) || d.dateText || null,
      durationSec: (base && base.durationSec) || d.durationSec || null,
      durationText: (base && base.durationText) || (d.durationSec ? formatTime(d.durationSec) : null),
      isLive: (base && base.isLive) || !!d.isLive,
    });
  }

  function refreshCounter() {
    const f = S.feed;
    if (!f) return;
    S.view.setCounter(Math.max(0, S.index) + 1, f.items.length, !f.exhausted);
    syncQueue();
    // Poster cards are re-assigned only when no slide animation is running (the slide uses the old triple).
    if (S.sliding) return;
    const items = f.items;
    S.view.setNeighbors({ prev: items[S.index - 1] || null, cur: items[S.index] || null, next: items[S.index + 1] || null });
  }

  /** The queue panel (the feed as a list), kept current while it is the open drawer tab. */
  function syncQueue() {
    const v = S.view, f = S.feed;
    if (!v || !v.isDrawerOpen() || v.drawerTab() !== 'queue') return;
    const ready = !!f && f.started;
    v.renderQueue(ready ? f.items : [], ready ? S.index : -1, { hasMore: ready && !f.exhausted, loading: !!f && f.loading });
  }

  // ------------------------------------------------------------------ navigation
  function next() { return go(S.index + 1, { direction: 1 }); }
  function prev() { return go(S.index - 1, { direction: -1 }); }

  /** A video picked from the queue: one swipe to it, however far away it is. */
  function jumpTo(index) {
    const f = S.feed;
    if (!f || !f.started || !S.item || S.sliding || index === S.index || !f.items[index]) return;
    const dir = index > S.index ? 1 : -1;
    const items = f.items;
    // The poster that slides in is the picked video's, not the neighbour's.
    S.view.setNeighbors({
      prev: dir < 0 ? items[index] : items[S.index - 1] || null,
      cur: items[S.index] || null,
      next: dir > 0 ? items[index] : items[S.index + 1] || null,
    });
    return go(index, { direction: dir, force: true });
  }

  /** Seconds the current video has been playing since it started (wall clock). */
  function dwellSec() {
    return S.item && S.dwellStart && S.player.startedFor === S.item.id ? (performance.now() - S.dwellStart) / 1000 : 0;
  }

  /** Bookkeeping when the user leaves the current video: its position (↑ comes back to it), quick-skip memory, skip streak. */
  function noteLeaving({ auto }) {
    const item = S.item;
    if (!item || S.player.startedFor !== item.id) return;
    const dwell = dwellSec();
    const s = S.player.snapshot;
    const time = s && s.videoId === item.id && !s.ad ? s.time : S.positions.get(item.id) || 0;
    if (time > 0) S.positions.set(item.id, time);
    if (auto) { S.quickSkips = 0; return; }
    if (dwell < QUICK_SKIP_SEC) {
      S.quickSkips += 1;
      rememberSeen(item.id);
    } else {
      S.quickSkips = 0;
    }
  }

  async function go(newIndex, { direction = 1, auto = false, force = false, skipNote = false } = {}) {
    const feed = S.feed;
    if (!feed || !S.active) return;
    // No current video: a sign-in / empty-feed card with its topics, or the feed's first page is still loading.
    if (direction !== 0 && !S.item) return;
    const now = performance.now();
    if (direction !== 0 && !force && now < S.navLockedUntil) return;
    cancelAdvance();
    // "More like this" keeps the current video while its feed loads: moves wait for that feed's first page. One that
    // failed under the current video is tried again by ↓ (keeping that video).
    if (!feed.started) {
      if (feed.failed && direction > 0) {
        const at = S.item;
        S.view.toast('Trying again…');
        // Loaded this time: on to its next video, as ↓ asked.
        startFeed(feed.source, { keepCurrent: true })
          .then(() => { if (S.active && S.item === at && S.feed !== feed && S.feed.started) next(); })
          .catch((e) => YTI.warn('feed retry failed', e));
        return;
      }
      S.view.toast(feed.failed ? 'Couldn’t load this feed' : feed.source.type === 'related' ? 'Loading similar videos…' : 'Loading…');
      return;
    }
    if (newIndex < 0) { S.view.toast('You’re at the first video'); return; }
    if (newIndex >= feed.items.length) {
      if (feed.exhausted) { showEnd(); return; }
      if (S.waitingForMore) return;
      S.waitingForMore = true;
      const at = S.index;
      S.view.setLoading({ text: 'Loading more…' });
      try { await feed.loadMore(); } catch { /* handled below */ } finally { S.waitingForMore = false; }
      if (S.feed !== feed || !S.active) return;   // switched feeds or closed Instant meanwhile
      S.view.setLoading(null);
      if (S.index !== at) return;                  // the user (or YouTube) moved meanwhile
      if (newIndex >= feed.items.length) { if (feed.exhausted) showEnd(); else S.view.toast('Couldn’t load more videos'); return; }
    }
    S.navLockedUntil = performance.now() + SLIDE_LOCK_MS;
    if (direction !== 0) {
      // Leaving a video that has ended ("Play now", ↓ on its end screen) is no skip: no quick-skip memory.
      if (!skipNote) noteLeaving({ auto: auto || (!!S.item && S.player.endedFor === S.item.id) });
      if (!auto) S.handsOff = 0;
    }
    S.index = newIndex;
    if (direction !== 0) {
      S.view.showOnboarding(false);
      S.wantCoach = false;
      markOnboarded();
    }
    const slide = direction !== 0 ? S.view.slide(direction) : null;
    S.sliding = !!slide;
    try {
      renderCurrent({ navigate: true });
      if (slide) await slide.catch(() => {});
    } finally {
      S.sliding = false;
    }
    refreshCounter();
    if (S.quickSkips >= STREAK_BREAK) {
      // Shown once the next video plays: its 'started' would clear a card shown now.
      S.quickSkips = 0;
      S.streakPending = true;
    }
  }

  /**
   * A card that pauses the video (break reminder, "Nothing landing?", another tab playing). Never shown over an ad;
   * playback resumed from YouTube's own keys or controls takes it away (the 'state' handler).
   */
  function showPausingCard(msg) {
    const s = S.player.snapshot;
    // 'pending' until YouTube reports the pause (a PLAYING report meanwhile still comes from before it, e.g. the end
    // of a buffering), except for a video already paused: there the next PLAYING already means it was resumed.
    S.cardPause = s && s.state === YTI.PlayerController.STATES.PAUSED ? 'paused' : 'pending';
    // The card first: YouTube reports the pause while pause() still runs, and that report must find the card up.
    S.view.showMessage(Object.assign({ pausing: true }, msg));
    S.player.pause().catch(() => {});
  }

  function showStreakBreak() {
    showPausingCard({
      kind: 'empty', title: 'Nothing landing?',
      text: `You skipped ${STREAK_BREAK} videos in a row. Try another feed or a topic — or take a break.`,
      actions: [{ id: 'dismiss', label: 'Keep going', primary: true }, { id: 'subscriptions', label: 'Subscriptions' }, { id: 'exit', label: 'Take a break' }],
      topics: ['Documentaries', 'Podcasts', 'Science explained', 'Cooking', 'Travel', 'History'],
    });
  }

  // ------------------------------------------------------------------ end of video: "Up next" countdown
  function cancelAdvance() {
    if (!S.advanceTimer) return;
    clearTimeout(S.advanceTimer);
    S.advanceTimer = 0;
    S.view.showMessage(null);
  }

  function onVideoEnded() {
    if (S.sleep.mode === 'video') {
      // The sleep timer was set to the end of the video: nothing plays on, here or by YouTube's own autoplay.
      setSleep(null);
      const stop = document.querySelector('#movie_player .ytp-autonav-endscreen-upnext-cancel-button');
      if (stop) stop.click();
      S.view.showMessage({
        kind: 'end', title: 'Sleep timer', text: 'Stopped at the end of this video.',
        actions: [{ id: 'skip', label: 'Next video', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
      });
      return;
    }
    const autoAdvance = settings().autoAdvance;
    // Stop YouTube's own autoplay countdown so it doesn't navigate somewhere outside the feed — always when
    // auto-advance is off. Only a hidden tab with auto-advance on keeps it, for uninterrupted background listening.
    if (!autoAdvance || !document.hidden) {
      const cancel = document.querySelector('#movie_player .ytp-autonav-endscreen-upnext-cancel-button');
      if (cancel) cancel.click();
    }
    if (!autoAdvance || document.hidden) return;
    if (S.handsOff >= HANDS_OFF_LIMIT) {
      S.handsOff = 0;
      S.view.showMessage({
        kind: 'end', title: 'Still watching?',
        text: `Paused after ${HANDS_OFF_LIMIT} videos in a row without any input.`,
        actions: [{ id: 'skip', label: 'Next video', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
      });
      return;
    }
    const nextItem = S.feed && S.feed.items[S.index + 1];
    S.view.showMessage({
      kind: 'end', title: nextItem && nextItem.title ? `Up next: ${nextItem.title}` : 'Up next',
      text: `Playing in ${ADVANCE_COUNTDOWN_SEC} seconds…`,
      actions: [{ id: 'skip', label: 'Play now', primary: true }, { id: 'cancelAdvance', label: 'Cancel' }],
      countdown: ADVANCE_COUNTDOWN_SEC,
    });
    clearTimeout(S.advanceTimer);
    const endedId = S.item && S.item.id;
    S.advanceTimer = setTimeout(() => {
      S.advanceTimer = 0;
      if (!S.active || !S.item || S.item.id !== endedId) return;   // e.g. browser Back during the countdown
      S.handsOff += 1;
      go(S.index + 1, { direction: 1, auto: true, force: true });
    }, ADVANCE_COUNTDOWN_SEC * 1000);
  }

  /**
   * Any real user input resets the hands-off counter and cancels a pending auto-advance — except input aimed
   * at our own UI (e.g. the countdown's "Play now" button), whose handlers decide for themselves.
   */
  function onUserInput(target) {
    S.handsOff = 0;
    const root = S.view && S.view.root;
    if (target && root && root.contains(target)) return;
    if (S.advanceTimer) cancelAdvance();
  }

  // ------------------------------------------------------------------ seen memory
  function seenRecently(id) {
    const t = S.seen.get(id);
    return !!t && Date.now() - t < SEEN_DAYS * 86400000;
  }

  const canStore = () => !!(globalThis.chrome && chrome.storage && chrome.storage.local && chrome.runtime && chrome.runtime.id);
  // Incognito tabs share chrome.storage with the regular profile: their skips stay in memory only.
  const incognito = () => !!(globalThis.chrome && chrome.extension && chrome.extension.inIncognitoContext);

  function loadSeen() {
    if (!canStore()) return;
    chrome.storage.local.get('seen', (res) => {
      if (!settings().seenMemory) return;   // switched off meanwhile: the list is (being) deleted
      const obj = (res && res.seen) || {};
      const cutoff = Date.now() - SEEN_DAYS * 86400000;
      let dropped = 0;
      for (const [id, t] of Object.entries(obj)) {
        if (t > cutoff) { if (!S.seen.has(id)) S.seen.set(id, t); } else dropped++;
      }
      if (dropped && !incognito()) saveSeen();   // expired entries leave storage too, not just memory
    });
  }

  const saveSeen = YTI.util.debounce(() => {
    if (!canStore() || incognito() || !settings().seenMemory) return;
    const entries = [...S.seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
    S.seen = new Map(entries);
    try { chrome.storage.local.set({ seen: Object.fromEntries(entries) }); } catch { /* extension reloaded */ }
  }, 2000);

  function clearSeen() {
    saveSeen.cancel();   // a skip's save still pending must not bring the list back
    S.seen.clear();
    if (canStore()) try { chrome.storage.local.remove('seen'); } catch { /* extension reloaded */ }
  }

  function rememberSeen(id) {
    if (!settings().seenMemory || !S.source || ['watchlater', 'page'].includes(S.source.type)) return;
    S.seen.set(id, Date.now());
    saveSeen();
  }

  function showEnd() {
    S.view.showMessage({
      kind: 'end', title: 'You’re all caught up',
      text: 'That’s everything in this feed for now.',
      actions: [{ id: 'home', label: 'For you', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
    });
  }

  /** Render S.feed.items[S.index]; optionally navigate YouTube's player to it. */
  function renderCurrent({ navigate }) {
    const v = S.view;
    const feed = S.feed;
    const item = feed.items[S.index];
    if (!item) return;
    if (navigate) closeAsk();   // another video: YouTube's Ask panel was about the one left
    clearTimers();
    S.item = item;
    S.adopting = false;
    S.adWait = null;
    S.leftId = null;
    if (navigate || S.player.startedFor !== item.id) S.dwellStart = 0;
    else if (!S.dwellStart) S.dwellStart = performance.now();
    S.digest = S.digests.get(item.id) || null;
    S.rating = null;
    S.saved = item.inWatchLater;
    S.subscribed = null;
    S.comments = null;
    S.commentsFor = null;
    v.showMessage(null);
    v.showUnmute(false);
    // Taking over a video whose ad plays (Instant started on its page): the ad stays in view, and the ad state never
    // drops meanwhile (the info overlay would show over the ad for a moment).
    const s = S.player.snapshot;
    const adNow = !navigate && S.player.startedFor !== item.id && !!(s && s.ad && s.videoId === item.id);
    v.setAd(adNow);
    v.setPaused(false);
    S.wheel.hinted = null;
    const startSeconds = navigate ? startSecondsFor(item) : 0;
    // YouTube's own resume point (from the feed), shown with a "Start over" chip.
    const resumeSec = navigate && startSeconds > 0 && startSeconds === resumePointOf(item) ? startSeconds : 0;
    v.renderItem(item, { loggedIn: loggedIn(), index: S.index, total: feed.items.length, resumeSec });
    v.setRating(null);
    v.setSaved(S.saved);
    v.setSubscribed(null);
    v.setProgress({ time: 0, duration: item.durationSec || 0, loaded: 0 });
    v.setHeatmap(null);
    v.setChapters([]);
    if (S.digest) applyDigest(S.digest);
    refreshCounter();
    feed.ensureAhead(S.index, 6);
    prefetchThumb(feed.items[S.index + 2]);
    if (v.isDrawerOpen()) {
      v.renderDetails(item, S.digest);
      if (v.drawerTab() === 'comments') loadComments();
    }
    S.stats.sampled += 1;
    if (!navigate) {
      const started = S.player.startedFor === item.id;
      // Shown also before the controller reports the video started: it may already play (taken over from its page).
      const { PLAYING, PAUSED, BUFFERING } = YTI.PlayerController.STATES;
      const inPlayer = !started && !adNow && !!(s && !s.ad && s.videoId === item.id && [PLAYING, PAUSED, BUFFERING].includes(s.state));
      v.setPlayerReady(started || adNow || inPlayer);
      if (adNow) { S.adWait = item.id; noteAd(s); }
      else if (!started) armLoadTimer(item);
      return;
    }
    v.setPlayerReady(false);
    // Silence the video being left now: YouTube keeps playing it until its navigation swaps in the next one.
    const snap = S.player.snapshot;
    S.leftId = snap && snap.videoId && snap.videoId !== item.id ? snap.videoId : null;
    if (S.leftId) S.player.pause().catch(() => {});
    S.player.open(item, { startSeconds });
    if (settings().startMode === 'hot') prefetchDigest(feed.items[S.index + 1]);
    armLoadTimer(item);
  }

  /**
   * "This video is taking a while" when nothing plays — counted from when YouTube began the navigation, and again
   * from the end of the video's own ad (the tick handler restarts it then).
   */
  function armLoadTimer(item, waited = 0) {
    clearTimeout(S.loadTimer);
    S.loadTimer = setTimeout(() => {
      if (!S.active || S.item !== item || S.player.startedFor === item.id) return;
      const s = S.player.snapshot;
      // An ad is playing: it is shown, never covered. The timer restarts when it ends (the tick handler; in a
      // hidden tab, which gets no ticks, once the tab is shown again).
      if (s && s.ad && !leftAd(s)) { S.adWait = item.id; return; }
      // On a slow first load YouTube's app may not run yet; the bridge sends the navigation once it does (up to a
      // minute in all).
      if (S.player.pendingNavId === item.id && S.player.navStartedFor !== item.id && waited < 3 * LOAD_SLOW_MS) {
        armLoadTimer(item, waited + LOAD_SLOW_MS);
        return;
      }
      S.view.showMessage({
        kind: 'error', title: 'This video is taking a while', slow: true,
        text: 'YouTube hasn’t started playing it yet.',
        actions: [{ id: 'retryVideo', label: 'Retry', primary: true }, { id: 'skip', label: 'Next video' }],
      });
    }, LOAD_SLOW_MS);
  }

  /**
   * Start offset for a navigation: where you left this video earlier in the session (Back), else where you
   * stopped watching it on YouTube ("Resume where you left off"), else the Most-replayed moment in preview mode
   * when its data is already known.
   */
  function startSecondsFor(item) {
    const pos = S.positions.get(item.id);
    const dur = item.durationSec || 0;
    if (pos > 10 && (!dur || pos < dur - 10)) return Math.floor(pos - 2);
    const resume = resumePointOf(item);
    if (resume) return resume;
    if (settings().startMode !== 'hot' || S.hotDone.has(item.id)) return 0;
    const d = S.digests.get(item.id);
    const peak = d && d.heatmap && d.heatmap.peakSec;
    if (!Number.isFinite(peak) || peak < 10) return 0;
    S.hotDone.add(item.id);
    return Math.max(0, Math.floor(peak - 3));
  }

  /** YouTube's resume point for a partially watched video (its feed endpoint carries it); 0 when not resuming. */
  function resumePointOf(item) {
    if (!settings().resumePartial) return 0;
    const we = item.endpoint && item.endpoint.watchEndpoint;
    const t = Math.floor(Number(we && we.startTimeSeconds) || 0);
    const dur = item.durationSec || 0;
    return t > 5 && (!dur || t < dur - 10) ? t : 0;
  }

  /** Preview mode needs the next video's heatmap before we navigate to it, so fetch its watch data early. */
  const digestRequests = new Set();
  async function prefetchDigest(item) {
    if (!item || S.digests.has(item.id) || digestRequests.has(item.id)) return;
    digestRequests.add(item.id);
    try {
      const json = await YTI.innertube.next(item.id);
      const d = YTI.parsers.parseWatch(json, null);
      if (d && d.videoId === item.id) cacheDigest(item.id, d);
    } catch { /* optional */ } finally {
      digestRequests.delete(item.id);
    }
  }

  function prefetchThumb(item) {
    if (item && item.thumb) { const img = new Image(); img.decoding = 'async'; img.src = item.thumb; }
  }

  // ------------------------------------------------------------------ player events
  /**
   * An ad of the video just left (swiped away from, or a feed replaced): YouTube keeps it in the player, paused, for
   * a moment until its navigation swaps in the next video. Which id YouTube reports during an ad varies (the
   * content's or the ad's own), so the left video is recognised by the id the player showed when we left it.
   */
  const leftAd = (s) => !!(s && s.ad && S.leftId && s.videoId === S.leftId);

  /** Every other ad is shown and never covered: html.yti-ad, the AD badge, no info overlay or coach. */
  function noteAd(s) {
    if (S.leftId && s.videoId !== S.leftId) S.leftId = null;   // the player moved on
    const ad = !!s.ad && !leftAd(s);
    S.view.setAd(ad);
    return ad;
  }

  function bindPlayer() {
    const p = S.player;
    p.on('started', ({ videoId, ad }) => {
      if (!S.active || !S.item || S.item.id !== videoId) return;
      S.dwellStart = performance.now();
      S.unplayableRun = 0;
      clearTimeout(S.loadTimer);
      S.view.showMessage(null);
      S.view.setPlayerReady(true);
      if (S.streakPending && !ad) { S.streakPending = false; showStreakBreak(); }   // after an ad: from the tick
      if (!document.hidden) announcePlaying();
      maybeApplyStartMode();
      maybeRestartFromBeginning();
      scheduleIdle();
      clearTimeout(S.preloadTimer);
      S.preloadTimer = setTimeout(() => {
        const nextItem = S.feed && S.feed.items[S.index + 1];
        if (S.active && nextItem && S.item && S.item.id === videoId) p.preload(nextItem.id);
      }, 2500);
    });

    p.on('tick', (s) => {
      if (!S.active) return;
      S.view.syncPlayerHost();
      syncYtMenu();
      syncScrub();
      syncAsk();
      // An ad in the player is always shown and never covered (coach, info overlay), except the left video's ad: in
      // the player for a moment after a swipe (paused), it stays under the next video's poster.
      const ad = noteAd(s);
      syncSkip(ad);
      if (ad && S.item) {
        clearTimeout(S.loadTimer);
        S.adWait = S.item.id;
        S.view.setPlayerReady(true);
        // A card already up when the ad began ("taking a while", a pausing card) makes way; the load timer
        // restarts after the ad.
        const m = S.view.currentMessage();
        if (m && (m.slow || m.pausing)) S.view.showMessage(null);
      } else if (ad && S.starting) {
        S.view.setPlayerReady(true);   // Instant started on a watch page during its ad: shown while the feed loads
      } else if (!S.item && S.adopting && pageVideoShown(s)) {
        S.view.setPlayerReady(true);   // ...and so is its video, once it plays (after a reload)
      } else if (!s.ad && S.item && S.adWait === S.item.id && s.videoId === S.item.id) {
        // Its ad is over: the video itself gets the "taking a while" card if it then doesn't start.
        S.adWait = null;
        if (S.player.startedFor !== S.item.id) armLoadTimer(S.item);
      }
      const ours = !!S.item && s.videoId === S.item.id;
      if (!ours) return;
      if (!s.ad) S.view.setProgress({ time: s.time, duration: s.duration || S.item.durationSec || 0, loaded: s.loaded });
      if (!s.ad && s.time > 0 && S.player.startedFor === s.videoId) S.positions.set(s.videoId, s.time);
      S.view.setMuted(!!s.muted);
      S.view.setPaused(s.state === YTI.PlayerController.STATES.PAUSED);
      if (!s.ad && s.aspect && Math.abs(s.aspect - S.lastAspect) > 0.04 && s.aspect > 0.3 && s.aspect < 4) {
        S.lastAspect = s.aspect;
        S.view.setAspect(s.aspect);
      }
      if (s.state === YTI.PlayerController.STATES.PLAYING && S.player.startedFor === s.videoId) {
        // Playback is running — make sure the poster is gone even if 'started' raced with a re-render.
        S.view.setPlayerReady(true);
        if (S.streakPending && !s.ad) { S.streakPending = false; showStreakBreak(); }
        else if (S.wantCoach && !s.ad) { S.wantCoach = false; S.view.showOnboarding(true); }
      }
    });

    let lastState = null;
    p.on('state', (s) => {
      const was = lastState;
      lastState = s.state;
      if (!S.active) return;
      noteAd(s);   // at once, not on the next tick: nothing of ours may cover an ad
      if (!S.item || s.videoId !== S.item.id) return;
      const { PLAYING, PAUSED } = YTI.PlayerController.STATES;
      if (s.state === PAUSED) S.view.setIdle(false);
      // A card that paused the video goes away when playback resumes from YouTube's own keys or controls.
      if (s.state === PAUSED && S.cardPause === 'pending') S.cardPause = 'paused';
      const m = S.view.currentMessage();
      if (m && m.pausing && s.state === PLAYING && S.cardPause === 'paused') S.view.showMessage(null);
      if (s.state === PLAYING && !s.ad && S.quietPending && document.hidden) { S.quietPending = false; pauseForOtherTab(); }
      // Playback resumed here (Space, a click): a hidden Instant tab elsewhere goes quiet.
      if (s.state === PLAYING && was !== s.state && !document.hidden && S.player.startedFor === s.videoId) announcePlaying();
    });

    p.on('ended', ({ videoId }) => {
      if (!S.active || !S.item || S.item.id !== videoId) return;
      S.positions.delete(videoId); // finished: a later visit starts fresh
      onVideoEnded();
    });

    p.on('digest', ({ videoId, digest }) => {
      cacheDigest(videoId, digest);
      if (!S.active || !S.item || S.item.id !== videoId) return;
      // Fill gaps for items we adopted without feed metadata.
      if (!S.item.title || !S.item.channel || !S.item.channel.name) {
        const filled = itemFromDigest(digest, S.item);
        Object.assign(S.item, filled);
        S.view.renderItem(S.item, { loggedIn: loggedIn(), index: S.index, total: S.feed.items.length });
        refreshCounter();
      }
      S.digest = digest;
      applyDigest(digest);
      if (S.view.isDrawerOpen()) {
        S.view.renderDetails(S.item, digest);
        S.view.renderChapters(digest.chapters || [], (S.player.snapshot && S.player.snapshot.time) || 0);
        if (S.view.drawerTab() === 'comments' || S.pendingComments) loadComments();
      }
      maybeApplyStartMode();
    });

    p.on('unplayable', ({ videoId, status, reason }) => {
      if (!S.active || !S.item || S.item.id !== videoId) return;
      clearTimeout(S.loadTimer);
      S.unplayableRun += 1;
      // When YouTube refuses video after video (a "confirm you're not a bot" check, a network block), stop
      // skipping by ourselves instead of paging through the whole feed.
      const stuck = S.unplayableRun >= UNPLAYABLE_LIMIT;
      const auto = settings().skipUnplayable && !stuck;
      const offline = status === 'LIVE_STREAM_OFFLINE'; // a scheduled stream or premiere that hasn't started
      const wait = offline ? 2 : 3;
      const why = reason || (status === 'LOGIN_REQUIRED' ? 'YouTube requires you to sign in to watch it.' : 'YouTube won’t play it in this context.');
      S.view.setPlayerReady(true); // let YouTube's own error screen show through
      S.view.showMessage({
        kind: 'unplayable', title: offline ? 'This stream hasn’t started yet' : 'This video can’t play here',
        text: stuck ? `${why} YouTube refused the last ${S.unplayableRun} videos, so Instant stopped skipping.` : why,
        actions: [{ id: 'skip', label: 'Next video', primary: true }, { id: 'openYouTube', label: 'Open on YouTube' }],
        countdown: auto ? wait : undefined,
      });
      if (auto) {
        clearTimeout(S.unplayableTimer);
        S.unplayableTimer = setTimeout(() => { if (S.active && S.item && S.item.id === videoId) next(); }, wait * 1000);
      }
    });

    p.on('muted-autoplay', ({ videoId }) => {
      if (S.active && S.item && S.item.id === videoId) S.view.showUnmute(true);
    });

    p.on('stalled', ({ videoId }) => {
      // An ad that didn't start by itself: show YouTube's player so its own ad controls (play, Skip) are reachable.
      if (S.active && S.item && S.item.id === videoId) S.view.setPlayerReady(true);
    });

    p.on('foreign', ({ videoId }) => {
      if (!S.active || !S.feed) return;
      // Browser back/forward to a neighbour, or YouTube autoplay / an end-screen click.
      const items = S.feed.items;
      for (let d = -3; d <= 3; d++) {
        const i = S.index + d;
        if (d !== 0 && items[i] && items[i].id === videoId) {
          S.index = i;
          S.player.adopt(videoId, { fetchDigest: false });
          renderCurrent({ navigate: false });
          return;
        }
      }
      const item = itemFromDigest({ videoId });
      S.feed.insertAt(S.index + 1, item);
      S.index += 1;
      S.player.adopt(videoId, { fetchDigest: false });
      renderCurrent({ navigate: false });
    });

    p.on('left-watch', ({ pageType }) => {
      if (!S.active) return;
      if (S.starting) return; // the initial page (e.g. home) is still being replaced by our first navigation
      if (!S.item) return;    // we have not navigated anywhere yet
      if (S.player.pendingNavId) return; // YouTube is still finishing its own page load; our navigation is queued
      YTI.log('YouTube left the watch page →', pageType);
      deactivate({ reason: 'left' });
    });

    p.on('nav-error', ({ videoId }) => {
      if (!S.active || !S.item || S.item.id !== videoId) return;
      S.view.showMessage({
        kind: 'error', title: 'Couldn’t open this video', text: 'YouTube didn’t accept the navigation.',
        actions: [{ id: 'retryVideo', label: 'Retry', primary: true }, { id: 'skip', label: 'Next video' }],
      });
    });
  }

  function cacheDigest(videoId, digest) {
    S.digests.delete(videoId);
    S.digests.set(videoId, digest);
    while (S.digests.size > DIGEST_CACHE) S.digests.delete(S.digests.keys().next().value);
  }

  function applyDigest(d) {
    const v = S.view;
    v.renderDigest(d);
    v.setHeatmap(d.heatmap || null);
    v.setChapters(d.chapters || []);
    if (d.like && d.like.status) { S.rating = d.like.status; v.setRating(S.rating); }
    if (d.channel && typeof d.channel.subscribed === 'boolean') { S.subscribed = d.channel.subscribed; v.setSubscribed(S.subscribed); }
  }

  function maybeApplyStartMode() {
    const item = S.item, d = S.digest;
    if (!item || !d || settings().startMode !== 'hot') return;
    if (S.player.startedFor !== item.id || S.hotDone.has(item.id)) return;
    const peak = d.heatmap && d.heatmap.peakSec;
    if (!Number.isFinite(peak) || peak < 10) return;
    const s = S.player.snapshot;
    if (s && s.time > 20) return; // already resumed somewhere meaningful
    S.hotDone.add(item.id);
    S.player.seek(Math.max(0, peak - 3));
    S.view.toast(`🔥 Preview: jumped to the most replayed moment (${formatTime(peak)})`);
  }

  function maybeRestartFromBeginning() {
    const item = S.item;
    if (!item || settings().resumePartial || !(item.watchedPercent > 0)) return;
    if ((S.positions.get(item.id) || 0) > 10) return;   // Back returned to an in-session position
    setTimeout(() => {
      const s = S.player.snapshot;
      if (S.item === item && s && s.videoId === item.id && s.time > 5 && !S.hotDone.has(item.id)) S.player.seek(0);
    }, 400);
  }

  // ------------------------------------------------------------------ actions
  async function doAction(name) {
    const item = S.item;
    const v = S.view;
    switch (name) {
      case 'like': return rate('like');
      case 'dislike': return rate('dislike');
      case 'comments': v.openDrawer('comments'); return loadComments();
      case 'details':
        if (v.isDrawerOpen() && v.drawerTab() === 'details') { v.closeDrawer(); return; }
        v.openDrawer('details');
        if (item) v.renderDetails(item, S.digest);
        return;
      case 'save': return toggleSave();
      case 'share': return share();
      case 'related': return moreLikeThis();
      case 'notInterested': return notInterested();
      case 'openYouTube': return deactivate({ reason: 'commit' });
      case 'subscribe': return subscribe();
      case 'hot': return jumpHot();
      case 'resumeStart': if (userSeek(0)) v.hideResume(); return;
      case 'nextChapter': return nextChapter();
      case 'unmute': await S.player.unmute().catch(() => {}); v.showUnmute(false); return;
      case 'help': closeAsk(); return v.showHelp(true);
      case 'settings': closeAsk(); return v.showSettings(true, settings());
      case 'ask': return v.ytPanel() ? closeAsk() : openAsk();
      case 'join': return openJoin();
      case 'refresh': return refreshFeed();
      case 'clearView': return toggleClear();
      case 'cover': return toggleCover();
      case 'sleep': return cycleSleep();
      case 'queue':
        if (v.isDrawerOpen() && v.drawerTab() === 'queue') { v.closeDrawer(); return; }
        v.openDrawer('queue');
        syncQueue();
        return;
      default: YTI.log('unknown action', name);
    }
  }

  /**
   * Hide or show the overlay (the eye button, or O). From the keyboard nothing on screen says what happened (the top
   * bar may have faded), so hiding it says so once, with the key that brings it back.
   */
  function toggleClear({ fromKey = false } = {}) {
    const v = S.view;
    const on = !v.isClear();
    v.setClear(on);
    if (on && fromKey) {
      v.toast(settings().keepOverlayHidden ? 'Overlay hidden' : 'Overlay hidden on this video', { ms: 1800, hint: { key: 'O', text: 'shows it' } });
    }
  }

  /**
   * Thumbnail mode (the picture button, or T): the video's thumbnail in place of its picture while it plays; sound,
   * captions and YouTube's controls go on. It is a setting, so it stays on for the next videos and the next visit.
   * An ad always shows: turned on during one, the thumbnail comes after it.
   */
  function toggleCover({ fromKey = false } = {}) {
    const on = !settings().thumbnailMode;
    YTI.settings.set({ thumbnailMode: on });
    S.view.setCover(on);
    if (!fromKey) return;
    const s = S.player.snapshot;
    const ad = !!(s && s.ad && !leftAd(s));
    if (on) S.view.toast(ad ? 'Thumbnail mode: on after the ad' : 'Thumbnail mode', { ms: 1800, hint: { key: 'T', text: 'shows the video' } });
    else S.view.toast('Showing the video', { ms: 1400 });
  }

  // ------------------------------------------------------------------ sleep timer
  /** What is left, as the top bar shows it: "29 min", "End of video", or null when the timer is off. */
  function sleepLabel() {
    const z = S.sleep;
    if (z.mode === 'video') return 'End of video';
    if (z.mode === 'time') return `${Math.max(1, Math.ceil((z.at - Date.now()) / 60000))} min`;
    return null;
  }

  /** null: off; a number: pause after that many minutes; 'video': stop when the current video ends. */
  function setSleep(v) {
    const z = S.sleep;
    clearTimeout(z.timer);
    z.timer = 0;
    z.tries = 0;
    if (v === 'video') { z.mode = 'video'; z.mins = 0; z.at = 0; }
    else if (Number.isFinite(v) && v > 0) {
      z.mode = 'time'; z.mins = v; z.at = Date.now() + v * 60000;
      z.timer = setTimeout(fireSleep, v * 60000);
    } else { z.mode = 'off'; z.mins = 0; z.at = 0; }
    if (S.view) S.view.setSleep(sleepLabel());
  }

  /** The moon button: off → 15 → 30 → 60 minutes → the end of the video → off. */
  function cycleSleep() {
    const z = S.sleep;
    const cur = z.mode === 'video' ? 'video' : z.mode === 'time' ? z.mins : null;
    const nextStep = SLEEP_STEPS[(SLEEP_STEPS.indexOf(cur) + 1) % SLEEP_STEPS.length];
    setSleep(nextStep);
    S.view.toast(nextStep === null ? 'Sleep timer off' : nextStep === 'video' ? 'Sleep timer: the end of this video' : `Sleep timer: ${nextStep} minutes`, { ms: 1800 });
  }

  /**
   * Time is up: the video pauses under a card. Like every card that pauses, never over an ad nor in the moment after
   * a swipe: it waits (looking again every 2 s, for 10 minutes at most) until the video itself plays.
   */
  function fireSleep() {
    const z = S.sleep;
    z.timer = 0;
    if (!S.active || z.mode !== 'time') return;
    const item = S.item, s = S.player.snapshot;
    if (!item) { setSleep(null); return; }   // a card with no video (sign-in, empty feed): nothing to pause
    const { PLAYING, PAUSED } = YTI.PlayerController.STATES;
    const ended = S.player.endedFor === item.id;
    const mine = !!(s && !s.ad && s.videoId === item.id && S.player.startedFor === item.id);
    if (!mine || !(ended || s.state === PLAYING || s.state === PAUSED)) {
      if (++z.tries > 300) { setSleep(null); return; }
      z.timer = setTimeout(fireSleep, 2000);
      return;
    }
    const mins = z.mins;
    setSleep(null);
    cancelAdvance();
    const title = 'Sleep timer', text = `${ended ? 'Stopped' : 'Paused'} after ${mins} minutes.`;
    if (ended) {
      S.view.showMessage({ kind: 'end', title, text, actions: [{ id: 'skip', label: 'Next video', primary: true }, { id: 'exit', label: 'Back to YouTube' }] });
    } else {
      showPausingCard({
        kind: 'end', title, text,
        actions: [{ id: 'dismiss', label: 'Keep watching', primary: true }, { id: 'sleepMore', label: '15 more minutes' }, { id: 'exit', label: 'Back to YouTube' }],
      });
    }
  }

  /**
   * The feed fetched again (the newest videos, YouTube's own fresh recommendations) without leaving the video playing:
   * it stays where it is and the refreshed feed comes next, minus what this feed has already shown. With no video
   * (a card is up), the refreshed feed starts from its top.
   */
  async function refreshFeed() {
    const src = S.source || defaultSource();
    // A swiped page (channel, playlist) can't be fetched again; its search results can.
    const fresh = src.type === 'page' ? (src.query ? { type: 'search', query: src.query, label: src.query } : null) : src;
    if (!fresh) { S.view.toast('This page’s videos can’t be refreshed'); return; }
    const keep = !!S.item;
    const shown = new Set(S.feed && keep ? S.feed.items.slice(0, S.index + 1).map((x) => x.id) : []);
    S.view.setRefreshing(true);
    try {
      await startFeed(fresh, { keepCurrent: keep, fresh: true, skip: shown });
      if (S.active && S.feed && S.feed.started) S.view.toast(keep ? 'Feed refreshed: newest videos next' : 'Feed refreshed');
    } finally {
      if (S.view) S.view.setRefreshing(false);
    }
  }

  function requireLogin(what) {
    if (loggedIn()) return true;
    S.view.toast(`Sign in to YouTube to ${what}`, { kind: 'error' });
    return false;
  }

  async function rate(kind) {
    const item = S.item;
    if (!item || !requireLogin(kind === 'like' ? 'like videos' : 'rate videos')) return;
    const target = kind === 'like' ? (S.rating === 'LIKE' ? 'INDIFFERENT' : 'LIKE') : (S.rating === 'DISLIKE' ? 'INDIFFERENT' : 'DISLIKE');
    const before = S.rating;
    S.rating = target;
    S.view.setRating(target);
    let ok = false;
    try {
      const res = await YTI.bridge.call('nativeRate', { kind: kind === 'like' ? 'like' : 'dislike', videoId: item.id });
      if (res && res.ok) {
        ok = true;
        const pressed = !!res.pressed;
        S.rating = pressed ? (kind === 'like' ? 'LIKE' : 'DISLIKE') : 'INDIFFERENT';
      }
    } catch { /* fall back to the API */ }
    if (!ok) {
      try {
        await YTI.innertube.rate(item.id, target === 'INDIFFERENT' ? 'removelike' : target === 'LIKE' ? 'like' : 'dislike');
        ok = true;
      } catch (e) { YTI.warn('rate failed', e); }
    }
    if (S.item !== item) return;
    if (!ok) { S.rating = before; S.view.toast('Couldn’t update your rating', { kind: 'error' }); }
    else if (S.rating === 'LIKE') S.stats.liked += 1;
    S.view.setRating(S.rating);
  }

  async function toggleSave() {
    const item = S.item;
    if (!item || !requireLogin('save videos')) return;
    const add = !S.saved;
    S.saved = add;
    S.view.setSaved(add);
    try {
      await YTI.innertube.setWatchLater(item.id, add);
      item.inWatchLater = add;
      if (add) S.stats.saved += 1;
      if (S.item === item) S.view.toast(add ? 'Saved to Watch later' : 'Removed from Watch later', { kind: 'success' });
    } catch (e) {
      YTI.warn('watch later failed', e);
      if (S.item === item) { S.saved = !add; S.view.setSaved(!add); S.view.toast('Couldn’t update Watch later', { kind: 'error' }); }
    }
  }

  async function share() {
    const item = S.item;
    if (!item) return;
    const s = S.player.snapshot;
    const t = s && s.videoId === item.id && s.time > 3 ? Math.floor(s.time) : 0;
    const url = `https://youtu.be/${item.id}${t ? `?t=${t}` : ''}`;
    const ok = await copyText(url);
    S.view.toast(ok ? `Link copied${t ? ` at ${formatTime(t)}` : ''}` : url, { kind: ok ? 'success' : 'info' });
  }

  async function moreLikeThis() {
    const item = S.item;
    if (!item) return;
    S.view.toast('More like this — swipe ↓ for similar videos');
    await startFeed({ type: 'related', videoId: item.id, label: item.title || 'this video', seed: S.digest && S.digest.related }, { keepCurrent: true });
  }

  async function notInterested() {
    const item = S.item;
    if (!item) return;
    const token = item.feedback && item.feedback.notInterested;
    if (!token) { S.view.toast('“Not interested” is only available for Home recommendations'); return; }
    if (!requireLogin('tune your recommendations')) return;
    YTI.innertube.feedback([token]).catch((e) => YTI.warn('feedback failed', e));
    S.notInterested.add(item.id);
    S.view.toast('Got it — YouTube will show fewer videos like this', { kind: 'success' });
    const idx = S.index;
    S.feed.remove(item.id);
    S.index = idx - 1;
    // force: the item is already gone, so this move must not hit the swipe lock; skipNote: no quick-skip note for it.
    await go(idx, { direction: 1, force: true, skipNote: true });
    if (S.active && S.item === item) {
      // It was the last video loaded, so there was nothing to move on to: it stops, and the one before it plays.
      S.player.pause().catch(() => {});
      if (idx > 0) await go(idx - 1, { direction: -1, force: true, skipNote: true });
    }
  }

  async function subscribe() {
    const item = S.item;
    const d = S.digest;
    if (!item || !requireLogin('subscribe')) return;
    const channelId = (d && d.channel && d.channel.id) || (item.channel && item.channel.id);
    if (!channelId) { S.view.toast('Channel info isn’t loaded yet'); return; }
    if (S.subscribed) { S.view.toast(`You’re subscribed to ${(item.channel && item.channel.name) || 'this channel'}`); return; }
    S.subscribed = true;
    S.view.setSubscribed(true);
    try {
      await YTI.innertube.subscribe(channelId, d && d.channel ? d.channel.subscribeParams : null);
      S.view.toast(`Subscribed to ${(item.channel && item.channel.name) || 'channel'}`, { kind: 'success' });
    } catch (e) {
      YTI.warn('subscribe failed', e);
      S.subscribed = false;
      S.view.setSubscribed(false);
      S.view.toast('Couldn’t subscribe', { kind: 'error' });
    }
  }

  /**
   * Seeks the user asks for. During an ad a seek would silently move where the video starts afterwards (YouTube's
   * own scrubber is off during ads too), so it waits for the ad.
   */
  function userSeek(sec) {
    if (!Number.isFinite(sec)) return false;
    const s = S.player.snapshot;
    if (s && s.ad) { S.view.toast('You can seek once the ad is over'); return false; }
    S.player.seek(sec);
    return true;
  }

  function jumpHot() {
    const peak = S.digest && S.digest.heatmap && S.digest.heatmap.peakSec;
    if (!Number.isFinite(peak)) { S.view.toast('No “most replayed” data for this video'); return; }
    if (userSeek(Math.max(0, peak - 2))) S.view.toast(`🔥 Most replayed moment · ${formatTime(peak)}`);
  }

  function nextChapter() {
    const chapters = (S.digest && S.digest.chapters) || [];
    const t = (S.player.snapshot && S.player.snapshot.time) || 0;
    const nx = chapters.find((c) => c.startSec > t + 1);
    if (!nx) S.view.toast('This is the last chapter');
    else if (userSeek(nx.startSec)) S.view.toast(`Chapter: ${nx.title}`);
  }

  async function loadComments({ append = false } = {}) {
    const item = S.item;
    const v = S.view;
    if (!item) return;
    const d = S.digest;
    if (!d) { S.pendingComments = true; v.renderComments(null, { loading: true }); return; }
    S.pendingComments = false;
    if (!append && S.commentsFor === item.id && S.comments) { v.renderComments(S.comments, {}); return; }
    const token = append ? S.comments && S.comments.continuation : d.comments && d.comments.token;
    if (!token) {
      if (!append) v.renderComments({ items: [], continuation: null, countText: d.comments && d.comments.countText }, { error: 'Comments are turned off or unavailable for this video.' });
      return;
    }
    v.renderComments(null, { loading: true, append });
    try {
      const json = await YTI.innertube.nextContinuation(token);
      if (S.item !== item) return;
      const page = YTI.parsers.parseComments(json);
      if (!page.countText && d.comments) page.countText = d.comments.countText;
      S.comments = append && S.comments ? { ...page, items: S.comments.items.concat(page.items) } : page;
      S.commentsFor = item.id;
      v.renderComments(page, { append });
    } catch (e) {
      YTI.warn('comments failed', e);
      if (S.item === item) v.renderComments(null, { error: 'Couldn’t load comments.', append });
    }
  }

  // ------------------------------------------------------------------ immersive / idle / break
  function toggleImmersive() {
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => S.view.toast('Fullscreen isn’t available here'));
  }

  /**
   * While Instant is active the bridge keeps full-screen changes from YouTube (which would switch to its own
   * full-screen layout and shrink its control bar to 100 px under our stage) and reports them here instead.
   */
  function onFullscreenChange() {
    const fs = document.fullscreenElement;
    if (!S.active) return;
    if (fs && fs !== document.documentElement) {
      // Something (YouTube's own button) made only the player fullscreen: switch to the immersive feed instead.
      document.exitFullscreen().then(() => S.view.toast('Press F for full-screen swiping')).catch(() => {});
      return;
    }
    S.immersive = fs === document.documentElement;
    S.view.setImmersive(S.immersive);
    setTimeout(() => { if (S.active) S.view.layout(); }, 150);   // the window size settles after the switch
  }

  function scheduleIdle() {
    clearTimeout(S.idleTimer);
    S.view.setIdle(false);
    if (!S.active || !settings().autoHideOverlay) return;
    S.idleTimer = setTimeout(() => {
      if (S.active && S.player.isPlaying && !S.view.isDrawerOpen() && !S.view.isOverlayOpen()) S.view.setIdle(true);
    }, 2600);
  }

  function startBreakTimer() {
    clearInterval(S.breakTimer);
    S.breakTimer = setInterval(() => {
      const now = Date.now();
      const dt = now - S.stats.lastTick;
      S.stats.lastTick = now;
      if (!S.active || document.hidden) return;
      if (S.sleep.mode === 'time') S.view.setSleep(sleepLabel());   // the minutes left, in the top bar
      S.stats.activeMs += Math.min(dt, 60000);
      const limit = settings().breakReminderMin;
      if (!limit) return;
      // Counted from the last reminder, so changing the interval mid-session never fires it on every tick nor
      // pushes it far out.
      if (S.stats.activeMs - S.stats.remindedAt < limit * 60000) return;
      // Only while the current video plays (or is paused in) its content, with no other card up: never over an ad,
      // in the moment after a swipe (the next video's 'started' would take the card away, or its ad play under it),
      // at the end ("Up next" would replace it) or while the player stalls. The next check shows it then.
      const s = S.player.snapshot;
      const { PLAYING, PAUSED } = YTI.PlayerController.STATES;
      if (!S.item || S.player.startedFor !== S.item.id || !s || s.ad || s.videoId !== S.item.id
        || (s.state !== PLAYING && s.state !== PAUSED) || S.player.endedFor === S.item.id || S.view.currentMessage()) return;
      S.stats.remindedAt = S.stats.activeMs;
      const mins = Math.round(S.stats.activeMs / 60000);
      showPausingCard({
        kind: 'empty', title: `You’ve been swiping for ${mins} minutes`,
        text: 'Maybe stretch, grab some water, or pick one video to really watch.',
        actions: [{ id: 'dismiss', label: 'Keep watching', primary: true }, { id: 'exit', label: 'Take a break' }],
      });
    }, 15000);
  }

  // ------------------------------------------------------------------ view handlers
  function viewHandlers() {
    return {
      onNext: () => next(),
      onPrev: () => prev(),
      onCloseYtPanel: () => closeAsk(),
      onTab: (id) => {
        if (!loggedIn() && id !== 'home') { S.view.toast('Sign in to YouTube to use this feed', { kind: 'error' }); return; }
        startFeed({ type: id, label: SOURCE_LABELS[id] });
      },
      onChip: (chip) => {
        if (!chip) return;
        if (!chip.token || (chip.selected && (!S.source || S.source.type === 'home'))) { startFeed({ type: 'home', label: 'For you' }); return; }
        startFeed({ type: 'chip', label: chip.title, chipToken: chip.token });
      },
      onSearch: (q) => {
        const query = String(q || '').trim();
        if (query) startFeed({ type: 'search', query, label: query });
      },
      onTopic: (q) => { const query = String(q || '').trim(); if (query) startFeed({ type: 'search', query, label: query }); },
      onClearSource: () => startFeed(defaultSource()),
      onAction: (name) => doAction(name),
      onSeek: (sec) => { userSeek(sec); },
      onDrawerTab: (tab) => {
        if (tab === 'comments') loadComments();
        else if (tab === 'chapters') S.view.renderChapters((S.digest && S.digest.chapters) || [], (S.player.snapshot && S.player.snapshot.time) || 0);
        else if (tab === 'details' && S.item) S.view.renderDetails(S.item, S.digest);
        else if (tab === 'queue') syncQueue();
      },
      onJump: (index) => { jumpTo(index); },
      onQueueMore: () => {
        const f = S.feed;
        if (!f || !f.started || f.exhausted) return;
        const more = f.loadMore().catch(() => 0);
        syncQueue();   // its spinner
        more.then(() => { if (S.feed === f) syncQueue(); });
      },
      onSettingsReset: () => {
        YTI.settings.set({ ...YTI.settings.DEFAULTS }).then((now) => {
          if (!S.view) return;
          S.view.setKeepClear(now.keepOverlayHidden);
          S.view.setCover(now.thumbnailMode);
          S.view.setAccent(now.accent);
          if (S.view.isSettingsOpen()) S.view.showSettings(true, now);
          S.view.toast('Settings are back to their defaults', { kind: 'success' });
        });
      },
      onDrawerClose: () => S.view.closeDrawer(),
      onCommentsMore: () => loadComments({ append: true }),
      onSettingsChange: (patch) => {
        YTI.settings.set(patch);
        if (patch && 'thumbnailMode' in patch) S.view.setCover(patch.thumbnailMode);
      },
      onMessageAction: (id) => onMessageAction(id),
      onLauncher: () => launch(),
      onLauncherDismiss: () => { session.set(LAUNCHER_KEY, '1'); updateLauncher(); },
      onOnboardingDone: () => { S.view.showOnboarding(false); S.wantCoach = false; markOnboarded(); },
      onImmersive: () => toggleImmersive(),
    };
  }

  function markOnboarded() {
    if (!YTI.settings.getLocal('onboarded')) YTI.settings.setLocal({ onboarded: true });
  }

  function onMessageAction(id) {
    const v = S.view;
    switch (id) {
      case 'retry': v.showMessage(null); return S.active ? startFeed(S.source || defaultSource()) : activate(null);
      case 'retryVideo': v.showMessage(null); return renderCurrent({ navigate: true });
      case 'skip': case 'next': v.showMessage(null); return go(S.index + 1, { direction: 1 });
      case 'openYouTube': return deactivate({ reason: 'commit' });
      case 'exit': return deactivate();
      case 'consent':
        YTI.settings.setLocal({ consented: true });
        v.showMessage(null);
        v.setLoading({ text: 'Loading your feed…' });
        if (S.consentAnswer) S.consentAnswer(true);
        S.consentAnswer = null;
        return;
      case 'dismiss': v.showMessage(null); return S.player.play().catch(() => {});
      case 'sleepMore':
        v.showMessage(null);
        setSleep(15);
        v.toast('Sleep timer: 15 more minutes', { ms: 1800 });
        return S.player.play().catch(() => {});
      case 'cancelAdvance': cancelAdvance(); return;
      case 'home': return startFeed({ type: 'home', label: 'For you' });
      case 'subscriptions':
        if (!loggedIn()) { v.toast('Sign in to YouTube to see your subscriptions', { kind: 'error' }); return; }
        return startFeed({ type: 'subscriptions', label: 'Subscriptions' });
      case 'signin': {
        deactivate({ reason: 'signin' });
        location.assign('https://accounts.google.com/ServiceLogin?service=youtube&continue=' + encodeURIComponent('https://www.youtube.com/'));
        return;
      }
      default: YTI.log('unknown message action', id);
    }
  }

  // ------------------------------------------------------------------ launcher
  function updateLauncher() {
    if (!S.view) return;
    if (S.active) { S.view.showLauncher({ visible: false }); return; }
    const t = S.pageType;
    const label = t === 'search' || t === 'channel' || t === 'playlist' ? 'Swipe these' : 'Instant';
    const hidden = session.get(LAUNCHER_KEY) === '1';
    S.view.showLauncher({ visible: settings().showLauncher && !hidden && t !== 'shorts', label });
  }

  async function launch() {
    const t = S.pageType;
    if (t === 'search' || t === 'channel' || t === 'playlist') {
      try {
        const page = await YTI.bridge.call('getPageData');
        const parsed = page && page.response ? YTI.parsers.parseFeed(page.response) : null;
        if (parsed && parsed.items.length >= 2) {
          const label = t === 'search' ? 'These search results' : t === 'playlist' ? 'This playlist' : 'This channel';
          let query = null;   // a reload comes back to swiped search results as that search
          if (t === 'search') try { query = new URL(location.href).searchParams.get('search_query') || null; } catch { /* none */ }
          await activate({ type: 'page', label, page: parsed, pageType: t, query });
          return;
        }
      } catch (e) { YTI.warn('page feed failed', e); }
    }
    // On a watch page, or with a video in YouTube's miniplayer (activate() expands it): that video comes first.
    await activate(null, { fromCurrent: t === 'watch' || miniplayerUp() });
  }

  function onAnyNavigateFinish(d) {
    S.pageType = d.pageType || null;
    if (S.active) return;
    // YouTube's report of the page this tab loaded: init() has decided about starting already (and may still wait
    // for the tab to be shown); only a later trip to Home asks again.
    if (d.initial) { (unasked || Promise.resolve(false)).then((started) => { if (!started) updateLauncher(); }); return; }
    let path = '';
    try { path = new URL(d.url, location.origin).pathname; } catch { /* ignore */ }
    if (path === '/' && settings().autoStart && !session.get(DISMISS_KEY) && S.inited) {
      // Same rules as on page load: not in a hidden tab, and not while a YouTube tab plays.
      startUnasked().then((started) => { if (!started) updateLauncher(); });
      return;
    }
    updateLauncher();
  }

  function onSettingsChanged({ settings: now, prev }) {
    if (now.showLauncher !== prev.showLauncher) updateLauncher();
    if (prev.seenMemory && !now.seenMemory) clearSeen();
    if (!now.autoHideOverlay && S.view) S.view.setIdle(false);
    if (S.view) S.view.setKeepClear(now.keepOverlayHidden);
    // Changed in the toolbar popup or in another tab: the same here.
    if (S.view && now.thumbnailMode !== S.view.isCover()) S.view.setCover(now.thumbnailMode);
    if (S.view) S.view.setAccent(now.accent);
    if (S.view && S.view.isSettingsOpen()) S.view.showSettings(true, now);
  }

  // ------------------------------------------------------------------ input
  function bindInput() {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', guardOurUiKeys, true);
    window.addEventListener('keypress', guardOurUiKeys, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    window.addEventListener('mousemove', () => { if (S.active) scheduleIdle(); }, { capture: true, passive: true });
    window.addEventListener('pointerdown', (e) => {
      if (!S.active) return;
      scheduleIdle();
      onUserInput(e.target);
      if (onSeekBar(e.target)) { scrub.drag = true; syncScrub(); }
    }, { capture: true, passive: true });
    const endDrag = () => { if (scrub.drag) { scrub.drag = false; if (S.active) syncScrub(); } };
    window.addEventListener('pointerup', endDrag, true);
    window.addEventListener('pointercancel', endDrag, true);
    // Mouse clicks on our buttons must not leave focus on them (Space would re-trigger the button instead of pausing),
    // except in the Help / Settings dialogs, which keep focus (and Tab) inside.
    window.addEventListener('pointerup', (e) => {
      if (!S.active || !S.view || !S.view.root) return;
      const btn = e.target && e.target.closest && e.target.closest('button');
      if (btn && S.view.root.contains(btn) && !btn.closest('.yti-modal')) setTimeout(() => { if (document.activeElement === btn) btn.blur(); }, 0);
    }, true);
    // YouTube's own fullscreen button / double-click make only the player fullscreen; use the immersive feed instead.
    window.addEventListener('click', (e) => {
      if (!S.active) return;
      const t = e.target;
      if (t && t.closest && t.closest('.ytp-menuitem[data-yti-off]')) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (t && t.closest && t.closest('#movie_player .ytp-fullscreen-button')) {
        e.preventDefault(); e.stopImmediatePropagation(); toggleImmersive();
        return;
      }
      requestAnimationFrame(syncYtMenu);   // a click may have opened or closed one of YouTube's player menus
    }, true);
    window.addEventListener('contextmenu', () => { if (S.active) requestAnimationFrame(syncYtMenu); }, true);
    window.addEventListener('pointerover', (e) => {
      if (!S.active) return;
      scrub.over = onSeekBar(e.target);
      syncScrub();
    }, { capture: true, passive: true });
    window.addEventListener('dblclick', (e) => {
      if (!S.active) return;
      const t = e.target;
      if (t && t.closest && t.closest('#movie_player') && !t.closest('.ytp-chrome-bottom')) {
        e.preventDefault(); e.stopImmediatePropagation(); toggleImmersive();
      }
    }, true);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', () => { S.stats.lastTick = Date.now(); });
  }

  function inOurUi(target) {
    const root = S.view && S.view.root;
    return !!(root && target && target.nodeType === 1 && root.contains(target));
  }

  // YouTube's seek preview opens where our info overlay (and, over the video, the rail) sits, so those step aside
  // while it shows: the pointer over the seek bar, a drag that began on it (pulled up, it becomes YouTube's precise
  // seeking), and its filmstrip while that stays open (checked on every player tick too).
  const scrub = { over: false, drag: false };
  const onSeekBar = (t) => !!(t && t.closest && t.closest('#movie_player :is(.ytp-progress-bar-container, .ytp-fine-scrubbing-container)'));
  function syncScrub() {
    const fine = !!document.querySelector('#movie_player.ytp-fine-scrubbing-enable');
    S.view.setYtScrub(scrub.over || scrub.drag || fine);
  }

  // YouTube's player menus (settings gear, right-click menu, share panel). Its "unmute" button is a .ytp-popup too.
  const YT_MENUS = '#movie_player .ytp-popup:not(.ytp-unmute), .ytp-contextmenu';

  /** One of YouTube's own player menus is open. */
  function ytMenuOpen() {
    for (const m of document.querySelectorAll(YT_MENUS)) {
      if (m.style.display !== 'none' && m.getClientRects().length) return true;
    }
    return false;
  }

  /** While one is open, our overlays that sit over the video step aside so its rows get the clicks. */
  function syncYtMenu() {
    if (!S.active || !S.view) return;
    S.view.setYtMenu(ytMenuOpen());
    switchMiniplayerRow(true);
  }

  /**
   * YouTube's miniplayer would take the player out of Instant and the tab to another page, so its row in the player's
   * right-click menu is off while Instant is open. Its icon finds it in every language; the row keeps its place
   * because YouTube has already sized the menu.
   */
  const MINIPLAYER_ICON = 'M21.20 3.01';
  function switchMiniplayerRow(off) {
    for (const it of document.querySelectorAll('.ytp-contextmenu .ytp-menuitem')) {
      const mini = /^mini-?\s?player$/i.test((it.textContent || '').trim())
        || [...it.querySelectorAll('path')].some((p) => (p.getAttribute('d') || '').startsWith(MINIPLAYER_ICON));
      if (!mini || off === it.hasAttribute('data-yti-off')) continue;
      it.toggleAttribute('data-yti-off', off);
      if (off) it.setAttribute('aria-disabled', 'true'); else it.removeAttribute('aria-disabled');
    }
  }

  /**
   * Keys aimed at our UI, or pressed while Help or Settings is open (wherever focus is: a click on a dialog's text
   * leaves it on <body>), are ours: they never reach YouTube's hotkeys behind it.
   */
  const oursKey = (target) => inOurUi(target) || !!(S.view && S.view.isModalOpen());

  /** keyup/keypress aimed at our UI must not reach YouTube's hotkey manager either. */
  function guardOurUiKeys(e) {
    if (S.active && oursKey(e.target)) e.stopImmediatePropagation();
  }

  function onKeyDown(e) {
    if (!S.active) return;
    const target = e.target;
    const ours = oursKey(target);
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const v = S.view;
    // Tab belongs to focus handling; the Help / Settings dialogs keep it inside themselves.
    if (e.key === 'Tab') { if (v.isModalOpen()) v.trapModalTab(e); return; }
    // Esc closes an open dialog wherever focus is in it (a dropdown included).
    if (e.key === 'Escape' && v.isModalOpen()) {
      v.showHelp(false); v.showSettings(false);
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    // Keys in one of YouTube's own dialogs above Instant (Join, sign-in, "still watching?") are its own: Esc closes it.
    if (target && target.closest && target.closest('ytd-popup-container')) return;
    // Typing in our search box: let the input have the key, but keep YouTube's single-key hotkeys
    // (k, /, i, t …) from seeing it. Enter and Escape go on to the box's own handler (submit / close).
    if (isTypingTarget(target)) { if (ours && e.key !== 'Enter' && e.key !== 'Escape') e.stopImmediatePropagation(); return; }
    onUserInput(target);
    const key = e.key;
    // Letters by the letter typed; with a non-Latin layout (Arabic, Cyrillic, Greek …) by the key's place, as
    // YouTube's own hotkeys do.
    const ascii = key.length === 1 && key.charCodeAt(0) < 128;
    const phys = /^Key([A-Z])$/.exec(e.code || '');
    const lower = ascii ? key.toLowerCase() : key.length === 1 && phys ? phys[1].toLowerCase() : key;
    const otherSlash = key.length === 1 && !ascii && e.code === 'Slash';   // e.g. 'ظ' / '؟' on an Arabic layout
    const slash = key === '/' || otherSlash;
    const help = key === '?' || (otherSlash && e.shiftKey);
    // YouTube keys that pull its player out from under Instant (miniplayer, theater, its own next / previous video)
    // or out of step with it (its full-screen key: Instant keeps full screen from YouTube), or focus its hidden
    // search box. Wherever focus is, they never reach YouTube while Instant is active.
    const ytBlocked = lower === 'i' || lower === 't' || slash || (e.shiftKey && (lower === 'n' || lower === 'p'));
    // YouTube's player menus (settings gear, right-click menu) keep their own arrows, Enter and Esc; Esc closes
    // the open menu instead of leaving Instant.
    if (target && target.closest && target.closest(YT_MENUS)) {
      const offRow = (key === 'Enter' || key === ' ') && target.closest('[data-yti-off]');
      if (ytBlocked || lower === 'f' || offRow) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    // Esc also closes YouTube's precise-seeking filmstrip (the seek bar pulled up) rather than Instant.
    if (e.key === 'Escape' && (ytMenuOpen() || document.querySelector('#movie_player.ytp-fine-scrubbing-enable'))) return;
    // Keyboard focus inside a drawer pane (comments, details, chapters): arrows and Page keys scroll it.
    if (target && target.closest && target.closest('.yti-drawer .yti-scroll') && /^(Arrow(Up|Down)|Page(Up|Down))$/.test(e.key)) {
      e.stopImmediatePropagation();
      return;
    }
    // Single-character shortcuts can be switched off (WCAG 2.1.4); the arrows, Page keys, Enter and Esc always
    // work, and so do YouTube's own player keys (Space, K, J, L, M …) except the blocked ones above and F. A key on
    // one of our own controls (Space on a switch) or in our dialogs never reaches YouTube's hotkeys.
    if (key.length === 1 && !help && !settings().singleKeys) {
      if (ytBlocked || lower === 'f') { e.preventDefault(); e.stopImmediatePropagation(); }
      else if (ours) e.stopImmediatePropagation();
      return;
    }
    // Account actions only from a real key press, never from a key event a page script made up.
    if ((lower === 's' || lower === 'x' || (lower === 'l' && e.shiftKey)) && !e.isTrusted) return;
    let handled = true;

    if (v.isModalOpen()) {
      if (help) v.showHelp(false);
      else handled = false;
    } else if (key === 'Escape' && v.isOverlayOpen()) {
      // The onboarding coach: Esc dismisses it; every other key works as usual (↓ also dismisses it).
      v.showOnboarding(false);
      markOnboarded();
    } else if (key === 'ArrowDown' || key === 'PageDown' || (lower === 'n' && e.shiftKey)) next();
    else if (key === 'ArrowUp' || key === 'PageUp' || (lower === 'p' && e.shiftKey)) prev();
    else if (key === 'Escape') {
      if (v.isDrawerOpen()) v.closeDrawer();
      else if (v.ytPanel()) closeAsk();
      else deactivate();
    }
    else if (help) v.showHelp(true);
    else if (lower === 'c' && e.shiftKey) { v.openDrawer('comments'); loadComments(); }
    else if (lower === 'l' && e.shiftKey) rate('like');
    else if (lower === 'f') toggleImmersive();
    // O is YouTube's caption-opacity key: inside Instant it hides and shows Instant's overlay instead.
    else if (lower === 'o' && !e.shiftKey) { if (!e.repeat) toggleClear({ fromKey: true }); }
    // T is YouTube's theater-mode key (never let through inside Instant): here it switches thumbnail mode.
    else if (lower === 't' && !e.shiftKey) { if (!e.repeat) toggleCover({ fromKey: true }); }
    else if (lower === 'q' && !e.shiftKey) { if (!e.repeat) doAction('queue'); }
    else if (lower === 'h') jumpHot();
    else if (lower === 'd') doAction('details');
    else if (lower === 's') toggleSave();
    else if (lower === 'x') notInterested();
    else if (lower === 'r') moreLikeThis();
    else if (key === 'Enter') {
      // On a focused button (ours, or YouTube's Skip during an ad) Enter presses it.
      if (target && target.closest && target.closest('button, a, [role="button"]')) handled = false;
      else deactivate({ reason: 'commit' });
    }
    else if (lower === 'i' || lower === 't' || slash) { /* swallow: miniplayer / theater / masthead search */ }
    else handled = false;

    if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
    else if (ours) e.stopImmediatePropagation(); // e.g. Space/Enter on one of our buttons
    scheduleIdle();
  }

  function wheelDelta(e) {
    if (e.deltaMode === 1) return e.deltaY * 16;
    if (e.deltaMode === 2) return e.deltaY * window.innerHeight;
    return e.deltaY;
  }

  /** Our scrolling panes, YouTube's player menus (long caption or quality lists) and an ad banner cut short scroll. */
  function scrollsItself(t) {
    if (!t || !t.closest) return false;
    if (t.closest('.yti-scroll') || t.closest(YT_MENUS) || t.closest('[data-yti-panel]')) return true;   // also YouTube's Ask panel
    const ads = t.closest('#player-ads');
    return !!ads && ads.scrollHeight > ads.clientHeight + 1;
  }

  function onWheel(e) {
    if (!S.active) return;
    if (e.ctrlKey) return; // pinch-zoom
    if (scrollsItself(e.target)) return;   // no swipe
    if (S.view.isModalOpen()) return;
    e.preventDefault();
    const dy = wheelDelta(e);
    if (Math.abs(dy) < Math.abs(e.deltaX)) return;
    onUserInput(null);
    const w = S.wheel;
    const now = performance.now();
    if (w.locked) { w.lastTs = now; return; }
    // A little friction once you've invested in a video, so a stray notch can't throw away minute 23: then it
    // takes two notches (within 0.8 s), and the first one says so.
    const invested = dwellSec() >= INVESTED_SEC;
    if (now - w.lastTs > (invested ? 800 : 220)) w.accum = 0;
    w.lastTs = now;
    w.accum += dy;
    const threshold = invested ? 150 : 45;
    if (Math.abs(w.accum) < threshold) {
      if (invested && S.item && w.hinted !== S.item.id) {
        // Only when the scrolling stalls short of a swipe (a trackpad gets there within a few events).
        const id = S.item.id;
        clearTimeout(w.hintTimer);
        w.hintTimer = setTimeout(() => {
          if (!S.active || !S.item || S.item.id !== id || !w.accum || w.hinted === id) return;
          w.hinted = id;
          S.view.toast(w.accum > 0 ? 'Scroll again for the next video' : 'Scroll again for the previous video', { ms: 1600 });
        }, 350);
      }
      return;
    }
    const dir = Math.sign(w.accum);
    w.accum = 0;
    w.locked = true;
    w.lockedAt = now;
    if (dir > 0) next(); else prev();
    const unlock = () => {
      const n = performance.now();
      if (n - w.lastTs > 160 && n - w.lockedAt > SLIDE_LOCK_MS) w.locked = false;
      else setTimeout(unlock, 50);
    };
    setTimeout(unlock, 120);
  }

  function onTouchStart(e) {
    if (!S.active || e.touches.length !== 1) { S.touch = null; return; }
    if (scrollsItself(e.target)) { S.touch = null; return; }
    const p = e.touches[0];
    S.touch = { x: p.clientX, y: p.clientY, t: performance.now() };
  }

  function onTouchEnd(e) {
    const st = S.touch;
    S.touch = null;
    if (!S.active || !st || S.view.isModalOpen()) return;
    const p = e.changedTouches[0];
    if (!p) return;
    const dx = p.clientX - st.x, dy = p.clientY - st.y, dt = performance.now() - st.t;
    if (dt > 900 || Math.abs(dy) < 60 || Math.abs(dy) < Math.abs(dx) * 1.5) return;
    if (dy < 0) next(); else prev();
  }

  // ------------------------------------------------------------------ YouTube's own Ask, Join and ad Skip
  const ASK_PANEL = 'ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"]';
  const PANEL_OPEN = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';

  /** YouTube's watch page for the current video (Instant plays it there, hidden), or null while it shows another. */
  function currentWatchPage() {
    const flexy = S.item && document.querySelector('ytd-watch-flexy');
    return flexy && flexy.getAttribute('video-id') === S.item.id ? flexy : null;
  }

  /**
   * YouTube's Ask for the current video (signed in, where YouTube offers it): its panel and the button that opens it,
   * "Ask" in the action row, else the description's "Ask questions" (found by its element, in any language).
   */
  function ytAsk() {
    const flexy = currentWatchPage();
    const panel = flexy && flexy.querySelector(ASK_PANEL);
    const btn = panel && (flexy.querySelector('ytd-watch-metadata #flexible-item-buttons button[aria-label="Ask"]')
      || flexy.querySelector('ytd-watch-metadata yt-video-description-youchat-section-view-model button'));
    return btn ? { panel, btn } : null;
  }

  let askWatch = null;

  /** YouTube's own Ask panel, opened with its own button and shown in the drawer's place. */
  async function openAsk() {
    const a = ytAsk();
    if (!a) { S.view.toast('Ask isn’t available for this video'); return; }
    if (a.panel.getAttribute('visibility') !== PANEL_OPEN) a.btn.click();
    for (let i = 0; i < 30 && a.panel.getAttribute('visibility') !== PANEL_OPEN; i++) await sleep(100);
    if (!S.active) return;
    if (a.panel.getAttribute('visibility') !== PANEL_OPEN) { S.view.toast('Couldn’t open Ask'); return; }
    S.view.showYtPanel(a.panel);
    if (askWatch) askWatch.disconnect();
    // Closed with its own ✕ (or by YouTube): the stage gets its width back.
    askWatch = new MutationObserver(() => { if (a.panel.getAttribute('visibility') !== PANEL_OPEN) dropAsk(); });
    askWatch.observe(a.panel, { attributes: true, attributeFilter: ['visibility'] });
  }

  function dropAsk() {
    if (askWatch) { askWatch.disconnect(); askWatch = null; }
    if (S.view) S.view.hideYtPanel();
  }

  /** Closed with the panel's own ✕, so YouTube's state stays right. */
  function closeAsk() {
    const p = S.view && S.view.ytPanel();
    if (!p) return;
    const x = p.querySelector('#header #visibility-button button');
    if (x && p.getAttribute('visibility') === PANEL_OPEN) x.click();
    dropAsk();
  }

  /** On every tick: the rail's Ask where YouTube offers it; a panel YouTube closed or replaced is let go. */
  function syncAsk() {
    S.view.setAsk(!!ytAsk());
    const p = S.view.ytPanel();
    if (p && (!p.isConnected || p.getAttribute('visibility') !== PANEL_OPEN)) dropAsk();
  }

  /**
   * Join (channel memberships): YouTube's own Join button on the watch page opens its offer above Instant (YouTube's
   * dialogs stay visible, styles.css). Without one in reach, the channel's join page in a new tab.
   */
  function openJoin() {
    const flexy = currentWatchPage();
    const btn = flexy && flexy.querySelector('ytd-watch-metadata #sponsor-button button');
    if (btn) { btn.click(); return; }
    const id = (S.digest && S.digest.channel && S.digest.channel.id) || (S.item && S.item.channel && S.item.channel.id);
    if (!id) { S.view.toast('Couldn’t open Join for this channel'); return; }
    S.player.pause().catch(() => {});
    window.open(`https://www.youtube.com/channel/${encodeURIComponent(id)}/join`, '_blank', 'noopener');
  }

  /** YouTube's Skip button for the ad playing, once it shows one (an ad that can't be skipped yet has none). */
  function adSkipButton() {
    const mp = document.querySelector('ytd-watch-flexy #movie_player.ad-showing, body > #player #movie_player.ad-showing');
    if (!mp) return null;
    for (const b of mp.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button')) {
      const cs = getComputedStyle(b);
      if (!b.disabled && b.getClientRects().length && cs.visibility !== 'hidden' && +cs.opacity > 0.5) return b;
    }
    return null;
  }

  /**
   * YouTube takes only a real press on its Skip button (a click made by a script is ignored): once it shows, it gets
   * the keyboard focus, so Enter presses it (the Ad badge says so). Focus elsewhere in our UI (typing, a dialog) is
   * left alone.
   */
  function syncSkip(ad) {
    const btn = ad ? adSkipButton() : null;
    const a = document.activeElement;
    if (btn && a !== btn && (!a || a === document.body || (a.closest && a.closest('#movie_player')))) btn.focus({ preventScroll: true });
    S.view.setAdSkippable(btn && document.activeElement === btn ? 'Enter' : null);
  }

  // ------------------------------------------------------------------ other YouTube tabs
  // One soundtrack at a time: an auto-start waits for no other YouTube tab to be playing (see startUnasked), and
  // when Instant starts playing in one tab, a hidden Instant tab elsewhere pauses (after its ad, if one plays: an ad
  // is never interrupted or covered by a card). A same-origin courtesy channel: any script on youtube.com could
  // post on it, and could pause the player directly anyway.
  const TAB_ID = Math.random().toString(36).slice(2);
  let tabs = null;

  function bindTabs() {
    if (typeof BroadcastChannel !== 'function') return;
    try { tabs = new BroadcastChannel('yti:tabs'); } catch { return; }
    tabs.addEventListener('message', async (e) => {
      const m = e.data;
      if (!m || typeof m !== 'object' || m.from === TAB_ID) return;
      if (m.type === 'query') {
        // Audible playback anywhere in this tab: an ad, YouTube's miniplayer, Instant or regular YouTube.
        if (await YTI.bridge.call('audible').catch(() => false)) tabs.postMessage({ type: 'playing', from: TAB_ID, to: m.from });
      } else if (m.type === 'playing-here' && S.active && document.hidden) {
        const s = S.player.snapshot;
        // The current video itself, past its start and its ad. Right after a swipe the player still shows the video
        // left (paused by Instant) until YouTube swaps in the next one.
        const mine = !!(s && S.item && s.videoId === S.item.id && S.player.startedFor === S.item.id && !s.ad);
        if (mine && S.player.isPlaying) pauseForOtherTab();
        // About to play by itself (its ad plays, it is still loading, YouTube's autoplay goes on): it pauses once its
        // video plays (the 'state' handler). One the user paused is left alone, also when resumed from outside.
        else if (!mine || s.state !== YTI.PlayerController.STATES.PAUSED) S.quietPending = true;
      }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) S.quietPending = false; });
  }

  function pauseForOtherTab() {
    showPausingCard({
      kind: 'end', title: 'Paused', text: 'Instant started playing in another tab.',
      actions: [{ id: 'dismiss', label: 'Resume', primary: true }, { id: 'exit', label: 'Back to YouTube' }],
    });
  }

  /**
   * Whether another YouTube tab plays with sound, asked two ways: the browser's own sound indicator (through the
   * service worker, whatever the other tab is busy with) and the other tabs themselves (they answer only if so). A
   * yes from either counts. The indicator's no doesn't (it is off in a quiet stretch of a playing video): only "no
   * other YouTube tab Instant runs in" settles it early. `quick` resolves within 200 ms: whether to start at all.
   * `settled` resolves true on a yes, else false after 1.5 s; an auto-start already loading its feed then stops
   * before its first video (activate's and startFeed's gate).
   */
  function askOtherTabs() {
    const settled = new Promise((resolve) => {
      let timer = 0, over = false;
      const onMsg = (e) => { const m = e.data; if (m && m.type === 'playing' && m.to === TAB_ID) done(true); };
      const done = (v) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        if (tabs) tabs.removeEventListener('message', onMsg);
        resolve(v);
      };
      timer = setTimeout(() => done(false), 1500);
      if (tabs) {
        tabs.addEventListener('message', onMsg);
        try { tabs.postMessage({ type: 'query', from: TAB_ID }); } catch { /* closed */ }
      }
      try {
        chrome.runtime.sendMessage({ type: 'yti:audible' }).then((r) => {
          if (r && r.playing === true) done(true);
          else if (r && r.playing === false && r.others === 0) done(false);   // no other tab that could answer
        }, () => {});
      } catch { /* the extension was reloaded: the tabs' own answers only */ }
    });
    return { quick: Promise.race([settled, sleep(200).then(() => false)]), settled };
  }

  function announcePlaying() {
    try { if (tabs) tabs.postMessage({ type: 'playing-here', from: TAB_ID }); } catch { /* closed */ }
  }

  // ------------------------------------------------------------------ messages from popup / background
  function bindMessages() {
    if (!(globalThis.chrome && chrome.runtime && chrome.runtime.onMessage)) return;
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'yti:toggle') {
        const wasActive = S.active;
        if (wasActive) deactivate(); else launch();
        sendResponse({ ok: true, active: !wasActive });
      } else if (msg.type === 'yti:open') {
        const type = ['home', 'subscriptions', 'watchlater'].includes(msg.feed) ? msg.feed : null;
        const src = type ? { type, label: SOURCE_LABELS[type] } : null;   // null: activate() picks the default
        openFeed(src);
        sendResponse({ ok: true });
      } else if (msg.type === 'yti:status') {
        sendResponse({
          ok: true, active: S.active, loggedIn: loggedIn(),
          feed: S.source ? S.source.type : null, index: S.index, total: S.feed ? S.feed.items.length : 0,
        });
      }
    });
  }

  /**
   * The popup (or the service worker for it) asks for Instant, maybe with a feed: closed, it opens with that feed;
   * open, it switches to it (not to the feed it already shows); still starting, the feed comes once it has started
   * (never before the first-run notice is answered).
   */
  async function openFeed(src) {
    if (!S.active) { activate(src); return; }
    for (let i = 0; i < 100 && S.starting; i++) await sleep(100);
    if (!S.active || S.starting) return;
    if (!src) { if (!S.feed) startFeed(defaultSource()); return; }
    if (src.type !== 'home' && !loggedIn()) { S.view.toast('Sign in to YouTube to use this feed', { kind: 'error' }); return; }
    if (!S.source || S.source.type !== src.type) startFeed(src);
  }

  // setSleep: for the console and the live test (a timer of seconds, as a fraction of a minute).
  YTI.app = { init, activate, deactivate, next, prev, setSleep, get state() { return S; } };
  // Small helper kept for console debugging: YTI.app.sleep(ms)
  YTI.app.sleep = sleep;
})();
