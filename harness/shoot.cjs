// Screenshots every harness state with Playwright and runs layout sanity checks.
//   node harness/shoot.cjs [outDir] [--only=playing,drawer-comments] [--sizes=1366x768,1920x1080]
// Playwright is resolved from `require('playwright')`, or from the folder in $YTI_PLAYWRIGHT.
'use strict';
const path = require('path');
const fs = require('fs');

function loadPlaywright() {
  const tries = [process.env.YTI_PLAYWRIGHT, 'playwright'].filter(Boolean);
  for (const t of tries) { try { return require(t); } catch { /* next */ } }
  throw new Error('Playwright not found: npm i playwright, or set YTI_PLAYWRIGHT=<path to node_modules/playwright>');
}
const { chromium } = loadPlaywright();

const args = process.argv.slice(2);
const flag = (name) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=')[1] : null; };
const OUT = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(__dirname, 'shots'));
const ONLY = flag('only') ? flag('only').split(',') : null;
const PAGE = 'file:///' + path.join(__dirname, 'view.html').replace(/\\/g, '/');

const STATES = ['playing', 'poster', 'loading', 'drawer-details', 'drawer-chapters', 'drawer-comments', 'queue', 'clear', 'empty', 'unplayable', 'error', 'end',
  'signin', 'settings', 'help', 'onboarding', 'immersive', 'ad', 'paused', 'idle', 'unmute', 'search', 'related', 'loggedout', 'liked',
  'launcher', 'toast', 'aspect43', 'arabic', 'cover', 'sleep'];
// Interactive scenarios: [name, state, fn(page)]
// Swipes are frozen at a fixed point of the 320 ms animation (a screenshot takes longer than the animation).
const midSlide = (ms) => async (p) => { await p.evaluate((ms) => { window.__yti.next(); window.__yti.freezeSlide(ms); }, ms); await p.waitForTimeout(500); };
const FLOWS = [
  ['slide-mid', 'playing', midSlide(70)],
  ['slide-mid-orderB', 'playing&order=b', midSlide(70)],
  ['slide-late', 'playing', midSlide(160)],
  ['slide-after', 'playing', async (p) => { await p.evaluate(() => window.__yti.next()); await p.waitForTimeout(1600); }],
  ['upnext-hover', 'playing', async (p) => { await p.hover('.yti-nav-btn[aria-label="Next video"]'); await p.waitForTimeout(700); }],
  ['progress-hover', 'playing', async (p) => {
    const b = await p.locator('.yti-pg-hit').boundingBox();
    await p.mouse.move(b.x + b.width * 0.38, b.y + 12); await p.waitForTimeout(400);
  }],
  ['search-open', 'playing', async (p) => { await p.click('.yti-search-btn'); await p.keyboard.type('deep sea anglerfish'); await p.waitForTimeout(400); }],
  ['rail-focus', 'playing', async (p) => { await p.focus('.yti-rail-btn[data-action="save"]'); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab'); await p.waitForTimeout(200); }],
  ['launcher-light', 'launcher&theme=light', async (p) => { await p.waitForTimeout(300); }],
  ['tip-topbar', 'playing', async (p) => { await p.hover('.yti-clear-btn'); await p.waitForTimeout(700); }],
  ['tip-rail', 'playing', async (p) => { await p.hover('.yti-rail-btn[data-action="save"]'); await p.waitForTimeout(700); }],
  ['tip-cover', 'playing', async (p) => { await p.hover('.yti-cover-btn'); await p.waitForTimeout(700); }],
  ['cover-toast', 'playing', async (p) => { await p.keyboard.press('t'); await p.waitForTimeout(500); }],
  ['accent-ocean', 'liked&accent=ocean', async (p) => { await p.waitForTimeout(200); }],
  ['accent-violet-settings', 'settings&accent=violet', async (p) => { await p.locator('.yti-settings .yti-modal-body').evaluate((el) => { el.scrollTop = 420; }); await p.waitForTimeout(300); }],
  ['accent-emerald-queue', 'queue&accent=emerald', async (p) => { await p.waitForTimeout(200); }],
];

const SIZES = (flag('sizes') || '1366x768,1920x1080').split(',').map((s) => s.split('x').map(Number));
const EXTRA = [ // narrow + very large passes for the layouts that change the most
  [900, 700, ['playing', 'drawer-comments', 'queue', 'help', 'settings', 'immersive', 'ad', 'search', 'empty', 'unmute', 'cover', 'sleep']],
  [2560, 1440, ['playing', 'drawer-chapters']],
  [1366, 600, ['playing']],
];

async function settle(page) {
  await page.waitForSelector('html[data-harness-ready]', { timeout: 15000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(async () => {
    const imgs = [...document.images].filter((i) => i.src && i.getClientRects().length);
    await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); }))));
  });
  await page.waitForTimeout(900);
}

