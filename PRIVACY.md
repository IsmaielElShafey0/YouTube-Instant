# Privacy notice: Instant

_Last updated: 5 November 2026_

Instant is a browser extension that changes how www.youtube.com looks and works in your own browser.
It has no servers, no accounts, no analytics and no advertising of its own. The developer receives no data from it.

The first time you open Instant, it tells you what it uses and asks you to agree, before it uses your YouTube sign-in.
If you choose **Not now**, it stays closed and YouTube works as usual.

## What it reads

- **YouTube pages and data** on `https://www.youtube.com/*` only: the page's configuration, that is the request
  context YouTube's own page sends with its API calls (language, region, client and browser version, operating
  system and device details, the address of the page and the IP address YouTube recorded for this visit) and the
  visitor and session identifiers in it (visitor ID, session index, delegated page or channel ID and its delegation
  context, user session ID); and the videos in your feeds, search results, comments, chapters and the like, so it
  can show them in its swipe feed. The configuration and identifiers go only into requests to `www.youtube.com`,
  as YouTube's own page sends them.
- **YouTube's sign-in cookies** (`SAPISID`, `__Secure-1PAPISID`, `__Secure-3PAPISID`), read inside the YouTube tab
  to sign YouTube API requests as you, the same way the YouTube website signs its own requests.
- **Whether another YouTube tab is playing sound**, just before Instant would start by itself, so it doesn't play
  over that tab: the browser's own sound indicator for your YouTube tabs and how many YouTube tabs are open (asked
  through the extension's background service worker), and the other YouTube tabs' own answer (a message between
  your YouTube tabs, inside the browser). Nothing about other sites, and nothing is kept.

## Where data goes

Only to YouTube (Google):

- API requests to `https://www.youtube.com/youtubei/v1/…` for feeds, search, watch-page data and comments, and the
  account actions you choose (like or dislike, Watch later, subscribe, "Not interested"). Your sign-in cookies are
  used only to sign these requests and are never sent anywhere else.
- Thumbnail and avatar images from YouTube's image servers (`i.ytimg.com`, `yt3.ggpht.com`,
  `yt3.googleusercontent.com`).

Nothing is sent to the developer or to any other third party. Playback itself is YouTube's own player, under
YouTube's own privacy policy. Because of that, every video you land on in Instant counts as a view on YouTube:
signed in, YouTube records it in your watch history (if your history is on); signed out, YouTube ties it to this
browser and uses it for its recommendations, just as if you had opened it on YouTube.

## What it stores, and where

All of it stays in your browser profile, except that Chrome sync (if you use it) also keeps your settings in your
Google Account:

| What | Where | How long |
|---|---|---|
| Your settings | `chrome.storage.sync` (synced by Chrome if you use Chrome sync) | Until you change them or uninstall |
| Whether you've agreed to the first-run notice and seen the intro | `chrome.storage.local` | Until uninstall |
| IDs of videos you skipped within a few seconds, with the time | `chrome.storage.local` | 14 days (older ones are removed when the browser starts and when YouTube opens); deleted at once if you turn off **Don't repeat videos I skipped**, also on your other devices where that setting syncs |
| One auto-start flag (so YouTube doesn't flash before Instant starts) | YouTube's `localStorage`, and the extension's own `localStorage` once the toolbar popup has been opened | Until you clear youtube.com's site data: the extension rewrites it each time YouTube opens and never removes it, also not when you uninstall (the extension's own copy goes with the extension) |
| Tab flags: Instant closed in this tab, ⚡ button hidden, which feed is open (so reloading the page returns to it) | YouTube's `sessionStorage` | Until the tab closes (a tab the browser restores keeps them) |

Videos you skip in incognito windows are never recorded. Settings you change there, and the note that you've seen
the intro, are saved as usual, because Chrome gives an extension the same storage in regular and incognito
windows. Uninstalling the extension deletes everything it stored in `chrome.storage`. The auto-start flag stays in
youtube.com's own storage until you clear that site's data.

## Permissions

- `storage`: to save the settings and notes above.
- Access to `https://www.youtube.com/*`: to run on YouTube, and to see which tabs are on YouTube and whether one is
  playing sound. The extension cannot read any other site.

## Limited Use

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the
Limited Use requirements. Instant uses your data only to provide its swipe feed. It doesn't sell it, transfer it, or use
it for advertising.

## Contact

Questions or requests: open an issue in this project's repository.
