// Tests for extension/src/content/parsers.js — run with: node --test tests/parsers.test.mjs
// The parser is a classic script; it is evaluated with vm (like the browser would) and read from globalThis.YTI.
// Every file in tests/fixtures/ must have an entry in EXPECT below (real logged-out captures, plus the synthetic
// logged-in shapes extra-home-lockups.json / extra-watchlater.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'extension', 'src', 'content', 'parsers.js');
const FIXTURES = join(HERE, 'fixtures');
const SOURCE = readFileSync(SRC, 'utf8');
vm.runInThisContext(SOURCE, { filename: SRC });
const P = globalThis.YTI.parsers;

const cache = new Map();
const raw = (name) => readFileSync(join(FIXTURES, name), 'utf8');
/** A fresh deep copy of a fixture (parsers must never depend on mutation; tests may mutate the copy). */
const load = (name) => {
  if (!cache.has(name)) cache.set(name, raw(name));
  return JSON.parse(cache.get(name));
};

// ---------------------------------------------------------------- contract validators
const ID_RE = /^[\w-]{11}$/;
const HTTPS = /^https:\/\/\S+$/;
const isNullOr = (v, check) => v === null || check(v);
const isStr = (v) => typeof v === 'string';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const keys = (o) => Object.keys(o).sort();

function assertVideoItem(it, where) {
  const at = `${where} ${it && it.id}`;
  assert.deepEqual(keys(it), ['channel', 'durationSec', 'durationText', 'endpoint', 'feedback', 'id', 'inWatchLater', 'isLive',
    'isMembersOnly', 'isUpcoming', 'movingThumb', 'publishedText', 'thumb', 'title', 'viewsText', 'watchedPercent'], at);
  assert.match(it.id, ID_RE, at);
  assert.ok(isStr(it.title), at);
  assert.deepEqual(keys(it.channel), ['avatar', 'id', 'name', 'verified'], at);
  assert.ok(isNullOr(it.channel.id, (v) => /^UC[\w-]{22}$/.test(v)), `${at} channel id ${it.channel.id}`);
  assert.ok(isStr(it.channel.name), at);
  assert.ok(isNullOr(it.channel.avatar, (v) => HTTPS.test(v)), `${at} avatar ${it.channel.avatar}`);
  assert.equal(typeof it.channel.verified, 'boolean', at);
  assert.match(it.thumb, HTTPS, at);
  assert.ok(isNullOr(it.movingThumb, (v) => HTTPS.test(v)), at);
  assert.ok(isNullOr(it.durationText, isStr), at);
  assert.ok(isNullOr(it.durationSec, (v) => Number.isInteger(v) && v >= 0), at);
  assert.equal(it.durationText === null, it.durationSec === null, `${at} duration text/sec pairing`);
  if (it.durationText !== null) assert.equal(P.parseDuration(it.durationText), it.durationSec, at);
  assert.ok(isNullOr(it.viewsText, (v) => isStr(v) && v.trim() === v && v.length > 0), at);
  assert.ok(isNullOr(it.publishedText, (v) => isStr(v) && v.trim() === v && v.length > 0), at);
  for (const k of ['isLive', 'isUpcoming', 'isMembersOnly']) assert.equal(typeof it[k], 'boolean', `${at} ${k}`);
  assert.ok(isNum(it.watchedPercent) && it.watchedPercent >= 0 && it.watchedPercent <= 100, at);
  assert.ok(isNullOr(it.endpoint, (e) => e.watchEndpoint && e.watchEndpoint.videoId === it.id), at);
  if (it.endpoint) {
    for (const k of Object.keys(it.endpoint.watchEndpoint)) assert.ok(['videoId', 'params', 'playerParams', 'startTimeSeconds'].includes(k), `${at} endpoint key ${k}`);
  }
  assert.deepEqual(keys(it.feedback), ['dontRecommend', 'notInterested'], at);
  assert.ok(isNullOr(it.feedback.notInterested, isStr) && isNullOr(it.feedback.dontRecommend, isStr), at);
  assert.ok(it.inWatchLater === null || typeof it.inWatchLater === 'boolean', at);
}

function assertFeedPage(page, where) {
  assert.deepEqual(keys(page), ['chips', 'continuation', 'items', 'nudge', 'pageChannel'], where);
  assert.ok(isNullOr(page.pageChannel, (c) => isStr(c.id) && isStr(c.name)), `${where}: pageChannel`);
  assert.ok(Array.isArray(page.items), where);
  page.items.forEach((it) => assertVideoItem(it, where));
  assert.equal(new Set(page.items.map((it) => it.id)).size, page.items.length, `${where}: ids are unique`);
  assert.ok(isNullOr(page.continuation, (v) => isStr(v) && v.length > 0), where);
  assert.ok(Array.isArray(page.chips), where);
  for (const c of page.chips) {
    assert.deepEqual(keys(c), ['selected', 'title', 'token'], where);
    assert.ok(isStr(c.title) && c.title.length > 0 && typeof c.selected === 'boolean' && isNullOr(c.token, isStr), where);
    assert.ok(c.token || c.selected, `${where}: a chip without token must be the selected one`);
  }
  assert.ok(isNullOr(page.nudge, (n) => isStr(n.title) && n.title && isStr(n.subtitle)), where);
}

function assertWatchDigest(d, where) {
  assert.deepEqual(keys(d), ['channel', 'chapters', 'comments', 'dateText', 'description', 'descriptionRuns', 'durationSec', 'heatmap',
    'isLive', 'like', 'playability', 'related', 'title', 'videoId', 'viewsText'], where);
  assert.ok(isNullOr(d.videoId, (v) => ID_RE.test(v)), where);
  assert.ok(isStr(d.title) && isNullOr(d.viewsText, isStr) && isNullOr(d.dateText, isStr), where);
  assert.deepEqual(keys(d.channel), ['avatar', 'id', 'join', 'name', 'subscribeParams', 'subscribed', 'subscriberText', 'verified'], where);
  assert.equal(typeof d.channel.join, 'boolean', where);
  assert.ok(isNullOr(d.channel.avatar, (v) => HTTPS.test(v)), where);
  assert.ok(d.channel.subscribed === null || typeof d.channel.subscribed === 'boolean', where);
  assert.ok(isNullOr(d.like.status, (s) => ['LIKE', 'DISLIKE', 'INDIFFERENT'].includes(s)) && isNullOr(d.like.countText, isStr), where);
  assert.ok(isStr(d.description), where);
  assert.equal(d.descriptionRuns.map((r) => r.text).join(''), d.description, `${where}: runs rebuild the description`);
  for (const r of d.descriptionRuns) {
    assert.ok(isStr(r.text) && r.text.length > 0, where);
    for (const k of Object.keys(r)) assert.ok(['text', 'seekSec', 'url'].includes(k), `${where} run key ${k}`);
    if ('seekSec' in r) assert.ok(isNum(r.seekSec) && r.seekSec >= 0, where);
    if ('url' in r) assert.match(r.url, /^https?:\/\/\S+$/, where);
  }
  let prev = -1;
  for (const c of d.chapters) {
    assert.deepEqual(keys(c), ['startSec', 'thumb', 'title'], where);
    assert.ok(isNum(c.startSec) && c.startSec > prev, `${where}: chapters sorted`);
    assert.ok(isNullOr(c.thumb, (v) => HTTPS.test(v)), where);
    prev = c.startSec;
  }
  if (d.heatmap) {
    assert.ok(d.heatmap.markers.length > 0 && isNullOr(d.heatmap.peakSec, isNum), where);
    for (const m of d.heatmap.markers) assert.ok(isNum(m.startSec) && isNum(m.durSec) && isNum(m.score), where);
  }
  assert.deepEqual(keys(d.comments), ['countText', 'token'], where);
  assert.deepEqual(keys(d.related), ['continuation', 'items'], where);
  d.related.items.forEach((it) => assertVideoItem(it, `${where} related`));
  assert.deepEqual(keys(d.playability), ['reason', 'status'], where);
  assert.ok(isNullOr(d.durationSec, (v) => Number.isInteger(v) && v > 0) && typeof d.isLive === 'boolean', where);
}

