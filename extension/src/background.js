// Service worker (no DOM): first-run tab, the Alt+Shift+Y command, "open YouTube with Instant" for the popup, the
// skip list's cleanup, and whether another YouTube tab plays with sound (before an auto-start).
'use strict';

const HOME = 'https://www.youtube.com/';
// Pages the content scripts run on: the manifest's matches minus its exclude_matches.
const isInstantPage = (url) => /^https:\/\/www\.youtube\.com\/(?!embed\/|live_chat|tv)/.test(url || '');
const NO_RECEIVER = /Receiving end does not exist|Could not establish connection/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Message the tab's content script → {ok: false} only when nothing listens there (yet). */
async function ask(tabId, msg) {
  try { return { ok: true, res: await chrome.tabs.sendMessage(tabId, msg) }; } catch (e) {
    return { ok: !NO_RECEIVER.test(String(e && e.message)), res: undefined };
  }
}

/**
 * Open YouTube in a new tab (or reload `tabId`, a YouTube tab that predates the extension and so has no content
 * script), then make sure Instant opens there even when auto-start is off, with `feed` when the popup asked for one.
 */
async function launch(tabId, feed) {
  let id = tabId;
  if (id) await chrome.tabs.reload(id);
  else id = (await chrome.tabs.create({ url: HOME })).id;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) return; // closed meanwhile
    if (tab.status !== 'complete') continue;
    const status = await ask(id, { type: 'yti:status' });
    if (!status.ok) continue;
    // Already open by itself (auto-start on Home): only a feed asked for is still to come.
    if (!(status.res && status.res.active) || feed) await ask(id, feed ? { type: 'yti:open', feed } : { type: 'yti:open' });
    return;
  }
}

// Quick-skipped video ids (app.js "seen memory") expire after 14 days. The content script drops old ones when
// YouTube opens; this also does it when the browser starts, for someone who stops visiting YouTube.
const SEEN_DAYS = 14;
function pruneSeen() {
  chrome.storage.sync.get('settings', (cfg) => {
    // Switched off (maybe on another device while this one was closed): no list at all.
    if (cfg && cfg.settings && cfg.settings.seenMemory === false) { chrome.storage.local.remove('seen'); return; }
    chrome.storage.local.get('seen', (res) => {
      const seen = res && res.seen;
      if (!seen) return;
      const cutoff = Date.now() - SEEN_DAYS * 86400000;
      const keep = Object.fromEntries(Object.entries(seen).filter(([, t]) => t > cutoff));
      if (Object.keys(keep).length === Object.keys(seen).length) return;
      chrome.storage.local.set({ seen: keep }, () => {
        // Switched off (synced from another device) while this ran: its deletion may have come before this write.
        chrome.storage.sync.get('settings', (c) => { if (c && c.settings && c.settings.seenMemory === false) chrome.storage.local.remove('seen'); });
      });
    });
  });
}
chrome.runtime.onStartup.addListener(pruneSeen);

// Turning off "Don't repeat videos I skipped" deletes the list on every device the setting syncs to, whether or not
// YouTube is open there.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync' || !changes.settings) return;
  const off = (s) => !!s && s.seenMemory === false;
  if (!off(changes.settings.oldValue) && off(changes.settings.newValue)) chrome.storage.local.remove('seen');
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: HOME });
  else pruneSeen();
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-instant') return;
  const target = tab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  // A YouTube tab without our content script (opened before install) just ignores the toggle.
  if (target && isInstantPage(target.url)) await ask(target.id, { type: 'yti:toggle' });
  else await launch().catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  // From a YouTube tab about to auto-start: whether another YouTube tab plays with sound, by the browser's own sound
  // indicator (a tab the user muted doesn't count), and how many other YouTube tabs could answer that themselves.
  // Only YouTube tabs are looked at (the host permission).
  if (msg.type === 'yti:audible') {
    const self = sender && sender.tab ? sender.tab.id : null;
    // (Tab addresses are visible to the extension only for YouTube tabs, so the url test also holds where a browser
    // ignores the query's url filter.)
    chrome.tabs.query({ url: 'https://www.youtube.com/*' }).then((tabs) => {
      const others = tabs.filter((t) => t.id !== self && /^https:\/\/www\.youtube\.com\//.test(t.url || ''));
      sendResponse({
        playing: others.some((t) => t.audible && !(t.mutedInfo && t.mutedInfo.muted)),
        others: others.filter((t) => isInstantPage(t.url) && !t.discarded).length,   // Instant runs there
      });
    }, () => sendResponse({ playing: null }));
    return true;
  }
  // From the popup: {type: 'yti:launch', tabId?, feed?}. Content scripts (sender.tab set) can't ask for it.
  if (msg.type !== 'yti:launch' || (sender && sender.tab)) return;
  const feed = ['home', 'subscriptions', 'watchlater'].includes(msg.feed) ? msg.feed : null;
  launch(Number.isInteger(msg.tabId) ? msg.tabId : null, feed).catch(() => {});
  sendResponse({ ok: true });
});
