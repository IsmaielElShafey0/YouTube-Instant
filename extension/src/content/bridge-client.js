// Isolated-world side of the MAIN-world bridge (src/main/bridge.js): promise-based RPC + pushed events.
(function () {
  'use strict';
  if (window.top !== window) return;
  const YTI = globalThis.YTI;
  if (YTI.bridge) return;

  const TO_MAIN = 'yti:to-main';
  const TO_ISO = 'yti:to-iso';
  const pending = new Map();
  const events = new YTI.util.Emitter();
  let seq = 0;

  document.addEventListener(TO_ISO, (e) => {
    let msg;
    try { msg = JSON.parse(e.detail); } catch { return; }
    if (!msg) return;
    if (msg.event) { events.emit(msg.event, msg.data); return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result); else p.reject(new Error(msg.error || 'bridge error'));
  });

  /** Call a bridge method. Rejects after timeoutMs. */
  function call(method, args, timeoutMs = 20000) {
    const id = `yti${Date.now().toString(36)}${(++seq).toString(36)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`bridge timeout: ${method}`)); }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      document.dispatchEvent(new CustomEvent(TO_MAIN, { detail: JSON.stringify({ id, method, args: args || {} }) }));
    });
  }

  let readyPromise = null;
  /** Resolves once the MAIN-world bridge answers (the two worlds start in unspecified order). */
  function ready() {
    if (readyPromise) return readyPromise;
    readyPromise = (async () => {
      for (let i = 0; i < 100; i++) {
        try { if ((await call('ping', null, 300)) === 'pong') return true; } catch { /* not yet */ }
      }
      throw new Error('Instant bridge did not start');
    })();
    return readyPromise;
  }

  const player = (method, ...args) => call('player', { method, args }, 5000);

  YTI.bridge = { call, ready, player, on: (type, fn) => events.on(type, fn) };
})();
