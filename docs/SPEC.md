# Instant — architecture & module contracts

Instant is a Chrome MV3 extension that turns www.youtube.com into a full-screen, swipe-to-skip feed of
**long-form** videos from the signed-in user's own feeds. The first video plays immediately; scroll / swipe / ↓
moves to the next one, like Shorts or TikTok — but for normal YouTube videos.

## Verified facts this design relies on (tested live, Nov 2026)

* YouTube **embeds do not work when the embedding page is youtube.com itself** (error 152-4, "This video is
  unavailable", for every video and for youtube-nocookie too). Embeds work on third-party origins. ⇒ We do NOT use
  embeds. We drive **YouTube's own watch-page player** (`ytd-watch-flexy #movie_player`) instead.
* Dispatching `new CustomEvent('yt-navigate', {bubbles:true, composed:true, detail:{endpoint}})` on `ytd-app`
  (MAIN world) performs a normal SPA navigation to a watch page. Measured: 0.5–1.0 s from swipe to playback,
  autoplay with sound works without a user gesture. `movie_player.preloadVideoById(id)` shaves ~150 ms more.
* `yt-navigate-finish` → `event.detail.response.response` is the full `/next` response (chapters, heatmap,
  like status, description, comments token, related videos) and `event.detail.response.playerResponse` is the
  player response (playabilityStatus, videoDetails). No extra request is needed for watch-page data.
* With `html.yti-active` CSS: `ytd-app {visibility:hidden}` + `ytd-watch-flexy #movie_player {visibility:visible;
  position:fixed; left/top/width/height: var(--yti-*)}` the real player renders inside our stage rect, native
  controls/ads/captions intact, and re-lays itself out on `window.dispatchEvent(new Event('resize'))`.
  Our UI layer (`#yti-root`, z-index 2147483000) stacks above it. `ytd-popup-container` must be made visible
  (with very high z-index) so YouTube dialogs (sign-in, "still watching?", unsubscribe confirm) still show.
* During ads `#movie_player` has class `ad-showing`, `getPlayerState()` stays -1/3 while the `<video>` plays the ad,
  and `getVideoData().video_id` is already the content video id.
* InnerTube (`POST /youtubei/v1/{browse|search|next}?prettyPrint=false` with `{context: ytcfg.INNERTUBE_CONTEXT}`)
  works same-origin from the page; logged-out calls need no auth header. Logged-out Home is **empty** for a visitor with no watch activity
  (`richSectionRenderer.content.feedNudgeRenderer` "Try searching to get started"); after a few views it returns a
  normal feed built from what that browser watched.
* Search `params`: `EgIQAQ==` videos only (no Shorts) · `EgQQARgF` videos 3–20 min (the older `EgQQARgD` was 4–20) ·
  `EgQQARgC` videos > 20 min.
* Feeds mix `videoRenderer` (classic) and `lockupViewModel` (new). Shorts appear as `shortsLockupViewModel`
  (inside `gridShelfViewModel`/`reelShelfRenderer`) or as `videoRenderer` whose `navigationEndpoint` is a
  `reelWatchEndpoint`. Playlists/mixes appear as `lockupViewModel` with `contentType` ≠ `LOCKUP_CONTENT_TYPE_VIDEO`.
* Real fixtures live in `tests/fixtures/` (captured by `tools/capture-fixtures.mjs`).

## File layout

```
extension/                      ← "Load unpacked" this folder
  manifest.json
  icons/icon{16,32,48,128}.png
  src/main/bridge.js            MAIN world, document_start            (written)
  src/content/ns.js             isolated: namespace + logger          (written)
  src/content/util.js           h(), icon(), Emitter, formatTime …    (written)
  src/content/settings.js       settings (chrome.storage.sync)        (written)
  src/content/bridge-client.js  RPC to bridge                         (written)
  src/content/innertube.js      InnerTube client                      (agent B)
  src/content/parsers.js        JSON → normalized data (also Node)    (agent A)
  src/content/feed.js           feed sources, paging, filters         (agent B)
  src/content/player.js         player controller                     (lead)
  src/content/ui.js             the view (DOM only, no business logic)(agent C)
  src/content/app.js            controller, input, lifecycle          (lead)
  src/content/boot.js           entry point                           (lead)
  src/content/styles.css        all styles                            (agent C)
  src/popup/popup.{html,css,js} toolbar popup: Home (open, one feed directly, thumbnail mode, accent),
                                Settings, Shortcuts                   (agent D)
  src/background.js             service worker                        (agent D)
tests/fixtures/*.json, tests/*.test.mjs                               (agent A)
tools/capture-fixtures.mjs, tools/make-icons.mjs                      (agent D: icons)
docs/SPEC.md, README.md
```

Isolated-world scripts are classic scripts sharing one global scope, loaded in this order:
`ns, util, settings, bridge-client, innertube, parsers, feed, player, ui, app, boot`.
Each file is an IIFE that starts with `if (window.top !== window) return;` (except parsers, see below), reads
`const YTI = globalThis.YTI;` and assigns exactly one namespace member. No ES modules, no build step, no
dependencies, no `eval`, no remote code. **Never use innerHTML/outerHTML/insertAdjacentHTML/DOMParser** — YouTube
enforces Trusted Types; build DOM with `YTI.util.h()` / `YTI.util.icon()` / `YTI.util.svgEl()`.

### Shared utilities (already written — read `extension/src/content/util.js`)
`h(tag, props, ...children)`, `setChildren(el, ...children)`, `icon(name, {size, stroke, class})`
(names: up down left right close search settings (a cog) refresh eye eyeOff layers like dislike clock check ban share
comment info external volume muted flame loop play pause fullscreen exitFullscreen help bolt list queue bookmark plus
retry skip resume sparkle image moon),
`svgEl(tag, attrs, ...children)`, `formatTime(sec)`, `clamp`, `sleep`, `debounce`, `throttle`, `Emitter`
(`on/off/emit`), `copyText(text)`, `isTypingTarget(el)`.

### Settings (already written — `settings.js`)
`YTI.settings.load() → Promise<settings>`, `get()`, `set(patch)`, `getLocal(key)`, `setLocal(patch)`,
`bootHint()`, `on('change', fn)`. Keys and defaults:
`autoStart:true, defaultFeed:'home'|'subscriptions'|'watchlater', hideWatched:true, hideLive:false,
minDurationSec:120, startMode:'beginning'|'hot', resumePartial:true, autoAdvance:true, skipUnplayable:true,
showLauncher:true, autoHideOverlay:true, keepOverlayHidden:false, searchLength:'any'|'medium'|'long',
breakReminderMin:0, singleKeys:true, seenMemory:true, thumbnailMode:false, accent:'ruby'` (one of
`YTI.settings.ACCENTS`: ruby sunset emerald ocean violet rose; anything else is read as ruby). `on('change', fn)` gets `{settings, prev}`, with `prev` taken from the storage change's old value
(a `set()` in the same tab has already updated `get()`).
Local (per device, `chrome.storage.local`): key `state` = `{onboarded:false}`; key `seen` = `{videoId: ms}` for quick
skips (app.js, 14 days, at most 5000; never written from incognito; background.js prunes it at browser start and
deletes it when `seenMemory` is turned off on any synced device).

### Bridge (already written — `src/main/bridge.js`, client `bridge-client.js`)
`await YTI.bridge.ready()`; `YTI.bridge.call(method, args)`; `YTI.bridge.player(method, ...args)`;
`YTI.bridge.on(event, fn)`.
Methods: `getConfig() → Config`, `getInitialHomeData() → ytInitialData|null` (one-shot, only when the first page
load was `/`), `getPageData() → {url, pageType, response}` (YouTube's live object: it grows as YouTube loads
comments and sidebar pages), `navigate({videoId, endpoint?, startSeconds?})` (held back until YouTube's app has
reported its first page, then sent unless a newer request replaced it or Instant closed meanwhile),
`cancelNavigate()` (drops a held-back request), `commitNavigate()` (a held-back request goes out even after Instant
closed: Enter / "Open on YouTube"), `playability({videoId}) → {status, reason}|null` (YouTube's verdict from its
player, or from the page load's own data before YouTube's app reported that page), `player({method,args})`, `snapshot() → Snapshot|null` (the watch
page's player: in ytd-watch-flexy, or after a full page load `body > #player`'s, where it plays until YouTube's app
moves it there), `audible() → boolean` (YouTube's player, wherever it is, playing with sound; ads included),
`nativeRate({kind:'like'|'dislike', videoId}) → {ok, pressed}`.
Events: `navigate-start {url, pageType, videoId}`, `navigate-finish {url, pageType, videoId, initial, response?, player?}`
(`initial`: YouTube's app reporting the page this document was loaded with, its first report; `response` = raw
`/next` JSON and `player = {playabilityStatus:{status,reason}, videoDetails:{…}}` on watch pages), `player-state
Snapshot` (on change; the player is bound while `html.yti-active`, also in a hidden tab), `player-tick Snapshot`
(every 250 ms while `html.yti-active` and the tab is visible),
`fullscreen {on}` (while `html.yti-active` the bridge stops `fullscreenchange` before YouTube sees it, see
Performance and ads, and reports it with this event instead; the end of a full screen YouTube is still laid out
for goes through to YouTube).

```
Config   = { loggedIn, clientName, clientNameId, clientVersion, apiKey, context, visitorData, eomVisitorData,
             serializedDelegationContext, sessionIndex, delegatedSessionId, userSessionId, hl, gl, initialPath,
             path, pageType }
Snapshot = { videoId, state(-1 unstarted|0 ended|1 playing|2 paused|3 buffering|5 cued), time, duration,
             muted, volume, rate, loaded, aspect, ad, isLive }
```

## Data contracts (produced by `YTI.parsers`)

```js
VideoItem = {
  id: '11charsId',
  title: string,
  channel: { id: string|null, name: string, avatar: string|null, verified: boolean },
  thumb: string|null,          // best large thumbnail, absolute https URL (prefer >= 640px wide; fallback
                               // https://i.ytimg.com/vi/<id>/hqdefault.jpg)
  movingThumb: string|null,    // animated .webp preview (movingThumbnailRenderer / animatedThumbnailOverlayViewModel)
  durationText: string|null,   // "12:34"
  durationSec: number|null,
  viewsText: string|null,      // as shown by YouTube: "1.2M views" / "6.7M" (lockups omit the word)
  publishedText: string|null,  // "3 days ago" / "4y ago"
  isLive: boolean, isUpcoming: boolean, isMembersOnly: boolean,
  watchedPercent: number,      // 0..100, 0 when unknown
  endpoint: { watchEndpoint: { videoId, params?, playerParams?, startTimeSeconds? } } | null,
  feedback: { notInterested: string|null, dontRecommend: string|null },   // feedbackEndpoint tokens
  inWatchLater: boolean|null,  // from thumbnailOverlayToggleButtonRenderer (playlistEditEndpoint WL), else null
}
FeedPage = { items: VideoItem[], continuation: string|null, chips: Chip[], nudge: {title, subtitle}|null,
             pageChannel: {id, name, avatar, verified}|null }   // channel tabs: the page's own channel
Chip     = { title: string, token: string|null, selected: boolean }
WatchDigest = {
  videoId, title, viewsText, dateText,
  channel: { id, name, avatar, subscriberText, verified, subscribed: boolean|null, subscribeParams: string|null },
  like: { status: 'LIKE'|'DISLIKE'|'INDIFFERENT'|null, countText: string|null },
  description: string,                       // plain text, may be ''
  descriptionRuns: [{ text, seekSec?, url? }],// description split into plain / timestamp / link runs
  chapters: [{ title, startSec, thumb }],    // sorted by startSec
  heatmap: { markers: [{ startSec, durSec, score }], peakSec: number|null } | null,
  comments: { token: string|null, countText: string|null },
  related: { items: VideoItem[], continuation: string|null },
  playability: { status: string|null, reason: string|null },
  durationSec: number|null, isLive: boolean,
}
CommentsPage = { items: Comment[], continuation: string|null, countText: string|null }
Comment = { id, author, authorAvatar, authorChannelId, isCreator, isVerified, pinned, text, publishedText,
            likesText, replyCount }
```

## Module contracts

### `YTI.parsers` (agent A) — pure functions, no DOM, must also load in Node
File shape: `(function (root) { … root.YTI = root.YTI || {}; root.YTI.parsers = {...}; })(globalThis);`
(no top-frame check, no `window` access). API:
* `parseFeed(json, {scope?, pageChannel?}?) → FeedPage` — `pageChannel` fills bylineless items of channel-tab
  continuations (whose responses carry no channel metadata). Works for: Home/Subscriptions/Watch-Later browse responses and
  `ytInitialData`, search responses, `browse`/`search`/`next` continuation responses (`appendContinuationItemsAction`,
  `reloadContinuationItemsCommand`), channel tabs, and a watch `/next` response when `scope:'related'` (only
  `secondaryResults`). Recursive DFS that understands `videoRenderer`, `gridVideoRenderer`, `compactVideoRenderer`,
  `playlistVideoRenderer`, `lockupViewModel` (VIDEO only), and skips Shorts (`shortsLockupViewModel`,
  `reelItemRenderer`, `reelShelfRenderer`, any item whose endpoint is `reelWatchEndpoint`), ads (`adSlotRenderer`,
  promoted renderers), playlists/mixes/channels/posts. Dedupe by id within a page. `continuation` = token of the
  feed's `continuationItemRenderer` (never chip/sort-menu/comment tokens; for scope 'related' the one under
  secondaryResults). `chips` from `feedFilterChipBarRenderer` / `chipCloudRenderer` (and any `chipViewModel`
  form). `nudge` from `feedNudgeRenderer`.
* `parseWatch(nextJson, player?) → WatchDigest` (player = the bridge's `{playabilityStatus, videoDetails}`).
  Heatmap from `frameworkUpdates.entityBatchUpdate.mutations[].payload.macroMarkersListEntity.markersList`
  (`markerType MARKER_TYPE_HEATMAP`; `startMillis`/`durationMillis` are strings). `peakSec` = YouTube's
  "Most replayed" label time `markersDecoration.timedMarkerDecorations[0].decorationTimeMillis` when present,
  else the max-score marker ignoring the first 5% of the video. Chapters from
  `playerOverlays…multiMarkersPlayerBarRenderer.markersMap[key=DESCRIPTION_CHAPTERS|AUTO_CHAPTERS]`
  and/or engagement panel `macroMarkersListItemRenderer`. Like status from `likeStatusEntity` (mutations) or the
  like button view model; like count = like button `buttonViewModel.title`. Subscribed from
  `subscriptionStateEntity` or `subscribeButtonRenderer.subscribed`; `subscribeParams` from
  `onSubscribeEndpoints[].subscribeEndpoint.params`. Comments token from the
  `itemSectionRenderer` (sectionIdentifier `comment-item-section`) or the `engagement-panel-comments-section`
  panel's `continuationItemRenderer`. Related = `parseFeed(next, {scope:'related'})`.
* `parseComments(json) → CommentsPage` — new form: `commentThreadRenderer.commentViewModel.commentViewModel.commentKey`
  joined with `frameworkUpdates…commentEntityPayload` (properties.content.content, publishedTime, author.*,
  toolbar.likeCountNotliked/replyCount); old form `commentRenderer`. `continuation` for "load more"
  (the `continuationItemRenderer` after the threads). `countText` from `commentsHeaderRenderer.countText`.
* helpers: `textOf(node)` (simpleText / runs / content), `parseDuration('1:02:03') → 3723` (also '1.02.03': id, da, fi, sr, si),
  `pickThumb(sources|thumbnails, minWidth=480) → url`, `parseTimestamp('12:34') → 754`.
* Tests: `tests/parsers.test.mjs` with `node --test`, loading the script via `createRequire` /
  `vm.runInThisContext`, asserting against **every** fixture in `tests/fixtures/`.

### `YTI.innertube` (agent B)
```js
await YTI.innertube.init()            // gets Config from bridge (cached; re-init on demand)
YTI.innertube.config                  // Config
YTI.innertube.loggedIn                // boolean
await YTI.innertube.call(endpoint, body, {auth = true, signal}?) // POST /youtubei/v1/<endpoint>?prettyPrint=false
browse(browseId, params?)             // FEwhat_to_watch | FEsubscriptions | VLWL …
browseContinuation(token)
search(query, params?)
searchContinuation(token)
next(videoId)
nextContinuation(token)               // comments / related paging
feedback(tokens)                      // "Not interested" — needs login
setWatchLater(videoId, add)           // browse/edit_playlist on WL — needs login
rate(videoId, kind)                   // kind: 'like'|'dislike'|'removelike' — fallback when the native button fails
subscribe(channelId, params)          // needs login
```
Every request: `Content-Type: application/json`, `X-Youtube-Client-Name`, `X-Youtube-Client-Version`,
`X-Youtube-Bootstrap-Logged-In`, `X-Goog-Visitor-Id` (`X-Goog-EOM-Visitor-Id` when set); `credentials:'same-origin'`.
Signed in with a SAPISID-family cookie also: `Authorization` (`SAPISIDHASH`/`SAPISID1PHASH`/`SAPISID3PHASH` built
with `crypto.subtle.digest('SHA-1', …)` exactly as YouTube web does today), `X-Goog-AuthUser`,
`X-Origin: https://www.youtube.com`, `X-Goog-PageId` (delegated accounts). Throws `InnertubeError {status, endpoint}`
on non-2xx. One retry on network failure/5xx; a 401 on a signed read-only call is retried once without the
account. Request bodies use a deep copy of `config.context` (plus the delegation context for a delegated account).

### `YTI.Feed` (agent B)
```js
const feed = new YTI.Feed(source)     // source: {type, label, query?, videoId?, chipToken?, page?}
// type: 'home' | 'subscriptions' | 'watchlater' | 'search' | 'related' | 'page' | 'chip'
await feed.start()                    // loads first page; resolves FeedPage-like {items, chips, nudge}
feed.items                            // filtered VideoItem[] (grows)
feed.chips, feed.nudge, feed.exhausted, feed.loading, feed.error
await feed.loadMore()                 // → number of new items (0 when exhausted)
feed.ensureAhead(index, n = 6)        // fire-and-forget loadMore when fewer than n items remain after index
feed.remove(id)                       // e.g. after "Not interested"
feed.insertAt(index, item)            // adopt a video YouTube navigated to on its own
feed.on('items', fn)                  // emitted after items are appended
```
* home: first page from `YTI.bridge.call('getInitialHomeData')` when available, else `browse('FEwhat_to_watch')`.
* chip: `browseContinuation(chip.token)` (reload) then normal continuation paging.
* subscriptions: `FEsubscriptions`; watchlater: `VLWL`; search: `search(query, paramsFor(settings.searchLength))`;
  related: `next(videoId)` → `parseFeed(json,{scope:'related'})`, then `nextContinuation`;
  page: `source.page` (a FeedPage already parsed from the current YouTube page) with continuation via the
  endpoint matching the page type (browse or search).
* Filters (from `YTI.settings.get()` at the time items are added): always drop Shorts / upcoming / members-only /
  duplicates (across pages) / ids in a session "not interested" set; `hideWatched` → drop `watchedPercent >= 90`;
  `hideLive` → drop `isLive`; `minDurationSec` → drop known durations below it (unknown duration passes).
* If a page yields 0 items after filtering but has a continuation, keep paging (max 5 pages per call).

### `YTI.View` (agent C) — the DOM layer, created by app.js
`new YTI.View(handlers)`; all methods are safe to call before/after mount and with missing data.
Handlers (all optional, called by the view on user interaction):
`onNext() onPrev() onExit() onTab(id) onChip(chip) onSearch(query) onClearSource() onAction(name, payload)
onSeek(sec) onDrawerTab(tab) onDrawerClose() onCommentsMore() onSettingsChange(patch) onSettingsReset() onTopic(query)
onMessageAction(id) onLauncher() onLauncherDismiss() onOnboardingDone() onImmersive() onJump(index) onQueueMore()`.
`onAction` names: `like dislike comments save share related notInterested openYouTube details subscribe hot
resumeStart nextChapter unmute help settings ask join refresh clearView queue cover sleep`.

Methods:
```
mount() / unmount() / setActive(bool)          // root + backdrop + launcher container; setActive toggles html.yti-active
layout() → {x, y, w, h}                         // stage rect; writes --yti-x/y/w/h (px) on <html>, then
                                                 // window.dispatchEvent(new Event('resize')) so the player relayouts
setAspect(ratio) setDrawerOpen(bool) setImmersive(bool)   // all trigger layout()
setTabs({tabs:[{id,label,disabled,hint}], active, source:{kind:'search'|'related'|'page', text}|null})
setChips(chips, selectedToken)                  // [] hides the chip row
setNeighbors({prev, cur, next})                 // VideoItem|null posters for the slide track
slide(direction) → Promise                      // 1 = next (cards move up), -1 = prev; ~320ms; respects reduced motion
setPlayerReady(bool)                            // false: poster visible + html.yti-player-hidden; true: fade poster out
                                                // (called on every tick: only a change does anything)
renderItem(item, {loggedIn, index, total, resumeSec?})  // info overlay + rail; resumeSec → "Resumed at … · Start over"
hideResume()                                    // after "Start over"
renderDigest(digest)                            // like count/status, subscribe state, hot chip, chapters ticks, comments count
setRating(status) setSaved(bool|null) setSubscribed(bool|null)
setProgress({time, duration, loaded})           // thin progress line + current chapter label
setHeatmap(heatmap|null) setChapters(chapters)  // for the progress area
setMuted(bool) showUnmute(bool) setAd(bool) setPaused(bool)
setCounter(index, total, hasMore)
setLoading(null | {text})
showMessage(null | {kind:'empty'|'error'|'unplayable'|'end'|'signin', title, text, actions:[{id,label,primary}],
            topics?: string[], countdown?: number, pausing?: true, slow?: true})   currentMessage() → that object | null
toast(text, {kind?:'info'|'success'|'error', ms?, hint?: {key, text}})   // hint: a key cap + what it does
openDrawer(tab:'details'|'chapters'|'comments'|'queue') closeDrawer() isDrawerOpen() drawerTab()
renderDetails(item, digest) renderChapters(chapters, currentSec) renderComments(page|null, {append, loading, error})
renderQueue(items, index, {hasMore, loading})  // the feed as a list; rows rebuilt only when the list changed
setClear(bool) isClear() setKeepClear(bool)     // the overlay hidden on this video / kept hidden on the next ones
setCover(bool) isCover()                        // thumbnail mode: the thumbnail in place of the video's picture
setSleep(label|null)                            // the sleep timer button: what is left ("29 min", "End of video")
setAccent(name)                                 // data-accent on #yti-root, #yti-backdrop and #yti-launcher
showHelp(bool) showSettings(bool, settings) showOnboarding(bool) isOverlayOpen()  // help/settings/onboarding
isModalOpen() isSettingsOpen()                  // help/settings only: they own the keyboard; the coach does not
syncPlayerHost()                                // mark #movie_player's ancestors [data-yti-host] (see Performance)
setYtMenu(bool) setYtScrub(bool)                // a YouTube player menu is open / the pointer is on YouTube's seek
                                                 // bar: the info overlay (and, over the video, rail + nav) step aside
setIdle(bool)                                   // auto-hide chrome while playing with idle mouse
showLauncher({visible, label})                  // floating pill shown when Instant is NOT active
```

### `YTI.PlayerController` (lead) and `YTI.app` (lead)
Controller emits `tick`, `state`, `started`, `ended`, `digest`, `unplayable`, `muted-autoplay`, `stalled`, `foreign`,
`left-watch`, `nav-error`; `started` means real playback (an ad counts only once it plays; adopting a video that
is paused or already over counts too), `ended` comes once per play-through (a replay after the end counts again),
and neither a navigation of ours that a newer one superseded nor YouTube's `initial` report (after a reload, while a
swipe's navigation waits for YouTube's app) is reported as `foreign`; `unplayable` comes once per video. Its autoplay watchdog (nudge
`playVideo`, then muted autoplay; `stalled` for an ad, nothing while the player's state is unknown) runs only while
`html.yti-active`, never for a video YouTube
refused (a refusal reported later stops it too), and `stop({keepNav})` ends it and drops a held-back navigation
(keepNav: sends it anyway, for Enter / "Open on YouTube") when Instant closes or a new feed replaces the current
one. `adopt(id)` takes its digest from a fresh `/next` request (YouTube's page data may be stale), falling back to
`getPageData`, and its playability from YouTube's own navigate-finish for that page, or before that (right after a
reload) from the bridge's `playability()` (an age-gated or blocked video gets `unplayable`, no watchdog).
app.js wires everything, owns input (wheel / keys / touch at window level, capture phase), the feed lifecycle, and
chrome.runtime messages (`{type:'yti:toggle'}`, `{type:'yti:open', feed}`, `{type:'yti:status'}`). `yti:open`
(`openFeed()`): closed, Instant opens with that feed; open, it switches to it unless it already shows it; still
starting (an auto-start the popup's feed button raced), the feed comes once it has started, never before the first-run
notice is answered.

Starting without a click (`startUnasked`, also on a `pageshow` from the back/forward cache): auto-start on `/`, or a
resume after a reload on whatever page Instant was open (`sessionStorage 'yti:resume'` holds the open feed while
Instant is active; it counts only when the page load is a reload, a Back/Forward return or a restored/discarded tab,
so a later link in the same tab gets regular YouTube; chips come back as Home, swiped search results as that search,
other page feeds as the default feed), never while the tab is hidden. An auto-start never comes over a video in
YouTube's miniplayer, nor while another YouTube tab plays with sound: asked of the service worker (the browser's own
sound indicator, `chrome.tabs.query` on YouTube tabs, which leaves out a tab the user muted) and over
`BroadcastChannel('yti:tabs')` (a same-origin courtesy channel, answered with the bridge's `audible()`: Instant in a
tab the user muted still answers yes). A yes from either counts. The indicator's no doesn't (it is off in a quiet
stretch of a playing video, and always in a browser started with `--mute-audio`): only "no other YouTube tab Instant
runs in" (the service worker's `others: 0`) settles it early. A yes within 200 ms keeps Instant closed; one within 1.5
s (a busy tab) closes the start at once, whatever it shows by then (loading, a card), before its first video plays
(`deactivate({reason:'quiet'})`: Home may auto-start later); a later one comes too late. The page load asks once:
YouTube's `initial` page report doesn't ask again. A hidden Instant tab pauses when Instant starts playing in another
tab; one that is about to play by itself (an ad, a video loading or just swiped to, YouTube's autoplay) pauses once
its video plays, and one whose current video the user paused is left alone.
First run: before the YouTube sign-in is used, `activate()` shows a card that says what Instant handles ("Before you
start"; `firstRunConsent()`). "Agree and start" stores `consented` in `chrome.storage.local`; "Not now" closes Instant,
and the next start asks again. This is the Chrome Web Store's disclosure rule.
`activate()` stops at each step if Instant was closed meanwhile (the shortcut pressed twice), and a start closed
meanwhile never blocks the next one (a third press opens Instant). With YouTube's miniplayer up (a watch navigation
would only load into it) it first goes back to the miniplayer's watch page (its Expand button; Close if that fails),
and from the pill or the shortcut that video comes first. It resolves "Start with" only after `innertube.init()`;
started from a watch page with an empty Home (signed out without watch activity, or watch history off), the feed is
the video's related videos. The page's own video, or its ad, stays in view while the feed loads (after a reload, from
when its player reports it; `S.adopting`). A feed that fails to load under a video Instant started on (its watch page,
or "More like this") leaves that video playing in Instant, with a toast; ↓ tries the feed again (keeping the video)
and, once it loads, moves on. With no such video, the "Couldn't load this feed" card offers Try again. Cards that
pause the video (break reminder, "Nothing landing?", "Paused") are shown only while the current video's own content
plays (the break reminder also while it is paused; never over an ad, nor in the moment after a swipe; the break
reminder also not at the end, while the player stalls or over another card), are put up before the pause, and go away
when playback resumes from YouTube's own keys (a PLAYING report that comes before YouTube has reported the pause is
from before it, unless the video was already paused); they and the "taking a while" card make way when the current
video's ad begins.

## UX spec (summary for the view)

* **Stage**: 16:9 box (or the video's real aspect) maximized inside the viewport minus: top bar 64px, chip row
  44px when chips are shown, 40px bottom (progress area), 160px on each side (wide screens; actions rail sits
  right of the video, nav arrows at the far right). Narrow screens (< 1100px): side reserve 24px and the rail/nav
  overlay the right edge of the video. Drawer open: the drawer (400px) takes the right side and the stage re-fits
  the remaining width. Immersive (fullscreen): no top bar/side reserve; rail/nav/info overlay the video.
* **Backdrop** (`#yti-backdrop`, z-index −1): near-black with the current thumbnail blurred (ambient glow).
* **Poster track**: prev/cur/next cards positioned at the stage rect, offset by one viewport height; slide animation
  `transform` 320ms cubic-bezier(.2,.8,.2,1); the current card covers the player until it starts.
* **Info overlay** (bottom-left over the video, above YouTube's control bar → bottom offset 92px): avatar, channel
  name (+ verified), Subscribe pill (subscribed to a channel with memberships: **Join** in its place, which presses
  YouTube's own Join button on the watch page, its offer showing above Instant; without one in reach,
  `/channel/<id>/join` in a new tab; the details panel keeps the Subscribed toggle), 2-line title, meta (views • age
  • duration), chips: “🔥 Most replayed 13:18”, resume info, current chapter + “Next chapter”. Auto-hides while
  playing and idle; reappears on mouse move. No paused icon of ours: YouTube's player shows its own.
* **Fade** (`.yti-pscrim`): the overlay's legibility gradient, inserted in the stage player right above its video
  (z-index 12: YouTube's spinner 18, bottom gradient 24, captions and control bar 59 stay above), so it runs to the
  bottom edge, darkest there, without dimming YouTube's controls. It shows exactly when the info overlay does (a
  MutationObserver on #yti-root's classes), never over an ad.
* **Action rail** (vertical, right of the video): Like (count), Dislike, Comments (count), Save (Watch later),
  Share, **Ask** (✦, only where YouTube offers its Ask for the current video), Similar (more like this), Not
  interested (only when the item has a token). Labels under 44px circular buttons; labels hidden when height
  < 640px. Disabled + tooltip "Sign in to YouTube…" for account actions when logged out.
* **Ask**: YouTube's own engagement panel `[target-id="PAyouchat"]` ("Ask about this video", signed in). Offered
  when the hidden watch page shows the current video (`ytd-watch-flexy[video-id]`) and has that panel and a button
  opening it (the action row's `button[aria-label="Ask"]`, else the description's
  `yt-video-description-youchat-section-view-model button`). Opened with that button (a script's click works there),
  then lifted out where the drawer goes (`[data-yti-panel]`, its ancestors `[data-yti-host]`), the stage re-fitting
  as for the drawer. Its own ✕, Esc, our drawer, Help / Settings or a swipe close it (with its ✕, so YouTube's state
  stays right); a MutationObserver on its `visibility` follows YouTube closing it.
* **Nav**: ▲ / counter (`12 / 87`) / ▼ at the far right; hovering ▼ shows an "Up next" mini card.
* **Top bar**: logo (a curved white bolt on dark black `#0d0d0f`, `--yti-logo`; the same mark in the launcher pill,
  the popup and the icons), tabs "For you · Subscriptions · Watch later" (+ a removable source pill for search / "More
  like this" / "From this page"), search (expands), **↻ refresh** (the feed fetched anew, not from the page's own
  data: `Feed({fresh})`; the current video kept at index 0, what the old feed had shown left out; a swiped channel
  or playlist page can't be fetched again), **queue** (the drawer's Queue tab; also the nav counter and Q),
  **👁 hide the overlay** (`yti-clear`: info, rail, nav, the time under
  the video and the fade hidden on this video, even paused or when the mouse moves; the next video's renderItem
  resets it, unless the `keepOverlayHidden` setting is on; the O key toggles it and, hiding it, says so in a toast
  with the key that brings it back), **sleep timer** (a moon), immersive, help, settings (a cog); **thumbnail mode**
  (a picture) sits between queue and the eye. No exit button: Esc, Enter, and the toolbar
  popup's "Back to regular YouTube" leave Instant. Tabs and actions each sit in a glass capsule; a pressed toggle
  (queue open, thumbnail mode on, overlay hidden, sleep timer running) is filled white.
* **Thumbnail mode** (`setCover`, the `thumbnailMode` setting; the picture button, T, the popup): `.yti-cover` (the
  thumbnail, and a blurred copy behind it for a video that isn't 16:9) is inserted in the stage player right above its
  video and under the fade (z-index 11: YouTube's spinner, gradient, captions and control bar stay above and work),
  with `pointer-events: none`, so a click still reaches YouTube's player. The picture is the feed's thumbnail at once,
  then `i.ytimg.com/vi/<id>/maxresdefault.jpg` if YouTube has one (a video without it answers with a 120 px
  placeholder, which is ignored). It is a setting: it stays on for the next videos and the next visit, and follows a
  change made in the popup or another tab. Never over an ad (`#movie_player.ad-showing > .yti-cover` is not
  displayed): turned on during one, the toast says the thumbnail comes after it. While it is on, a "Thumbnail mode"
  badge sits at the stage's top-left (bars that move while the video plays; a click shows the video again); the badge
  is gone over an ad, a card, a sliding poster, a YouTube menu and while the overlay is hidden.
* **Sleep timer** (`cycleSleep`, `setSleep`, `fireSleep` in app.js): each click on the moon moves on through off →
  15 → 30 → 60 minutes → the end of the video → off, with a toast; while it runs the button widens to show what is
  left ("29m", "End"), refreshed with the break timer's 15 s tick. Time up: `showPausingCard` ("Sleep timer", Keep
  watching / 15 more minutes / Back to YouTube), with every pausing card's rules: never over an ad nor in the moment
  after a swipe (it looks again every 2 s, for 10 minutes at most), and playback resumed from YouTube's own keys
  takes the card away. Set to the end of the video, `onVideoEnded` stops there: no "Up next", and YouTube's own
  autoplay countdown is cancelled (also in a hidden tab). Closing Instant clears the timer.
* **Accent** (`setAccent`, the `accent` setting): `--yti-accent`, `--yti-accent-2`, `--yti-accent-rgb` (for tints:
  `rgb(var(--yti-accent-rgb) / .2)`) and `--yti-accent-deep` / `-deep-2` (darkened for white text on them: primary
  buttons, switches, toast icons; each at least 4.5:1 against white). The logo mark, LIVE badges and error icons keep
  their own colours in every accent. Settings shows six swatches (Appearance); the popup has the same six and takes
  the accent itself.
* **Tooltips** (`View#_bindTips`): every control's `title` is moved to `data-yti-tip` (at build, by a
  MutationObserver for titles set or added later, and on hover) and shown by one `.yti-tip` node in `#yti-launcher`,
  0.42 s after the pointer arrives (at once when moving from another control) or on keyboard focus (not on focus
  Instant moved itself: a dialog opening). A title that ends in a key, "Immersive full screen (F)" or "Like
  (Shift+L)", shows the key as key caps. Beside the rail and the nav column; under or above other controls.
* **Queue** (`renderQueue`, drawer tab `queue`): the feed's videos (number, thumbnail with length and watched bar,
  title, channel · views), the current one marked "Now playing" and scrolled to the top, earlier ones dimmed. A click
  calls `onJump(index)`: app.js `jumpTo()` puts the picked video's poster in the next (or previous) card and swipes
  once to it. "Load more" calls `onQueueMore()`; an exhausted feed says so.
* **Chip row**: YouTube's own Home topic chips (horizontal scroll), For you only.
* **Progress** (under the video): 3px line, chapter ticks, faint heatmap area, 🔥 marker at the peak; hover shows
  time + chapter title; click to seek.
* **Drawer** (right, 400px): tabs Details | Chapters | Comments | Queue; description with clickable
  timestamps/links.
* **Messages**: loading skeleton; empty Home (YouTube's nudge text + topic buttons + Subscriptions); signed out;
  error + retry; unplayable (+ auto-skip countdown); end of feed.
* **Toasts** bottom-center (aria-live). **Help** overlay (shortcuts). **Settings** modal. **Onboarding** coach.
* **Launcher pill** bottom-left on normal YouTube pages (the miniplayer owns bottom-right): "⚡ Instant" (or "⚡ Swipe
  these" on search/channel/playlist pages) with a tiny dismiss ✕. It never covers YouTube's player (its watch page's,
  all of the miniplayer with its title lines, or after a full page load the player where it starts, looked at every
  0.5 s, for 20 s at most, until YouTube's app has moved it; measured with the page scrolled to the top, re-checked on
  resize and on the player's own resize): the bottom-right corner then, else no pill on that page. Hidden while any
  full screen is on. Only its buttons take clicks.
* Fonts: `"YouTube Sans","Roboto",system-ui,sans-serif` (already loaded by YouTube). Dark palette; accent
  `#ff2e4d`, hot `#ffb020`. All classes/ids prefixed `yti-`. Respect `prefers-reduced-motion`.

## Keyboard map (app.js)
↓ / PageDown / Shift+N next · ↑ / PageUp / Shift+P previous · Esc close panel → exit · F immersive fullscreen ·
H jump to Most replayed · Shift+C comments · D details · S save · Shift+L like · X not interested ·
R more like this · T thumbnail mode · O hide / show the overlay · Q queue (again: close it) · Enter watch on
YouTube · ? help. O is
YouTube's caption-opacity key: while Instant is active (and single-key shortcuts are on) it never reaches YouTube.
T is YouTube's theater-mode key, which never reaches YouTube while Instant is active: with single-key shortcuts on it
switches thumbnail mode (a toast names the key that shows the video again).
T, O and Q ignore key repeat. ↑ back to the previous video, where it was left (no Undo
any more). During an ad, once YouTube shows its Skip button, Instant gives it the keyboard focus (unless focus is in
our UI or a dialog) and the Ad badge says "Press Enter to skip": Enter on the focused button presses it. YouTube
ignores clicks made by a script there (`click()`, synthetic pointer events: tested live), so no letter key can.
Blocked while active wherever focus is (also in YouTube's player menus, also with single-key shortcuts off): `i`
(miniplayer), `t` (theater), `/` (search), and YouTube's Shift+N / Shift+P where Instant doesn't take them. The
Miniplayer row of YouTube's right-click menu is off too (`data-yti-off`, found by its icon in any language): it would
send the tab to Home with the player in the miniplayer; with
single-key shortcuts off (or focus in a YouTube player menu) also `f` (YouTube's full screen would leave Instant
in a full screen F can't end). Keys on Instant's own controls, and every key while Help or Settings is open, never
reach YouTube's hotkeys. Everything else (Space, K, J, L, ←, →, M, C captions, 0–9, < > …) is left to YouTube's
player.
Letters match `e.key` (the typed letter: AZERTY's Z is Z), or the physical key (`e.code` `KeyA`…) when `e.key`
isn't ASCII (Arabic, Cyrillic … layouts), as YouTube's keyCode-based hotkeys do. Tab moves focus; in Help or Settings it cycles through the dialog's controls (from
the dialog itself or from outside it, Tab goes to the first, Shift+Tab to the last; clicks there keep focus). Closed,
a dialog gives focus back to its button only when it was opened from the keyboard (after a click on ⚙ or ?, Space
and K reach YouTube's player, not that button). Esc closes an open dialog first, and is left to YouTube while one of its player menus or its precise-seeking filmstrip
is open (focus in `.ytp-popup` keeps arrows/Enter too);
arrows and Page keys scroll a focused drawer pane. S, X and Shift+L act only on trusted (real) key events.
Wheel: one notch (45 px) moves on in a video's first 20 s; after that 150 px within 0.8 s, with a hint toast. The
wheel and touch scroll our `.yti-scroll` panes, YouTube's player menus and an ad's companion banner that is cut
short instead of swiping. YouTube's seek preview (pointer on the seek bar, a drag begun there, its precise-seeking
filmstrip) makes the info overlay, its fade and (over the video) rail step aside. Wheel and touch over YouTube's
Ask panel scroll it.

## Performance and ads (verified live, Nov 2026)

* **No `:has()` on YouTube's DOM.** A rule like `*:has(#movie_player)` made every DOM change of the watch page
  re-style thousands of elements: a swipe took 5–9 s instead of ~1 s. The player's ancestors are marked with
  `[data-yti-host]` by `View#syncPlayerHost()` (checked on every player tick) and styles.css targets that attribute.
* **No custom scrollbar on the root.** A `html::-webkit-scrollbar` rule (hiding the page scrollbar) made every
  style update of `<html>` restyle thousands of elements; YouTube's own `html:has()` rules update `<html>` on each
  page change, so a swipe took 3–4 s. `overflow: hidden` on html/body removes the scrollbars instead.
* **YouTube's view transitions are off while Instant is active.** YouTube animates page changes with
  `document.startViewTransition`; behind our stage they only cost time, so the MAIN-world bridge hides that API while
  `html.yti-active` is set and restores it on exit.
* **Ads are never hidden, covered, muted or skipped.** While `#movie_player.ad-showing` (any ad but the left
  video's, see below; which id YouTube reports during an ad varies, the content's or the ad's), the player is
  revealed at once, the info overlay and the onboarding coach stay away (also while Instant takes over the video whose
  ad plays: the ad state never drops in between; closing Instant clears it), and YouTube's companion banner
  (`#player-ads`) is shown in the stage's top-right corner (`html.yti-ad`), below the nav pill and the immersive
  top bar where those sit over the video (`--yti-adtop`). In YouTube's one-column watch layout (under ~1000 px) the
  banner sits inside `#below`, whose `view-transition-name` made a stacking context under the player:
  `[data-yti-host]` (the whole ancestor chain, re-checked on every tick) sets it to none. The loading pill hides
  while an ad shows, and a card shown during one (e.g. "Couldn't load this feed") waits until it is over. The coach first appears when the first video really plays.
  No "taking a while" card over an ad (its 15 s count restarts when the ad ends), no pausing cards during one, and
  no seeking from Instant's UI during one (it would silently move where the video starts). The left video's ad, in
  the player for a moment after a swipe, stays under the next video's poster. Not shown, by design of the takeover
  (README "Limitations"): sponsored feed/search results
  (`adSlotRenderer` and friends are dropped by the parser), masthead and sidebar ad slots, and the companion banner
  after its video ad ends.
* **Full screen stays Instant's.** Immersive mode is `requestFullscreen()` on `<html>`. YouTube treats any page
  full screen as its own and switches to its full-screen layout, which (with the player pinned to our stage) never
  re-measures and leaves a 100 px control bar. The bridge's window-capture `fullscreenchange` listener therefore
  stops the event while `html.yti-active` and re-emits it as the bridge event `fullscreen`. Started from YouTube's
  own full screen, `activate()` waits for that exit to land before setting `html.yti-active`, so YouTube leaves
  its full-screen layout (and the bridge lets through the end of a full screen YouTube is still laid out for, in
  case Instant opened just as it ended). The ⚡ pill is hidden while any full screen is on (it would sit on
  YouTube's controls).
* **A reloaded watch page** starts its player outside ytd-app (`body > #player`) until YouTube's app moves it into
  ytd-watch-flexy (about 3 s). It already plays there (a pre-roll too), so while Instant is active it is already the
  stage player (the bridge's `snapshot()` / `player()`, the same stage rules, `[data-yti-host]` on its ancestors) and
  the rest of `body > #player` is hidden. Under the boot splash all of it is hidden but laid out (`visibility:
  hidden`); YouTube's page skeletons (`#watch-page-skeleton`, `#home-page-skeleton`) are not shown (`display: none`).
* **Leaving a video silences it at once** (`pauseVideo` before the navigation), instead of letting it play on
  behind the next poster until YouTube swaps videos.
* Measured with `node harness/swipe-timing.cjs` (12 swipes, headless Chromium, signed out, 3 Nov 2026), on the page's
  own clock from the key press until the next video plays and shows: median 0.39–0.71 s with 4.7 s between swipes
  (five runs), 0.41–0.43 s with 0.5 s (`DWELL=500`); 11/12 played in each run (the other was an ad that never starts
  in headless Chromium). Instant's own share is about 30 ms in every run: 20–25 ms until YouTube starts navigating,
  6–9 ms from YouTube's PLAYING to the player shown; the rest is YouTube's navigation and player start, 0.25–0.8 s
  from swipe to swipe and run to run (so earlier code measured the same: round 4 23 + 6–8 ms, medians 0.37–0.44 s;
  round 5 25 + 9 ms, median 0.49 s, run next to the current code's 0.46–0.71 s). Earlier figures (0.6–0.73 s)
  came from polling the page every 150 ms from outside. YouTube's own watch→watch navigation, measured that earlier
  way: 0.5–0.8 s. A run that rewrote YouTube's responses in the test browser to strip ads measured 1.2–1.4 s until
  the video showed.
