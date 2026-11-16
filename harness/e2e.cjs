// End-to-end check of the whole unpacked extension on live youtube.com, signed out, in a throwaway profile (never
// your own). Drives ~105 checks: boot, sign-in message, topics, swipes (keys, wheel), going back, search, a second
// tab, a narrow window, drawer, help (focus trap, keys after a click on its text), Settings used with the mouse, the
// overlay's fade, hiding the overlay, thumbnail mode, the sleep timer, refreshing the feed, the break reminder, non-Latin keyboard layouts,
// single-key shortcuts off, YouTube's own player menu, immersive (control bar width), YouTube's own full screen
// (also the shortcut pressed twice), exit/relaunch/reload (also a swipe right after it, and a feed that fails to
// load), the ⚡ button in a short window (also during a page load), "Swipe these" on a search page, popup messages,
// a later link in the same tab, a reload on any page, YouTube's miniplayer, another tab answering late, and ad
// handling (when YouTube serves ads; Enter on its Skip button).
//   node harness/e2e.cjs [--headed]      (EXT=<dir> overrides the extension folder; screenshots go to $TMP/yti-e2e)
// Stops without clicking anything if YouTube shows a cookie-consent page.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
function loadPlaywright() {
  for (const t of [process.env.YTI_PLAYWRIGHT, 'playwright'].filter(Boolean)) { try { return require(t); } catch { /* next */ } }
  throw new Error('Playwright not found: npm i playwright, or set YTI_PLAYWRIGHT=<path to node_modules/playwright>');
}
const { chromium } = loadPlaywright();