function assertCommentsPage(page, where) {
  assert.deepEqual(keys(page), ['continuation', 'countText', 'items'], where);
  assert.equal(new Set(page.items.map((c) => c.id)).size, page.items.length, `${where}: comment ids are unique`);
  for (const c of page.items) {
    assert.deepEqual(keys(c), ['author', 'authorAvatar', 'authorChannelId', 'id', 'isCreator', 'isVerified', 'likesText', 'pinned',
      'publishedText', 'replyCount', 'text'], where);
    assert.ok(isStr(c.id) && c.id.length > 0 && isStr(c.author) && isStr(c.text), where);
    assert.ok(isNullOr(c.authorAvatar, (v) => HTTPS.test(v)) && isNullOr(c.authorChannelId, (v) => /^UC[\w-]{22}$/.test(v)), where);
    for (const k of ['isCreator', 'isVerified', 'pinned']) assert.equal(typeof c[k], 'boolean', where);
    assert.ok(Number.isInteger(c.replyCount) && c.replyCount >= 0 && isNullOr(c.likesText, isStr) && isNullOr(c.publishedText, isStr), where);
  }
}

/** Ids the feed must never return: Shorts, non-video lockups (mixes/playlists) and ads, unless also listed as a video. */
function forbiddenIds(json) {
  const shorts = new Set(), other = new Set(), videos = new Set();
  const ADS = /^(adSlotRenderer|promotedSparklesWebRenderer|promotedVideoRenderer|compactPromotedVideoRenderer|searchPyvRenderer)$/;
  (function scan(node, inAd) {
    if (Array.isArray(node)) { node.forEach((n) => scan(n, inAd)); return; }
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (!v || typeof v !== 'object') continue;
      if (k === 'reelWatchEndpoint' && v.videoId) shorts.add(v.videoId);
      if (k === 'reelItemRenderer' && v.videoId) shorts.add(v.videoId);
      if (k === 'lockupViewModel') {
        const tapId = v.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.videoId;
        if (v.contentType && v.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') { if (tapId) other.add(tapId); other.add(v.contentId); }
        else if (inAd) other.add(v.contentId);
        else videos.add(v.contentId);
      }
      if (/^(videoRenderer|gridVideoRenderer|compactVideoRenderer|playlistVideoRenderer)$/.test(k) && v.videoId) (inAd ? other : videos).add(v.videoId);
      scan(v, inAd || ADS.test(k));
    }
  })(json, false);
  for (const id of videos) other.delete(id);
  return { shorts, other };
}

function checkFeedFixture(name, json, page) {
  assertFeedPage(page, name);
  const { shorts, other } = forbiddenIds(json);
  for (const it of page.items) {
    assert.ok(!shorts.has(it.id), `${name}: Short ${it.id} must be skipped`);
    assert.ok(!other.has(it.id), `${name}: non-video/ad ${it.id} must be skipped`);
  }
}

const ids = (page) => page.items.map((it) => it.id);
const byId = (page, id) => page.items.find((it) => it.id === id);

