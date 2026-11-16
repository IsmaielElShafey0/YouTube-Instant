// Dev harness for YTI.View. Fakes the bits of youtube.com the view relies on (ytd-app > ytd-watch-flexy >
// #movie_player with a YouTube-like control bar), feeds realistic data and drives the view the way app.js does.
// Open harness/view.html in Chrome. Pick a state with ?state=… or #state=… :
//   playing (default) poster loading drawer-details drawer-chapters drawer-comments empty unplayable error end
//   signin settings help onboarding immersive ad paused idle unmute search related loggedout launcher toast
//   aspect43 liked arabic cover (thumbnail mode) sleep narrow (= playing; narrow/short layouts follow the window size)
// Options: freeze=1 (no ticking, for screenshots) · theme=light (launcher page) · order=b (setNeighbors before slide)
//          accent=ruby|sunset|emerald|ocean|violet|rose
//          bare=1 (mock does nothing; harness/check.cjs builds its own DOM and View)
// Tools: node harness/shoot.cjs <outDir> (screenshots + geometry checks) · node harness/check.cjs (API/behaviour checks)
// Keys (like app.js): ↓/↑ PgDn/PgUp next/prev, wheel, Esc, ? help, D details, Shift+C comments, F immersive, L launcher.
// window.__yti exposes { view, next, prev, state } for Playwright (harness/shoot.cjs).
(function () {
  'use strict';
  const YTI = globalThis.YTI;
  const { h, icon, formatTime, sleep } = YTI.util;

  const params = new URLSearchParams(location.search.slice(1) + '&' + location.hash.slice(1));
  if (params.get('bare') === '1') return;   // harness/check.cjs builds its own View
  const STATE = params.get('state') || 'playing';
  const FREEZE = params.get('freeze') === '1';
  const ORDER_B = params.get('order') === 'b';
  if (params.get('theme') === 'light') document.documentElement.setAttribute('light', '');

  // ------------------------------------------------------------------ data (real ids/titles from tests/fixtures)
  const hq = (id) => `https://i.ytimg.com/vi/${id}/hq720.jpg`;
  const an = (id, q) => `https://i.ytimg.com/an_webp/${id}/mqdefault_6s.webp?du=3000&${q}`;
  const yt3 = (p) => `https://yt3.ggpht.com/${p}=s68-c-k-c0x00ffffff-no-rj`;
  const AV = {
    nwf: yt3('ytc/AIdro_l7uodbmSa8A9iRBSOLQcvLX8hSmzLFi1aq_drVVZMTcjA'),
    deepmind: yt3('xofhdRNoyqgAB_YpJgAQeasGtE6gTEXpR2v1vyMmtqlRCmoEUIsTGJcavUORLhhKQk3b9UeUFw'),
    fdspace: yt3('dC4mi6yCZIm4_wIyYuMw8k1SMeqmodncLgsMM5G8OGXsMOU4dA035mSQ4V1svzgsPgembv9VJA'),
    b2n: yt3('UFc7FoqddJjva4D617MRV8f1ina5aGhqqh2XQPiRnVfdhbHxZoMlTzKIwhfmO3wywmZDsa-RFJs'),
    historyhit: yt3('ytc/AIdro_m-yFDQEOnPNCKHQMgQYdaxQ4L6YP8JKLe4HSwrRgSvpHI'),
    paleora: yt3('pIhn5Yd4hcZrYkZZwPT6_SDtheIgbiODHGM-J5FpHnpVztCHpy9n6ta-TBXxaGj85_sUaiTZ0Q'),
    openplanet: yt3('d1UatS6TWIBm7Y6htuBnsouny-8_Ciwro82eqIwihGAaPw7wVz5A4OLo341pd51RJFkNoABfpA'),
    netflix: yt3('3b73AYEMMfa3SX5KJMeygio9smTPvrPrpicuQZbfQ_2DN7dV_ApiRM4CdYjSprEy1YYvt_9b'),
    forest: yt3('L-G9CfcLNmBcuD1ypUWIBRTqc7WhzJp2-dWoYI0hlhYOKPnqQaHVgtBkuDfC3EXG39NUlEnCzg'),
  };
  const dur = (t) => t.split(':').reduce((a, v) => a * 60 + Number(v), 0);
  function item(id, title, channel, views, published, durationText, o = {}) {
    return {
      id, title,
      channel: { id: 'UC' + id.replace(/[^\w]/g, 'x') + 'chan', name: channel, avatar: o.avatar || null, verified: !!o.verified },
      thumb: hq(id), movingThumb: o.moving || null,
      durationText, durationSec: dur(durationText), viewsText: views, publishedText: published,
      isLive: false, isUpcoming: false, isMembersOnly: false, watchedPercent: o.watched || 0,
      endpoint: { watchEndpoint: { videoId: id } },
      feedback: { notInterested: o.ni === false ? null : 'ni-' + id, dontRecommend: null },
      inWatchLater: o.wl === undefined ? false : o.wl,
    };
  }
  const ITEMS = [
    item('VlcI2Vu5uV4', 'Into the Abyss: Creatures of the Midwater (Full Movie)', 'Natural World Facts', '11M views', '1 year ago', '1:23:12',
      { verified: true, avatar: AV.nwf, moving: an('VlcI2Vu5uV4', 'sqp=COy1oNcG&rs=AOn4CLDQSL0j0ea6uTkyfuKJQWb6Ez-Ifg') }),
    item('d95J8yzvjbQ', 'The Thinking Game | Full documentary | Tribeca Film Festival official selection', 'Google DeepMind', '442M views', '11 months ago', '1:24:08',
      { verified: true, avatar: AV.deepmind, moving: an('d95J8yzvjbQ', 'sqp=COjZoNcG&rs=AOn4CLAX8ZcmdU4tyENTKwjB7SfyRrN6rw') }),
    item('ODWKrhs_5xs', 'Are We Alone? The Mystery of the Fermi Paradox | Free Documentary Space', 'Free Documentary - Space', '1.4M views', '2 months ago', '53:29',
      { avatar: AV.fdspace, moving: an('ODWKrhs_5xs', 'sqp=CJ3koNcG&rs=AOn4CLAfObB9b15e92uFwY0mySi4VYQ9Gg'), watched: 35 }),
    item('CskfvgEItPA', 'The ENTIRE History of Egypt | Ancient Civilizations Documentary', 'Beginning To Now', '4.7M views', '3 years ago', '1:37:15',
      { avatar: AV.b2n, moving: an('CskfvgEItPA', 'sqp=CKC3oNcG&rs=AOn4CLAthRRBvlJHOVg1uFQzWZa72Djdog') }),
    item('LXb3EKWsInQ', 'COSTA RICA IN 4K 60fps HDR (ULTRA HD)', 'Jacob + Katie Schwarz', '190M views', '5 years ago', '5:14', { verified: true }),
    item('-5WVRTSaKCY', 'Bismarck: How the Royal Navy Sank Hitler’s Best Battleship | Full Documentary', 'History Hit', '2.7M views', '2 years ago', '1:36:16',
      { avatar: AV.historyhit, verified: true, moving: an('-5WVRTSaKCY', 'sqp=CKLtoNcG&rs=AOn4CLDLRMdsCrCgdBz4S_j_O-1og4C79A') }),
    item('1ntZASV5MS4', 'The Entire History of Earth | Full Documentary', 'Paleora', '1.3M views', '11 months ago', '2:47:01',
      { avatar: AV.paleora, moving: an('1ntZASV5MS4', 'sqp=CIz8oNcG&rs=AOn4CLBnS-0sPg49WLpYsiJ9F30voVVRMA') }),
    item('aqz-KE-bpKQ', 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film', 'Blender', '13M views', '10 years ago', '10:35', { verified: true, ni: false }),
    item('h3mRsvFmWi0', 'How to Live on Earth | Feature Documentary | Presented by Benedict Cumberbatch', 'Open Planet', '8.5M views', '1 month ago', '1:36:37',
      { avatar: AV.openplanet, moving: an('h3mRsvFmWi0', 'sqp=CMf_oNcG&rs=AOn4CLAGWI4J3kuAX6791h9hYsXpkA1w_w') }),
    item('1LrcTa0dDmw', 'Into the Abyss: Chemosynthetic Oases (Full Movie)', 'Natural World Facts', '6.7M views', '4 years ago', '1:00:10',
      { verified: true, avatar: AV.nwf, moving: an('1LrcTa0dDmw', 'sqp=CJzUoNcG&rs=AOn4CLCNosLmrVS2zZ4FlFitrrvGkytJ0A') }),
    item('456lX_v2kJI', 'How a 2 Michelin Star Chef Makes Fried Rice', 'Fallow', '995K views', '4 months ago', '14:52', {}),
    item('Pb5-me1wcqA', 'Voyager 1 STILL Hasn’t Hit a Single Thing (after 49 Years) - This Is Why', 'Samuel’s Space Science', '54K views', '3 days ago', '21:47', {}),
    item('9FqwhW0B3tY', 'Our Planet | High Seas | FULL EPISODE | Netflix', 'Netflix', '43M views', '6 years ago', '48:32', { verified: true, avatar: AV.netflix, wl: true }),
    item('7IZ-Fek2kzE', 'The life of the forest. Fungi', 'Forest Film Studio', '4.9M views', '4 years ago', '43:17', { avatar: AV.forest }),
    // RTL title/channel (bidi check, state=arabic)
    item('8AS09PkAN48', 'الدحيح | هل تعرف الخوارزميات عنك أكثر من أهلك؟', 'AJ+ كبريت', '1.8M views', '2 days ago', '30:50',
      { verified: true, avatar: yt3('ytc/AIdro_kkTWbv9dhD9ou6ii8dpBFM4zzI7V6ZTH0GAxF_ikbMUcc'), moving: an('8AS09PkAN48', 'sqp=CMPmoNcG&rs=AOn4CLBubI56Uo2vty4oIYyUKVVu3FTOkA') }),
  ];

  // Real chapters + heatmap of VlcI2Vu5uV4 (tests/fixtures/next-chapters-heatmap.json)
  const SQP = 'sqp=-oaymwEbCKgBEF5IVfKriqkDDggBFQAAiEIYAXABwAEG';
  const NWF_CHAPTERS = [
    ['Introduction to The Deep Sea', 0, '13966', 'AOn4CLDzCn3U2mQw7W69-trjEejl_Rkklw'],
    ['Prologue: Remotely Operated Vehicles', 220, '247833', 'AOn4CLADg5U9CiNFIT0FVHIOHeuwag06yQ'],
    ['Chapter 1.1 - The Epipelagic Zone (Sunlight Zone)', 294, '301833', 'AOn4CLAJhsArN2ioic1vNiBQw0Ybq-arRg'],
    ['Chapter 1.2 - The Mesopelagic Zone (Twilight Zone)', 415, '439900', 'AOn4CLDHTmbvuuYHFjXlJjqN43SyHpFowQ'],
    ['Chapter 1.3 - Deep Sea Bioluminescence', 521, '528766', 'AOn4CLAvng8I7HoIIvnPmtX-SkTFri5AVA'],
    ['Chapter 1.4 - Deep Sea Plankton', 614, '625300', 'AOn4CLB2-1xe0lvr1M-36hIGy-tTzOzBWA'],
    ['Chapter 1.5 - Jellyfish Life Cycles', 817, '842800', 'AOn4CLBUw1z1VW_9DiqL_JN03r3wu4ZVgA'],
    ['Chapter 1.6 - Mesopelagic Jellyfish', 874, '894133', 'AOn4CLD3DY9FmLK8QdrmwV3NnFzjpvmrHA'],
    ['Chapter 1.7 - Mesopelagic Nekton', 941, '967100', 'AOn4CLB5OVNqEmoA01FEH4BJi8HdHmQcoA'],
    ['Chapter 1.8 - Camouflage in the Twilight Zone', 1240, '1269066', 'AOn4CLC2wrmG0bKBXaxb5DBUIZ9Oh_qPIA'],
    ['Sponsored Interlude', 1504, '1530166', 'AOn4CLBm6RNN_F3utOPIPdGk8Mxk121nxA'],
    ['Chapter 1.9 - The Diel Vertical Migration', 1582, '1582033', 'AOn4CLAtsDQjI7zqdm5kXjT-bv_q7ewq4Q'],
    ['Chapter 2.1 - The Bathypelagic Zone (Midnight Zone)', 1964, '1984000', 'AOn4CLAZ7xt0M__qjxHBkEiywj91GwGYmw'],
    ['Chapter 2.2 - Ctenophores (Comb Jellies)', 2164, '2188000', 'AOn4CLDZy3biprs6gLm2XZazSh7chQhs3g'],
    ['Chapter 2.3 - Deep Sea Anglerfish', 2272, '2295033', 'AOn4CLA4Q5fZHlADrOsm2AkrgwmP5klb7w'],
    ['Chapter 2.4 - Fusiform, Compressiform & Globiform Fish', 2369, '2386966', 'AOn4CLCibAnP6ZNs4y9KlJmY8MeCbZxR5g'],
    ['Chapter 2.5 - Anguilliform Fish', 2508, '2528966', 'AOn4CLAaY3HaG9yumlynA1bHIWyxv3huAg'],
    ['Chapter 2.6 - Camouflage in Midnight Zone Fish', 2676, '2679933', 'AOn4CLAaEoRlI7w0lK75DK341cWNXpQy5Q'],
    ['Chapter 2.7 - Mesmerising Deep Sea Cephalopods', 2918, '2944866', 'AOn4CLBzAyTJZhWvuzxPghUzR2HQT2RSfw'],
    ['Chapter 2.8 - Larvae & Hitchhikers in the Bathypelagic', 3621, '3637866', 'AOn4CLCI1rrWOWl1Mav_2p5wh39YfLR09A'],
    ['Chapter 2.9 - Jellyfish & Siphonophores', 4151, '4154200', 'AOn4CLAhag96tq270NnkEhafxO1r_nA4wg'],
    ['Nutrient Cycles in the Deep Sea', 4546, '4548800', 'AOn4CLAAB9tG7Hny5viNcVve6XrUAb-3eA'],
    ['The Deep Sea Floor', 4856, '4875133', 'AOn4CLCBMPdLEYTHHcxsgRribAxn2RYKYw'],
  ].map(([title, startSec, f, rs]) => ({ title, startSec, thumb: `https://i.ytimg.com/vi/VlcI2Vu5uV4/hqdefault_${f}.jpg?${SQP}&rs=${rs}` }));
  const NWF_HEAT = [1, .169, .171, .079, .145, .222, .098, .104, .182, .158, .114, .128, .425, .1, .134, .111, .541, .206, .105, .082, .211,
    .086, .057, .14, .068, .134, .22, .13, .077, .299, .111, .129, .084, .177, .148, .091, .07, .243, .087, .092, .158, .109, .097, .081, .084,
    .14, .113, .104, .073, .417, .132, .06, .054, .134, .066, .061, .12, .051, .088, .085, .087, .273, .054, .068, .127, .057, .112, .085, .099,
    .092, .1, .133, .061, .077, .196, .047, .036, .113, .044, .157, .111, .086, .025, .123, .042, .048, .133, .127, .016, .071, .171, .043, .015,
    .074, .029, 0, .026, .021, .062, .05];

  function descRuns(intro, chapters) {
    const runs = [{ text: intro + '\n\nMore deep-sea science: ' }, { text: 'https://schmidtocean.org/', url: 'https://schmidtocean.org/' }, { text: '\n\nChapters\n' }];
    for (const c of chapters) {
      runs.push({ text: formatTime(c.startSec), seekSec: c.startSec });
      runs.push({ text: ` ${c.title}\n` });
    }
    runs.push({ text: '\n#deepsea #ocean #documentary' });
    return runs;
  }

  // Deterministic pseudo-random for synthetic digests
  function rng(seed) { let x = 0; for (const c of seed) x = (x * 31 + c.charCodeAt(0)) >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296); }

  function digestFor(it) {
    const real = it.id === 'VlcI2Vu5uV4';
    const r = rng(it.id);
    const chapters = real ? NWF_CHAPTERS : it.durationSec > 900
      ? ['Cold open', 'Where it all began', 'The turning point', 'What the data says', 'The big question', 'Epilogue']
        .slice(0, 3 + Math.floor(r() * 4)).map((title, i, a) => ({ title, startSec: Math.round((it.durationSec * i) / a.length), thumb: null }))
      : [];
    const n = 100, step = it.durationSec / n;
    const scores = real ? NWF_HEAT : Array.from({ length: n }, (_, i) => Math.max(0, Math.min(1, (i === 0 ? .9 : .12 + r() * .18) + (Math.abs(i - 47) < 4 ? .6 - Math.abs(i - 47) * .12 : 0))));
    return {
      videoId: it.id,
      title: it.title,
      viewsText: real ? '11,695,632 views' : it.viewsText,
      dateText: real ? 'Dec 6, 2024' : it.publishedText,
      channel: { id: it.channel.id, name: it.channel.name, avatar: it.channel.avatar, subscriberText: real ? '1.07M subscribers' : `${(1 + r() * 9).toFixed(1)}M subscribers`, verified: it.channel.verified, subscribed: false, subscribeParams: 'p' },
      like: { status: 'INDIFFERENT', countText: real ? '186K' : `${Math.round(5 + r() * 300)}K` },
      description: '',
      descriptionRuns: descRuns(real
        ? 'A journey through the midwater, from the sunlit surface down through the twilight and midnight zones, filmed with remotely operated vehicles. Every shot is real footage: anglerfish, comb jellies, siphonophores and the living light shows of the deep.'
        : `${it.title}. A long-form film from ${it.channel.name}.`, chapters),
      chapters,
      heatmap: { markers: scores.map((score, i) => ({ startSec: i * (real ? 49.92 : step), durSec: real ? 49.92 : step, score })), peakSec: real ? 798.72 : Math.round(it.durationSec * .47) },
      comments: { token: 'c', countText: real ? '8.1K' : `${Math.round(1 + r() * 9)}.${Math.round(r() * 9)}K` },
      related: { items: [], continuation: null },
      playability: { status: 'OK', reason: null },
      durationSec: it.durationSec,
      isLive: false,
    };
  }

  const COMMENTS = [
    { author: '@NaturalWorldFacts', isCreator: true, isVerified: true, pinned: true, publishedText: '11 months ago', likesText: '4.2K', replyCount: 312,
      text: 'Thank you so much for watching! This one took over a year to put together. Tell me your favourite creature below. Mine is the siphonophore section at 1:09:11.' },
    { author: '@marinebio_mia', publishedText: '2 weeks ago', likesText: '1.8K', replyCount: 24, text: 'The bioluminescence at 8:41 genuinely gave me chills. Imagine being down there in total darkness and seeing that.' },
    { author: '@deepsea_dan', publishedText: '3 days ago', likesText: '962', replyCount: 8, text: '13:18 is the part everyone rewatches, and now I know why.' },
    { author: '@lowtide.lars', publishedText: '1 month ago', likesText: '744', replyCount: 3, text: 'Put this on to fall asleep. Watched the whole thing wide awake.' },
    { author: '@ROVpilot_jo', publishedText: '5 months ago', likesText: '511', replyCount: 15, text: 'As someone who has actually flown an ROV: holding position that steady next to a jelly is HARD. The camera work here is incredible.' },
    { author: '@quiet_reader', publishedText: '8 months ago', likesText: '208', replyCount: 0,
      text: 'Three things I learned:\n\n1. Most of the ocean’s biomass migrates up and down every single day (26:22).\n2. Comb jellies are not jellyfish at all.\n3. Larvae in the bathypelagic hitch rides on bigger animals.\n\nThe narration never talks down to you, the pacing is calm, and the music is perfect. Documentaries like this are exactly why I still pay for an internet connection. Could watch another ten hours of it.\n\nAlso: the anglerfish at 37:52 is pure nightmare fuel and I love it.' },
    { author: '@Ocean Explorer 🌊', publishedText: '2 months ago', likesText: '93', replyCount: 1, text: 'Better than most streaming documentaries, and free.' },
    { author: '@nightshift_nurse', publishedText: '6 days ago', likesText: '57', replyCount: 0, text: 'My 3 a.m. comfort film. Thank you.' },
  ];
  const COMMENTS_MORE = [
    { author: '@cephalopod_fan', publishedText: '4 months ago', likesText: '31', replyCount: 2, text: 'The cephalopod chapter (48:38) deserves its own film.' },
    { author: '@teacher_tom', publishedText: '1 year ago', likesText: '28', replyCount: 0, text: 'Showing this to my year 9 class next week. They are going to lose it at the anglerfish.' },
    { author: '@abyssal_amy', publishedText: '9 months ago', likesText: '12', replyCount: 0, text: 'Calm, beautiful and actually informative.' },
  ];

  const TABS = [{ id: 'home', label: 'For you' }, { id: 'subscriptions', label: 'Subscriptions' }, { id: 'watchlater', label: 'Watch later' }];
  const CHIPS = ['All', 'Documentaries', 'Nature', 'Science', 'History', 'Space', 'Music', 'Podcasts', 'Cooking', 'Live', 'Gaming', 'Recently uploaded', 'Watched', 'New to you']
    .map((title, i) => ({ title, token: i ? 'chip-' + i : null, selected: i === 0 }));
  const SETTINGS = {
    autoStart: true, defaultFeed: 'home', hideWatched: true, hideLive: false, minDurationSec: 240, startMode: 'beginning', resumePartial: true,
    autoAdvance: true, skipUnplayable: true, showLauncher: true, autoHideOverlay: true, searchLength: 'any', breakReminderMin: 0,
    singleKeys: true, seenMemory: true, keepOverlayHidden: false, thumbnailMode: false, accent: params.get('accent') || 'ruby',
  };

  // ------------------------------------------------------------------ fake youtube.com DOM
  const frame = h('img', { class: 'mp-frame', alt: '' });
  const barFill = h('i');
  const clock = h('span', null, '0:00 / 0:00');
  const player = h('div', { id: 'movie_player', class: 'html5-video-player' },
    frame,
    h('div', { class: 'mp-grad' }),
    h('div', { class: 'mp-ad' }, h('div', { class: 'mp-ad-info' }, 'Sponsored · 1 of 1 · 0:12'), h('div', { class: 'mp-ad-skip' }, 'Skip ▸|')),
    h('div', { class: 'mp-controls' },
      h('div', { class: 'mp-bar' }, barFill),
      h('div', { class: 'mp-row' }, icon('play', { size: 24 }), icon('skip', { size: 22 }), icon('volume', { size: 24 }), clock,
        h('span', { class: 'mp-sp' }), h('span', { class: 'mp-cc' }, 'CC'), icon('settings', { size: 22 }), icon('fullscreen', { size: 22 }))));
  const grid = h('div', { id: 'contents' }, ITEMS.map((it) => h('div', { class: 'yt-card' },
    h('img', { src: it.thumb, alt: '', loading: 'lazy' }), h('h3', null, it.title), h('p', null, it.channel.name), h('p', null, `${it.viewsText} · ${it.publishedText}`))));
  document.body.prepend(h('ytd-app', null,
    h('div', { id: 'masthead' }, h('div', { class: 'yt-logo' }, h('i'), 'YouTube'), h('div', { class: 'yt-search' }, 'Search'), h('div', { class: 'yt-me' })),
    h('div', { id: 'page' }, h('div', { id: 'guide' }, ['Home', 'Shorts', 'Subs', 'You'].map((t) => h('div', null, t))), grid),
    h('ytd-watch-flexy', null, h('div', { id: 'player-container' }, player)),
    h('ytd-popup-container')));

  // ------------------------------------------------------------------ mock app controller
  const M = { index: 0, items: ITEMS, loggedIn: true, time: 0, playing: true, feed: 'home', source: null, chip: null, digest: null,
    rating: {}, saved: {}, subscribed: {}, settings: { ...SETTINGS }, immersive: false, tick: 0 };
  const log = (...a) => console.log('[harness]', ...a);
  const cur = () => M.items[M.index] || null;
  const triple = (i) => ({ prev: M.items[i - 1] || null, cur: M.items[i] || null, next: M.items[i + 1] || null });
  const ctx = (i, extra) => ({ loggedIn: M.loggedIn, index: i, total: M.items.length, hasMore: true, ...extra });

  const handlers = {
    onNext: () => go(1),
    onPrev: () => go(-1),
    onExit: () => { log('exit'); view.setActive(false); view.showLauncher({ visible: true, label: 'Instant' }); },
    onTab: (id) => { log('tab', id); M.feed = id; M.source = null; renderTabs(); reload(id === 'home' ? CHIPS : []); },
    onChip: (chip) => { log('chip', chip.title); M.chip = chip.token; view.setChips(CHIPS, chip.token); reload(null); },
    onSearch: (q) => { log('search', q); M.source = { kind: 'search', text: q }; renderTabs(); view.setChips([]); reload(null); },
    onClearSource: () => { log('clear source'); M.source = null; renderTabs(); view.setChips(CHIPS, M.chip); reload(null); },
    onAction: (name, payload) => { log('action', name, payload || ''); action(name); },
    onSeek: (sec) => { log('seek', sec); M.time = sec; tickOnce(); },
    onDrawerTab: (tab) => { log('drawer tab', tab); if (tab === 'comments') loadComments(); },
    onDrawerClose: () => log('drawer close'),
    onCommentsMore: async () => {
      log('comments more');
      view.renderComments(null, { append: true, loading: true });
      await sleep(700);
      view.renderComments({ items: COMMENTS_MORE, continuation: null, countText: '8,104 Comments' }, { append: true });
    },
    onSettingsChange: (patch) => {
      log('settings', patch); Object.assign(M.settings, patch);
      if ('thumbnailMode' in patch) view.setCover(patch.thumbnailMode);
      view.toast('Settings saved', { kind: 'success', ms: 1400 });
    },
    onTopic: (q) => { log('topic', q); view.showMessage(null); handlers.onSearch(q); },
    onMessageAction: (id) => { log('message action', id); view.showMessage(null); },
    onLauncher: () => { log('launcher'); view.setActive(true); view.layout(); },
    onLauncherDismiss: () => log('launcher dismissed'),
    onOnboardingDone: () => log('onboarding done'),
    onImmersive: () => { M.immersive = !M.immersive; view.setImmersive(M.immersive); },
    onJump: (i) => { log('jump', i); jump(i); },
    onQueueMore: () => { log('queue more'); },
    onSettingsReset: () => { log('settings reset'); M.settings = { ...SETTINGS }; view.setCover(false); view.setAccent(SETTINGS.accent); view.showSettings(true, M.settings); view.toast('Settings are back to their defaults', { kind: 'success' }); },
  };

  const view = new YTI.View(handlers);
  view.setAccent(SETTINGS.accent);
  view.mount();
  const SLEEP = [null, '15 min', '30 min', '60 min', 'End of video'];
  let sleepAt = 0;

  function renderTabs() { view.setTabs({ tabs: TABS.map((t) => ({ ...t, disabled: !M.loggedIn && t.id !== 'home', hint: !M.loggedIn && t.id !== 'home' ? 'Sign in to YouTube to see this feed' : null })), active: M.feed, source: M.source }); }

  function action(name) {
    const it = cur();
    if (!it) return;
    switch (name) {
      case 'like':
      case 'dislike': {
        const want = name === 'like' ? 'LIKE' : 'DISLIKE';
        M.rating[it.id] = M.rating[it.id] === want ? 'INDIFFERENT' : want;
        view.setRating(M.rating[it.id]);
        break;
      }
      case 'save':
        M.saved[it.id] = !M.saved[it.id];
        view.setSaved(M.saved[it.id]);
        view.toast(M.saved[it.id] ? 'Saved to Watch later' : 'Removed from Watch later', { kind: 'success' });
        break;
      case 'subscribe':
        M.subscribed[it.id] = !M.subscribed[it.id];
        view.setSubscribed(M.subscribed[it.id]);
        view.toast(M.subscribed[it.id] ? `Subscribed to ${it.channel.name}` : 'Subscription removed', { kind: 'success' });
        break;
      case 'share': view.toast('Link copied to clipboard', { kind: 'success' }); break;
      case 'comments': view.openDrawer('comments'); loadComments(); break;
      case 'details': view.openDrawer('details'); break;
      case 'related': M.source = { kind: 'related', text: it.title }; renderTabs(); view.setChips([]); reload(null); break;
      case 'notInterested': view.toast('Got it. You’ll see fewer videos like this', { kind: 'info' }); go(1); break;
      case 'openYouTube': view.toast('Would open the watch page'); break;
      case 'hot': M.time = M.digest && M.digest.heatmap ? M.digest.heatmap.peakSec : 0; tickOnce(); view.toast('Jumped to the most replayed part', { ms: 1500 }); break;
      case 'resumeStart': M.time = 0; tickOnce(); break;
      case 'nextChapter': {
        const ch = (M.digest && M.digest.chapters) || [];
        const nx = ch.find((c) => c.startSec > M.time + 1);
        if (nx) { M.time = nx.startSec; tickOnce(); }
        break;
      }
      case 'unmute': view.setMuted(false); break;
      case 'help': view.showHelp(true); break;
      case 'settings': view.showSettings(true, M.settings); break;
      case 'clearView': view.setClear(!view.isClear()); break;
      case 'cover': M.settings.thumbnailMode = !view.isCover(); view.setCover(M.settings.thumbnailMode); break;
      case 'sleep':
        sleepAt = (sleepAt + 1) % SLEEP.length;
        view.setSleep(SLEEP[sleepAt]);
        view.toast(SLEEP[sleepAt] ? `Sleep timer: ${SLEEP[sleepAt] === 'End of video' ? 'the end of this video' : SLEEP[sleepAt].replace('min', 'minutes')}` : 'Sleep timer off', { ms: 1800 });
        break;
      case 'queue':
        if (view.isDrawerOpen() && view.drawerTab() === 'queue') view.closeDrawer();
        else { view.openDrawer('queue'); syncQueue(); }
        break;
      default: break;
    }
  }

  async function loadComments() {
    view.renderComments(null, { loading: true });
    await sleep(FREEZE ? 0 : 500);
    view.renderComments({ items: COMMENTS, continuation: 'more', countText: '8,104 Comments' }, {});
  }

  function setFrame(it) {
    frame.src = it ? it.thumb : '';
    frame.style.visibility = it ? 'visible' : 'hidden';
  }

  function tickOnce() {
    const it = cur();
    if (!it) return;
    const d = it.durationSec;
    M.time = Math.min(M.time, d);
    view.setProgress({ time: M.time, duration: d, loaded: Math.min(1, (M.time + 240) / d) });
    barFill.style.width = `${(M.time / d) * 100}%`;
    clock.textContent = `${formatTime(M.time)} / ${formatTime(d)}`;
  }

  function startTick() {
    clearInterval(M.tick);
    if (FREEZE) return;
    M.tick = setInterval(() => { if (M.playing) { M.time += 0.25; tickOnce(); } }, 250);
  }

  /** Show item i. dir = ±1 animates the swipe like app.js would. */
  async function show(i, dir, opts = {}) {
    const it = M.items[i];
    if (!it) return;
    M.index = i;
    clearInterval(M.tick);
    if (dir) {
      let p;
      if (ORDER_B) { view.setNeighbors(triple(i)); p = view.slide(dir); }
      else { p = view.slide(dir); view.setNeighbors(triple(i)); }   // queued until the animation ends
      view.renderItem(it, ctx(i));
      await p;
    } else {
      view.setPlayerReady(false);
      view.setNeighbors(triple(i));
      view.renderItem(it, ctx(i, opts.ctx));
    }
    setFrame(it);
    M.time = opts.time || 0;
    M.digest = digestFor(it);
    if (!opts.instant) await sleep(dir ? 550 : 700);
    if (M.index !== i) return;
    view.renderDigest(M.digest);
    tickOnce();
    if (opts.ready !== false) view.setPlayerReady(true);
    startTick();
  }

  let busy = false;
  async function go(dir) {
    const to = M.index + dir;
    if (busy || to < 0 || to >= M.items.length) return;
    busy = true;
    try { await show(to, dir); } finally { busy = false; syncQueue(); }
  }

  function syncQueue() {
    if (view.isDrawerOpen() && view.drawerTab() === 'queue') view.renderQueue(M.items, M.index, { hasMore: true });
  }

  /** A video picked from the queue, as app.js jumpTo(): its poster slides in, then it shows. */
  async function jump(i) {
    if (busy || i === M.index || !M.items[i]) return;
    busy = true;
    const dir = i > M.index ? 1 : -1;
    try {
      view.setNeighbors({ prev: dir < 0 ? M.items[i] : M.items[M.index - 1] || null, cur: cur(), next: dir > 0 ? M.items[i] : M.items[M.index + 1] || null });
      M.index = i;
      clearInterval(M.tick);
      const p = view.slide(dir);
      view.setNeighbors(triple(i));
      view.renderItem(M.items[i], ctx(i));
      await p;
      await show(i, 0, { instant: true });
    } finally { busy = false; syncQueue(); }
  }

  async function reload(chips) {
    if (chips) view.setChips(chips, M.chip);
    view.setPlayerReady(false);
    view.renderItem(null);
    view.setNeighbors({});
    view.setLoading({ text: 'Loading your feed…' });
    await sleep(600);
    view.setLoading(null);
    M.items = ITEMS.slice().sort((a, b) => (a.id < b.id ? (M.source ? -1 : 1) : 1));
    show(0, 0);
  }

  // ------------------------------------------------------------------ keyboard + wheel (stand-in for app.js)
  let wheelLock = 0;
  window.addEventListener('wheel', (e) => {
    if (!document.documentElement.classList.contains('yti-active')) return;
    if (e.target.closest && e.target.closest('.yti-scroll')) return;
    if (Date.now() < wheelLock || Math.abs(e.deltaY) < 24) return;
    wheelLock = Date.now() + 650;
    go(e.deltaY > 0 ? 1 : -1);
  }, { capture: true, passive: true });
  window.addEventListener('keydown', (e) => {
    if (YTI.util.isTypingTarget(e.target)) return;
    if (!document.documentElement.classList.contains('yti-active')) { if (e.key === 'l' || e.key === 'L') handlers.onLauncher(); return; }
    const k = e.key;
    if (k === 'ArrowDown' || k === 'PageDown') { e.preventDefault(); go(1); }
    else if (k === 'ArrowUp' || k === 'PageUp') { e.preventDefault(); go(-1); }
    else if (k === '?') view.showHelp(!view.isOverlayOpen());
    else if (k === 'Escape') {
      if (view.isOverlayOpen()) { view.showHelp(false); view.showSettings(false); view.showOnboarding(false); }
      else if (view.isDrawerOpen()) view.closeDrawer();
      else handlers.onExit();
    } else if (k === 'd' || k === 'D') view.isDrawerOpen() && view.drawerTab() === 'details' ? view.closeDrawer() : view.openDrawer('details');
    else if (k === 'C' && e.shiftKey) { view.openDrawer('comments'); loadComments(); }
    else if (k === 'f' || k === 'F') handlers.onImmersive();
    else if (k === 'o' || k === 'O') { view.setClear(!view.isClear()); if (view.isClear()) view.toast('Overlay hidden on this video', { ms: 1800, hint: { key: 'O', text: 'shows it' } }); }
    else if (k === 't' || k === 'T') {
      action('cover');
      view.toast(view.isCover() ? 'Thumbnail mode' : 'Showing the video', view.isCover() ? { ms: 1800, hint: { key: 'T', text: 'shows the video' } } : { ms: 1400 });
    }
    else if (k === 'q' || k === 'Q') action('queue');
    else if (k === ' ' || k === 'k') { e.preventDefault(); M.playing = !M.playing; view.setPaused(!M.playing); }
  }, true);
  let idleT = 0;
  window.addEventListener('mousemove', () => {
    view.setIdle(false);
    clearTimeout(idleT);
    if (!FREEZE) idleT = setTimeout(() => { if (M.playing && view.s.ready) view.setIdle(true); }, 3500);
  }, { passive: true });

  // ------------------------------------------------------------------ states
  async function baseline(o = {}) {
    view.setActive(true);
    renderTabs();
    view.setChips(o.chips === false ? [] : CHIPS, null);
    await show(o.index || 0, 0, { instant: true, time: o.time === undefined ? 790 : o.time, ctx: o.ctx, ready: o.ready });
    view.setCounter(M.index + 1, M.items.length, true);   // 1-based position
  }

  async function applyState(state) {
    switch (state) {
      case 'loading':
        view.setActive(true); renderTabs(); view.setChips(CHIPS, null);
        view.setPlayerReady(false); view.setNeighbors({}); view.renderItem(null); setFrame(null);
        view.setLoading({ text: 'Loading your feed…' });
        break;
      case 'poster':
        await baseline({ ready: false, index: 0, time: 0 });
        break;
      case 'empty':
        M.loggedIn = false; M.items = [];
        view.setActive(true); renderTabs(); view.setChips([]); view.setPlayerReady(false); view.setNeighbors({}); view.renderItem(null); setFrame(null);
        view.setCounter(0, 0, false);
        view.showMessage({ kind: 'empty', title: 'Your home feed is empty', text: 'Try searching to get started. Start watching videos to help YouTube learn what you like. Or jump into a topic:',
          topics: ['Nature documentaries', 'Space', 'Cooking', 'Lo-fi music', 'Science explained', 'History'],
          actions: [{ id: 'signin', label: 'Sign in to YouTube', primary: true }, { id: 'subscriptions', label: 'Subscriptions' }] });
        break;
      case 'signin':
        M.loggedIn = false; M.items = [];
        view.setActive(true); renderTabs(); view.setChips([]); view.setPlayerReady(false); view.setNeighbors({}); view.renderItem(null); setFrame(null);
        view.setCounter(0, 0, false);
        view.showMessage({ kind: 'signin', title: 'Sign in for your own feed', text: 'Instant plays videos from your YouTube feeds: recommendations, subscriptions and Watch later. Sign in, or start with a topic right now.',
          topics: ['Documentaries', 'Tech reviews', 'Football highlights', 'Podcasts'], actions: [{ id: 'signin', label: 'Sign in to YouTube', primary: true }] });
        break;
      case 'unplayable':
        await baseline({ index: 3, time: 0, ready: false });
        view.showMessage({ kind: 'unplayable', title: 'This video can’t play here', text: 'The uploader hasn’t made it available in your country.', countdown: 5,
          actions: [{ id: 'skip', label: 'Skip now', primary: true }, { id: 'open', label: 'Open on YouTube' }] });
        break;
      case 'error':
        await baseline({ index: 1, time: 0, ready: false });
        view.showMessage({ kind: 'error', title: 'Couldn’t load the next videos', text: 'YouTube didn’t answer in time. Check your connection and try again.',
          actions: [{ id: 'retry', label: 'Try again', primary: true }, { id: 'exit', label: 'Back to YouTube' }] });
        break;
      case 'end':
        await baseline({ index: M.items.length - 1, time: 2597 });
        view.setCounter(M.items.length, M.items.length, false);
        view.showMessage({ kind: 'end', title: 'You’re all caught up', text: 'That’s everything in this feed for now. Pick a topic or switch to your subscriptions.',
          topics: ['Ocean life', 'Ancient history', 'Space'], actions: [{ id: 'restart', label: 'Start over', primary: true }, { id: 'subscriptions', label: 'Subscriptions' }] });
        break;
      case 'drawer-details': await baseline(); view.openDrawer('details'); break;
      case 'drawer-chapters': await baseline(); view.openDrawer('chapters'); break;
      case 'drawer-comments': await baseline(); view.openDrawer('comments'); await loadComments(); break;
      case 'queue': await baseline({ index: 2, time: 95 }); view.openDrawer('queue'); syncQueue(); break;
      case 'clear':
        await baseline();
        view.setClear(true);
        view.toast('Overlay hidden on this video', { ms: 600000, hint: { key: 'O', text: 'shows it' } });
        break;
      case 'cover':
        // The fake player shows another picture (a later moment of the film), so the thumbnail over it is told apart.
        await baseline({ index: 0, time: 1312 });
        frame.src = NWF_CHAPTERS[14].thumb;
        M.settings.thumbnailMode = true; view.setCover(true);
        break;
      case 'sleep': await baseline(); view.setSleep('29 min'); break;
      case 'settings': await baseline(); view.showSettings(true, M.settings); break;
      case 'help': await baseline(); view.showHelp(true); break;
      case 'onboarding': await baseline({ time: 0 }); view.showOnboarding(true); break;
      case 'immersive': await baseline(); M.immersive = true; view.setImmersive(true); break;
      case 'ad': await baseline({ time: 0 }); player.classList.add('ad-showing'); view.setAd(true); break;
      case 'paused': await baseline(); M.playing = false; view.setPaused(true); break;
      case 'idle': await baseline(); view.setIdle(true); break;
      case 'unmute': await baseline({ time: 4 }); view.setMuted(true); view.showUnmute(true); break;
      case 'search':
        M.source = { kind: 'search', text: 'deep sea creatures' };
        await baseline({ chips: false, index: 9, time: 1312 });
        break;
      case 'related':
        M.source = { kind: 'related', text: 'Into the Abyss: Creatures of the Midwater' };
        await baseline({ chips: false, index: 2, time: 95, ctx: { resumeSec: 1123 } });
        break;
      case 'loggedout': M.loggedIn = false; await baseline({ index: 1, time: 2250 }); break;
      case 'liked':
        await baseline();
        view.setRating('LIKE'); view.setSaved(true); view.setSubscribed(true);
        break;
      case 'launcher':
        await baseline();
        view.setActive(false);
        view.showLauncher({ visible: true, label: params.get('label') || 'Instant' });
        break;
      case 'toast':
        await baseline();
        view.toast('Saved to Watch later', { kind: 'success', ms: 600000 });
        view.toast('Link copied to clipboard', { ms: 600000 });
        break;
      case 'aspect43': await baseline({ index: 4 }); view.setAspect(4 / 3); break;
      case 'arabic': await baseline({ index: ITEMS.length - 1, time: 640 }); view.openDrawer('details'); break;
      case 'narrow':   // the narrow layout is a viewport property (< 1100px wide): open this in a narrow window
      default: await baseline(); break;
    }
    document.documentElement.dataset.harnessReady = '1';
  }

  /** Freeze the running swipe animation at `ms` (screenshots are slower than the 320 ms animation). */
  function freezeSlide(ms) {
    const s = view._slide;
    if (!s || !s.anim) return false;
    clearTimeout(s.timer);
    s.anim.pause();
    s.anim.currentTime = ms;
    return true;
  }

  window.__yti = {
    view, M, handlers, state: STATE, freezeSlide,
    next: () => go(1),
    prev: () => go(-1),
    slideOnly: (dir = 1) => view.slide(dir),
  };
  applyState(STATE).catch((e) => console.error('[harness] state failed', e));
})();
