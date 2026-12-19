// Both browser adapters include this file in their private scope. Keep ES5
// syntax and DOM APIs for the pre-Chromium Kindle browser.
function kindleSwipe(win, supported, defaultOn, cancel) {
  var key = 'wb_paperwhite_swipe_v1', timingKey = 'wb_paperwhite_swipe_timing_v1';
  var enabled = defaultOn, timing = 'touch';
  try {
    var saved = win.localStorage.getItem(key);
    if (saved === 'on' || saved === 'off') { enabled = saved === 'on'; }
    if (win.localStorage.getItem(timingKey) === 'paint') { timing = 'paint'; }
  } catch (ignore) {}
  return {
    supported: supported,
    enabled: function () { return supported && enabled; },
    timing: function () { return timing; },
    toggle: function () {
      cancel();
      enabled = !enabled;
      try { win.localStorage.setItem(key, enabled ? 'on' : 'off'); } catch (ignore) {}
    },
    setTiming: function (value) {
      if (value === timing || (value !== 'touch' && value !== 'paint')) { return; }
      cancel();
      timing = value;
      try { win.localStorage.setItem(timingKey, timing); } catch (ignore) {}
    }
  };
}

function kindlePageKeys(win, model, active, turn) {
  var doc = win.document;
  // Only handle page keys delivered to our foreground WebView. On Oasis
  // the upper key (PageUp) advances, the opposite of Voyage.
  if (model === 'KV' || model === 'KO2' || model === 'KO3') {
    win.addEventListener('keydown', function (e) {
      var code = e.keyCode || e.which;
      if ((code !== 33 && code !== 34) || e.defaultPrevented || e.isTrusted === false ||
          e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !active() || doc.hidden) { return; }
      var target = e.target || {};
      var panel = doc.getElementById('wb-root');
      var catalog = doc.getElementById('readerCatalog');
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/i.test(target.tagName) ||
          doc.getElementById('wb-navigation') || (panel && panel.offsetHeight) ||
          (catalog && catalog.offsetHeight) || !doc.getElementById('readerContentRenderContainer')) { return; }
      var next = model === 'KV' ? code === 34 : code === 33;
      var button = doc.getElementById(next ? 'readerToolBar_nextPage' : 'readerToolBar_prevPage');
      if (!button || !button.click || button.disabled) { return; }
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) { turn(button, next); }
    }, true);
  }
}

function kindleNavigation(win, device, reader, cancel, mouseHold) {
  var doc = win.document, timer, point, menu, outside;
  function cancelHold() {
    win.clearTimeout(timer);
    point = null;
  }
  function dismiss() {
    doc.body.removeChild(menu);
    menu = null;
  }
  function show() {
    cancelHold();
    if (!doc.body) { return; }
    cancel();
    menu = doc.createElement('div');
    menu.id = 'wb-navigation';
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', '阅读导航');
    menu.style.cssText = 'position:fixed;display:table;table-layout:fixed;width:100%;bottom:0;left:0;background:white;border-top:2px solid black;z-index:2147483647';
    function button(text, action) {
      var cell = doc.createElement('div'), el = doc.createElement('button');
      cell.style.cssText = 'display:table-cell;padding:8px 3px;vertical-align:middle';
      el.style.cssText = 'width:100%;padding:12px 0;font:bold 16px sans-serif;background:white;color:black;border:1px solid black';
      el.textContent = text;
      el.onclick = action;
      cell.appendChild(el);
      menu.appendChild(cell);
    }
    button('收起', dismiss);
    if (reader) { button('回书架', device.shelf); }
    if (device.toggleScreen) {
      button(device.fullscreen() ? '退出全屏' : '全屏', function () { dismiss(); device.toggleScreen(); });
    }
    button('退出到 Kindle', device.exit);
    doc.body.appendChild(menu);
  }
  function block(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  // Plain GTK can deliver touchscreen presses as mouse events only.
  if (mouseHold) {
    win.addEventListener('mousedown', function (e) {
      if (point || menu || e.isTrusted === false || e.button !== 0 || e.clientX >= 50 || e.clientY >= 50) { return; }
      point = e;
      timer = win.setTimeout(show, 1200);
    }, true);
    win.addEventListener('mousemove', function (e) {
      if (point && (Math.abs(e.clientX - point.clientX) > 10 || Math.abs(e.clientY - point.clientY) > 10)) { cancelHold(); }
    }, true);
    win.addEventListener('mouseup', cancelHold, true);
    win.addEventListener('blur', cancelHold, true);
  }
  win.addEventListener('touchstart', function (e) {
    cancelHold();
    outside = menu && !menu.contains(e.target);
    if (outside) { e.stopImmediatePropagation(); }
    if (menu || e.isTrusted === false || e.touches.length !== 1) { return; }
    var t = e.touches[0];
    if (t.clientX >= 50 || t.clientY >= 50) { return; }
    point = t;
    timer = win.setTimeout(show, 1200);
  }, true);
  win.addEventListener('touchmove', function (e) {
    if (!point) { return; }
    var t = e.touches[0];
    if (!t || Math.abs(t.clientX - point.clientX) > 10 || Math.abs(t.clientY - point.clientY) > 10) { cancelHold(); }
  }, true);
  win.addEventListener('touchend', function (e) {
    cancelHold();
    if (menu && !menu.contains(e.target)) {
      block(e);
      if (outside) { dismiss(); }
    }
  }, true);
  win.addEventListener('contextmenu', function (e) {
    if (point || menu) { e.preventDefault(); }
  }, true);
  win.addEventListener('click', function (e) {
    if (menu && !menu.contains(e.target)) { block(e); dismiss(); }
  }, true);
  win.addEventListener('touchcancel', cancelHold, true);
  doc.addEventListener('visibilitychange', cancelHold, true);
  win.addEventListener('pagehide', cancelHold, true);
}
