// Shared namespace for all isolated-world content scripts (they share one global scope per frame).
(function () {
  'use strict';
  if (window.top !== window) return; // top frame only
  const YTI = (globalThis.YTI = globalThis.YTI || {});
  if (YTI.ns) return;
  YTI.ns = true;

  YTI.VERSION = '1.1.0';
  YTI.DEBUG = false;

  YTI.log = (...args) => { if (YTI.DEBUG) console.log('[Instant]', ...args); };
  YTI.warn = (...args) => console.warn('[Instant]', ...args);
})();
