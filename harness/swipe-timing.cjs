// Swipe speed: 12 consecutive ↓ swipes on live youtube.com (signed out, throwaway profile). Per swipe, from the page's
// own clock (performance.now(), recorded in the page, so the numbers don't depend on how often the script looks):
//   dispatch = key press → YouTube's yt-navigate-start (Instant's work before YouTube navigates)
//   youtube  = yt-navigate-start → YouTube's player reports PLAYING for the next video (request, load, start)
//   reveal   = PLAYING → Instant shows the player (html.yti-player-hidden removed)
//   ms       = key press → the next video plays and shows (a swipe whose next video starts with an ad is left out)
// Prints the medians at the end.
//   node harness/swipe-timing.cjs [label]      (EXT=<dir> overrides the extension folder, TOPIC=<0-7> the topic,
//                                               DWELL=<ms> the wait after each swipe: 4700 by default, so the next
//                                               video is preloaded 2.5 s after one starts; 500 swipes before that)
'use strict';
const path = require('path'), fs = require('fs'), os = require('os');
function loadPlaywright() {
  for (const t of [process.env.YTI_PLAYWRIGHT, 'playwright'].filter(Boolean)) { try { return require(t); } catch { /* next */ } }
  throw new Error('Playwright not found: npm i playwright, or set YTI_PLAYWRIGHT=<path to node_modules/playwright>');
}
const { chromium } = loadPlaywright();
const EXT = process.env.EXT || path.resolve(__dirname, '..', 'extension');
const tag = process.argv[2] || 'swipes';

// MAIN world, before YouTube's scripts: the key press, YouTube's navigation start, its player's state changes and
// Instant's reveal of the player, each with the page's clock.
const INIT = () => {
  window.__sw = [];
  const now = () => performance.now();
  window.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') window.__sw.push({ k: 'key', t: now() }); }, true);
  document.addEventListener('yt-navigate-start', () => window.__sw.push({ k: 'navstart', t: now() }));
  let bound = null;
  setInterval(() => {
    const p = document.querySelector('ytd-watch-flexy #movie_player');
    if (!p || p === bound || typeof p.addEventListener !== 'function') return;
    bound = p;
    p.addEventListener('onStateChange', (st) => {
      let v = null;
      try { v = p.getVideoData().video_id; } catch { /* not ready */ }
      window.__sw.push({ k: 'state', t: now(), st, v, ad: p.classList.contains('ad-showing') });
    });
  }, 50);
  const watch = () => {
    let was = document.documentElement.classList.contains('yti-player-hidden');
    new MutationObserver(() => {
      const h = document.documentElement.classList.contains('yti-player-hidden');
      if (h !== was) { was = h; window.__sw.push({ k: h ? 'hide' : 'reveal', t: now() }); }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  };
  if (document.documentElement) watch(); else document.addEventListener('readystatechange', watch, { once: true });
};

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yti-swipes-'));
  const ctx = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1366, height: 768 }, locale: 'en-US',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required', '--lang=en-US'] });
  await ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null);
  const page = await ctx.newPage();
  for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {});
  await page.addInitScript(INIT);
  const vid = () => page.evaluate(() => { const mp = document.querySelector('ytd-watch-flexy #movie_player'); try { return mp.getVideoData().video_id; } catch { return null; } });
  await page.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded' });
  await page.locator('.yti-msg .yti-btn-primary', { hasText: 'Agree' }).click({ timeout: 20000 });   // the first-run notice
  await page.waitForSelector('.yti-msg .yti-topic', { timeout: 20000 });
  await page.locator('.yti-msg .yti-topic').nth(Number(process.env.TOPIC || 0)).click();
  await page.waitForTimeout(4000);
  const gotIt = page.locator('.yti-coach:not([hidden]) .yti-btn-primary');
  if (await gotIt.count()) await gotIt.click();
  const rows = [];
  for (let i = 0; i < 12; i++) {
    const before = await vid();
    await page.evaluate(() => { window.__sw = []; });
    await page.keyboard.press('ArrowDown');
    // Until the next video plays its content and Instant shows it: 16 s at most (an ad may never start headless).
    let ev = [];
    const find = () => {
      const key = ev.find((e) => e.k === 'key');
      const play = ev.find((e) => e.k === 'state' && e.st === 1 && !e.ad && e.v && e.v !== before);
      const rev = key && ev.filter((e) => e.k === 'reveal' && e.t >= key.t).pop();
      return { key, nav: ev.find((e) => e.k === 'navstart'), play, rev };
    };
    for (const t0 = Date.now(); Date.now() - t0 < 16000; await page.waitForTimeout(100)) {
      ev = await page.evaluate(() => window.__sw.slice());
      const f = find();
      if (f.play && f.rev) break;
    }
    const { key, nav, play, rev } = find();
    // An ad that never starts (headless Chromium) reports no state change: look at the player too.
    const adNow = await page.evaluate(() => { const mp = document.querySelector('ytd-watch-flexy #movie_player'); return !!(mp && mp.classList.contains('ad-showing')); });
    const ad = adNow || ev.some((e) => e.k === 'state' && e.ad);
    const r = (x) => (Number.isFinite(x) ? Math.round(x) : null);
    const row = {
      i, vid: (play && play.v) || null, ad, stalled: !(play && rev),
      dispatch: key && nav ? r(nav.t - key.t) : null,
      youtube: nav && play ? r(play.t - nav.t) : null,
      reveal: play && rev ? r(rev.t - play.t) : null,
      ms: key && play && rev ? r(Math.max(play.t, rev.t) - key.t) : null,
    };
    rows.push(row);
    console.log(tag, JSON.stringify(row));
    await page.waitForTimeout(Number(process.env.DWELL || 4700)); // by default, let the preload (2.5 s after start) happen
  }
  const ok = rows.filter((x) => !x.ad && x.ms !== null);
  const med = (k) => { const a = ok.map((x) => x[k]).filter((x) => x !== null).sort((a, b) => a - b); return a.length ? a[Math.floor(a.length / 2)] : null; };
  console.log(tag, 'SUMMARY played', rows.filter((x) => x.ms !== null).length, '/', rows.length, 'stalled', rows.filter((x) => x.stalled).length, 'ads', rows.filter((x) => x.ad).length,
    '| without an ad: median ms', med('ms'), '= dispatch', med('dispatch'), '+ youtube', med('youtube'), '+ reveal', med('reveal'));
  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
})();
