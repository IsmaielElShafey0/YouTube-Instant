# Instant: a swipe feed for long videos

![Instant](docs/promo.png)

**Stop browsing thumbnails. Start watching.**

Instant is a Chrome extension that turns youtube.com into a full-screen, swipe-to-skip feed, like Shorts
or TikTok but for **normal, full-length videos**. Open YouTube and the first video from your own feed is
already playing. Not into it? Swipe, scroll or press <kbd>↓</kbd> and the next one starts right away. Like it? Keep
watching, it's the whole video.

You decide by watching a few seconds instead of judging a thumbnail.

## Screenshots

| | |
| --- | --- |
| ![The feed, one video at a time](docs/store/1-feed.png) | ![The details drawer with comments, description and chapters](docs/store/2-details.png) |
| ![Clean view](docs/store/3-clean-view.png) | ![Settings](docs/store/4-settings.png) |
| ![Keyboard shortcuts](docs/store/5-shortcuts.png) | ![Thumbnail mode](docs/store/6-thumbnail-mode.png) |

---

## Features

- **Your own feeds:** *For you* (your YouTube Home), *Subscriptions* and *Watch later*, plus:
  - **Search:** type a query and swipe through the results.
  - **More like this:** press <kbd>R</kbd> on any video to get a feed of similar videos.
  - **Swipe these:** on any search, channel or playlist page, click the ⚡ button to turn that page into a feed.
- **YouTube's own player:** Instant plays videos in the real YouTube player, so watch history, YouTube
  Premium, captions, quality, playback speed and your recommendations all keep working. That also means every
  video you land on counts as watched, even if you skip it after a second: signed in, it appears in your YouTube
  history (signed out, YouTube ties the view to this browser).
- **Instant swipe:** the next video is queued up ahead of time. Going from swipe to playback usually takes under
  a second.
- **🔥 Most replayed:** jump straight to the part everyone rewatches (<kbd>H</kbd>), or start every video there.
- **Chapters:** see the current chapter and skip to the next one.
- **Comments and details:** a side drawer with comments, the description (with clickable timestamps) and the
  chapter list, without leaving the feed.
- **Ask:** YouTube's own *Ask about this video* panel opens beside the video (the ✦ **Ask** button), wherever
  YouTube offers Ask (signed in).
- **Join:** subscribed to a channel that offers memberships? Its **Join** button takes the place of *Subscribed*
  and opens YouTube's own membership offer.
- **Immersive fullscreen:** press <kbd>F</kbd> for the video edge to edge, with the feed controls on top.
- **Thumbnail mode:** press <kbd>T</kbd> (or the picture button) to see only the video's thumbnail while it plays.
  The sound, captions and YouTube's controls go on as usual: good for podcasts, music and anything you'd rather
  hear than watch. It stays on for the next videos until you switch it off. Ads always show.
- **Sleep timer:** the moon button pauses the video after 15, 30 or 60 minutes, or stops at the end of the video.
- **Accent colour:** six colours for the buttons, the progress bar and the popup (Settings, or the popup).
- **Filters:** Shorts are always left out. You can also hide videos you've already watched, hide live streams
  and set a minimum length.
- **Smart skipping:** picks up where you left off in videos you started before, and quietly skips videos that
  can't play (age-restricted, region-blocked, members-only). Videos you skip within a few seconds stay out of
  your feed for two weeks. Skipped a video by mistake? <kbd>↑</kbd> goes back to it, at the moment you left.
- **Ads:** YouTube's video ads play as usual. Once YouTube shows its Skip button, press <kbd>Enter</kbd> to skip.
- **Break reminder:** an optional, gentle nudge after a set time (15 minutes to 2 hours).
- **Popup and shortcut:** click the toolbar icon to open a feed directly or for quick settings, or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Y</kbd>
  from any tab to open or close Instant.

## Install

Requires Google Chrome 111 or newer. Other Chromium-based browsers (Edge, Brave, Vivaldi, …) should work the
same way through their own extensions page.

1. Download this repository (**Code → Download ZIP**) and unzip it, or `git clone` it.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right corner).
4. Click **Load unpacked** and choose the **`extension`** folder (the one that contains `manifest.json`).
5. A YouTube tab opens and Instant starts. Pin the ⚡ icon from the puzzle-piece menu so the popup is one click away.

