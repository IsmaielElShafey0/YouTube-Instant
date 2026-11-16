// DOM + misc helpers. YouTube enforces Trusted Types, so never assign HTML strings (innerHTML etc.);
// build every node with h()/icon().
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.util) return;

  const SVG_NS = 'http://www.w3.org/2000/svg';

  /**
   * h('div', {class: 'a b', style: {left: '4px'}, dataset: {id: 'x'}, onClick: fn, 'aria-label': 'x'}, child, [children], 'text')
   * Props starting with "on" + Uppercase are event listeners; `class`/`className` set the class; `style` may be
   * a string or an object (CSS custom properties allowed); everything else is set as an attribute,
   * except `value`, `checked`, `disabled`, `hidden`, `tabIndex`, `textContent`, which are set as properties.
   * false/null/undefined children and attributes are skipped.
   */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    applyProps(el, props);
    append(el, children);
    return el;
  }

  const PROP_KEYS = new Set(['value', 'checked', 'disabled', 'hidden', 'tabIndex', 'textContent', 'selected', 'type']);

  function applyProps(el, props) {
    if (!props) return el;
    for (const [key, val] of Object.entries(props)) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'class' || key === 'className') el.setAttribute('class', Array.isArray(val) ? val.filter(Boolean).join(' ') : val);
      else if (key === 'style') {
        if (typeof val === 'string') el.style.cssText = val;
        else for (const [k, v] of Object.entries(val)) {
          if (v === null || v === undefined) continue;
          if (k.startsWith('--')) el.style.setProperty(k, String(v)); else el.style[k] = v;
        }
      } else if (key === 'dataset') Object.assign(el.dataset, val);
      else if (/^on[A-Z]/.test(key) && typeof val === 'function') el.addEventListener(key.slice(2).toLowerCase(), val);
      else if (PROP_KEYS.has(key)) el[key] = val;
      else el.setAttribute(key, val === true ? '' : String(val));
    }
    return el;
  }

  function append(el, children) {
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false || child === true) continue;
      el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
  }

  /** Replace all children of el. */
  function setChildren(el, ...children) {
    el.replaceChildren();
    return append(el, children);
  }

  // ---- Icons: original stroke icons on a 24x24 grid. Each entry is a list of [tag, attrs]. ----
  const ICONS = {
    up: [['polyline', { points: '6 15 12 9 18 15' }]],
    down: [['polyline', { points: '6 9 12 15 18 9' }]],
    left: [['polyline', { points: '15 6 9 12 15 18' }]],
    right: [['polyline', { points: '9 6 15 12 9 18' }]],
    close: [['line', { x1: 6, y1: 6, x2: 18, y2: 18 }], ['line', { x1: 18, y1: 6, x2: 6, y2: 18 }]],
    search: [['circle', { cx: 11, cy: 11, r: 7 }], ['line', { x1: 16.5, y1: 16.5, x2: 21, y2: 21 }]],
    // A cog with eight teeth (not rays: those read as a brightness / theme switch).
    settings: [['path', { d: 'M9.89 5.11L10.33 2.55L13.67 2.55L14.11 5.11A7.2 7.2 0 0 1 15.38 5.64L17.51 4.14L19.86 6.49L18.36 8.62A7.2 7.2 0 0 1 18.89 9.89L21.45 10.33L21.45 13.67L18.89 14.11A7.2 7.2 0 0 1 18.36 15.38L19.86 17.51L17.51 19.86L15.38 18.36A7.2 7.2 0 0 1 14.11 18.89L13.67 21.45L10.33 21.45L9.89 18.89A7.2 7.2 0 0 1 8.62 18.36L6.49 19.86L4.14 17.51L5.64 15.38A7.2 7.2 0 0 1 5.11 14.11L2.55 13.67L2.55 10.33L5.11 9.89A7.2 7.2 0 0 1 5.64 8.62L4.14 6.49L6.49 4.14L8.62 5.64A7.2 7.2 0 0 1 9.89 5.11Z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
    refresh: [['path', { d: 'M20 12a8 8 0 0 1-13.7 5.6' }], ['polyline', { points: '6 21 6 17.5 9.5 17.5' }], ['path', { d: 'M4 12a8 8 0 0 1 13.7-5.6' }], ['polyline', { points: '18 3 18 6.5 14.5 6.5' }]],
    eye: [['path', { d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
    eyeOff: [['path', { d: 'M9.9 5.8A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.4 3.2M14.1 14.2a3 3 0 0 1-4.3-4.3M6.6 6.7C4 8.4 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.4-.6 4.7-1.4' }], ['line', { x1: 3.5, y1: 3.5, x2: 20.5, y2: 20.5 }]],
    layers: [['polygon', { points: '12 3.5 21 8 12 12.5 3 8 12 3.5' }], ['polyline', { points: '3 12.5 12 17 21 12.5' }], ['polyline', { points: '3 16.5 12 21 21 16.5' }]],
    like: [['path', { d: 'M7.5 10.5v9.5H4v-9.5h3.5zM7.5 10.5l3.6-7.2c1.5 0 2.6 1.1 2.6 2.6v3.6h5.1a2.1 2.1 0 0 1 2.1 2.5l-1.3 6.9a2.1 2.1 0 0 1-2.1 1.6H7.5' }]],
    dislike: [['path', { d: 'M16.5 13.5V4H20v9.5h-3.5zM16.5 13.5l-3.6 7.2c-1.5 0-2.6-1.1-2.6-2.6v-3.6H5.2a2.1 2.1 0 0 1-2.1-2.5l1.3-6.9A2.1 2.1 0 0 1 6.5 4h10' }]],
    clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['polyline', { points: '12 7 12 12 15.5 14' }]],
    check: [['polyline', { points: '5 12.5 10 17.5 19 7' }]],
    ban: [['circle', { cx: 12, cy: 12, r: 9 }], ['line', { x1: 5.7, y1: 5.7, x2: 18.3, y2: 18.3 }]],
    share: [['path', { d: 'M4 13v6a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-6' }], ['polyline', { points: '16 7 12 3 8 7' }], ['line', { x1: 12, y1: 3, x2: 12, y2: 15 }]],
    comment: [['path', { d: 'M20.5 11.5a8 8 0 0 1-11.7 7.1L3.5 20l1.4-4.9a8 8 0 1 1 15.6-3.6z' }]],
    info: [['circle', { cx: 12, cy: 12, r: 9 }], ['line', { x1: 12, y1: 11, x2: 12, y2: 16.5 }], ['line', { x1: 12, y1: 7.6, x2: 12, y2: 7.7 }]],
    external: [['path', { d: 'M14 4h6v6' }], ['line', { x1: 20, y1: 4, x2: 11, y2: 13 }], ['path', { d: 'M18.5 14v4.5A1.5 1.5 0 0 1 17 20H5.5A1.5 1.5 0 0 1 4 18.5V7a1.5 1.5 0 0 1 1.5-1.5H10' }]],
    volume: [['path', { d: 'M11 5 6.5 9H3.5v6h3l4.5 4V5z' }], ['path', { d: 'M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.3a8 8 0 0 1 0 11.4' }]],
    muted: [['path', { d: 'M11 5 6.5 9H3.5v6h3l4.5 4V5z' }], ['line', { x1: 15.5, y1: 9.5, x2: 20.5, y2: 14.5 }], ['line', { x1: 20.5, y1: 9.5, x2: 15.5, y2: 14.5 }]],
    flame: [['path', { d: 'M12 21.5c3.9 0 6.5-2.7 6.5-6.4 0-3.7-2.6-5.6-3.8-8.6-.9 1.9-1.9 2.8-3.1 3.2.2-2.5-.4-5-1.6-7.2C6.7 5 5.5 9.2 5.5 15.1c0 3.7 2.6 6.4 6.5 6.4z' }]],
    loop: [['path', { d: 'M7 8.5a3.5 3.5 0 1 0 0 7c2.8 0 7.2-7 10-7a3.5 3.5 0 1 1 0 7c-2.8 0-7.2-7-10-7z' }]],
    play: [['polygon', { points: '7 4.5 19 12 7 19.5 7 4.5', fill: 'currentColor' }]],
    pause: [['rect', { x: 6, y: 4.5, width: 4, height: 15, rx: 1, fill: 'currentColor' }], ['rect', { x: 14, y: 4.5, width: 4, height: 15, rx: 1, fill: 'currentColor' }]],
    fullscreen: [['path', { d: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5' }]],
    exitFullscreen: [['path', { d: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5' }]],
    help: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8' }], ['line', { x1: 12, y1: 17, x2: 12, y2: 17.1 }]],
    // The logo's bolt: curved edges, its stroke rounds the tips (tools/make-icons.mjs draws the same shape).
    bolt: [['path', { d: 'M13.6 3.6Q8.8 7.4 6 12.9L9.2 12.9Q11.4 12.9 10.95 15Q10.55 17.2 10.4 20.4Q15.2 16.6 18 11.1L14.8 11.1Q12.6 11.1 13.05 9Q13.45 6.8 13.6 3.6Z', fill: 'currentColor', stroke: 'currentColor', 'stroke-width': 2.6 }]],
    list: [['line', { x1: 9, y1: 6, x2: 20, y2: 6 }], ['line', { x1: 9, y1: 12, x2: 20, y2: 12 }], ['line', { x1: 9, y1: 18, x2: 20, y2: 18 }], ['line', { x1: 4.5, y1: 6, x2: 4.6, y2: 6 }], ['line', { x1: 4.5, y1: 12, x2: 4.6, y2: 12 }], ['line', { x1: 4.5, y1: 18, x2: 4.6, y2: 18 }]],
    queue: [['line', { x1: 4, y1: 6, x2: 20, y2: 6 }], ['line', { x1: 4, y1: 12, x2: 12, y2: 12 }], ['line', { x1: 4, y1: 18, x2: 12, y2: 18 }], ['polygon', { points: '16 11.5 21 15 16 18.5 16 11.5', fill: 'currentColor' }]],
    bookmark: [['path', { d: 'M6.5 3.5h11v17l-5.5-4-5.5 4z' }]],
    plus: [['line', { x1: 12, y1: 5, x2: 12, y2: 19 }], ['line', { x1: 5, y1: 12, x2: 19, y2: 12 }]],
    retry: [['path', { d: 'M20 11.5A8 8 0 1 1 17.7 6' }], ['polyline', { points: '20 4 20 9 15 9' }]],
    skip: [['polygon', { points: '5 5 14 12 5 19 5 5', fill: 'currentColor' }], ['line', { x1: 18, y1: 5, x2: 18, y2: 19 }]],
    resume: [['path', { d: 'M4 12a8 8 0 1 0 2.4-5.7' }], ['polyline', { points: '4 4 4 9 9 9' }], ['polygon', { points: '10.5 9 15.5 12 10.5 15 10.5 9', fill: 'currentColor' }]],
    // A picture: thumbnail mode (the thumbnail in place of the video).
    image: [['rect', { x: 3, y: 4.5, width: 18, height: 15, rx: 2.5 }], ['circle', { cx: 8.6, cy: 9.6, r: 1.5 }], ['path', { d: 'M3.6 16.4l4.9-4.5 3.6 3.2 3-2.6 5.3 4.5' }]],
    moon: [['path', { d: 'M20 14.3A8.4 8.4 0 1 1 9.7 4a6.6 6.6 0 0 0 10.3 10.3z' }]],
    sparkle: [['path', { d: 'M12 3.5l1.9 5.3 5.6 1.7-5.6 1.7L12 17.5l-1.9-5.3-5.6-1.7 5.6-1.7z' }], ['path', { d: 'M18.5 16.5l.7 1.9 1.8.6-1.8.6-.7 1.9-.7-1.9-1.8-.6 1.8-.6z' }]],
  };

  function icon(name, opts = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(opts.size || 24));
    svg.setAttribute('height', String(opts.size || 24));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', String(opts.stroke || 2));
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', 'yti-icon' + (opts.class ? ' ' + opts.class : ''));
    for (const [tag, attrs] of ICONS[name] || []) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      svg.appendChild(node);
    }
    return svg;
  }

  function svgEl(tag, attrs = {}, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    for (const c of children.flat()) if (c) node.appendChild(c);
    return node;
  }

  // ---- Formatting ----
  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    const two = (n) => String(n).padStart(2, '0');
    return hh ? `${hh}:${two(mm)}:${two(ss)}` : `${mm}:${two(ss)}`;
  }

  // ---- Small utilities ----
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function debounce(fn, ms) {
    let t = 0;
    const wrapped = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
    wrapped.cancel = () => clearTimeout(t);
    return wrapped;
  }

  function throttle(fn, ms) {
    let last = 0, t = 0, pendingArgs = null;
    return (...args) => {
      const now = Date.now();
      if (now - last >= ms) { last = now; fn(...args); }
      else {
        pendingArgs = args;
        clearTimeout(t);
        t = setTimeout(() => { last = Date.now(); fn(...pendingArgs); }, ms - (now - last));
      }
    };
  }

  class Emitter {
    constructor() { this._handlers = new Map(); }
    on(type, fn) {
      if (!this._handlers.has(type)) this._handlers.set(type, new Set());
      this._handlers.get(type).add(fn);
      return () => this.off(type, fn);
    }
    off(type, fn) { this._handlers.get(type)?.delete(fn); }
    emit(type, data) {
      for (const fn of [...(this._handlers.get(type) || [])]) {
        try { fn(data); } catch (e) { YTI.warn('handler error for', type, e); }
      }
    }
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    const ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0;opacity:0', readonly: true });
    ta.value = text;
    document.documentElement.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }

  /** True when the keyboard event target is a text field (ours or YouTube's). */
  function isTypingTarget(target) {
    if (!target || target.nodeType !== 1) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color'].includes(target.type);
    return false;
  }

  YTI.util = { h, applyProps, append, setChildren, icon, svgEl, formatTime, clamp, sleep, debounce, throttle, Emitter, copyText, isTypingTarget };
})();
