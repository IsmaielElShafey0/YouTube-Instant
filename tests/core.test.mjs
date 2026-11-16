// Unit tests for the isolated-world core modules (settings, innertube signing, feed paging/filters).
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'src', 'content');

/** Loads classic content scripts into a fresh sandbox that looks enough like a YouTube page. */
function loadScripts(files, { cookie = '', fetchImpl } = {}) {
  const listeners = {};
  const store = {};
  const sandbox = {
    console,
    crypto: globalThis.crypto,
    TextEncoder,
    setTimeout, clearTimeout, setInterval, clearInterval,
    performance,
    location: { origin: 'https://www.youtube.com', pathname: '/', href: 'https://www.youtube.com/' },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      cookie,
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
      dispatchEvent: () => true,
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    },
    fetch: fetchImpl || (async () => { throw new Error('no network in tests'); }),
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of files) vm.runInContext(readFileSync(join(SRC, f), 'utf8'), sandbox, { filename: f });
  return sandbox;
}

const sha1 = (s) => createHash('sha1').update(s).digest('hex');

test('settings sanitize unknown values back to defaults', async () => {
  const sb = loadScripts(['ns.js', 'util.js', 'settings.js']);
  const s = sb.YTI.settings;
  await s.load(); // no chrome.storage in the sandbox → defaults
  assert.equal(s.get().autoStart, true);
  await s.set({ defaultFeed: 'nope', minDurationSec: 99999, startMode: 'hot', hideLive: 'yes' });
  assert.equal(s.get().defaultFeed, 'home');
  assert.equal(s.get().minDurationSec, 3600);
  assert.equal(s.get().startMode, 'hot');
  assert.equal(s.get().hideLive, false, 'wrong type falls back to default');
  assert.equal(s.get().thumbnailMode, false, 'thumbnail mode is off by default');
  assert.equal(s.get().accent, 'ruby');
  await s.set({ accent: 'ocean', thumbnailMode: true });
  assert.equal(s.get().accent, 'ocean');
  assert.equal(s.get().thumbnailMode, true);
  await s.set({ accent: 'chartreuse', thumbnailMode: 'yes' });
  assert.equal(s.get().accent, 'ruby', 'an unknown accent falls back to the default');
  assert.equal(s.get().thumbnailMode, false);
  assert.equal(s.bootHint().autoStart, true);
});

function innertubeSandbox({ cookie, cfg, responses }) {
  const calls = [];
  const sb = loadScripts(['ns.js', 'util.js', 'innertube.js'], {
    cookie,
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      const next = responses.shift() || { status: 200, json: { responseContext: {} } };
      return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.json };
    },
  });
  sb.YTI.bridge = { ready: async () => true, call: async (m) => { if (m === 'getConfig') return structuredClone(cfg); throw new Error(m); } };
  return { it: sb.YTI.innertube, calls };
}

const BASE_CFG = {
  loggedIn: true, clientName: 'WEB', clientNameId: '1', clientVersion: '2.20261029.11.00',
  context: { client: { clientName: 'WEB', clientVersion: '2.20261029.11.00', hl: 'en', gl: 'US' }, clickTracking: { clickTrackingParams: 'x' } },
  visitorData: 'VISITOR', sessionIndex: 1, delegatedSessionId: null, userSessionId: '100000000000000000001',
};