// ---------------------------------------------------------------- per-fixture expectations
const EXPECT = {
  'search.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('search.json', json, page);
    assert.equal(page.items.length, 20);
    const first = byId(page, 'VlcI2Vu5uV4');
    assert.equal(first.title, 'Into the Abyss: Creatures of the Midwater (Full Movie)');
    assert.deepEqual(first.channel, {
      id: 'UCG5_BraUMNcluZPZ__oOeKg', name: 'Natural World Facts', verified: true,
      avatar: 'https://yt3.ggpht.com/ytc/AIdro_l7uodbmSa8A9iRBSOLQcvLX8hSmzLFi1aq_drVVZMTcjA=s68-c-k-c0x00ffffff-no-rj',
    });
    assert.match(first.thumb, /^https:\/\/i\.ytimg\.com\/vi\/VlcI2Vu5uV4\/hq720\.jpg\?sqp=-oaymwEcCNAFEJQD/); // the 720px one
    assert.match(first.movingThumb, /an_webp\/VlcI2Vu5uV4\//);
    assert.equal(first.durationText, '1:23:12');
    assert.equal(first.durationSec, 4992);
    assert.equal(first.viewsText, '11M views');
    assert.equal(first.publishedText, '1y ago');
    assert.equal(first.inWatchLater, false);
    assert.equal(first.endpoint.watchEndpoint.playerParams, 'ygUUZG9jdW1lbnRhcnkgZGVlcCBzZWE%3D');
    assert.deepEqual(first.feedback, { notInterested: null, dontRecommend: null }); // logged out: no feedback items
    assert.equal(byId(page, '9FqwhW0B3tY').watchedPercent, 47);
    const fakeLive = byId(page, '_MmPHecEtFM'); // "🔴 LIVE: …" in the title, but a normal upload
    assert.equal(fakeLive.isLive, false);
    assert.equal(fakeLive.durationSec, 4014);
    const collab = byId(page, 'fPzadO3WXdk'); // two channels: first collaborator's id, combined byline
    assert.equal(collab.channel.id, 'UCwmZiChSryoWQCZMIQezgTg');
    assert.equal(collab.channel.name, 'BBC Earth and BBC Studios');
    assert.ok(collab.channel.avatar);
    assert.ok(page.items.every((it) => !it.isLive && !it.isUpcoming && it.durationSec > 0));
    assert.ok(!ids(page).includes('LLXu3xWR6WM'), 'Shorts shelf item');
    assert.equal(page.continuation, json.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[1]
      .continuationItemRenderer.continuationEndpoint.continuationCommand.token);
    assert.deepEqual(page.chips.map((c) => c.title), ['All', 'Shorts', 'Unwatched', 'Videos', 'Recently uploaded', 'Live']);
    assert.deepEqual(page.chips[0], { title: 'All', token: null, selected: true });
    assert.ok(page.chips.slice(1).every((c) => c.token && !c.selected));
    assert.equal(page.nudge, null);
  },

  'search-continuation.json'(json) { // a reloadContinuationItemsCommand response (the "Live" chip)
    const page = P.parseFeed(json);
    checkFeedFixture('search-continuation.json', json, page);
    assert.equal(page.items.length, 20);
    assert.ok(page.items.every((it) => it.isLive && it.durationSec === null && !it.isUpcoming));
    assert.equal(byId(page, 'THnF0IQ8JJM').viewsText, '86 watching');
    assert.equal(byId(page, 'yNbYLPXzW90').watchedPercent, 0, 'live streams carry a 0% resume overlay');
    assert.ok(page.continuation);
    assert.equal(page.chips.find((c) => c.selected).title, 'Live');
  },

  'home-logged-out.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('home-logged-out.json', json, page);
    assert.deepEqual(page, {
      items: [], continuation: null, chips: [], pageChannel: null,
      nudge: { title: 'Try searching to get started', subtitle: "Start watching videos to help us build a feed of videos you'll love." },
    });
  },

  'extra-streams-upcoming-de.json'(json) {
    // Real C-SPAN /streams tab with hl=de: scheduled streams carry only the localized word "Anstehend".
    const page = P.parseFeed(json);
    checkFeedFixture('extra-streams-upcoming-de.json', json, page);
    assert.equal(page.items.length, 30);
    assert.deepEqual(page.items.filter((it) => it.isUpcoming).map((it) => it.id), ['QreQXPsApEE', 'DXiZio2O9RI']);
    assert.ok(page.items.filter((it) => !it.isUpcoming).every((it) => it.durationSec > 0));
  },

  'extra-streams-upcoming-ar.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('extra-streams-upcoming-ar.json', json, page);
    assert.deepEqual(page.items.filter((it) => it.isUpcoming).map((it) => it.id), ['QreQXPsApEE', 'DXiZio2O9RI']);
    assert.ok(page.items.filter((it) => !it.isUpcoming).every((it) => it.durationSec > 0));
  },

  'extra-channel-continuation-nasa.json'(json) {
    // Browse continuations of a channel tab have no channel metadata: the feed passes page 1's channel along.
    const bare = P.parseFeed(json);
    checkFeedFixture('extra-channel-continuation-nasa.json', json, bare);
    assert.equal(bare.items.length, 30);
    assert.ok(bare.items.every((it) => !it.channel.name && !it.channel.id));
    assert.equal(bare.pageChannel, null);
    const nasa = { id: 'UCLA_DiR1FfKNvjuUpBHmylQ', name: 'NASA', avatar: null, verified: false };
    const page = P.parseFeed(json, { pageChannel: nasa });
    assert.ok(page.items.every((it) => it.channel.id === nasa.id && it.channel.name === 'NASA'));
    assert.notEqual(page.items[0].channel, nasa, 'each item gets its own copy');
  },

  'channel-videos.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('channel-videos.json', json, page);
    assert.equal(page.items.length, 30);
    const grid = json.contents.twoColumnBrowseResultsRenderer.tabs.find((t) => t.tabRenderer?.content).tabRenderer.content.richGridRenderer;
    assert.equal(page.continuation, grid.contents.at(-1).continuationItemRenderer.continuationEndpoint.continuationCommand.token,
      "the grid's token, not the header's About-panel token");
    // Channel tabs have no byline: the page's own channel is used.
    assert.ok(page.items.every((it) => it.channel.id === 'UCG5_BraUMNcluZPZ__oOeKg' && it.channel.name === 'Natural World Facts'));
    assert.match(page.items[0].channel.avatar, /=s176-/);
    const first = page.items[0];
    assert.equal(first.id, '2pTGdH0A4Qs');
    assert.equal(first.viewsText, '674K');
    assert.equal(first.publishedText, '2mo ago');
    assert.equal(first.durationSec, 4366);
    assert.equal(first.inWatchLater, false);
    const members = page.items.filter((it) => it.isMembersOnly);
    assert.ok(members.length >= 1);
    const membersOnly = byId(page, grid.contents[4].richItemRenderer.content.lockupViewModel.contentId);
    assert.equal(membersOnly.isMembersOnly, true);
    assert.equal(membersOnly.viewsText, null);
    assert.equal(membersOnly.publishedText, '2y ago');
    assert.ok(page.items.every((it) => it.durationSec > 0 && it.publishedText));
    // The sort drop-down ("Latest") is not a chip; the two filter chips are.
    assert.deepEqual(page.chips.map((c) => [c.title, !!c.token, c.selected]), [['Members only', true, false], ['Public', true, false]]);
    assert.equal(page.pageChannel.id, 'UCG5_BraUMNcluZPZ__oOeKg');
  },

  'channel-videos-continuation.json'(json) { // an "About" panel continuation: no videos at all
    const page = P.parseFeed(json);
    checkFeedFixture('channel-videos-continuation.json', json, page);
    assert.deepEqual(page, { items: [], continuation: null, chips: [], nudge: null, pageChannel: null });
  },

  'next-chapters-heatmap.json'(json) {
    const player = load('player.json');
    const d = P.parseWatch(json, player);
    assertWatchDigest(d, 'next-chapters-heatmap.json');
    assert.equal(d.videoId, 'VlcI2Vu5uV4');
    assert.equal(d.title, 'Into the Abyss: Creatures of the Midwater (Full Movie)');
    assert.equal(d.viewsText, '11,695,632 views');
    assert.equal(d.dateText, 'Dec 6, 2024');
    assert.deepEqual(d.channel, {
      id: 'UCG5_BraUMNcluZPZ__oOeKg', name: 'Natural World Facts',
      avatar: 'https://yt3.ggpht.com/ytc/AIdro_l7uodbmSa8A9iRBSOLQcvLX8hSmzLFi1aq_drVVZMTcjA=s88-c-k-c0x00ffffff-no-rj',
      subscriberText: '1.07M subscribers', verified: true, subscribed: false, subscribeParams: 'EgIIAxgAIgtWbGNJMlZ1NXVWNA%3D%3D',
      join: true,   // the channel offers memberships (its Join button)
    });
    assert.deepEqual(d.like, { status: 'INDIFFERENT', countText: '102K' });
    assert.ok(d.description.startsWith('The Deep Sea Midwater | Worlds of the Deep'));
    const seeks = d.descriptionRuns.filter((r) => 'seekSec' in r);
    assert.ok(seeks.length >= 23);
    assert.deepEqual(seeks.slice(0, 3), [{ text: '00:00:00', seekSec: 0 }, { text: '00:03:40', seekSec: 220 }, { text: '00:04:54', seekSec: 294 }]);
    assert.ok(d.descriptionRuns.some((r) => r.url === 'https://www.patreon.com/naturalworldfacts'), 'redirect links are unwrapped');
    assert.ok(d.descriptionRuns.every((r) => !r.url || !/youtube\.com\/redirect/.test(r.url)));
    assert.equal(d.chapters.length, 23);
    assert.deepEqual(d.chapters.slice(0, 2).map((c) => [c.title, c.startSec]), [['Introduction to The Deep Sea', 0], ['Prologue: Remotely Operated Vehicles', 220]]);
    assert.ok(d.chapters.every((c) => c.title && c.thumb));
    assert.equal(d.heatmap.markers.length, 100);
    assert.ok(Math.abs(d.heatmap.peakSec - 798.72) < 0.01);
    assert.deepEqual(d.heatmap.markers[0], { startSec: 0, durSec: 49.92, score: 1 });
    const section = json.contents.twoColumnWatchNextResults.results.results.contents.find((c) => c.itemSectionRenderer).itemSectionRenderer;
    assert.equal(d.comments.token, section.contents[0].continuationItemRenderer.continuationEndpoint.continuationCommand.token);
    assert.equal(d.comments.countText, '2.7K');
    assert.equal(d.related.items.length, 20);
    assert.ok(d.related.continuation);
    assert.deepEqual(d.playability, { status: 'UNPLAYABLE', reason: 'Video unavailable' });
    assert.equal(d.durationSec, 4992);
    assert.equal(d.isLive, false);
    // Without the player the duration still comes from the heatmap.
    assert.equal(P.parseWatch(json).durationSec, 4992);
    // parseFeed on a watch response is the related list; comments never leak into it.
    const page = P.parseFeed(json);
    checkFeedFixture('next-chapters-heatmap.json', json, page);
    assert.deepEqual(page, P.parseFeed(json, { scope: 'related' }));
    assert.deepEqual(ids(page), ids({ items: d.related.items }));
    assert.equal(page.continuation, d.related.continuation);
    assert.notEqual(page.continuation, d.comments.token);
    assert.equal(byId(page, 'o_Zs8UdCArM').channel.verified, true);
    assert.equal(byId(page, 'o_Zs8UdCArM').viewsText, '6.8M');
    assert.deepEqual(P.parseComments(json), { items: [], continuation: null, countText: null });
  },

  'next-music.json'(json) {
    const d = P.parseWatch(json);
    assertWatchDigest(d, 'next-music.json');
    assert.equal(d.videoId, 'dQw4w9WgXcQ');
    assert.deepEqual(d.chapters, []);
    assert.equal(d.heatmap.markers.length, 100);
    assert.ok(Math.abs(d.heatmap.peakSec - 2.14) < 0.001, "YouTube's own Most-replayed label wins");
    assert.deepEqual(d.like, { status: 'INDIFFERENT', countText: '19M' });
    assert.equal(d.durationSec, 214);
    assert.ok(d.descriptionRuns.some((r) => r.url === 'https://www.youtube.com/hashtag/rickastleynever' && r.text === '#RickAstleyNever'));
    assert.ok(d.descriptionRuns.some((r) => r.text === 'https://linktr.ee/rickastleynever' && r.url === 'https://linktr.ee/rickastleynever'));
    assert.ok([...d.description].some((ch) => ch.codePointAt(0) > 0xffff), 'emoji before the links: indexes are UTF-16');
    assert.equal(d.related.items.length, 20);
    const live = d.related.items.filter((it) => it.isLive);
    assert.ok(live.length >= 1 && live.every((it) => it.durationSec === null && /watching/.test(it.viewsText)));
    checkFeedFixture('next-music.json', json, P.parseFeed(json));
  },

  'next-comments.json'(json) {
    const page = P.parseComments(json);
    assertCommentsPage(page, 'next-comments.json');
    assert.equal(page.items.length, 20);
    assert.equal(page.countText, '2,770 Comments');
    const body = json.onResponseReceivedEndpoints.find((e) => e.reloadContinuationItemsCommand.slot === 'RELOAD_CONTINUATION_SLOT_BODY')
      .reloadContinuationItemsCommand.continuationItems;
    assert.equal(page.continuation, body.at(-1).continuationItemRenderer.continuationEndpoint.continuationCommand.token, 'page token, not a replies token');
    assert.deepEqual(page.items[0], {
      id: 'UgxmFXGG_kKIZ98K_zt4AaABAg', author: '@NaturalWorldFacts',
      authorAvatar: 'https://yt3.ggpht.com/ytc/AIdro_l7uodbmSa8A9iRBSOLQcvLX8hSmzLFi1aq_drVVZMTcjA=s88-c-k-c0x00ffffff-no-rj',
      authorChannelId: 'UCG5_BraUMNcluZPZ__oOeKg', isCreator: true, isVerified: true, pinned: true,
      text: page.items[0].text, publishedText: '1 year ago (edited)', likesText: '163', replyCount: 14,
    });
    assert.ok(page.items[0].text.startsWith('Check out my BRAND NEW Deep Sea film here'));
    assert.ok(page.items.slice(1).every((c) => !c.pinned && c.author.startsWith('@') && c.text.length > 0));
    assert.ok(page.items.some((c) => c.likesText && /K$/.test(c.likesText)));
    // Not a feed: no items and, above all, no comment token as a feed continuation.
    assert.deepEqual(P.parseFeed(json), { items: [], continuation: null, chips: [], nudge: null, pageChannel: null });
  },

  'next-related-continuation.json'(json) {
    const page = P.parseFeed(json, { scope: 'related' });
    checkFeedFixture('next-related-continuation.json', json, page);
    assert.equal(page.items.length, 20);
    assert.ok(page.continuation);
    assert.deepEqual(P.parseFeed(json), page);
    assert.ok(page.items.every((it) => it.title && it.channel.name && it.channel.id && it.channel.avatar && it.viewsText));
    const live = page.items.filter((it) => it.isLive);
    assert.ok(live.length >= 1 && live.every((it) => it.durationSec === null && /watching$/.test(it.viewsText)));
    assert.ok(page.items.filter((it) => !it.isLive).every((it) => it.durationSec > 0 && it.publishedText));
  },

  'player.json'(json) {
    const d = P.parseWatch(null, json);
    assertWatchDigest(d, 'player.json');
    assert.equal(d.videoId, 'VlcI2Vu5uV4');
    assert.equal(d.title, 'Into the Abyss: Creatures of the Midwater (Full Movie)');
    assert.deepEqual(d.playability, { status: 'UNPLAYABLE', reason: 'Video unavailable' });
    assert.equal(d.durationSec, 4992);
    assert.equal(d.channel.id, 'UCG5_BraUMNcluZPZ__oOeKg');
    assert.deepEqual(P.parseFeed(json), { items: [], continuation: null, chips: [], nudge: null, pageChannel: null });
  },

  'ytcfg-sample.json'(json) {
    assert.deepEqual(P.parseFeed(json), { items: [], continuation: null, chips: [], nudge: null, pageChannel: null });
    assertWatchDigest(P.parseWatch(json), 'ytcfg-sample.json');
    assert.deepEqual(P.parseComments(json), { items: [], continuation: null, countText: null });
  },

  // ---------------------------------------------- extra real captures (logged out, Nov 2026)
  'extra-search-live-news.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('extra-search-live-news.json', json, page);
    assert.ok(page.items.length >= 15);
    const live = page.items.filter((it) => it.isLive), vod = page.items.filter((it) => !it.isLive);
    assert.ok(live.length >= 3 && vod.length >= 3, 'a mix of live streams and uploads');
    assert.ok(live.every((it) => it.durationSec === null && /watching/.test(it.viewsText)));
    assert.ok(vod.every((it) => it.durationSec > 0));
    assert.ok(page.continuation);
  },

  'extra-search-long.json'(json) { // params EgQQARgC: videos longer than 20 minutes
    const page = P.parseFeed(json);
    checkFeedFixture('extra-search-long.json', json, page);
    assert.equal(page.items.length, 20);
    assert.ok(page.items.every((it) => it.durationSec >= 20 * 60));
    assert.ok(page.continuation);
    assert.equal(page.chips.length, 6);
  },

  'extra-search-long-continuation.json'(json) { // appendContinuationItemsAction (search-feed)
    const page = P.parseFeed(json);
    checkFeedFixture('extra-search-long-continuation.json', json, page);
    assert.equal(page.items.length, 15);
    assert.ok(page.items.every((it) => it.durationSec >= 20 * 60 && it.viewsText && it.publishedText));
    assert.ok(page.continuation);
    const first = P.parseFeed(load('extra-search-long.json'));
    assert.notEqual(page.continuation, first.continuation);
  },

  'extra-next-live.json'(json) {
    const d = P.parseWatch(json);
    assertWatchDigest(d, 'extra-next-live.json');
    assert.equal(d.videoId, 'KQhNZQ_Uag8');
    assert.equal(d.isLive, true);
    assert.match(d.viewsText, /watching now$/);
    assert.match(d.dateText, /^Started streaming/);
    assert.equal(d.durationSec, null);
    assert.equal(d.heatmap, null);
    assert.deepEqual(d.chapters, []);
    assert.deepEqual(d.comments, { token: null, countText: null }, 'live chat instead of comments');
    assert.equal(d.related.items.length, 20, 'related lockups directly under secondaryResults');
    assert.ok(d.related.continuation);
    const live = d.related.items.filter((it) => it.isLive);
    assert.ok(live.length >= 2);
    assert.ok(live.every((it) => it.durationSec === null && /watching$/.test(it.viewsText) && it.publishedText === null));
    assert.ok(d.related.items.filter((it) => !it.isLive).every((it) => it.durationSec > 0 && it.viewsText && it.publishedText));
    checkFeedFixture('extra-next-live.json', json, P.parseFeed(json));
  },

  'extra-next-auto-chapters.json'(json) {
    const d = P.parseWatch(json);
    assertWatchDigest(d, 'extra-next-auto-chapters.json');
    assert.deepEqual(d.chapters.map((c) => [c.title, c.startSec]), [['Intro', 0], ['Timing Ratios', 16], ['Upgrade Rice', 158], ['Rice Cooker', 223]]);
    assert.equal(d.heatmap.markers.length, 100);
    assert.ok(Math.abs(d.heatmap.peakSec - 71.24) < 0.001);
    assert.equal(d.durationSec, 274);
    assert.ok(d.comments.token && d.comments.countText);
    assert.equal(d.related.items.length, 20);
    // Collaboration lockups: combined byline, first collaborator's channel.
    const collab = d.related.items.find((it) => / and /.test(it.channel.name));
    assert.ok(collab && collab.channel.id && collab.channel.avatar);
    checkFeedFixture('extra-next-auto-chapters.json', json, P.parseFeed(json));
  },

  'extra-next-no-chapters.json'(json) {
    const d = P.parseWatch(json);
    assertWatchDigest(d, 'extra-next-no-chapters.json');
    assert.equal(d.videoId, 'Jf75I9LKhvg');
    assert.deepEqual(d.chapters, []);
    assert.ok(d.heatmap && Math.abs(d.heatmap.peakSec - 80.37) < 0.001);
    assert.equal(d.durationSec, 141);
    assert.ok(d.descriptionRuns.some((r) => r.url === 'http://www.instagram.com/gordongram'), 'http targets keep their scheme');
    checkFeedFixture('extra-next-no-chapters.json', json, P.parseFeed(json));
  },

  'extra-comments-more.json'(json) { // the "load more" page (appendContinuationItemsAction)
    const page = P.parseComments(json);
    assertCommentsPage(page, 'extra-comments-more.json');
    assert.equal(page.items.length, 20);
    assert.equal(page.countText, null);
    assert.ok(page.continuation);
    assert.notEqual(page.continuation, P.parseComments(load('next-comments.json')).continuation);
    const firstPage = new Set(ids(P.parseComments(load('next-comments.json'))));
    assert.ok(page.items.every((c) => !firstPage.has(c.id)));
    assert.ok(page.items.some((c) => c.likesText === null), 'comments without likes');
    assert.ok(page.items.every((c) => c.author.startsWith('@') && c.text && c.authorChannelId && c.authorAvatar && c.publishedText));
    assert.deepEqual(P.parseFeed(json), { items: [], continuation: null, chips: [], nudge: null, pageChannel: null });
  },

  'extra-playlist.json'(json) { // a public playlist page (ytInitialData): lockups + continuationItemViewModel
    const page = P.parseFeed(json);
    checkFeedFixture('extra-playlist.json', json, page);
    assert.equal(page.items.length, 76);
    const civm = json.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0]
      .itemSectionRenderer.contents.at(-1).continuationItemViewModel;
    assert.equal(page.continuation, civm.continuationCommand.innertubeCommand.continuationCommand.token);
    assert.ok(page.items.every((it) => it.channel.name && it.channel.id && it.durationSec > 0 && it.viewsText && it.publishedText));
    assert.ok(page.items.every((it) => it.inWatchLater === false && it.endpoint.watchEndpoint.params));
  },

  'extra-playlist-continuation.json'(json) { // its last page: no further continuation
    const page = P.parseFeed(json);
    checkFeedFixture('extra-playlist-continuation.json', json, page);
    assert.equal(page.items.length, 39);
    assert.equal(page.continuation, null);
    const first = new Set(ids(P.parseFeed(load('extra-playlist.json'))));
    assert.ok(page.items.every((it) => !first.has(it.id)));
  },

  'extra-empty-continuation.json'(json) { // an empty continuation response
    assert.deepEqual(P.parseFeed(json), { items: [], continuation: null, chips: [], nudge: null, pageChannel: null });
    assert.deepEqual(P.parseComments(json), { items: [], continuation: null, countText: null });
  },

  'extra-subscriptions-logged-out.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('extra-subscriptions-logged-out.json', json, page);
    assert.deepEqual(page, {
      items: [], continuation: null, chips: [], pageChannel: null,
      nudge: { title: 'Don’t miss new videos', subtitle: 'Sign in to see updates from your favorite YouTube channels' },
    });
  },

  'extra-watchlater-logged-out.json'(json) {
    assert.deepEqual(P.parseFeed(json), { items: [], continuation: null, chips: [], nudge: null, pageChannel: null });
  },

  // ---------------------------------------------- synthetic logged-in shapes (see the fixture for the cases)
  'extra-home-lockups.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('extra-home-lockups.json', json, page);
    assert.deepEqual(ids(page), ['k3Lm9QpZx1A', 'Vt7Rw2YhPq8', 'Lv4NwsStr3m', 'Mb0nly5Vid7', 'Wd9FullyW4t', 'Up7c0m1ngPr',
      'Cl4ss1cVid0', 'Brk1ngNews1', 'Dmg4gedV1d0']);
    for (const skipped of ['Mx1xV1de0Ab', 'AdV1d3oXyz0', 'Sh0rtVid001', 'Sh0rtVid002', 'Sh0rtVid003', 'Sh0rtVid004']) assert.ok(!ids(page).includes(skipped), skipped);
    assert.equal(page.continuation, 'HOME_CONT_TOKEN_1', "the grid's token, not the nested shelf's");
    assert.deepEqual(page.chips.map((c) => c.title), ['All', 'Music', 'Podcasts', 'Live', 'Oceans', 'Recently uploaded', 'New to you']);
    assert.deepEqual(page.chips[0], { title: 'All', token: 'CHIP_ALL', selected: true });
    assert.deepEqual(page.chips[1], { title: 'Music', token: 'CHIP_MUSIC', selected: false });

    const a = byId(page, 'k3Lm9QpZx1A');
    assert.deepEqual(a.channel, { id: 'UCq8nQwYg6CHB1Hc3tO2bWkA', name: 'Ocean Atlas', avatar: 'https://yt3.ggpht.com/ytc/AIdro_q8nQwYg6CHB1=s68-c-k-c0x00ffffff-no-rj', verified: true });
    assert.deepEqual([a.durationText, a.durationSec, a.viewsText, a.publishedText], ['18:42', 1122, '1.2M views', '3 days ago']);
    assert.deepEqual(a.feedback, { notInterested: 'NI_TOKEN_A', dontRecommend: 'DR_TOKEN_A' });
    assert.equal(a.inWatchLater, false);
    assert.match(a.thumb, /hq720\.jpg\?sqp=-oaymwEcCNAFEJQD/);
    assert.match(a.movingThumb, /an_webp/);

    const b = byId(page, 'Vt7Rw2YhPq8');
    assert.equal(b.watchedPercent, 35);
    assert.equal(b.endpoint.watchEndpoint.startTimeSeconds, 1260);
    assert.equal(b.inWatchLater, true);
    assert.deepEqual(b.feedback, { notInterested: 'NI_TOKEN_B', dontRecommend: 'DR_TOKEN_B' }, 'wrapped command; the "Tell us why" token is ignored');

    const c = byId(page, 'Lv4NwsStr3m');
    assert.deepEqual([c.isLive, c.durationSec, c.viewsText, c.publishedText], [true, null, '12K watching', null]);

    const d = byId(page, 'Mb0nly5Vid7');
    assert.deepEqual([d.isMembersOnly, d.durationText, d.durationSec], [true, '25:10', 1510], 'duration from thumbnailOverlayBadgeViewModel');

    const e = byId(page, 'Wd9FullyW4t');
    assert.equal(e.watchedPercent, 100);
    assert.deepEqual(e.feedback, { notInterested: 'NI_TOKEN_E', dontRecommend: null }, 'older NOT_INTERESTED icon name');

    const f = byId(page, 'Up7c0m1ngPr');
    assert.deepEqual([f.isUpcoming, f.isLive, f.durationSec], [true, false, null]);

    const j = byId(page, 'Cl4ss1cVid0');
    assert.deepEqual(j.feedback, { notInterested: 'NI_TOKEN_J', dontRecommend: 'DR_TOKEN_J' });
    assert.deepEqual([j.watchedPercent, j.inWatchLater, j.viewsText, j.durationSec], [62, true, '845K views', 598]);
    assert.deepEqual(j.channel, { id: 'UCz4Tn1vX0bL7mPq2sR9wK3e', name: 'Tinker Lab', avatar: 'https://yt3.ggpht.com/ytc/AIdro_tinker=s68-c-k-c0x00ffffff-no-rj', verified: true });
    assert.deepEqual(j.endpoint, { watchEndpoint: { videoId: 'Cl4ss1cVid0', startTimeSeconds: 371 } });

    const dmg = byId(page, 'Dmg4gedV1d0');
    assert.equal(dmg.title, 'Damaged but playable');
    assert.equal(dmg.thumb, 'https://i.ytimg.com/vi/Dmg4gedV1d0/hqdefault.jpg');
  },

  'extra-watchlater.json'(json) {
    const page = P.parseFeed(json);
    checkFeedFixture('extra-watchlater.json', json, page);
    assert.deepEqual(ids(page), ['Wl1V1de0000', 'Wl2Resume00', 'Wl4LiveNow0', 'Wl5Upc0m1ng', 'Wl8Fin1sh3d'], 'private, deleted and Shorts entries are dropped');
    assert.equal(page.continuation, 'WL_CONT_TOKEN_1');
    assert.ok(page.items.every((it) => it.inWatchLater === true && it.channel.id && it.channel.name));
    const first = page.items[0];
    assert.deepEqual([first.durationText, first.durationSec, first.viewsText, first.publishedText], ['12:34', 754, '1.2M views', '3 years ago']);
    assert.equal(first.thumb, 'https://i.ytimg.com/vi/Wl1V1de0000/hqdefault.jpg', 'small sources fall back to hqdefault');
    assert.deepEqual(first.endpoint, { watchEndpoint: { videoId: 'Wl1V1de0000', params: 'OAI%3D', playerParams: 'iAQB' } });
    assert.deepEqual([page.items[1].watchedPercent, page.items[1].endpoint.watchEndpoint.startTimeSeconds], [40, 300]);
    assert.deepEqual([page.items[2].isLive, page.items[2].viewsText, page.items[2].durationSec], [true, '2.1K watching', null]);
    assert.equal(page.items[3].isUpcoming, true);
    assert.equal(page.items[4].watchedPercent, 100);
  },
};

