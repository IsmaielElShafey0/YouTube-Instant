// InnerTube JSON → the normalized data of docs/SPEC.md ("Data contracts"). Pure functions with no DOM or window
// access, so this file also loads in Node (tests/parsers.test.mjs). YouTube's shapes drift constantly: every item
// is parsed defensively, a broken item is skipped, and nothing here throws on odd input.
(function (root) {
  'use strict';
  const YTI = (root.YTI = root.YTI || {});
  if (YTI.parsers) return;

  // ---------------------------------------------------------------- generic helpers
  const isObj = (v) => v !== null && typeof v === 'object';
  const arr = (v) => (Array.isArray(v) ? v : []);
  const isVideoId = (v) => typeof v === 'string' && /^[\w-]{11}$/.test(v);
  const isChannelId = (v) => typeof v === 'string' && /^UC[\w-]{22}$/.test(v);
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const hasDigit = (s) => typeof s === 'string' && /\d/.test(s);
  const ACTION_KEYS = ['onResponseReceivedActions', 'onResponseReceivedEndpoints', 'onResponseReceivedCommands'];

  /** Plain text of a text node: {simpleText} | {runs:[{text}]} | {content} (attributed) | string. */
  function textOf(node) {
    if (typeof node === 'string') return node;
    if (typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (!isObj(node)) return '';
    if (typeof node.simpleText === 'string') return node.simpleText;
    if (Array.isArray(node.runs)) return node.runs.map((r) => (typeof r?.text === 'string' ? r.text : '')).join('');
    if (typeof node.content === 'string') return node.content;
    if (typeof node.text === 'string') return node.text;
    return isObj(node.text) ? textOf(node.text) : '';
  }

  /** Breadth-first search: the first non-null pick(node) wins, so shallow matches beat nested ones. */
  function bfs(start, pick, maxDepth = 12, skip = null) {
    const seen = new WeakSet();
    let level = [start];
    for (let depth = 0; depth <= maxDepth && level.length; depth++) {
      const next = [];
      for (const n of level) {
        if (!isObj(n) || seen.has(n)) continue;
        seen.add(n);
        if (Array.isArray(n)) { for (const c of n) if (isObj(c)) next.push(c); continue; }
        const v = pick(n);
        if (v !== null && v !== undefined) return v;
        for (const k in n) if (isObj(n[k]) && !skip?.has(k)) next.push(n[k]);
      }
      level = next;
    }
    return null;
  }

  const tokenIn = (node) => bfs(node, (n) => str(n.continuationCommand?.token) || str(n.nextContinuationData?.continuation), 10);
  const feedbackTokenIn = (cmd) => bfs(cmd, (n) => str(n.feedbackEndpoint?.feedbackToken), 10);
  const browseIdIn = (node) => bfs(node, (n) => (isChannelId(n.browseEndpoint?.browseId) ? n.browseEndpoint.browseId : null), 20);
  const watchLaterEdit = (node) => bfs(node, (n) => (n.playlistEditEndpoint?.playlistId === 'WL' ? n.playlistEditEndpoint : null), 8);
  /** Icon enum, language independent: "yt-icons:not_interested" → "NOT_INTERESTED". */
  const normIcon = (name) => (typeof name === 'string' ? name.replace(/^.*:/, '').toUpperCase() : '');
  const imageNameOf = (image) => normIcon(image?.sources?.[0]?.clientResource?.imageName);

  /** frameworkUpdates mutations by entity key → payload. */
  function entityMap(json) {
    const map = new Map();
    for (const m of arr(json?.frameworkUpdates?.entityBatchUpdate?.mutations)) if (isObj(m?.payload) && m.entityKey) map.set(m.entityKey, m.payload);
    return map;
  }
  const payloadsOf = (entities, type) => [...entities.values()].map((p) => p[type]).filter(isObj);

  // ---------------------------------------------------------------- numbers, times, urls, images
  /** '1:02:03' → 3723, '12:34' → 754; null for anything that is not a duration ('LIVE', 'UPCOMING', …). */
  function parseDuration(text) {
    if (typeof text === 'number') return Number.isFinite(text) && text >= 0 ? Math.floor(text) : null;
    const s = String(text ?? '').trim().replace(/,(?=\d{3}\b)/g, '');
    // '42:22' / '1:24:10'; Indonesian, Danish, Finnish, Serbian and Sinhala write '42.22' / '1.24.10'.
    return /^\d{1,4}([:.])[0-5]\d(?:\1[0-5]\d)?$/.test(s) ? s.split(/[:.]/).reduce((acc, p) => acc * 60 + Number(p), 0) : null;
  }

  /** Description timestamps: '12:34' → 754, '1:02:03' → 3723, '00:03:40' → 220; null when invalid. */
  function parseTimestamp(text) {
    const s = String(text ?? '').trim();
    return /^\d{1,3}(?::[0-5]\d){1,2}$/.test(s) ? s.split(':').reduce((acc, p) => acc * 60 + Number(p), 0) : null;
  }

  /** '14' → 14, '1.2K' → 1200, '' → 0. */
  function parseCount(text) {
    const m = /^([\d.,]+)\s*([KMB])?/i.exec(String(text ?? '').replace(/\s+/g, ''));
    if (!m) return 0;
    if (!m[2]) return Number(m[1].replace(/[.,]/g, '')) || 0;
    return Math.round((parseFloat(m[1].replace(',', '.')) || 0) * { k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()]);
  }

  const two = (n) => String(n).padStart(2, '0');
  const formatDuration = (sec) => {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
  };
  const pct = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(100, Math.max(0, Number(v))) : 0);

  /** Absolute https URL for images ('//yt3…' and 'http://' are upgraded); null when that is impossible. */
  function httpsUrl(url) {
    if (typeof url !== 'string' || !url) return null;
    if (url.startsWith('//')) url = 'https:' + url;
    else if (url.startsWith('http://')) url = 'https://' + url.slice(7);
    else if (url.startsWith('/')) url = 'https://www.youtube.com' + url;
    return /^https:\/\/[^\s/]+\.[^\s]+$/.test(url) ? url : null;
  }

  /** Link targets keep their scheme; youtube.com/redirect?q=… is unwrapped to the real destination. */
  function realUrl(url) {
    if (typeof url !== 'string' || !url) return null;
    let u;
    try {
      u = new URL(url, 'https://www.youtube.com');
      if (/(^|\.)youtube\.com$/.test(u.hostname) && u.pathname === '/redirect') u = new URL(u.searchParams.get('q'));
    } catch { return null; }
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  }

  /** [{url, width, height}] from a thumbnails/sources array or an object holding one. */
  function imageList(src) {
    if (Array.isArray(src)) return src.filter((t) => typeof t?.url === 'string');
    return isObj(src) ? imageList(src.thumbnails || src.sources || src.image?.sources) : [];
  }

  /**
   * The largest image up to 1280px wide (YouTube lists them small → large); the narrowest one when all are
   * wider. Returns null when that image is known to be narrower than minWidth, so callers can fall back.
   */
  function pickThumb(src, minWidth = 480) {
    const list = imageList(src).map((t, i) => ({ url: httpsUrl(t.url), w: Number(t.width) || 0, i })).filter((t) => t.url);
    if (!list.length) return null;
    const fits = list.filter((t) => t.w <= 1280);
    const best = fits.length
      ? fits.reduce((a, b) => (b.w > a.w || (b.w === a.w && b.i > a.i) ? b : a))
      : list.reduce((a, b) => (b.w < a.w ? b : a));
    return best.w && best.w < minWidth ? null : best.url;
  }

  /** Channel avatar: the smallest image at least 68px wide, else the largest there is (huge ones resized). */
  function pickAvatar(src) {
    const size = (t) => Number(t.width) || Number((/=s(\d+)-/.exec(t.url) || [])[1]) || 0;
    const list = imageList(src).map((t) => ({ url: httpsUrl(t.url), w: size(t) })).filter((t) => t.url);
    if (!list.length) return null;
    const best = list.filter((t) => t.w >= 68).sort((a, b) => a.w - b.w)[0] || list.reduce((a, b) => (b.w > a.w ? b : a));
    return best.w > 176 ? best.url.replace(/=s\d+-/, '=s176-') : best.url;
  }

  const thumbFor = (id, src) => pickThumb(src, 480) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  /** decoratedAvatarViewModel | avatarViewModel | avatarStackViewModel (collaborations: the first one). */
  function avatarOf(image) {
    const av = image?.decoratedAvatarViewModel?.avatar?.avatarViewModel || image?.avatarViewModel
      || arr(image?.avatarStackViewModel?.avatars)[0]?.avatarViewModel;
    return isObj(av) ? pickAvatar(av.image) : null;
  }

  // ---------------------------------------------------------------- VideoItem
  function newItem(id) {
    return {
      id, title: '', channel: { id: null, name: '', avatar: null, verified: false },
      thumb: null, movingThumb: null, durationText: null, durationSec: null, viewsText: null, publishedText: null,
      isLive: false, isUpcoming: false, isMembersOnly: false, watchedPercent: 0, endpoint: null,
      feedback: { notInterested: null, dontRecommend: null }, inWatchLater: null,
    };
  }

  function isShortsCommand(cmd) {
    const meta = cmd?.commandMetadata?.webCommandMetadata;
    return !!cmd?.reelWatchEndpoint || meta?.webPageType === 'WEB_PAGE_TYPE_SHORTS' || /^\/shorts\//.test(meta?.url || '');
  }

  function endpointOf(we, id) {
    const out = { videoId: id };
    if (we?.videoId === id) {
      if (typeof we.params === 'string') out.params = we.params;
      if (typeof we.playerParams === 'string') out.playerParams = we.playerParams;
      if (Number(we.startTimeSeconds) > 0) out.startTimeSeconds = Math.floor(Number(we.startTimeSeconds));
    }
    return { watchEndpoint: out };
  }

  function setDuration(it, text, seconds) {
    const sec = parseDuration(text);
    if (sec !== null) { it.durationText = String(text).trim(); it.durationSec = sec; return; }
    const n = Math.floor(Number(seconds));
    if (n > 0) { it.durationSec = n; it.durationText = formatDuration(n); }
  }

  /** "11M" + "11,695,632 views" → "11M views"; a short text that already has its unit is kept as is. */
  function viewsTextOf(shortNode, fullNode) {
    const short = str(textOf(shortNode)), full = str(textOf(fullNode));
    if (!short) return full;
    if (!full || /[^\d\s.,KMB]/i.test(short)) return short;
    const unit = full.replace(/^[\d\s.,  ]+/, '').trim();
    return unit && !hasDigit(unit) ? `${short} ${unit}` : short;
  }

  const VIEWS_RE = /\bviews?\b|\bwatching\b|^[\d.,\s ]+[KMB]?$/i;
  const AGO_RE = /\bago\b|^(streamed|premiered|premieres|scheduled|started)\b/i;
  const VERIFIED_RE = /CHECK_CIRCLE|VERIFIED|OFFICIAL_ARTIST|AUDIO_BADGE/;
  const NOT_INTERESTED_ICONS = new Set(['NOT_INTERESTED', 'HIDE', 'VISIBILITY_OFF']);
  const DONT_RECOMMEND_ICONS = new Set(['REMOVE', 'REMOVE_CIRCLE']);

  const isVerifiedBadges = (badges) => arr(badges).some((b) => {
    const m = b?.metadataBadgeRenderer;
    return /VERIFIED/.test(m?.style || '') || VERIFIED_RE.test(m?.icon?.iconType || '');
  });

  /** LIVE / upcoming / members-only flags from a badge's style enum, text or icon. */
  function applyBadge(it, style, text, icon) {
    style = typeof style === 'string' ? style : '';
    if (/(^|_)LIVE(_|$)/.test(style) || icon === 'LIVE' || text === 'LIVE') it.isLive = true;
    if (/UPCOMING/.test(style) || /^upcoming$/i.test(text || '')) it.isUpcoming = true;
    if (/MEMBERS/.test(style)) it.isMembersOnly = true;
  }

  /** Menu entries of both the classic menuRenderer and the lockup sheet: [{icon, cmd}]. */
  function menuEntries(menu) {
    const classic = menu?.menuRenderer?.items;
    if (Array.isArray(classic)) {
      return classic.map((x) => x?.menuServiceItemRenderer || x?.menuNavigationItemRenderer).filter(isObj)
        .map((r) => ({ icon: normIcon(r.icon?.iconType), cmd: r.serviceEndpoint || r.navigationEndpoint }));
    }
    return arr(bfs(menu, (n) => (Array.isArray(n.listItems) ? n.listItems : null), 12)).map((x) => x?.listItemViewModel).filter(isObj)
      .map((li) => ({ icon: imageNameOf(li.leadingImage), cmd: li.rendererContext?.commandContext?.onTap }));
  }

  /** "Not interested" / "Don't recommend channel" tokens (by icon enum, never by label) and the WL state. */
  function applyMenu(it, menu) {
    for (const { icon, cmd } of menuEntries(menu)) {
      if (!isObj(cmd)) continue;
      if (NOT_INTERESTED_ICONS.has(icon)) it.feedback.notInterested = it.feedback.notInterested || feedbackTokenIn(cmd);
      else if (DONT_RECOMMEND_ICONS.has(icon)) it.feedback.dontRecommend = it.feedback.dontRecommend || feedbackTokenIn(cmd);
      else if (it.inWatchLater === null) {
        const action = String(arr(watchLaterEdit(cmd)?.actions)[0]?.action || '');
        if (action === 'ACTION_ADD_VIDEO') it.inWatchLater = false;
        else if (/REMOVE/.test(action)) it.inWatchLater = true;
      }
    }
  }

  /** Non-separator text runs: ['1.2M views', ' • ', '3 years ago'] → ['1.2M views', '3 years ago']. */
  const textParts = (node) => arr(node?.runs).map((r) => str(textOf(r))).filter((t) => t && !/^[•·|]$/.test(t));

  /** videoRenderer, gridVideoRenderer, compactVideoRenderer, playlistVideoRenderer. */
  function parseClassic(r) {
    const nav = isObj(r.navigationEndpoint) ? r.navigationEndpoint : {};
    const id = r.videoId;
    if (!isVideoId(id) || isShortsCommand(nav) || r.isPlayable === false) return null;
    const it = newItem(id);
    it.title = str(textOf(r.title)) || str(textOf(r.headline)) || '';

    const byline = r.longBylineText || r.ownerText || r.shortBylineText;
    const chThumb = r.channelThumbnailSupportedRenderers;
    it.channel.name = str(textOf(byline)) || '';
    it.channel.id = browseIdIn(byline) || browseIdIn(chThumb);
    it.channel.avatar = pickAvatar(chThumb?.channelThumbnailWithLinkRenderer?.thumbnail) || pickAvatar(r.channelThumbnail) || avatarOf(r.avatar);
    it.channel.verified = isVerifiedBadges(r.ownerBadges);

    it.thumb = thumbFor(id, r.thumbnail);
    it.movingThumb = pickThumb(r.richThumbnail?.movingThumbnailRenderer?.movingThumbnailDetails, 0);

    const overlays = arr(r.thumbnailOverlays).filter(isObj);
    const status = overlays.map((o) => o.thumbnailOverlayTimeStatusRenderer).find(isObj);
    setDuration(it, str(textOf(r.lengthText)) || textOf(status?.text), r.lengthSeconds);

    if (r.viewCountText || r.shortViewCountText) it.viewsText = viewsTextOf(r.shortViewCountText, r.viewCountText);
    it.publishedText = str(textOf(r.publishedTimeText));
    const info = it.viewsText || it.publishedText ? [] : textParts(r.videoInfo); // playlistVideoRenderer
    if (info.length >= 2) [it.viewsText, it.publishedText] = info;
    else if (info.length) it[AGO_RE.test(info[0]) ? 'publishedText' : 'viewsText'] = info[0];

    for (const b of arr(r.badges)) {
      const m = b?.metadataBadgeRenderer;
      if (isObj(m)) applyBadge(it, m.style, str(m.label), normIcon(m.icon?.iconType));
    }
    if (status) applyBadge(it, status.style, str(textOf(status.text)), normIcon(status.icon?.iconType));
    if (isObj(r.upcomingEventData)) it.isUpcoming = true;

    for (const o of overlays) {
      if (isObj(o.thumbnailOverlayResumePlaybackRenderer)) it.watchedPercent = pct(o.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched);
      const t = o.thumbnailOverlayToggleButtonRenderer;
      if (isObj(t) && watchLaterEdit([t.untoggledServiceEndpoint, t.toggledServiceEndpoint])) it.inWatchLater = !!t.isToggled;
    }
    if (!it.watchedPercent && r.isWatched === true) it.watchedPercent = 100;

    it.endpoint = endpointOf(nav.watchEndpoint, id);
    if (nav.watchEndpoint?.playlistId === 'WL') it.inWatchLater = true;
    applyMenu(it, r.menu);
    return it;
  }

  const partText = (p) => str(textOf(p.text));
  function verifiedPart(p) {
    if (VERIFIED_RE.test(normIcon(p.icon?.name))) return true;
    return arr(p.text?.attachmentRuns).some((a) => VERIFIED_RE.test(normIcon(bfs(a, (n) => n.clientResource?.imageName, 8))));
  }

  /** Splits lockup metadata rows into channel / views / published (language independent where possible). */
  function splitRows(rows, hasImage, isLive) {
    const textRows = rows.map((r) => arr(r?.metadataParts).filter((p) => isObj(p) && partText(p))).filter((ps) => ps.length);
    const isViews = (p) => /PLAY_ARROW|VIEW/.test(p.leadingIcon?.name || '') || VIEWS_RE.test(partText(p));
    const isAgo = (p) => AGO_RE.test(partText(p)) || /\bago\b/i.test(p.accessibilityLabel || '');
    let channel = null;
    if (textRows.length) {
      const p = textRows[0][0];
      if (browseIdIn(p.text?.commandRuns) || verifiedPart(p) || ((hasImage || textRows.length > 1) && !isViews(p) && !isAgo(p))) channel = p;
    }
    const rest = textRows.flat().filter((p) => p !== channel);
    let views = rest.find(isViews) || null;
    let published = rest.find((p) => p !== views && isAgo(p)) || null;
    const unknown = rest.filter((p) => p !== views && p !== published); // e.g. other languages: [views, age]
    if (!views && !published && unknown.length >= 2) views = unknown.shift();
    if (!published && unknown.length) published = unknown.shift();
    if (!views && unknown.length) views = unknown.shift();
    if (isLive && published && !views) { views = published; published = null; }
    return { channel, views: views && partText(views), published: published && partText(published) };
  }

  /** lockupViewModel (VIDEO only). */
  function parseLockup(l) {
    if (l.contentType && l.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
    const cmd = l.rendererContext?.commandContext?.onTap?.innertubeCommand;
    if (isShortsCommand(cmd)) return null;
    const id = isVideoId(l.contentId) ? l.contentId : cmd?.watchEndpoint?.videoId;
    if (!isVideoId(id)) return null;
    const it = newItem(id);
    const meta = isObj(l.metadata?.lockupMetadataViewModel) ? l.metadata.lockupMetadataViewModel : {};
    it.title = str(textOf(meta.title)) || '';

    const tvm = l.contentImage?.thumbnailViewModel || l.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel;
    it.thumb = thumbFor(id, tvm?.image);
    let wordBadge = false;
    for (const o of arr(tvm?.overlays).filter(isObj)) {
      const bottom = o.thumbnailBottomOverlayViewModel;
      for (const b of [...arr(bottom?.badges), ...arr(o.thumbnailOverlayBadgeViewModel?.thumbnailBadges)]) {
        const v = b?.thumbnailBadgeViewModel;
        if (!isObj(v)) continue;
        if (it.durationSec === null) setDuration(it, v.text);
        applyBadge(it, v.badgeStyle, str(v.text), imageNameOf(v.icon));
        // A digit-free word in a non-LIVE badge ("Upcoming", "Anstehend", "À venir", "配信予定"…).
        const word = str(v.text);
        if (word && !/\p{Nd}/u.test(word) && !/(^|_)(LIVE|SPECIAL)(_|$)/.test(String(v.badgeStyle || ''))) wordBadge = true;
      }
      const prog = bottom?.progressBar?.thumbnailOverlayProgressBarViewModel || o.thumbnailOverlayProgressBarViewModel;
      if (isObj(prog)) it.watchedPercent = pct(prog.startPercent);
      if (isObj(o.animatedThumbnailOverlayViewModel)) it.movingThumb = pickThumb(o.animatedThumbnailOverlayViewModel.thumbnail, 0);
      for (const b of arr(o.thumbnailHoverOverlayToggleActionsViewModel?.buttons)) {
        const t = b?.toggleButtonViewModel;
        if (isObj(t) && watchLaterEdit([t.defaultButtonViewModel, t.toggledButtonViewModel])) it.inWatchLater = !!t.isToggled;
      }
    }

    const rows = arr(meta.metadata?.contentMetadataViewModel?.metadataRows);
    for (const b of rows.flatMap((row) => arr(row?.badges))) {
      const v = b?.badgeViewModel;
      if (isObj(v)) applyBadge(it, v.badgeStyle, str(v.badgeText), normIcon(v.iconName));
    }
    const image = isObj(meta.image) ? meta.image : null;
    const { channel, views, published } = splitRows(rows, !!image, it.isLive);
    it.viewsText = views || null;
    it.publishedText = published || null;
    if (/^(premieres|scheduled)\b/i.test(published || '')) it.isUpcoming = true;
    // Scheduled streams and premieres in any UI language: YouTube has no UPCOMING badge style, only that
    // localized word where a video's duration would be.
    if (wordBadge && !it.isLive && it.durationSec === null) it.isUpcoming = true;
    it.channel.name = (channel && partText(channel)) || '';
    it.channel.verified = !!channel && verifiedPart(channel);
    it.channel.avatar = avatarOf(image);
    it.channel.id = browseIdIn(image) || (channel && browseIdIn(channel.text));

    it.endpoint = endpointOf(cmd?.watchEndpoint, id);
    if (cmd?.watchEndpoint?.playlistId === 'WL') it.inWatchLater = true;
    applyMenu(it, meta.menuButton);
    return it;
  }

  const ITEM_PARSERS = {
    videoRenderer: parseClassic, gridVideoRenderer: parseClassic, compactVideoRenderer: parseClassic,
    playlistVideoRenderer: parseClassic, lockupViewModel: parseLockup,
  };

  // ---------------------------------------------------------------- FeedPage
  // Subtrees that never hold feed videos: ads, Shorts, playlists/channels/posts, comments, menus and page chrome.
  const SKIP_KEYS = new Set([
    'adSlotRenderer', 'promotedSparklesWebRenderer', 'promotedVideoRenderer', 'compactPromotedVideoRenderer', 'searchPyvRenderer',
    'inFeedAdLayoutRenderer', 'displayAdRenderer', 'bannerPromoRenderer', 'statementBannerRenderer', 'brandVideoSingletonRenderer',
    'brandVideoShelfRenderer', 'primetimePromoRenderer', 'movieRenderer', 'compactMovieRenderer',
    'shortsLockupViewModel', 'reelItemRenderer', 'reelShelfRenderer', 'shortsShelfRenderer',
    'backstagePostThreadRenderer', 'postRenderer', 'sharedPostRenderer', 'channelRenderer', 'gridChannelRenderer', 'playlistRenderer',
    'radioRenderer', 'compactPlaylistRenderer', 'compactRadioRenderer', 'gridPlaylistRenderer', 'gridRadioRenderer',
    'compactStationRenderer', 'gridShowRenderer', 'showRenderer', 'universalWatchCardRenderer', 'horizontalCardListRenderer',
    'searchRefinementCardRenderer', 'didYouMeanRenderer', 'showingResultsForRenderer', 'messageRenderer', 'clarificationRenderer',
    'infoPanelContainerRenderer', 'commentThreadRenderer', 'commentsHeaderRenderer', 'commentRenderer', 'commentsEntryPointHeaderRenderer',
    'menu', 'menuRenderer', 'thumbnailOverlays', 'header', 'topbar', 'frameworkUpdates', 'responseContext', 'engagementPanels',
    'microformat', 'metadata', 'sidebar', 'playerOverlays', 'overlay', 'conversationBar', 'navigationEndpoint', 'endpoint', 'onTap',
    'command', 'serviceEndpoint', 'subMenu', 'chipBar', 'feedFilterChipBarRenderer', 'chipCloudRenderer', 'chipBarViewModel',
    'sortFilterSubMenuRenderer', 'autoplay',
  ]);
  // Shelves inside a feed may carry their own "more" continuation; it is never the feed's.
  const SHELF_KEYS = new Set(['richShelfRenderer', 'shelfRenderer', 'reelShelfRenderer', 'gridShelfViewModel', 'horizontalListRenderer',
    'verticalListRenderer', 'expandedShelfContentsRenderer']);
  const ITEMISH_KEYS = new Set(['richItemRenderer', 'shortsLockupViewModel', 'reelItemRenderer', 'playlistPanelVideoRenderer']);
  const isItemish = (el) => isObj(el) && !Array.isArray(el) && Object.keys(el).some((k) => ITEM_PARSERS[k] || ITEMISH_KEYS.has(k));
  const contOf = (el) => (isObj(el) ? el.continuationItemRenderer || el.continuationItemViewModel : null);

  const hasComments = (list) => arr(list)
    .some((x) => x?.commentThreadRenderer || x?.commentViewModel || x?.commentRenderer || x?.commentsHeaderRenderer);
  const isCommentSection = (v) => isObj(v)
    && (/comment/i.test(`${v.targetId || ''} ${v.sectionIdentifier || ''}`) || hasComments(v.contents || v.continuationItems));

  /** Item lists of continuation responses (append / reload): either the comment lists or everything else. */
  function actionLists(json, wantComments) {
    const lists = [];
    for (const a of ACTION_KEYS.flatMap((key) => arr(json[key]))) {
      const body = a?.appendContinuationItemsAction || a?.reloadContinuationItemsCommand;
      if (!Array.isArray(body?.continuationItems) || isCommentSection(body) !== wantComments) continue;
      if (!wantComments && body.slot === 'RELOAD_CONTINUATION_SLOT_HEADER') continue; // chips, parsed separately
      lists.push(body.continuationItems);
    }
    return lists;
  }

  function walk(node, ctx, depth, inShelf) {
    if (!isObj(node) || depth > 48 || ctx.visited.has(node)) return;
    ctx.visited.add(node);
    if (Array.isArray(node)) {
      const nearItems = node.some(isItemish);
      for (const el of node) {
        if (isObj(contOf(el))) { if (!inShelf) addContinuation(ctx, tokenIn(contOf(el)), depth, nearItems); continue; }
        walk(el, ctx, depth + 1, inShelf);
      }
      return;
    }
    for (const key in node) {
      const val = node[key];
      if (!isObj(val) || SKIP_KEYS.has(key)) continue;
      if (ITEM_PARSERS[key]) {
        addItem(ctx, ITEM_PARSERS[key], val);
      } else if (key === 'continuationItemRenderer' || key === 'continuationItemViewModel') {
        if (!inShelf) addContinuation(ctx, tokenIn(val), depth, false);
      } else if (key === 'continuations') { // legacy nextContinuationData
        if (!inShelf) for (const c of arr(val)) addContinuation(ctx, str(c?.nextContinuationData?.continuation), depth, true);
      } else if (key === 'feedNudgeRenderer' || key === 'backgroundPromoRenderer') {
        ctx.page.nudge = ctx.page.nudge || nudgeOf(val.title, val.subtitle || val.bodyText);
      } else if (!(key === 'itemSectionRenderer' && isCommentSection(val))) {
        walk(val, ctx, depth + 1, inShelf || SHELF_KEYS.has(key));
      }
    }
  }

  function addItem(ctx, parse, raw) {
    let it = null;
    try { it = parse(raw); } catch { it = null; }
    if (!it || ctx.seen.has(it.id)) return;
    ctx.seen.add(it.id);
    if (ctx.pageChannel && !it.channel.id && !it.channel.name) Object.assign(it.channel, ctx.pageChannel);
    ctx.page.items.push(it);
  }

  /**
   * The feed's continuation: one that ends a list of videos beats a section-level one (playlist pages have both);
   * then the shallowest; among equals the last (end of the list).
   */
  function addContinuation(ctx, token, depth, nearItems) {
    const c = ctx.cont;
    if (token && (!c || (nearItems && !c.nearItems) || (nearItems === c.nearItems && depth <= c.depth))) ctx.cont = { token, depth, nearItems };
  }

  function nudgeOf(title, subtitle) {
    const t = str(textOf(title));
    return t ? { title: t, subtitle: str(textOf(subtitle)) || '' } : null;
  }

  /** Channel tabs list videos without a byline: use the page's own channel for them. */
  function pageChannelOf(json) {
    const m = json.metadata?.channelMetadataRenderer;
    return isChannelId(m?.externalId) ? { id: m.externalId, name: str(m.title) || '', avatar: pickAvatar(m.avatar), verified: false } : null;
  }

  const CHIP_SKIP = new Set([...Object.keys(ITEM_PARSERS), 'topbar', 'frameworkUpdates', 'responseContext', 'engagementPanels',
    'microformat', 'sidebar', 'playerOverlays', 'menu', 'thumbnailOverlays', 'conversationBar', 'richItemRenderer',
    'shortsLockupViewModel', 'adSlotRenderer', 'commentThreadRenderer']);

  /** Feed filter chips (feedFilterChipBarRenderer / chipCloudRenderer / chipBarViewModel); sort drop-downs excluded. */
  function parseChips(json) {
    const bar = bfs(json, (n) => n.feedFilterChipBarRenderer || n.chipCloudRenderer || n.chipBarViewModel || null, 24, CHIP_SKIP);
    const chips = [];
    for (const c of arr(bar?.contents || bar?.chips)) {
      let chip = null;
      const r = c?.chipCloudChipRenderer, v = c?.chipViewModel;
      if (isObj(r)) {
        chip = { title: str(textOf(r.text)), token: tokenIn(r.navigationEndpoint), selected: !!r.isSelected };
      } else if (isObj(v) && !/DROP_DOWN/.test(v.displayType || '')) {
        chip = { title: str(textOf(v.text)), token: tokenIn(v.tapCommand), selected: !!v.selected };
      }
      if (chip?.title && (chip.token || chip.selected)) chips.push(chip);
    }
    return chips;
  }

  /**
   * FeedPage from a browse / search / next response, a continuation, or ytInitialData. Watch (/next) responses
   * always yield the related list (secondaryResults), whatever the scope.
   */
  function parseFeed(json, opts) {
    const page = { items: [], continuation: null, chips: [], nudge: null, pageChannel: null };
    if (!isObj(json)) return page;
    const ctx = { page, seen: new Set(), visited: new WeakSet(), cont: null, pageChannel: null };
    try {
      ctx.pageChannel = pageChannelOf(json) || (isObj(opts?.pageChannel) ? opts.pageChannel : null);
      page.pageChannel = ctx.pageChannel;
      const watch = json.contents?.twoColumnWatchNextResults;
      if (isObj(watch)) walk(watch.secondaryResults, ctx, 0);
      else if (opts?.scope !== 'related') walk(json.contents, ctx, 0);
      for (const list of actionLists(json, false)) walk(list, ctx, 0);
      const legacy = isObj(json.continuationContents) ? json.continuationContents : {};
      for (const key in legacy) if (!/comment/i.test(key) && !isCommentSection(legacy[key])) walk(legacy[key], ctx, 0);
      page.continuation = ctx.cont ? ctx.cont.token : null;
      if (!isObj(watch)) page.chips = parseChips(json);
    } catch { /* keep whatever was parsed */ }
    return page;
  }

  // ---------------------------------------------------------------- WatchDigest
  const LINK_RE = /(https?:\/\/[^\s<>"]+)|(?<![\d:])((?:\d{1,2}:)?\d{1,2}:[0-5]\d)(?![\d:])/g;

  /** Where a command run leads: {seekSec} inside this video, {url} elsewhere, null for anything else. */
  function linkOf(cmd, videoId) {
    if (!isObj(cmd)) return null;
    const we = cmd.watchEndpoint;
    if (isObj(we)) {
      const t = Math.max(0, Math.floor(Number(we.startTimeSeconds) || 0));
      if (!we.videoId || we.videoId === videoId || (!videoId && we.continuePlayback)) return { seekSec: t };
      return isVideoId(we.videoId) ? { url: `https://www.youtube.com/watch?v=${we.videoId}${t ? `&t=${t}s` : ''}` } : null;
    }
    let url = null;
    if (isObj(cmd.urlEndpoint)) url = realUrl(cmd.urlEndpoint.url);
    else if (isVideoId(cmd.reelWatchEndpoint?.videoId)) url = `https://www.youtube.com/shorts/${cmd.reelWatchEndpoint.videoId}`;
    else if (isObj(cmd.browseEndpoint)) {
      const b = cmd.browseEndpoint;
      url = realUrl(cmd.commandMetadata?.webCommandMetadata?.url || b.canonicalBaseUrl || (isChannelId(b.browseId) ? `/channel/${b.browseId}` : null));
    } else if (isObj(cmd.innertubeCommand)) return linkOf(cmd.innertubeCommand, videoId);
    return url ? { url } : null;
  }

  /** Appends a run, merging consecutive plain-text runs. */
  function pushRun(runs, run) {
    if (!run.text) return;
    const last = runs[runs.length - 1];
    const plain = (r) => r.seekSec === undefined && r.url === undefined;
    if (last && plain(last) && plain(run)) last.text += run.text; else runs.push(run);
  }

  /** Plain text split into plain / URL / timestamp runs (fallback when YouTube sent no command runs). */
  function regexRuns(text, maxSec) {
    const runs = [];
    let pos = 0, m;
    LINK_RE.lastIndex = 0;
    while ((m = LINK_RE.exec(text))) {
      let run = null, end = m.index + m[0].length;
      if (m[1]) {
        const raw = m[1].replace(/[),.;:!?'"\]]+$/, '');
        end = m.index + raw.length;
        const url = realUrl(raw);
        if (url) run = { text: raw, url };
      } else {
        const sec = parseTimestamp(m[2]);
        if (sec !== null && (!maxSec || sec <= maxSec)) run = { text: m[2], seekSec: sec };
      }
      if (!run) continue;
      pushRun(runs, { text: text.slice(pos, m.index) });
      pushRun(runs, run);
      pos = end;
      LINK_RE.lastIndex = end;
    }
    pushRun(runs, { text: text.slice(pos) });
    return runs;
  }

  /** attributedDescription {content, commandRuns} → runs; indexes are UTF-16 offsets into content. */
  function attributedRuns(attr, videoId, maxSec) {
    const text = attr.content;
    const cmds = arr(attr.commandRuns).filter(isObj)
      .map((r) => ({ start: Number(r.startIndex) || 0, len: Number(r.length) || 0, cmd: r.onTap }))
      .filter((r) => r.len > 0).sort((a, b) => a.start - b.start);
    if (!cmds.length) return regexRuns(text, maxSec);
    const runs = [];
    let pos = 0;
    for (const r of cmds) {
      const link = r.start >= pos && r.start + r.len <= text.length ? linkOf(r.cmd, videoId) : null;
      if (!link) continue;
      pushRun(runs, { text: text.slice(pos, r.start) });
      pushRun(runs, { text: text.slice(r.start, r.start + r.len), ...link });
      pos = r.start + r.len;
    }
    pushRun(runs, { text: text.slice(pos) });
    return runs;
  }

  const panelsOf = (json, re) => arr(json.engagementPanels).map((p) => p?.engagementPanelSectionListRenderer)
    .filter((p) => isObj(p) && re.test(p.panelIdentifier || p.targetId || ''));

  /** attributedDescription of the watch metadata, else the one of the structured-description panel. */
  function descriptionOf(json, secondary, videoId, maxSec) {
    const attr = (isObj(secondary.attributedDescription) && secondary.attributedDescription)
      || bfs(panelsOf(json, /structured-description/), (n) => (isObj(n.attributedDescriptionBodyText) ? n.attributedDescriptionBodyText : null), 14);
    return typeof attr?.content === 'string' ? { text: attr.content, runs: attributedRuns(attr, videoId, maxSec) } : { text: '', runs: [] };
  }

  /** Chapters from the player bar markers (description, else auto chapters), else the chapters panel. */
  function chaptersOf(json) {
    const markersMap = arr(bfs(json.playerOverlays, (n) => (Array.isArray(n.markersMap) ? n.markersMap : null), 10));
    const entry = ['DESCRIPTION_CHAPTERS', 'AUTO_CHAPTERS'].map((k) => markersMap.find((m) => m?.key === k)).find(Boolean);
    let chapters = arr(entry?.value?.chapters).map((c) => c?.chapterRenderer).filter(isObj).map((c) => ({
      title: str(textOf(c.title)) || '', startSec: Math.max(0, Number(c.timeRangeStartMillis) || 0) / 1000, thumb: pickThumb(c.thumbnail, 0),
    }));
    if (!chapters.length) {
      const panel = panelsOf(json, /macro-markers-description-chapters/)[0] || panelsOf(json, /macro-markers-auto-chapters/)[0];
      chapters = arr(bfs(panel?.content, (n) => (Array.isArray(n.contents) ? n.contents : null), 4))
        .map((c) => c?.macroMarkersListItemRenderer).filter(isObj).map((c) => {
          const start = Number(c.onTap?.watchEndpoint?.startTimeSeconds);
          const sec = Number.isFinite(start) ? start : parseTimestamp(textOf(c.timeDescription));
          return { title: str(textOf(c.title)) || '', startSec: sec, thumb: pickThumb(c.thumbnail, 0) };
        }).filter((c) => c.startSec !== null);
    }
    const seen = new Set();
    return chapters.sort((a, b) => a.startSec - b.startSec).filter((c) => !seen.has(c.startSec) && seen.add(c.startSec));
  }

  /** "Most replayed" heatmap; the peak is YouTube's own label time, else the top marker after the first 5%. */
  function heatmapOf(entities, videoId, durationSec) {
    const entity = payloadsOf(entities, 'macroMarkersListEntity').find((e) => e.markersList?.markerType === 'MARKER_TYPE_HEATMAP'
      && (!videoId || !e.externalVideoId || e.externalVideoId === videoId));
    const list = entity?.markersList;
    const markers = arr(list?.markers).filter(isObj).map((m) => ({
      startSec: Number(m.startMillis) / 1000, durSec: Number(m.durationMillis) / 1000, score: Number(m.intensityScoreNormalized) || 0,
    })).filter((m) => Number.isFinite(m.startSec) && Number.isFinite(m.durSec)).sort((a, b) => a.startSec - b.startSec);
    if (!markers.length) return null;
    const label = Number(arr(list.markersDecoration?.timedMarkerDecorations)[0]?.decorationTimeMillis);
    if (Number.isFinite(label)) return { markers, peakSec: label / 1000 };
    const last = markers[markers.length - 1];
    const skip = (durationSec || last.startSec + last.durSec) * 0.05;
    const best = markers.filter((m) => m.startSec >= skip).reduce((a, b) => (!a || b.score > a.score ? b : a), null);
    return { markers, peakSec: best ? best.startSec : null };
  }

  /** Like status from likeStatusEntity (mutations, else inline); the count is the like button's title. */
  function likeOf(primary, entities) {
    const vm = bfs(primary.videoActions, (n) => (n.likeStatusEntityKey || isObj(n.likeStatusEntity) ? n : null), 12);
    if (!isObj(vm)) return { status: null, countText: null };
    const valid = (s) => (['LIKE', 'DISLIKE', 'INDIFFERENT'].includes(s) ? s : null);
    let status = valid(entities.get(vm.likeStatusEntityKey)?.likeStatusEntity?.likeStatus) || valid(vm.likeStatusEntity?.likeStatus);
    if (!status) { const all = payloadsOf(entities, 'likeStatusEntity'); if (all.length === 1) status = valid(all[0].likeStatus); }
    const toggle = vm.toggleButtonViewModel?.toggleButtonViewModel;
    const title = str((status === 'LIKE' ? toggle?.toggledButtonViewModel : toggle?.defaultButtonViewModel)?.buttonViewModel?.title);
    return { status, countText: hasDigit(title) ? title : null };
  }

  /** Subscribed from subscriptionStateEntity or subscribeButtonRenderer.subscribed; params of subscribeEndpoint. */
  function subscriptionOf(secondary, entities) {
    const button = isObj(secondary.subscribeButton) ? secondary.subscribeButton : {};
    const sbr = button.subscribeButtonRenderer, vm = button.subscribeButtonViewModel;
    const state = entities.get(sbr?.subscribedEntityKey || vm?.stateEntityStoreKey)?.subscriptionStateEntity;
    let subscribed = null;
    if (typeof state?.subscribed === 'boolean') subscribed = state.subscribed;
    else if (typeof sbr?.subscribed === 'boolean') subscribed = sbr.subscribed;
    else if (isObj(vm)) { const all = payloadsOf(entities, 'subscriptionStateEntity'); if (all.length === 1) subscribed = !!all[0].subscribed; }
    return { subscribed, params: bfs(button, (n) => str(n.subscribeEndpoint?.params), 16) };
  }

  /** Comments entry point: the comment item section's continuation, else the comments panel's. */
  function commentsOf(json, results) {
    const section = results.map((c) => c?.itemSectionRenderer).find((s) => isObj(s) && /comment/i.test(s.sectionIdentifier || ''));
    const panel = panelsOf(json, /comments-section/)[0];
    const contToken = (node) => bfs(node, (n) => (isObj(n.continuationItemRenderer) ? tokenIn(n.continuationItemRenderer) : null), 8);
    const counts = [
      textOf(panel?.header?.engagementPanelTitleHeaderRenderer?.contextualInfo),
      bfs(section?.header, (n) => (n.commentCount ? textOf(n.commentCount) : n.countText ? textOf(n.countText) : null), 4),
    ].map(str);
    return { token: contToken(section?.contents) || contToken(panel?.content), countText: counts.find(hasDigit) || null };
  }

  /** WatchDigest from a /next response and the bridge's {playabilityStatus, videoDetails} (both optional). */
  function parseWatch(next, player) {
    const json = isObj(next) ? next : {};
    const vd = isObj(player?.videoDetails) ? player.videoDetails : {};
    const d = {
      videoId: null, title: '', viewsText: null, dateText: null,
      channel: { id: null, name: '', avatar: null, subscriberText: null, verified: false, subscribed: null, subscribeParams: null, join: false },
      like: { status: null, countText: null },
      description: '', descriptionRuns: [], chapters: [], heatmap: null,
      comments: { token: null, countText: null }, related: { items: [], continuation: null },
      playability: { status: null, reason: null }, durationSec: null, isLive: false,
    };
    const step = (fn) => { try { fn(); } catch { /* keep the defaults of this part */ } };
    const results = arr(json.contents?.twoColumnWatchNextResults?.results?.results?.contents);
    const find = (key) => results.map((c) => c?.[key]).find(isObj) || {};
    const primary = find('videoPrimaryInfoRenderer');
    const secondary = find('videoSecondaryInfoRenderer');
    const entities = entityMap(json);

    step(() => {
      const cur = json.currentVideoEndpoint?.watchEndpoint?.videoId;
      d.videoId = isVideoId(cur) ? cur : isVideoId(vd.videoId) ? vd.videoId : null;
      d.title = str(textOf(primary.title)) || str(vd.title) || '';
      const vcr = primary.viewCount?.videoViewCountRenderer;
      d.viewsText = str(textOf(vcr?.viewCount)) || str(textOf(vcr?.shortViewCount));
      d.dateText = str(textOf(primary.dateText)) || str(textOf(primary.relativeDateText));
      d.isLive = vd.isLive === true || vcr?.isLive === true;
      const len = Math.floor(Number(vd.lengthSeconds));
      d.durationSec = len > 0 ? len : null;
      d.playability = { status: str(player?.playabilityStatus?.status), reason: str(textOf(player?.playabilityStatus?.reason)) };
    });
    step(() => {
      const owner = isObj(secondary.owner?.videoOwnerRenderer) ? secondary.owner.videoOwnerRenderer : {};
      const sub = subscriptionOf(secondary, entities);
      d.channel = {
        id: browseIdIn(owner.title) || browseIdIn(owner.navigationEndpoint) || (isChannelId(vd.channelId) ? vd.channelId : null),
        name: str(textOf(owner.title)) || str(vd.author) || '',
        avatar: pickAvatar(owner.thumbnail),
        subscriberText: str(textOf(owner.subscriberCountText)),
        verified: isVerifiedBadges(owner.badges),
        subscribed: sub.subscribed,
        subscribeParams: sub.params,
        // The channel offers memberships (YouTube's "Join" button next to Subscribe).
        join: isObj(owner.membershipButton) && bfs(owner.membershipButton, (n) => (n.isDisabled === true ? true : null), 6) !== true,
      };
    });
    step(() => { d.like = likeOf(primary, entities); });
    step(() => { d.chapters = chaptersOf(json); });
    step(() => {
      d.heatmap = heatmapOf(entities, d.videoId, d.durationSec);
      const last = d.heatmap?.markers[d.heatmap.markers.length - 1];
      if (d.durationSec === null && last && !d.isLive) d.durationSec = Math.round(last.startSec + last.durSec) || null;
    });
    step(() => {
      const desc = descriptionOf(json, secondary, d.videoId, d.durationSec);
      d.description = desc.text;
      d.descriptionRuns = desc.runs;
    });
    step(() => { d.comments = commentsOf(json, results); });
    step(() => { const rel = parseFeed(json, { scope: 'related' }); d.related = { items: rel.items, continuation: rel.continuation }; });
    return d;
  }

  // ---------------------------------------------------------------- CommentsPage
  /** New form: commentViewModel.commentKey joined with frameworkUpdates' commentEntityPayload. */
  function commentFromViewModel(vm, thread, entities) {
    const p = entities.get(vm.commentKey)?.commentEntityPayload;
    if (!isObj(p)) return null;
    const props = isObj(p.properties) ? p.properties : {};
    const author = isObj(p.author) ? p.author : {};
    const toolbar = isObj(p.toolbar) ? p.toolbar : {};
    const state = entities.get(vm.toolbarStateKey || props.toolbarStateKey)?.engagementToolbarStateEntityPayload;
    const liked = state?.likeState === 'TOOLBAR_LIKE_STATE_LIKED';
    return {
      id: str(props.commentId) || str(vm.commentId),
      author: str(author.displayName) || '',
      authorAvatar: httpsUrl(author.avatarThumbnailUrl),
      authorChannelId: isChannelId(author.channelId) ? author.channelId : null,
      isCreator: author.isCreator === true,
      isVerified: author.isVerified === true || author.isArtist === true,
      pinned: !!str(vm.pinnedText) || thread?.renderingPriority === 'RENDERING_PRIORITY_PINNED_COMMENT',
      text: textOf(props.content),
      publishedText: str(props.publishedTime),
      likesText: str(liked ? toolbar.likeCountLiked : toolbar.likeCountNotliked),
      replyCount: parseCount(toolbar.replyCount),
    };
  }

  /** Old form: commentThreadRenderer.comment.commentRenderer (or a bare commentRenderer). */
  function commentFromRenderer(r, thread) {
    return {
      id: str(r.commentId),
      author: str(textOf(r.authorText)) || '',
      authorAvatar: pickAvatar(r.authorThumbnail),
      authorChannelId: browseIdIn(r.authorEndpoint),
      isCreator: r.authorIsChannelOwner === true,
      isVerified: !!r.authorCommentBadge || isVerifiedBadges(r.authorBadges),
      pinned: !!r.pinnedCommentBadge || thread?.renderingPriority === 'RENDERING_PRIORITY_PINNED_COMMENT',
      text: textOf(r.contentText),
      publishedText: str(textOf(r.publishedTimeText)),
      likesText: str(textOf(r.voteCount)),
      replyCount: Math.max(0, Math.floor(Number(r.replyCount) || 0)),
    };
  }

  function parseCommentEntry(entry, entities) {
    const thread = isObj(entry.commentThreadRenderer) ? entry.commentThreadRenderer : null;
    const wrap = thread ? thread.commentViewModel : entry.commentViewModel;
    const vm = isObj(wrap?.commentViewModel) ? wrap.commentViewModel : wrap;
    if (vm?.commentKey) return commentFromViewModel(vm, thread, entities);
    const legacy = thread ? thread.comment?.commentRenderer : entry.commentRenderer;
    return isObj(legacy) ? commentFromRenderer(legacy, thread) : null;
  }

  /** CommentsPage from a comments continuation response (first page, "load more" or replies). */
  function parseComments(json) {
    const page = { items: [], continuation: null, countText: null };
    if (!isObj(json)) return page;
    const entities = entityMap(json);
    const lists = actionLists(json, true);
    const legacy = json.continuationContents?.itemSectionContinuation || json.continuationContents?.commentRepliesContinuation;
    if (Array.isArray(legacy?.contents)) lists.push([...legacy.contents, ...arr(legacy.continuations).map((c) => ({ continuationItemRenderer: c }))]);
    const seen = new Set();
    for (const entry of lists.flat()) {
      if (!isObj(entry)) continue;
      if (isObj(entry.commentsHeaderRenderer)) {
        const count = str(textOf(entry.commentsHeaderRenderer.countText));
        if (hasDigit(count)) page.countText = page.countText || count;
      } else if (isObj(entry.continuationItemRenderer)) {
        page.continuation = tokenIn(entry.continuationItemRenderer) || page.continuation;
      } else {
        let c = null;
        try { c = parseCommentEntry(entry, entities); } catch { c = null; }
        if (c?.id && !seen.has(c.id)) { seen.add(c.id); page.items.push(c); }
      }
    }
    return page;
  }

  YTI.parsers = {
    parseFeed, parseWatch, parseComments,
    textOf, parseDuration, pickThumb, parseTimestamp,
    // extra helpers (not part of the SPEC contract, handy for other modules and tests)
    pickAvatar, parseCount, realUrl,
  };
})(globalThis);
