// ES5. The normal Kindle browser supplies touch events and does the actual paging.
(function (win, doc) {
  'use strict';
  if (win !== win.top || !doc.addEventListener || win.__WB_LOCAL_DISPLAY__) { return; }
  var script = doc.getElementById('wb-device');
  var key = script && script.getAttribute('data-session');
  if (!key) { return; }
  script.removeAttribute('data-session');
  function send(op, background) {
    try {
      var req = new win.XMLHttpRequest();
      // Wait only for the local acknowledgement, never for the page to change.
      req.open('POST', '/__wb__/display', !!background);
      req.setRequestHeader('X-WB-Session', key);
      req.setRequestHeader('X-WB-Display', op);
      req.send(null);
      if (background) { return 0; }
      if (req.status === 200) { return Number(req.responseText) || 0; }
    } catch (ignore) {}
    return 0;
  }
  var shelf = win.location.pathname === '/wrwebsimplenjlogic/shelf';
  var initialRatio = win.innerHeight / win.innerWidth;
  var mode = send('?');
  if (!mode) { return; }
  var ownWindow = mode === 4;
  if (ownWindow) { mode = 1; }
  var active = true;
  var fb = null;
  if (mode === 3) {
    // These settings apply only to direct i.MX partial refreshes. Keep the
    // browser animation preference independent when system bars are visible.
    var fbKey = 'wb_fb_turn_v1';
    fb = {
      steps: 12, delay: 10,
      select: function (steps, delay) {
        fb.steps = steps;
        fb.delay = delay || fb.delay;
        try { win.localStorage.setItem(fbKey, steps + ':' + fb.delay); } catch (ignore) {}
      }
    };
    try {
      var saved = /^(0|4|6|8|12):(5|10|20)$/.exec(win.localStorage.getItem(fbKey));
      if (saved) { fb.steps = Number(saved[1]); fb.delay = Number(saved[2]); }
    } catch (ignore) {}
  }
  var device = win.__WB_LOCAL_DISPLAY__ = kindleSwipe(win, mode === 2, true, cancel);
  var model = ownWindow && script.getAttribute('data-model');
  device.webKitModel = model;
  if (ownWindow) {
    device.families = script.getAttribute('data-families') || '';
    script.removeAttribute('data-families');
  }
  // Legacy WebKit hosts request a one-shot geometry check. Never
  // include the page URL, DOM text, font names, or account data.
  if (!shelf && mode === 1) {
    win.addEventListener('load', function () {
      if (!doc.getElementById('wb-direct-turn')) { return; }
      win.setTimeout(function () {
        var page = doc.getElementById('readerPage');
        var bar = doc.getElementById('readerToolBar');
        var action = doc.getElementById('wb-native-action');
        if (!page || !bar || !action || doc.hidden) { return; }
        var r = bar.getBoundingClientRect();
        var a = action.getBoundingClientRect();
        var sizes = [win.innerWidth, win.innerHeight, win.outerHeight, doc.documentElement.clientHeight,
          page.getBoundingClientRect().bottom, r.top, r.bottom, a.bottom, parseFloat(bar.style.paddingBottom) || 0];
        for (var i = 0; i < sizes.length; i++) { sizes[i] = Math.round(sizes[i]); }
        send('layout=' + sizes.join(','));
      }, 2400);
    }, false);
  }
  device.framebuffer = fb;
  device.controlsTurns = function () { return active && mode >= 2; };
  device.fullscreen = function () { return active; };
  if (!ownWindow) { device.toggleScreen = function () {
    cancel();
    active = active ? !send('r') : !!send('?');
  }; }
  device.refresh = function () { return device.controlsTurns() && !!send('f'); };
  device.shelf = function () { win.location.href = '/wrwebsimplenjlogic/shelf'; };
  device.exit = function () {
    cancel();
    if (!send('h')) { win.alert(ownWindow ? '请连接 USB 关闭阅读窗口。' : '无法退出，请恢复系统栏后从 KUAL 关闭代理。'); }
  };
  var reader = /^(\/wrwebsimplenjlogic|\/web|\/wrwebsimple)\/reader(\/|$)/.test(win.location.pathname);
  kindleNavigation(win, device, reader, cancel, ownWindow);
  if (reader) {
    kindlePageKeys(win, model, device.fullscreen, function (button) { button.click(); });
  }
  if (ownWindow && reader && typeof kindleTypeMetrics === 'function') {
    try { kindleTypeMetrics(win, doc, send); } catch (ignore) {}
    if (model === 'KPW1' && typeof kindleReaderPerf === 'function') {
      try { device.perf = kindleReaderPerf(win, doc, send); } catch (ignore) {}
    }
  }

  // Only correct the first short shelf after X11 has actually resized it.
  // A reload starts with the full viewport. Never reload login or a book.
  if (shelf && win.screen && initialRatio < 0.97 * win.screen.height / win.screen.width) {
    win.setTimeout(function () {
      if (!active || doc.hidden || win.location.pathname !== '/wrwebsimplenjlogic/shelf' ||
          win.innerHeight / win.innerWidth < 0.97 * win.screen.height / win.screen.width) { return; }
      try {
        if (win.sessionStorage.getItem('wb_shelf_corrected')) { return; }
        win.sessionStorage.setItem('wb_shelf_corrected', '1');
      } catch (ignore) { return; }
      win.location.reload();
    }, 100);
  }

  function turn(op) {
    if (op) { send(fb ? op + fb.steps + ':' + fb.delay : op); }
  }
  var start = null, lastTouch = 0;
  function cancel() { start = null; }
  function afterClick() { return !fb && device.timing() === 'paint'; }
  function direction(el, x, dx) {
    if (!device.controlsTurns() || !(fb ? fb.steps : device.enabled()) || doc.hidden ||
        !doc.getElementById('readerContentRenderContainer') || doc.getElementById('wb-root') &&
        doc.getElementById('wb-root').offsetHeight) { return ''; }
    var page = false;
    for (; el && el !== doc.body; el = el.parentNode) {
      if (el.id === 'readerToolBar_nextPage') { return '>'; }
      if (el.id === 'readerToolBar_prevPage') { return '<'; }
      if (/^(wb-root|wb-native-action|readerToolBar|readerCatalog)$/.test(el.id) ||
          /^(BUTTON|A|INPUT|TEXTAREA|SELECT|LABEL)$/i.test(el.tagName) ||
          (el.getAttribute && el.getAttribute('data-ignore-page-click') === '1')) { return ''; }
      if (el.id === 'readerContent' || el.id === 'readerPage') { page = true; }
    }
    if (!page || (win.getSelection && String(win.getSelection()))) { return ''; }
    if (Math.abs(dx) > 36) { return dx < 0 ? '>' : '<'; }
    return x < win.innerWidth / 3 ? '<' : x > win.innerWidth * 2 / 3 ? '>' : '';
  }
  doc.addEventListener('touchstart', function (e) {
    cancel();
    if (e.isTrusted === false || e.touches.length !== 1) { return; }
    if (afterClick() || doc.getElementById('wb-navigation')) { return; }
    var t = e.touches[0];
    start = {x: t.clientX, y: t.clientY, at: +new Date()};
  }, true);
  doc.addEventListener('touchcancel', cancel, true);
  doc.addEventListener('touchend', function (e) {
    var first = start;
    cancel();
    if (e.isTrusted === false) { return; }
    lastTouch = +new Date();
    if (afterClick()) { return; }
    if (!first || e.touches.length || !e.changedTouches.length || lastTouch - first.at > 650) { return; }
    var dx = e.changedTouches[0].clientX - first.x;
    var dy = e.changedTouches[0].clientY - first.y;
    if (Math.abs(dy) > Math.max(18, Math.abs(dx))) { return; }
    turn(direction(e.target, first.x, dx));
  }, true);
  doc.addEventListener('click', function (e) {
    if (e.isTrusted === false || e.button > 0) { return; }
    if (doc.getElementById('wb-navigation') || (!afterClick() && +new Date() - lastTouch < 700)) { return; }
    // Unlike the asynchronous Chromium bridge, synchronous local IPC arms
    // the display before this original click reaches WeRead. No replay.
    turn(direction(e.target, e.clientX, 0));
  }, true);
  function resume() {
    cancel();
    if (active && !doc.hidden) { active = !!send('?'); }
  }
  doc.addEventListener('visibilitychange', resume, false);
  win.addEventListener('focus', resume, false);
  win.addEventListener('pagehide', cancel, false);
})(window, document);
