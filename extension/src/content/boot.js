// Entry point (document_start). Hides YouTube immediately when Instant is about to auto-start on Home, so the
// regular page never flashes, then hands over to the app controller.
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (!YTI || YTI.booted) return;
  YTI.booted = true;

  const root = document.documentElement;
  const path = location.pathname;
  let dismissed = false, resuming = false;
  try {
    dismissed = sessionStorage.getItem('yti:dismissed') === '1';
    // Reloaded (F5, a restored or discarded tab) while Instant was open; a link or typed address gets regular
    // YouTube (app.js reloaded()).
    const nav = (performance.getEntriesByType('navigation')[0] || {}).type;
    resuming = sessionStorage.getItem('yti:resume') !== null && (document.wasDiscarded === true || nav === 'reload' || nav === 'back_forward');
  } catch { /* storage blocked */ }
  if (!dismissed && ((path === '/' && YTI.settings.bootHint().autoStart) || resuming)) {
    root.classList.add('yti-booting');
  }

  // Safety net: never leave YouTube hidden if something goes wrong during start-up. It counts from when the tab is
  // first shown: a tab opened in the background waits (hidden) until then before Instant starts.
  let failsafe = 0;
  const armFailsafe = () => { failsafe = setTimeout(() => root.classList.remove('yti-booting'), 12000); };
  if (!document.hidden) armFailsafe();
  else document.addEventListener('visibilitychange', function onVis() {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', onVis);
    armFailsafe();
  });

  YTI.app.init()
    .catch((e) => YTI.warn('Instant failed to start', e))
    .finally(() => {
      clearTimeout(failsafe);
      if (!(YTI.app.state && YTI.app.state.active)) root.classList.remove('yti-booting');
    });
})();