// ---------------------------------------------------------------- tests
test('every fixture has specific expectations', () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.json')).sort();
  assert.deepEqual(files.filter((f) => !EXPECT[f]), [], 'add an EXPECT entry for new fixtures');
  assert.deepEqual(Object.keys(EXPECT).filter((f) => !files.includes(f)).sort(), [], 'EXPECT lists a missing fixture');
});

for (const file of readdirSync(FIXTURES).filter((f) => f.endsWith('.json')).sort()) {
  test(`fixture ${file}`, () => {
    const json = load(file);
    // Generic: all three parsers accept any fixture and return contract-shaped data.
    assertFeedPage(P.parseFeed(json), `${file} parseFeed`);
    assertFeedPage(P.parseFeed(json, { scope: 'related' }), `${file} parseFeed related`);
    assertWatchDigest(P.parseWatch(json), `${file} parseWatch`);
    assertCommentsPage(P.parseComments(json), `${file} parseComments`);
    assert.equal(JSON.stringify(json), JSON.stringify(load(file)), 'the parsers never mutate their input');
    EXPECT[file](load(file));
  });
}

test('helpers: textOf', () => {
  assert.equal(P.textOf({ simpleText: 'a' }), 'a');
  assert.equal(P.textOf({ runs: [{ text: 'a' }, { text: 'b', bold: true }, null, {}] }), 'ab');
  assert.equal(P.textOf({ content: 'attributed' }), 'attributed');
  assert.equal(P.textOf({ text: { content: 'nested' } }), 'nested');
  assert.equal(P.textOf('plain'), 'plain');
  assert.equal(P.textOf([{ text: 'x' }, { text: 'y' }]), 'xy');
  for (const v of [null, undefined, {}, { runs: 5 }, true]) assert.equal(P.textOf(v), '');
  assert.equal(P.textOf(42), '42');
});

