// Observe the site's own coordinates. Never call fonts.load or change a
// measured node from diagnostics. All wire fields are integers.
function kindleTypeMetrics(win, doc, send) {
  'use strict';
  var start = +new Date(), attached = false, reports = 0, batches = 0;
  var widths = {}, saved = 0, pending, previous = '';
  var quotes = ['\u2018', '\u2019'];
  function px(value) {
    var n = parseFloat(value);
    return isFinite(n) && Math.abs(n) <= 4096 ? Math.round(n * 100) : -999999;
  }
  function family(name) {
    var first = (name || '').split(',')[0].replace(/['"\s]/g, '').toLowerCase();
    if (first === 'fzys') { return 1; }
    if (first === 'stsong' || first === 'stbshusong') { return 2; }
    if (first === 'myingheis' || first === 'stheiti') { return 3; }
    if (/^wbink\d+$/.test(first)) { return 4; }
    if (first === 'pingfangsc' || first === 'sans-serif') { return 5; }
    return 6;
  }
  function measure(node, measured) {
    var sample = [0, -999999, -999999, px(measured), -999999, -999999, -999999, -999999];
    if (!node) { return sample; }
    var style = win.getComputedStyle(node, null);
    var box = node.getBoundingClientRect();
    sample[0] = family(style.fontFamily);
    if (node.firstChild && node.firstChild.nodeType === 1 && node.firstChild.getAttribute('data-wb-measure') === '1') {
      sample[0] = family(win.getComputedStyle(node.firstChild, null).fontFamily);
    }
    sample[1] = px(style.fontSize);
    sample[2] = px(style.textIndent);
    sample[4] = px(box.right - box.left);
    sample[7] = px(node.scrollWidth);
    // A Range describes the text advance, not the ink outline. The element
    // itself can have a narrower fixed width. Some old WebKits omit Range geometry.
    try {
      var range = doc.createRange();
      range.selectNodeContents(node);
      var r = range.getBoundingClientRect ? range.getBoundingClientRect() : range.getClientRects()[0];
      if (r) {
        sample[5] = px(r.right - r.left);
        sample[6] = px(r.left - box.left);
      }
      if (range.detach) { range.detach(); }
    } catch (ignore) {}
    return sample;
  }
  function report(phase, pair) {
    if (reports >= 40 || doc.hidden) { return; }
    var api = win.__WB_KINDLE_BEAUTY__;
    var state = api && api.getState(), cfg = state && state.cfg;
    var data = [attached ? 1 : 0, cfg ? +!!cfg.enabled : 2, cfg ? +!!cfg.inkIndent : 2,
      state && state.panelOpen ? 1 : 0, doc.fonts ? (doc.fonts.status === 'loading' ? 1 : 2) : 0];
    for (var i = 0; i < 2; i++) { data = data.concat(pair[i] || measure(null)); }
    var row = data.join(',');
    if (phase === 3 && previous === row) { return; }
    if (phase !== 1) { previous = row; }
    reports++;
    var elapsed = Math.max(0, Math.min(86400000, +new Date() - start));
    send('type=' + [start % 1000000000, elapsed, phase].join(',') + ',' + row, true);
  }
  function paint(phase) {
    try {
      var root = doc.getElementById('readerContentRenderContainer');
      if (!root || doc.hidden || reports >= 40) { return; }
      var nodes = root.querySelectorAll('.wr_abs'), pair = [];
      for (var i = 0; i < nodes.length && i < 2048; i++) {
        var n = nodes[i], k = quotes.indexOf(n.textContent);
        if (k < 0 || pair[k] || !n.offsetHeight) { continue; }
        pair[k] = measure(n, widths['w' + n.getAttribute('wid')]);
        if (pair[0] && pair[1]) { break; }
      }
      report(phase, pair);
    } catch (ignore) {}
  }
  function schedule() {
    win.clearTimeout(pending);
    pending = win.setTimeout(function () { paint(2); }, 100);
  }
  function collected(root, result) {
    if (!root || !result || !result.content || reports >= 40) { return; }
    var pair = [], list = result.content;
    for (var i = 0; i < list.length && saved < 256; i++) {
      var item = list[i], k = quotes.indexOf(item.text);
      if (k < 0 || !item.rect) { continue; }
      // Match the same position across the paragraph and the later page
      // replacement. The transient ID and source offset stay in this closure.
      widths['w' + item.id] = item.rect.w;
      saved++;
      if (pair[k]) { continue; }
      var node = null;
      if (/^[0-9]{1,10}$/.test(String(item._offset))) {
        node = root.querySelector('[wid="0"][wco="' + item._offset + '"]');
        if (node && node.textContent !== quotes[k]) { node = null; }
      }
      pair[k] = measure(node, item.rect.w);
    }
    // A long chapter can be collected in many batches. Do not send one
    // request per batch without quotes.
    if (batches++ === 0 || pair[0] || pair[1]) { report(1, pair); }
    schedule();
  }
  function attach() {
    if (attached || typeof win.k_collect !== 'function') { return; }
    var original = win.k_collect;
    win.k_collect = function () {
      var root = arguments[0];
      var collect = function () {
        var result = original.apply(this, arguments);
        try { collected(root, result); } catch (ignore) {}
        return result;
      };
      if (typeof kindleQuoteMeasure === 'function') {
        return kindleQuoteMeasure(doc, root, collect, this, arguments);
      }
      return collect.apply(this, arguments);
    };
    attached = true;
  }
  attach();
  doc.addEventListener('DOMContentLoaded', attach, true);
  win.addEventListener('load', function () {
    attach();
    report(0, []);
    var times = [500, 2200, 5200, 9000, 14000, 24000];
    for (var i = 0; i < times.length; i++) {
      win.setTimeout(function () { paint(3); }, times[i]);
    }
    win.setTimeout(function () { paint(4); }, 16000);
  }, true);
  // Capture also runs when the panel stops propagation. Wait for preview,
  // disable or a page swap, then resample after a slow extension font.
  var later;
  win.addEventListener('click', function () {
    schedule();
    win.clearTimeout(later);
    later = win.setTimeout(function () { paint(4); }, 9000);
  }, true);
  if (doc.fonts && doc.fonts.addEventListener) {
    doc.fonts.addEventListener('loadingdone', schedule, false);
  }
}

// KPW1 has no FontFaceSet or reliable paint event. Observe fixed text
// widths and the first layout of the new page. Never replay a tap.
function kindleReaderPerf(win, doc, send) {
  'use strict';
  var id = +new Date() % 1000000000, seq = 0, generation = 0;
  var active = null, kind = 0, mapped = 0, pending = 0, matched = 0;
  function layer() { return doc.getElementById('readerContentRenderContainer'); }
  function panel() {
    var api = win.__WB_KINDLE_BEAUTY__;
    return api && api.getState().panelOpen ? 1 : 0;
  }
  function log(phase, start, count, narrow, wide) {
    if (seq >= 100 || doc.hidden) { return; }
    var ms = Math.min(60000, Math.max(0, +new Date() - start));
    send('perf=' + [id, ++seq, phase, kind, panel(), ms, mapped, count, narrow, wide, matched].join(','), true);
  }
  function font(face, index) {
    if (active === face || seq >= 100) { return; }
    active = face;
    kind = !face ? 0 : face.cached ? 4 : face.personal ? 2 : face.system ? 1 : 3;
    mapped = 0;
    matched = 0;
    var token = ++generation, start = +new Date();
    log(0, start, 0, 0, 0);
    if (kind < 2) { return; }
    // WenKai Regular 1.530 has advances 263 and 880 at 1000 units/em.
    // Allow integer rounding on WebKit. Widths indicate a match, not ink.
    var family = face.system ? face.css : 'WBInk' + index + ', sans-serif';
    function probe() {
      if (token !== generation || doc.hidden || !doc.body || seq >= 100) { return; }
      var el = doc.createElement('span'), a, b;
      try {
        el.style.cssText = 'position:absolute;top:0;left:0;visibility:hidden;white-space:nowrap;' +
          'width:auto;font:normal 100px/1 ' + family + ' !important;letter-spacing:0!important;';
        el.textContent = 'iii';
        doc.body.appendChild(el);
        a = el.offsetWidth;
        el.textContent = 'WWW';
        b = el.offsetWidth;
      } finally {
        if (el.parentNode) { el.parentNode.removeChild(el); }
      }
      if (Math.abs(a - 79) <= 2 && Math.abs(b - 264) <= 2) {
        matched = 1;
        log(1, start, 0, a, b);
      } else if (+new Date() - start >= (kind === 3 ? 10000 : 1500)) {
        log(2, start, 0, a, b);
      } else {
        win.setTimeout(probe, +new Date() - start < 1000 ? 100 : 400);
      }
    }
    win.setTimeout(probe, 0);
  }
  win.addEventListener('click', function (e) {
    if (doc.hidden || seq >= 100 || panel() || e.button > 0) { return; }
    var before = layer(), el = e.target;
    if (!before) { return; }
    for (; el && el !== doc.body; el = el.parentNode) {
      if (/^readerToolBar_(next|prev)Page$/.test(el.id)) { break; }
      if (el.id === 'readerPage' || el.id === 'readerContent') {
        if (e.clientX >= win.innerWidth / 3 && e.clientX <= win.innerWidth * 2 / 3) { return; }
        break;
      }
      if (/^(wb-root|wb-native-action|readerToolBar|readerCatalog|wb-navigation)$/.test(el.id)) { return; }
    }
    if (!el || el === doc.body) { return; }
    var start = +new Date(), token = ++pending, version = generation, last = before.lastChild;
    mapped = 0;
    function check() {
      if (token !== pending || version !== generation || doc.hidden || panel()) { return; }
      var next = layer();
      if (next && (next !== before || next.lastChild !== last) &&
          next.querySelector('.wr_abs') && next.offsetHeight) {
        log(3, start, next.querySelectorAll('.wr_abs').length, 0, 0);
      } else if (+new Date() - start < 3000) {
        win.setTimeout(check, 25);
      } else {
        log(4, start, 0, 0, 0);
      }
    }
    win.setTimeout(check, 0);
  }, true);
  return {font:font, mapped:function (ms) { mapped += Math.max(0, ms); }};
}
