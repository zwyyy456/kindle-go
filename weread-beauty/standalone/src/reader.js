// Installed before each navigation in this browser session only.
(() => {
  if (window !== top || location.origin !== 'https://weread.qq.com' ||
      !location.pathname.startsWith('/wrwebsimplenjlogic/')) return;

  const notify = window.wbDisplay;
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
  const key = 'wb_paperwhite_swipe_v1';
  const timingKey = 'wb_paperwhite_swipe_timing_v1';
  const signal = window.wbTurn;
  const checkPaintOnDevice = /* X11_PAINT */ false;
  let swipe = false, timing = 'touch', start, pending, serial = 0;
  try {
    swipe = typeof signal === 'function' && localStorage.getItem(key) === 'on';
    if (localStorage.getItem(timingKey) === 'paint') timing = 'paint';
  } catch (_) {}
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
    if (turn.observer) turn.observer.disconnect();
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
    if (ok && checkPaintOnDevice) {
      // The X11 helper already has the old frame and is holding the panel.
      // WeRead may update the current DOM layer in place. Hand off the
      // direction immediately and let the helper verify the new pixels.
      try { turn.target.dispatchEvent(turn.click); }
      finally { finish(turn, document.hidden ? 'cancel' : turn.direction); }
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
    timing: () => timing,
    setTiming(value) {
      if (value === timing || (value !== 'touch' && value !== 'paint')) return;
      cancel();
      timing = value;
      try { localStorage.setItem(timingKey, timing); } catch (_) {}
    },
    armed,
    toggle() {
      cancel();
      swipe = !swipe;
      try { localStorage.setItem(key, swipe ? 'on' : 'off'); } catch (_) {}
    },
    refresh() { cancel(); requestAnimationFrame(() => requestAnimationFrame(() => notify('full'))); },
    shelf, exit
  };

  const arrowButton = el => el.closest('#readerToolBar_nextPage,#readerToolBar_prevPage');
  function directionFor(arrow, x, dx) {
    if (arrow) return arrow.id === 'readerToolBar_nextPage' ? 'next' : 'prev';
    if (Math.abs(dx) > 36) return dx < 0 ? 'next' : 'prev';
    return x < innerWidth / 3 ? 'prev' : x > innerWidth * 2 / 3 ? 'next' : null;
  }

  // 0.2.0 arms the next draw at touchend. Leave the original click intact.
  function touchStart(e) {
    start = null;
    if (document.getElementById('wb-navigation') || timing !== 'touch' || !swipe || !e.isTrusted || e.touches.length !== 1 ||
        document.hidden || !layer() || !e.target.closest) return;
    if (!arrowButton(e.target) && e.target.closest('#wb-root,#readerToolBar,#wb-native-action,button,a,input,select,textarea')) return;
    const touch = e.touches[0];
    start = { x: touch.clientX, y: touch.clientY, at: performance.now() };
  }
  function touchEnd(e) {
    const from = start;
    start = null;
    if (!from || timing !== 'touch' || !swipe || !e.isTrusted || document.hidden ||
        e.touches.length || performance.now() - from.at > 650) return;
    const dx = e.changedTouches[0].clientX - from.x;
    const dy = e.changedTouches[0].clientY - from.y;
    if (Math.abs(dy) > Math.max(18, Math.abs(dx))) return;
    const direction = directionFor(arrowButton(e.target), from.x, dx);
    if (direction) signal('touch-' + direction);
  }

  function listen() {
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
    document.addEventListener('touchstart', touchStart, true);
    document.addEventListener('touchcancel', () => { start = null; }, true);
    document.addEventListener('touchend', touchEnd, true);
    window.addEventListener('click', e => {
      if (timing !== 'paint' || !e.isTrusted || !swipe || e.button !== 0 || document.hidden) return;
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
      serial = serial % 99999999 + 1;
      const id = serial;
      pending = { id, target, before, direction, click, timeout: setTimeout(() => armed(id, false), 280) };
      signal('begin:' + id);
    }, true);
  }

  function navigation() {
    // Leave the full viewport to WeRead. Holding the corner only opens
    // the menu, never exits a book or changes pages.
    let timer, point, menu, outside;
    function cancelHold() {
      clearTimeout(timer);
      point = null;
    }
    function dismiss() {
      menu.remove();
      menu = null;
    }
    function show() {
      cancelHold();
      cancel();
      menu = document.createElement('div');
      menu.id = 'wb-navigation';
      menu.setAttribute('role', 'dialog');
      menu.setAttribute('aria-label', '阅读导航');
      menu.style.cssText = 'position:fixed;bottom:0;left:0;right:0;display:flex;padding:12px;background:white;border-top:2px solid black;z-index:2147483647';
      function button(text, action) {
        const el = document.createElement('button');
        el.style.cssText = 'flex:1;margin:4px;padding:12px 0;font:bold 18px sans-serif;border:1px solid black;background:white;color:black';
        el.textContent = text;
        el.onclick = action;
        menu.appendChild(el);
      }
      button('收起', dismiss);
      if (reader) button('回书架', shelf);
      button('退出到 Kindle', exit);
      document.body.appendChild(menu);
    }
    window.addEventListener('touchstart', e => {
      cancelHold();
      outside = menu && !menu.contains(e.target);
      if (outside) e.stopImmediatePropagation();
      if (menu || !e.isTrusted || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX >= 50 || t.clientY >= 50) return;
      point = t;
      timer = setTimeout(show, 1200);
    }, true);
    window.addEventListener('touchmove', e => {
      const t = e.touches[0];
      if (!t || (point && Math.hypot(t.clientX - point.clientX, t.clientY - point.clientY) > 10)) cancelHold();
    }, true);
    window.addEventListener('touchend', e => {
      cancelHold();
      if (menu && !menu.contains(e.target)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (outside) dismiss();
      }
    }, { capture: true, passive: false });
    window.addEventListener('contextmenu', e => {
      if (point || menu) e.preventDefault();
    }, true);
    window.addEventListener('click', e => {
      if (!menu) return;
      if (!menu.contains(e.target)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        dismiss();
      }
    }, true);
    window.addEventListener('touchcancel', cancelHold, true);
    document.addEventListener('visibilitychange', cancelHold);
  }

  async function onDocumentReady() {
    navigation();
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