YouTube tabs that were already open before you installed or updated the extension need a refresh
before Instant works in them.

## Using it

**Start:** open [youtube.com](https://www.youtube.com/) and Instant starts on the home page. The first time, it tells
you what it uses and asks you to agree. You can also:

- click the **⚡ Instant** button at the bottom-left of YouTube pages (it says **⚡ Swipe these** on search,
  channel and playlist pages; on a video page in a small window it moves to the bottom-right, or steps aside, so
  it never covers the player),
- click the toolbar icon and then **Open Instant feed**,
- press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Y</kbd>.

**Move between videos:** <kbd>↓</kbd> / <kbd>↑</kbd>, the mouse wheel or trackpad, a touch swipe, or the ▲ ▼ buttons
on the right. Once you've watched a video for 20 seconds, the wheel needs two notches to move on, so a stray
scroll doesn't throw it away (and <kbd>↑</kbd> brings it back, at the same moment).

**Top bar:** search, **↻ Refresh** (fetches the feed again for the newest videos: the video playing goes on, and
the refreshed feed comes after it), **Queue** (the feed as a list in the side panel: see what comes next and click
any video to jump to it; the `3 / 15+` counter opens it too), **🖼 Thumbnail mode** (the thumbnail in place of the
video while it plays, <kbd>T</kbd> does the same; a *Thumbnail mode* badge on the video shows it is on, and a click on
it brings the video back), **👁 Hide the overlay** on this video (the title,
buttons and fade go away, also when it's paused; <kbd>O</kbd> does the same; the next video shows them again, unless
*Keep the overlay hidden on the next videos* is on in Settings), **☾ Sleep timer** (each click moves on: 15, 30,
60 minutes, the end of the video, off; while it runs the button shows what is left, and when the time is up the video
pauses under a card with *Keep watching* and *15 more minutes*), immersive full screen, shortcuts and ⚙ Settings.
Hover any button for what it does and its key.

**Leave:** <kbd>Esc</kbd>, or **Back to regular YouTube** in the toolbar popup. To leave Instant and keep watching the current video on the
regular YouTube page, press <kbd>Enter</kbd>. Reloading the page keeps you in Instant, in the same feed (a topic
chip comes back as *For you*, and a channel or playlist you were swiping as your default feed).

If you're signed out and this browser hasn't watched anything on YouTube yet, YouTube's home feed is empty, so
Instant offers search and topic picks instead (after a few videos, YouTube builds a signed-out home feed from what
this browser watched); started from a video page, it goes on with videos related to that one. Sign in to YouTube
to get your personal *For you*, *Subscriptions* and *Watch later* feeds.

**More than one tab:** in a tab you opened in the background, Instant waits until you switch to it. It doesn't
start by itself while another YouTube tab is playing sound (click ⚡ Instant to start it anyway), nor over a video
you keep watching in YouTube's miniplayer (⚡ Instant then starts with that video). When you start a video in
Instant, an Instant tab playing in the background pauses (after its ad, if one is playing).

### Keyboard shortcuts

| Key | What it does |
| --- | --- |
| <kbd>↓</kbd> · <kbd>PageDown</kbd> · <kbd>Shift</kbd>+<kbd>N</kbd> | Next video |
| <kbd>↑</kbd> · <kbd>PageUp</kbd> · <kbd>Shift</kbd>+<kbd>P</kbd> | Previous video |
| <kbd>Esc</kbd> | Close the open panel, or exit Instant |
| <kbd>Enter</kbd> | Keep watching this video on the regular YouTube page; during an ad, once YouTube shows Skip: skip it |
| <kbd>T</kbd> | Thumbnail mode: the thumbnail instead of the video, on or off |
| <kbd>O</kbd> | Hide or show the overlay |
| <kbd>Q</kbd> | Queue: what's next, and a jump to any video |
| <kbd>F</kbd> | Immersive fullscreen |
| <kbd>H</kbd> | Jump to the 🔥 Most-replayed moment |
| <kbd>Shift</kbd>+<kbd>C</kbd> | Comments |
| <kbd>D</kbd> | Details (description and chapters) |
| <kbd>S</kbd> | Save to Watch later |
| <kbd>Shift</kbd>+<kbd>L</kbd> | Like |
| <kbd>X</kbd> | Not interested |
| <kbd>R</kbd> | More like this |
| <kbd>?</kbd> | Show all shortcuts |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Y</kbd> | Open or close Instant, from any tab (change it at `chrome://extensions/shortcuts`) |

YouTube's own player keys still work: <kbd>Space</kbd>/<kbd>K</kbd> play/pause, <kbd>J</kbd>/<kbd>L</kbd> and
<kbd>←</kbd>/<kbd>→</kbd> seek, <kbd>M</kbd> mute, <kbd>C</kbd> captions, <kbd>0</kbd>–<kbd>9</kbd> jump,
<kbd>&lt;</kbd>/<kbd>&gt;</kbd> speed. While Instant is open, <kbd>I</kbd> (miniplayer), YouTube's theater mode
(its <kbd>T</kbd>) and <kbd>/</kbd> (search box) are turned off because they would break the layout, and so is
**Miniplayer** in YouTube's right-click menu. <kbd>T</kbd> switches Instant's thumbnail mode instead, and
<kbd>O</kbd> hides Instant's overlay instead of changing YouTube's caption opacity (that stays in
the player's ⚙ menu: Subtitles → Options). With **Single-key shortcuts** off, <kbd>O</kbd> goes back to YouTube,
<kbd>T</kbd> does nothing (the picture button still works), and
<kbd>F</kbd> and YouTube's own <kbd>Shift</kbd>+<kbd>N</kbd> / <kbd>Shift</kbd>+<kbd>P</kbd> are off too.

Letter shortcuts use the letter you type. With an Arabic, Hebrew, Cyrillic, Greek or other non-Latin layout
active, they go by the key's place on the keyboard instead, like YouTube's own, so they still work.

### Settings

The toolbar popup has three tabs. **Home** opens Instant (or one feed directly: For you, Subscriptions, Watch
later) and has thumbnail mode, keeping the overlay hidden, auto-advance and the accent colour. **Settings** has
auto-start, default feed, hide watched videos, hide live streams, minimum length, where videos start, resume where you
left off and the break reminder. **Shortcuts** lists the keys. The ⚙ button
inside Instant has all the settings, plus: skip videos that can't play, don't repeat videos I
skipped, search result length, single-key shortcuts, the ⚡ button on other YouTube pages, and fading the overlay
while a video plays. **Reset to defaults** is at the bottom. Changes apply right away in every open YouTube tab.

| Setting | Default |
| --- | --- |
| Auto-start on the YouTube home page | On |
| Default feed: For you / Subscriptions / Watch later | For you |
| Hide videos you've watched (90% or more) | On |
| Hide live streams | Off |
| Minimum length | 2 min |
| Start videos at the beginning or at the Most-replayed moment | Beginning |
| Resume videos where you left off | On |
| Play the next video automatically when one ends ¹ | On |
| Skip videos that can't play | On |
| Don't repeat videos I skipped (for two weeks) | On |
| Keep the overlay hidden on the next videos (after O or the eye button) | Off |
| Thumbnail mode (the thumbnail instead of the video; T or the picture button) | Off |
| Accent colour: Ruby / Sunset / Emerald / Ocean / Violet / Rose | Ruby |
| Single-key shortcuts (turn off if you use speech input) | On |
| Break reminder | Off |

¹ In a background tab, YouTube's own autoplay (if it's on) picks what plays next, so listening isn't interrupted.

## How it works

Instant is plain JavaScript with no build step, no dependencies and no remote code.

```
www.youtube.com tab
├── MAIN world      src/main/bridge.js      reads YouTube's page config, drives YouTube's own navigation
│                                           and talks to the real player (#movie_player)
└── isolated world  src/content/*.js        ns → util → settings → bridge-client → innertube → parsers
                                            → feed → player → ui → app → boot
src/background.js   service worker          first-run tab, the Alt+Shift+Y command, "open YouTube with Instant",
                                            the skip list's cleanup, and whether another YouTube tab plays sound
src/popup/          toolbar popup           open button, quick settings, shortcuts
```

1. **Feeds.** Instant asks YouTube's own web API (`/youtubei/v1/browse`, `search` and `next`) for the same lists
   the YouTube website shows. The requests come from the YouTube tab, under your session. The responses are
   reduced to a simple list of videos, with Shorts, ads, playlists and anything your filters exclude removed.
2. **Playback.** To play a video, Instant performs a normal YouTube in-page navigation to its watch page, the
   same thing that happens when you click a thumbnail. It then places YouTube's real player inside Instant's
   full-screen stage. The rest of YouTube's page is hidden, and Instant's interface (info, buttons, progress,
   drawer) is drawn on top. The player is YouTube's, so history, Premium, captions, quality, video ads and the
   "Still watching?" prompt all behave as on YouTube. While a video ad plays, its companion banner (which YouTube
   normally shows beside the player) appears in the corner of the video.
3. **Why not embedded players?** YouTube refuses to play embedded videos when the page doing the embedding is
   youtube.com itself. Every video fails with *error 152-4, "This video is unavailable"*, including through
   youtube-nocookie. So Instant uses the watch-page player instead.
4. **Data from the watch page.** Chapters, the Most-replayed graph, like status, description and related
   videos come with the watch page YouTube already loaded, so no extra requests are needed, except in
   Most-replayed mode, where Instant asks YouTube for the next video's data ahead of time. (When Instant takes
   over a video that's already open, it asks YouTube for that data afresh.)

The full design and module contracts are in [`docs/SPEC.md`](docs/SPEC.md).

## Privacy

Short version: nothing leaves your browser except requests to YouTube itself, and your settings if you use
Chrome sync. The full notice is in [`PRIVACY.md`](PRIVACY.md).

- **No servers, no analytics, no tracking.** Instant has no backend. Its only network requests go to
  YouTube: calls to YouTube's own web API on www.youtube.com (feeds, search, comments, and the like / Watch later /
  subscribe / "not interested" actions you trigger), made from your YouTube tab, plus thumbnail images from
  YouTube's image servers.
