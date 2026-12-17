// Installed before each navigation in this browser session only.
(() => {
  if (window !== top || location.origin !== 'https://weread.qq.com' ||
      !location.pathname.startsWith('/wrwebsimplenjlogic/')) return;

  const notify = window.wbDisplay;
  const reader = /^\/wrwebsimplenjlogic\/reader(\/|$)/.test(location.pathname);
  const key = 'wb_paperwhite_swipe_v1';
  const signal = window.wbTurn;
  let swipe = false, pending, serial = 0;
  try { swipe = typeof signal === 'function' && localStorage.getItem(key) === 'on'; } catch (_) {}
  const exit = () => notify('exit');
  const layer = () => document.getElementById('readerContentRenderContainer');

  function finish(turn, action) {
    if (pending !== turn) return;
    pending = null;
    clearTimeout(turn.timeout);
    if (turn.observer) turn.observer.disconnect();
    signal(action + ':' + turn.id);
  }
  function cancel() {
    if (pending) finish(pending, 'cancel');
  }

  // Only hold an eligible page click until the window manager is ready.
  // WeRead owns the click handler and pagination. A late reply must never
  // re-dispatch a click or animate a different page.
  function armed(id, ok) {
    const turn = pending;
    if (!turn || turn.id !== id || turn.sent) return;
    turn.sent = true;
    clearTimeout(turn.timeout);
    if (document.hidden || !turn.target.isConnected || layer() !== turn.before) {
      cancel();
      return;
    }
    if (ok) {
      turn.timeout = setTimeout(cancel, 350);
      turn.observer = new MutationObserver(() => {
        const next = layer();
        if (!next || next === turn.before) return;
        turn.observer.disconnect();
        // Allow glyph conversion, layout and a browser paint before releasing LIGL.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const valid = swipe && !document.hidden && layer() === next && next.hasChildNodes();
          finish(turn, valid ? turn.direction : 'cancel');
        }));
      });
      turn.observer.observe(turn.before.parentNode, {childList: true});
    } else cancel();
    turn.target.dispatchEvent(turn.click);
  }

  window.__WB_PAPERWHITE__ = {
    supported: typeof signal === 'function',
    enabled: () => swipe,
    armed,
    toggle() {
      cancel();
      swipe = !swipe;
      try { localStorage.setItem(key, swipe ? 'on' : 'off'); } catch (_) {}
    },
    refresh() { cancel(); requestAnimationFrame(() => requestAnimationFrame(() => notify('full'))); },
    exit
  };

  function listen() {
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
    window.addEventListener('click', e => {
      if (!e.isTrusted || !swipe || e.button !== 0 || document.hidden) return;
      if (pending) {
        if (!pending.sent) armed(pending.id, false);
        else cancel();
        return;
      }
      const target = e.target;
      const before = layer();
      if (!before || !target.closest || window.getSelection().toString()) return;
      const arrow = target.closest('#readerToolBar_nextPage,#readerToolBar_prevPage');
      if (!arrow && (!target.closest('#readerContent,#readerPage') ||
          target.closest('#wb-root,#readerToolBar,#wb-native-action,button,a,input,select,textarea,[data-ignore-page-click="1"]'))) return;
      const x = e.clientX / innerWidth;
      const direction = arrow ? (arrow.id === 'readerToolBar_nextPage' ? 'next' : 'prev') :
        x < 1 / 3 ? 'prev' : x > 2 / 3 ? 'next' : null;
      if (!direction) return;

      const click = new MouseEvent('click', {
        bubbles: true, cancelable: true, view: window, detail: e.detail,
        clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY
      });
      e.preventDefault();
      e.stopImmediatePropagation();
      serial = serial % 99999999 + 1;
      const id = serial;
      pending = { id, target, before, direction, click, timeout: setTimeout(() => armed(id, false), 280) };
      signal('begin:' + id);
    }, true);
  }

  document.addEventListener('DOMContentLoaded', () => {
    // A way back even if WeRead has removed its native toolbar.
    let hold;
    const cancel = () => clearTimeout(hold);
    document.addEventListener('touchstart', e => {
      cancel();
      if (!e.isTrusted || e.touches.length !== 1) return;
      const point = e.touches[0];
      if (point.clientX < 50 && point.clientY < 50) hold = setTimeout(exit, 1800);
    }, true);
    ['touchend', 'touchmove', 'touchcancel', 'visibilitychange'].forEach(event =>
      document.addEventListener(event, cancel, true));
    if (reader) {
      installBeauty();
      listen();
    } else {
      const close = document.createElement('button');
      close.textContent = '退出';
      close.style.cssText = 'position:fixed;right:6px;top:6px;z-index:2147483647;padding:6px 12px;background:white;color:black;border:1px solid;font-size:16px';
      close.onclick = exit;
      document.body.appendChild(close);
    }
    notify('ready');
  }, { once: true });

  function installBeauty() {
    /* SHARED_READER */
  }
})();
