// YTI.View: every DOM node of Instant mode (poster track, overlays, panels, modals, launcher pill).
// No business logic: app.js drives it through methods and receives user intent through `handlers`.
// Positioned pieces align to the stage rect via --yti-x/--yti-y/--yti-w/--yti-h (plus helpers) that
// layout() writes on <html>; styles.css positions YouTube's real player with the same variables.
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.View) return;

  const { h, icon, svgEl, setChildren, formatTime, clamp, debounce } = YTI.util;

  // ---- Layout (px), see docs/SPEC.md "UX spec"
  const TOPBAR_H = 64, CHIPS_H = 44, BOTTOM_H = 40, SIDE_WIDE = 160, SIDE_NARROW = 24, DRAWER_W = 400;
  const NARROW_BELOW = 1100, SHORT_BELOW = 640;
  const CONTROLS_H = 64;     // YouTube's control bar: overlays on the video stay above it
  const INSET = 12;          // overlay inset from the video edges
  const NAV_PILL_H = 44;     // nav as a row (overlay modes)
  const RADIUS = 14;
  const SLIDE_MS = 320, FADE_MS = 120, EASE = 'cubic-bezier(.2,.8,.2,1)';
  // Rail densities, tried in order: [name, button, label block, gap]
  const RAIL_DENSITY = [['full', 44, 19, 10], ['compact', 44, 0, 10], ['tight', 38, 0, 6]];

  const SIGNIN_HINT = {
    like: 'Sign in to YouTube to like videos',
    dislike: 'Sign in to YouTube to rate videos',
    save: 'Sign in to YouTube to save videos',
    notInterested: 'Sign in to YouTube to tune your feed',
    subscribe: 'Sign in to YouTube to subscribe',
  };

  // [action, icon, label, accessible name, shortcut key (shown in the tooltip)]
  const RAIL = [
    ['like', 'like', 'Like', 'Like', 'Shift+L'],
    ['dislike', 'dislike', 'Dislike', 'Dislike'],
    ['comments', 'comment', 'Comments', 'Comments', 'Shift+C'],
    ['save', 'bookmark', 'Save', 'Save to Watch later', 'S'],
    ['share', 'share', 'Share', 'Copy the link'],
    ['ask', 'sparkle', 'Ask', 'Ask about this video'],   // YouTube's own Ask panel; only where YouTube offers it
    ['related', 'layers', 'Similar', 'More like this', 'R'],
    ['notInterested', 'ban', 'Not for me', 'Not interested', 'X'],
  ];

  const SHORTCUTS = [
    ['Feed', [
      [[['↓'], ['Page Down'], ['Shift', 'N']], 'Next video'],
      [[['↑'], ['Page Up'], ['Shift', 'P']], 'Previous video'],
      [[['Scroll'], ['Swipe']], 'Next / previous video'],
      [[['Q']], 'Queue: what’s next, jump to any video'],
      [[['Enter']], 'Watch on YouTube (skips an ad once YouTube shows Skip)'],
      [[['Esc']], 'Close panel, then back to YouTube'],
    ]],
    ['This video', [
      [[['H']], 'Jump to the most replayed part'],
      [[['Shift', 'L']], 'Like'],
      [[['S']], 'Save to Watch later'],
      [[['X']], 'Not interested'],
      [[['R']], 'More like this'],
      [[['D']], 'Details'],
      [[['Shift', 'C']], 'Comments'],
    ]],
    ['View', [
      [[['T']], 'Thumbnail mode: only the thumbnail'],
      [[['O']], 'Hide / show the overlay'],
      [[['F']], 'Immersive full screen'],
      [[['?']], 'Keyboard shortcuts'],
    ]],
    ['Player (YouTube)', [
      [[['Space'], ['K']], 'Play / pause'],
      [[['J'], ['L']], 'Back / forward 10 s'],
      [[['←'], ['→']], 'Back / forward 5 s'],
      [[['M']], 'Mute'],
      [[['C']], 'Captions'],
      [[['0'], ['9']], 'Jump to 0–90%'],
      [[['<'], ['>']], 'Playback speed'],
    ]],
  ];

  // Settings modal schema: every key of YTI.settings.DEFAULTS, with friendly labels.
  const SETTINGS = [
    ['Feed', [
      { key: 'defaultFeed', type: 'segmented', label: 'Start with', options: [['home', 'For you'], ['subscriptions', 'Subscriptions'], ['watchlater', 'Watch later']] },
      { key: 'hideWatched', type: 'toggle', label: 'Skip videos you have watched', hint: 'Hides videos watched 90% or more' },
      { key: 'hideLive', type: 'toggle', label: 'Skip live streams' },
      { key: 'minDurationSec', type: 'select', label: 'Minimum length', hint: 'Shorter videos are skipped', options: [[0, 'Any length'], [60, '1 min or longer'], [120, '2 min or longer'], [240, '4 min or longer'], [600, '10 min or longer'], [1200, '20 min or longer'], [1800, '30 min or longer']] },
      { key: 'seenMemory', type: 'toggle', label: 'Don’t repeat videos I skipped', hint: 'Videos you skip within 8 seconds stay hidden for 14 days. Turning this off forgets them.' },
      { key: 'searchLength', type: 'segmented', label: 'Search results', options: [['any', 'Any length'], ['medium', '3–20 min'], ['long', 'Over 20 min']] },
    ]],
    ['Playback', [
      { key: 'startMode', type: 'segmented', label: 'Start videos', options: [['beginning', 'From the start'], ['hot', 'At the most replayed part']] },
      { key: 'resumePartial', type: 'toggle', label: 'Resume where you left off', hint: 'For videos you started before' },
      { key: 'autoAdvance', type: 'toggle', label: 'Play the next video automatically', hint: 'When a video ends. In a background tab, YouTube’s own autoplay picks it' },
      { key: 'skipUnplayable', type: 'toggle', label: 'Skip videos that cannot play', hint: 'Age-restricted, blocked or members-only' },
    ]],
    ['Appearance', [
      { key: 'accent', type: 'swatch', label: 'Accent colour', options: [['ruby', 'Ruby'], ['sunset', 'Sunset'], ['emerald', 'Emerald'], ['ocean', 'Ocean'], ['violet', 'Violet'], ['rose', 'Rose']] },
      { key: 'thumbnailMode', type: 'toggle', label: 'Thumbnail mode', hint: 'Shows the thumbnail instead of the video while it plays (T, or the picture button). Ads always show' },
    ]],
    ['Interface', [
      { key: 'autoStart', type: 'toggle', label: 'Open Instant on the YouTube home page' },
      { key: 'showLauncher', type: 'toggle', label: 'Show the Instant button on other YouTube pages' },
      { key: 'autoHideOverlay', type: 'toggle', label: 'Fade the overlay while a video plays' },
      { key: 'keepOverlayHidden', type: 'toggle', label: 'Keep the overlay hidden on the next videos', hint: 'Once you hide it (O, or the eye button), it stays hidden until you show it again' },
      { key: 'singleKeys', type: 'toggle', label: 'Single-key shortcuts', hint: 'T, O, Q, F, H, S, D, X, R… Arrows, Enter and Esc always work' },
    ]],
    ['Wellbeing', [
      { key: 'breakReminderMin', type: 'select', label: 'Remind me to take a break', options: [[0, 'Off'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [45, 'Every 45 minutes'], [60, 'Every hour'], [90, 'Every 90 minutes'], [120, 'Every 2 hours']] },
    ]],
  ];

  const MESSAGE_ICON = { empty: 'sparkle', error: 'retry', unplayable: 'ban', end: 'check', signin: 'bolt' };

  // ---- Small DOM helpers
  const stopWheel = (e) => e.stopPropagation();
  const str = (v) => (v === null || v === undefined ? '' : String(v));
  const thumbOf = (item) => (item && (item.thumb || (item.id ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : null))) || null;

  /** Mark a scrollable panel so app.js ignores wheel events inside it, and keep them from bubbling. */
  function scroller(el) {
    el.classList.add('yti-scroll');
    el.addEventListener('wheel', stopWheel, { passive: true });
    return el;
  }

  function spinner(cls) {
    return svgEl('svg', { class: 'yti-spinner' + (cls ? ' ' + cls : ''), viewBox: '0 0 44 44', 'aria-hidden': 'true', focusable: 'false' },
      svgEl('circle', { class: 'yti-spinner-track', cx: 22, cy: 22, r: 18, fill: 'none', 'stroke-width': 4 }),
      svgEl('circle', { class: 'yti-spinner-arc', cx: 22, cy: 22, r: 18, fill: 'none', 'stroke-width': 4, 'stroke-linecap': 'round' }));
  }

  function verifiedBadge() {
    return svgEl('svg', { class: 'yti-verified', viewBox: '0 0 24 24', width: 14, height: 14, role: 'img', 'aria-label': 'Verified' },
      svgEl('circle', { cx: 12, cy: 12, r: 10, fill: 'currentColor' }),
      svgEl('path', { d: 'M7.6 12.3l3 3 5.8-6', fill: 'none', stroke: '#0b0b0f', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  }

  function firstLetter(name) {
    const m = str(name).match(/[\p{L}\p{N}]/u);
    return m ? m[0].toUpperCase() : '?';
  }

  function hueOf(name) {
    let x = 7;
    for (const ch of str(name)) x = (x * 31 + ch.codePointAt(0)) >>> 0;
    return x % 360;
  }

  /** Fill an avatar holder with the image, falling back to the channel initial. */
  function fillAvatar(holder, url, name) {
    holder.style.setProperty('--yti-av-hue', String(hueOf(name)));
    const letter = h('span', { class: 'yti-avatar-letter' }, firstLetter(name));
    if (!url) { setChildren(holder, letter); return holder; }
    const img = h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
    img.addEventListener('error', () => img.remove(), { once: true });
    setChildren(holder, letter, img);
    return holder;
  }

  function avatar(url, name, cls) {
    return fillAvatar(h('span', { class: 'yti-avatar' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' }), url, name);
  }

  function parseTs(s) {
    return str(s).split(':').reduce((acc, v) => acc * 60 + (parseInt(v, 10) || 0), 0);
  }

  /**
   * "1,234 Comments" -> "1,234" for the narrow rail label. A short magnitude word stays: "1.2K", "102 mil",
   * "102 тыс.", "1 लाख", "1.2万".
   */
  function shortCount(text) {
    const t = str(text).trim();
    if (!t) return '';
    const m = t.match(/^[\d.,\s]*\d[\d.,]*(?:\s?[^\s\d]{1,6}(?=\s|$))?/u);
    return m ? m[0].trim() : t;
  }

  function kbd(text) { return h('kbd', { class: 'yti-kbd' }, text); }

  /** Three bars that move while the video plays (styles.css stops them while it is paused). */
  function eqBars() { return h('span', { class: 'yti-eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')); }

  /**
   * "2.9M views · 5 months ago · 53:11" with each part isolated, so right-to-left text can't reorder the line. One
   * span: in a flex line (next to a LIVE badge) the parts are not flex items of their own.
   */
  function metaParts(parts, sep) {
    return h('span', null, parts.filter(Boolean).map((p, i) => [i ? sep : null, h('bdi', null, str(p))]));
  }

  /** Catmull-Rom spline through points -> smooth SVG path (for the heatmap). */
  function smoothPath(pts) {
    if (!pts.length) return '';
    const f = (n) => Math.round(n * 10) / 10;
    let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += `C${f(c1[0])},${f(clamp(c1[1], 0, 100))} ${f(c2[0])},${f(clamp(c2[1], 0, 100))} ${f(p2[0])},${f(p2[1])}`;
    }
    return d;
  }

  class View {
    constructor(handlers) {
      this.handlers = handlers || {};
      this.s = {
        mounted: false, active: false, ready: false, immersive: false, drawerOpen: false, drawerTab: 'details',
        aspect: 16 / 9, hasChips: false, rect: { x: 0, y: 0, w: 0, h: 0 },
        item: null, ctx: {}, digest: null, rating: null, saved: null, subscribed: null, loggedIn: true,
        time: 0, duration: 0, chapters: [], chapterIdx: -2, heatmap: null, peakSec: null,
        muted: false, unmute: false, ad: false, paused: false, idle: false, loading: null, message: null,
        coach: false, settings: null, launcher: { visible: false, label: 'Instant' }, cover: false, sleep: null, accent: 'ruby',
        pos: 1, total: 0, hasMore: false, neighbors: { prev: null, cur: null, next: null },
      };
      this.el = {};
      this.toggles = { like: [], dislike: [], save: [] };
      this._slide = null;
      this._queuedNeighbors = null;
      this._shift = 0;
      this._pendingDigest = null;
      this._lastClock = '';
      this._selfResize = false;
      this._restoreFocus = null;
      this._commentsWanted = false;
      this._queueSig = null;
      this._tip = { el: null, timer: 0, hiddenAt: 0 };
      this._reducedMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      this._debouncedLayout = debounce(() => this.layout(), 50);
      this._debouncedLauncher = debounce(() => this._syncLauncher(), 120);
      this._onResize = () => { if (!this._selfResize) { this._debouncedLayout(); this._debouncedLauncher(); } };
      this._onFullscreen = () => { this._syncLauncher(); this.layout(); setTimeout(() => this.layout(), 150); };
      this._build();
    }

    // ================================================================ build

    _emit(name, ...args) {
      const fn = this.handlers && this.handlers[name];
      if (typeof fn !== 'function') return undefined;
      try { return fn(...args); } catch (e) { YTI.warn('view handler failed:', name, e); return undefined; }
    }

    _action(name, payload) { this._emit('onAction', name, payload); }

    _build() {
      this.backdrop = this._buildBackdrop();
      this.float = this._buildFloat();
      this.track = h('div', { class: 'yti-track', 'aria-hidden': 'true' });
      this.cards = { prev: this._makeCard('prev'), cur: this._makeCard('cur'), next: this._makeCard('next') };
      for (const c of Object.values(this.cards)) this.track.appendChild(c.el);

      this.root = h('div', { id: 'yti-root', class: 'yti-rail-full yti-no-item yti-no-feed', 'aria-hidden': 'true', lang: 'en' },
        this.track,
        this._buildStageBits(),
        this._buildInfo(),
        this._buildRail(),
        this._buildNav(),
        this._buildProgress(),
        this._buildMessage(),
        this._buildCoach(),
        this._buildTopbar(),
        this._buildChips(),
        this._buildDrawer(),
        this._buildHelp(),
        this._buildSettings());
      this._renderSkeletonDetails();
      this._bindTips(this.root);
      this._bindTips(this.float);
      // The player's fade follows the info overlay: the same states of #yti-root (and the overlay's own hidden) hide both.
      if (typeof MutationObserver === 'function') {
        this._pscrimMo = new MutationObserver(() => this._syncPscrim());
        this._pscrimMo.observe(this.root, { attributes: true, attributeFilter: ['class'] });
        this._pscrimMo.observe(this.el.info, { attributes: true, attributeFilter: ['hidden'] });
      }
    }

    _syncPscrim() {
      const c = this.root.classList;
      const off = ['yti-is-sliding', 'yti-has-msg', 'yti-is-ad', 'yti-yt-scrub', 'yti-yt-menu', 'yti-is-idle', 'yti-no-item', 'yti-stage-xs', 'yti-clear'];
      this.el.pscrim.classList.toggle('yti-on', this.s.active && !this.el.info.hidden && !off.some((k) => c.contains(k)));
      this.el.pscrim.classList.toggle('yti-slow', c.contains('yti-is-idle'));   // fades out as slowly as the overlay
    }

    _buildBackdrop() {
      const a = h('img', { class: 'yti-bd-img', alt: '', decoding: 'async', draggable: 'false' });
      const b = h('img', { class: 'yti-bd-img', alt: '', decoding: 'async', draggable: 'false' });
      this._bd = { layers: [a, b], front: 0, src: null };
      return h('div', { id: 'yti-backdrop', 'aria-hidden': 'true' }, a, b, h('div', { class: 'yti-bd-shade' }));
    }

    /** Launcher pill + toast stack: lives outside #yti-root so both work while Instant is off. */
    _buildFloat() {
      this.el.launchLabel = h('span', { class: 'yti-launch-label' }, 'Instant');
      this.el.launch = h('div', { class: 'yti-launch', hidden: true },
        h('button', { type: 'button', class: 'yti-launch-main', 'aria-label': 'Open Instant', title: 'Swipe through your feed', onClick: () => this._emit('onLauncher') },
          h('span', { class: 'yti-launch-bolt' }, icon('bolt', { size: 16 })), this.el.launchLabel),
        h('button', {
          type: 'button', class: 'yti-launch-x', 'aria-label': 'Hide the Instant button', title: 'Hide',
          onClick: () => { this.s.launcher.visible = false; this._syncLauncher(); this._emit('onLauncherDismiss'); },
        }, icon('close', { size: 12, stroke: 2.6 })));
      this.el.toasts = h('div', { class: 'yti-toasts', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'false' });
      // Every control has an accessible name of its own: the tooltip is a visual hint (with the shortcut key).
      this.el.tip = h('div', { class: 'yti-tip', 'aria-hidden': 'true' });
      return h('div', { id: 'yti-launcher' }, this.el.launch, this.el.toasts, this.el.tip);
    }

    // ================================================================ tooltips

    /**
     * Our own tooltips in place of the browser's (slow, unstyled): a control's `title` becomes data-yti-tip, shown
     * on hover or keyboard focus. A title ending in a key, "Immersive full screen (F)", shows that key as a key cap.
     */
    _bindTips(box) {
      const adopt = (el) => {
        const t = el.getAttribute('title');
        if (t === null) return;
        el.removeAttribute('title');
        if (t) el.setAttribute('data-yti-tip', t); else el.removeAttribute('data-yti-tip');
        if (this._tip.el === el) { if (t && this.el.tip.classList.contains('yti-show')) this._tipShow(el, true); else this._tipHide(); }
      };
      const find = (t) => {
        const el = t && t.closest ? t.closest('[title], [data-yti-tip]') : null;
        if (!el || !box.contains(el)) return null;
        adopt(el);
        return el.hasAttribute('data-yti-tip') ? el : null;
      };
      for (const el of box.querySelectorAll('[title]')) adopt(el);
      if (typeof MutationObserver === 'function') {
        // A title set later (the eye button's label flips, account actions get their sign-in reason) is adopted too.
        // So are the titles of nodes added later (tabs, the details panel's buttons, timestamps).
        new MutationObserver((recs) => {
          for (const r of recs) {
            if (r.type === 'attributes') { adopt(r.target); continue; }
            for (const n of r.addedNodes) {
              if (n.nodeType !== 1) continue;
              adopt(n);
              for (const el of n.querySelectorAll('[title]')) adopt(el);
            }
          }
        }).observe(box, { attributes: true, attributeFilter: ['title'], childList: true, subtree: true });
      }
      box.addEventListener('pointerover', (ev) => {
        if (ev.pointerType === 'touch') return;
        const el = find(ev.target);
        if (el === this._tip.el) return;
        if (el) this._tipShow(el); else this._tipHide();
      });
      box.addEventListener('pointerout', (ev) => {
        const el = this._tip.el;
        if (el && !(ev.relatedTarget && el.contains(ev.relatedTarget))) this._tipHide();
      });
      box.addEventListener('pointerdown', () => this._tipHide());
      box.addEventListener('focusin', (ev) => {
        const el = find(ev.target);
        let visible = false;
        // Not for focus we moved ourselves (a dialog opening puts it on its Close button).
        try { visible = !!el && Date.now() > (this._tipMuteUntil || 0) && ev.target.matches(':focus-visible'); } catch { visible = false; }
        if (visible) this._tipShow(el, true); else this._tipHide();
      });
      box.addEventListener('focusout', () => this._tipHide());
    }

    _tipShow(el, now) {
      const t = this._tip;
      clearTimeout(t.timer);
      t.el = el;
      const show = () => {
        const tip = this.el.tip;
        const text = el.getAttribute('data-yti-tip');
        if (t.el !== el || !text || !el.isConnected || !el.getClientRects().length) { this._tipHide(); return; }
        const m = /^(.+?)\s*\(((?:Shift\+)?(?:[A-Z?↑↓]|Esc|Enter))\)$/.exec(text);
        setChildren(tip, h('span', null, m ? m[1] : text), m ? h('span', { class: 'yti-tip-keys' }, m[2].split('+').map(kbd)) : null);
        tip.classList.add('yti-show');
        // Beside the rail and the nav column (they run down the side); under a control in the top half, else above.
        const r = el.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, GAP = 10, M = 8;
        const w = tip.offsetWidth, hh = tip.offsetHeight;
        const side = !!el.closest('.yti-rail') || (!!el.closest('.yti-nav') && !this.root.classList.contains('yti-is-overlay'));
        let x, y;
        if (side && r.left - GAP - w >= M) { x = r.left - GAP - w; y = r.top + Math.min(r.height, 48) / 2 - hh / 2; }
        else { x = r.left + r.width / 2 - w / 2; y = r.top + r.height / 2 < H / 2 ? r.bottom + GAP : r.top - GAP - hh; }
        tip.style.left = `${Math.round(clamp(x, M, Math.max(M, W - w - M)))}px`;
        tip.style.top = `${Math.round(clamp(y, M, Math.max(M, H - hh - M)))}px`;
      };
      // The first one waits a moment; moving on to the next control shows its tip at once.
      if (now || Date.now() - t.hiddenAt < 350) show(); else t.timer = setTimeout(show, 420);
    }

    _tipHide() {
      const t = this._tip;
      clearTimeout(t.timer);
      if (this.el.tip && this.el.tip.classList.contains('yti-show')) { this.el.tip.classList.remove('yti-show'); t.hiddenAt = Date.now(); }
      t.el = null;
    }

    _makeCard(slot) {
      const card = {
        item: null,
        blur: h('img', { class: 'yti-card-blur', alt: '', decoding: 'async', draggable: 'false' }),
        img: h('img', { class: 'yti-card-img', alt: '', decoding: 'async', draggable: 'false' }),
        moving: h('img', { class: 'yti-card-moving', alt: '', decoding: 'async', draggable: 'false' }),
        cap: h('div', { class: 'yti-card-cap' }),
        watched: h('i'),
      };
      card.el = h('div', { class: `yti-card yti-slot-${slot} yti-card-empty` },
        card.blur, card.img, card.moving,
        h('div', { class: 'yti-card-shade' }),
        h('div', { class: 'yti-card-spin' }, spinner()),
        card.cap,
        h('div', { class: 'yti-card-watched' }, card.watched));
      card.img.addEventListener('load', () => card.el.classList.add('yti-img-ok'));
      card.img.addEventListener('error', () => {
        const fb = card.item && card.item.id ? `https://i.ytimg.com/vi/${card.item.id}/hqdefault.jpg` : null;
        if (fb && card.img.src !== fb) { card.img.src = fb; card.blur.src = fb; }
      });
      card.moving.addEventListener('load', () => card.el.classList.add('yti-moving-ok'));
      card.moving.addEventListener('error', () => card.el.classList.remove('yti-moving-ok'));
      setChildren(card.cap, this._capSkeleton());
      return card;
    }

    _capSkeleton() {
      return h('div', { class: 'yti-skel-cap' }, h('i', { class: 'yti-skel yti-skel-av' }),
        h('div', null, h('i', { class: 'yti-skel yti-skel-l1' }), h('i', { class: 'yti-skel yti-skel-l2' })));
    }

    _buildStageBits() {
      this.el.unmute = h('button', { type: 'button', class: 'yti-unmute', hidden: true, 'aria-label': 'Unmute', onClick: () => this._action('unmute') },
        icon('muted', { size: 18 }), h('span', null, 'Unmute'));
      this.el.adText = h('span', null, 'Your video starts after this');
      this.el.ad = h('div', { class: 'yti-adbadge', hidden: true, role: 'status' }, h('b', null, 'Ad'), this.el.adText);
      this.el.loadingText = h('span', null, 'Loading');
      this.el.loading = h('div', { class: 'yti-loading', role: 'status', hidden: true }, spinner(), this.el.loadingText);
      // The legibility fade for the info overlay lives in YouTube's player, between the video and YouTube's own
      // controls (syncPlayerHost): it can reach the bottom edge without dimming them.
      this.el.pscrim = h('div', { class: 'yti-pscrim', 'aria-hidden': 'true' });
      // Thumbnail mode: the video's thumbnail in place of its picture, in the same spot of YouTube's player (right
      // above the video, under YouTube's controls and captions). Sound and controls go on as usual.
      this.el.coverBlur = h('img', { class: 'yti-cover-blur', alt: '', decoding: 'async', draggable: 'false' });
      this.el.coverImg = h('img', { class: 'yti-cover-img', alt: '', decoding: 'async', draggable: 'false' });
      this.el.cover = h('div', { class: 'yti-cover', 'aria-hidden': 'true' }, this.el.coverBlur, this.el.coverImg);
      this.el.coverBadge = h('button', { type: 'button', class: 'yti-coverbadge yti-idle-fade', hidden: true, 'aria-label': 'Thumbnail mode is on. Show the video', title: 'Show the video (T)', onClick: () => this._action('cover') },
        eqBars(), h('span', null, 'Thumbnail mode'));
      return h('div', { class: 'yti-stagebits' },
        h('div', { class: 'yti-badges' }, this.el.unmute, this.el.ad, this.el.coverBadge),
        this.el.loading);
    }

    _buildInfo() {
      const e = this.el;
      e.infoAvatar = h('span', { class: 'yti-avatar yti-avatar-info', 'aria-hidden': 'true' });
      e.chName = h('a', { class: 'yti-ch-name', dir: 'auto', target: '_blank', rel: 'noopener noreferrer' });
      e.chVerified = verifiedBadge();
      // Subscribe / Subscribed, or Join once subscribed to a channel that offers memberships (as YouTube's own page).
      e.sub = h('button', { type: 'button', class: 'yti-sub', hidden: true, onClick: () => (this._joinShown() ? this._action('join') : this._gated('subscribe', e.sub)) });
      e.title = h('button', { type: 'button', class: 'yti-title', dir: 'auto', onClick: () => this._action('details') });
      e.meta = h('div', { class: 'yti-meta' });
      e.hotTime = h('b', null, '');
      e.hotChip = h('button', { type: 'button', class: 'yti-chip yti-chip-hot', hidden: true, title: 'Jump to the most replayed part (H)', onClick: () => this._action('hot') },
        icon('flame', { size: 15 }), h('span', null, 'Most replayed'), e.hotTime);
      e.resumeText = h('span', null, '');
      e.resumeChip = h('div', { class: 'yti-chip yti-chip-resume', hidden: true },
        icon('resume', { size: 15 }), e.resumeText,
        h('button', { type: 'button', class: 'yti-chip-link', onClick: () => this._action('resumeStart') }, 'Start over'));
      e.chapterText = h('span', { class: 'yti-chip-ellipsis', dir: 'auto' }, '');
      e.chapterNext = h('button', { type: 'button', class: 'yti-chip-link', title: 'Next chapter', onClick: () => this._action('nextChapter') },
        'Next', icon('right', { size: 14, stroke: 2.4 }));
      e.chapterChip = h('div', { class: 'yti-chip yti-chip-chapter', hidden: true }, icon('list', { size: 15 }), e.chapterText, e.chapterNext);
      e.infoInner = h('div', { class: 'yti-info-inner' },
        h('div', { class: 'yti-ch-row' }, e.infoAvatar, h('div', { class: 'yti-ch-text' }, e.chName, e.chVerified), e.sub),
        e.title, e.meta,
        h('div', { class: 'yti-info-chips' }, e.hotChip, e.resumeChip, e.chapterChip));
      e.info = h('section', { class: 'yti-info yti-idle-fade', 'aria-label': 'Now playing', hidden: true }, e.infoInner);
      return e.info;
    }

    _buildRail() {
      this.rail = {};
      const items = RAIL.map(([name, ic, label, aria, key]) => {
        const lab = h('span', { class: 'yti-rail-label' }, label);
        const tip = key ? `${aria} (${key})` : aria;
        const btn = h('button', { type: 'button', class: 'yti-rail-btn', 'aria-label': aria, title: tip, dataset: { action: name } },
          h('span', { class: 'yti-rail-circle' }, icon(ic, { size: 24 })), lab);
        btn.addEventListener('click', () => this._gated(name, btn));
        this.rail[name] = { btn, lab, label, tip };
        if (this.toggles[name]) this.toggles[name].push(btn);
        return btn;
      });
      this.rail.notInterested.btn.hidden = true;
      this.rail.ask.btn.hidden = true;
      this.el.rail = h('div', { class: 'yti-rail yti-idle-fade', role: 'toolbar', 'aria-label': 'Video actions', 'aria-orientation': 'vertical' }, items);
      return this.el.rail;
    }

    _buildNav() {
      const e = this.el;
      e.navUp = h('button', { type: 'button', class: 'yti-nav-btn', 'aria-label': 'Previous video', title: 'Previous video (↑)', onClick: () => this._emit('onPrev') }, icon('up', { size: 24, stroke: 2.4 }));
      e.navDown = h('button', { type: 'button', class: 'yti-nav-btn', 'aria-label': 'Next video', title: 'Next video (↓)', onClick: () => this._emit('onNext') }, icon('down', { size: 24, stroke: 2.4 }));
      e.countCur = h('b', { 'aria-hidden': 'true' }, '');
      e.countTotal = h('span', { 'aria-hidden': 'true' }, '');
      e.countSr = h('span', { class: 'yti-sr' }, '');
      // The counter opens the queue (what comes next, and a jump to any of it).
      e.counter = h('button', { type: 'button', class: 'yti-counter', title: 'Queue (Q)', hidden: true, onClick: () => this._action('queue') }, e.countCur, e.countTotal, e.countSr);
      e.upThumb = h('img', { class: 'yti-upnext-img', alt: '', decoding: 'async', draggable: 'false' });
      e.upMoving = h('img', { class: 'yti-upnext-moving', alt: '', decoding: 'async', draggable: 'false' });
      e.upMoving.addEventListener('load', () => e.upnext.classList.add('yti-moving-ok'));
      e.upDur = h('span', { class: 'yti-upnext-dur' });
      e.upTitle = h('div', { class: 'yti-upnext-title', dir: 'auto' });
      e.upCh = h('div', { class: 'yti-upnext-ch', dir: 'auto' });
      e.upnext = h('div', { class: 'yti-upnext', 'aria-hidden': 'true' },
        h('div', { class: 'yti-upnext-media' }, e.upThumb, e.upMoving, e.upDur),
        h('div', { class: 'yti-upnext-body' }, h('div', { class: 'yti-upnext-kicker' }, 'Up next'), e.upTitle, e.upCh));
      const show = (on) => this._showUpNext(on);
      e.navDown.addEventListener('mouseenter', () => show(true));
      e.navDown.addEventListener('mouseleave', () => show(false));
      e.navDown.addEventListener('focus', () => show(true));
      e.navDown.addEventListener('blur', () => show(false));
      e.navDown.addEventListener('click', () => show(false));
      e.nav = h('nav', { class: 'yti-nav yti-idle-fade', 'aria-label': 'Feed navigation' }, e.navUp, e.counter, e.navDown, e.upnext);
      return e.nav;
    }

    _buildProgress() {
      const e = this.el;
      e.heatBase = svgEl('svg', { class: 'yti-heat', viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
        e.heatPath = svgEl('path', { d: '' }));
      e.heatPlayed = svgEl('svg', { class: 'yti-heat yti-heat-played', viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
        e.heatPath2 = svgEl('path', { d: '' }));
      e.pgLoaded = h('div', { class: 'yti-pg-loaded' });
      e.pgHoverFill = h('div', { class: 'yti-pg-hoverfill' });
      e.pgPlayed = h('div', { class: 'yti-pg-played' });
      e.pgTicks = h('div', { class: 'yti-pg-ticks' });
      e.pgKnob = h('div', { class: 'yti-pg-knob' });
      e.pgHot = h('button', { type: 'button', class: 'yti-pg-hot', hidden: true, tabIndex: -1, 'aria-label': 'Jump to the most replayed part', title: 'Most replayed', onClick: (ev) => { ev.stopPropagation(); this._action('hot'); } }, icon('flame', { size: 14 }));
      e.pgTipTime = h('b', null, '');
      e.pgTipCh = h('span', null, '');
      e.pgTip = h('div', { class: 'yti-pg-tip', 'aria-hidden': 'true' }, e.pgTipTime, e.pgTipCh);
      // Pointer-only scrubber: keyboard/AT users seek with YouTube's own slider (←/→, J/L) and the chips above.
      e.pgHit = h('div', { class: 'yti-pg-hit', 'aria-hidden': 'true' },
        e.heatBase, e.heatPlayed,
        h('div', { class: 'yti-pg-track' }, e.pgLoaded, e.pgHoverFill, e.pgPlayed, e.pgTicks),
        e.pgKnob, e.pgHot, e.pgTip);
      e.pgHit.addEventListener('mousemove', (ev) => this._pgHover(ev));
      e.pgHit.addEventListener('mouseleave', () => e.progress.classList.remove('yti-hover'));
      e.pgHit.addEventListener('click', (ev) => {
        const sec = this._pgSecAt(ev.clientX);
        if (sec !== null) this._emit('onSeek', sec);
      });
      e.pgChapter = h('span', { class: 'yti-pg-chapter', dir: 'auto' });
      e.pgClock = h('span', { class: 'yti-pg-clock' });
      e.progress = h('div', { class: 'yti-progress yti-pg-empty' }, e.pgHit, h('div', { class: 'yti-pg-row yti-idle-fade' }, e.pgChapter, e.pgClock));
      return e.progress;
    }

    _buildMessage() {
      this.el.msgCard = h('div', { class: 'yti-msg-card', role: 'group' });
      this.el.msg = h('div', { class: 'yti-msg', hidden: true, 'aria-live': 'polite' }, this.el.msgCard);
      return this.el.msg;
    }

    _buildCoach() {
      const mouse = svgEl('svg', { class: 'yti-coach-mouse', viewBox: '0 0 48 72', width: 48, height: 72, 'aria-hidden': 'true', focusable: 'false' },
        svgEl('rect', { x: 3, y: 3, width: 42, height: 66, rx: 21, fill: 'none', stroke: 'currentColor', 'stroke-width': 3 }),
        svgEl('rect', { class: 'yti-coach-wheel', x: 21, y: 14, width: 6, height: 12, rx: 3, fill: 'currentColor' }));
      const chevrons = h('div', { class: 'yti-coach-chevrons', 'aria-hidden': 'true' },
        icon('down', { size: 22, stroke: 2.6 }), icon('down', { size: 22, stroke: 2.6 }), icon('down', { size: 22, stroke: 2.6 }));
      const done = () => { this.showOnboarding(false); this._emit('onOnboardingDone'); };
      this.el.coachDone = h('button', { type: 'button', class: 'yti-btn yti-btn-primary', onClick: done }, 'Got it');
      const hint = (keys, text) => h('div', { class: 'yti-coach-key' }, keys.map(kbd), h('span', null, text));
      this.el.coach = h('div', { class: 'yti-coach', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'yti-coach-title', hidden: true },
        h('div', { class: 'yti-coach-card' },
          h('div', { class: 'yti-coach-anim' }, mouse, chevrons),
          h('h2', { id: 'yti-coach-title' }, 'Scroll for the next video'),
          h('p', null, 'Every swipe plays something new from your feed. Stay on what you like; skip the rest.'),
          h('div', { class: 'yti-coach-keys' }, hint(['↓'], 'Next'), hint(['↑'], 'Back'), hint(['Esc'], 'YouTube'), hint(['?'], 'Shortcuts')),
          this.el.coachDone));
      // Following the hint (scrolling over it) dismisses it: app.js ignores wheel input while an overlay is open.
      this.el.coach.addEventListener('wheel', (ev) => { if (Math.abs(ev.deltaY) >= 4 && !this.el.coach.hidden) done(); }, { passive: true });
      return this.el.coach;
    }

    _buildTopbar() {
      const e = this.el;
      e.tabs = h('div', { class: 'yti-tabs', role: 'tablist', 'aria-label': 'Feeds' });
      e.sourceIcon = h('span', { class: 'yti-source-icon' });
      e.sourceText = h('span', { class: 'yti-source-text', dir: 'auto' });
      e.source = h('div', { class: 'yti-source', hidden: true },
        e.sourceIcon, e.sourceText,
        h('button', { type: 'button', class: 'yti-source-x', 'aria-label': 'Clear and go back to your feed', title: 'Clear', onClick: () => this._emit('onClearSource') }, icon('close', { size: 14, stroke: 2.6 })));
      e.searchInput = h('input', {
        class: 'yti-search-input', type: 'search', placeholder: 'Search YouTube', 'aria-label': 'Search YouTube',
        autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search', tabIndex: -1,
      });
      const stop = (ev) => ev.stopPropagation();
      e.searchInput.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Enter' && !ev.isComposing) {
          ev.preventDefault();
          const q = e.searchInput.value.trim();
          if (q) { this._emit('onSearch', q); e.searchInput.value = ''; this._setSearchOpen(false); }
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          e.searchInput.value = '';
          this._setSearchOpen(false);
        }
      });
      e.searchInput.addEventListener('keyup', stop);
      e.searchInput.addEventListener('keypress', stop);
      e.searchInput.addEventListener('blur', () => { if (!e.searchInput.value.trim()) this._setSearchOpen(false); });
      e.searchBtn = h('button', { type: 'button', class: 'yti-icon-btn yti-search-btn', 'aria-label': 'Search', title: 'Search', onClick: () => {
        const q = e.searchInput.value.trim();
        if (e.search.classList.contains('yti-open') && q) { this._emit('onSearch', q); e.searchInput.value = ''; this._setSearchOpen(false); }
        else this._setSearchOpen(true);
      } }, icon('search', { size: 20 }));
      e.search = h('div', { class: 'yti-search' }, e.searchInput, e.searchBtn);
      e.refreshBtn = h('button', { type: 'button', class: 'yti-icon-btn yti-refresh-btn', 'aria-label': 'Refresh the feed', title: 'Refresh: newest videos next', onClick: () => this._action('refresh') }, icon('refresh', { size: 20 }));
      e.queueBtn = h('button', { type: 'button', class: 'yti-icon-btn yti-queue-btn', 'aria-label': 'Queue', 'aria-pressed': 'false', title: 'Queue (Q)', onClick: () => this._action('queue') }, icon('queue', { size: 20 }));
      e.coverBtn = h('button', { type: 'button', class: 'yti-icon-btn yti-cover-btn', 'aria-label': 'Thumbnail mode', 'aria-pressed': 'false', title: 'Thumbnail mode (T)', onClick: () => this._action('cover') }, icon('image', { size: 20 }));
      e.clearBtn = h('button', { type: 'button', class: 'yti-icon-btn yti-clear-btn', 'aria-pressed': 'false', onClick: () => this._action('clearView') });
      e.sleepLeft = h('span', { class: 'yti-sleep-left', 'aria-hidden': 'true' });
      e.sleepBtn = h('button', { type: 'button', class: 'yti-icon-btn yti-sleep-btn', 'aria-label': 'Sleep timer', 'aria-pressed': 'false', title: 'Sleep timer: pause after a while', onClick: () => this._action('sleep') }, icon('moon', { size: 20 }), e.sleepLeft);
      e.immersiveBtn = h('button', { type: 'button', class: 'yti-icon-btn', 'aria-label': 'Immersive full screen', title: 'Immersive full screen (F)', onClick: () => this._emit('onImmersive') }, icon('fullscreen', { size: 20 }));
      const helpBtn = h('button', { type: 'button', class: 'yti-icon-btn', 'aria-label': 'Keyboard shortcuts', title: 'Keyboard shortcuts (?)', onClick: () => this._action('help') }, icon('help', { size: 20 }));
      const setBtn = h('button', { type: 'button', class: 'yti-icon-btn', 'aria-label': 'Settings', title: 'Settings', onClick: () => this._action('settings') }, icon('settings', { size: 20 }));
      // No "Back to YouTube" button here: Esc, Enter (keep watching on YouTube) and the toolbar button leave Instant.
      e.topbar = h('header', { class: 'yti-topbar yti-idle-fade' },
        h('div', { class: 'yti-brand' },
          h('span', { class: 'yti-logo' }, icon('bolt', { size: 18 })),
          h('span', { class: 'yti-wordmark' }, 'Instant')),
        h('div', { class: 'yti-center' }, e.tabs, e.source),
        h('div', { class: 'yti-actions' }, e.search, e.refreshBtn, e.queueBtn, e.coverBtn, e.clearBtn, e.sleepBtn, e.immersiveBtn, helpBtn, setBtn));
      this.setClear(false);
      return e.topbar;
    }

    /**
     * Hide the overlay on the current video (info, rail, nav, the time under it, the fade): nothing of Instant over
     * a paused frame. A new video starts with it shown again (renderItem), unless setKeepClear(true).
     */
    setClear(on) {
      this.s.clear = !!on;
      if (this.root) this.root.classList.toggle('yti-clear', this.s.clear);
      const b = this.el.clearBtn;
      if (!b) return;
      const label = this.s.clear ? 'Show the overlay' : 'Hide the overlay on this video';
      b.setAttribute('aria-pressed', this.s.clear ? 'true' : 'false');
      b.setAttribute('aria-label', label);
      b.title = `${this.s.clear ? 'Show the overlay' : 'Hide the overlay'} (O)`;
      setChildren(b, icon(this.s.clear ? 'eye' : 'eyeOff', { size: 20 }));
    }

    isClear() { return !!this.s.clear; }

    /** The hidden overlay stays hidden on the next videos too (the "Keep the overlay hidden" setting). */
    setKeepClear(on) { this.s.keepClear = !!on; }

    /**
     * Thumbnail mode: the thumbnail in place of the video's picture while it plays, on this video and the next ones
     * (a setting). Never over an ad (styles.css): an ad always shows.
     */
    setCover(on) {
      this.s.cover = !!on;
      const b = this.el.coverBtn;
      b.setAttribute('aria-pressed', this.s.cover ? 'true' : 'false');
      b.setAttribute('aria-label', this.s.cover ? 'Thumbnail mode is on. Show the video' : 'Thumbnail mode');
      b.title = this.s.cover ? 'Show the video (T)' : 'Thumbnail mode (T)';
      this._syncCover();
    }

    isCover() { return !!this.s.cover; }

    _syncCover() {
      const e = this.el, s = this.s;
      const item = s.cover && s.active ? s.item : null;
      this.root.classList.toggle('yti-cover-on', !!item);
      e.cover.classList.toggle('yti-on', !!item);
      e.coverBadge.hidden = !item;
      const id = item ? item.id : null;
      if (id === this._coverFor) return;
      this._coverFor = id;
      if (!item) { e.coverImg.removeAttribute('src'); e.coverBlur.removeAttribute('src'); return; }
      // The feed's thumbnail first (the poster has loaded it already), then YouTube's largest one where it has one
      // (a video without it answers with a 120 px placeholder).
      const src = thumbOf(item);
      e.coverImg.src = src;
      e.coverBlur.src = src;
      const big = new Image();
      big.decoding = 'async';
      big.onload = () => { if (this._coverFor === id && big.naturalWidth >= 1000) e.coverImg.src = big.src; };
      big.src = `https://i.ytimg.com/vi/${encodeURIComponent(id)}/maxresdefault.jpg`;
    }

    /** The sleep timer: `label` is what is left ("29 min", "End of video"), null when it is off. */
    setSleep(label) {
      const on = !!label, b = this.el.sleepBtn;
      this.s.sleep = on ? str(label) : null;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', on ? `Sleep timer: ${label}. Change` : 'Sleep timer');
      const tip = on ? `Sleep timer: ${label}` : 'Sleep timer: pause after a while';
      if ((b.getAttribute('data-yti-tip') || b.title) !== tip) b.title = tip;
      const short = on ? str(label).replace(/ min$/, 'm').replace(/^End of video$/, 'End') : '';
      if (this.el.sleepLeft.textContent !== short) this.el.sleepLeft.textContent = short;
    }

    /** The accent colour (styles.css [data-accent]): one of YTI.settings.ACCENTS. */
    setAccent(name) {
      this.s.accent = str(name) || 'ruby';
      for (const el of [this.root, this.backdrop, this.float]) el.dataset.accent = this.s.accent;
    }

    /** The feed is being fetched again (the refresh button spins meanwhile). */
    setRefreshing(on) {
      const b = this.el.refreshBtn;
      if (!b) return;
      b.classList.toggle('yti-spin', !!on);
      b.disabled = !!on;
    }

    /** The current video has YouTube's Ask (its own panel): the rail's Ask button. */
    setAsk(available) {
      const r = this.rail && this.rail.ask;
      if (!r || r.btn.hidden === !available) return;
      r.btn.hidden = !available;
      if (this.s.active) this.layout();   // the rail's density depends on its button count
    }

    _setSearchOpen(open) {
      const e = this.el;
      e.search.classList.toggle('yti-open', open);
      e.searchInput.tabIndex = open ? 0 : -1;
      // Focus synchronously: Chrome runs queued input events before timers, so a deferred focus loses keystrokes.
      if (open) e.searchInput.focus({ preventScroll: true });
      else if (document.activeElement === e.searchInput) e.searchInput.blur();
    }

    _buildChips() {
      const e = this.el;
      e.chipList = scroller(h('div', { class: 'yti-chips-list', role: 'toolbar', 'aria-label': 'Topics' }));
      e.chipList.addEventListener('wheel', (ev) => {
        if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) e.chipList.scrollLeft += ev.deltaY;
      }, { passive: true });
      e.chipList.addEventListener('scroll', () => this._syncChipArrows(), { passive: true });
      const scrollBy = (dir) => e.chipList.scrollBy({ left: dir * Math.max(200, e.chipList.clientWidth * 0.7), behavior: this._reduced() ? 'auto' : 'smooth' });
      e.chipPrev = h('button', { type: 'button', class: 'yti-chips-arrow yti-chips-prev', 'aria-label': 'Scroll topics left', tabIndex: -1, onClick: () => scrollBy(-1) }, icon('left', { size: 18, stroke: 2.4 }));
      e.chipNext = h('button', { type: 'button', class: 'yti-chips-arrow yti-chips-next', 'aria-label': 'Scroll topics right', tabIndex: -1, onClick: () => scrollBy(1) }, icon('right', { size: 18, stroke: 2.4 }));
      e.chips = h('div', { class: 'yti-chips yti-idle-fade' }, e.chipPrev, e.chipList, e.chipNext);
      return e.chips;
    }

    _syncChipArrows() {
      const l = this.el.chipList;
      if (!l || !this.s.hasChips) return;
      const max = l.scrollWidth - l.clientWidth;
      this.el.chips.classList.toggle('yti-can-prev', l.scrollLeft > 4);
      this.el.chips.classList.toggle('yti-can-next', l.scrollLeft < max - 4);
    }

    _buildDrawer() {
      const e = this.el;
      const tab = (id, label) => {
        const count = h('span', { class: 'yti-seg-count' });
        const b = h('button', { type: 'button', class: 'yti-seg-btn', role: 'tab', id: `yti-tab-${id}`, 'aria-controls': `yti-pane-${id}`, 'aria-selected': 'false', dataset: { tab: id } }, label, count);
        b.addEventListener('click', () => { this.openDrawer(id); this._emit('onDrawerTab', id); });
        return { b, count };
      };
      e.dTabs = { details: tab('details', 'Details'), chapters: tab('chapters', 'Chapters'), comments: tab('comments', 'Comments'), queue: tab('queue', 'Queue') };
      const pane = (id) => scroller(h('section', { class: 'yti-pane', id: `yti-pane-${id}`, role: 'tabpanel', 'aria-labelledby': `yti-tab-${id}`, dataset: { pane: id } }));
      e.panes = { details: pane('details'), chapters: pane('chapters'), comments: pane('comments'), queue: pane('queue') };
      e.qList = h('div', { class: 'yti-queue' });
      e.qFoot = h('div', { class: 'yti-c-pager' });
      setChildren(e.panes.queue, e.qList, e.qFoot);
      this.renderQueue([], -1);

      // Comments pane skeleton
      e.cHead = h('div', { class: 'yti-c-head' });
      e.cList = h('div', { class: 'yti-c-list' });
      e.cFoot = h('div', { class: 'yti-c-pager' });
      e.cSentinel = h('div', { class: 'yti-c-sentinel', 'aria-hidden': 'true' });
      setChildren(e.panes.comments, e.cHead, e.cList, e.cFoot, e.cSentinel);
      if (window.IntersectionObserver) {
        this._io = new IntersectionObserver((entries) => {
          if (entries.some((x) => x.isIntersecting)) this._wantMoreComments();
        }, { root: e.panes.comments, rootMargin: '0px 0px 400px 0px' });
        this._io.observe(e.cSentinel);
      }
      this.renderComments(null, { loading: false });
      this.renderChapters([], 0);

      e.drawer = h('aside', { class: 'yti-drawer', role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Video panel' },
        h('div', { class: 'yti-drawer-head' },
          h('div', { class: 'yti-seg', role: 'tablist', 'aria-label': 'Panel' }, e.dTabs.details.b, e.dTabs.chapters.b, e.dTabs.comments.b, e.dTabs.queue.b),
          h('button', { type: 'button', class: 'yti-icon-btn yti-drawer-x', 'aria-label': 'Close panel', title: 'Close (Esc)', onClick: () => { this.closeDrawer(); this._emit('onDrawerClose'); } }, icon('close', { size: 20 }))),
        e.panes.details, e.panes.chapters, e.panes.comments, e.panes.queue);
      this._syncDrawerTab();
      return e.drawer;
    }

    _modal(cls, titleId, title, sub, body) {
      const close = () => (cls === 'yti-help' ? this.showHelp(false) : this.showSettings(false));
      // tabindex -1: a click on the dialog's text keeps focus (and so the keyboard) in the dialog.
      const card = h('div', { class: 'yti-modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1' },
        h('div', { class: 'yti-modal-head' },
          h('div', null, h('h2', { id: titleId }, title), sub ? h('p', null, sub) : null),
          h('button', { type: 'button', class: 'yti-icon-btn', 'aria-label': 'Close', title: 'Close (Esc)', onClick: close }, icon('close', { size: 20 }))),
        body);
      return h('div', { class: `yti-modal ${cls}` }, h('div', { class: 'yti-modal-backdrop', onClick: close }), card);
    }

    /**
     * Tab while Help or Settings is open (app.js routes every Tab here): focus cycles through the dialog's controls.
     * From the dialog itself (a click on its text) or from outside it, Tab goes to its first control, Shift+Tab to
     * its last.
     */
    trapModalTab(ev) {
      const o = this._overlays();
      const modal = o.help ? this.el.help : o.settings ? this.el.settings : null;
      const card = modal && modal.querySelector('.yti-modal-card');
      if (!card) return;
      const f = [...card.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter((x) => !x.disabled && x.getClientRects().length);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], a = document.activeElement;
      if (!f.includes(a)) { ev.preventDefault(); (ev.shiftKey ? last : first).focus(); }
      else if (ev.shiftKey && a === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && a === last) { ev.preventDefault(); first.focus(); }
    }

    _buildHelp() {
      const group = ([title, rows]) => h('section', { class: 'yti-help-group' },
        h('h3', null, title),
        h('dl', null, rows.map(([combos, label]) => h('div', { class: 'yti-help-row' },
          h('dt', null, combos.map((combo, i) => [
            i ? h('span', { class: 'yti-help-or' }, combo.length === 1 && combos.length === 2 && /^\d$/.test(combo[0]) ? '–' : '/') : null,
            combo.map((k, j) => [j ? h('span', { class: 'yti-help-plus' }, '+') : null, kbd(k)]),
          ])),
          h('dd', null, label)))));
      // tabindex 0: the dialog's focus cycle includes it (a control-less scroller), and arrows scroll it.
      const body = scroller(h('div', { class: 'yti-modal-body yti-help-body', tabindex: '0' },
        h('div', { class: 'yti-help-col' }, group(SHORTCUTS[0]), group(SHORTCUTS[1])),
        h('div', { class: 'yti-help-col' }, group(SHORTCUTS[2]), group(SHORTCUTS[3]),
          h('p', { class: 'yti-help-tip' }, icon('sparkle', { size: 16 }), 'Everything else is YouTube’s own player: captions, quality and speed live in its control bar.'))));
      this.el.help = this._modal('yti-help', 'yti-help-title', 'Keyboard shortcuts', null, body);
      return this.el.help;
    }

    _buildSettings() {
      this.el.settingsBody = scroller(h('div', { class: 'yti-modal-body yti-settings-body' }));
      this.el.settings = this._modal('yti-settings', 'yti-settings-title', 'Settings', 'Changes are saved automatically', this.el.settingsBody);
      return this.el.settings;
    }

    // ================================================================ lifecycle

    mount() {
      if (this.s.mounted) return;
      this.s.mounted = true;
      const doc = document.documentElement;
      doc.appendChild(this.backdrop);
      doc.appendChild(this.root);
      doc.appendChild(this.float);
      window.addEventListener('resize', this._onResize);
      document.addEventListener('fullscreenchange', this._onFullscreen);
      this.layout();
    }

    unmount() {
      if (!this.s.mounted) return;
      this.s.mounted = false;
      window.removeEventListener('resize', this._onResize);
      document.removeEventListener('fullscreenchange', this._onFullscreen);
      this._debouncedLayout.cancel();
      if (this._slide) this._endSlide();
      clearInterval(this._countdownTimer);
      clearTimeout(this._pillMoveTimer);
      this.setActive(false);
      this.backdrop.remove();
      this.root.remove();
      this.float.remove();
    }

    setActive(active) {
      active = !!active;
      if (active && !this.s.mounted) this.mount();   // never hide YouTube without our layer in place
      const was = this.s.active;
      this.s.active = active;
      const cl = document.documentElement.classList;
      cl.toggle('yti-active', active);
      cl.toggle('yti-player-hidden', active && !this.s.ready);
      cl.toggle('yti-immersive', active && this.s.immersive);
      cl.toggle('yti-idle', active && this.s.idle);
      cl.toggle('yti-ad', active && !!this.s.ad);
      this.root.setAttribute('aria-hidden', active ? 'false' : 'true');
      if (!active) this.hideYtPanel();
      this._tipHide();
      this.syncPlayerHost();
      this._syncPscrim();
      this._syncCover();
      this._syncLauncher();
      if (active) this.layout();
      else if (was) this._dispatchResize();   // let the player re-fit YouTube's own layout
    }

    _dispatchResize() {
      this._selfResize = true;
      try { window.dispatchEvent(new Event('resize')); } finally { this._selfResize = false; }
    }

    _reduced() { return !!(this._reducedMq && this._reducedMq.matches); }

    /** Compute the stage rect, publish it as CSS variables and let the player re-fit. */
    layout() {
      const s = this.s;
      const W = Math.max(320, window.innerWidth || 0), H = Math.max(240, window.innerHeight || 0);
      const immersive = s.immersive, narrow = W < NARROW_BELOW, overlay = narrow || immersive, short = H < SHORT_BELOW;
      // Our drawer, or YouTube's own panel shown in its place (Ask).
      const drawerW = s.drawerOpen || s.ytPanel ? Math.min(DRAWER_W, Math.round(W * 0.5)) : 0;
      const top = immersive ? 0 : TOPBAR_H + (s.hasChips ? CHIPS_H : 0);
      const bottom = immersive ? 0 : BOTTOM_H;
      let sideL = SIDE_WIDE, sideR = SIDE_WIDE;
      if (immersive) sideL = sideR = 0;
      else if (narrow) sideL = sideR = SIDE_NARROW;
      else if (drawerW) sideL = SIDE_NARROW;   // the rail + nav keep their column next to the drawer
      const availW = Math.max(160, W - sideL - sideR - drawerW), availH = Math.max(90, H - top - bottom);
      const ar = clamp(Number(s.aspect) || 16 / 9, 0.4, 3);
      let w = availW, hh = w / ar;
      if (hh > availH) { hh = availH; w = hh * ar; }
      w = Math.round(w); hh = Math.round(hh);
      const x = Math.round(sideL + (availW - w) / 2), y = Math.round(top + (availH - hh) / 2);

      // Big screens get proportionally larger chrome (styles.css: .yti-is-xl, rail metrics x1.14).
      const xl = !overlay && w >= 1800 && H >= 1100;
      const scale = xl ? 1.14 : 1;
      // Rail density: the largest variant that fits its column
      const n = this._railCount();
      const navTop = overlay ? (immersive ? Math.max(y + INSET, TOPBAR_H + INSET) : y + INSET) : 0;
      const railAvail = overlay ? (y + hh - CONTROLS_H) - (navTop + NAV_PILL_H + INSET) : hh;
      let density = 'off';
      for (const d of RAIL_DENSITY) {
        if (d[0] === 'full' && short) continue;
        if (n * Math.round((d[1] + d[2]) * scale) + (n - 1) * Math.round(d[3] * scale) <= railAvail) { density = d[0]; break; }
      }

      const vars = {
        '--yti-x': x, '--yti-y': y, '--yti-w': w, '--yti-h': hh, '--yti-r': W - x - w, '--yti-b': H - y - hh,
        '--yti-vw': W, '--yti-vh': H, '--yti-dw': drawerW, '--yti-navtop': navTop, '--yti-radius': immersive ? 0 : RADIUS,
        // An ad's companion banner (styles.css) goes in the stage's top-right corner, below the nav pill (and, in
        // immersive, the top bar) where those sit over the video.
        '--yti-adtop': overlay ? navTop + NAV_PILL_H + INSET : y + INSET,
      };
      const st = document.documentElement.style;
      for (const [k, v] of Object.entries(vars)) st.setProperty(k, v + 'px');

      const cl = this.root.classList;
      cl.toggle('yti-is-narrow', narrow);
      cl.toggle('yti-is-overlay', overlay);
      cl.toggle('yti-is-short', short);
      cl.toggle('yti-is-immersive', immersive);
      cl.toggle('yti-is-drawer', !!drawerW);
      cl.toggle('yti-has-chips', s.hasChips);
      cl.toggle('yti-ar-other', Math.abs(ar - 16 / 9) > 0.04);
      this.el.cover.classList.toggle('yti-ar-other', Math.abs(ar - 16 / 9) > 0.04);   // thumbnails are 16:9
      cl.toggle('yti-is-xl', xl);
      // Small stages (e.g. narrow window + drawer): trim the info overlay, then drop it (the drawer has it all).
      cl.toggle('yti-stage-s', hh < 400 || w < 680);
      cl.toggle('yti-stage-xs', hh < 300 || w < 520);
      for (const d of ['full', 'compact', 'tight', 'off']) cl.toggle('yti-rail-' + d, d === density);

      s.rect = { x, y, w, h: hh };
      s.vh = H;   // slot offset used by the poster cards (--yti-vh) and by slide()
      if (s.active && s.mounted) this._dispatchResize();
      this._syncChipArrows();
      return { ...s.rect };
    }

    _railCount() { return RAIL.filter(([name]) => !this.rail[name].btn.hidden).length; }

    setAspect(ratio) {
      const r = Number(ratio);
      const next = Number.isFinite(r) && r > 0 ? r : 16 / 9;
      if (Math.abs(next - this.s.aspect) < 0.005) return;
      this.s.aspect = next;
      this.layout();
    }

    setDrawerOpen(open) {
      open = !!open;
      this.s.drawerOpen = open;
      this.el.drawer.classList.toggle('yti-open', open);
      this.layout();
    }

    setImmersive(on) {
      on = !!on;
      this.s.immersive = on;
      document.documentElement.classList.toggle('yti-immersive', on && this.s.active);
      const btn = this.el.immersiveBtn;
      btn.setAttribute('aria-label', on ? 'Exit immersive mode' : 'Immersive full screen');
      btn.title = on ? 'Exit full screen (F)' : 'Immersive full screen (F)';
      setChildren(btn, icon(on ? 'exitFullscreen' : 'fullscreen', { size: 20 }));
      this.layout();
    }

    // ================================================================ poster track

    setNeighbors(n) {
      if (this._slide) { this._queuedNeighbors = n || {}; return; }
      const { prev = null, cur = null, next = null } = n || {};
      const id = (x) => (x && x.id) || null;
      const c = this.cards;
      // Advanced by one before slide() was called: rotate now, slide() animates from the old position.
      this._shift = 0;
      if (id(cur) && id(cur) !== id(c.cur.item)) {
        if (id(cur) === id(c.next.item)) { this._rotate(1); this._shift = 1; }
        else if (id(cur) === id(c.prev.item)) { this._rotate(-1); this._shift = -1; }
      }
      if (this._shift) {
        const s = this._shift;
        clearTimeout(this._shiftTimer);
        this._shiftTimer = setTimeout(() => { if (this._shift === s) this._shift = 0; }, 1000);
      }
      this._fillCard(this.cards.prev, prev);
      this._fillCard(this.cards.cur, cur);
      this._fillCard(this.cards.next, next);
      this.s.neighbors = { prev, cur, next };
      this._syncCurCard();
      this._renderUpNext(next);
      this._setBackdrop(cur);
    }

    _fillCard(card, item) {
      item = item || null;
      const same = card.item && item && card.item.id === item.id;
      card.item = item;
      if (same) return;
      const el = card.el;
      el.classList.toggle('yti-card-empty', !item);
      el.classList.remove('yti-img-ok', 'yti-moving-ok');
      card.moving.removeAttribute('src');
      const src = thumbOf(item);
      if (src) { card.img.src = src; card.blur.src = src; }
      else { card.img.removeAttribute('src'); card.blur.removeAttribute('src'); }
      const pct = item ? clamp(Number(item.watchedPercent) || 0, 0, 100) : 0;
      el.classList.toggle('yti-has-watched', pct > 0);
      card.watched.style.width = pct + '%';
      if (!item) { setChildren(card.cap, this._capSkeleton()); return; }
      const ch = item.channel || {};
      setChildren(card.cap,
        h('div', { class: 'yti-card-ch' }, avatar(ch.avatar, ch.name, 'yti-avatar-card'), h('span', { dir: 'auto' }, str(ch.name)), ch.verified ? verifiedBadge() : null),
        h('div', { class: 'yti-card-title', dir: 'auto' }, str(item.title)),
        h('div', { class: 'yti-card-meta' }, metaParts([item.viewsText, item.publishedText, item.durationText], ' · ')));
    }

    _rotate(dir) {
      const c = this.cards;
      this.cards = dir > 0 ? { prev: c.cur, cur: c.next, next: c.prev } : { prev: c.next, cur: c.prev, next: c.cur };
      for (const slot of ['prev', 'cur', 'next']) {
        const el = this.cards[slot].el;
        el.classList.remove('yti-slot-prev', 'yti-slot-cur', 'yti-slot-next');
        el.classList.add('yti-slot-' + slot);
      }
      this._fillCard(dir > 0 ? this.cards.next : this.cards.prev, null);   // recycled, refilled by setNeighbors
      this._syncCurCard();
      this._setBackdrop(this.cards.cur.item);
    }

    /**
     * The animated preview plays on the current card while the player loads. When the video takes over, the
     * preview stays until the card has faded out (dropping it at once would flash the still thumbnail).
     */
    _syncCurCard() {
      for (const [slot, card] of Object.entries(this.cards)) {
        const want = slot === 'cur' && !this.s.ready && card.item && card.item.movingThumb ? card.item.movingThumb : null;
        clearTimeout(card.dropTimer);
        if (want) { if (card.moving.getAttribute('src') !== want) card.moving.src = want; continue; }
        if (!card.moving.hasAttribute('src')) continue;
        const drop = () => { card.moving.removeAttribute('src'); card.el.classList.remove('yti-moving-ok'); };
        if (slot === 'cur' && this.s.ready) card.dropTimer = setTimeout(drop, 400);
        else drop();
      }
    }

    slide(direction) {
      const dir = direction < 0 ? -1 : 1;
      if (this._slide) this._endSlide();
      this._tipHide();
      this.setPlayerReady(false);
      const shifted = this._shift === dir;
      this._shift = 0;
      const reduced = this._reduced();
      const vh = this.s.vh || window.innerHeight || 800;
      let anim = null, rotate = false;
      this.root.classList.add('yti-is-sliding');
      document.documentElement.classList.toggle('yti-sliding', this.s.active);   // hide the player at once, no fade
      try {
        if (reduced) {
          if (!shifted) this._rotate(dir);
          anim = this.cards.cur.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'linear', fill: 'forwards' });
        } else {
          rotate = !shifted;
          const from = shifted ? dir * vh : 0, to = shifted ? 0 : -dir * vh;
          anim = this.track.animate([{ transform: `translate3d(0,${from}px,0)` }, { transform: `translate3d(0,${to}px,0)` }],
            { duration: SLIDE_MS, easing: EASE, fill: 'forwards' });
        }
      } catch { anim = null; }
      return new Promise((resolve) => {
        const s = { dir, rotate, anim, resolve };
        this._slide = s;
        if (!anim) { this._endSlide(); return; }
        anim.finished.then(() => { if (this._slide === s) this._endSlide(); }, () => {});
        // Animations stall in background tabs; never leave the track half-way.
        s.timer = setTimeout(() => { if (this._slide === s) this._endSlide(); }, (reduced ? FADE_MS : SLIDE_MS) + 300);
      });
    }

    _endSlide() {
      const s = this._slide;
      if (!s) return;
      this._slide = null;
      clearTimeout(s.timer);
      if (s.rotate) this._rotate(s.dir);
      if (s.anim) { try { s.anim.cancel(); } catch { /* already gone */ } }
      this.root.classList.remove('yti-is-sliding');
      document.documentElement.classList.remove('yti-sliding');
      const q = this._queuedNeighbors;
      this._queuedNeighbors = null;
      if (q) this.setNeighbors(q);
      this._shift = 0;
      s.resolve();
    }

    /**
     * Mark the ancestors of YouTube's player (and of its companion-ad slot) with [data-yti-host], so styles.css can
     * neutralise anything that would break position:fixed. Cheap when nothing moved; called on every player tick.
     */
    syncPlayerHost() {
      const on = this.s.active;
      // The whole ancestor chain is compared: YouTube's one / two-column switch moves subtrees higher up (the
      // companion slot into #below) without changing the direct parents.
      const chain = [];
      if (on) {
        const nodes = ['ytd-watch-flexy #movie_player', 'body > #player #movie_player', 'ytd-watch-flexy #player-ads'].map((sel) => document.querySelector(sel));
        if (this._ytPanel && this._ytPanel.isConnected) nodes.push(this._ytPanel);   // YouTube's Ask panel, lifted out too
        for (const node of nodes) {
          for (let el = node && node.parentElement; el && el !== document.documentElement; el = el.parentElement) chain.push(el);
        }
      }
      // The overlay's fade sits in the stage player, right above its video: YouTube's controls, captions and spinner
      // stay above it (styles.css .yti-pscrim).
      const mp = on ? document.querySelector('ytd-watch-flexy #movie_player') || document.querySelector('body > #player #movie_player') : null;
      // Under it, in the same place, thumbnail mode's cover.
      const ps = this.el.pscrim, cover = this.el.cover;
      if (!mp) { if (ps.parentNode) ps.remove(); if (cover.parentNode) cover.remove(); }
      else if (ps.parentNode !== mp || cover.parentNode !== mp) {
        const vc = mp.querySelector(':scope > .html5-video-container');
        mp.insertBefore(cover, vc ? vc.nextSibling : mp.firstChild);
        mp.insertBefore(ps, cover.nextSibling);
      }
      const prev = this._hostChain || [];
      if (chain.length === prev.length && chain.every((el, i) => el === prev[i])) return;
      this._hostChain = chain;
      const next = new Set(chain);
      for (const el of this._hosts || []) if (!next.has(el)) el.removeAttribute('data-yti-host');
      for (const el of next) if (!el.hasAttribute('data-yti-host')) el.setAttribute('data-yti-host', '');
      this._hosts = next;
    }

    setPlayerReady(ready) {
      ready = !!ready;
      // Called on every player tick: only a change re-syncs (the preview's drop timer must be left to run).
      if (ready === this.s.ready && this._readySynced) return;
      this._readySynced = true;
      this.s.ready = ready;
      document.documentElement.classList.toggle('yti-player-hidden', !ready && this.s.active);
      this.root.classList.toggle('yti-is-ready', ready);
      this._syncCurCard();
    }

    _setBackdrop(item) {
      const src = thumbOf(item);
      const bd = this._bd;
      if (src === bd.src) return;
      bd.src = src;
      if (!src) { for (const l of bd.layers) l.classList.remove('yti-on'); return; }
      const back = bd.layers[1 - bd.front];
      back.onload = () => {
        if (bd.src !== src) return;
        bd.layers[bd.front].classList.remove('yti-on');
        back.classList.add('yti-on');
        bd.front = 1 - bd.front;
      };
      back.src = src;
    }

    _renderUpNext(next) {
      const e = this.el;
      if (next && this._upNextItem && this._upNextItem.id === next.id) { this._upNextItem = next; return; }   // keep a playing preview
      e.upnext.classList.toggle('yti-empty', !next);
      e.upnext.classList.remove('yti-moving-ok');
      e.upMoving.removeAttribute('src');
      this._upNextItem = next || null;
      if (!next) return;
      e.upThumb.src = thumbOf(next);
      e.upTitle.textContent = str(next.title);
      e.upCh.textContent = str(next.channel && next.channel.name);
      e.upDur.textContent = next.isLive ? 'LIVE' : str(next.durationText);
      e.upDur.hidden = !(next.isLive || next.durationText);
      e.upDur.classList.toggle('yti-live', !!next.isLive);
      if (e.upnext.classList.contains('yti-show')) this._showUpNext(true);
    }

    _showUpNext(on) {
      const e = this.el, next = this._upNextItem;
      on = !!(on && next && !e.navDown.disabled);
      e.upnext.classList.toggle('yti-show', on);
      if (on && next.movingThumb && e.upMoving.getAttribute('src') !== next.movingThumb) e.upMoving.src = next.movingThumb;
    }

    // ================================================================ top bar

    setTabs(opts) {
      const { tabs = [], active = null, source = null } = opts || {};
      const e = this.el;
      setChildren(e.tabs, tabs.map((t) => {
        const on = !source && t.id === active;
        const b = h('button', {
          type: 'button', role: 'tab', class: ['yti-tab', on && 'yti-on', t.disabled && 'yti-disabled'],
          'aria-selected': on ? 'true' : 'false', 'aria-disabled': t.disabled ? 'true' : null,
          title: t.hint || null, dataset: { tab: str(t.id) },
        }, str(t.label));
        b.addEventListener('click', () => {
          if (t.disabled) { this.toast(t.hint || 'Not available right now'); return; }
          this._emit('onTab', t.id);
        });
        return b;
      }));
      if (source && source.text) {
        const kind = source.kind || 'search';
        setChildren(e.sourceIcon, icon(kind === 'related' ? 'layers' : kind === 'page' ? 'list' : 'search', { size: 15, stroke: 2.2 }));
        e.sourceText.textContent = kind === 'search' ? `“${source.text}”` : kind === 'related' ? `Like: ${source.text}` : source.text;
        e.source.title = e.sourceText.textContent;
        e.source.dataset.kind = kind;
        e.source.hidden = false;
      } else {
        e.source.hidden = true;
      }
    }

    setChips(chips, selectedToken) {
      const list = Array.isArray(chips) ? chips.filter((c) => c && c.title) : [];
      const had = this.s.hasChips;
      this.s.hasChips = list.length > 0;
      const useToken = selectedToken !== undefined && selectedToken !== null;
      setChildren(this.el.chipList, list.map((c) => {
        const on = useToken ? c.token === selectedToken : !!c.selected;
        const b = h('button', { type: 'button', class: ['yti-chip-btn', on && 'yti-on'], 'aria-pressed': on ? 'true' : 'false' }, str(c.title));
        b.addEventListener('click', () => this._emit('onChip', c));
        return b;
      }));
      this.root.classList.toggle('yti-has-chips', this.s.hasChips);
      if (had !== this.s.hasChips) this.layout();
      requestAnimationFrame(() => {
        // Manual math instead of scrollIntoView, which could also scroll YouTube's (hidden) page.
        const l = this.el.chipList, on = l.querySelector('.yti-on');
        if (on && (on.offsetLeft < l.scrollLeft || on.offsetLeft + on.offsetWidth > l.scrollLeft + l.clientWidth)) {
          l.scrollLeft = on.offsetLeft - (l.clientWidth - on.offsetWidth) / 2;
        }
        this._syncChipArrows();
      });
    }

    // ================================================================ current item

    renderItem(item, ctx) {
      const e = this.el, s = this.s;
      ctx = ctx || {};
      const changed = !s.item || !item || s.item.id !== item.id;
      s.item = item || null;
      s.ctx = ctx;
      s.loggedIn = ctx.loggedIn !== false;
      this.root.classList.toggle('yti-logged-out', !s.loggedIn);
      this.root.classList.toggle('yti-no-item', !item);
      this._syncCover();
      if (typeof ctx.index === 'number' && typeof ctx.total === 'number') this.setCounter(ctx.index + 1, ctx.total, ctx.hasMore === undefined ? s.hasMore : ctx.hasMore);
      if (!item) { e.info.hidden = true; return; }

      if (changed) {
        s.digest = null;
        this.setRating(null);
        s.join = false;
        this.setSubscribed(null);
        this.setAsk(false);
        if (!s.keepClear) this.setClear(false);   // a new video starts with its overlay (the hide button acts per video)
        this.setHeatmap(null);
        this.setChapters([]);
        this.setProgress({ time: Number(ctx.resumeSec) || 0, duration: item.durationSec || 0, loaded: 0 });
        this.rail.like.lab.textContent = 'Like';
        this.rail.comments.lab.textContent = 'Comments';
        e.dTabs.comments.count.textContent = '';
        this._commentsCount = '';
        this.renderDetails(item, null);
        this._chaptersLoading();
        this.renderComments(null, { loading: true });
      }
      this.setSaved(item.inWatchLater === undefined ? null : item.inWatchLater);

      const ch = item.channel || {};
      const avKey = `${ch.avatar || ''}|${ch.name || ''}`;
      if (e.infoAvatar.dataset.key !== avKey) { e.infoAvatar.dataset.key = avKey; fillAvatar(e.infoAvatar, ch.avatar, ch.name); }
      e.chName.textContent = str(ch.name);
      if (ch.id) e.chName.href = `https://www.youtube.com/channel/${encodeURIComponent(ch.id)}`; else e.chName.removeAttribute('href');
      e.chName.title = ch.name ? `${ch.name} on YouTube` : '';
      e.chVerified.style.display = ch.verified ? '' : 'none';
      e.title.textContent = str(item.title);
      e.title.title = 'Details (D)';
      setChildren(e.meta,
        item.isLive ? h('span', { class: 'yti-live-badge' }, 'LIVE') : null,
        metaParts([item.viewsText, item.publishedText, item.isLive ? null : item.durationText], '  ·  '));

      const resume = Number(ctx.resumeSec) || 0;
      if (changed || resume > 0) {
        e.resumeChip.hidden = !(resume > 0);
        e.resumeText.textContent = resume > 0 ? `Resumed at ${formatTime(resume)}` : '';
      }

      const hasNI = !!(item.feedback && item.feedback.notInterested);
      if (this.rail.notInterested.btn.hidden === hasNI) { this.rail.notInterested.btn.hidden = !hasNI; this.layout(); }
      this._gateAccount();

      e.info.hidden = false;
      if (changed) {
        e.infoInner.classList.remove('yti-enter');
        void e.infoInner.offsetWidth;   // restart the entrance animation
        e.infoInner.classList.add('yti-enter');
      }
      if (this._pendingDigest && this._pendingDigest.videoId === item.id) {
        const d = this._pendingDigest;
        this._pendingDigest = null;
        this.renderDigest(d);
      }
    }

    /** Account actions are visibly disabled (with a reason) while signed out. */
    _gateAccount() {
      const out = !this.s.loggedIn;
      for (const name of ['like', 'dislike', 'save', 'notInterested']) {
        const { btn, tip } = this.rail[name];
        btn.setAttribute('aria-disabled', out ? 'true' : 'false');
        btn.title = out ? SIGNIN_HINT[name] : tip;
      }
      for (const name of ['like', 'dislike', 'save']) {
        for (const b of this.toggles[name]) if (!b.closest('.yti-rail')) {
          b.setAttribute('aria-disabled', out ? 'true' : 'false');
          if (out) b.title = SIGNIN_HINT[name];
        }
      }
      this._syncSub();
    }

    /** Click on a possibly disabled account action. */
    _gated(name, btn) {
      if (btn && btn.getAttribute('aria-disabled') === 'true') {
        this.toast(SIGNIN_HINT[name] || 'Not available right now');
        return;
      }
      // Remember the intent so the toggle that comes back from app.js gets the "pop" feedback.
      this._userToggle = name;
      clearTimeout(this._userToggleTimer);
      this._userToggleTimer = setTimeout(() => { this._userToggle = null; }, 4000);
      this._action(name);
    }

    renderDigest(d) {
      if (!d) return;
      const s = this.s, e = this.el;
      if (s.item && d.videoId && d.videoId !== s.item.id) { this._pendingDigest = d; return; }
      s.digest = d;
      if (d.like) {
        this.setRating(d.like.status || null);
        const count = shortCount(d.like.countText);
        this.rail.like.lab.textContent = count || 'Like';
        for (const b of this.toggles.like) { const l = b.querySelector('.yti-pill-label'); if (l) l.textContent = count || 'Like'; }
      }
      if (d.channel) {
        if (d.channel.join !== undefined) s.join = !!d.channel.join;
        if (d.channel.subscribed !== undefined) this.setSubscribed(d.channel.subscribed);
        const ch = (s.item && s.item.channel) || {};
        if (!ch.avatar && d.channel.avatar) {
          e.infoAvatar.dataset.key = `${d.channel.avatar}|${ch.name || ''}`;
          fillAvatar(e.infoAvatar, d.channel.avatar, d.channel.name || ch.name);
        }
        if (d.channel.verified) e.chVerified.style.display = '';
      }
      if (s.item && !s.item.title && d.title) e.title.textContent = d.title;
      if (!s.duration && d.durationSec) { s.duration = d.durationSec; this._renderTicks(); }
      this.setHeatmap(d.heatmap || null);
      this.setChapters(d.chapters || []);
      this.renderChapters(d.chapters || [], s.time);
      const cc = d.comments && d.comments.countText;
      this.rail.comments.lab.textContent = shortCount(cc) || 'Comments';
      e.dTabs.comments.count.textContent = shortCount(cc);
      if (cc && !this._commentsCount) {
        this._commentsCount = cc;
        setChildren(e.cHead, h('b', null, 'Comments'), h('span', null, shortCount(cc)));
      }
      if (s.item) this.renderDetails(s.item, d);
    }

    _setToggle(name, on) {
      for (const b of this.toggles[name]) {
        const was = b.classList.contains('yti-on');
        b.classList.toggle('yti-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (on && !was && this._userToggle === name) {
          b.classList.remove('yti-pop');
          void b.offsetWidth;
          b.classList.add('yti-pop');
        }
      }
    }

    setRating(status) {
      this.s.rating = status || null;
      this._setToggle('like', status === 'LIKE');
      this._setToggle('dislike', status === 'DISLIKE');
    }

    setSaved(saved) {
      this.s.saved = saved === null || saved === undefined ? null : !!saved;
      this._setToggle('save', this.s.saved === true);
      const label = this.s.saved ? 'Saved' : 'Save';
      this.rail.save.lab.textContent = label;
      this.rail.save.btn.setAttribute('aria-label', this.s.saved ? 'Saved to Watch later' : 'Save to Watch later');
      for (const b of this.toggles.save) { const l = b.querySelector('.yti-pill-label'); if (l) l.textContent = label; }
    }

    setSubscribed(sub) {
      this.s.subscribed = sub === null || sub === undefined ? null : !!sub;
      this._syncSub();
    }

    /** Join channel memberships (YouTube's own offer) shown in place of "Subscribed" on the overlay. */
    setJoin(available) {
      this.s.join = !!available;
      this._syncSub();
    }

    _joinShown() { return this.s.loggedIn && this.s.subscribed === true && !!this.s.join; }

    _syncSub() {
      const s = this.s;
      for (const b of [this.el.sub, this.el.dSub].filter(Boolean)) {
        const out = !s.loggedIn;
        // The details panel keeps the subscription toggle (Unsubscribe lives there); the overlay offers Join.
        const join = b === this.el.sub && this._joinShown();
        b.hidden = !out && s.subscribed === null;
        b.classList.toggle('yti-on', !out && s.subscribed === true && !join);
        b.classList.toggle('yti-join', join);
        b.setAttribute('aria-disabled', out ? 'true' : 'false');
        if (join) b.removeAttribute('aria-pressed'); else b.setAttribute('aria-pressed', s.subscribed ? 'true' : 'false');
        b.title = out ? SIGNIN_HINT.subscribe : join ? 'Join this channel' : s.subscribed ? 'Unsubscribe' : 'Subscribe';
        setChildren(b, join ? 'Join' : s.subscribed && !out ? [icon('check', { size: 14, stroke: 2.6 }), 'Subscribed'] : 'Subscribe');
      }
    }

    /** position is 1-based (the number shown: "12 / 87"); renderItem's ctx.index is the 0-based feed index. */
    setCounter(position, total, hasMore) {
      const e = this.el, s = this.s;
      s.total = Math.max(0, Math.round(Number(total) || 0));
      s.pos = clamp(Math.round(Number(position) || 1), 1, Math.max(1, s.total));
      s.hasMore = !!hasMore;
      this.root.classList.toggle('yti-no-feed', !s.total);
      e.counter.hidden = !s.total;
      e.countCur.textContent = String(s.pos);
      e.countTotal.textContent = `/ ${s.total}${s.hasMore ? '+' : ''}`;
      e.countSr.textContent = `Video ${s.pos} of ${s.total}${s.hasMore ? ' or more' : ''}. Open the queue`;
      e.navUp.disabled = s.pos <= 1;
      e.navDown.disabled = !s.hasMore && s.pos >= s.total;
      if (e.navDown.disabled) this._showUpNext(false);
    }

    // ================================================================ progress

    setProgress(p) {
      const s = this.s, e = this.el;
      p = p || {};
      const t = Math.max(0, Number(p.time) || 0), d = Math.max(0, Number(p.duration) || 0), l = clamp(Number(p.loaded) || 0, 0, 1);
      const durChanged = Math.abs(d - s.duration) > 0.5;
      s.time = t;
      s.duration = d;
      const frac = d > 0 ? clamp(t / d, 0, 1) : 0;
      e.pgPlayed.style.transform = `scaleX(${frac})`;
      e.pgLoaded.style.transform = `scaleX(${l})`;
      e.pgKnob.style.left = `${frac * 100}%`;
      e.heatPlayed.style.clipPath = `inset(0 ${(1 - frac) * 100}% 0 0)`;
      e.progress.classList.toggle('yti-pg-empty', !(d > 0));
      const live = !!(s.item && s.item.isLive);
      const clock = live ? 'LIVE' : d > 0 ? `${formatTime(t)} / ${formatTime(d)}` : '';
      if (clock !== this._lastClock) {
        this._lastClock = clock;
        e.pgClock.textContent = clock;
      }
      if (durChanged) { this._renderTicks(); this._placeHot(); }
      this._updateChapter(t);
    }

    _duration() {
      const s = this.s;
      return s.duration || (s.digest && s.digest.durationSec) || (s.item && s.item.durationSec) || 0;
    }

    _pgSecAt(clientX) {
      const d = this._duration();
      const r = this.el.pgHit.getBoundingClientRect();
      if (!(d > 0) || !r.width) return null;
      return clamp((clientX - r.left) / r.width, 0, 1) * d;
    }

    _pgHover(ev) {
      const e = this.el;
      const sec = this._pgSecAt(ev.clientX);
      if (sec === null) return;
      const r = e.pgHit.getBoundingClientRect();
      const ch = this._chapterAt(sec);
      e.pgTipTime.textContent = formatTime(sec);
      e.pgTipCh.textContent = ch ? ch.title : '';
      e.pgTip.classList.toggle('yti-has-ch', !!ch);
      const half = Math.min(140, (e.pgTip.offsetWidth || 120) / 2);
      e.pgTip.style.left = `${clamp(ev.clientX - r.left, half, r.width - half)}px`;
      e.pgHoverFill.style.transform = `scaleX(${clamp((ev.clientX - r.left) / r.width, 0, 1)})`;
      e.progress.classList.add('yti-hover');
    }

    setHeatmap(hm) {
      const s = this.s, e = this.el;
      const markers = hm && Array.isArray(hm.markers) ? hm.markers.filter((m) => m && Number.isFinite(m.startSec)) : [];
      s.heatmap = markers.length ? hm : null;
      s.peakSec = hm && Number.isFinite(hm.peakSec) ? hm.peakSec : null;
      if (!markers.length) {
        e.heatPath.setAttribute('d', '');
        e.heatPath2.setAttribute('d', '');
      } else {
        const total = Math.max(...markers.map((m) => m.startSec + (Number(m.durSec) || 0))) || 1;
        const pts = markers.map((m) => [((m.startSec + (Number(m.durSec) || 0) / 2) / total) * 1000, 100 - clamp(Number(m.score) || 0, 0, 1) * 96]);
        pts.unshift([0, pts[0][1]]);
        pts.push([1000, pts[pts.length - 1][1]]);
        const d = `${smoothPath(pts)}L1000,100L0,100Z`;
        e.heatPath.setAttribute('d', d);
        e.heatPath2.setAttribute('d', d);
      }
      e.progress.classList.toggle('yti-has-heat', !!markers.length);
      e.hotChip.hidden = s.peakSec === null;
      e.hotTime.textContent = s.peakSec === null ? '' : formatTime(s.peakSec);
      this._placeHot();
    }

    _placeHot() {
      const e = this.el, s = this.s, d = this._duration();
      const ok = s.peakSec !== null && d > 0;
      e.pgHot.hidden = !ok;
      if (ok) {
        e.pgHot.style.left = `${clamp(s.peakSec / d, 0, 1) * 100}%`;
        e.pgHot.title = `Most replayed · ${formatTime(s.peakSec)}`;
      }
    }

    setChapters(chapters) {
      const s = this.s;
      s.chapters = Array.isArray(chapters)
        ? chapters.filter((c) => c && Number.isFinite(c.startSec)).slice().sort((a, b) => a.startSec - b.startSec)
        : [];
      s.chapterIdx = -2;
      this.el.dTabs.chapters.count.textContent = s.chapters.length ? String(s.chapters.length) : '';
      this._renderTicks();
      this._updateChapter(s.time);
    }

    _renderTicks() {
      const d = this._duration();
      const ticks = d > 0 ? this.s.chapters.filter((c) => c.startSec > 0 && c.startSec < d) : [];
      setChildren(this.el.pgTicks, ticks.map((c) => h('i', { style: { left: `${(c.startSec / d) * 100}%` } })));
    }

    _chapterAt(sec) {
      const list = this.s.chapters;
      let found = null;
      for (const c of list) { if (c.startSec <= sec + 0.25) found = c; else break; }
      return found;
    }

    _updateChapter(t) {
      const s = this.s, e = this.el, list = s.chapters;
      let idx = -1;
      for (let i = 0; i < list.length; i++) { if (list[i].startSec <= t + 0.25) idx = i; else break; }
      if (idx === s.chapterIdx) return;
      s.chapterIdx = idx;
      const cur = idx >= 0 ? list[idx] : null;
      e.chapterChip.hidden = !(list.length > 1 && cur);
      e.chapterText.textContent = cur ? cur.title : '';
      e.chapterText.title = cur ? cur.title : '';
      e.chapterNext.hidden = !(idx < list.length - 1);
      e.pgChapter.textContent = cur ? cur.title : '';
      if (this._chapterBtns) {
        this._chapterBtns.forEach((b, i) => {
          b.classList.toggle('yti-on', i === idx);
          if (i === idx) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
        });
      }
    }

    // ================================================================ status

    setMuted(muted) {
      this.s.muted = !!muted;
      if (!muted) this.showUnmute(false);
    }

    showUnmute(show) {
      this.s.unmute = !!show;
      this.el.unmute.hidden = !show;
    }

    setAd(ad) {
      ad = !!ad;
      const was = this.s.ad;
      this.s.ad = ad;
      this.el.ad.hidden = !ad;
      this.root.classList.toggle('yti-is-ad', ad);
      document.documentElement.classList.toggle('yti-ad', ad && this.s.active);   // un-hides YouTube's companion ad slot
      if (ad !== !!was) this._syncCoach();   // never cover an ad (its labels, Skip, advertiser links)
      if (!ad) this.setAdSkippable(false);
    }

    /** YouTube shows its Skip button: the Ad badge says which key presses it. */
    setAdSkippable(key) {
      const text = key ? `Press ${key} to skip` : 'Your video starts after this';
      if (this.el.adText.textContent !== text) this.el.adText.textContent = text;
    }

    /** One of YouTube's player menus is open: our overlays on the video step aside so its rows get the clicks. */
    setYtMenu(open) { this.root.classList.toggle('yti-yt-menu', !!open); }

    /** The pointer is on YouTube's seek bar: its preview thumbnail shows where our info overlay sits. */
    setYtScrub(on) { this.root.classList.toggle('yti-yt-scrub', !!on); }

    hideResume() { this.el.resumeChip.hidden = true; }

    setPaused(paused) {
      this.s.paused = !!paused;
      this.root.classList.toggle('yti-is-paused', !!paused);
    }

    setLoading(l) {
      this.s.loading = l || null;
      this.el.loading.hidden = !l;
      this.root.classList.toggle('yti-is-loading', !!l);
      if (l) this.el.loadingText.textContent = str(l.text) || 'Loading';
    }

    setIdle(idle) {
      this.s.idle = !!idle;
      this.root.classList.toggle('yti-is-idle', !!idle);
      document.documentElement.classList.toggle('yti-idle', !!idle && this.s.active);
      if (idle) { this._showUpNext(false); this._tipHide(); }
    }

    showMessage(msg) {
      const e = this.el;
      clearInterval(this._countdownTimer);
      this.s.message = msg || null;
      this.root.classList.toggle('yti-has-msg', !!msg);
      this._syncCoach();
      if (!msg) { e.msg.hidden = true; setChildren(e.msgCard); return; }
      const kind = msg.kind || 'error';
      let iconWrap = h('div', { class: 'yti-msg-icon' }, icon(MESSAGE_ICON[kind] || 'info', { size: 26 }));
      let countNum = null;
      const cd = Math.round(Number(msg.countdown) || 0);
      if (cd > 0) {
        const C = (2 * Math.PI * 30).toFixed(2);
        countNum = h('b', { class: 'yti-msg-count', 'aria-hidden': 'true' }, String(cd));
        const arc = svgEl('circle', { cx: 34, cy: 34, r: 30, fill: 'none', 'stroke-width': 4, 'stroke-linecap': 'round', class: 'yti-ring-arc', 'stroke-dasharray': C, 'stroke-dashoffset': '0' });
        arc.style.setProperty('--yti-ring', C);
        iconWrap = h('div', { class: 'yti-msg-icon yti-msg-ring', style: { '--yti-cd': `${cd}s` } },
          svgEl('svg', { viewBox: '0 0 68 68', width: 68, height: 68, 'aria-hidden': 'true', focusable: 'false' },
            svgEl('circle', { cx: 34, cy: 34, r: 30, fill: 'none', 'stroke-width': 4, class: 'yti-ring-track' }), arc),
          countNum);
      }
      const actions = Array.isArray(msg.actions) ? msg.actions : [];
      const topics = Array.isArray(msg.topics) ? msg.topics.filter(Boolean) : [];
      setChildren(e.msgCard,
        iconWrap,
        msg.title ? h('h2', { class: 'yti-msg-title', id: 'yti-msg-title' }, str(msg.title)) : null,
        msg.text ? h('p', { class: 'yti-msg-text' }, str(msg.text)) : null,
        cd > 0 ? h('p', { class: 'yti-msg-sub', 'aria-hidden': 'true' }, 'Skipping in ', h('b', null, countNum.textContent), ' s') : null,
        cd > 0 ? h('p', { class: 'yti-sr' }, `Skipping to the next video in ${cd} seconds.`) : null,
        topics.length ? h('div', { class: 'yti-msg-topics' }, topics.map((t) => {
          const b = h('button', { type: 'button', class: 'yti-topic' }, icon('search', { size: 14, stroke: 2.2 }), str(t));
          b.addEventListener('click', () => this._emit('onTopic', t));
          return b;
        })) : null,
        actions.length ? h('div', { class: 'yti-msg-actions' }, actions.map((a) => {
          const b = h('button', { type: 'button', class: ['yti-btn', a.primary ? 'yti-btn-primary' : 'yti-btn-ghost'] }, str(a.label));
          b.addEventListener('click', () => this._emit('onMessageAction', a.id));
          return b;
        })) : null);
      e.msgCard.setAttribute('aria-labelledby', 'yti-msg-title');
      e.msg.dataset.kind = kind;
      e.msg.hidden = false;
      if (cd > 0) {
        let left = cd;
        const sub = e.msgCard.querySelector('.yti-msg-sub b');
        this._countdownTimer = setInterval(() => {
          left = Math.max(0, left - 1);
          countNum.textContent = String(left);
          if (sub) sub.textContent = String(left);
          if (!left) clearInterval(this._countdownTimer);
        }, 1000);
      }
    }

    toast(text, opts) {
      if (!text) return;
      const { kind = 'info', ms = 2600, hint = null } = opts || {};
      const ic = kind === 'success' ? icon('check', { size: 16, stroke: 2.6 }) : kind === 'error' ? icon('info', { size: 16, stroke: 2.4 }) : icon('bolt', { size: 14 });
      const t = h('div', { class: `yti-toast yti-toast-${kind}`, role: kind === 'error' ? 'alert' : null }, h('span', { class: 'yti-toast-icon' }, ic), h('span', null, str(text)),
        // {key, text}: how to undo it from the keyboard ("O to show it")
        hint && hint.key ? h('span', { class: 'yti-toast-hint' }, kbd(hint.key), hint.text ? h('span', null, str(hint.text)) : null) : null);
      const box = this.el.toasts;
      box.appendChild(t);
      while (box.children.length > 3) box.firstElementChild.remove();
      setTimeout(() => {
        t.classList.add('yti-out');
        setTimeout(() => t.remove(), 260);
      }, Math.max(800, Number(ms) || 2600));
    }

    // ================================================================ drawer

    /**
     * YouTube's own engagement panel (Ask) shown where our drawer goes. It stays in YouTube's hidden watch page:
     * [data-yti-panel] lifts it out (styles.css) and syncPlayerHost marks its ancestors as it does the player's.
     */
    showYtPanel(el) {
      if (!el) return;
      if (this.s.drawerOpen) this.setDrawerOpen(false);
      if (this._ytPanel && this._ytPanel !== el) this._ytPanel.removeAttribute('data-yti-panel');
      this._ytPanel = el;
      el.setAttribute('data-yti-panel', '');
      this.s.ytPanel = true;
      this.root.classList.add('yti-has-ytpanel');
      this.syncPlayerHost();
      this.layout();
    }

    hideYtPanel() {
      if (!this._ytPanel && !this.s.ytPanel) return;
      if (this._ytPanel) this._ytPanel.removeAttribute('data-yti-panel');
      this._ytPanel = null;
      this.s.ytPanel = false;
      this.root.classList.remove('yti-has-ytpanel');
      this.syncPlayerHost();
      if (this.s.active) this.layout();
    }

    /** The YouTube panel shown, or null. */
    ytPanel() { return this._ytPanel || null; }

    openDrawer(tab) {
      if (this.s.ytPanel) this._emit('onCloseYtPanel');   // one panel at a time: app.js closes YouTube's
      if (tab && this.el.panes[tab]) this.s.drawerTab = tab;
      this._syncDrawerTab();
      if (!this.s.drawerOpen) this.setDrawerOpen(true);
      if (this.s.drawerTab === 'chapters') this._scrollChapterIntoView();
      if (this.s.drawerTab === 'queue') this._scrollQueueIntoView();
      this._syncQueueBtn();
    }

    closeDrawer() {
      if (this.s.drawerOpen) this.setDrawerOpen(false);
      this._syncQueueBtn();
    }

    _syncQueueBtn() {
      const on = this.s.drawerOpen && this.s.drawerTab === 'queue';
      if (this.el.queueBtn) this.el.queueBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    /**
     * The queue: the feed's videos as a list, the current one marked; a click jumps to any of them (onJump(index)).
     * Called on every move: the rows are rebuilt only when the list itself changed.
     */
    renderQueue(items, index, opts) {
      const e = this.el;
      const list = Array.isArray(items) ? items.filter((x) => x && x.id) : [];
      const { hasMore = false, loading = false } = opts || {};
      const cur = Number.isInteger(index) ? index : -1;
      e.dTabs.queue.count.textContent = list.length ? `${list.length}${hasMore ? '+' : ''}` : '';
      const sig = list.map((x) => x.id).join(',');
      if (sig !== this._queueSig) {
        this._queueSig = sig;
        this._queueBtns = list.map((it, i) => {
          const pct = clamp(Number(it.watchedPercent) || 0, 0, 100);
          const src = thumbOf(it);
          const b = h('button', { type: 'button', class: 'yti-q-item', dataset: { index: String(i) } },
            h('span', { class: 'yti-q-num', 'aria-hidden': 'true' }, String(i + 1)),
            h('span', { class: 'yti-q-media' },
              src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }) : null,
              it.isLive || it.durationText ? h('span', { class: ['yti-q-dur', it.isLive && 'yti-live'] }, it.isLive ? 'LIVE' : str(it.durationText)) : null,
              pct > 0 ? h('span', { class: 'yti-q-watched' }, h('i', { style: { width: pct + '%' } })) : null),
            h('span', { class: 'yti-q-body' },
              h('span', { class: 'yti-q-title', dir: 'auto' }, str(it.title)),
              h('span', { class: 'yti-q-meta', dir: 'auto' }, metaParts([it.channel && it.channel.name, it.viewsText], ' · ')),
              h('span', { class: 'yti-q-now' }, eqBars(), 'Now playing')));
          b.addEventListener('click', () => { if (i !== this._queueIdx) this._emit('onJump', i); });
          return b;
        });
        this._queueIdx = -2;
        if (list.length) setChildren(e.qList, this._queueBtns);
        else setChildren(e.qList, h('div', { class: 'yti-empty' }, icon('queue', { size: 28 }), h('b', null, 'Nothing queued yet'), h('span', null, 'Videos from your feed show up here.')));
      }
      const moved = cur !== this._queueIdx;
      this._queueIdx = cur;
      (this._queueBtns || []).forEach((b, i) => {
        b.classList.toggle('yti-on', i === cur);
        b.classList.toggle('yti-past', i < cur);
        if (i === cur) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      });
      setChildren(e.qFoot, !list.length ? null : loading ? h('div', { class: 'yti-c-more-loading' }, spinner('yti-spinner-sm'))
        : hasMore ? h('button', { type: 'button', class: 'yti-btn yti-btn-ghost yti-btn-sm', onClick: () => this._emit('onQueueMore') }, 'Load more')
          : h('span', { class: 'yti-q-end' }, 'That’s the whole feed'));
      if (moved && this.s.drawerOpen && this.s.drawerTab === 'queue') this._scrollQueueIntoView();
    }

    _scrollQueueIntoView() {
      const pane = this.el.panes.queue;
      requestAnimationFrame(() => {
        const on = pane.querySelector('.yti-q-item.yti-on');
        // The current video near the top: what comes next is what the list is for.
        if (on) pane.scrollTop = Math.max(0, pane.scrollTop + on.getBoundingClientRect().top - pane.getBoundingClientRect().top - 10);
      });
    }

    isDrawerOpen() { return this.s.drawerOpen; }

    /** The message card on the stage (as passed to showMessage), or null. */
    currentMessage() { return this.s.message; }
    drawerTab() { return this.s.drawerTab; }

    _syncDrawerTab() {
      for (const [id, t] of Object.entries(this.el.dTabs)) {
        const on = id === this.s.drawerTab;
        t.b.classList.toggle('yti-on', on);
        t.b.setAttribute('aria-selected', on ? 'true' : 'false');
        t.b.tabIndex = on ? 0 : -1;
        this.el.panes[id].hidden = !on;
      }
    }

    _renderSkeletonDetails() {
      this.renderDetails(null, null);
    }

    renderDetails(item, digest) {
      const pane = this.el.panes.details;
      const d = digest || null;
      if (!item && !d) {
        setChildren(pane, h('div', { class: 'yti-d-skel' }, h('i', { class: 'yti-skel yti-skel-w80' }), h('i', { class: 'yti-skel yti-skel-w50' }), h('i', { class: 'yti-skel yti-skel-block' })));
        return;
      }
      const it = item || {};
      const ch = { ...(it.channel || {}), ...((d && d.channel) || {}) };
      const title = (d && d.title) || it.title || '';
      const metaBits = [(d && d.viewsText) || it.viewsText, (d && d.dateText) || it.publishedText].filter(Boolean);

      // Action pills mirror the rail (useful when the rail is hidden on small windows)
      for (const k of ['like', 'dislike', 'save']) this.toggles[k] = this.toggles[k].filter((b) => b.closest('.yti-rail'));
      const pill = (name, ic, label, aria) => {
        const b = h('button', { type: 'button', class: ['yti-pill', !label && 'yti-pill-icon'], 'aria-label': aria || label, title: aria || label },
          icon(ic, { size: 18 }), label ? h('span', { class: 'yti-pill-label' }, label) : null);
        b.addEventListener('click', () => this._gated(name, b));
        if (this.toggles[name]) this.toggles[name].push(b);
        return b;
      };
      const likeCount = d && d.like ? shortCount(d.like.countText) : '';
      const actions = h('div', { class: 'yti-d-actions' },
        h('div', { class: 'yti-pill-group' }, pill('like', 'like', likeCount || 'Like', 'Like'), pill('dislike', 'dislike', null, 'Dislike')),
        pill('save', 'bookmark', this.s.saved ? 'Saved' : 'Save', 'Save to Watch later'),
        pill('share', 'share', 'Share'),
        pill('openYouTube', 'external', null, 'Watch on YouTube (Enter)'));

      this.el.dSub = h('button', { type: 'button', class: 'yti-sub yti-sub-lg', onClick: () => this._gated('subscribe', this.el.dSub) });
      const desc = h('div', { class: 'yti-d-desc', dir: 'auto' });
      if (d) {
        const runs = Array.isArray(d.descriptionRuns) && d.descriptionRuns.length ? d.descriptionRuns : d.description ? [{ text: d.description }] : [];
        if (runs.length) {
          for (const r of runs) {
            if (Number.isFinite(r.seekSec)) desc.appendChild(this._tsButton(r.text || formatTime(r.seekSec), r.seekSec));
            else if (r.url) desc.appendChild(this._link(r.url, r.text || r.url));
            else desc.appendChild(document.createTextNode(str(r.text)));
          }
        } else desc.appendChild(h('span', { class: 'yti-muted' }, 'No description.'));
      } else {
        desc.classList.add('yti-d-desc-loading');
        desc.append(h('i', { class: 'yti-skel yti-skel-w90' }), h('i', { class: 'yti-skel yti-skel-w80' }), h('i', { class: 'yti-skel yti-skel-w60' }));
      }

      setChildren(pane,
        h('h2', { class: 'yti-d-title', dir: 'auto' }, title),
        h('div', { class: 'yti-d-meta' }, it.isLive ? h('span', { class: 'yti-live-badge' }, 'LIVE') : null, metaParts(metaBits, '  ·  ')),
        h('div', { class: 'yti-d-channel' },
          avatar(ch.avatar, ch.name, 'yti-avatar-lg'),
          h('div', { class: 'yti-d-chtext' },
            h('div', { class: 'yti-d-chname' }, h('span', { dir: 'auto' }, str(ch.name)), ch.verified ? verifiedBadge() : null),
            ch.subscriberText ? h('div', { class: 'yti-d-subs' }, ch.subscriberText) : null),
          this.el.dSub),
        actions,
        desc);
      this.setRating(this.s.rating);
      this._setToggle('save', this.s.saved === true);
      this._gateAccount();
      pane.scrollTop = 0;
    }

    _tsButton(text, sec) {
      const b = h('button', { type: 'button', class: 'yti-ts', title: `Jump to ${formatTime(sec)}` }, str(text));
      b.addEventListener('click', () => this._emit('onSeek', sec));
      return b;
    }

    _link(url, text) {
      let href = null;
      try {
        const u = new URL(url, 'https://www.youtube.com');
        if (u.protocol === 'https:' || u.protocol === 'http:') href = u.href;
      } catch { /* not a URL */ }
      if (!href) return document.createTextNode(str(text));
      return h('a', { class: 'yti-link', href, target: '_blank', rel: 'noopener noreferrer' }, str(text));
    }

    /** Plain text -> text nodes with clickable timestamps and links. */
    _richText(text) {
      const out = [];
      const s = str(text);
      const re = /(https?:\/\/[^\s<>"]+)|((?:\d{1,2}:)?\d{1,2}:\d{2})(?![\d:])/g;
      let last = 0, m;
      while ((m = re.exec(s))) {
        if (m[2] && m.index > 0 && /[\d:]/.test(s[m.index - 1])) continue;
        let token = m[0];
        if (m[1]) token = token.replace(/[.,;:!?)\]]+$/, '');
        if (m.index > last) out.push(s.slice(last, m.index));
        out.push(m[1] ? this._link(token, token) : this._tsButton(token, parseTs(token)));
        last = m.index + token.length;
        re.lastIndex = last;
      }
      if (last < s.length) out.push(s.slice(last));
      return out;
    }

    renderChapters(chapters, currentSec) {
      const pane = this.el.panes.chapters;
      const list = Array.isArray(chapters) ? chapters.filter((c) => c && Number.isFinite(c.startSec)) : [];
      if (!list.length) {
        this._chapterBtns = null;
        setChildren(pane, h('div', { class: 'yti-empty' }, icon('list', { size: 28 }), h('b', null, 'No chapters'), h('span', null, 'This video isn’t split into chapters.')));
        return;
      }
      const t = Number(currentSec) || 0;
      let cur = -1;
      list.forEach((c, i) => { if (c.startSec <= t + 0.25) cur = i; });
      this._chapterBtns = list.map((c, i) => {
        const b = h('button', { type: 'button', class: ['yti-chapter', i === cur && 'yti-on'], 'aria-current': i === cur ? 'true' : null },
          h('span', { class: 'yti-chapter-media' },
            c.thumb ? h('img', { src: c.thumb, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }) : h('span', { class: 'yti-chapter-num' }, String(i + 1)),
            h('span', { class: 'yti-chapter-time' }, formatTime(c.startSec))),
          h('span', { class: 'yti-chapter-body' },
            h('span', { class: 'yti-chapter-title', dir: 'auto' }, str(c.title)),
            h('span', { class: 'yti-chapter-now' }, eqBars(), 'Now playing')));
        b.addEventListener('click', () => this._emit('onSeek', c.startSec));
        return b;
      });
      setChildren(pane, h('div', { class: 'yti-chapters' }, this._chapterBtns));
      // keep the highlight in sync with playback (setProgress) when these are the active chapters
      if (list.length === this.s.chapters.length) this.s.chapterIdx = -2;
      if (this.s.drawerOpen && this.s.drawerTab === 'chapters') this._scrollChapterIntoView();
    }

    _scrollChapterIntoView() {
      const pane = this.el.panes.chapters;
      requestAnimationFrame(() => {
        const on = pane.querySelector('.yti-chapter.yti-on');
        if (on) pane.scrollTop = Math.max(0, on.offsetTop - (pane.clientHeight - on.offsetHeight) / 2);
      });
    }

    _chaptersLoading() {
      this._chapterBtns = null;
      const row = () => h('div', { class: 'yti-chapter yti-chapter-skel' }, h('i', { class: 'yti-skel yti-chapter-media' }),
        h('span', { class: 'yti-chapter-body' }, h('i', { class: 'yti-skel yti-skel-w80' }), h('i', { class: 'yti-skel yti-skel-w40' })));
      setChildren(this.el.panes.chapters, h('div', { class: 'yti-chapters' }, row(), row(), row()));
    }

    renderComments(page, opts) {
      const e = this.el;
      const { append = false, loading = false, error = null } = opts || {};
      this._commentsWanted = false;
      this._commentsCont = page ? !!page.continuation : append ? this._commentsCont : false;
      if (page && page.countText) {
        this._commentsCount = page.countText;
        e.dTabs.comments.count.textContent = shortCount(page.countText);
      }
      setChildren(e.cHead, h('b', null, 'Comments'), this._commentsCount ? h('span', null, shortCount(this._commentsCount)) : null);

      if (!append) {
        if (loading) {
          const skel = () => h('div', { class: 'yti-comment yti-comment-skel' }, h('i', { class: 'yti-skel yti-skel-av' }),
            h('div', { class: 'yti-c-body' }, h('i', { class: 'yti-skel yti-skel-w40' }), h('i', { class: 'yti-skel yti-skel-w90' }), h('i', { class: 'yti-skel yti-skel-w70' })));
          setChildren(e.cList, skel(), skel(), skel(), skel());
        } else if (page && page.items && page.items.length) {
          setChildren(e.cList, page.items.map((c) => this._comment(c)));
          e.panes.comments.scrollTop = 0;
        } else if (!error) {
          setChildren(e.cList, h('div', { class: 'yti-empty' }, icon('comment', { size: 28 }), h('b', null, page ? 'No comments yet' : 'No comments to show'),
            h('span', null, page ? 'Be the first on YouTube.' : 'Comments may be turned off for this video.')));
        } else {
          e.cList.replaceChildren();
        }
      } else if (page && page.items) {
        e.cList.append(...page.items.map((c) => this._comment(c)));
      }

      let foot = null;
      if (error) {
        foot = h('div', { class: 'yti-c-error' }, h('span', null, typeof error === 'string' ? error : 'Couldn’t load comments.'),
          h('button', { type: 'button', class: 'yti-btn yti-btn-ghost yti-btn-sm', onClick: () => {
            if (e.cList.querySelector('.yti-comment:not(.yti-comment-skel)')) this._emit('onCommentsMore');
            else this._emit('onDrawerTab', 'comments');
          } }, icon('retry', { size: 15 }), 'Retry'));
      } else if (loading && append) {
        foot = h('div', { class: 'yti-c-more-loading' }, spinner('yti-spinner-sm'));
      } else if (this._commentsCont) {
        foot = h('button', { type: 'button', class: 'yti-btn yti-btn-ghost yti-btn-sm yti-c-more', onClick: () => this._wantMoreComments(true) }, 'Load more comments');
      }
      setChildren(e.cFoot, foot);
    }

    _wantMoreComments(force) {
      if (!this._commentsCont || this._commentsWanted) return;
      if (!force && !(this.s.drawerOpen && this.s.drawerTab === 'comments')) return;
      this._commentsWanted = true;
      this._emit('onCommentsMore');
    }

    _comment(c) {
      const text = str(c.text);
      const long = text.length > 420 || (text.match(/\n/g) || []).length > 6;
      const body = h('div', { class: ['yti-c-text', long && 'yti-clamp'], dir: 'auto' }, this._richText(text));
      const more = long ? h('button', { type: 'button', class: 'yti-c-readmore', onClick: () => {
        const open = body.classList.toggle('yti-clamp');
        more.textContent = open ? 'Read more' : 'Show less';
      } }, 'Read more') : null;
      return h('article', { class: 'yti-comment' },
        avatar(c.authorAvatar, c.author, 'yti-avatar-c'),
        h('div', { class: 'yti-c-body' },
          c.pinned ? h('div', { class: 'yti-c-pinned' }, icon('bookmark', { size: 12, stroke: 2.4 }), 'Pinned') : null,
          h('div', { class: 'yti-c-top' },
            h('span', { class: ['yti-c-author', c.isCreator && 'yti-c-creator'], dir: 'auto' }, str(c.author), c.isVerified ? verifiedBadge() : null),
            c.publishedText ? h('span', { class: 'yti-c-time' }, str(c.publishedText)) : null),
          body, more,
          h('div', { class: 'yti-c-foot' },
            h('span', { class: 'yti-c-likes' }, icon('like', { size: 14 }), str(c.likesText) || ''),
            c.replyCount ? h('span', { class: 'yti-c-replies' }, `${c.replyCount} ${Number(c.replyCount) === 1 ? 'reply' : 'replies'}`) : null)));
    }

    // ================================================================ overlays

    _openModal(el, on) {
      const was = el.classList.contains('yti-open');
      if (on === was) return;
      el.classList.toggle('yti-open', on);
      this._tipHide();
      this._tipMuteUntil = Date.now() + 250;
      if (on) {
        // Focus goes back to the opener on close only when the dialog was opened from the keyboard: after a click on
        // ⚙, Space or k would reach that button, not YouTube's player.
        const a = document.activeElement;
        this._restoreFocus = a && a !== document.body && a.matches(':focus-visible') ? a : null;
        const target = el.querySelector('.yti-modal-card .yti-icon-btn') || el.querySelector('button');
        setTimeout(() => { if (el.classList.contains('yti-open') && target) target.focus({ preventScroll: true }); }, 30);
      } else if (el.contains(document.activeElement)) {
        const back = this._restoreFocus;
        this._restoreFocus = null;
        if (back && back.isConnected && typeof back.focus === 'function') back.focus({ preventScroll: true }); else document.activeElement.blur();
      }
    }

    /** Which overlays are actually showing (help / settings modals, onboarding coach). */
    _overlays() {
      return {
        help: this.el.help.classList.contains('yti-open'),
        settings: this.el.settings.classList.contains('yti-open'),
        onboarding: !this.el.coach.hidden,
      };
    }

    _syncOverlays() {
      const o = this._overlays();
      this.root.classList.toggle('yti-has-overlay', o.help || o.settings || o.onboarding);
    }

    showHelp(on) {
      on = !!on;
      if (on && this._overlays().settings) this.showSettings(false);
      this._openModal(this.el.help, on);
      this._syncOverlays();
    }

    showSettings(on, settings) {
      on = !!on;
      if (on && this._overlays().help) this.showHelp(false);
      const open = this.el.settings.classList.contains('yti-open');
      const prev = this.s.settings || {};
      if (settings) this.s.settings = { ...settings };
      const same = settings && open && Object.keys(settings).every((k) => settings[k] === prev[k]);
      if (on && !same) {
        // Re-render, keeping keyboard focus on the same control.
        const focusKey = open && document.activeElement && document.activeElement.closest('[data-key]');
        this._renderSettings();
        const back = focusKey && this.el.settingsBody.querySelector(`[data-key="${focusKey.dataset.key}"] button[aria-checked="true"], [data-key="${focusKey.dataset.key}"] select, [data-key="${focusKey.dataset.key}"] .yti-switch`);
        if (back) back.focus({ preventScroll: true });
      }
      this._openModal(this.el.settings, on);
      this._syncOverlays();
    }

    _renderSettings() {
      const vals = this.s.settings || {};
      const change = (key, value) => {
        this.s.settings = { ...(this.s.settings || {}), [key]: value };
        this._emit('onSettingsChange', { [key]: value });
      };
      const control = (it) => {
        const val = vals[it.key];
        if (it.type === 'toggle') {
          const b = h('button', { type: 'button', role: 'switch', class: 'yti-switch', 'aria-checked': val ? 'true' : 'false', 'aria-labelledby': `yti-set-${it.key}` }, h('i'));
          b.addEventListener('click', () => {
            const on = b.getAttribute('aria-checked') !== 'true';
            b.setAttribute('aria-checked', on ? 'true' : 'false');
            change(it.key, on);
          });
          return b;
        }
        if (it.type === 'swatch') {
          const group = h('div', { class: 'yti-swatches', role: 'radiogroup', 'aria-labelledby': `yti-set-${it.key}` });
          for (const [v, label] of it.options) {
            const b = h('button', { type: 'button', role: 'radio', class: 'yti-swatch', 'aria-checked': v === val ? 'true' : 'false', 'aria-label': label, title: label, dataset: { accent: v } }, icon('check', { size: 14, stroke: 3 }));
            b.addEventListener('click', () => {
              for (const x of group.children) x.setAttribute('aria-checked', x === b ? 'true' : 'false');
              this.setAccent(v);   // at once: the dialog itself shows the colour
              change(it.key, v);
            });
            group.appendChild(b);
          }
          return group;
        }
        if (it.type === 'segmented') {
          const group = h('div', { class: 'yti-segmented', role: 'radiogroup', 'aria-labelledby': `yti-set-${it.key}` });
          for (const [v, label] of it.options) {
            const b = h('button', { type: 'button', role: 'radio', 'aria-checked': v === val ? 'true' : 'false' }, label);
            b.addEventListener('click', () => {
              for (const x of group.children) x.setAttribute('aria-checked', x === b ? 'true' : 'false');
              change(it.key, v);
            });
            group.appendChild(b);
          }
          return group;
        }
        const options = it.options.slice();
        if (val !== undefined && !options.some(([v]) => v === val)) {
          options.push([val, it.key === 'minDurationSec' ? `${Math.round(val / 60)} min or longer` : `Every ${val} minutes`]);
          options.sort((a, b) => a[0] - b[0]);
        }
        const sel = h('select', { class: 'yti-select', 'aria-labelledby': `yti-set-${it.key}` },
          options.map(([v, label]) => h('option', { value: String(v) }, label)));
        if (val !== undefined) sel.value = String(val);
        sel.addEventListener('change', () => change(it.key, Number(sel.value)));
        // Keys stay with the dropdown, except Tab, which the dialog's focus trap needs.
        sel.addEventListener('keydown', (ev) => { if (ev.key !== 'Tab') ev.stopPropagation(); });
        return h('div', { class: 'yti-select-wrap' }, sel, icon('down', { size: 16, stroke: 2.4 }));
      };
      setChildren(this.el.settingsBody, SETTINGS.map(([section, items]) => h('section', { class: 'yti-set-section' },
        h('h3', null, section),
        h('div', { class: 'yti-set-card' }, items.map((it) => h('div', { class: ['yti-set-row', (it.type === 'segmented' || it.type === 'swatch') && 'yti-set-row-wide'], dataset: { key: it.key } },
          h('div', { class: 'yti-set-text' }, h('div', { class: 'yti-set-label', id: `yti-set-${it.key}` }, it.label), it.hint ? h('div', { class: 'yti-set-hint' }, it.hint) : null),
          control(it)))))),
      h('div', { class: 'yti-set-foot' },
        h('span', null, 'Settings sync with your Chrome profile.'),
        h('button', { type: 'button', class: 'yti-btn yti-btn-ghost yti-btn-sm', onClick: () => this._emit('onSettingsReset') }, icon('retry', { size: 15 }), 'Reset to defaults')));
    }

    showOnboarding(on) {
      this.s.coach = !!on;
      this._syncCoach();
    }

    /**
     * The coach teaches swiping, so it waits while a message (sign-in, empty feed…) stands in for the video, and
     * while an ad plays.
     */
    _syncCoach() {
      const visible = !!this.s.coach && !this.s.message && !this.s.ad;
      const was = !this.el.coach.hidden;
      this.el.coach.hidden = !visible;
      this.root.classList.toggle('yti-is-coaching', visible);
      this._syncOverlays();
      if (visible && !was) {
        this._tipMuteUntil = Date.now() + 250;
        setTimeout(() => { if (!this.el.coach.hidden) this.el.coachDone.focus({ preventScroll: true }); }, 30);
      }
    }

    isOverlayOpen() {
      const o = this._overlays();
      return o.help || o.settings || o.onboarding;
    }

    /** Help or settings: modal dialogs that own the keyboard (the onboarding coach does not). */
    isModalOpen() {
      const o = this._overlays();
      return o.help || o.settings;
    }

    isSettingsOpen() { return this._overlays().settings; }

    // ================================================================ launcher

    showLauncher(opts) {
      const { visible = false, label = 'Instant' } = opts || {};
      this.s.launcher = { visible: !!visible, label: str(label) || 'Instant' };
      this.el.launchLabel.textContent = this.s.launcher.label;
      // The accessible name contains the visible label (voice control users say what they see).
      this.el.launch.firstElementChild.setAttribute('aria-label',
        this.s.launcher.label === 'Instant' ? 'Open Instant' : `${this.s.launcher.label} in Instant`);
      this._syncLauncher();
    }

    _syncLauncher() {
      // Never over YouTube's own full screen (the whole page, <html>): the pill would sit on its control bar.
      const show = this.s.launcher.visible && !this.s.active && !document.fullscreenElement;
      const el = this.el.launch;
      // YouTube's player wherever it shows: its watch page, its miniplayer, or (a watch page loaded in full) where it
      // starts, outside YouTube's app, until the app moves it into the watch page.
      const player = show ? document.querySelector('ytd-watch-flexy #movie_player, ytd-miniplayer #movie_player, body > #player #movie_player') : null;
      this._watchLauncherPlayer(player);
      // On a full page load of a watch page that player doesn't exist yet, or starts outside YouTube's app, and moves
      // into the watch page later without necessarily changing size: looked at again every half second until then
      // (20 s at most).
      clearTimeout(this._pillMoveTimer);
      const settling = show && (player ? !player.closest('ytd-watch-flexy, ytd-miniplayer') : location.pathname === '/watch');
      if (!settling) this._pillChecks = 0;
      else if ((this._pillChecks = (this._pillChecks || 0) + 1) <= 40) this._pillMoveTimer = setTimeout(() => this._syncLauncher(), 500);
      if (!show) { el.hidden = true; return; }
      const entering = el.hidden;
      el.hidden = false;
      // On a watch page it never covers YouTube's player (in a short window its control bar reaches the corner):
      // the other corner then, else no pill on that page (Alt+Shift+Y and the toolbar button still open Instant).
      const spot = this._launcherSpot(player);
      el.classList.toggle('yti-launch-right', spot === 'right');
      if (!spot) { el.hidden = true; return; }
      if (entering) { el.classList.remove('yti-enter'); void el.offsetWidth; el.classList.add('yti-enter'); }
    }

    /** 'left' (the usual corner), 'right', or null when the pill would cover the player in both. */
    _launcherSpot(player) {
      // In the miniplayer: all of it, with its title and channel lines under the video.
      const mini = player && player.closest('ytd-miniplayer');
      const mr = mini && mini.getBoundingClientRect();
      const r = mr && mr.width && mr.height ? mr : player && player.getBoundingClientRect();
      if (!r || !r.width || !r.height) return 'left';
      const pill = this.el.launch.getBoundingClientRect();
      const W = window.innerWidth, H = window.innerHeight, M = 24, GAP = 8;
      const pw = pill.width || 160, ph = pill.height || 52;
      // The player where it sits with the page scrolled to the top: scrolling never moves the pill around (the
      // miniplayer is fixed on the screen).
      const sy = player.closest('ytd-miniplayer') ? 0 : window.scrollY;
      const top = r.top + sy, bottom = r.bottom + sy;
      const clear = (x0, x1) => bottom + GAP <= H - M - ph || top >= H - M + GAP || r.right + GAP <= x0 || r.left >= x1 + GAP;
      if (clear(M, M + pw)) return 'left';
      if (clear(W - M - pw, W - M)) return 'right';
      return null;
    }

    /** The pill follows the watch player's size (theater mode, YouTube's layout settling); nothing while hidden. */
    _watchLauncherPlayer(player) {
      if (player === this._pillPlayer) return;
      if (this._pillRo) this._pillRo.disconnect();
      this._pillPlayer = player;
      if (!player || typeof ResizeObserver !== 'function') return;
      if (!this._pillRo) this._pillRo = new ResizeObserver(() => this._debouncedLauncher());
      this._pillRo.observe(player);
    }
  }

  YTI.View = View;
})();
