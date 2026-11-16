// A swipeable feed: loads pages from one source, filters them down to playable long-form videos and keeps
// paging ahead of the viewer.
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.Feed) return;

  const MAX_PAGES_PER_LOAD = 5; // keep paging when filters drop a whole page
  const EMPTY_PAGE = Object.freeze({ items: [], continuation: null, chips: [], nudge: null });

  /**
   * source: { type: 'home'|'chip'|'subscriptions'|'watchlater'|'search'|'related'|'page', label,
   *           query?, videoId?, chipToken?, seed?: {items, continuation}, page?: FeedPage, pageType? }
   * options: { exclude?: Set<string> } — ids never to show (e.g. "Not interested" this session);
   *          fresh — fetched from YouTube anew, never from the page's own data or a seed (a refresh)
   */
  class Feed extends YTI.util.Emitter {
    constructor(source, { exclude, fresh = false } = {}) {
      super();
      this.source = source;
      this.fresh = !!fresh;
      this.exclude = exclude || null;
      this.items = [];
      this.chips = [];
      this.nudge = null;
      this.continuation = null;
      this.exhausted = false;
      this.started = false;      // the first page has arrived (paging before that would find no continuation)
      this.loading = false;
      this.error = null;
      this.seen = new Set();
      this.usedTokens = new Set();
      this.pageChannel = null;   // channel tabs: their videos carry no byline, so later pages reuse page 1's channel
      this._loading = null;
    }

    async start() {
      this.loading = true;
      try {
        const page = await this._firstPage();
        this._accept(page, { first: true });
        this.started = true;
      } finally {
        this.loading = false;
      }
      if (!this.items.length && this.continuation) await this.loadMore();
      return { items: this.items, chips: this.chips, nudge: this.nudge };
    }

    async _firstPage() {
      const s = this.source;
      const it = YTI.innertube;
      const P = YTI.parsers;
      switch (s.type) {
        case 'home': {
          let initial = null;
          if (!this.fresh) try { initial = await YTI.bridge.call('getInitialHomeData'); } catch { /* not available */ }
          if (initial) {
            const page = P.parseFeed(initial);
            if (page.items.length || page.nudge) return page;
          }
          return P.parseFeed(await it.browse('FEwhat_to_watch'));
        }
        case 'chip': return P.parseFeed(await it.browseContinuation(s.chipToken));
        case 'subscriptions': return P.parseFeed(await it.browse('FEsubscriptions'));
        case 'watchlater': return P.parseFeed(await it.browse('VLWL'));
        case 'search': return P.parseFeed(await it.search(s.query, it.searchParams(YTI.settings.get().searchLength)));
        case 'related':
          if (!this.fresh && s.seed && s.seed.items && s.seed.items.length) return { ...EMPTY_PAGE, items: s.seed.items, continuation: s.seed.continuation || null };
          return P.parseFeed(await it.next(s.videoId), { scope: 'related' });
        case 'page': return s.page || EMPTY_PAGE;
        default: throw new Error(`unknown feed source: ${s.type}`);
      }
    }

    _continuationEndpoint() {
      const s = this.source;
      if (s.type === 'search' || (s.type === 'page' && s.pageType === 'search')) return 'search';
      if (s.type === 'related') return 'next';
      return 'browse';
    }

    /** Loads the next page(s) until at least one new item survives filtering. Resolves to the number added. */
    loadMore() {
      if (this._loading) return this._loading;
      if (!this.started) return Promise.resolve(0);   // start() is still loading the first page
      if (this.exhausted || !this.continuation) { this.exhausted = true; return Promise.resolve(0); }
      this._loading = (async () => {
        this.loading = true;
        let added = 0;
        try {
          for (let pages = 0; !added && this.continuation && pages < MAX_PAGES_PER_LOAD; pages++) {
            const token = this.continuation;
            if (this.usedTokens.has(token)) { this.continuation = null; break; } // looping feed
            const json = await YTI.innertube.call(this._continuationEndpoint(), { continuation: token });
            // Only a page that arrived uses up its token: a failed request must stay retryable.
            this.usedTokens.add(token);
            added += this._accept(YTI.parsers.parseFeed(json, { pageChannel: this.pageChannel }));
          }
          if (!this.continuation) this.exhausted = true;
          this.error = null;
          return added;
        } catch (e) {
          this.error = e;
          throw e;
        } finally {
          this.loading = false;
          this._loading = null;
        }
      })();
      return this._loading;
    }

    /** Fire-and-forget paging when fewer than n items remain after index. */
    ensureAhead(index, n = 6) {
      if (this.exhausted || this._loading) return;
      if (this.items.length - 1 - index < n) this.loadMore().catch((e) => YTI.warn('loading more videos failed', e));
    }

    remove(id) {
      const i = this.items.findIndex((x) => x.id === id);
      if (i >= 0) this.items.splice(i, 1);
      this.seen.add(id);
    }

    /** Insert an item (e.g. a video YouTube navigated to by itself); later duplicates are dropped. */
    insertAt(index, item) {
      if (!item || !item.id) return;
      index = Math.max(0, Math.min(index, this.items.length));
      for (let i = this.items.length - 1; i >= index; i--) if (this.items[i].id === item.id) this.items.splice(i, 1);
      this.items.splice(index, 0, item);
      this.seen.add(item.id);
      this.emit('items', { added: 1 });
    }

    _accept(page, { first = false } = {}) {
      page = page || EMPTY_PAGE;
      if (first && page.chips && page.chips.length) this.chips = page.chips;
      if (first && page.nudge) this.nudge = page.nudge;
      if (first && page.pageChannel) this.pageChannel = page.pageChannel;
      this.continuation = page.continuation || null;
      this.exhausted = !this.continuation;
      let added = 0;
      for (const item of page.items || []) {
        if (!this._keep(item)) continue;
        this.seen.add(item.id);
        this.items.push(item);
        added++;
      }
      if (added) this.emit('items', { added });
      return added;
    }

    _keep(item) {
      if (!item || !/^[\w-]{11}$/.test(item.id || '') || this.seen.has(item.id)) return false;
      if (this.exclude && this.exclude.has(item.id)) return false;
      if (item.isUpcoming || item.isMembersOnly) return false;
      const st = YTI.settings.get();
      if (st.hideWatched && item.watchedPercent >= 90) return false;
      if (st.hideLive && item.isLive) return false;
      if (st.minDurationSec && item.durationSec && item.durationSec < st.minDurationSec) return false;
      return true;
    }
  }

  YTI.Feed = Feed;
})();