- **Your YouTube sign-in:** to make those API calls as you, Instant reads YouTube's sign-in cookies inside the
  YouTube tab and uses them to sign each request, exactly like the YouTube website does. They are only ever sent
  to www.youtube.com.
- **Stored in your browser:** your settings (`chrome.storage.sync`, which Chrome also keeps in your Google
  Account and syncs to your devices if Chrome sync is on), and a few per-device notes in `chrome.storage.local`: whether you've seen the
  intro, and the IDs of videos you skipped within a few seconds, kept for 14 days so they don't come back. Turning
  off **Don't repeat videos I skipped** deletes that list, and skips in incognito windows are never recorded. A
  one-flag copy of the auto-start setting sits in YouTube's local storage so the page doesn't flash on start, and
  a few flags for the open tab (Instant closed, ⚡ button hidden, which feed is open) sit in YouTube's session
  storage, which the browser clears when the tab closes (a tab it restores keeps them).
- **Your YouTube history:** videos play in YouTube's player, so each one you land on is added to your YouTube
  watch history and can shape your recommendations, as if you'd clicked it on YouTube. Signed out, YouTube ties
  those views to this browser instead.
- **Permissions:** `storage` (to save settings) and access to `https://www.youtube.com/*` only. The extension
  can't read any other site.