test('helpers: parseDuration and parseTimestamp', () => {
  assert.equal(P.parseDuration('1:02:03'), 3723);
  assert.equal(P.parseDuration('12:34'), 754);
  assert.equal(P.parseDuration('0:45'), 45);
  assert.equal(P.parseDuration(' 100:00:00 '), 360000);
  assert.equal(P.parseDuration(90), 90);
  // id, da, fi, sr and si write durations with periods
  assert.equal(P.parseDuration('42.22'), 2542);
  assert.equal(P.parseDuration('1.24.10'), 5050);
  for (const bad of ['LIVE', 'UPCOMING', 'SHORTS', '', '1:2', '12', '1:02:03:04', '4.5', '1.234', '1:24.10', '12:75', null, undefined, {}, -5, NaN]) assert.equal(P.parseDuration(bad), null, String(bad));
  assert.equal(P.parseTimestamp('12:34'), 754);
  assert.equal(P.parseTimestamp('1:02:03'), 3723);
  assert.equal(P.parseTimestamp('00:03:40'), 220);
  assert.equal(P.parseTimestamp(' 9:59 '), 599);
  for (const bad of ['1:75', 'abc', '', ':12', '1::2', '754', '1:2', '1234:00', null, undefined]) assert.equal(P.parseTimestamp(bad), null, String(bad));
});

