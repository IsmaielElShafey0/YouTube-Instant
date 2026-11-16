// Chrome Web Store screenshots: the real extension in a real browser at exactly 1280×800, signed out, in a throwaway
// profile. Only Blender's animated Creative Commons films appear (docs/store-listing.md credits them): a real person's
// footage or face would suggest they endorse Instant. Frames come from the first half minute: YouTube cuts off a
// signed-out test browser after that, and seeking ahead fails.
//   node harness/store-shots.cjs      (EXT=<dir> overrides the extension folder, OUT=<dir> the output folder)
'use strict';
const path = require('path'), fs = require('fs'), os = require('os');
function loadPlaywright() {
  for (const t of [process.env.YTI_PLAYWRIGHT, 'playwright'].filter(Boolean)) { try { return require(t); } catch { /* next */ } }
  throw new Error('Playwright not found: npm i playwright, or set YTI_PLAYWRIGHT=<path to node_modules/playwright>');
}
const { chromium } = loadPlaywright();
const EXT = process.env.EXT || path.resolve(__dirname, '..', 'extension');
const OUT = process.env.OUT || path.resolve(__dirname, '..', 'docs', 'store');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yti-shots-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: 'en-US',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required', '--lang=en-US'],
  });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 10000 });
  await sw.evaluate(() => chrome.storage.local.set({ state: { consented: true, onboarded: true } }));   // past the first-run cards
  await ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null);
  const page = await ctx.newPage();
  for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {});
  await page.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded' });
  if (/consent\./.test(page.url())) throw new Error('Cookie-consent page: stopping without accepting anything');
  await page.addStyleTag({ content: 'ytd-popup-container { display: none !important; }' });   // YouTube's Premium promo
  await page.waitForTimeout(4000);

  const st = () => page.evaluate(() => {
    const mp = document.querySelector('ytd-watch-flexy #movie_player');
    let ps = null, t = 0;
    try { ps = mp.getPlayerState(); t = mp.getCurrentTime(); } catch { /* not ready */ }
    return { ps, t, ad: !!(mp && mp.classList.contains('ad-showing')), hidden: document.documentElement.classList.contains('yti-player-hidden'),
      channel: (document.querySelector('#yti-root .yti-ch-name') || {}).textContent || '', title: (document.querySelector('#yti-root .yti-title') || {}).textContent || '' };
  });
  const playing = async (ms = 90000) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const s = await st();
      if (s.ps === 1 && !s.ad && !s.hidden) return s;
      // A skippable ad: Instant focuses YouTube's Skip button, Enter presses it.
      if (s.ad && await page.evaluate(() => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.ytp-skip-ad-button')))) await page.keyboard.press('Enter');
      await page.waitForTimeout(500);
    }
    throw new Error('no video played');
  };
  const wake = async () => { await page.mouse.move(640, 300); await page.mouse.move(660, 320); await page.waitForTimeout(350); };

  /** A film from Blender's own channel, at a frame worth showing, paused, with YouTube's controls out of the way. */
  async function film(query, at) {
    await wake();
    await page.locator('.yti-search-btn').click();
    await page.keyboard.type(query);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(2500);
    let s = await playing();
    for (let i = 0; i < 8 && !/^blender/i.test(s.channel); i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(2500); s = await playing(); }
    if (!/^blender/i.test(s.channel)) throw new Error(`no Blender film for "${query}": ${s.channel}`);
    // It plays on to that moment.
    let there = false;
    for (const end = Date.now() + (at + 40) * 1000; Date.now() < end && !there; await page.waitForTimeout(250)) {
      const p = await st();
      there = p.ps === 1 && !p.ad && p.t >= at;
    }
    if (!there) throw new Error(`"${query}" never reached ${at} s`);
    await page.keyboard.press('k');
    await page.mouse.move(6, 420);    // off the player: YouTube's control bar fades away
    await page.waitForTimeout(3800);
    log(s.channel, '|', s.title);
    return s;
  }
  const shot = async (name) => { await page.screenshot({ path: path.join(OUT, name) }); log(name); };

  await film('Big Buck Bunny Blender', Number(process.env.BUNNY || 22));
  await shot('1-feed.png');
  await wake();
  await page.locator('#yti-root .yti-clear-btn').click();
  await page.mouse.move(6, 420);
  await page.waitForTimeout(1200);
  await shot('3-clean-view.png');
  await wake();
  await page.locator('#yti-root .yti-clear-btn').click();   // the overlay back
  await page.waitForTimeout(400);
  // Thumbnail mode: T, shot while its toast still names the key. The film's largest thumbnail has loaded by then.
  await page.keyboard.press('t');
  await page.waitForFunction(() => { const i = document.querySelector('#movie_player > .yti-cover.yti-on .yti-cover-img'); return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 });
  await page.mouse.move(6, 420);
  await page.waitForTimeout(900);
  await shot('6-thumbnail-mode.png');
  await page.keyboard.press('t');
  await page.waitForTimeout(1800);

  await film('Sintel Blender open movie', Number(process.env.SINTEL || 24));
  await wake();
  await page.keyboard.press('d');   // the details panel
  await page.waitForTimeout(900);
  await page.mouse.move(6, 420);
  await page.waitForTimeout(1200);
  await shot('2-details.png');
  await page.keyboard.press('d');
  await page.waitForTimeout(500);

  await wake();
  await page.locator('#yti-root button[aria-label="Settings"]').first().click();
  await page.waitForTimeout(800);
  await page.mouse.move(6, 420);
  await page.waitForTimeout(500);
  await shot('4-settings.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.keyboard.press('?');
  await page.waitForTimeout(800);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.waitForTimeout(200);
  await shot('5-shortcuts.png');

  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
