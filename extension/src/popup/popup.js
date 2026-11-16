// Toolbar popup: opens the Instant feed (or one feed directly), edits the most useful settings (the same
// chrome.storage schema as the content scripts, via YTI.settings) and lists the shortcuts. Three tabs: Home,
// Settings, Shortcuts.
(function () {
  'use strict';
  const YTI = globalThis.YTI;
  const { h, setChildren, icon } = YTI.util;

  const HOME = 'https://www.youtube.com/';
  // Pages the content scripts run on: the manifest's matches minus its exclude_matches.
  const isInstantPage = (url) => /^https:\/\/www\.youtube\.com\/(?!embed\/|live_chat|tv)/.test(url || '');
  // Search results, channels and playlists: the toggle turns that page's videos into the feed ("Swipe these").
  const isListPage = (url) => /^https:\/\/www\.youtube\.com\/(results|playlist|@|channel\/|c\/|user\/)/.test(url || '');
  const NO_RECEIVER = /Receiving end does not exist|Could not establish connection/i;

  const $ = (id) => document.getElementById(id);
  const ui = {
    open: $('open'), openLabel: $('open-label'), status: $('status'), statusText: $('status-text'),
    version: $('version'), commandKeys: $('command-keys'), commandEdit: $('command-edit'),
  };
  const controls = [...document.querySelectorAll('[data-setting]')];
  const feedButtons = [...document.querySelectorAll('.feed[data-feed]')];
  const swatches = [...document.querySelectorAll('.swatch[data-accent]')];
  const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];

  // What the active tab is: 'other' (not YouTube), 'ready' / 'page' / 'active' (Instant closed / closed on a
  // search, channel or playlist page / open there), 'stale' (a YouTube tab without our content script, i.e.
  // opened before the extension was installed).
  const MODES = {
    checking: { label: 'Open Instant feed', text: 'Checking this tab…' },
    other: { label: 'Open Instant feed', text: 'Opens YouTube in a new tab' },
    ready: { label: 'Open Instant feed', text: 'On YouTube — press ↓ to skip' },
    page: { label: 'Swipe these videos', text: 'Turns this page into a swipe feed' },
    active: { label: 'Back to regular YouTube', text: 'Instant is on — ↓ skips, Esc exits' },
    stale: { label: 'Reload tab & open Instant', text: 'This tab needs a reload first' },
  };
  let tab = null;
  let mode = 'checking';

  /** chrome.tabs.sendMessage that never hangs → {ok: false} only when no content script listens. */
  function send(tabId, msg, timeoutMs = 1000) {
    return Promise.race([
      chrome.tabs.sendMessage(tabId, msg).then(
        (res) => ({ ok: true, res }),
        (e) => ({ ok: !NO_RECEIVER.test(String(e && e.message)) }),
      ),
      new Promise((resolve) => setTimeout(() => resolve({ ok: true, timedOut: true }), timeoutMs)),
    ]);
  }

  async function detect() {
    try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch { tab = null; }
    if (!tab || !isInstantPage(tab.url)) return 'other';
    const r = await send(tab.id, { type: 'yti:status' });
    if (!r.ok) return 'stale';
    if (r.res && r.res.active) return 'active';
    return isListPage(tab.url) ? 'page' : 'ready';
  }

  function renderMode() {
    const m = MODES[mode];
    ui.openLabel.textContent = m.label;
    ui.statusText.textContent = m.text;
    ui.status.dataset.state = mode;
  }

  /** Let the service worker open (or reload) the tab and start Instant (with `feed`, if given) once it has loaded. */
  async function launch(tabId, feed) {
    try {
      await chrome.runtime.sendMessage({ type: 'yti:launch', tabId: tabId || null, feed: feed || null });
    } catch {
      if (tabId) await chrome.tabs.reload(tabId); else await chrome.tabs.create({ url: HOME });
    }
  }

  const detected = detect().then((m) => { mode = m; renderMode(); });

  ui.open.addEventListener('click', async () => {
    ui.open.disabled = true;
    try {
      await detected;
      if (mode === 'ready' || mode === 'page' || mode === 'active') {
        const r = await send(tab.id, { type: 'yti:toggle' });
        if (!r.ok) await launch(tab.id); // content script gone (extension reloaded): reload the tab
      } else {
        await launch(mode === 'stale' ? tab.id : null);
      }
    } catch (e) {
      YTI.warn('popup: open failed', e);
    }
    window.close();
  });

  // One feed directly: Instant opens with it (or switches to it when it is already open in this tab).
  for (const b of feedButtons) {
    b.addEventListener('click', async () => {
      for (const x of feedButtons) x.disabled = true;
      const feed = b.dataset.feed;
      try {
        await detected;
        if (mode === 'ready' || mode === 'page' || mode === 'active') {
          const r = await send(tab.id, { type: 'yti:open', feed });
          if (!r.ok) await launch(tab.id, feed);
        } else {
          await launch(mode === 'stale' ? tab.id : null, feed);
        }
      } catch (e) {
        YTI.warn('popup: open feed failed', e);
      }
      window.close();
    });
  }

  // ---- tabs ----
  function selectTab(tabEl, focus) {
    for (const t of tabs) {
      const on = t === tabEl;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(t.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    }
    if (focus) tabEl.focus();
  }
  for (const t of tabs) {
    t.addEventListener('click', () => selectTab(t, false));
    t.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(t);
      const to = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(i + tabs.length - 1) % tabs.length]
        : e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs[tabs.length - 1] : null;
      if (to) { e.preventDefault(); selectTab(to, true); }
    });
  }

  // ---- settings ----
  function customLabel(key, val) {
    if (key !== 'minDurationSec') return `${val} min`;
    return val % 60 ? `${val} s` : `${val / 60} min`;
  }

  function renderSettings(s) {
    // The accent colours the popup itself, and marks its swatch.
    document.documentElement.dataset.accent = s.accent;
    for (const b of swatches) b.setAttribute('aria-checked', b.dataset.accent === s.accent ? 'true' : 'false');
    for (const el of controls) {
      const key = el.dataset.setting, val = s[key];
      if (el.type === 'checkbox') { el.checked = !!val; continue; }
      // A value chosen elsewhere (in-page settings) that isn't one of our presets still shows, in numeric order.
      if (![...el.options].some((o) => o.value === String(val))) {
        const after = [...el.options].find((o) => el.dataset.type === 'number' && Number(o.value) > val) || null;
        el.insertBefore(h('option', { value: String(val) }, customLabel(key, val)), after);
      }
      el.value = String(val);
    }
  }

  // A brief "✓ Saved" next to the heading of the group that changed.
  const savedTimers = new Map();
  function flashSaved(group, ok) {
    let tag = group.querySelector('.saved');
    if (!tag) group.querySelector('h2').append((tag = h('span', { class: 'saved', role: 'status' })));
    setChildren(tag, icon(ok ? 'check' : 'close', { size: 12, stroke: 3 }), ok ? 'Saved' : 'Couldn’t save');
    tag.classList.toggle('bad', !ok);
    tag.classList.add('show');
    clearTimeout(savedTimers.get(group));
    savedTimers.set(group, setTimeout(() => tag.classList.remove('show'), 1400));
  }

  for (const el of controls) {
    el.addEventListener('change', async () => {
      const key = el.dataset.setting;
      const val = el.type === 'checkbox' ? el.checked : el.dataset.type === 'number' ? Number(el.value) : el.value;
      let ok = true;
      try { await YTI.settings.set({ [key]: val }); } catch (e) { ok = false; YTI.warn('popup: saving failed', e); }
      flashSaved(el.closest('.group'), ok);
    });
  }

  for (const b of swatches) {
    b.addEventListener('click', async () => {
      const accent = b.dataset.accent;
      document.documentElement.dataset.accent = accent;
      for (const x of swatches) x.setAttribute('aria-checked', x === b ? 'true' : 'false');
      let ok = true;
      try { await YTI.settings.set({ accent }); } catch (e) { ok = false; YTI.warn('popup: saving failed', e); }
      flashSaved(b.closest('.group'), ok);
    });
  }

  // ---- the toggle command's actual shortcut (users can rebind it) ----
  async function renderCommand() {
    let shortcut = '';
    try {
      const all = await chrome.commands.getAll();
      shortcut = (all.find((c) => c.name === 'toggle-instant') || {}).shortcut || '';
    } catch { /* commands API unavailable */ }
    const keys = shortcut.includes('+') ? shortcut.split('+') : [...shortcut]; // "Alt+Shift+Y" or macOS "⌥⇧Y"
    setChildren(ui.commandKeys, keys.length ? keys.map((k) => h('kbd', null, k)) : h('span', { class: 'unset' }, 'Not set'));
    ui.commandEdit.textContent = keys.length ? 'Change' : 'Set shortcut';
  }

  ui.commandEdit.addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    window.close();
  });

  // ---- init ----
  try { ui.version.textContent = `v${chrome.runtime.getManifest().version}`; } catch { ui.version.textContent = `v${YTI.VERSION}`; }
  renderMode();
  renderCommand();
  YTI.settings.load().then((s) => {
    renderSettings(s);
    // Switches animate only after the stored values are shown (no off→on slide when the popup opens).
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('preload')));
  });
  YTI.settings.on('change', ({ settings }) => renderSettings(settings));
})();