test('helpers: pickThumb and pickAvatar', () => {
  const t = (w, name = `w${w}`) => ({ url: `https://i.ytimg.com/vi/x/${name}.jpg`, width: w, height: Math.round(w * 0.56) });
  assert.equal(P.pickThumb([t(168), t(336), t(720), t(1920)]), 'https://i.ytimg.com/vi/x/w720.jpg', 'largest up to 1280');
  assert.equal(P.pickThumb([t(1280), t(1920)]), 'https://i.ytimg.com/vi/x/w1280.jpg');
  assert.equal(P.pickThumb([t(2560), t(1920)]), 'https://i.ytimg.com/vi/x/w1920.jpg', 'all too big: the narrowest');
  assert.equal(P.pickThumb([t(168), t(336)]), null, 'below minWidth (480) → null so callers can fall back');
  assert.equal(P.pickThumb([t(168), t(336)], 0), 'https://i.ytimg.com/vi/x/w336.jpg');
  assert.equal(P.pickThumb({ thumbnails: [t(640)] }), 'https://i.ytimg.com/vi/x/w640.jpg');
  assert.equal(P.pickThumb({ sources: [t(640)] }), 'https://i.ytimg.com/vi/x/w640.jpg');
  assert.equal(P.pickThumb({ image: { sources: [t(640)] } }), 'https://i.ytimg.com/vi/x/w640.jpg');
  assert.equal(P.pickThumb([{ url: '//i.ytimg.com/vi/x/a.jpg' }]), 'https://i.ytimg.com/vi/x/a.jpg', 'protocol-relative → https');
  assert.equal(P.pickThumb([{ url: 'http://i.ytimg.com/vi/x/a.jpg', width: 640 }]), 'https://i.ytimg.com/vi/x/a.jpg');
  for (const bad of [null, undefined, [], {}, 'x', [{ url: 'data:image/png;base64,AAA', width: 999 }], [{ width: 640 }]]) assert.equal(P.pickThumb(bad), null);
  const a = (s, w) => ({ url: `https://yt3.ggpht.com/abc=s${s}-c-k-c0x00ffffff-no-rj`, ...(w ? { width: w, height: w } : {}) });
  assert.equal(P.pickAvatar([a(48, 48), a(88, 88), a(176, 176)]), 'https://yt3.ggpht.com/abc=s88-c-k-c0x00ffffff-no-rj');
  assert.equal(P.pickAvatar([a(48, 48)]), 'https://yt3.ggpht.com/abc=s48-c-k-c0x00ffffff-no-rj', 'nothing ≥ 68: the largest');
  assert.equal(P.pickAvatar([a(68), a(88)]), 'https://yt3.ggpht.com/abc=s68-c-k-c0x00ffffff-no-rj', 'size from the URL');
  assert.equal(P.pickAvatar([a(900, 900)]), 'https://yt3.ggpht.com/abc=s176-c-k-c0x00ffffff-no-rj', 'huge avatars are resized');
  assert.equal(P.pickAvatar(null), null);
});

