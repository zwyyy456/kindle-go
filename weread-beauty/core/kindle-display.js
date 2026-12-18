// ES5. The normal Kindle browser supplies touch events and does the actual paging.
(function (win, doc) {
  'use strict';
  if (win !== win.top || !doc.addEventListener || win.__WB_LOCAL_DISPLAY__) { return; }
  var script = doc.getElementById('wb-device');
  var key = script && script.getAttribute('data-session');
  if (!key) { return; }
  script.removeAttribute('data-session');
  function send(op) {
    try {
      var req = new win.XMLHttpRequest();
      // Wait only for the local acknowledgement, never for the page to change.
      req.open('POST', '/__wb__/display', false);
      req.setRequestHeader('X-WB-Session', key);
      req.setRequestHeader('X-WB-Display', op);
      req.send(null);
      if (req.status === 200) { return Number(req.responseText) || 0; }
    } catch (ignore) {}
    return 0;
  }
  function hardwareEnabled() {
    try { return win.localStorage.getItem('wb_paperwhite_swipe_v1') !== 'off'; }
    catch (ignore) { return true; }
  }
  var mode = send('?');
  if (!mode) { return; }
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
  var device = win.__WB_LOCAL_DISPLAY__ = {
    supported: mode === 2,
    framebuffer: fb,
    controlsTurns: function () { return active && mode >= 2; },
    swipe: hardwareEnabled(),
    fullscreen: function () { return active; },
    toggleScreen: function () {
      if (active) { active = !send('r'); }
      else { active = !!send('?'); }
    },
    toggleSwipe: function () {
      device.swipe = !device.swipe;
      try { win.localStorage.setItem('wb_paperwhite_swipe_v1', device.swipe ? 'on' : 'off'); }
      catch (ignore) {}
    },
    refresh: function () { return device.controlsTurns() && !!send('f'); }
  };

  function turn(op) {
    if (op) { send(fb ? op + fb.steps + ':' + fb.delay : op); }
  }
  var start = null, hold = null, lastTouch = 0, held = false;
  function cancel() {
    if (hold !== null) { win.clearTimeout(hold); hold = null; }
    start = null;
  }
  function direction(el, x, dx) {
    if (!device.controlsTurns() || !(fb ? fb.steps : device.swipe) || doc.hidden ||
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
    held = false;
    var t = e.touches[0];
    start = {x: t.clientX, y: t.clientY, at: +new Date()};
    if (start.x < 55 && start.y < 55) {
      hold = win.setTimeout(function () { cancel(); held = true; device.toggleScreen(); }, 1200);
    }
  }, true);
  doc.addEventListener('touchmove', function (e) {
    var t = e.touches[0];
    if (start && t && (Math.abs(t.clientX - start.x) > 15 || Math.abs(t.clientY - start.y) > 15)) {
      win.clearTimeout(hold); hold = null;
    }
  }, true);
  doc.addEventListener('touchcancel', cancel, true);
  doc.addEventListener('touchend', function (e) {
    var first = start;
    cancel();
    if (e.isTrusted === false) { return; }
    lastTouch = +new Date();
    if (held) { if (e.cancelable) { e.preventDefault(); } return; }
    if (!first || e.touches.length || !e.changedTouches.length || lastTouch - first.at > 650) { return; }
    var dx = e.changedTouches[0].clientX - first.x;
    var dy = e.changedTouches[0].clientY - first.y;
    if (Math.abs(dy) > Math.max(18, Math.abs(dx))) { return; }
    turn(direction(e.target, first.x, dx));
  }, true);
  doc.addEventListener('click', function (e) {
    if (e.isTrusted === false || e.button > 0) { return; }
    if (+new Date() - lastTouch < 700) {
      if (held) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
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
