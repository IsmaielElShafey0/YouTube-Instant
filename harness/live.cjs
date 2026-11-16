// Live smoke test of the whole unpacked extension on real youtube.com, in a throwaway profile (never your own):
//   node harness/live.cjs [outDir]
// Logged out, Home is empty, so it picks the first topic of the sign-in message, plays, swipes ↓, opens Details,
// and checks that the real #movie_player sits on the stage rect and that no YouTube chrome shows through.
// Stops (without clicking anything) if YouTube shows a cookie-consent page.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');

function loadPlaywright() {
  for (const t of [process.env.YTI_PLAYWRIGHT, 'playwright'].filter(Boolean)) { try { return require(t); } catch { /* next */ } }
  throw new Error('Playwright not found: npm i playwright, or set YTI_PLAYWRIGHT=<path to node_modules/playwright>');
}
const { chromium } = loadPlaywright();
const EXT = path.resolve(__dirname, '..', 'extension');
const OUT = path.resolve(process.argv[2] || path.join(__dirname, 'shots'));

/** YouTube elements (outside the player and dialogs) that are still visible under html.yti-active. */
function leaks() {
  const out = [];
  const allowed = (el) => el.closest('#movie_player, ytd-popup-container');
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) walk(el.shadowRoot);
      if (allowed(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible' || cs.display === 'none' || +cs.opacity === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
      const p = el.parentElement;
      if (p && !allowed(p) && p.closest('ytd-app') && getComputedStyle(p).visibility === 'visible') continue; // report chain tops only
      out.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} @${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  };
  const app = document.querySelector('ytd-app');
  if (app) walk(app);
  return out;
}

function state() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k) => parseFloat(cs.getPropertyValue(k));
  const mp = document.querySelector('ytd-watch-flexy #movie_player');
  const r = mp && mp.getBoundingClientRect();
  const stage = { x: v('--yti-x'), y: v('--yti-y'), w: v('--yti-w'), h: v('--yti-h') };
  return {
    url: location.pathname + location.search,
    active: document.documentElement.classList.contains('yti-active'),
    playerOnStage: !!r && Math.abs(r.x - stage.x) < 1 && Math.abs(r.y - stage.y) < 1 && Math.abs(r.width - stage.w) < 1 && Math.abs(r.height - stage.h) < 1,
    message: (document.querySelector('.yti-msg:not([hidden]) .yti-msg-title') || {}).textContent || null,
    title: (document.querySelector('#yti-root .yti-info:not([hidden]) .yti-title') || {}).textContent || null,
  };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yti-live-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 1366, height: 768 }, locale: 'en-US',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required', '--lang=en-US'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const step = async (name) => {
    const s = await page.evaluate(state);
    const l = await page.evaluate(leaks);
    await page.screenshot({ path: path.join(OUT, `live-${name}-1366x768.png`) });
    console.log(`${name.padEnd(8)} ${JSON.stringify(s)}${l.length ? '\n         LEAKS: ' + l.join(', ') : ''}`);
  };
  try {
    await page.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded' });
    if (/consent\./.test(page.url())) { console.log('Cookie-consent page shown: stopping without accepting anything.'); return; }
    await page.locator('.yti-msg .yti-btn-primary', { hasText: 'Agree' }).click({ timeout: 20000 }).catch(() => {});   // the first-run notice
    await page.waitForTimeout(9000);
    await step('home');
    const topic = page.locator('.yti-msg .yti-topic').first();
    if (!(await topic.count())) { console.log('No topic buttons (signed-in profile or a different message).'); return; }
    await topic.click();
    await page.waitForTimeout(12000);
    const gotIt = page.locator('.yti-coach:not([hidden]) .yti-btn-primary');
    if (await gotIt.count()) await gotIt.click();
    await page.waitForTimeout(1000);
    await step('playing');
    await page.mouse.move(420, 320);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(8000);
    await step('next');
    await page.keyboard.press('d');
    await page.waitForTimeout(2500);
    await step('details');
  } finally {
    if (errors.length) console.log('page errors:\n  ' + errors.join('\n  '));
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