test('innertube signs requests like YouTube web (bound _u hashes, 1P/3P schemes)', async () => {
  const { it, calls } = innertubeSandbox({
    cookie: 'PREF=f6=1; SAPISID=abc; __Secure-1PAPISID=abc; __Secure-3PAPISID=abc',
    cfg: BASE_CFG,
    responses: [{ status: 200, json: { responseContext: { visitorData: 'NEWVISITOR' } } }],
  });
  await it.browse('FEwhat_to_watch');
  const { url, init, body } = calls[0];
  assert.equal(url, 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false');
  assert.equal(init.credentials, 'same-origin');
  const h = init.headers;
  assert.equal(h['X-Goog-AuthUser'], '1');
  assert.equal(h['X-Origin'], 'https://www.youtube.com');
  assert.equal(h['X-Youtube-Client-Version'], '2.20261029.11.00');
  assert.equal(h['X-Goog-Visitor-Id'], 'VISITOR');
  const m = h.Authorization.match(/^SAPISIDHASH (\d+)_([0-9a-f]{40})_u SAPISID1PHASH \1_\2_u SAPISID3PHASH \1_\2_u$/);
  assert.ok(m, h.Authorization);
  assert.equal(m[2], sha1(`100000000000000000001 ${m[1]} abc https://www.youtube.com`));
  assert.equal(body.browseId, 'FEwhat_to_watch');
  assert.equal(body.context.clickTracking, undefined, 'clickTracking is stripped');
  // visitorData from the response is reused for the next call
  await it.search('cooking', it.searchParams('long'));
  assert.equal(calls[1].init.headers['X-Goog-Visitor-Id'], 'NEWVISITOR');
  assert.equal(calls[1].body.params, 'EgQQARgC');
});

test('innertube uses the plain hash without USER_SESSION_ID and skips auth when logged out', async () => {
  const cfg = { ...BASE_CFG, userSessionId: null, sessionIndex: 0 };
  const a = innertubeSandbox({ cookie: '__Secure-3PAPISID=zzz', cfg, responses: [] });
  await a.it.next('dQw4w9WgXcQ');
  const auth = a.calls[0].init.headers.Authorization;
  const m = auth.match(/^SAPISIDHASH (\d+)_([0-9a-f]{40}) SAPISID3PHASH \1_\2$/);
  assert.ok(m, auth);
  assert.equal(m[2], sha1(`${m[1]} zzz https://www.youtube.com`));

  const b = innertubeSandbox({ cookie: 'SAPISID=abc', cfg: { ...BASE_CFG, loggedIn: false }, responses: [] });
  await b.it.search('x');
  assert.equal(b.calls[0].init.headers.Authorization, undefined);
  assert.equal(b.calls[0].init.headers['X-Youtube-Bootstrap-Logged-In'], 'false');
});

test('innertube: brand accounts send X-Goog-PageId + onBehalfOfUser; account actions reject logged-out replies', async () => {
  const cfg = { ...BASE_CFG, delegatedSessionId: 'PAGE123' };
  const { it, calls } = innertubeSandbox({
    cookie: 'SAPISID=abc',
    cfg,
    responses: [
      { status: 200, json: { status: 'STATUS_SUCCEEDED', responseContext: {} } },
      { status: 200, json: { responseContext: { mainAppWebResponseContext: { loggedOut: true } } } },
    ],
  });
  await it.setWatchLater('dQw4w9WgXcQ', true);
  assert.equal(calls[0].init.headers['X-Goog-PageId'], 'PAGE123');
  assert.equal(calls[0].body.context.user.onBehalfOfUser, 'PAGE123');
  assert.deepEqual(plain(calls[0].body.actions), [{ addedVideoId: 'dQw4w9WgXcQ', action: 'ACTION_ADD_VIDEO' }]);
  await assert.rejects(it.feedback(['tok']), /not signed in/);
});

test('innertube retries read calls anonymously after a 401 and once after a 5xx', async () => {
  const { it, calls } = innertubeSandbox({
    cookie: 'SAPISID=abc',
    cfg: BASE_CFG,
    responses: [
      { status: 401, json: { error: { code: 401 } } },
      { status: 200, json: { ok: 1, responseContext: {} } },
      { status: 503, json: null },
      { status: 200, json: { ok: 2, responseContext: {} } },
    ],
  });
  const r1 = await it.browse('FEsubscriptions');
  assert.equal(r1.ok, 1);
  assert.ok(calls[0].init.headers.Authorization);
  assert.equal(calls[1].init.headers.Authorization, undefined);
  const r2 = await it.next('dQw4w9WgXcQ');
  assert.equal(r2.ok, 2);
  assert.equal(calls.length, 4);
});

// ---------------------------------------------------------------- Feed
function feedSandbox({ pages, settings = {}, initialHome = null }) {
  const sb = loadScripts(['ns.js', 'util.js', 'settings.js', 'feed.js']);
  const YTI = sb.YTI;
  Object.assign(YTI.settings.get(), settings); // tests poke the in-memory settings object directly
  const requests = [];
  YTI.bridge = { call: async (m) => (m === 'getInitialHomeData' ? initialHome : null) };
  const respond = (key) => { requests.push(key); const p = pages[key]; if (!p) throw new Error('no page ' + key); return p; };
  YTI.innertube = {
    browse: async (id) => respond(`browse:${id}`),
    browseContinuation: async (t) => respond(`cont:${t}`),
    search: async (q, p) => respond(`search:${q}:${p}`),
    next: async (v) => respond(`next:${v}`),
    call: async (ep, body) => respond(`${ep}:${body.continuation}`),
    searchParams: () => 'EgIQAQ==',
  };
  // Pages are already-parsed FeedPage objects; parseFeed is the identity here.
  YTI.parsers = { parseFeed: (json) => json };
  return { YTI, requests };
}

const ids = (feed) => Array.from(feed.items, (x) => x.id); // copy out of the vm realm for deepEqual
const plain = (v) => JSON.parse(JSON.stringify(v));
const vid = (n, extra = {}) => ({ id: `video${String(n).padStart(6, '0')}`, title: `Video ${n}`, watchedPercent: 0, durationSec: 600, isLive: false, isUpcoming: false, isMembersOnly: false, ...extra });

test('feed: filters, dedupe and paging through empty pages', async () => {
  const { YTI, requests } = feedSandbox({
    settings: { hideWatched: true, hideLive: true, minDurationSec: 120 },
    pages: {
      'browse:FEwhat_to_watch': { items: [vid(1), vid(2, { watchedPercent: 95 }), vid(3, { isLive: true }), vid(4, { durationSec: 30 }), vid(5, { isUpcoming: true }), vid(1)], continuation: 'A', chips: [{ title: 'All', token: null, selected: true }], nudge: null },
      'browse:A': { items: [vid(2, { watchedPercent: 95 }), vid(6, { isMembersOnly: true })], continuation: 'B', chips: [], nudge: null },
      'browse:B': { items: [vid(7), vid(8, { durationSec: null })], continuation: 'B2', chips: [], nudge: null },
      'browse:B2': { items: [vid(9)], continuation: 'B', chips: [], nudge: null },
    },
  });
  const feed = new YTI.Feed({ type: 'home', label: 'For you' });
  await feed.start();
  assert.deepEqual(ids(feed), ['video000001']);
  assert.equal(feed.chips.length, 1);
  assert.equal(await feed.loadMore(), 2, 'skips the fully-filtered page A and stops at B');
  assert.deepEqual(ids(feed), ['video000001', 'video000007', 'video000008']);
  assert.equal(await feed.loadMore(), 1);
  assert.equal(await feed.loadMore(), 0, 'a repeated token ends the feed instead of looping');
  assert.equal(feed.exhausted, true);
  assert.deepEqual(requests, ['browse:FEwhat_to_watch', 'browse:A', 'browse:B', 'browse:B2'], 'the looping token is never re-requested');
});

test('feed: uses ytInitialData for the first Home page and insertAt/remove keep ids unique', async () => {
  const { YTI, requests } = feedSandbox({
    initialHome: { items: [vid(1), vid(2), vid(3)], continuation: null, chips: [], nudge: null },
    pages: {},
  });
  const feed = new YTI.Feed({ type: 'home' });
  await feed.start();
  assert.equal(requests.length, 0);
  assert.equal(feed.exhausted, true);
  feed.insertAt(1, vid(3));
  assert.deepEqual(ids(feed), ['video000001', 'video000003', 'video000002']);
  feed.remove('video000001');
  assert.deepEqual(ids(feed), ['video000003', 'video000002']);
});

test('feed: related source uses the digest seed then next continuations; search uses the search endpoint', async () => {
  const { YTI, requests } = feedSandbox({
    pages: {
      'next:R1': { items: [vid(11)], continuation: null, chips: [], nudge: null },
      'search:cats:EgIQAQ==': { items: [vid(21)], continuation: 'S1', chips: [], nudge: null },
      'search:S1': { items: [vid(22)], continuation: null, chips: [], nudge: null },
    },
  });
  const rel = new YTI.Feed({ type: 'related', videoId: 'x', seed: { items: [vid(10)], continuation: 'R1' } });
  await rel.start();
  await rel.loadMore();
  assert.deepEqual(ids(rel), ['video000010', 'video000011']);
  const s = new YTI.Feed({ type: 'search', query: 'cats' });
  await s.start();
  await s.loadMore();
  assert.deepEqual(ids(s), ['video000021', 'video000022']);
  assert.deepEqual(requests, ['next:R1', 'search:cats:EgIQAQ==', 'search:S1']);
});

test('feed: excluded ids (Not interested) never come back', async () => {
  const { YTI } = feedSandbox({
    pages: { 'browse:FEsubscriptions': { items: [vid(1), vid(2)], continuation: null, chips: [], nudge: null } },
  });
  const feed = new YTI.Feed({ type: 'subscriptions' }, { exclude: new Set(['video000001']) });
  await feed.start();
  assert.deepEqual(ids(feed), ['video000002']);
});

test('feed: a failed continuation request stays retryable instead of ending the feed', async () => {
  const { YTI, requests } = feedSandbox({
    pages: {
      'browse:FEwhat_to_watch': { items: [vid(1)], continuation: 'A', chips: [], nudge: null },
      'browse:A': { items: [vid(2)], continuation: 'B', chips: [], nudge: null },
    },
  });
  const feed = new YTI.Feed({ type: 'home' });
  await feed.start();
  const call = YTI.innertube.call;
  YTI.innertube.call = async () => { throw new Error('offline'); };
  await assert.rejects(feed.loadMore(), /offline/);
  assert.equal(feed.exhausted, false);
  YTI.innertube.call = call;
  assert.equal(await feed.loadMore(), 1, 'the same token is requested again once the network is back');
  assert.deepEqual(ids(feed), ['video000001', 'video000002']);
  assert.deepEqual(requests, ['browse:FEwhat_to_watch', 'browse:A']);
});

test('feed: paging asked for while the first page loads does not end the feed', async () => {
  const { YTI, requests } = feedSandbox({
    pages: {
      'browse:FEwhat_to_watch': { items: [vid(1)], continuation: 'A', chips: [], nudge: null },
      'browse:A': { items: [vid(2)], continuation: 'B', chips: [], nudge: null },
      'browse:B': { items: [vid(3)], continuation: null, chips: [], nudge: null },
    },
  });
  const feed = new YTI.Feed({ type: 'home' });
  const starting = feed.start();
  assert.equal(await feed.loadMore(), 0, 'nothing to page yet');
  assert.equal(feed.exhausted, false);
  await starting;
  assert.equal(feed.exhausted, false);
  assert.equal(await feed.loadMore(), 1);
  assert.equal(await feed.loadMore(), 1);
  assert.equal(feed.exhausted, true, 'the last page has no continuation');
  assert.deepEqual(ids(feed), ['video000001', 'video000002', 'video000003']);
  assert.deepEqual(requests, ['browse:FEwhat_to_watch', 'browse:A', 'browse:B']);
});

test('feed: channel pages pass page 1\'s channel to later pages', async () => {
  const { YTI } = feedSandbox({ pages: { 'browse:C1': { items: [vid(2)], continuation: null, chips: [], nudge: null } } });
  const seen = [];
  YTI.parsers = { parseFeed: (json, opts) => { seen.push(opts && opts.pageChannel); return json; } };
  const ch = { id: 'UCLA_DiR1FfKNvjuUpBHmylQ', name: 'NASA', avatar: null, verified: false };
  const feed = new YTI.Feed({ type: 'page', pageType: 'channel', page: { items: [vid(1)], continuation: 'C1', chips: [], nudge: null, pageChannel: ch } });
  await feed.start();
  await feed.loadMore();
  assert.deepEqual(plain(seen), [ch]);
});