## Limitations

- Desktop Chrome or Chromium 111+ on **www.youtube.com** only (not m.youtube.com, YouTube Music or YouTube Kids).
- It relies on how the YouTube website works today. When YouTube changes its site, parts of Instant can break
  until they're updated.
- Without YouTube Premium you see YouTube's normal video ads. Instant doesn't block, hide, mute or skip them, and
  a video ad's companion banner shows in the corner while the ad plays. Because Instant replaces YouTube's page
  with its own feed and stage, the other ads on that page aren't shown: sponsored videos in Home and search
  results, ads above or beside the player, and a companion banner once its video ad has finished.
- Every video you land on counts as a view on YouTube (in your watch history when you're signed in), as noted
  under Privacy.
- Signed out, YouTube's home feed starts empty (it fills in once this browser has watched a few videos), so at
  first you get search and topics instead.
- Shorts are deliberately left out. Upcoming premieres and members-only videos are skipped.
- Browsers may start a video muted if you haven't interacted with the page yet. Click **Unmute** once.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Nothing happens on YouTube, no ⚡ button | Refresh the tab. Tabs opened before installing or updating don't have the extension yet. The popup offers **Reload tab & open Instant** in that case. |
| Instant doesn't start by itself | Check *Auto-start on YouTube home* in the popup. It also stays closed when another YouTube tab is playing sound, or a video plays in YouTube's miniplayer: click ⚡ Instant to start it (going to Home again also tries again). After you exit with <kbd>Esc</kbd>, auto-start stays off in that tab until you open Instant again. |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Y</kbd> does nothing | Another app or extension may use it. Pick a different shortcut at `chrome://extensions/shortcuts`. The popup shows the current one. |
| The feed is empty or ends quickly | Sign in to YouTube, or relax the filters: *Hide watched videos* plus a long *Minimum length* can filter out most of a feed. |
| A video is skipped with "can't play" | It's age-restricted, region-blocked or members-only. Turn off *Skip videos that can't play* in Instant's settings to see the message instead. |
| YouTube looks odd after leaving Instant | Refresh the page. If it keeps happening, please report it. |
| Anything else | Open DevTools (<kbd>F12</kbd>), select **Console** and filter for `[Instant]`. Include those lines in your report. |

## Development

```
extension/          the unpacked extension (load this folder)
  manifest.json
  icons/            generated by tools/make-icons.mjs
  src/main/         MAIN-world bridge
  src/content/      isolated-world scripts and styles
  src/popup/        toolbar popup
  src/background.js service worker
docs/SPEC.md        architecture and module contracts
docs/promo.png      440×280 store tile (generated)
docs/store/         store screenshots, 1280×800 (harness/store-shots.cjs)
docs/store-listing.md everything the Chrome Web Store dashboard asks for
tests/              node --test suites + real YouTube fixtures (tests/fixtures/)
tools/              capture-fixtures.mjs, make-icons.mjs, package.mjs
harness/            view.html + mock.js (the UI on a fake page), check.cjs / shoot.cjs (Playwright checks and screenshots),
                    e2e.cjs (end-to-end test on youtube.com), swipe-timing.cjs (swipe speed), live.cjs (smoke test),
                    store-shots.cjs (store screenshots)
```

- **Run the tests:** `node --test "tests/*.test.mjs"` (Node 21+; no install step).
- **Browser checks** (need Playwright: `npm i playwright` somewhere, then point `YTI_PLAYWRIGHT` at its
  `node_modules/playwright` if it isn't installed here): `node harness/check.cjs` (UI behaviour on a fake page),
  `node harness/e2e.cjs` (the whole extension on live youtube.com, signed out, in a throwaway profile) and
  `node harness/swipe-timing.cjs` (how fast a swipe starts the next video, and how much of that is Instant's own work).
- **Refresh the fixtures** from live, logged-out YouTube responses: `node tools/capture-fixtures.mjs`.
- **Regenerate the icons and promo tile:** `node tools/make-icons.mjs`. It has no dependencies (its own
  rasterizer and PNG encoder).
- **Build the store upload:** `node tools/package.mjs` writes `dist/instant-<version>.zip`. It has no dependencies.
- **After changing code:** click ⟳ on the extension's card in `chrome://extensions`, then refresh your YouTube tabs.
- **Rules of the codebase:** classic scripts (no modules, no bundler); each file assigns one member of the shared
  `YTI` namespace. Never use `innerHTML` and friends, because YouTube enforces Trusted Types. Build DOM with
  `YTI.util.h()`. No `eval` and no remote code.
- **Debug logging:** set `YTI.DEBUG = true` in `src/content/ns.js`.

## License

Free for personal and other non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You may not sell it or use it for any commercial purpose.


---

Instant is an independent project. It is not affiliated with, endorsed by or sponsored by YouTube or
Google. YouTube is a trademark of Google LLC.