/** Geometry checks: player matches the stage, key groups don't overlap, nothing scrolls sideways. */
async function check(page) {
  return page.evaluate(() => {
    const out = [];
    const cs = getComputedStyle(document.documentElement);
    const v = (k) => parseFloat(cs.getPropertyValue(k));
    const stage = { x: v('--yti-x'), y: v('--yti-y'), w: v('--yti-w'), h: v('--yti-h') };
    const active = document.documentElement.classList.contains('yti-active');
    const vis = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (!r.width || !r.height || st.visibility === 'hidden' || +st.opacity === 0 || el.closest('[hidden]')) return null;
      return r;
    };
    if (active) {
      const p = document.querySelector('#movie_player').getBoundingClientRect();
      const off = Math.max(Math.abs(p.x - stage.x), Math.abs(p.y - stage.y), Math.abs(p.width - stage.w), Math.abs(p.height - stage.h));
      if (off > 1) out.push(`player rect ${p.x},${p.y} ${p.width}x${p.height} != stage ${stage.x},${stage.y} ${stage.w}x${stage.h}`);
      const card = document.querySelector('.yti-slot-cur').getBoundingClientRect();
      const sliding = document.querySelector('#yti-root').classList.contains('yti-is-sliding');
      if (!sliding && (Math.abs(card.x - stage.x) > 1 || Math.abs(card.y - stage.y) > 1)) out.push('current poster card not aligned with the stage');
      const pairs = [['.yti-rail', '.yti-nav'], ['.yti-info', '.yti-rail'], ['.yti-info', '.yti-nav'], ['.yti-brand', '.yti-center'], ['.yti-center', '.yti-actions'],
        ['.yti-chips', '.yti-topbar .yti-actions'], ['.yti-rail', '.yti-drawer.yti-open'], ['.yti-nav', '.yti-drawer.yti-open'], ['.yti-info', '.yti-badges'],
        ['.yti-progress .yti-pg-row', '.yti-rail'], ['.yti-rail', '.yti-topbar'], ['.yti-nav', '.yti-topbar']];
      for (const [a, b] of pairs) {
        const ra = vis(document.querySelector(`#yti-root ${a}`)), rb = vis(document.querySelector(`#yti-root ${b}`));
        if (!ra || !rb) continue;
        const ix = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), iy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ix > 1 && iy > 1) out.push(`overlap ${a} x ${b}: ${Math.round(ix)}x${Math.round(iy)}`);
      }
      // rail items must stay inside the viewport
      for (const el of document.querySelectorAll('#yti-root .yti-rail-btn:not([hidden]), #yti-root .yti-nav-btn')) {
        const r = vis(el);
        if (r && (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth)) out.push(`${el.getAttribute('aria-label')} outside viewport`);
      }
      // overlay-mode rail: must not sit over YouTube's control bar (bottom 64px of the video)
      const rail = vis(document.querySelector('#yti-root .yti-rail'));
      if (rail && document.querySelector('#yti-root').classList.contains('yti-is-overlay') && rail.bottom > stage.y + stage.h - 60) out.push('rail covers YouTube controls');
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push('horizontal overflow');
    const rootCls = document.querySelector('#yti-root').className;
    return { issues: out, stage, rootCls };
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const jobs = [];
  for (const [w, hgt] of SIZES) {
    for (const s of STATES) jobs.push({ w, h: hgt, state: s, name: s });
    for (const [name, state, fn] of FLOWS) jobs.push({ w, h: hgt, state, name, fn });
  }
  for (const [w, hgt, list] of EXTRA) for (const s of list) jobs.push({ w, h: hgt, state: s, name: s });
  jobs.push({ w: 1366, h: 768, state: 'playing', name: 'slide-reduced', reduced: true, fn: midSlide(60) });

  let failures = 0;
  for (const job of jobs) {
    if (ONLY && !ONLY.includes(job.name)) continue;
    const ctx = await browser.newContext({ viewport: { width: job.w, height: job.h }, deviceScaleFactor: 1, reducedMotion: job.reduced ? 'reduce' : 'no-preference' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    const freeze = job.fn && /slide/.test(job.name) ? '' : '&freeze=1';
    await page.goto(`${PAGE}?state=${job.state}${freeze}`);
    await settle(page);
    if (job.fn) await job.fn(page);
    const file = path.join(OUT, `${job.name}-${job.w}x${job.h}.png`);
    await page.screenshot({ path: file });
    const res = await check(page);
    const issues = [...res.issues, ...errors];
    if (issues.length) failures++;
    console.log(`${issues.length ? 'WARN' : 'ok  '} ${path.basename(file)}${issues.length ? '\n       - ' + issues.join('\n       - ') : ''}`);
    await ctx.close();
  }
  await browser.close();
  console.log(`\n${failures ? failures + ' screenshot(s) with warnings' : 'all clean'} -> ${OUT}`);
})().catch((e) => { console.error(e); process.exit(1); });
