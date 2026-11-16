// Behavioural checks for YTI.View (complements the screenshots of shoot.cjs):  node harness/check.cjs
// Runs in harness/view.html?bare=1 (fake YouTube DOM, Trusted Types enforced, no mock controller).
'use strict';
const path = require('path');

function loadPlaywright() {
  for (const t of [process.env.YTI_PLAYWRIGHT, 'playwright'].filter(Boolean)) { try { return require(t); } catch { /* next */ } }
  throw new Error('Playwright not found: npm i playwright, or set YTI_PLAYWRIGHT=<path to node_modules/playwright>');
}
const { chromium } = loadPlaywright();
const PAGE = 'file:///' + path.join(__dirname, 'view.html').replace(/\\/g, '/') + '?bare=1';

const ITEM = (id, extra = {}) => ({
  id, title: 'Video ' + id, channel: { id: 'UC' + id, name: 'Channel ' + id, avatar: null, verified: false },
  thumb: null, movingThumb: null, durationText: '10:00', durationSec: 600, viewsText: '1K views', publishedText: '1 day ago',
  isLive: false, isUpcoming: false, isMembersOnly: false, watchedPercent: 0, endpoint: null,
  feedback: { notInterested: 'tok', dontRecommend: null }, inWatchLater: false, ...extra,
});

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(PAGE);
  await page.waitForFunction(() => window.YTI && window.YTI.View);

  // No global key listeners from the view: compare window/document listeners before and after building one.
  const cdp = await page.context().newCDPSession(page);
  const listeners = async () => {
    const out = {};
    for (const expr of ['window', 'document']) {
      const { result } = await cdp.send('Runtime.evaluate', { expression: expr });
      const { listeners: ls } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
      out[expr] = ls.map((l) => l.type).sort().join(',');
    }
    return out;
  };
  const before = await listeners();
  const DATA = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((id) => [id, ITEM(id)]));
  DATA.f = ITEM('f', { feedback: { notInterested: null, dontRecommend: null } });
  DATA.g = ITEM('g');
  DATA.h = ITEM('h');

  // Phase 1: build, mount and exercise a view (every panel), then compare window/document listeners.
  await page.evaluate((DATA) => {
    window.__calls = [];
    const handlers = new Proxy({}, { get: (_, name) => (...args) => window.__calls.push([name, ...args]) });
    // Minimal YouTube DOM; view.html gives #player-container a transform + containment to trap position:fixed.
    const { h } = YTI.util;
    document.body.prepend(h('ytd-app', null, h('ytd-watch-flexy', null, h('div', { id: 'player-container' }, h('div', { id: 'movie_player' })))));
    const probe = window.__probe = new YTI.View(handlers);
    probe.mount(); probe.setActive(true); probe.renderItem(DATA.a, { loggedIn: true, index: 0, total: 3 });
    probe.openDrawer('comments'); probe.showSettings(true, {}); probe.showHelp(true); probe.showOnboarding(true);
    document.querySelector('.yti-search-btn').click();
  }, DATA);
  const after = await listeners();   // while mounted
  const added = ['window', 'document'].map((k) => `${k}: ${after[k].split(',').filter((t) => !before[k].split(',').includes(t)).join(',') || '-'}`).join('; ');
  await page.evaluate(() => {
    const p = window.__probe;
    p.showOnboarding(false); p.showHelp(false); p.closeDrawer(); p.setActive(false); p.unmount();
  });
  const leftover = await listeners();
  const leaked = ['window', 'document'].some((k) => leftover[k] !== before[k]);

  const results = await page.evaluate(async (DATA) => {
    const ITEM = (id) => JSON.parse(JSON.stringify(DATA[id]));
    const log = [];
    const calls = [];
    const ok = (cond, msg) => log.push((cond ? 'ok   ' : 'FAIL ') + msg);
    const handlers = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) });
    const v = new YTI.View(handlers);

    // 1) every method is safe before mount and with missing data
    let threw = null;
    try {
      v.layout(); v.setAspect(); v.setDrawerOpen(true); v.setDrawerOpen(false); v.setImmersive(false); v.setTabs(); v.setTabs({});
      v.setChips(); v.setChips(null, null); v.setNeighbors(); v.setNeighbors({}); v.setPlayerReady(false);
      v.renderItem(null); v.renderItem(ITEM('a')); v.renderDigest(null); v.renderDigest({});
      v.setRating(); v.setSaved(); v.setSubscribed(); v.setProgress(); v.setProgress({}); v.setHeatmap(null); v.setHeatmap({});
      v.setChapters(); v.setChapters(null); v.setMuted(); v.showUnmute(); v.setAd(); v.setPaused(); v.setCounter(); v.setLoading(null);
      v.setLoading({}); v.showMessage(null); v.showMessage({}); v.toast(); v.toast('x'); v.openDrawer(); v.closeDrawer(); v.isDrawerOpen(); v.drawerTab();
      v.renderDetails(); v.renderDetails(null, {}); v.renderChapters(); v.renderChapters(null, null); v.renderComments(); v.renderComments(null, {});
      v.showHelp(false); v.showSettings(false); v.showOnboarding(false); v.isOverlayOpen(); v.setIdle(false); v.showLauncher(); v.showLauncher({});
      v.setCover(); v.setCover(true); v.setCover(false); v.isCover(); v.setSleep(); v.setSleep('5 min'); v.setSleep(null); v.setAccent(); v.setAccent('ocean'); v.setAccent('ruby');
      await v.slide(1);
      v.showMessage(null);
    } catch (e) { threw = e.message; }
    ok(!threw, 'all methods safe before mount / with missing data' + (threw ? ': ' + threw : ''));

    // 2) mount + activate; layout publishes the rect and dispatches exactly one resize (no feedback loop)
    let resizes = 0;
    window.addEventListener('resize', () => resizes++);
    v.mount();
    v.setActive(true);
    resizes = 0;
    const r = v.layout();
    const cs = getComputedStyle(document.documentElement);
    ok(r && r.w > 0 && Math.abs(parseFloat(cs.getPropertyValue('--yti-w')) - r.w) < 0.5, `layout() returns the rect and writes --yti-w (${r.w}x${r.h})`);
    await new Promise((res) => setTimeout(res, 300));
    ok(resizes === 1, `layout() dispatched ${resizes} resize event(s), expected 1`);
    ok(document.documentElement.classList.contains('yti-active'), 'setActive(true) adds html.yti-active');
    const p = document.querySelector('#movie_player').getBoundingClientRect();
    ok(Math.abs(p.x - r.x) < 1 && Math.abs(p.width - r.w) < 1 && Math.abs(p.height - r.h) < 1, 'player is positioned on the stage rect (ancestor transform/contain neutralised)');
    const z = (el) => getComputedStyle(el).zIndex;
    ok(z(document.getElementById('yti-backdrop')) === '-1', 'backdrop stays below the player');

    // 3) slide order A (slide, then setNeighbors queued) and order B (setNeighbors, then slide)
    const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ITEM(id));
    const tri = (i) => ({ prev: items[i - 1] || null, cur: items[i], next: items[i + 1] || null });
    v.setNeighbors(tri(0));
    const curId = () => v.cards.cur.item && v.cards.cur.item.id;
    const pA = v.slide(1); v.setNeighbors(tri(1));
    ok(curId() === 'a', 'order A: cards unchanged until the animation ends');
    await pA;
    ok(curId() === 'b' && v.cards.next.item.id === 'c' && v.cards.prev.item.id === 'a', 'order A: cur=b next=c prev=a after slide');
    v.setNeighbors(tri(2)); const pB = v.slide(1); await pB;
    ok(curId() === 'c' && v.cards.next.item.id === 'd' && v.cards.prev.item.id === 'b', 'order B: cur=c next=d prev=b after slide');
    const pPrev = v.slide(-1); v.setNeighbors(tri(1)); await pPrev;
    ok(curId() === 'b' && v.cards.next.item.id === 'c', 'slide(-1): back to b');
    // rapid swipes without awaiting
    v.slide(1); v.setNeighbors(tri(2)); v.slide(1); v.setNeighbors(tri(3)); const last = v.slide(1); v.setNeighbors(tri(4)); await last;
    ok(curId() === 'e' && !document.querySelector('#yti-root').classList.contains('yti-is-sliding') && !document.documentElement.classList.contains('yti-sliding'),
      `rapid swipes settle on the last item (cur=${curId()})`);
    const slots = [...document.querySelectorAll('.yti-card')].map((c) => c.className.match(/yti-slot-(\w+)/)[1]).sort().join(',');
    ok(slots === 'cur,next,prev', 'exactly one card per slot');
    ok(getComputedStyle(v.track).transform === 'none', 'track transform reset after slides');

    // 4) player ready toggles
    v.setPlayerReady(false);
    ok(document.documentElement.classList.contains('yti-player-hidden'), 'setPlayerReady(false) adds html.yti-player-hidden');
    v.setPlayerReady(true);
    ok(!document.documentElement.classList.contains('yti-player-hidden'), 'setPlayerReady(true) removes it');

    // 5) handlers from the rail, gating when logged out
    v.renderItem(items[4], { loggedIn: true, index: 4, total: 5, hasMore: true });
    calls.length = 0;
    document.querySelector('.yti-rail-btn[data-action="like"]').click();
    document.querySelector('.yti-rail-btn[data-action="share"]').click();
    ok(calls.some((c) => c[0] === 'onAction' && c[1] === 'like') && calls.some((c) => c[0] === 'onAction' && c[1] === 'share'), 'rail buttons call onAction(name)');
    v.renderItem(items[4], { loggedIn: false, index: 4, total: 5, hasMore: true });
    calls.length = 0;
    document.querySelector('.yti-rail-btn[data-action="like"]').click();
    ok(!calls.some((c) => c[1] === 'like') && document.querySelector('.yti-rail-btn[data-action="like"]').getAttribute('aria-disabled') === 'true',
      'logged out: like is aria-disabled and does not call onAction');
    const likeBtn = document.querySelector('.yti-rail-btn[data-action="like"]');
    ok(/Sign in/.test(likeBtn.title || likeBtn.getAttribute('data-yti-tip') || ''), 'logged out: tooltip explains why');
    v.renderItem(ITEM('f'), { loggedIn: true });
    ok(document.querySelector('.yti-rail-btn[data-action="notInterested"]').hidden, 'Not interested hidden without a feedback token');
    const askBtn = () => document.querySelector('.yti-rail-btn[data-action="ask"]');
    const askHiddenFirst = askBtn().hidden;
    v.setAsk(true);
    const askShown = !askBtn().hidden;
    v.renderItem(ITEM('g'), { loggedIn: true });
    ok(askHiddenFirst && askShown && askBtn().hidden, 'Ask shows only once setAsk(true), and a new video hides it again');

    // 5b) top bar: gear, refresh, hide-overlay (per video), no "Back to YouTube"; Join once subscribed; no paused icon
    ok(!document.querySelector('#yti-root .yti-exit') && ![...document.querySelectorAll('#yti-root .yti-topbar button')].some((b) => /Back to YouTube/.test(b.getAttribute('aria-label') || '')),
      'no "Back to YouTube" button in the top bar');
    ok(!document.querySelector('#yti-root .yti-paused'), 'no paused icon of ours over the video (YouTube shows its own)');
    calls.length = 0;
    document.querySelector('.yti-refresh-btn').click();
    document.querySelector('.yti-clear-btn').click();
    ok(calls.some((c) => c[0] === 'onAction' && c[1] === 'refresh') && calls.some((c) => c[0] === 'onAction' && c[1] === 'clearView'), 'refresh and hide-overlay buttons call onAction');
    v.setClear(true);
    await new Promise((r) => setTimeout(r, 700));   // they fade out (0.2 s), then hide
    const hiddenAll = ['.yti-info', '.yti-rail', '.yti-nav'].every((sel) => { const cs = getComputedStyle(document.querySelector('#yti-root ' + sel)); return cs.visibility === 'hidden' || +cs.opacity < 0.01; });
    const pressed = document.querySelector('.yti-clear-btn').getAttribute('aria-pressed') === 'true';
    v.renderItem(ITEM('h'), { loggedIn: true });
    ok(hiddenAll && pressed && !v.isClear() && document.querySelector('.yti-clear-btn').getAttribute('aria-pressed') === 'false',
      'setClear(true) hides the info, rail and nav; the next video shows them again' + ` (${JSON.stringify({ hiddenAll, pressed, clear: v.isClear(), vis: ['.yti-info', '.yti-rail', '.yti-nav'].map((sel) => { const el = document.querySelector('#yti-root ' + sel); return el ? getComputedStyle(el).visibility + '/' + el.hidden : 'none'; }) })})`);
    // 5c) "Keep the overlay hidden": the next video stays clean; turned off, it shows again
    v.setKeepClear(true); v.setClear(true);
    v.renderItem(ITEM('g'), { loggedIn: true });
    const kept = v.isClear();
    v.setKeepClear(false);
    v.renderItem(ITEM('h'), { loggedIn: true });
    ok(kept && !v.isClear(), 'setKeepClear(true) keeps the overlay hidden on the next video; off, the next video shows it');

    // 5d) queue: the top-bar button and the counter ask for it; rows jump; the current one is marked
    calls.length = 0;
    document.querySelector('.yti-queue-btn').click();
    document.querySelector('#yti-root .yti-counter').click();
    ok(calls.filter((c) => c[0] === 'onAction' && c[1] === 'queue').length === 2, 'queue button and counter call onAction(queue)');
    v.openDrawer('queue');
    v.renderQueue(items, 1, { hasMore: true });
    const rows = [...document.querySelectorAll('#yti-pane-queue .yti-q-item')];
    calls.length = 0;
    rows[1].click(); rows[3].click();
    const jumps = calls.filter((c) => c[0] === 'onJump').map((c) => c[1]).join(',');
    ok(rows.length === 5 && rows[1].classList.contains('yti-on') && rows[0].classList.contains('yti-past') && jumps === '3',
      `queue lists the feed, marks the current video and jumps to a clicked one (rows=${rows.length} jumps=${jumps})`);
    v.renderQueue(items, 3, { hasMore: false });
    const same = document.querySelector('#yti-pane-queue .yti-q-item') === rows[0];
    ok(same && rows[3].classList.contains('yti-on') && !rows[1].classList.contains('yti-on') && /whole feed/.test(document.querySelector('#yti-pane-queue .yti-c-pager').textContent)
      && document.querySelector('.yti-queue-btn').getAttribute('aria-pressed') === 'true',
      'queue: a move re-marks the rows without rebuilding them; the end of the feed says so; its button shows pressed');
    v.closeDrawer();

    // 5e) tooltips: a title becomes our own tooltip with its key as a key cap; no native title is left
    const eyeBtn = document.querySelector('.yti-clear-btn');
    eyeBtn.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    await new Promise((r) => setTimeout(r, 600));
    const tipEl = document.querySelector('#yti-launcher .yti-tip');
    const tipShown = tipEl.classList.contains('yti-show') && /Hide the overlay/.test(tipEl.textContent) && tipEl.querySelector('.yti-kbd').textContent === 'O';
    eyeBtn.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }));
    ok(tipShown && !tipEl.classList.contains('yti-show') && !document.querySelector('#yti-root [title]'),
      `tooltip shows "Hide the overlay" with the O key and hides on leave; no native title left (${tipEl.textContent})`);

    // 5f) a toast can name the key that undoes it
    v.toast('Overlay hidden on this video', { hint: { key: 'O', text: 'shows it' } });
    const th = document.querySelector('#yti-launcher .yti-toast:last-child .yti-toast-hint');
    ok(th && th.querySelector('.yti-kbd').textContent === 'O' && /shows it/.test(th.textContent), 'toast hint shows the key');

    // 5g) thumbnail mode: the thumbnail in place of the video, inside YouTube's player; never over an ad
    const mp = document.querySelector('#movie_player');
    const cover = () => mp.querySelector(':scope > .yti-cover');
    const shown = (el) => !!el && getComputedStyle(el).display !== 'none';
    const coverBtn = document.querySelector('#yti-root .yti-cover-btn');
    const badge = document.querySelector('#yti-root .yti-coverbadge');
    calls.length = 0;
    coverBtn.click();
    ok(calls.some((c) => c[0] === 'onAction' && c[1] === 'cover') && coverBtn.getAttribute('aria-pressed') === 'false' && !shown(cover()) && badge.hidden,
      'thumbnail button calls onAction(cover); off by default: no cover, no badge');
    v.renderItem(ITEM('h'), { loggedIn: true });
    v.setPlayerReady(true);
    v.setCover(true);
    const cr = cover().getBoundingClientRect(), pr = mp.getBoundingClientRect();
    const fills = Math.abs(cr.width - pr.width) < 1 && Math.abs(cr.height - pr.height) < 1 && Math.abs(cr.x - pr.x) < 1 && Math.abs(cr.y - pr.y) < 1;
    const coverSrc = () => cover().querySelector('.yti-cover-img').getAttribute('src') || '';
    const srcH = coverSrc();
    const order = [...mp.children].map((x) => x.className).filter((c) => /yti-(cover|pscrim)/.test(c)).map((c) => c.split(' ')[0]).join('>');
    ok(shown(cover()) && fills && /\/vi\/h\//.test(srcH) && order === 'yti-cover>yti-pscrim' && getComputedStyle(cover()).pointerEvents === 'none'
      && coverBtn.getAttribute('aria-pressed') === 'true' && !badge.hidden && v.isCover(),
      `setCover(true): the thumbnail fills the player under the fade, clicks pass through, button pressed, badge up (${JSON.stringify({ shown: shown(cover()), fills, srcH, order })})`);
    mp.classList.add('ad-showing'); v.setAd(true);
    const adCover = shown(cover()), adBadge = shown(badge);
    mp.classList.remove('ad-showing'); v.setAd(false);
    ok(!adCover && !adBadge && shown(cover()) && shown(badge), 'an ad is never covered: no thumbnail and no badge while one plays; both are back after it');
    v.renderItem(ITEM('g'), { loggedIn: true });
    ok(/\/vi\/g\//.test(coverSrc()) && shown(cover()), 'thumbnail mode stays on for the next video, with that video\'s thumbnail');
    calls.length = 0;
    badge.click();
    const badgeCall = calls.some((c) => c[0] === 'onAction' && c[1] === 'cover');
    v.setCover(false);
    ok(badgeCall && !shown(cover()) && badge.hidden && coverBtn.getAttribute('aria-pressed') === 'false' && !coverSrc(), 'the badge asks to show the video; setCover(false) takes the thumbnail away');
    v.setCover(true); v.setActive(false);
    const goneOff = !document.querySelector('.yti-cover');
    v.setActive(true); v.setPlayerReady(true);
    ok(goneOff && shown(cover()), 'closing Instant takes the cover out of YouTube\'s player; opening it again puts it back');
    v.setCover(false);
    v.renderItem(ITEM('h'), { loggedIn: true });

    // 5h) sleep timer button
    const sleepBtn = document.querySelector('#yti-root .yti-sleep-btn');
    calls.length = 0;
    sleepBtn.click();
    const sleepCall = calls.some((c) => c[0] === 'onAction' && c[1] === 'sleep');
    v.setSleep('29 min');
    const sleepOn = sleepBtn.getAttribute('aria-pressed') === 'true' && sleepBtn.textContent.trim() === '29m' && /29 min/.test(sleepBtn.getAttribute('aria-label'));
    v.setSleep('End of video');
    const sleepEnd = sleepBtn.textContent.trim() === 'End';
    v.setSleep(null);
    ok(sleepCall && sleepOn && sleepEnd && sleepBtn.getAttribute('aria-pressed') === 'false' && sleepBtn.textContent.trim() === '',
      'sleep timer button calls onAction(sleep) and shows what is left ("29m", "End"); off, it is a plain button again');

    // 5i) accent colour: one attribute on our roots switches the accent everywhere
    const accentOf = () => getComputedStyle(document.getElementById('yti-root')).getPropertyValue('--yti-accent').trim();
    const ruby = accentOf();
    v.setAccent('ocean');
    const ocean = accentOf(), launcherToo = document.getElementById('yti-launcher').dataset.accent === 'ocean';
    v.setAccent('ruby');
    ok(ruby === '#ff2e4d' && ocean === '#4c9dff' && launcherToo && accentOf() === '#ff2e4d', `setAccent switches the accent (${ruby} → ${ocean}) on the feed and the toasts`);

    const sub = () => document.querySelector('#yti-root .yti-info .yti-sub');
    v.renderDigest({ videoId: 'h', channel: { subscribed: true, join: true } });
    const joinText = sub().textContent.trim();
    calls.length = 0;
    sub().click();
    const joinCall = calls.some((c) => c[0] === 'onAction' && c[1] === 'join');
    v.renderDigest({ videoId: 'h', channel: { subscribed: true, join: false } });
    ok(joinText === 'Join' && joinCall && /Subscribed/.test(sub().textContent), 'subscribed + memberships: Join (onAction join); without: Subscribed');
    const gear = document.querySelector('#yti-root .yti-topbar button[aria-label="Settings"] svg');
    ok(gear && gear.querySelector('path') && /A7\.2/.test(gear.querySelector('path').getAttribute('d')), 'Settings shows a gear (not the sun-like icon)');

    // 6) search box: Enter -> onSearch, keystrokes do not reach page listeners
    let pageKeys = 0;
    document.addEventListener('keydown', () => pageKeys++);
    document.querySelector('.yti-search-btn').click();
    const input = document.querySelector('.yti-search-input');
    ok(document.activeElement === input, 'search button focuses the input synchronously');
    input.value = 'anglerfish';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    ok(calls.some((c) => c[0] === 'onSearch' && c[1] === 'anglerfish'), 'Enter in the search box calls onSearch(query)');
    ok(pageKeys === 0, 'search keystrokes do not bubble to YouTube');

    // 7) wheel inside scroll panels never reaches window bubble listeners, and panels are marked .yti-scroll
    let winWheel = 0;
    window.addEventListener('wheel', () => winWheel++);
    v.openDrawer('comments');
    const pane = document.querySelector('#yti-pane-comments');
    pane.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));
    document.querySelector('.yti-chips-list').dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));
    ok(winWheel === 0 && pane.closest('.yti-scroll') && document.querySelector('.yti-chips-list').closest('.yti-scroll'), 'wheel in drawer/chips stays inside (.yti-scroll)');
    ok(v.isDrawerOpen() && v.drawerTab() === 'comments', 'openDrawer(tab) / isDrawerOpen() / drawerTab()');

    // 8) details: timestamps seek, links open safely
    calls.length = 0;
    v.renderDetails(items[4], { videoId: 'e', descriptionRuns: [{ text: 'Intro ' }, { text: '1:02', seekSec: 62 }, { text: ' see ' }, { text: 'site', url: 'https://example.com/x' }, { text: ' bad', url: 'javascript:alert(1)' }] });
    document.querySelector('#yti-pane-details .yti-ts').click();
    ok(calls.some((c) => c[0] === 'onSeek' && c[1] === 62), 'description timestamp calls onSeek(62)');
    const links = [...document.querySelectorAll('#yti-pane-details a.yti-link')];
    ok(links.length === 1 && links[0].target === '_blank' && /noopener/.test(links[0].rel), 'links open in a new tab with rel=noopener; javascript: URLs are dropped');
    v.renderComments({ items: [{ id: '1', author: '@x', text: 'at 3:21 and https://example.org/a.', likesText: '1', replyCount: 0 }], continuation: null, countText: '1 Comment' }, {});
    const cts = document.querySelector('#yti-pane-comments .yti-ts');
    ok(cts && cts.textContent === '3:21' && document.querySelector('#yti-pane-comments a.yti-link').href === 'https://example.org/a', 'comment text: timestamps and links linkified (trailing dot trimmed)');

    // 9) settings / help / onboarding
    v.showSettings(true, { autoStart: true, hideWatched: false, minDurationSec: 300, defaultFeed: 'home', startMode: 'beginning', searchLength: 'any', breakReminderMin: 0 });
    ok(v.isOverlayOpen(), 'isOverlayOpen() with settings');
    calls.length = 0;
    document.querySelector('[data-key="hideWatched"] .yti-switch').click();
    ok(calls.some((c) => c[0] === 'onSettingsChange' && c[1].hideWatched === true), 'toggle calls onSettingsChange({hideWatched:true})');
    ok(document.querySelector('[data-key="minDurationSec"] select').value === '300', 'select shows a custom value (5 min)');
    const keys = [...document.querySelectorAll('.yti-set-row')].map((r) => r.dataset.key).sort().join(',');
    ok(keys === 'autoAdvance,autoStart,breakReminderMin,defaultFeed,hideLive,hideWatched,minDurationSec,resumePartial,searchLength,showLauncher,skipUnplayable,startMode,autoHideOverlay,keepOverlayHidden,singleKeys,seenMemory,thumbnailMode,accent'.split(',').sort().join(','),
      'settings modal covers every settings key');
    calls.length = 0;
    document.querySelector('[data-key="accent"] .yti-swatch[data-accent="violet"]').click();
    const violetNow = document.getElementById('yti-root').dataset.accent === 'violet';
    document.querySelector('[data-key="thumbnailMode"] .yti-switch').click();
    ok(calls.some((c) => c[0] === 'onSettingsChange' && c[1].accent === 'violet') && violetNow && calls.some((c) => c[0] === 'onSettingsChange' && c[1].thumbnailMode === true),
      'accent swatch and thumbnail mode switch call onSettingsChange; the accent shows at once');
    v.setAccent('ruby');
    calls.length = 0;
    document.querySelector('.yti-set-foot button').click();
    ok(calls.some((c) => c[0] === 'onSettingsReset'), '"Reset to defaults" calls onSettingsReset');
    v.showSettings(false); v.showHelp(true);
    ok(v.isOverlayOpen() && document.querySelector('.yti-help.yti-open'), 'showHelp(true)');
    const helpText = document.querySelector('.yti-help').textContent;
    ok(/Hide \/ show the overlay/.test(helpText) && /Queue/.test(helpText) && /Thumbnail mode/.test(helpText), 'help lists the hide-overlay (O), queue (Q) and thumbnail mode (T) shortcuts');
    v.showHelp(false); v.showOnboarding(true);
    ok(v.isOverlayOpen(), 'showOnboarding(true)');
    calls.length = 0;
    document.querySelector('.yti-coach .yti-btn-primary').click();
    ok(!v.isOverlayOpen() && calls.some((c) => c[0] === 'onOnboardingDone'), '"Got it" closes the coach and calls onOnboardingDone');

    // 10) message with countdown + actions
    calls.length = 0;
    v.showMessage({ kind: 'unplayable', title: 'T', text: 'x', countdown: 3, actions: [{ id: 'skip', label: 'Skip', primary: true }], topics: ['space'] });
    document.querySelector('.yti-msg .yti-btn-primary').click();
    document.querySelector('.yti-msg .yti-topic').click();
    ok(calls.some((c) => c[0] === 'onMessageAction' && c[1] === 'skip') && calls.some((c) => c[0] === 'onTopic' && c[1] === 'space'), 'message actions and topics call their handlers');
    v.showMessage(null);

    // 11) progress: click to seek
    v.renderItem(items[4], { loggedIn: true });
    v.setProgress({ time: 30, duration: 600, loaded: 0.2 });
    const hit = document.querySelector('.yti-pg-hit').getBoundingClientRect();
    calls.length = 0;
    document.querySelector('.yti-pg-hit').dispatchEvent(new MouseEvent('click', { clientX: hit.left + hit.width / 2, clientY: hit.top + 5, bubbles: true }));
    const seek = calls.find((c) => c[0] === 'onSeek');
    ok(seek && Math.abs(seek[1] - 300) < 2, `clicking the middle of the progress seeks to ~300s (${seek && seek[1].toFixed(1)})`);

    // 11b) counter: setCounter takes the 1-based position (as app.js passes it); renderItem ctx.index is 0-based
    v.setCounter(1, 5, false);
    const cnt = () => document.querySelector('.yti-counter b').textContent + document.querySelector('.yti-counter span').textContent;
    ok(cnt() === '1/ 5' && document.querySelector('.yti-nav-btn[aria-label="Previous video"]').disabled, 'setCounter(1, 5) shows "1 / 5" with ▲ disabled');
    v.setCounter(5, 5, false);
    ok(document.querySelector('.yti-nav-btn[aria-label="Next video"]').disabled, 'setCounter(5, 5, false) disables ▼ at the end');
    v.setCounter(5, 5, true);
    ok(!document.querySelector('.yti-nav-btn[aria-label="Next video"]').disabled && cnt() === '5/ 5+', 'hasMore keeps ▼ enabled and shows "5+"');
    v.renderItem(ITEM('c'), { loggedIn: true, index: 2, total: 9, hasMore: false });
    ok(cnt() === '3/ 9', 'renderItem ctx.index 2 (0-based) shows "3 / 9"');

    // 11c) onboarding coach: scrolling over it dismisses it (app.js ignores wheel while an overlay is open)
    calls.length = 0;
    v.showOnboarding(true);
    document.querySelector('.yti-coach').dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }));
    ok(!v.isOverlayOpen() && calls.some((c) => c[0] === 'onOnboardingDone'), 'wheel over the coach dismisses it and calls onOnboardingDone');

    // 11d) the coach never covers a message (e.g. the logged-out sign-in screen with topic buttons)
    v.showOnboarding(true);
    v.showMessage({ kind: 'signin', title: 'Sign in', topics: ['a'] });
    ok(document.querySelector('.yti-coach').hidden && !v.isOverlayOpen(), 'coach waits while a message is shown (not an open overlay then)');
    v.showMessage(null);
    ok(!document.querySelector('.yti-coach').hidden && v.isOverlayOpen(), 'coach appears once the message is gone');
    v.showHelp(true); v.showOnboarding(false);
    ok(v.isOverlayOpen() && document.querySelector('.yti-help.yti-open'), 'closing the coach keeps help counted as open');
    v.showHelp(false);
    ok(!v.isOverlayOpen(), 'no overlay left open');

    // 12) launcher only while inactive
    v.showLauncher({ visible: true, label: 'Swipe these' });
    ok(document.querySelector('.yti-launch').hidden, 'launcher hidden while active');
    v.setActive(false);
    ok(!document.querySelector('.yti-launch').hidden && document.querySelector('.yti-launch-label').textContent === 'Swipe these', 'launcher visible with label while inactive');
    ok(!document.documentElement.classList.contains('yti-active') && getComputedStyle(document.querySelector('ytd-app')).visibility === 'visible', 'setActive(false) restores YouTube');

    // 12b) boot.js class hides YouTube before activation, and stops mattering once active
    document.documentElement.classList.add('yti-booting');
    const hiddenWhileBooting = getComputedStyle(document.querySelector('ytd-app')).visibility === 'hidden';
    document.documentElement.classList.remove('yti-booting');
    ok(hiddenWhileBooting && getComputedStyle(document.querySelector('ytd-app')).visibility === 'visible', 'html.yti-booting hides ytd-app; removing it restores YouTube');

    // 13) Trusted Types really enforced on this page
    let tt = false;
    try { document.createElement('div').innerHTML = '<b>x</b>'; } catch { tt = true; }
    ok(tt, 'Trusted Types enforced in the harness (innerHTML throws)');

    // 14) unmount cleans up
    v.unmount();
    ok(!document.getElementById('yti-root') && !document.getElementById('yti-backdrop') && !document.getElementById('yti-launcher'), 'unmount() removes our nodes');
    return log;
  }, DATA);

  const keyAdded = /key/.test(added);
  results.push((keyAdded ? 'FAIL ' : 'ok   ') + `no global key listeners while mounted (added ${added})`);
  results.push((leaked ? 'FAIL ' : 'ok   ') + 'unmount() removes its window/document listeners');
  if (errors.length) results.push('FAIL page errors: ' + errors.join(' | '));
  console.log(results.join('\n'));
  const failed = results.filter((l) => l.startsWith('FAIL')).length;
  console.log(`\n${failed ? failed + ' FAILED' : 'all passed'} (${results.length} checks)`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
