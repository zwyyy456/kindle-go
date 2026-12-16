// Installed before each navigation in this browser session only.
(() => {
  if (window !== top || location.origin !== 'https://weread.qq.com' ||
      !location.pathname.startsWith('/wrwebsimplenjlogic/')) return;

  const notify = window.wbDisplay;
  const reader = /^\/wrwebsimplenjlogic\/reader(\/|$)/.test(location.pathname);
  const key = 'wb_paperwhite_swipe_v1';
  let swipe = false;
  try { swipe = localStorage.getItem(key) === 'on'; } catch (_) {}
  const exit = () => notify('exit');
  window.__WB_PAPERWHITE__ = {
    enabled: () => swipe,
    toggle() {
      swipe = !swipe;
      try { localStorage.setItem(key, swipe ? 'on' : 'off'); } catch (_) {}
    },
    refresh() { requestAnimationFrame(() => requestAnimationFrame(() => notify('full'))); },
    exit
  };

  // LIGL needs to be armed BEFORE the browser paints. Do not intercept
  // touches, forward synthetic input, or request another refresh after paint.
  function listen() {
    let start;
    const button = el => el.closest('#readerToolBar_nextPage,#readerToolBar_prevPage');
    document.addEventListener('touchstart', e => {
      start = null;
      if (!e.isTrusted || !swipe || e.touches.length !== 1 || document.hidden ||
          !document.getElementById('readerContentRenderContainer')) return;
      if (!button(e.target) && e.target.closest('#wb-root,#readerToolBar,#wb-native-action,button,a,input,select,textarea')) return;
      const touch = e.touches[0];
      start = { x: touch.clientX, y: touch.clientY, at: performance.now() };
    }, true);
    document.addEventListener('touchcancel', () => { start = null; }, true);
    document.addEventListener('touchend', e => {
      const from = start;
      start = null;
      if (!from || !swipe || !e.isTrusted || document.hidden || e.touches.length ||
          performance.now() - from.at > 650) return;
      const dx = e.changedTouches[0].clientX - from.x;
      const dy = e.changedTouches[0].clientY - from.y;
      if (Math.abs(dy) > Math.max(18, Math.abs(dx))) return;
      const arrow = button(e.target);
      const x = from.x / innerWidth;
      const direction = arrow ? (arrow.id === 'readerToolBar_nextPage' ? 'next' : 'prev') :
        Math.abs(dx) > 36 ? (dx < 0 ? 'next' : 'prev') :
        x < 1 / 3 ? 'prev' : x > 2 / 3 ? 'next' : null;
      if (direction) notify(direction);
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
