// Installed before each navigation in this browser session only.
(() => {
  if (window !== top || location.origin !== 'https://weread.qq.com' ||
      !location.pathname.startsWith('/wrwebsimplenjlogic/')) return;

  const oasis = typeof window.wbOasisDisplay === 'function';
  const notify = oasis ? window.wbOasisDisplay : window.wbDisplay;
  // Capture the viewport seen by the document before the site's scripts run.
  notify('initial:' + innerWidth + 'x' + innerHeight);
  const reader = /^\/wrwebsimplenjlogic\/reader(\/|$)/.test(location.pathname);
  // Start transferring the book-only script while this document loads.
  // Install it once both the DOM and the script are available.
  const typesetting = reader && new Promise(resolve => {
    window.__wbBookScript = fn => {
      delete window.__wbBookScript;
      resolve(fn);
    };
    notify('load-beauty');
  });
  const signal = window.wbTurn;
  let start, pending, serial = 0;
  const device = kindleSwipe(window, typeof signal === 'function', false, cancel);
  const exit = () => notify('exit');
  const shelf = () => location.assign('/wrwebsimplenjlogic/shelf');
  const layer = () => document.getElementById('readerContentRenderContainer');

  // All browser metrics use this document's navigation start. Report only
  // durations; neither resource URLs nor rendered content cross the pipe.
  function measurePage() {
    const perf = window.performance;
    if (!perf || !perf.now) return;
    const sent = new Set();
    function mark(name, ms) {
      if (sent.has(name) || !Number.isFinite(ms) || ms < 0 || ms > 999999) return;
      sent.add(name);
      notify('perf:' + name + ':' + Math.round(ms));
    }
    function network() {
      const entry = perf.getEntriesByType && perf.getEntriesByType('navigation')[0];
      const nav = entry || perf.timing;
      if (!nav) return;
      const start = entry ? 0 : nav.navigationStart;
      for (const key of ['requestStart', 'responseStart', 'responseEnd', 'domInteractive']) {
        if (nav[key] > 0) mark(key, nav[key] - start);
      }
      mark('dnsDuration', nav.domainLookupEnd - nav.domainLookupStart);
      mark('connectDuration', nav.connectEnd - nav.connectStart);
    }
    function paints() {
      if (!perf.getEntriesByType || sent.has('firstContentfulPaint')) return;
      for (const item of perf.getEntriesByType('paint')) {
        if (item.name === 'first-paint') mark('firstPaint', item.startTime);
        if (item.name === 'first-contentful-paint') mark('firstContentfulPaint', item.startTime);
      }
    }
    // FCP can be just a loading indicator. Separately sample the first
    // visible book-sized image or laid-out text layer, without forcing a
    // synchronous layout in the page's own render handler.
    let timer, paintTimer;
    const started = perf.now();
    function content() {
      if (document.hidden) return;
      paints();
      const key = reader ? 'textVisible' : 'coverVisible';
      const elements = reader ? [layer()] : document.images;
      for (let i = 0; i < elements.length && i < 24; i++) {
        const el = elements[i];
        if (!el || (reader ? !el.firstElementChild : !el.complete || !el.naturalWidth)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 50 || rect.top >= innerHeight || rect.bottom <= 0 ||
            rect.left >= innerWidth || rect.right <= 0 || (!reader && rect.height <= rect.width)) continue;
        const style = getComputedStyle(el);
        if (style.visibility !== 'hidden' && style.opacity !== '0') {
          mark(key, perf.now());
          break;
        }
      }
      if (!sent.has(key) && perf.now() - started < 15000) timer = setTimeout(content, 200);
    }
    document.addEventListener('DOMContentLoaded', () => {
      mark('domContentLoaded', perf.now());
      network();
      requestAnimationFrame(() => requestAnimationFrame(content));
    }, { once: true });
    window.addEventListener('load', () => {
      mark('load', perf.now());
      network();
      paints();
      if (!sent.has('firstContentfulPaint')) paintTimer = setTimeout(paints, 1500);
    }, { once: true });
    window.addEventListener('pagehide', () => {
      clearTimeout(timer);
      clearTimeout(paintTimer);
    }, { once: true });
  }
  try { measurePage(); } catch (_) { /* Metrics must never block navigation. */ }

  function finish(turn, action) {
    if (pending !== turn) return;
    pending = null;
    clearTimeout(turn.timeout);
    signal(action + ':' + turn.id);
  }
  function cancel() {
    start = null;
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
    // The helper already has the old pixels. WeRead can update a DOM
    // layer in place, so the helper also verifies the resulting frame.
    try { turn.target.dispatchEvent(turn.click); }
    finally { finish(turn, ok && !document.hidden ? turn.direction : 'cancel'); }
  }

  window.__WB_PAPERWHITE__ = Object.assign(device, {
    armed,
    refresh() { cancel(); requestAnimationFrame(() => requestAnimationFrame(() => notify('full'))); },
    shelf, exit
  });

  const arrowButton = el => el.closest('#readerToolBar_nextPage,#readerToolBar_prevPage');
  function directionFor(arrow, x, dx) {
    if (arrow) return arrow.id === 'readerToolBar_nextPage' ? 'next' : 'prev';
    if (Math.abs(dx) > 36) return dx < 0 ? 'next' : 'prev';
    return x < innerWidth / 3 ? 'prev' : x > innerWidth * 2 / 3 ? 'next' : null;
  }

  // 0.2.0 arms the next draw at touchend. Leave the original click intact.
  function touchStart(e) {
    start = null;
    if (document.getElementById('wb-navigation') || device.timing() !== 'touch' || !device.enabled() || !e.isTrusted || e.touches.length !== 1 ||
        document.hidden || !layer() || !e.target.closest) return;
    if (!arrowButton(e.target) && e.target.closest('#wb-root,#readerToolBar,#wb-native-action,button,a,input,select,textarea')) return;
    const touch = e.touches[0];
    start = { x: touch.clientX, y: touch.clientY, at: performance.now() };
  }
  function touchEnd(e) {
    const from = start;
    start = null;
    if (!from || device.timing() !== 'touch' || !device.enabled() || !e.isTrusted || document.hidden ||
        e.touches.length || performance.now() - from.at > 650) return;
    const dx = e.changedTouches[0].clientX - from.x;
    const dy = e.changedTouches[0].clientY - from.y;
    if (Math.abs(dy) > Math.max(18, Math.abs(dx))) return;
    const direction = directionFor(arrowButton(e.target), from.x, dx);
    if (direction) signal('touch-' + direction);
  }

  function queueClick(target, before, direction, click) {
    serial = serial % 99999999 + 1;
    const id = serial;
    pending = { id, target, before, direction, click, timeout: setTimeout(() => armed(id, false), 280) };
    signal('begin:' + id);
  }

  function listen() {
    if (oasis) {
      // A key has no touchend. Capture the old page before dispatching the
      // site's button, even when touch animation is set to "on release".
      kindlePageKeys(window, 'KO3', () => true, (button, next) => {
        if (pending) armed(pending.id, false);
        if (!device.enabled()) return button.click();
        queueClick(button, layer(), next ? 'next' : 'prev',
          new MouseEvent('click', {bubbles: true, cancelable: true, view: window}));
      });
    }
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
    document.addEventListener('touchstart', touchStart, true);
    document.addEventListener('touchcancel', () => { start = null; }, true);
    document.addEventListener('touchend', touchEnd, true);
    window.addEventListener('click', e => {
      if (device.timing() !== 'paint' || !e.isTrusted || !device.enabled() || e.button !== 0 || document.hidden) return;
      if (pending) {
        if (!pending.sent) armed(pending.id, false);
        else cancel();
        return;
      }
      const target = e.target;
      const before = layer();
      if (!before || !target.closest || window.getSelection().toString()) return;
      const arrow = arrowButton(target);
      if (!arrow && (!target.closest('#readerContent,#readerPage') ||
          target.closest('#wb-root,#readerToolBar,#wb-native-action,button,a,input,select,textarea,[data-ignore-page-click="1"]'))) return;
      const direction = directionFor(arrow, e.clientX, 0);
      if (!direction) return;

      const click = new MouseEvent('click', {
        bubbles: true, cancelable: true, view: window, detail: e.detail,
        clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY
      });
      e.preventDefault();
      e.stopImmediatePropagation();
      queueClick(target, before, direction, click);
    }, true);
  }

  async function onDocumentReady() {
    kindleNavigation(window, device, reader, cancel);
    const viewport = () => notify('viewport:' + innerWidth + 'x' + innerHeight);
    viewport();
    window.addEventListener('resize', viewport);
    if (reader) {
      notify('reader-script');
      try { (await typesetting)(); }
      catch (_) { notify('layout-error'); return; }
      listen();
      // A deferred toolbar can appear after DOMContentLoaded. A script
      // download or the presence of a book page alone is not readiness.
      let attempts = 0;
      function checkAction() {
        const action = document.getElementById('wb-native-action');
        if (action && typeof action.onclick === 'function' && action.offsetWidth && action.offsetHeight) {
          notify('ready');
        } else if (++attempts < 80) {
          setTimeout(checkAction, 250);
        } else {
          notify('layout-error');
        }
      }
      checkAction();
    } else {
      notify('ready');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDocumentReady, { once: true });
  } else onDocumentReady();

})();
