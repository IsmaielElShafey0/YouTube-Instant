# Chrome Web Store listing

Everything the Developer Dashboard asks for, ready to paste. Upload `dist/instant-1.1.0.zip` (`node tools/package.mjs`).
The name and short description come from `extension/manifest.json`; to change them, edit the manifest, raise the
version and upload again.

## Store listing tab

**Name:** Instant: swipe feed for long videos

**Summary:** Watch long videos like Shorts: your feed plays instantly, one at a time. Swipe or press ↓ to skip. Works with YouTube.

**Category:** Entertainment

**Language:** English

**Description:**

```text
Stop browsing thumbnails. Start watching.

Instant turns youtube.com into a full-screen feed of full-length videos, one at a time. Open YouTube and the first video from your own feed is already playing. Not into it? Swipe, scroll or press ↓ and the next one starts. Like it? Keep watching: it's the whole video.

You decide by watching a few seconds instead of judging a thumbnail.

WHAT YOU GET
• Your own feeds: For you, Subscriptions and Watch later, plus search
• More like this: a new feed of videos similar to the one playing
• Swipe these: turn any search, channel or playlist page into a feed
• Refresh: fetch your feed again for the newest videos, while the video playing goes on
• Most replayed: jump straight to the part everyone rewatches
• Chapters, details and comments in a side panel, without leaving the feed
• Ask and Join, where YouTube offers them on your account
• Queue: see what comes next and jump to any video
• Thumbnail mode: only the thumbnail on screen while the video plays, with one key (T). Made for podcasts and music
• Sleep timer: pause after 15, 30 or 60 minutes, or at the end of the video
• Hide the overlay on any video for a clean frame, with one key (O)
• Immersive full screen, and keyboard shortcuts for everything
• No Shorts, and filters for videos you've watched, live streams and short videos
• Six accent colours
• An optional break reminder

HOW IT WORKS
Instant plays videos in YouTube's own player, so captions, quality, playback speed, YouTube Premium and your recommendations keep working. Video ads play as usual; once YouTube shows its Skip button, Enter presses it. Every video you land on counts as a view on YouTube, as it would if you opened it there.

YOUR PRIVACY
Instant has no servers, no accounts, no analytics and no advertising of its own. It talks only to YouTube. Your settings and the videos you skip stay in your browser. The first time you open it, Instant tells you what it uses and asks you to agree.

Press Esc, or use the toolbar button, to go back to regular YouTube at any time.

Instant is an independent project. It is not affiliated with, endorsed by or sponsored by YouTube or Google. YouTube is a trademark of Google LLC.

Screenshots show Big Buck Bunny and Sintel, © Blender Foundation, used under Creative Commons Attribution licenses.
```

**Icon:** taken from the ZIP (`icons/icon128.png`).

**Screenshots** (1280×800; the store takes five, in this order): `docs/store/1-feed.png`, `2-details.png`,
`6-thumbnail-mode.png`, `4-settings.png`, `5-shortcuts.png`. `3-clean-view.png` (the overlay hidden) is a spare: swap it
in for any of them.

**Small promo tile** (440×280): `docs/promo.png`.

**Marquee promo tile** (1400×560): optional, not made.

## Privacy tab

**Single purpose:**

```text
Instant turns the YouTube website into a full-screen, swipe-through feed of full-length videos.
```

**Permission justification, `storage`:**

```text
Saves the user's settings, whether they have agreed to the first-run notice, and a short list of video IDs they skipped, so those videos stay out of the feed for 14 days.
```

**Permission justification, host permission `https://www.youtube.com/*`:**

```text
The extension runs only on YouTube: it replaces the page with the swipe feed, drives YouTube's own player, and loads the user's feeds from YouTube. Before starting by itself it checks whether another YouTube tab is playing sound, so it doesn't play over that tab.
```

**Remote code:** No, I am not using remote code.

**Data usage, tick:**

- Authentication information: YouTube's sign-in cookies, read in the tab to sign requests to YouTube, as YouTube's own page does. Sent only to YouTube.
- Website content: feeds, titles, comments and other YouTube data the extension shows.
- Web browsing history: the local list of video IDs skipped within a few seconds, kept in the browser for 14 days and never sent anywhere.

**Certify all three:** no sale or transfer to third parties outside the approved use cases, no use unrelated to the single
purpose, no use for creditworthiness or lending.

**Privacy policy URL:** the public address of `PRIVACY.md` (card INST-019 on the board).

## Distribution tab

Free. All regions. Visibility: Unlisted for a first release with people you know, or Public (card INST-020 on the board).

## Test instructions tab

```text
No account or sign-in is needed. Open https://www.youtube.com/ and choose "Agree and start" on the notice. Pick a topic if the Home feed is empty, then press the Down arrow or scroll to move to the next video. Press Esc to return to regular YouTube. Signed in, the same flow uses the account's own feeds.
```

## Why the screenshots use these films

Only animated Creative Commons films appear. Footage or faces of real creators would suggest they endorse Instant, and
the store bars implied endorsement and content that infringes others' rights. Re-create the shots with
`node harness/store-shots.cjs`.