test('helpers: parseCount and realUrl', () => {
  assert.equal(P.parseCount('14'), 14);
  assert.equal(P.parseCount('1,234'), 1234);
  assert.equal(P.parseCount('1.2K'), 1200);
  assert.equal(P.parseCount('3M'), 3000000);
  assert.equal(P.parseCount(''), 0);
  assert.equal(P.parseCount(undefined), 0);
  assert.equal(P.realUrl('https://www.youtube.com/redirect?event=video_description&redir_token=x&q=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1'), 'https://example.com/a?b=1');
  assert.equal(P.realUrl('/@handle'), 'https://www.youtube.com/@handle');
  assert.equal(P.realUrl('javascript:alert(1)'), null);
  assert.equal(P.realUrl('https://www.youtube.com/redirect?q=javascript%3Aalert(1)'), null);
});

test('parseWatch: logged-in states from entities, inline fallbacks', () => {
  const json = load('next-chapters-heatmap.json');
  for (const m of json.frameworkUpdates.entityBatchUpdate.mutations) {
    if (m.payload?.likeStatusEntity) m.payload.likeStatusEntity.likeStatus = 'LIKE';
    if (m.payload?.subscriptionStateEntity) m.payload.subscriptionStateEntity.subscribed = true;
  }
  const d = P.parseWatch(json);
  assert.deepEqual(d.like, { status: 'LIKE', countText: '102K' });
  assert.equal(d.channel.subscribed, true);

  const bare = load('next-chapters-heatmap.json');
  delete bare.frameworkUpdates;
  const b = P.parseWatch(bare);
  assert.deepEqual(b.like, { status: 'INDIFFERENT', countText: '102K' }, 'inline likeStatusEntity');
  assert.equal(b.channel.subscribed, false, 'subscribeButtonRenderer.subscribed');
  assert.equal(b.heatmap, null);
  assert.equal(b.durationSec, null);
});

test('parseWatch: chapters from the engagement panel when the player bar has none', () => {
  const json = load('next-chapters-heatmap.json');
  json.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer = {};
  const d = P.parseWatch(json);
  assert.equal(d.chapters.length, 23);
  assert.deepEqual(d.chapters.slice(0, 2).map((c) => [c.title, c.startSec]), [['Introduction to The Deep Sea', 0], ['Prologue: Remotely Operated Vehicles', 220]]);
  const auto = load('extra-next-auto-chapters.json');
  auto.playerOverlays = null;
  assert.deepEqual(P.parseWatch(auto).chapters.map((c) => c.title), ['Intro', 'Timing Ratios', 'Upgrade Rice', 'Rice Cooker'], 'the info item is ignored');
});

test('parseWatch: heatmap peak without YouTube\'s label skips the first 5%', () => {
  const json = load('next-chapters-heatmap.json');
  const entity = json.frameworkUpdates.entityBatchUpdate.mutations.find((m) => m.payload?.macroMarkersListEntity).payload.macroMarkersListEntity;
  delete entity.markersList.markersDecoration;
  assert.ok(Math.abs(P.parseWatch(json).heatmap.peakSec - 798.72) < 0.01, 'marker 0 has score 1 but lies in the first 5%');
  entity.externalVideoId = 'aaaaaaaaaaa';
  assert.equal(P.parseWatch(json).heatmap, null, "another video's heatmap is ignored");
});