const EXT = process.env.EXT || path.resolve(__dirname, '..', 'extension');
const SHOTS = path.join(os.tmpdir(), 'yti-e2e');
fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });
const headed = process.argv.includes('--headed');
const t0 = Date.now();
const log = (...a) => console.log(`${String(((Date.now() - t0) / 1000).toFixed(1)).padStart(6)}s`, ...a);
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: ok === true ? 'PASS' : ok === null ? 'SKIP' : 'FAIL', detail }); log(`${ok === true ? 'PASS' : ok === null ? 'SKIP' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yti-e2e-profile-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: !headed, viewport: { width: 1366, height: 768 }, locale: 'en-US',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required', '--lang=en-US'],
  });
  const errors = [];
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);
  // The extension opens a welcome tab on install (youtube.com); close it so messages reach our page.
  const welcome = await ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null);
  const page = await ctx.newPage();
  for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {});
  log(`welcome tab ${welcome ? 'seen: ' + welcome.url() : 'not seen'}; closed others`);
  page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !/youtube|ytimg|googlevideo|doubleclick|Failed to load resource/i.test(t)) errors.push(`[console.error] ${t.slice(0, 240)}`); if (/\[Instant\]/.test(t)) errors.push(`[${m.type()}] ${t.slice(0, 240)}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message.slice(0, 240)}`));
  page.on('response', (r) => { if (r.status() >= 400 && /youtube\.com\/youtubei/.test(r.url())) errors.push(`[http ${r.status()}] ${r.url().slice(0, 140)}`); });

  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  const st = () => page.evaluate(() => {
    const de = document.documentElement;
    const cs = getComputedStyle(de);
    const v = (k) => parseFloat(cs.getPropertyValue(k));
    const mp = document.querySelector('ytd-watch-flexy #movie_player');
    const r = mp && mp.getBoundingClientRect();
    const stage = { x: v('--yti-x'), y: v('--yti-y'), w: v('--yti-w'), h: v('--yti-h') };
    const vis = (sel) => { const el = document.querySelector(sel); if (!el) return false; const s = getComputedStyle(el); const rr = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && rr.width > 0 && rr.height > 0 && !el.closest('[hidden]'); };
    const toasts = [...document.querySelectorAll('#yti-root .yti-toasts > *, .yti-toasts > *')].map((t) => t.textContent.trim()).filter(Boolean);
    const lr = document.querySelector('#yti-launcher .yti-launch');
    const lrr = lr && lr.getBoundingClientRect();
    return {
      url: location.pathname + location.search,
      active: de.classList.contains('yti-active'),
      booting: de.classList.contains('yti-booting'),
      playerHidden: de.classList.contains('yti-player-hidden'),
      sliding: de.classList.contains('yti-sliding'),
      vid: mp && mp.getVideoData ? mp.getVideoData().video_id : null,
      pstate: mp && mp.getPlayerState ? mp.getPlayerState() : null,
      time: mp && mp.getCurrentTime ? Math.round(mp.getCurrentTime() * 10) / 10 : null,
      ad: !!(mp && mp.classList.contains('ad-showing')),
      onStage: !!r && Math.abs(r.x - stage.x) < 2 && Math.abs(r.y - stage.y) < 2 && Math.abs(r.width - stage.w) < 2 && Math.abs(r.height - stage.h) < 2,
      rect: r ? [r.x, r.y, r.width, r.height].map(Math.round) : null,
      msg: (document.querySelector('.yti-msg:not([hidden]) .yti-msg-title') || {}).textContent || null,
      topics: document.querySelectorAll('.yti-msg:not([hidden]) .yti-topic').length,
      coach: vis('.yti-coach'),
      drawer: !!document.querySelector('#yti-root.yti-drawer-open, #yti-root .yti-drawer.yti-open') || vis('#yti-root .yti-drawer'),
      help: !!document.querySelector('.yti-modal.yti-help.yti-open, .yti-help.yti-open'),
      modalOpen: !!document.querySelector('#yti-root .yti-modal.yti-open'),
      title: (document.querySelector('#yti-root .yti-info .yti-title') || {}).textContent || null,
      toasts,
      launcher: lrr && lrr.width > 0 ? { x: Math.round(lrr.x), y: Math.round(lrr.y), label: lr.textContent.trim() } : null,
      appVisible: getComputedStyle(document.querySelector('ytd-app') || de).visibility,
      rootScroll: (() => { const r = document.getElementById('yti-root'); return r ? r.scrollTop + r.scrollLeft : 0; })(),
      companion: (() => {
        const pa = document.querySelector('ytd-watch-flexy #player-ads');
        if (!pa) return null;
        const rr = pa.getBoundingClientRect(), cs2 = getComputedStyle(pa);
        return { vis: cs2.visibility, w: Math.round(rr.width), h: Math.round(rr.height), x: Math.round(rr.x), y: Math.round(rr.y), text: pa.innerText.trim().length };
      })(),
      // Ad labels, links and Skip: whether something of ours is on top of them ('covered'), or they sit outside
      // the player's box where nothing shows them ('outside', e.g. clipped by its rounded corners).
      ...(() => {
        const covered = [], outside = [];
        if (!mp || !mp.classList.contains('ad-showing')) return { adUiCovered: covered, adUiOutside: outside };
        const pr = mp.getBoundingClientRect();
        const ours = (el) => !!el.closest('#yti-root, #yti-backdrop, #yti-launcher');
        for (const sel of ['.ytp-ad-skip-button-modern', '.ytp-skip-ad-button', '.ytp-ad-player-overlay-layout__ad-info-container', '.ytp-ad-button', '.ytp-ad-info-hover-text-button', '.ytp-visit-advertiser-link', '.ytp-ad-avatar-lockup-card', '.ytp-ad-badge']) {
          for (const el of mp.querySelectorAll(sel)) {
            const b = el.getBoundingClientRect();
            if (b.width < 2 || b.height < 2 || getComputedStyle(el).visibility === 'hidden') continue;
            // YouTube parks its advertiser card just outside the player (--inactive), then slides it in: it does that
            // on regular YouTube too.
            if (el.classList.contains('ytp-ad-avatar-lockup-card--inactive')) continue;
            const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
            const hit = document.elementFromPoint(cx, cy);
            // YouTube's own popups (its Premium promo mealbar) over its ad are no layout problem of ours.
            if (!hit || mp.contains(hit) || hit.closest('ytd-popup-container, yt-mealbar-promo-renderer')) continue;
            const what = `${sel} [${[b.x, b.y, b.width, b.height].map(Math.round)}] in player [${[pr.x, pr.y, pr.width, pr.height].map(Math.round)}]`;
            if (ours(hit)) covered.push(`${what} <- ${(hit.id || hit.className || hit.tagName).toString().slice(0, 40)}`);
            else outside.push(`${what} <- ${(hit.id || hit.className || hit.tagName).toString().slice(0, 40)}`);
          }
        }
        return { adUiCovered: covered, adUiOutside: outside };
      })(),
      fs: document.fullscreenElement ? (document.fullscreenElement === de ? 'document' : document.fullscreenElement.id || document.fullscreenElement.tagName) : null,
      skipShown: !!mp && mp.classList.contains('ad-showing') && [...mp.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button')]
        .some((b) => { const cs = getComputedStyle(b); return b.getClientRects().length && cs.visibility !== 'hidden' && +cs.opacity > 0.5; }),
      adBadge: ((document.querySelector('#yti-root .yti-adbadge:not([hidden]) span') || {}).textContent || '').trim(),
      skipFocused: !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button')),
      counter: ((document.querySelector('#yti-root .yti-counter .yti-sr') || {}).textContent || '').trim(),
      ytMenu: !!document.querySelector('#yti-root.yti-yt-menu'),
      infoOpacity: (() => { const el = document.querySelector('#yti-root .yti-info'); return el ? +getComputedStyle(el).opacity : null; })(),
      ytBarW: (() => { const b = mp && mp.querySelector('.ytp-chrome-bottom'); return b ? Math.round(b.getBoundingClientRect().width) : null; })(),
      stageW: v('--yti-w'),
      theater: !!document.querySelector('ytd-watch-flexy[theater]'),
      muted: !!(mp && mp.isMuted && mp.isMuted()),
      ytFs: !!document.querySelector('ytd-watch-flexy[fullscreen]') || !!(mp && mp.classList.contains('ytp-fullscreen')),
    };
  });
  // A key press as a non-Latin (Arabic) keyboard layout sends it: the character differs, the physical key doesn't.
  const cdp = await ctx.newCDPSession(page);
  // The extension's isolated world (YTI.app.state), for checks that need its state or a faked clock.
  const isoCtx = new Map();   // frameId → execution context id of the extension's world
  cdp.on('Runtime.executionContextCreated', ({ context: c }) => {
    if (c.auxData && c.auxData.type === 'isolated' && /Instant/i.test(c.name)) isoCtx.set(c.auxData.frameId, c.id);
  });
  cdp.on('Runtime.executionContextDestroyed', ({ executionContextId: id }) => { for (const [f, c] of isoCtx) if (c === id) isoCtx.delete(f); });
  cdp.on('Runtime.executionContextsCleared', () => isoCtx.clear());
  await cdp.send('Runtime.enable');
  const iso = async (expression) => {
    const frameId = (await cdp.send('Page.getFrameTree')).frameTree.frame.id;
    const id = isoCtx.get(frameId);
    if (!id) return { error: 'no isolated world' };
    const res = await cdp.send('Runtime.evaluate', { expression, contextId: id, returnByValue: true, awaitPromise: true }).catch((e) => ({ exceptionDetails: { text: e.message } }));
    return res.exceptionDetails ? { error: res.exceptionDetails.text } : res.result.value;
  };
  const pressLocal = async (key, code, keyCode, shift = false) => {
    const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: shift ? 8 : 0 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: key, unmodifiedText: key, ...base });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const adObs = [];
  // Once YouTube shows its Skip button, Instant gives it the focus and Enter presses it (YouTube ignores clicks a
  // script makes). Tried on an ad whose Skip comes up during any wait, twice per run at most.
  const skipTests = [];
  const trySkip = async (s) => {
    if (!s.active || !s.ad || !s.skipShown || skipTests.length >= 2) return;
    await page.waitForTimeout(400);   // the next tick focuses it
    const f = await st();
    const t = { vid: s.vid, badge: f.adBadge, focused: f.skipFocused, gone: false };
    skipTests.push(t);
    if (!f.skipFocused) return;        // Enter would leave Instant: counted as a failure
    await page.keyboard.press('Enter');
    for (let i = 0; i < 25 && !t.gone; i++) { await page.waitForTimeout(100); t.gone = !(await st()).ad; }
  };
  const waitFor = async (label, pred, timeout = 20000) => {
    const start = Date.now();
    let s;
    for (;;) {
      s = await st();
      await trySkip(s);
      // Samples taken during the 0.34 s swipe animation are skipped: leaving a video (ad or not) hides it on purpose.
      // So does the left video's ad, for the moment it stays in the player under the next poster (hidden: true).
      if (s.ad && s.active && !s.sliding) adObs.push({ label, at: Date.now(), hidden: s.playerHidden, companion: s.companion, covered: s.adUiCovered, outside: s.adUiOutside, coach: s.coach, vid: s.vid, title: s.title });
      if (pred(s)) return { ok: true, s, ms: Date.now() - start };
      if (Date.now() - start > timeout) return { ok: false, s, ms: Date.now() - start };
      await page.waitForTimeout(150);
    }
  };
  const playing = (prev) => (s) => s.vid && s.vid !== prev && (s.pstate === 1 || s.ad) && !s.playerHidden;
  const leaks = () => page.evaluate(() => {
    const out = [];
    const allowed = (el) => el.closest('#movie_player, ytd-popup-container');
    const app = document.querySelector('ytd-app');
    if (!app) return out;
    for (const el of app.querySelectorAll('*')) {
      if (allowed(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible' || cs.display === 'none' || +cs.opacity === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
      const p = el.parentElement;
      if (p && !allowed(p) && p.closest('ytd-app') && getComputedStyle(p).visibility === 'visible') continue;
      out.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`);
    }
    return out;
  });
  const sendToTab = async (msg) => {
    if (!sw) return { error: 'no service worker' };
    return sw.evaluate(async ([m, url]) => {
      const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
      const tab = tabs.find((t) => t.url === url) || tabs[0];
      try { return Object.assign(await chrome.tabs.sendMessage(tab.id, m), { _ytTabs: tabs.length }); } catch (e) { return { error: String(e) }; }
    }, [msg, page.url()]);
  };

  try {
    // ---------------------------------------------------------------- A. boot
    await page.goto('https://www.youtube.com/', { waitUntil: 'commit' });
    await page.waitForTimeout(400);
    let s = await st();
    check('A1 boot splash hides YouTube immediately', s.booting || s.active, JSON.stringify({ booting: s.booting, active: s.active }));
    if (/consent\./.test(page.url())) { check('cookie consent page', null, 'stopping'); return; }
    // First run: Instant says what it handles and asks; "Not now" leaves YouTube, and ⚡ asks again.
    const asked = (x) => x.active && /Before you start/.test(x.msg || '');
    let r = await waitFor('consent', asked, 20000);
    check('A1b first run: Instant says what it handles and asks before it starts', r.ok, `msg=${r.s.msg}`);
    await shot('A-consent');
    await page.locator('.yti-msg .yti-btn-ghost').click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(900);
    s = await st();
    check('A1c "Not now" leaves regular YouTube', !s.active && s.appVisible === 'visible' && !!s.launcher, JSON.stringify({ active: s.active, app: s.appVisible, launcher: s.launcher }));
    await page.locator('#yti-launcher .yti-launch-main').click({ timeout: 5000 }).catch(() => {});
    r = await waitFor('consent-again', asked, 10000);
    check('A1d ⚡ asks again until agreed', r.ok, `msg=${r.s.msg}`);
    await page.locator('.yti-msg .yti-btn-primary').click({ timeout: 5000 }).catch(() => {});
    r = await waitFor('signin', (x) => x.active && x.msg && !asked(x), 20000);
    s = r.s;
    await shot('A-home');
    check('A2 logged-out home shows the sign-in message with topics', r.ok && s.topics >= 4, `${s.msg} / topics=${s.topics}`);
    let lk = await leaks();
    check('A3 no YouTube chrome leaks through', lk.length === 0, lk.slice(0, 6).join(', '));
    {
      const before = s.msg;
      await page.mouse.move(600, 380);
      await page.mouse.wheel(0, 140);
      await page.waitForTimeout(500);
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(600);
      const a = await st();
      check('A4 scrolling on the sign-in card keeps it and its topics', a.msg === before && a.topics >= 4, `${before} → ${a.msg} / topics=${a.topics}`);
    }

    // ---------------------------------------------------------------- B. topic → plays, coach
    await page.locator('.yti-msg .yti-topic').first().click();
    // A swipe while the feed's first page is still loading must not end that feed.
    await page.keyboard.press('ArrowDown');
    await page.mouse.wheel(0, 140);
    r = await waitFor('first', playing(null), 25000);
    s = r.s;
    await page.waitForTimeout(800);
    s = await st();
    await shot('B-first-video');
    check('B1 first video plays after a topic click', r.ok, `${s.vid} in ${r.ms} ms, ad=${s.ad}`);
    check('B2 player sits exactly on the stage', s.onStage, JSON.stringify(s.rect));
    check('B3 onboarding coach shows for a new user (waits during an ad)', s.ad ? !s.coach : s.coach, s.ad ? 'ad playing' : '');
    check('B4 a swipe during "Searching…" left the feed open-ended', /or more/.test(s.counter) && !/caught up/i.test(s.msg || ''), `counter="${s.counter}" msg=${s.msg}`);
    {
      const g = await page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        const v = (k) => parseFloat(cs.getPropertyValue(k));
        const el = document.querySelector('#yti-root .yti-info');
        const b = el && el.getBoundingClientRect();
        return b && b.height ? { gap: Math.round(v('--yti-y') + v('--yti-h') - b.bottom) } : null;
      });
      check('B5 the info overlay sits above YouTube\'s control bar (92 px from the bottom)', !!g && g.gap >= 90, JSON.stringify(g));
    }

    // ---------------------------------------------------------------- C. ↓ while the coach shows
    let prevVid = s.vid;
    await page.mouse.move(600, 380);
    const leaving = await st();
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(120);
    const gone = await st();
    r = await waitFor('coach-next', playing(prevVid), 20000);
    s = r.s;
    check('C1 ↓ navigates even while the coach is showing', r.ok, `${prevVid} → ${s.vid} in ${r.ms} ms`);
    check('C2 coach dismissed after the first swipe', !s.coach);
    check('C3 the skipped video goes quiet at once', leaving.ad || gone.ad || gone.vid !== prevVid || gone.pstate !== 1, `120 ms after ↓: ${gone.vid} state=${gone.pstate}`);
    await page.waitForTimeout(1200);
    await shot('C-second');

    // ---------------------------------------------------------------- D. typing in our search box
    {
      const before = await st();
      const input = page.locator('#yti-root .yti-search-input');
      let clickErr = '';
      if (!(await input.isVisible().catch(() => false))) {
        await page.mouse.move(1000, 30);   // wakes the top bar if the overlay faded (idle)
        const btn = page.locator('#yti-root .yti-search button').first();
        if (await btn.count()) await btn.click({ timeout: 5000 }).catch((e) => { clickErr = e.message.split('\n')[0]; });
        await input.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      }
      if (await input.isVisible().catch(() => false)) {
        await input.click();
        await page.keyboard.type('kjl');
        await page.waitForTimeout(600);
        const after = await st();
        const val = await input.inputValue();
        check('D1 typing k/j/l in our search box reaches the box', val.includes('kjl'), `value="${val}"`);
        check('D2 …and does not trigger YouTube hotkeys (pause/seek)', after.pstate === before.pstate && after.vid === before.vid && (after.ad || before.ad || Math.abs(after.time - before.time) < 4), `state ${before.pstate}→${after.pstate}, t ${before.time}→${after.time}`);
        await input.fill('');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        const ss = await st();
        check('D3 Esc in the search box does not exit Instant', ss.active);
        // Enter submits a search
        const btn2 = page.locator('#yti-root .yti-search button').first();
        if (!(await input.isVisible().catch(() => false)) && await btn2.count()) await btn2.click().catch(() => {});
        await input.click();
        await page.keyboard.type('ocean documentary');
        const vBefore = (await st()).vid;
        await page.keyboard.press('Enter');
        const rs = await waitFor('search-enter', playing(vBefore), 25000);
        const pill = await page.evaluate(() => (document.querySelector('#yti-root .yti-source-text') || {}).textContent || '');
        check('D4 Enter in our search box runs the search', rs.ok && /ocean documentary/i.test(pill), `pill="${pill}" vid ${vBefore} → ${rs.s.vid}`);
        check('D5 overlays never scroll out of place', rs.s.rootScroll === 0, `scroll=${rs.s.rootScroll}`);
      } else {
        await shot('D1-fail');
        check('D1 search box reachable', false, `search input not visible ${clickErr} ${JSON.stringify(await page.evaluate(() => ({ root: document.getElementById('yti-root').className, box: (document.querySelector('#yti-root .yti-search') || {}).className, top: (document.elementFromPoint(1022, 32) || {}).className })))}`);
      }
    }

    // ---------------------------------------------------------------- E. wheel / back
    s = await st();
    prevVid = s.vid;
    await page.mouse.move(600, 380);
    await page.mouse.wheel(0, 140);
    r = await waitFor('wheel', playing(prevVid), 20000);
    check('E1 mouse wheel goes to the next video', r.ok, `${prevVid} → ${r.s.vid} in ${r.ms} ms`);
    const third = r.s.vid;
    await page.waitForTimeout(900);
    await page.keyboard.press('ArrowUp');
    r = await waitFor('up', playing(third), 20000);
    check('E2 ↑ returns to the previous video', r.ok && r.s.vid === prevVid, `${third} → ${r.s.vid}`);
    check('E3 player still on stage after swaps', r.s.onStage, JSON.stringify(r.s.rect));
    {
      // YouTube's one-column watch layout (narrow window) moves the ad banner's slot into #below, whose
      // view-transition-name would make a stacking context under the player.
      await page.setViewportSize({ width: 900, height: 700 });
      await page.waitForTimeout(1500);
      const vt = await page.evaluate(() => {
        const pa = document.querySelector('ytd-watch-flexy #player-ads');
        if (!pa) return null;
        const bad = [];
        for (let el = pa.parentElement; el && el !== document.documentElement; el = el.parentElement) {
          const v = getComputedStyle(el).viewTransitionName;
          if (v && v !== 'none') bad.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}:${v}`);
        }
        return { inBelow: !!pa.closest('#below'), bad };
      });
      if (!vt) check('E4 one-column layout: the ad banner\'s slot', null, 'no #player-ads on this page');
      else check('E4 one-column layout: nothing around the ad banner\'s slot makes a stacking context', vt.bad.length === 0, JSON.stringify(vt));
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.waitForTimeout(1200);
    }

    // ---------------------------------------------------------------- P. a second YouTube tab while this one plays
    {
      await page.waitForTimeout(1500);
      const here = await st();
      const tab2 = await ctx.newPage();
      await tab2.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded' });
      await tab2.waitForTimeout(6000);
      const t2 = await tab2.evaluate(() => ({ active: document.documentElement.classList.contains('yti-active'), launcher: !!document.querySelector('#yti-launcher .yti-launch:not([hidden])') }));
      check('P1 a second YouTube tab does not auto-start while this one plays', here.pstate === 1 && !here.muted ? !t2.active && t2.launcher : null,
        `this tab state=${here.pstate} muted=${here.muted}; tab 2 ${JSON.stringify(t2)}`);
      await tab2.close();
      await page.bringToFront();
    }

    // ---------------------------------------------------------------- F. back to a video after watching it a while
    {
      await page.waitForTimeout(22000);
      const before = await st();
      await page.keyboard.press('ArrowDown');
      r = await waitFor('f-next', playing(before.vid), 20000);
      await page.waitForTimeout(1200);
      const mid = await st();
      check('F1 no Undo offer after a skip (↑ goes back instead)', !mid.toasts.some((t) => /press Z|undo/i.test(t)), JSON.stringify(mid.toasts));
      await page.keyboard.press('ArrowUp');
      r = await waitFor('f-back', (x) => x.vid === before.vid && (x.pstate === 1 || x.ad) && !x.playerHidden, 20000);
      if (!r.ok) await shot('F2-fail');
      check('F2 ↑ returns to the video left', r.ok, `${r.s.vid} t=${r.s.time} (was ${before.time})${r.ok ? '' : ' ' + JSON.stringify({ hidden: r.s.playerHidden, ps: r.s.pstate, ad: r.s.ad, msg: r.s.msg })}`);
      check('F3 …at about the moment left', r.ok && (r.s.ad || Math.abs(r.s.time - before.time) < 8), `t=${r.s.time} vs ${before.time}`);
    }

    // ---------------------------------------------------------------- G. drawer: details + comments
    await page.keyboard.press('d');
    await page.waitForTimeout(1200);
    s = await st();
    await shot('G-details');
    check('G1 D opens the details drawer', s.drawer);
    check('G2 player re-laid out beside the drawer', s.onStage, JSON.stringify(s.rect));
    await page.keyboard.press('Shift+C');
    const cm = await page.waitForFunction(() => document.querySelectorAll('#yti-root .yti-comment, #yti-root [class*="yti-c-"]').length > 3, null, { timeout: 12000 }).then(() => true).catch(() => false);
    await shot('G-comments');
    check('G3 Shift+C loads comments', cm);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    s = await st();
    check('G4 Esc closes the drawer but stays in Instant', !s.drawer && s.active);

    // ---------------------------------------------------------------- H. help modal blocks navigation
    s = await st();
    prevVid = s.vid;
    await page.keyboard.press('?');
    await page.waitForTimeout(500);
    s = await st();
    await shot('H-help');
    check('H1 ? opens the shortcuts help', s.help || s.modalOpen);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(1500);
    s = await st();
    check('H2 ↓ does not navigate while help is open', s.vid === prevVid);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    s = await st();
    check('H3 Esc closes help, Instant stays active', !s.modalOpen && s.active);
    {
      await page.keyboard.press('?');
      await page.waitForTimeout(400);
      const inside = [];
      for (const k of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
        await page.keyboard.press(k);
        inside.push(await page.evaluate(() => !!(document.activeElement && document.activeElement.closest('#yti-root .yti-modal.yti-open'))));
      }
      check('H4 Tab and Shift+Tab stay inside the open dialog', inside.every(Boolean), JSON.stringify(inside));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
    {
      // A click on the dialog's text: its keys still never reach YouTube behind it.
      const b = await st();
      await page.keyboard.press('?');
      await page.waitForTimeout(400);
      await page.locator('#yti-root .yti-help .yti-modal-head h2').click().catch(() => {});
      await page.keyboard.press('t');
      await page.keyboard.press('i');
      await page.keyboard.press('k');
      await page.waitForTimeout(1000);
      s = await st();
      const focusIn = await page.evaluate(() => !!(document.activeElement && document.activeElement.closest('#yti-root .yti-modal.yti-open')));
      check('H5 keys pressed after a click on the dialog\'s text stay in the dialog', s.active && /^\/watch/.test(s.url) && s.theater === b.theater && s.vid === b.vid && (b.pstate !== 1 || s.pstate === 1) && focusIn,
        `focusIn=${focusIn} theater ${b.theater}→${s.theater} state ${b.pstate}→${s.pstate} ${s.url}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
    {
      // From the dialog itself (a click on its title), Shift+Tab goes to its last control, not out to the top bar
      // behind it (where Enter would close Instant).
      await page.keyboard.press('?');
      await page.waitForTimeout(400);
      await page.locator('#yti-root .yti-help .yti-modal-head h2').click().catch(() => {});
      await page.keyboard.press('Shift+Tab');
      const where = await page.evaluate(() => { const a = document.activeElement; return { inside: !!(a && a.closest('#yti-root .yti-modal.yti-open')), on: a ? String(a.className || a.tagName).slice(0, 40) : null }; });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(500);
      s = await st();
      check('H6 Shift+Tab after a click on the dialog\'s title stays in the dialog (Enter keeps Instant open)', where.inside && s.active, `${JSON.stringify(where)} active=${s.active}`);
      if (s.modalOpen) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
    }
    {
      // Settings used with the mouse (⚙, a switch flipped and back), closed with Esc or its ✕: Space then pauses the
      // video (focus isn't handed back to ⚙, where Space would open Settings again).
      const res = [];
      for (const how of ['switch, Esc', '✕']) {
        r = await waitFor('h7-playing', (x) => x.pstate === 1 && !x.ad && !x.modalOpen, 20000);
        if (!r.ok) { res.push({ how, skipped: `state ${r.s.pstate} ad=${r.s.ad}` }); continue; }
        await page.mouse.move(600, 300);
        await page.mouse.move(640, 320);
        await page.waitForTimeout(300);
        await page.locator('#yti-root button[aria-label="Settings"]').first().click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(500);
        if (how === '✕') await page.locator('#yti-root .yti-settings.yti-open .yti-modal-card .yti-icon-btn').first().click({ timeout: 5000 }).catch(() => {});
        else {
          const sw2 = page.locator('#yti-root .yti-settings .yti-set-row[data-key="hideWatched"] .yti-switch');
          await sw2.click({ timeout: 5000 }).catch(() => {});
          await page.waitForTimeout(300);
          await sw2.click({ timeout: 5000 }).catch(() => {});
          await page.waitForTimeout(300);
          await page.keyboard.press('Escape');
        }
        await page.waitForTimeout(400);
        const b = await st();
        await page.keyboard.press('Space');
        await page.waitForTimeout(1200);
        s = await st();
        res.push({ how, closed: !b.modalOpen, paused: b.pstate === 1 && s.pstate === 2 && !s.modalOpen, after: { state: s.pstate, dialog: s.modalOpen } });
        if (s.modalOpen) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
        if (s.pstate === 2) { await page.keyboard.press('Space'); await page.waitForTimeout(800); }
      }
      const ran = res.filter((x) => !x.skipped);
      check('H7 after Settings is used with the mouse and closed (Esc, ✕), Space pauses the video', ran.length ? ran.every((x) => x.closed && x.paused) : null, JSON.stringify(res));
    }

    // ---------------------------------------------------------------- W. fade, hide-overlay, refresh, Ask / Join signed out
    {
      r = await waitFor('w-playing', (x) => x.pstate === 1 && !x.ad && !x.modalOpen && !x.msg, 20000);
      await page.mouse.move(600, 300);
      await page.mouse.move(640, 330);
      await page.waitForTimeout(700);
      const fade = await page.evaluate(() => {
        const mp = document.querySelector('ytd-watch-flexy #movie_player');
        const ps = mp && mp.querySelector(':scope > .yti-pscrim');
        const pr = mp && mp.getBoundingClientRect(), b = ps && ps.getBoundingClientRect();
        const cb = mp && mp.querySelector('.ytp-chrome-bottom');
        return { inPlayer: !!ps, gapBottom: b ? Math.round(pr.bottom - b.bottom) : null, z: ps ? +getComputedStyle(ps).zIndex : null, controlsZ: cb ? +getComputedStyle(cb).zIndex : null, op: ps ? +getComputedStyle(ps).opacity : null };
      });
      check('W1 the overlay\'s fade reaches the bottom edge, under YouTube\'s controls', r.ok ? fade.inPlayer && fade.gapBottom === 0 && fade.z < fade.controlsZ && fade.op > 0.9 : null, JSON.stringify(fade));
      const ov = () => page.evaluate(() => {
        const op = (sel) => { const el = document.querySelector('#yti-root ' + sel); return el ? Math.round(+getComputedStyle(el).opacity * 100) / 100 : null; };
        const ps = document.querySelector('#movie_player > .yti-pscrim');
        return { info: op('.yti-info'), rail: op('.yti-rail'), nav: op('.yti-nav'), fade: ps ? Math.round(+getComputedStyle(ps).opacity * 100) / 100 : null, pressed: document.querySelector('#yti-root .yti-clear-btn').getAttribute('aria-pressed') };
      });
      await page.locator('#yti-root .yti-clear-btn').click({ timeout: 5000 }).catch(() => {});
      await page.mouse.move(700, 360);
      await page.mouse.move(730, 380);   // moving the mouse does not bring it back
      await page.waitForTimeout(900);
      const c1 = await ov();
      check('W2 the eye button hides the overlay on this video (also when the mouse moves)', c1.info < 0.05 && c1.rail < 0.05 && c1.nav < 0.05 && (c1.fade === null || c1.fade < 0.05) && c1.pressed === 'true', JSON.stringify(c1));
      const vidW = (await st()).vid;
      await page.keyboard.press('ArrowDown');
      r = await waitFor('w-next', playing(vidW), 20000);
      await page.mouse.move(600, 300);
      await page.mouse.move(640, 330);
      await page.waitForTimeout(800);
      const c2 = await ov();
      check('W3 …and the next video shows it again', r.ok && c2.info > 0.5 && c2.pressed === 'false', JSON.stringify(c2));
      // The O key does what the eye button does, and says which key brings the overlay back.
      await page.keyboard.press('o');
      await page.waitForTimeout(900);
      const k1 = await ov();
      const hintToast = (await st()).toasts.find((t) => /Overlay hidden/i.test(t)) || null;
      await page.keyboard.press('o');
      await page.mouse.move(610, 310);
      await page.mouse.move(650, 340);
      await page.waitForTimeout(900);
      const k2 = await ov();
      check('W3b O hides the overlay (with a toast naming the key) and O shows it again',
        k1.info < 0.05 && k1.rail < 0.05 && k1.pressed === 'true' && !!hintToast && k2.info > 0.5 && k2.pressed === 'false', `${JSON.stringify(k1)} toast="${hintToast}" ${JSON.stringify(k2)}`);
      // Thumbnail mode: T puts the video's thumbnail over its picture, inside YouTube's player and under its controls;
      // the video plays on, the next video gets its own thumbnail, and T again shows the video.
      const cov = () => page.evaluate(() => {
        const mp = document.querySelector('ytd-watch-flexy #movie_player');
        const c = mp && mp.querySelector(':scope > .yti-cover');
        const img = c && c.querySelector('.yti-cover-img');
        const cb = mp && mp.querySelector('.ytp-chrome-bottom');
        const vc = mp && mp.querySelector(':scope > .html5-video-container');
        const pr = mp && mp.getBoundingClientRect(), r = c && c.getBoundingClientRect();
        const badge = document.querySelector('#yti-root .yti-coverbadge');
        return {
          shown: !!c && getComputedStyle(c).display !== 'none',
          fills: !!r && !!pr && Math.abs(r.width - pr.width) < 2 && Math.abs(r.height - pr.height) < 2,
          z: c ? +getComputedStyle(c).zIndex : null, videoZ: vc ? +getComputedStyle(vc).zIndex || 0 : null, controlsZ: cb ? +getComputedStyle(cb).zIndex : null,
          img: img ? img.naturalWidth : 0, src: img ? (img.getAttribute('src') || '') : '',
          pressed: document.querySelector('#yti-root .yti-cover-btn').getAttribute('aria-pressed'),
          badge: !!badge && !badge.hidden && getComputedStyle(badge).display !== 'none',
        };
      });
      // (An ad always shows: the thumbnail comes only over the video itself.)
      const own = (x) => !x.ad && x.pstate === 1 && !x.msg && !x.playerHidden;
      const tReady = await waitFor('w-cover-ready', own, 45000);
      const tBefore = tReady.s;
      await page.keyboard.press('t');
      await page.waitForTimeout(1500);
      const t1c = await cov(), tAfter = await st();
      const tToast = tAfter.toasts.find((t) => /Thumbnail mode/i.test(t)) || null;
      check('W3c T shows the thumbnail in place of the video, under YouTube\'s controls; the video plays on',
        !tReady.ok || tAfter.ad ? null : t1c.shown && t1c.fills && t1c.img > 0 && t1c.src.includes(tBefore.vid) && t1c.z > t1c.videoZ && t1c.z < t1c.controlsZ && t1c.pressed === 'true' && t1c.badge
          && !!tToast && tAfter.pstate === 1 && tAfter.time > tBefore.time && !tAfter.theater && tAfter.vid === tBefore.vid,
        `${JSON.stringify(t1c)} toast="${tToast}" time ${tBefore.time} → ${tAfter.time} theater=${tAfter.theater}`);
      await shot('thumbnail-mode');
      await page.keyboard.press('ArrowDown');
      r = await waitFor('w-cover-next', playing(tBefore.vid), 20000);
      if (r.ok) r = await waitFor('w-cover-next-own', (x) => x.vid !== tBefore.vid && own(x), 45000);
      await page.waitForTimeout(600);
      const t2c = await cov();
      check('W3d thumbnail mode stays on for the next video, with its own thumbnail', !r.ok ? null : t2c.shown && t2c.img > 0 && t2c.src.includes(r.s.vid) && t2c.pressed === 'true', `${JSON.stringify(t2c)} vid=${r.s.vid}`);
      await page.keyboard.press('t');
      await page.waitForTimeout(700);
      const t3c = await cov();
      const savedOff = await iso('YTI.settings.get().thumbnailMode');
      check('W3e T again shows the video', !t3c.shown && t3c.pressed === 'false' && !t3c.badge && savedOff === false, `${JSON.stringify(t3c)} setting=${JSON.stringify(savedOff)}`);
      // Sleep timer: the moon button sets it; when its time is up the video pauses under a card.
      const sleepBtn = () => page.evaluate(() => { const b = document.querySelector('#yti-root .yti-sleep-btn'); return { pressed: b.getAttribute('aria-pressed'), text: b.textContent.trim() }; });
      await page.locator('#yti-root .yti-sleep-btn').click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
      const z1 = await sleepBtn();
      const zToast = (await st()).toasts.find((t) => /Sleep timer: 15 minutes/i.test(t)) || null;
      const zSet = await iso('(() => { YTI.app.setSleep(0.03); return true; })()');   // 1.8 s, not 15 minutes
      r = await waitFor('w-sleep', (x) => x.msg === 'Sleep timer' && x.pstate === 2, 15000);
      const z2 = await sleepBtn();
      await page.locator('#yti-root .yti-msg .yti-btn-primary').click({ timeout: 5000 }).catch(() => {});
      const back = await waitFor('w-sleep-resume', (x) => !x.msg && x.pstate === 1, 10000);
      check('W3f the sleep timer shows what is left, pauses the video under a card when its time is up, and "Keep watching" resumes',
        z1.pressed === 'true' && z1.text === '15m' && !!zToast && zSet === true && r.ok && z2.pressed === 'false' && back.ok,
        `${JSON.stringify(z1)} toast="${zToast}" set=${JSON.stringify(zSet)} card=${r.ok} (${r.s.msg}, state ${r.s.pstate}) after=${JSON.stringify(z2)} resumed=${back.ok}`);
      // Refresh: the video playing goes on, the refreshed feed comes after it.
      const b = await st();
      await page.locator('#yti-root .yti-refresh-btn').click({ timeout: 5000 }).catch(() => {});
      let toast = null;
      for (const t1 = Date.now(); Date.now() - t1 < 12000 && !toast; await page.waitForTimeout(200)) toast = (await st()).toasts.find((t) => /refreshed/i.test(t)) || null;
      const a = await st();
      check('W4 the refresh button reloads the feed, the video playing goes on', !!toast && a.vid === b.vid && !a.playerHidden && (a.ad || b.ad || a.time >= b.time - 1) && /^Video 1 of/.test(a.counter),
        `toast="${toast}" ${b.vid} → ${a.vid} t ${b.time} → ${a.time} counter="${a.counter}"`);
      await page.keyboard.press('ArrowDown');
      r = await waitFor('w-refreshed-next', playing(a.vid), 20000);
      check('W5 …and ↓ moves on into the refreshed feed', r.ok && /^Video 2 of/.test(r.s.counter), `${a.vid} → ${r.s.vid} counter="${r.s.counter}"`);
      // Queue: Q opens the feed as a list; a click on a later row swipes straight to that video.
      await page.keyboard.press('q');
      await page.waitForTimeout(700);
      const q1 = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('#yti-root #yti-pane-queue .yti-q-item')];
        return { open: !!document.querySelector('#yti-root .yti-drawer.yti-open'), rows: rows.length, on: rows.findIndex((x) => x.classList.contains('yti-on')) };
      });
      const vidQ = (await st()).vid;
      const target = q1.on + 2;
      if (q1.rows > target) {
        await page.locator(`#yti-root #yti-pane-queue .yti-q-item[data-index="${target}"]`).click({ timeout: 5000 }).catch(() => {});
        r = await waitFor('w-queue-jump', playing(vidQ), 20000);
        const on2 = await page.evaluate(() => [...document.querySelectorAll('#yti-root #yti-pane-queue .yti-q-item')].findIndex((x) => x.classList.contains('yti-on')));
        check('W5b Q opens the queue; a click on a row jumps to that video', q1.open && q1.on >= 0 && r.ok && on2 === target && new RegExp(`^Video ${target + 1} of`).test(r.s.counter),
          `${JSON.stringify(q1)} ${vidQ} → ${r.s.vid} on=${on2} counter="${r.s.counter}"`);
      } else check('W5b Q opens the queue; a click on a row jumps to that video', q1.open && q1.rows > 0 ? null : false, JSON.stringify(q1));
      await page.keyboard.press('q');
      await page.waitForTimeout(600);
      check('W5c Q again closes the queue', !(await page.evaluate(() => !!document.querySelector('#yti-root .yti-drawer.yti-open'))), '');
      const askJoin = await page.evaluate(() => ({
        ask: (document.querySelector('#yti-root .yti-rail-btn[data-action="ask"]') || {}).hidden,
        sub: ((document.querySelector('#yti-root .yti-info .yti-sub') || {}).textContent || '').trim(),
        ytAsk: !!document.querySelector('ytd-watch-flexy ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"]'),
      }));
      check('W6 signed out (no Ask or Join from YouTube): no Ask button, the subscribe pill asks to sign in', askJoin.ask === true && !askJoin.ytAsk && !/Join/.test(askJoin.sub), JSON.stringify(askJoin));
      // Miniplayer in YouTube's right-click menu would take the player out of Instant and the tab to Home.
      const box = await page.locator('ytd-watch-flexy #movie_player').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3, { button: 'right' });
      await page.waitForTimeout(600);
      const row = await page.evaluate(() => {
        const it = [...document.querySelectorAll('.ytp-contextmenu .ytp-menuitem')].find((x) => /miniplayer/i.test(x.textContent));
        const b = it && it.getBoundingClientRect();
        return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2, off: it.getAttribute('aria-disabled'), op: Math.round(+getComputedStyle(it).opacity * 100) / 100 } : null;
      });
      if (!row) check('W7 YouTube\'s Miniplayer row is off in Instant', null, 'no Miniplayer row in this menu');
      else {
        await page.mouse.click(row.x, row.y);
        await page.waitForTimeout(1500);
        s = await st();
        check('W7 YouTube\'s Miniplayer row is off in Instant (clicking it does nothing)', row.off === 'true' && s.active && /^\/watch/.test(s.url) && s.onStage, `${JSON.stringify(row)} ${s.url} active=${s.active}`);
        if (s.ytMenu) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
      }
    }

    // ---------------------------------------------------------------- T. a card that pauses the video
    if (sw) {
      const setBreak = (min) => sw.evaluate(async (v) => {
        const cur = (await chrome.storage.sync.get('settings')).settings || {};
        await chrome.storage.sync.set({ settings: Object.assign({}, cur, { breakReminderMin: v }) });
      }, min);
      await setBreak(15);
      await page.waitForTimeout(400);
      // 15 minutes of swiping, as the app counts them; the reminder's 15 s check then shows it.
      const faked = await iso('(() => { const st = YTI.app.state.stats; st.activeMs = 15 * 60000; st.remindedAt = 0; return true; })()');
      const card = await waitFor('break-card', (x) => /swiping for/i.test(x.msg || ''), 17000);
      await page.waitForTimeout(700);
      const paused = await st();
      if (!card.ok && card.s.ad) check('T1 break reminder', null, 'an ad played meanwhile (the card waits for it)');
      else {
        check('T1 the break reminder pauses the video', card.ok && paused.pstate === 2, `faked=${JSON.stringify(faked)} msg=${card.s.msg} state=${paused.pstate}`);
        await page.mouse.move(700, 400);
        await page.keyboard.press('k');   // YouTube's own play key
        const resumed = await waitFor('break-resume', (x) => !x.msg && x.pstate === 1, 5000);
        check('T2 …and YouTube\'s own play key takes the card away', resumed.ok, `msg=${resumed.s.msg} state=${resumed.s.pstate}`);
      }
      await setBreak(0);
      if ((await st()).msg) await page.locator('#yti-root .yti-msg:not([hidden]) button', { hasText: 'Keep watching' }).click({ timeout: 3000 }).catch(() => {});
    }

    // ---------------------------------------------------------------- I. hot moment
    await page.keyboard.press('h');
    await page.waitForTimeout(800);
    s = await st();
    check('I1 H answers with a most-replayed jump or a notice', s.toasts.some((t) => /replayed/i.test(t)), JSON.stringify(s.toasts));

    // ---------------------------------------------------------------- Q. non-Latin keyboard layout (Arabic)
    {
      await page.waitForTimeout(2800);   // let I1's toast go
      await pressLocal('ا', 'KeyH', 72);
      await page.waitForTimeout(600);
      s = await st();
      check('Q1 Arabic layout: the H key still runs Instant\'s shortcut', s.toasts.some((t) => /replayed/i.test(t)), JSON.stringify(s.toasts));
      const before = s;
      await pressLocal('ه', 'KeyI', 73);
      await pressLocal('ف', 'KeyT', 84);
      await page.waitForTimeout(1200);
      s = await st();
      check('Q2 …and YouTube\'s miniplayer / theater keys stay off', s.active && /^\/watch/.test(s.url) && s.theater === before.theater, `${s.url} active=${s.active} theater ${before.theater}→${s.theater}`);
      // Single-key shortcuts off (the WCAG setting): I and T still never reach YouTube.
      const setSingle = (on) => sw && sw.evaluate(async (v) => {
        const cur = (await chrome.storage.sync.get('settings')).settings || {};
        await chrome.storage.sync.set({ settings: Object.assign({}, cur, { singleKeys: v }) });
      }, on);
      if (sw) {
        await setSingle(false);
        await page.waitForTimeout(500);
        const b2 = await st();
        await page.keyboard.press('t');
        await page.keyboard.press('i');
        await page.waitForTimeout(1200);
        s = await st();
        check('Q3 with single-key shortcuts off, I and T still stay away from YouTube', s.active && /^\/watch/.test(s.url) && s.theater === b2.theater, `${s.url} active=${s.active} theater ${b2.theater}→${s.theater}`);
        const b3 = await st();
        await page.keyboard.press('f');
        await page.keyboard.press('Shift+N');
        await page.waitForTimeout(1500);
        s = await st();
        check('Q4 …and F and YouTube\'s Shift+N stay off too', s.active && !s.fs && s.vid === b3.vid, `fs=${s.fs} ${b3.vid} → ${s.vid}`);
        if (s.fs) await page.evaluate(() => document.exitFullscreen().catch(() => {}));
        await setSingle(true);
        await page.waitForTimeout(500);
      }
    }

    // ---------------------------------------------------------------- R. YouTube's own player menu
    {
      await page.mouse.move(700, 400);
      await page.waitForTimeout(300);
      const opened = await page.locator('#movie_player .ytp-settings-button').click({ timeout: 5000 }).then(() => true).catch((e) => e.message.split('\n')[0]);
      await page.waitForTimeout(500);
      s = await st();
      check('R1 YouTube\'s settings gear can be clicked through our overlays', opened === true, String(opened));
      check('R2 …and our info overlay steps aside while its menu is open', s.ytMenu && s.infoOpacity === 0, `menu=${s.ytMenu} info opacity=${s.infoOpacity}`);
      const menuBox = await page.evaluate(() => { const m = document.querySelector('#movie_player .ytp-settings-menu'); const b = m && m.getBoundingClientRect(); return b && b.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; });
      if (menuBox) {
        const vBefore = s.vid;
        await page.mouse.move(menuBox.x, menuBox.y);
        await page.mouse.wheel(0, 400);
        await page.waitForTimeout(1500);
        s = await st();
        check('R4 the mouse wheel over YouTube\'s menu scrolls it instead of swiping', s.active && s.vid === vBefore, `${vBefore} → ${s.vid}`);
      }
      {
        const b = await st();
        const focused = await page.evaluate(() => {
          const it = document.querySelector('#movie_player .ytp-settings-menu .ytp-menuitem');
          if (!it) return false;
          it.focus();
          return document.activeElement === it;
        });
        if (!focused) check('R5 keys with focus in YouTube\'s menu', null, 'could not focus a menu row');
        else {
          await page.keyboard.press('t');
          await page.keyboard.press('i');
          await page.waitForTimeout(1200);
          s = await st();
          check('R5 with focus in YouTube\'s menu, T and I still stay away from YouTube', s.active && /^\/watch/.test(s.url) && s.theater === b.theater, `${s.url} theater ${b.theater}→${s.theater}`);
        }
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      s = await st();
      const still = await page.evaluate(() => { const m = document.querySelector('#movie_player .ytp-settings-menu'); return !!m && m.style.display !== 'none'; });
      check('R3 Esc closes YouTube\'s menu, not Instant', s.active && !still, `active=${s.active} menu open=${still}`);
    }

    // ---------------------------------------------------------------- J. immersive
    await page.keyboard.press('f');
    await page.waitForTimeout(900);
    s = await st();
    await shot('J-immersive');
    check('J1 F enters full-screen immersive mode', s.fs === 'document', `fs=${s.fs}`);
    check('J2 player fills the immersive stage', s.onStage, JSON.stringify(s.rect));
    check('J4 YouTube\'s control bar spans the immersive stage', s.ytBarW >= s.stageW - 60, `bar ${s.ytBarW}px, stage ${s.stageW}px`);
    {
      prevVid = s.vid;
      await page.keyboard.press('ArrowDown');
      r = await waitFor('immersive-next', playing(prevVid), 20000);
      await page.mouse.move(700, 420);
      await page.waitForTimeout(1200);
      s = await st();
      check('J5 …also after a swipe in immersive mode', r.ok && s.fs === 'document' && s.ytBarW >= s.stageW - 60 && s.onStage, `bar ${s.ytBarW}px, stage ${s.stageW}px, fs=${s.fs}`);
    }
    await page.keyboard.press('f');
    await page.waitForTimeout(700);
    s = await st();
    check('J3 F again leaves full screen, still active', !s.fs && s.active, `fs=${s.fs}`);

    // ---------------------------------------------------------------- K. exit
    const beforeExit = await st();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1500);
    s = await st();
    await shot('K-exited');
    check('K1 Esc exits to the normal watch page', !s.active && s.appVisible === 'visible' && /^\/watch/.test(s.url), `${s.url} app=${s.appVisible}`);
    check('K2 same video keeps playing after exit', s.vid === beforeExit.vid && (s.pstate === 1 || s.ad || s.pstate === 3), `${s.vid} state=${s.pstate}`);
    check('K3 launcher shows at bottom-left', !!s.launcher && s.launcher.x < 120 && s.launcher.y > 600, JSON.stringify(s.launcher));
    {
      // A short window (a 1280×720 laptop) brings YouTube's control bar down to where the pill usually sits.
      await page.setViewportSize({ width: 1280, height: 610 });
      await page.waitForTimeout(1500);
      const g = await page.evaluate(() => {
        const mp = document.querySelector('ytd-watch-flexy #movie_player');
        const l = document.querySelector('#yti-launcher .yti-launch');
        const pr = mp && mp.getBoundingClientRect();
        const lr = l && !l.hidden ? l.getBoundingClientRect() : null;
        const overlap = !!(pr && lr && lr.width && !(lr.right <= pr.left || lr.left >= pr.right || lr.bottom <= pr.top || lr.top >= pr.bottom));
        return { player: pr && [pr.x, pr.y, pr.width, pr.height].map(Math.round), pill: lr && [lr.x, lr.y, lr.width, lr.height].map(Math.round), overlap };
      });
      check('K4 in a short window the ⚡ button never covers YouTube\'s player', !g.overlap, JSON.stringify(g));
      // The same during a full page load: YouTube's player starts outside its app and moves into the page later.
      await page.reload({ waitUntil: 'commit' });
      const over = [];
      let moved = false, runFrom = 0, longest = 0;
      for (const until = Date.now() + 12000; Date.now() < until;) {
        const o = await page.evaluate(() => {
          const mp = document.querySelector('#movie_player');
          const l = document.querySelector('#yti-launcher .yti-launch');
          const pr = mp && mp.getBoundingClientRect();
          const lr = l && !l.hidden ? l.getBoundingClientRect() : null;
          const hit = !!(pr && pr.width && lr && lr.width && !(lr.right <= pr.left || lr.left >= pr.right || lr.bottom <= pr.top || lr.top >= pr.bottom));
          return { inFlexy: !!(mp && mp.closest('ytd-watch-flexy')), hit, player: pr && [pr.x, pr.y, pr.width, pr.height].map(Math.round), pill: lr && [lr.x, lr.y].map(Math.round) };
        }).catch(() => null);
        if (o && o.hit) { over.push(o); runFrom = runFrom || Date.now(); longest = Math.max(longest, Date.now() - runFrom); } else runFrom = 0;
        if (o && o.inFlexy) { if (moved) break; moved = true; await page.waitForTimeout(1500); continue; }
        await page.waitForTimeout(200);
      }
      // Within the half second before the pill is looked at again, a sample may still find it there.
      check('K5 …also while the page loads (the player moving into the watch page)', longest < 1000, `longest ${longest} ms over the player (${over.length} samples); e.g. ${JSON.stringify(over.slice(-1))}`);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.waitForTimeout(1500);
    }

    // ---------------------------------------------------------------- S. YouTube's own full screen
    {
      await page.mouse.move(600, 300);
      await page.keyboard.press('f');   // Instant is off: YouTube's own full screen
      await page.waitForTimeout(1200);
      s = await st();
      if (!s.fs) check('S1 YouTube full screen', null, 'YouTube did not enter full screen here');
      else {
        check('S1 the ⚡ button hides in YouTube\'s own full screen', !s.launcher, JSON.stringify(s.launcher));
        const tog1 = await sendToTab({ type: 'yti:toggle' });   // Alt+Shift+Y
        r = await waitFor('from-yt-fullscreen', (x) => x.active && !x.fs, 10000);
        const tog2 = await sendToTab({ type: 'yti:toggle' });
        await page.waitForTimeout(1500);
        s = await st();
        await shot('S-after-yt-fullscreen');
        check('S2 Instant opened from YouTube\'s full screen leaves YouTube\'s normal layout behind', r.ok && !s.active && !s.ytFs && !s.fs && !!s.launcher,
          `opened=${r.ok} ${JSON.stringify(tog1)} ${JSON.stringify(tog2)} active=${s.active} ytFs=${s.ytFs} fs=${s.fs}`);
        // The shortcut pressed twice while YouTube leaves its full screen: open and closed again, nothing stuck.
        await page.mouse.move(600, 300);
        await page.keyboard.press('f');
        const again = await waitFor('yt-fs-again', (x) => x.ytFs && !!x.fs, 5000);
        if (!again.ok) check('S3 the shortcut twice in YouTube\'s full screen', null, 'YouTube did not enter full screen again');
        else {
          await Promise.all([sendToTab({ type: 'yti:toggle' }), sendToTab({ type: 'yti:toggle' })]);
          await page.waitForTimeout(2000);
          s = await st();
          const app = await iso('YTI.app.state.active');
          check('S3 the shortcut twice in YouTube\'s full screen leaves Instant closed, YouTube normal', !s.active && app === false && !s.ytFs && !s.fs,
            `html=${s.active} app=${JSON.stringify(app)} ytFs=${s.ytFs} fs=${s.fs}`);
          if (s.active) { await sendToTab({ type: 'yti:toggle' }); await page.waitForTimeout(800); }
          if ((await st()).active) { await sendToTab({ type: 'yti:toggle' }); await page.waitForTimeout(800); }
        }
      }
    }

    // ---------------------------------------------------------------- L. relaunch adopts the current video
    {
      const b = await st();
      await page.locator('#yti-launcher .yti-launch-main').click();
      r = await waitFor('relaunch', (x) => x.active && x.vid === b.vid && !x.playerHidden, 15000);
      await page.waitForTimeout(800);
      const a = await st();
      await shot('L-relaunched');
      check('L1 launcher on a watch page continues the same video', r.ok, `${b.vid} → ${a.vid}, t ${b.time} → ${a.time}`);
      check('L2 …without restarting it', a.ad || b.ad || a.time >= b.time - 1, `t ${b.time} → ${a.time}`);
      check('L3 …and the player is on stage', a.onStage, JSON.stringify(a.rect));
      await page.reload({ waitUntil: 'commit' });
      // Until YouTube's app moves its early player into the watch page, that player shows only in the stage (it is
      // already Instant's: once it plays, its video or its ad is seen there), and the rest of it and the page skeleton
      // stay out of sight.
      const leaked = [];
      let sawEarly = false, earlyPlayed = false, earlyOnStage = false;
      for (const t1 = Date.now(); Date.now() - t1 < 15000;) {
        const e = await page.evaluate(() => {
          const de = document.documentElement;
          const moved = !!document.querySelector('ytd-watch-flexy #movie_player');
          if (!de || !(de.classList.contains('yti-active') || de.classList.contains('yti-booting'))) return { moved };
          const cs = getComputedStyle(de);
          const v = (k) => parseFloat(cs.getPropertyValue(k));
          const shown = (el) => { if (!el) return false; const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0 && b.width > 0 && b.height > 0; };
          const mp = document.querySelector('#movie_player');
          const early = mp && !mp.closest('ytd-watch-flexy, ytd-miniplayer') ? mp : null;
          const b = early && early.getBoundingClientRect();
          const onStage = !!b && de.classList.contains('yti-active') && Math.abs(b.x - v('--yti-x')) < 2 && Math.abs(b.y - v('--yti-y')) < 2 && Math.abs(b.width - v('--yti-w')) < 2 && Math.abs(b.height - v('--yti-h')) < 2;
          let playing = false;
          try { playing = !!early && (early.classList.contains('ad-showing') || early.getPlayerState() === 1); } catch { /* not ready */ }
          return { moved, early: !!early, playing, earlyShown: shown(early), onStage, box: shown(document.querySelector('body > #player')), skeleton: shown(document.getElementById('watch-page-skeleton')) };
        }).catch(() => null);
        if (e && e.early) sawEarly = true;
        if (e && e.playing) earlyPlayed = true;
        if (e && e.earlyShown && e.onStage) earlyOnStage = true;
        if (e && ((e.earlyShown && !e.onStage) || e.box || e.skeleton)) leaked.push(e);
        if (e && e.moved && Date.now() - t1 > 5000) break;
        await page.waitForTimeout(100);
      }
      r = await waitFor('reload', (x) => x.active && x.vid === a.vid && !x.playerHidden, 25000);
      await shot('L-reloaded');
      check('L5 reloading the page (F5) comes back to Instant on the same video', r.ok, `${a.vid} → ${r.s.vid} active=${r.s.active}`);
      check('L6 …and YouTube\'s early player shows only in the stage, its page skeleton never', leaked.length === 0 && (!earlyPlayed || earlyOnStage),
        `early player seen=${sawEarly} played=${earlyPlayed} on stage=${earlyOnStage} leaks=${leaked.length} ${JSON.stringify(leaked.slice(0, 2))}`);
      {
        // A swipe right after a reload, possibly before YouTube's app has reported the page it loaded (that report must
        // not send Instant back to the first video while YouTube plays the next one).
        await page.reload({ waitUntil: 'commit' });
        let shownAt = null;
        for (const t1 = Date.now(); Date.now() - t1 < 20000;) {
          if (await iso('(() => { const S = YTI.app.state; return !!(S.active && S.item && S.player.startedFor === S.item.id); })()') === true) { shownAt = Date.now() - t1; break; }
          await page.waitForTimeout(100);
        }
        const reported = await page.evaluate(() => !!document.querySelector('ytd-watch-flexy #movie_player'));
        await page.keyboard.press('ArrowDown');
        let m = null, pv = null, ad = false;
        for (const t2 = Date.now(); Date.now() - t2 < 40000;) {
          await page.waitForTimeout(1000);
          m = await iso('(() => { const S = YTI.app.state; return { item: S.item && S.item.id, index: S.index, started: S.player.startedFor }; })()');
          ({ pv, ad } = await page.evaluate(() => { const mp = document.querySelector('#movie_player'); let id = null; try { id = mp.getVideoData().video_id; } catch { /* */ } return { pv: id, ad: !!(mp && mp.classList.contains('ad-showing')) }; }));
          if (!ad && m && m.started === m.item && Date.now() - t2 > 6000) break;
        }
        check('L7 a swipe right after a reload: Instant shows the video YouTube plays', shownAt === null || ad ? null : !!m && m.item === pv && m.index === 1,
          `shown after ${shownAt} ms (YouTube's app had moved the player: ${reported}); Instant ${JSON.stringify(m)} YouTube ${pv}${ad ? ' (ad still playing)' : ''}`);
      }
      const tog = await sendToTab({ type: 'yti:toggle' });
      await page.waitForTimeout(1200);
      s = await st();
      check('L4 popup toggle closes Instant and reports it', tog && tog.ok && tog.active === false && !s.active, JSON.stringify(tog));
      {
        // The feed failing as ⚡ starts on a watch page: the video goes on in Instant (not under an error card), and ↓
        // tries the feed again.
        let failing = true;
        const FEED = /\/youtubei\/v1\/(browse|next|search)(\?|$)/;
        const route = (rt) => (failing ? rt.abort('failed') : rt.fallback());
        await ctx.route(FEED, route);
        const b = await st();
        await page.locator('#yti-launcher .yti-launch-main').click({ timeout: 5000 }).catch(() => {});
        let toast = null;
        for (const t1 = Date.now(); Date.now() - t1 < 6000; await page.waitForTimeout(300)) toast = toast || (await st()).toasts.find((t) => /Couldn’t load/.test(t)) || null;
        const a1 = await st();
        failing = false;
        await page.keyboard.press('ArrowDown');
        r = await waitFor('feed-retry', playing(a1.vid), 20000);
        await ctx.unroute(FEED, route);
        check('L8 the feed failing as ⚡ starts on a watch page: the video goes on in Instant, ↓ then tries again', a1.active && a1.vid === b.vid && !a1.msg && !a1.playerHidden && !!toast && r.ok,
          `${b.vid} → ${a1.vid} card=${a1.msg} hidden=${a1.playerHidden} toast="${toast}"; after ↓ ${r.s.vid} ${r.ok ? '' : JSON.stringify(r.s)}`);
        if ((await st()).active) { await sendToTab({ type: 'yti:toggle' }); await page.waitForTimeout(1200); }
      }
    }

    // ---------------------------------------------------------------- M. "Swipe these" on a search page
    await page.goto('https://www.youtube.com/results?search_query=space+documentary', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    s = await st();
    check('M1 search page: no auto-start, launcher says "Swipe these"', !s.active && !!s.launcher && /Swipe these/i.test(s.launcher.label), JSON.stringify(s.launcher));
    await shot('M-search-page');
    if (s.launcher) {
      await page.locator('#yti-launcher .yti-launch-main').click();
      r = await waitFor('page-feed', playing(null), 25000);
      await page.waitForTimeout(800);
      s = await st();
      await shot('M-page-feed');
      const pill = await page.evaluate(() => (document.querySelector('#yti-root .yti-source-text') || {}).textContent || '');
      check('M2 swiping the search results plays the first result', r.ok, `${s.vid} pill="${pill}"`);
      prevVid = s.vid;
      await page.keyboard.press('ArrowDown');
      r = await waitFor('page-next', playing(prevVid), 20000);
      if (!r.ok) await shot('M3-fail');
      check('M3 ↓ moves through the search results', r.ok, `${prevVid} → ${r.s.vid} ${r.ok ? '' : JSON.stringify(r.s)}`);
    }

    // ---------------------------------------------------------------- N. exit then SPA home: no auto restart
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const a = document.querySelector('ytd-topbar-logo-renderer a, a#logo'); if (a) a.click(); });
    await page.waitForTimeout(4000);
    s = await st();
    check('N1 after an exit, going Home in the same tab does not restart Instant', !s.active && s.url === '/', `${s.url} active=${s.active}`);
    const op = await sendToTab({ type: 'yti:open', feed: 'home' });
    r = await waitFor('reopen', (x) => x.active && (x.msg || x.vid), 15000);
    check('N2 popup "Open" starts Instant again', op && op.ok && r.ok, `${JSON.stringify(op)} msg=${r.s.msg}`);
    const status = await sendToTab({ type: 'yti:status' });
    check('N3 status message reports state', status && status.ok && status.active === true, JSON.stringify(status));
    await shot('N-reopened');
    // Leaving YouTube with Instant still open, then following a link back in the same tab: regular YouTube.
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.goto('https://www.youtube.com/watch?v=JF8EFyGaGDM', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    s = await st();
    check('N4 a later YouTube link in the same tab opens regular YouTube (no stale resume)', !s.active && !s.booting && s.appVisible === 'visible', `${s.url} active=${s.active} booting=${s.booting}`);
    // A reload brings Instant back wherever it was open, also on a page it can't swipe (it shows a card there).
    await page.goto('https://www.youtube.com/feed/history', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    await page.evaluate(() => sessionStorage.setItem('yti:resume', JSON.stringify({ type: 'search', query: 'cooking' })));
    await page.reload({ waitUntil: 'domcontentloaded' });
    r = await waitFor('resume-anywhere', (x) => x.active, 15000);
    check('N5 a reload brings Instant back on any page it was open on', r.ok, `${r.s.url} active=${r.s.active}`);

    // ---------------------------------------------------------------- O. YouTube's miniplayer
    {
      // A new tab: a video link (regular YouTube), then YouTube's miniplayer (i) to browse Home while it plays. This
      // tab goes quiet first, so only the miniplayer can keep Instant from starting there.
      await page.goto('about:blank');
      const p2 = await ctx.newPage();
      const ps = () => p2.evaluate(() => {
        const de = document.documentElement, mp = document.querySelector('#movie_player');
        let vid = null, state = null;
        try { vid = mp.getVideoData().video_id; state = mp.getPlayerState(); } catch { /* not ready */ }
        const cs = getComputedStyle(de), v = (k) => parseFloat(cs.getPropertyValue(k));
        const b = mp && mp.getBoundingClientRect();
        return {
          url: location.pathname, active: de.classList.contains('yti-active'), hidden: de.classList.contains('yti-player-hidden'),
          mini: !!document.querySelector('ytd-miniplayer #movie_player'), vid, state, ad: !!(mp && mp.classList.contains('ad-showing')),
          onStage: !!b && Math.abs(b.x - v('--yti-x')) < 2 && Math.abs(b.y - v('--yti-y')) < 2 && Math.abs(b.width - v('--yti-w')) < 2,
        };
      }).catch(() => null);
      await p2.goto('https://www.youtube.com/watch?v=aqz-KE-bpKQ', { waitUntil: 'domcontentloaded' });
      // `i` works once YouTube's app runs (it has moved its player into the watch page), not before.
      let o = null;
      for (const until = Date.now() + 40000; Date.now() < until; await p2.waitForTimeout(500)) {
        o = await ps();
        if (o && o.state === 1 && !o.ad && !o.mini && await p2.evaluate(() => !!document.querySelector('ytd-watch-flexy #movie_player'))) break;
      }
      await p2.waitForTimeout(1500);
      await p2.keyboard.press('i');
      let o1 = null;
      for (const until = Date.now() + 8000; Date.now() < until; await p2.waitForTimeout(500)) { o1 = await ps(); if (o1 && o1.mini) break; }
      await p2.waitForTimeout(4000);   // an auto-start would come by now
      o1 = await ps();
      if (!o1 || (!o1.mini && !o1.active && o1.url !== '/')) check('O1 Home with a video in YouTube\'s miniplayer', null, `YouTube's miniplayer didn't open: ${JSON.stringify(o1)}`);
      else check('O1 Home with a video in YouTube\'s miniplayer: no auto-start over it', o1.url === '/' && o1.mini && !o1.active, JSON.stringify(o1));
      if (o1 && o1.mini && !o1.active) {
        await p2.locator('#yti-launcher .yti-launch-main').click({ timeout: 5000 }).catch(() => {});
        let o2 = null;
        for (const until = Date.now() + 20000; Date.now() < until; await p2.waitForTimeout(400)) { o2 = await ps(); if (o2 && o2.active && !o2.hidden && o2.onStage && !o2.mini) break; }
        check('O2 ⚡ with the miniplayer up starts Instant with that video, on the stage', !!o2 && o2.active && !o2.hidden && o2.onStage && !o2.mini && o2.vid === o1.vid && /^\/watch/.test(o2.url), JSON.stringify(o2));
      } else check('O2 ⚡ with the miniplayer up starts Instant with that video', null, 'no miniplayer to start from');
      await p2.close();
    }

    // ---------------------------------------------------------------- U. another YouTube tab answers late
    {
      // A stand-in for a busy YouTube tab playing with sound: it answers the new tab's question on the tabs' channel
      // late, while the browser's sound indicator (off in a quiet stretch, and always headless) says no. Under 200 ms
      // Instant doesn't start; up to 1.5 s, an auto-start that began stops at once, before its first video.
      const fake = await ctx.newPage();
      await fake.goto('https://www.youtube.com/robots.txt', { waitUntil: 'domcontentloaded' });
      for (const [name, delay] of [['U1', 150], ['U2', 900]]) {
        await fake.evaluate((d) => {
          if (window.__bc) window.__bc.close();
          const bc = window.__bc = new BroadcastChannel('yti:tabs');
          window.__answeredAt = null;
          bc.onmessage = (e) => {
            const m = e.data;
            if (m && m.type === 'query') setTimeout(() => { bc.postMessage({ type: 'playing', from: 'stand-in', to: m.from }); window.__answeredAt = Date.now(); }, d);
          };
        }, delay);
        const t = await ctx.newPage();
        await t.addInitScript(() => {
          const log = window.__q = { act: [], watch: null };
          let was = false;
          const check = () => { const a = !!document.documentElement && document.documentElement.classList.contains('yti-active'); if (a !== was) { was = a; log.act.push({ a, t: Date.now() }); } };
          const mo = new MutationObserver(check);
          const start = () => { if (!document.documentElement) { setTimeout(start, 2); return; } mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); check(); };
          start();
          // A first video of Instant's means a watch navigation (Home's own previews and promos play on Home).
          document.addEventListener('yt-navigate-start', (e) => { const ep = (e.detail && e.detail.endpoint) || {}; if (!log.watch && (ep.watchEndpoint || /^\/watch/.test(String((e.detail && e.detail.url) || '')))) log.watch = Date.now(); }, true);
          setInterval(() => { if (!log.watch && location.pathname.startsWith('/watch')) log.watch = Date.now(); }, 100);
        });
        await t.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded' });
        await t.waitForTimeout(9000);
        const q = await t.evaluate(() => ({ ...window.__q, active: document.documentElement.classList.contains('yti-active'), dismissed: sessionStorage.getItem('yti:dismissed'),
          launcher: !!document.querySelector('#yti-launcher .yti-launch:not([hidden])') })).catch(() => null);
        const answeredAt = await fake.evaluate(() => window.__answeredAt);
        const on = q && q.act.find((x) => x.a), off = q && q.act.find((x) => !x.a && on && x.t >= on.t);
        const closedAfter = on && off && answeredAt ? off.t - answeredAt : null;
        const ok = !!q && !!answeredAt && !q.active && !q.watch && !q.dismissed && q.launcher && (!on || (closedAfter !== null && closedAfter < 1000));
        check(`${name} another tab answering ${delay} ms late: no auto-start plays${delay > 200 ? ', a started one closes at once' : ''}`, ok,
          q ? `answered=${!!answeredAt} opened=${!!on} closed ${closedAfter} ms after the answer; active=${q.active} to a video=${!!q.watch} dismissed=${q.dismissed} ⚡=${q.launcher}` : 'no page');
        await t.close();
      }
      await fake.close();
    }
    // Ads seen at any point during the run
    if (!adObs.length) check('AD ads observed', null, 'no ad played in this run');
    else {
      // An ad under our poster is the left video's (swiped away from), only until YouTube swaps videos: never longer.
      let run = 0, longest = 0, prev = null;
      for (const o of adObs) {
        run = o.hidden && prev && prev.hidden && prev.label === o.label && o.at - prev.at < 600 ? run + (o.at - prev.at) : 0;
        longest = Math.max(longest, run);
        prev = o;
      }
      check('AD5 no ad stays under our poster for more than a moment', longest < 2500, `longest ${longest} ms; ${adObs.filter((o) => o.hidden).length} of ${adObs.length} samples hidden`);
      const shown = adObs.filter((o) => !o.hidden);
      const withCompanion = shown.filter((o) => o.companion && o.companion.text > 0);
      const badCompanion = withCompanion.filter((o) => !(o.companion.vis === 'visible' && o.companion.w > 50));
      check('AD1 companion banner visible while its video ad plays', withCompanion.length === 0 ? null : badCompanion.length === 0,
        `${shown.length} ad samples on screen, ${withCompanion.length} with a companion; e.g. ${JSON.stringify((badCompanion[0] || withCompanion[0] || adObs[0]).companion)}`);
      const covered = shown.filter((o) => o.covered.length);
      check('AD2 nothing of ours covers the ad labels, links or Skip', covered.length === 0, covered.slice(0, 2).map((o) => `${o.label} ${o.vid} "${(o.title || '').slice(0, 30)}": ` + o.covered.join('; ')).join(' | '));
      // YouTube's own ad cards slide in from the player's edge: one sample caught mid-slide is no layout problem.
      const outside = shown.filter((o) => o.outside && o.outside.length);
      check('AD4 the ad\'s labels and links lie inside the player', outside.length === 0 ? true : outside.length === 1 ? null : false, outside.slice(0, 2).map((o) => `${o.label} ${o.vid}: ` + o.outside.join('; ')).join(' | '));
      check('AD3 onboarding coach never shows over an ad', shown.every((o) => !o.coach), `${shown.filter((o) => o.coach).length} samples with coach`);
      check('AD6 Enter presses YouTube\'s Skip once it shows (Instant gives it the focus)', skipTests.length ? skipTests.every((t) => t.focused && t.gone) : null, skipTests.length ? JSON.stringify(skipTests) : 'YouTube showed no Skip button in this run');
      check('AD7 …and the Ad badge says so', skipTests.length ? skipTests.every((t) => /Press Enter to skip/.test(t.badge)) : null, skipTests.length ? JSON.stringify(skipTests.map((t) => t.badge)) : 'no Skip button seen');
    }
  } catch (e) {
    log('ERROR', e.stack || e.message);
    check('script error', false, e.message);
    await shot('99-error');
  } finally {
    const pass = results.filter((x) => x.ok === 'PASS').length;
    const fail = results.filter((x) => x.ok === 'FAIL');
    const skip = results.filter((x) => x.ok === 'SKIP').length;
    console.log(`\n==== ${pass} passed, ${fail.length} failed, ${skip} skipped ====`);
    for (const f of fail) console.log(`FAIL ${f.name} — ${f.detail}`);
    console.log('\nconsole/page errors:\n' + (errors.join('\n') || '(none)'));
    await ctx.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still locked: the OS temp cleanup takes it */ }
  }
})();