test('parseWatch: description runs (command runs, plain-text fallback, structured panel)', () => {
  const json = load('next-music.json');
  const sec = json.contents.twoColumnWatchNextResults.results.results.contents.find((c) => c.videoSecondaryInfoRenderer).videoSecondaryInfoRenderer;
  const original = P.parseWatch(load('next-music.json'));
  const content = 'Watch 1:30 or this, see #tag and site. Self 0:00 x';
  const run = (text, innertubeCommand) => ({ startIndex: content.indexOf(text), length: text.length, onTap: { innertubeCommand } });
  sec.attributedDescription = { content, commandRuns: [
    run('site', { urlEndpoint: { url: 'https://www.youtube.com/redirect?event=video_description&q=https%3A%2F%2Fexample.org' } }),
    run('1:30', { watchEndpoint: { videoId: 'dQw4w9WgXcQ', startTimeSeconds: 90 } }),
    run('this', { watchEndpoint: { videoId: 'VlcI2Vu5uV4', startTimeSeconds: 5 } }),
    run('#tag', { commandMetadata: { webCommandMetadata: { url: '/hashtag/tag' } }, browseEndpoint: { browseId: 'FEhashtag' } }),
    { length: 4, onTap: { innertubeCommand: { signalAction: {} } } }, // missing startIndex (= 0) and an unknown command: plain text
    run('0:00', { watchEndpoint: { videoId: 'dQw4w9WgXcQ', continuePlayback: true } }),
  ] };
  assert.deepEqual(P.parseWatch(json).descriptionRuns, [
    { text: 'Watch ' }, { text: '1:30', seekSec: 90 }, { text: ' or ' }, { text: 'this', url: 'https://www.youtube.com/watch?v=VlcI2Vu5uV4&t=5s' },
    { text: ', see ' }, { text: '#tag', url: 'https://www.youtube.com/hashtag/tag' }, { text: ' and ' }, { text: 'site', url: 'https://example.org/' },
    { text: '. Self ' }, { text: '0:00', seekSec: 0 }, { text: ' x' },
  ]);

  sec.attributedDescription = { content: 'Intro 0:00\nPart two 3:20 and https://example.com/a_b). Not a time: 99:99 or 12:345. Too late 1:02:03' };
  const d = P.parseWatch(json);
  assert.equal(d.durationSec, 214);
  assert.deepEqual(d.descriptionRuns.filter((r) => r.url || 'seekSec' in r), [
    { text: '0:00', seekSec: 0 }, { text: '3:20', seekSec: 200 }, { text: 'https://example.com/a_b', url: 'https://example.com/a_b' },
  ], 'no command runs: regex fallback; trailing punctuation is not part of a URL; timestamps past the video (214 s) are not links');

  delete sec.attributedDescription;
  const p = P.parseWatch(json);
  assert.equal(p.description, original.description, 'falls back to the structured-description panel');
  assert.deepEqual(p.descriptionRuns, original.descriptionRuns);
  json.engagementPanels = [];
  assert.deepEqual([P.parseWatch(json).description, P.parseWatch(json).descriptionRuns], ['', []]);
});

test('parseComments: legacy commentRenderer threads and replies', () => {
  const json = { onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { targetId: 'comments-section', continuationItems: [
    { commentThreadRenderer: { comment: { commentRenderer: {
      commentId: 'UgzLegacy0001', authorText: { simpleText: '@old' }, authorThumbnail: { thumbnails: [{ url: '//yt3.ggpht.com/x=s48-c', width: 48 }, { url: '//yt3.ggpht.com/x=s88-c', width: 88 }] },
      authorEndpoint: { browseEndpoint: { browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' } }, contentText: { runs: [{ text: 'Hello ' }, { text: 'world' }] },
      publishedTimeText: { runs: [{ text: '2 years ago' }] }, voteCount: { simpleText: '1.5K' }, replyCount: 3, authorIsChannelOwner: true, pinnedCommentBadge: {},
    } }, renderingPriority: 'RENDERING_PRIORITY_PINNED_COMMENT' } },
    { commentViewModel: { commentViewModel: { commentKey: 'missing-entity' } } },
    { continuationItemRenderer: { button: { buttonRenderer: { command: { continuationCommand: { token: 'MORE_TOKEN' } } } } } },
  ] } }] };
  const page = P.parseComments(json);
  assertCommentsPage(page, 'legacy');
  assert.deepEqual(page, { items: [{
    id: 'UgzLegacy0001', author: '@old', authorAvatar: 'https://yt3.ggpht.com/x=s88-c', authorChannelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', isCreator: true,
    isVerified: false, pinned: true, text: 'Hello world', publishedText: '2 years ago', likesText: '1.5K', replyCount: 3,
  }], continuation: 'MORE_TOKEN', countText: null });
});

test('robust: junk input never throws and returns empty contract shapes', () => {
  const junk = [null, undefined, 0, 42, 'x', true, [], [null], {}, { contents: 5 }, { contents: { twoColumnWatchNextResults: 'x' } },
    { onResponseReceivedActions: [null, 5, { appendContinuationItemsAction: { continuationItems: [null, { lockupViewModel: 7 }] } }] },
    { frameworkUpdates: { entityBatchUpdate: { mutations: [null, 1, { payload: null }] } } }];
  for (const j of junk) {
    assertFeedPage(P.parseFeed(j, { scope: 'related' }), 'junk');
    assertFeedPage(P.parseFeed(j), 'junk');
    assertWatchDigest(P.parseWatch(j, j), 'junk');
    assertCommentsPage(P.parseComments(j), 'junk');
  }
  // Self-referencing objects (not JSON, but never loop forever).
  const cyclic = { contents: {} };
  cyclic.contents.self = cyclic;
  cyclic.contents.richGridRenderer = { contents: [cyclic] };
  assertFeedPage(P.parseFeed(cyclic), 'cyclic');
  assertWatchDigest(P.parseWatch(cyclic, cyclic), 'cyclic');
});

test('robust: randomly damaged real responses still parse into valid shapes', () => {
  let seed = 7;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const nodes = (root) => {
    const out = [];
    (function walk(n) { if (n && typeof n === 'object') { out.push(n); for (const v of Object.values(n)) walk(v); } })(root);
    return out;
  };
  const REPLACEMENTS = [null, 0, 'x', [], {}, [null], { runs: 5 }];
  for (const file of ['search.json', 'channel-videos.json', 'next-chapters-heatmap.json', 'next-comments.json', 'extra-home-lockups.json', 'extra-playlist.json']) {
    for (let round = 0; round < 20; round++) {
      const json = load(file);
      const all = nodes(json);
      for (let k = 0; k < 40; k++) {
        const target = all[rand(all.length)];
        const ks = Object.keys(target);
        if (!ks.length) continue;
        const key = ks[rand(ks.length)];
        if (rand(3) === 0) delete target[key]; else target[key] = REPLACEMENTS[rand(REPLACEMENTS.length)];
      }
      const where = `${file} round ${round}`;
      assertFeedPage(P.parseFeed(json), where);
      assertWatchDigest(P.parseWatch(json, json), where);
      assertCommentsPage(P.parseComments(json), where);
    }
  }
});

test('loads as a classic script: no window/document, keeps an existing YTI namespace', () => {
  const bare = vm.createContext({});
  vm.runInContext(SOURCE, bare, { filename: SRC });
  assert.equal(typeof bare.YTI.parsers.parseFeed, 'function');
  const withNs = vm.createContext({ YTI: { ns: true, util: { h() {} } }, URL });
  vm.runInContext(SOURCE, withNs);
  assert.equal(withNs.YTI.ns, true);
  assert.equal(typeof withNs.YTI.util.h, 'function');
  for (const fn of ['parseFeed', 'parseWatch', 'parseComments', 'textOf', 'parseDuration', 'pickThumb', 'parseTimestamp']) {
    assert.equal(typeof withNs.YTI.parsers[fn], 'function', fn);
  }
  const before = withNs.YTI.parsers;
  vm.runInContext(SOURCE, withNs);
  assert.equal(withNs.YTI.parsers, before, 'loading twice keeps the first instance');
});

test('source hygiene: no HTML sinks, eval, DOM or window access', () => {
  const code = SOURCE.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
  for (const re of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /DOMParser/, /document\s*\.\s*write/, /\beval\s*\(/, /new\s+Function\b/,
    /\bwindow\b/, /\bdocument\b/, /\bchrome\s*\./, /\brequire\s*\(/, /\bimport\s*\(/, /^\s*(import|export)\s/m]) {
    assert.doesNotMatch(code, re, `forbidden: ${re}`);
  }
});
