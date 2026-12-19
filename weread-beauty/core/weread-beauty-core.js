/*
 * Kindle WeRead Beauty - Shared Core Engine (Strict ES5)
 * Compatible with legacy Kindle WebKit (KPW1 / Kindle 7 / KPW2-3, FW 5.4-5.15)
 * and modern Kindle Silk/Chromium browsers (KPW5 / Scribe, FW 5.16+).
 *
 * Supports:
 *   1. WeRead E-Ink / HTML DOM edition (wrwebsimplenjlogic / ink.weread.qq.com)
 *      - Full typography control, system fonts with sample preview,
 *        line-aware pagination, tap zones, chapter progress, next-chapter prefetch,
 *        periodic hardware/flash full refresh, persistent settings.
 *   2. WeRead Desktop Canvas edition (weread.qq.com/web/reader/...)
 *      - High-contrast white e-ink cleanup, chrome hiding, tap-zone page turn,
 *        periodic full-refresh flash, one-tap switch to E-Ink edition.
 */
(function (win, doc) {
  'use strict';

  var INSTANCE_KEY = '__WB_KINDLE_BEAUTY__';
  if (win[INSTANCE_KEY] && win[INSTANCE_KEY].togglePanel) {
    win[INSTANCE_KEY].togglePanel();
    return;
  }

  var VERSION = '1.0.0';
  var STORAGE_KEY = 'wb_kindle_cfg_v1';
  var BOOK_POS_KEY = 'wb_kindle_pos_v1';
  var paperwhite = win.__WB_PAPERWHITE__;
  var localDisplay = win.__WB_LOCAL_DISPLAY__;
  var directTurn = !!doc.getElementById('wb-direct-turn');
  var perf = directTurn && localDisplay && localDisplay.perf;
  var SAMPLE_TEXT = '\u6625\u98ce\u660e\u6708\uff0c\u5c71\u6c34\u4eba\u5bb6\u3002';
  var SAMPLE_SHORT = '\u6625\u98ce\u660e\u6708';

  var DEFAULT_CFG = {
    enabled: true,
    fontId: 'original',
    fontName: '\u539f\u7248\u5b57\u4f53',
    fontSize: 16,          // 12 - 28 pt
    bold: false,
    inkWeight: 0,          // 0 - 5 steps of 0.2 CSS px
    inkLine: 15,           // tenths of an em
    inkParagraph: 10,      // tenths of an em, site default 1em
    inkIndent: false,      // leave the original paragraph layout by default
    inkMargin: 10,         // shared by text bounds and native page breaks, pt
    lineSpacing: 14,       // 0 - 30  -> line-height = 1.20 + val * 0.05
    paraSpacing: 6,        // 0 - 30  -> margin-bottom = val * 2 pt
    indent: true,          // first-line 2em indent
    removeBlank: false,    // collapse empty paragraphs / extra <br>
    marginX: 8,            // 4 - 32 pt
    marginY: 6,            // 2 - 24 pt
    hideUnderline: true,   // hide community underlines / highlights
    refreshEvery: 5,       // 0 - 20 pages (0 = off, 1 = every page)
    prefetchNext: true
  };

  var SYSTEM_FONTS = [
    { id: 'original', name: '\u539f\u7248\u5b57\u4f53', css: '' },
    { id: 'sys-song', name: '\u5b8b\u4f53 (Songti)', css: '"STSong", "Songti SC", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif' },
    { id: 'sys-hei', name: '\u9ed1\u4f53 (Heiti)', css: '"STHeiti", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif' },
    { id: 'sys-kai', name: '\u6977\u4f53 (Kaiti)', css: '"STKai", "STKaiti", "Kaiti SC", "KaiTi", "BiauKai", "LXGW WenKai", serif' },
    { id: 'sys-yuan', name: '\u5706\u4f53 (Yuanti)', css: '"STYuanti", "Yuanti SC", "YouYuan", "Hiragino Maru Gothic ProN", sans-serif' }
  ];

  var state = {
    cfg: cloneObj(DEFAULT_CFG),
    mode: 'other', // 'native' | 'dom' | 'canvas' | 'login' | 'shelf' | 'other'
    fonts: SYSTEM_FONTS.slice(0),
    panelOpen: false,
    panelView: 'main', // 'main' | 'margin' | 'fonts'
    contentEl: null,
    keepPageFont: false,
    restoredFonts: [],
    contentWrapperEl: null,
    originalParent: null,
    originalNextSibling: null,
    viewportEl: null,
    stageEl: null,
    footerEl: null,
    pages: [0],
    pageHeights: [0],
    pageIndex: 0,
    turnCount: 0,
    lastUrl: win.location.href,
    lastTextSig: '',
    prefetchedUrl: '',
    chapterCur: 0,
    chapterTotal: 0,
    chapterTitle: '',
    dirtyLayout: false,
    toastTimer: null,
    pollTimer: null
  };

  // --- Strict ES5 Utilities ---

  function cloneObj(src) {
    var out = {};
    var k;
    for (k in src) {
      if (src.hasOwnProperty(k)) {
        out[k] = src[k];
      }
    }
    return out;
  }

  function mergeObj(base, patch) {
    var out = cloneObj(base);
    var k;
    if (!patch || typeof patch !== 'object') {
      return out;
    }
    for (k in patch) {
      if (patch.hasOwnProperty(k) && patch[k] !== undefined) {
        out[k] = patch[k];
      }
    }
    return out;
  }

  function clamp(val, min, max) {
    var n = parseInt(val, 10);
    if (isNaN(n)) {
      return min;
    }
    if (n < min) {
      return min;
    }
    if (n > max) {
      return max;
    }
    return n;
  }

  function trimStr(s) {
    if (!s) {
      return '';
    }
    return String(s).replace(/^\s+|\s+$/g, '');
  }

  function hasClass(el, cls) {
    if (!el || !el.className) {
      return false;
    }
    return (' ' + String(el.className) + ' ').indexOf(' ' + cls + ' ') !== -1;
  }

  function addClass(el, cls) {
    if (!el) {
      return;
    }
    if (!hasClass(el, cls)) {
      el.className = trimStr((el.className ? String(el.className) + ' ' : '') + cls);
    }
  }

  function removeClass(el, cls) {
    if (!el || !el.className) {
      return;
    }
    var cur = ' ' + String(el.className) + ' ';
    while (cur.indexOf(' ' + cls + ' ') !== -1) {
      cur = cur.replace(' ' + cls + ' ', ' ');
    }
    el.className = trimStr(cur);
  }

  function getWinWidth() {
    return win.innerWidth || doc.documentElement.clientWidth || doc.body.clientWidth || 600;
  }

  function getWinHeight() {
    return win.innerHeight || doc.documentElement.clientHeight || doc.body.clientHeight || 800;
  }

  function isInsideWb(node) {
    var cur = node;
    while (cur && cur !== doc.body && cur !== doc.documentElement) {
      if (cur.id === 'wb-root' || cur.id === 'wb-flash' || cur.id === 'wb-toast' || cur.id === 'wb-fab' || cur.id === 'wb-footer') {
        return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  function isInteractiveEl(node) {
    var cur = node;
    while (cur && cur !== doc.body) {
      if (isInsideWb(cur)) {
        return true;
      }
      if (cur.tagName) {
        var tag = cur.tagName.toUpperCase();
        if (tag === 'A' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'LABEL') {
          return true;
        }
      }
      cur = cur.parentNode;
    }
    return false;
  }

  function safeParseJSON(str) {
    try {
      return JSON.parse(str);
    } catch (e) {
      return null;
    }
  }

  // --- Persistence ---

  function sanitizeCfg(raw) {
    var c = mergeObj(DEFAULT_CFG, raw);
    c.enabled = c.enabled !== false;
    c.fontSize = clamp(c.fontSize, 12, 28);
    c.bold = !!c.bold;
    c.inkWeight = clamp(raw && raw.inkWeight == null && c.bold ? 2 : c.inkWeight, 0, 5);
    c.inkLine = clamp(c.inkLine, 12, 22);
    c.inkParagraph = clamp(c.inkParagraph, 0, 30);
    c.inkIndent = c.inkIndent === true;
    c.inkMargin = clamp(c.inkMargin, 2, 28);
    c.lineSpacing = clamp(c.lineSpacing, 0, 30);
    c.paraSpacing = clamp(c.paraSpacing, 0, 30);
    c.indent = !!c.indent;
    c.removeBlank = !!c.removeBlank;
    c.marginX = clamp(c.marginX, 4, 32);
    c.marginY = clamp(c.marginY, 2, 24);
    c.hideUnderline = !!c.hideUnderline;
    c.refreshEvery = clamp(c.refreshEvery, 0, 20);
    c.prefetchNext = c.prefetchNext !== false;
    return c;
  }

  function loadSettings() {
    try {
      var saved = win.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        state.cfg = sanitizeCfg(safeParseJSON(saved));
      }
    } catch (e) {}
  }

  function saveSettings() {
    try {
      win.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.cfg));
    } catch (e) {}
  }

  function getPosKey() {
    return win.location.pathname + win.location.search;
  }

  function savePagePos() {
    try {
      var map = safeParseJSON(win.localStorage.getItem(BOOK_POS_KEY)) || {};
      var ratio = state.pages.length > 1 ? state.pageIndex / (state.pages.length - 1) : 0;
      map[getPosKey()] = { page: state.pageIndex, ratio: ratio, ts: new Date().getTime() };
      // Trim old entries if map gets large
      var keys = [];
      var k;
      for (k in map) {
        if (map.hasOwnProperty(k)) {
          keys.push(k);
        }
      }
      if (keys.length > 40) {
        keys.sort(function (a, b) {
          return (map[a].ts || 0) - (map[b].ts || 0);
        });
        var i;
        for (i = 0; i < keys.length - 30; i++) {
          delete map[keys[i]];
        }
      }
      win.localStorage.setItem(BOOK_POS_KEY, JSON.stringify(map));
    } catch (e) {}
  }

  function loadPagePos() {
    try {
      var map = safeParseJSON(win.localStorage.getItem(BOOK_POS_KEY));
      if (map && map[getPosKey()]) {
        return map[getPosKey()];
      }
    } catch (e) {}
    return null;
  }

  // --- Fonts ---

  // Some chapters use a downloaded font whose glyphs differ from system fonts.
  // Inspect the original cascade before mounting or applying a saved preference.
  function requiresPageFont(root) {
    var ink = /\/wrwebsimplenjlogic\//.test(win.location.pathname);
    if (ink) { return true; }
    if (!doc.fonts || !doc.fonts.forEach || !win.getComputedStyle) {
      return false;
    }
    var families = [];
    doc.fonts.forEach(function (face) {
      if (face.family) {
        families.push(face.family.replace(/['"]/g, '').toLowerCase());
      }
    });
    if (!families.length) {
      return false;
    }
    var sample = root.querySelector('p, li, blockquote') || root;
    var nodes = [root, sample, sample.querySelector('span'), root.querySelector('h1, h2, h3')];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i]) {
        var fonts = (win.getComputedStyle(nodes[i]).fontFamily || '').replace(/['"]/g, '').toLowerCase().split(/\s*,\s*/);
        for (var j = 0; j < fonts.length; j++) {
          if (families.indexOf(fonts[j]) >= 0) {
            return true;
          }
        }
      }
    }
    return false;
  }

  // The ink edition positions each glyph. Only change the font on that layer;
  // ordinary Unicode fonts would display different characters in the same slots.
  var inkTable = win.__WB_INK_SYSTEM__ || '';
  var inkFonts = [];
  var inkObserver = null;
  var inkContainer = null;
  var lastInkChild = null;
  if (inkTable.length === 0x5200 && (win.MutationObserver || directTurn)) {
    // The STSongMedium.ttf family is STBShusong on newer WebKit images.
    var newerInk = directTurn && localDisplay && localDisplay.webKitModel && localDisplay.webKitModel !== 'KPW1';
    inkFonts.push({name: '宋体', system: 'STSong', css: newerInk ? 'STBShusong, STSong, serif' : 'STSong, Songti SC, serif'});
    if (directTurn) {
      inkFonts.push(newerInk ? {name: '黑体', system: 'STHeiti', css: 'STHeiti, "MYing Hei S", sans-serif'} :
        {name: '黑体', system: 'MYing Hei S', css: '"MYing Hei S", sans-serif'});
    } else {
      inkFonts.push({name: '楷体', system: 'STKai', css: 'STKai, STKaiti, Kaiti SC, serif'},
        {name: '黑体', system: 'STHeiti', css: 'STHeiti, Heiti SC, sans-serif'});
    }
  }
  // Keep the old system and WOFF preference keys. A family is independent
  // of the file name, scan order, and number of installed weights.
  var devicePicker = !!(paperwhite || directTurn);
  var fontPage = 0;
  var pageSize = 4;
  function addLocalFamilies(selected) {
    if (!devicePicker || inkTable.length !== 0x5200 || !(win.MutationObserver || directTurn)) { return; }
    var catalog = paperwhite ? win.__WB_FONT_FAMILIES__ : localDisplay && localDisplay.families;
    if (paperwhite) { delete win.__WB_FONT_FAMILIES__; }
    else if (localDisplay) { delete localDisplay.families; }
    if (typeof catalog !== 'string' || catalog.length > 64 * 160) { return; }
    var names = catalog.split('\n'), seen = {};
    for (var n = 0; n < names.length && n < 64; n++) {
      var fields = names[n].split('\t'), name = fields[0], key = 'local:' + name;
      if (fields.length === 2 && fields[1] === 'system-kai' && /^(STKai|STKaiti|Kaiti SC)$/.test(name)) {
        if (directTurn) {
          if (selected === '@STKai') { inkIndex = inkFonts.length; }
          inkFonts.push({name:'楷体', system:'STKai', css:'"' + name + '", serif'});
        }
        continue;
      }
      if (fields.length > 2 || (fields.length === 2 && !/^WBInk[0-9a-f]{24}$/.test(fields[1]))) { continue; }
      if (!name || name.length > 128 || /[\x00-\x1f\x7f"\\<>;{}]/.test(name) || seen[key.toLowerCase()]) { continue; }
      seen[key.toLowerCase()] = true;
      var wenKai = name === 'LXGW WenKai' || name === '霞鹜文楷';
      if (selected === '@' + key || (wenKai && (selected === '@local:霞鹜文楷' || selected === '@local:LXGW WenKai'))) { inkIndex = inkFonts.length; }
      var cached = fields[1] || '';
      inkFonts.push({name:wenKai ? '霞鹜文楷' : name, system:key, personal:true, cached:cached,
        css:cached ? '"' + cached + '", fzys, sans-serif' : '"' + name + '", STBShusong, STSong, serif'});
    }
  }

  var inkKey = 'wb_ink_font_v1';
  var inkIndex = -1;
  // Preview changes paint immediately, but the page still uses the saved face's widths.
  var savedInkIndex = -1;

  function initInkFonts() {
    var selected = '';
    try { selected = win.localStorage.getItem(inkKey); } catch (e) {}
    var local = win.__WB_INK_FONTS__ || [];
    var devices = inkFonts.length;
    var i;
    for (i = 0; i < devices; i++) {
      var device = inkFonts[i];
      // A previously selected extension may now be supplied by the device.
      if (selected === '@' + device.system || selected === device.name) { inkIndex = i; }
    }
    addLocalFamilies(selected);
    for (var n = 0; n < local.length; n++) {
      var f = local[n];
      for (i = 0; i < devices; i++) {
        if (inkFonts[i].name === f.name) { break; }
      }
      if (i < devices) { continue; }
      if (!/^\/__wb__\/ink-fonts\/[a-zA-Z0-9_%.-]+\.woff\?v=\d+$/.test(f.url)) { continue; }
      i = inkFonts.length;
      inkFonts.push(f);
      if (f.name === selected) { inkIndex = i; }
    }
    savedInkIndex = inkIndex;
  }

  // Keep the site's measured text nodes and hit boxes intact. Only paint the
  // visible glyph with a system face, at the original absolute position.
  function paintSystemGlyphs(layer) {
    var began = perf && +new Date();
    var nodes = layer.querySelectorAll('.wr_abs');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.children.length) { continue; }
      var text = el.textContent || '';
      if (!/[\u4e00-\u9fff]/.test(text)) {
        el.removeAttribute('data-wb-glyph');
        continue;
      }
      var label = text.replace(/[\u4e00-\u9fff]/g, function (ch) {
        return inkTable.charAt(ch.charCodeAt(0) - 0x4e00);
      });
      if (el.getAttribute('data-wb-glyph') !== label) { el.setAttribute('data-wb-glyph', label); }
    }
    if (perf) { perf.mapped(+new Date() - began); }
  }

  // The small, offline bookmarklet uses this same ES5 function.
  function createInkWipe(win, doc, allowed) {
    var key = 'wb_ink_wipe_steps_v1';
    var wipe = {steps: 0, select: select, stop: stopWipe};
    var restore = null;
    var wipeMask = null;
    var wipeTimer = null;

    function stopWipe() {
      if (restore) { restore(); restore = null; }
      if (wipeTimer !== null) { clearTimeout(wipeTimer); wipeTimer = null; }
      if (wipeMask && wipeMask.parentNode) { wipeMask.parentNode.removeChild(wipeMask); }
      wipeMask = null;
    }

    // WeRead calls replaceChild on the text layer's parent. Observe one
    // replacement, preserving its existing glyph hook and its return value.
    function arm(layer, dir) {
      var parent = layer.parentNode;
      var replace = parent.replaceChild;
      var own = Object.prototype.hasOwnProperty.call(parent, 'replaceChild');
      var width = parent.clientWidth;
      var height = parent.clientHeight || win.innerHeight || doc.documentElement.clientHeight;
      if (!width || !height || !replace) { return; }
      function swap(next, previous) {
        if (previous !== layer) { return replace.call(this, next, previous); }
        if (wipeMask) {
          stopWipe();
          return replace.call(this, next, previous);
        }
        clearTimeout(wipeTimer);
        try {
          var result = replace.call(this, next, previous);
          layer = next;
          if (next.id === previous.id) {
            // A failed animation must never interrupt native pagination.
            try { revealInkPage(previous, next, dir, width, height); } catch (err) { stopWipe(); }
          }
          return result;
        } finally {
          // Keep watching only while the previous page is still on screen.
          if (!wipeMask) { stopWipe(); }
        }
      }
      try { parent.replaceChild = swap; } catch (err) { return; }
      restore = function () {
        if (parent.replaceChild !== swap) { return; }
        if (own) { parent.replaceChild = replace; }
        else { delete parent.replaceChild; }
      };
      wipeTimer = setTimeout(stopWipe, 500);
    }

    function rememberTap(e) {
      stopWipe();
      if (doc.hidden || e.button > 0 || !allowed()) { return; }
      var layer = doc.getElementById('readerContentRenderContainer');
      if (!layer) { return; }
      var interactive = false;
      for (var el = e.target || e.srcElement; el && el !== doc.body; el = el.parentNode) {
        if (el.id === 'readerToolBar_nextPage') { arm(layer, 1); return; }
        if (el.id === 'readerToolBar_prevPage') { arm(layer, -1); return; }
        if (el.id === 'readerToolBar' || el.id === 'wb-native-action' || el.id === 'readerCatalog' ||
            (el.getAttribute && el.getAttribute('data-ignore-page-click') === '1')) { return; }
        if (/^(A|BUTTON|INPUT|TEXTAREA|SELECT|LABEL)$/i.test(el.tagName)) { interactive = true; }
        if (el.id === 'readerContent' || el.id === 'readerPage') {
          if (interactive || (win.getSelection && String(win.getSelection()))) { return; }
          var third = (win.innerWidth || doc.documentElement.clientWidth) / 3;
          if (e.clientX < third) { arm(layer, -1); }
          if (e.clientX > 2 * third) { arm(layer, 1); }
          return;
        }
      }
    }

    function revealInkPage(previous, next, dir, width, height) {
      var parent = next.parentNode;
      var started = +new Date();
      var complex = 'img,svg,script,iframe,object,embed,canvas,video,audio,link,input,button,textarea,select';
      if (!width || doc.hidden || !previous.querySelector('.wr_abs') || !next.querySelector('.wr_abs') ||
          previous.querySelector(complex) || next.querySelector(complex) ||
          previous.textContent === next.textContent) { return; }
      // Only copy one positioned page. Preserve its negative margin and glyph
      // attributes, but never insert a second stylesheet or duplicate page IDs.
      var copy = previous.cloneNode(true);
      copy.id = 'wb-ink-previous';
      var nodes = copy.querySelectorAll('style,[id]');
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].tagName === 'STYLE') { nodes[i].parentNode.removeChild(nodes[i]); }
        else { nodes[i].removeAttribute('id'); }
      }
      var mask = doc.createElement('div');
      mask.id = 'wb-ink-wipe';
      mask.setAttribute('aria-hidden', 'true');
      mask.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:' + height + 'px;overflow:hidden;' +
        'background:#fff;pointer-events:none;z-index:10;';
      mask.appendChild(copy);
      // Keep the total reveal short even at 12 steps. A slow WebKit paint
      // skips expired frames instead of queuing extra e-ink updates.
      var steps = wipe.steps;
      var interval = Math.min(55, Math.floor(245 / (steps - 1)));
      var index = 0;
      function advance() {
        if (wipeMask !== mask) { return; }
        var elapsed = +new Date() - started;
        index = Math.max(index + 1, 1 + Math.floor(elapsed / interval));
        if (index >= steps || next.parentNode !== parent || elapsed < 0 || !allowed()) {
          stopWipe();
          return;
        }
        var distance = Math.round(width * index / steps);
        var left = dir > 0 ? 0 : distance;
        var right = dir > 0 ? width - distance : width;
        mask.style.clip = 'rect(0px,' + right + 'px,auto,' + left + 'px)';
        wipeTimer = setTimeout(advance, Math.max(20, index * interval - elapsed));
      }
      // Cloning costs the same at every step count. Let advance() skip
      // missed frames instead of dropping a 12-step turn after only 22 ms.
      if (+new Date() - started >= 55) { return; }
      wipeMask = mask;
      parent.appendChild(mask);
      advance();
    }

    function listen(on) {
      var method = on ? 'addEventListener' : 'removeEventListener';
      doc[method]('click', rememberTap, true);
      doc[method]('touchstart', stopWipe, true);
      doc[method]('visibilitychange', stopWipe, false);
      win[method]('pagehide', stopWipe, false);
      win[method]('resize', stopWipe, false);
    }

    function select(steps) {
      stopWipe();
      if (!!wipe.steps !== !!steps) { listen(!!steps); }
      wipe.steps = steps;
      try { win.localStorage.setItem(key, String(steps)); } catch (e) {}
    }

    // The preference belongs to the browser, even on a shared proxy.
    try {
      var saved = win.localStorage.getItem(key);
      if (saved === '4' || saved === '6' || saved === '8' || saved === '12') { wipe.steps = Number(saved); }
    } catch (e) {}
    if (wipe.steps) { listen(true); }
    wipe.dispose = function () { stopWipe(); if (wipe.steps) { listen(false); } };
    return wipe;
  }
  // End of offline bookmarklet code.

  var inkWipe = null;

  // WeRead builds each new page off-screen and swaps the complete layer.
  // Prepare it before insertion, without changing DOM methods on other nodes.
  var releaseInkSwap = null;
  function prepareInkSwap(parent) {
    if (!parent || !parent.replaceChild) { return; }
    var replace = parent.replaceChild;
    var own = Object.prototype.hasOwnProperty.call(parent, 'replaceChild');
    function swap(next, previous) {
      if (previous && previous.id === 'readerContentRenderContainer' && next && next.id === previous.id) {
        paintSystemGlyphs(next);
        var result = replace.call(this, next, previous);
        inkContainer = next;
        lastInkChild = next.lastChild;
        return result;
      }
      return replace.call(this, next, previous);
    }
    parent.replaceChild = swap;
    releaseInkSwap = function () {
      if (parent.replaceChild !== swap) { return; }
      if (own) { parent.replaceChild = replace; }
      else { delete parent.replaceChild; }
    };
  }

  function watchSystemGlyphs(container) {
    if (inkContainer === container) {
      // Mesquite has no MutationObserver. A page can finish layout in
      // place, after the first poll has already seen the empty container.
      if (container && !inkObserver && container.lastChild !== lastInkChild) {
        paintSystemGlyphs(container);
        lastInkChild = container.lastChild;
      }
      return;
    }
    if (inkWipe) { inkWipe.stop(); }
    if (releaseInkSwap) { releaseInkSwap(); releaseInkSwap = null; }
    if (inkObserver) {
      inkObserver.disconnect();
      inkObserver = null;
    }
    if (inkContainer) {
      var old = inkContainer.querySelectorAll('.wr_abs');
      for (var i = 0; i < old.length; i++) { old[i].removeAttribute('data-wb-glyph'); }
    }
    inkContainer = container;
    lastInkChild = container && container.lastChild;
    if (container) {
      paintSystemGlyphs(container);
      var parent = doc.getElementById('readerContent');
      prepareInkSwap(parent);
      if (!win.MutationObserver) { return; }
      inkObserver = new win.MutationObserver(function (changes) {
        var current = doc.getElementById('readerContentRenderContainer');
        if (!current) { return; }
        if (changes && changes.length === 1 && changes[0].target === parent &&
            changes[0].addedNodes[0] === current && inkContainer === current) { return; }
        inkContainer = current;
        paintSystemGlyphs(current);
      });
      inkObserver.observe(parent || container, {subtree: true, childList: true, characterData: true});
    }
  }

  function saveInkFont() {
    savedInkIndex = inkIndex;
    var face = inkFonts[inkIndex];
    try {
      win.localStorage.setItem(inkKey, !face ? '' : (face.system ? '@' + face.system : face.name));
    } catch (e) {}
  }

  function chooseInkFont(index) {
    inkIndex = index;
    applyReaderStyles();
    renderPanel();
    loadInkFace(true);
  }

  function loadInkFace(notify) {
    var index = inkIndex;
    var face = inkFonts[index];
    if (face && !face.system && doc.fonts && doc.fonts.load) {
      var family = '16px WBInk' + index;
      if (notify && doc.fonts.check && !doc.fonts.check(family)) { showToast('\u6b63\u5728\u52a0\u8f7d\u5b57\u4f53\u2026'); }
      doc.fonts.load(family).then(function (faces) {
        if (notify && inkIndex === index && faces.length) { showToast('\u5df2\u5207\u6362\u5230' + inkFonts[index].name); }
      }, function () {
        if (inkIndex !== index) { return; }
        chooseInkFont(-1);
        if (savedInkIndex === index) { saveInkFont(); }
        showToast('\u5b57\u4f53\u52a0\u8f7d\u5931\u8d25\uff0c\u5df2\u6062\u590d\u539f\u7248\u5b57\u4f53');
      });
    }
  }

  function getActiveFont() {
    var i;
    for (i = 0; i < state.fonts.length; i++) {
      if (state.fonts[i].id === state.cfg.fontId) {
        return state.fonts[i];
      }
    }
    return state.fonts[0];
  }

  // --- Viewport & Styles ---

  function lockViewport() {
    var metas = doc.getElementsByTagName('meta');
    var vp = null;
    var i;
    for (i = 0; i < metas.length; i++) {
      if ((metas[i].getAttribute('name') || '').toLowerCase() === 'viewport') {
        vp = metas[i];
        break;
      }
    }
    if (!vp) {
      vp = doc.createElement('meta');
      vp.setAttribute('name', 'viewport');
      (doc.head || doc.getElementsByTagName('head')[0] || doc.documentElement).appendChild(vp);
    }
    vp.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
  }

  function setStyleEl(id, cssText) {
    var el = doc.getElementById(id);
    if (!el) {
      el = doc.createElement('style');
      el.id = id;
      el.type = 'text/css';
      (doc.head || doc.getElementsByTagName('head')[0] || doc.documentElement).appendChild(el);
    }
    if (el.styleSheet) {
      el.styleSheet.cssText = cssText;
    } else {
      el.textContent = cssText;
    }
    return el;
  }

  function injectBaseUiCss() {
    var css = '' +
      'html.wb-active, body.wb-active { background:#ffffff !important; color:#000000 !important; margin:0 !important; padding:0 !important; -webkit-text-size-adjust:100% !important; }\n' +
      'html.wb-dom-locked, body.wb-dom-locked { overflow:hidden !important; height:100% !important; width:100% !important; }\n' +
      '#readerToolBar.wb-compact, #readerToolBar.wb-compact > * { padding-left:1% !important; padding-right:1% !important; }\n' +
      '#readerToolBar.wb-compact > * { white-space:nowrap; -webkit-text-size-adjust:100%; }\n' +
      '#readerToolBar.wb-small > * { font-size:3.5vw !important; }\n' +
      '#wb-footer { position:fixed; left:0; right:0; bottom:0; height:26px; line-height:26px; background:#ffffff; color:#222222; border-top:1px solid #cccccc; font-size:12px; font-family:sans-serif; z-index:99990; padding:0 10px; -webkit-box-sizing:border-box; box-sizing:border-box; display:table; width:100%; table-layout:fixed; }\n' +
      '#wb-footer .wb-ft-cell { display:table-cell; vertical-align:middle; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }\n' +
      '#wb-footer .wb-ft-l { text-align:left; width:34%; }\n' +
      '#wb-footer .wb-ft-c { text-align:center; width:32%; font-weight:bold; }\n' +
      '#wb-footer .wb-ft-r { text-align:right; width:34%; }\n' +
      '#wb-fab { position:fixed; right:8px; bottom:34px; z-index:99991; background:#ffffff; color:#000000; border:2px solid #000000; padding:5px 10px; font-size:13px; font-weight:bold; font-family:sans-serif; cursor:pointer; }\n' +
      '#wb-flash { position:fixed; left:0; top:0; right:0; bottom:0; z-index:999999; display:none; pointer-events:none; }\n' +
      '#wb-toast { position:fixed; left:50%; top:18px; width:240px; margin-left:-120px; background:#000000; color:#ffffff; text-align:center; padding:8px 10px; font-size:13px; font-family:sans-serif; z-index:999995; display:none; border:1px solid #ffffff; }\n' +
      '#wb-root { position:fixed; left:0; right:0; bottom:0; z-index:99995; background:#ffffff; color:#000000; border-top:2px solid #000000; font-family:sans-serif; font-size:14px; line-height:1.4; -webkit-box-sizing:border-box; box-sizing:border-box; display:none; max-height:70%; overflow-y:auto; }\n' +
      '#wb-root * { -webkit-box-sizing:border-box; box-sizing:border-box; }\n' +
      '#wb-root .wb-ink-head { position:sticky; top:0; z-index:1; }\n' +
      '#wb-root .wb-ink-body .wb-btn { font-family:sans-serif; line-height:20px; vertical-align:middle; text-align:center; min-width:36px; padding:4px 7px; }\n' +
      '#wb-root .wb-ink-body .wb-val { vertical-align:middle; min-width:62px; }\n' +
      '#wb-root .wb-ink-body .wb-row-l { white-space:nowrap; width:1%; }\n' +
      '#wb-root .wb-ink-body .wb-row { padding:5px 0; }\n' +
      '#wb-root .wb-ink-body .wb-faces { white-space:normal; }\n' +
      '#wb-root #wb-font-picker {max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;}\n' +
      '#wb-root .wb-ink-font-list {padding:0 12px; font-size:16px; text-align:left;}\n' +
      '#wb-root .wb-ink-font-item {display:table; table-layout:fixed; width:100%; border-bottom:1px solid #aaa; cursor:pointer;}\n' +
      '#wb-root .wb-ink-font-item > span {display:table-cell; vertical-align:middle; padding:8px 4px;}\n' +
      '#wb-root .wb-ink-font-mark {width:2.6em; text-align:center; font-weight:bold;}\n' +
      '#wb-root .wb-ink-font-name {width:50%; font-weight:bold; overflow:hidden; text-align:left; word-break:break-all;}\n' +
      '#wb-root .wb-ink-font-name b {display:block; line-height:1.25; max-height:2.5em; overflow:hidden;}\n' +
      '#wb-root .wb-ink-font-name small {display:block; font-weight:normal; font-size:0.82em;}\n' +
      '#wb-root .wb-ink-font-sample {font-size:1.3em; white-space:nowrap; text-align:right; overflow:hidden;}\n' +
      '#wb-root .wb-ink-font-pages {text-align:center; padding:8px 0;}\n' +
      '#wb-root .wb-ink-font-pages .wb-btn {min-width:30%; margin:0 6px; padding:8px 14px;}\n' +
      '#wb-root.wb-kpw1 .wb-ink-font-list {font-size:24px;}\n' +
      '#wb-root .wb-faces .wb-btn { margin-top:2px; margin-bottom:2px; min-width:46px; max-width:100%; word-break:break-all; }\n' +
      '#wb-root.wb-kpw1 .wb-row-l, #wb-root.wb-kpw1 .wb-head-c, #wb-root.wb-kpw1 .wb-val { font-size:24px; }\n' +
      '#wb-root.wb-kpw1 .wb-btn { font-size:24px; line-height:32px; min-width:82px; padding:10px 14px; text-align:center; margin-left:10px; }\n' +
      '#wb-root.wb-kpw1 .wb-faces .wb-btn { min-width:106px; }\n' +
      '#wb-root.wb-kpw1 .wb-val { min-width:128px; }\n' +
      '#wb-root.wb-kpw1 .wb-row { padding:6px 12px; border-color:#999; }\n' +
      '#wb-root.wb-kpw1 .wb-row-l { width:24%; }\n' +
      '#wb-root.wb-kpw1 .wb-row-r { text-align:left; white-space:normal; }\n' +
      '.wb-head { display:table; width:100%; border-bottom:1px solid #000000; background:#f2f2f2; }\n' +
      '.wb-head-cell { display:table-cell; vertical-align:middle; padding:8px 10px; }\n' +
      '.wb-head-l { text-align:left; width:30%; }\n' +
      '.wb-head-c { text-align:center; width:40%; font-weight:bold; font-size:15px; }\n' +
      '.wb-head-r { text-align:right; width:30%; }\n' +
      '.wb-body { padding:6px 12px 10px 12px; }\n' +
      '.wb-row { display:table; width:100%; border-bottom:1px solid #dddddd; padding:7px 0; }\n' +
      '.wb-row-l { display:table-cell; vertical-align:middle; text-align:left; font-size:14px; color:#000000; }\n' +
      '.wb-row-r { display:table-cell; vertical-align:middle; text-align:right; white-space:nowrap; }\n' +
      '.wb-btn { display:inline-block; background:#ffffff; color:#000000; border:1px solid #000000; padding:4px 10px; font-size:13px; font-weight:bold; cursor:pointer; text-decoration:none; margin-left:4px; }\n' +
      '.wb-btn-dark { background:#000000; color:#ffffff; }\n' +
      '.wb-btn-sm { padding:3px 8px; font-size:12px; }\n' +
      '.wb-val { display:inline-block; min-width:34px; text-align:center; font-weight:bold; font-size:14px; }\n' +
      '.wb-note { font-size:12px; color:#444444; padding:6px 0 2px 0; }\n' +
      '.wb-bar { display:table; width:100%; padding-top:8px; }\n' +
      '.wb-bar-cell { display:table-cell; text-align:center; padding:0 3px; }\n' +
      '.wb-bar-cell .wb-btn { display:block; width:100%; margin:0; padding:6px 4px; }\n' +
      '.wb-font-item { display:table; width:100%; border-bottom:1px solid #cccccc; padding:8px 4px; cursor:pointer; }\n' +
      '.wb-font-item-active { background:#eeeeee; font-weight:bold; }\n' +
      '.wb-font-name { display:table-cell; vertical-align:middle; width:55%; font-size:13px; font-family:sans-serif; text-align:left; }\n' +
      '.wb-font-sample { display:table-cell; vertical-align:middle; width:45%; font-size:16px; text-align:right; }\n' +
      '.wb-sample-box { border:1px solid #000000; padding:8px 10px; margin:6px 0; background:#ffffff; text-align:center; font-size:16px; }\n';
    setStyleEl('wb-ui-base-style', css);
  }

  var inkToolbar = null;
  var toolbarObserver = null;
  var inkToolbarPadding = '';

  function toolbarPadding(bar) {
    return bar && bar.style.paddingBottom || '';
  }

  function applyReaderStyles() {
    var c = state.cfg;
    var toolbar = state.mode === 'native' ? doc.getElementById('readerToolBar') : null;
    inkToolbarPadding = toolbarPadding(toolbar);
    if (inkToolbar !== toolbar) {
      if (toolbarObserver) { toolbarObserver.disconnect(); }
      inkToolbar = toolbar;
      if (toolbar && win.MutationObserver) {
        if (!toolbarObserver) {
          toolbarObserver = new win.MutationObserver(function () {
            if (state.cfg.enabled) { applyReaderStyles(); }
          });
        }
        toolbarObserver.observe(toolbar, {attributes: true, attributeFilter: ['style']});
      }
    }
    var activeFace = state.mode === 'native' && c.enabled && inkFonts[inkIndex];
    var systemFace = activeFace && activeFace.system;
    if (perf && state.mode === 'native') { perf.font(activeFace, inkIndex); }
    watchSystemGlyphs(systemFace && !activeFace.cached ? doc.getElementById('readerContentRenderContainer') : null);
    if (inkWipe && (!c.enabled || state.mode !== 'native')) { inkWipe.stop(); }
    if (!c.enabled) {
      setStyleEl('wb-reader-style', '');
      removeClass(doc.documentElement, 'wb-active');
      removeClass(doc.body, 'wb-active');
      removeClass(doc.documentElement, 'wb-dom-locked');
      removeClass(doc.body, 'wb-dom-locked');
      return;
    }

    if (state.mode === 'native') {
      var nativeStyle = '';
      var extra = parseFloat(inkToolbarPadding);
      if (directTurn && toolbar) {
        // Mesquite's fixed window and the page scroll layer may have
        // different bounds. Use the same containing block as the text.
        // WeRead writes this padding inline with !important after pagination.
        if (extra > 0) {
          toolbar.style.setProperty('padding-bottom', '0px', 'important');
          inkToolbarPadding = toolbarPadding(toolbar);
        }
        nativeStyle += '#readerPageScroll > #readerToolBar{position:absolute !important;' +
          'bottom:0 !important;height:26pt !important;line-height:26pt !important;}';
      } else if (extra > 0 && isFinite(extra)) {
        nativeStyle += '#readerToolBar.readerToolBar_Expand{bottom:-' + extra + 'px !important;}';
      }
      if (c.inkWeight) {
        nativeStyle += '#readerContentRenderContainer .wr_abs, #readerContentRenderContainer .wr_abs::before{' +
          '-webkit-text-stroke:' + (c.inkWeight / 5) + 'px currentColor !important;}';
      }
      // The reader measures paragraphs once, before replacing them with
      // positioned glyphs. Its padding ruler also controls vertical page breaks.
      if (c.inkLine !== DEFAULT_CFG.inkLine) {
        nativeStyle += '#readerContentRenderContainer,#readerContentRenderContainer p,' +
          '#readerContentRenderContainer .wr_abs{line-height:' + (c.inkLine / 10) + ' !important;}';
      }
      if (c.inkParagraph !== DEFAULT_CFG.inkParagraph) {
        nativeStyle += '#readerContentRenderContainer p:not(:last-child){margin-bottom:' +
          (c.inkParagraph / 10) + 'em !important;}';
      }
      if (c.inkIndent) {
        nativeStyle += '#readerContentRenderContainer p{text-indent:2em !important;}';
      }
      if (c.inkMargin !== DEFAULT_CFG.inkMargin) {
        var inset = c.inkMargin + 'pt !important;';
        nativeStyle += '#readerContent{left:' + inset + 'right:' + inset + '}' +
          '#assist_contentPadding{width:' + inset + '}';
      }
      if (inkFonts[inkIndex]) {
        // WeRead measures runs in paragraph flow before fixing their positions.
        // Keep Latin, digits and punctuation in the same face in both passes.
        var layer = '#readerContentRenderContainer.randomFont ';
        // The font menu needs names only. Register a WOFF on selection or
        // when restoring the active font, before WeRead measures this page.
        if (!systemFace && !doc.getElementById('wb-ink-face-' + inkIndex)) {
          setStyleEl('wb-ink-face-' + inkIndex, '@font-face{font-family:WBInk' + inkIndex +
            ';src:url("' + inkFonts[inkIndex].url + '") format("woff");font-display:block;}');
        }
        var family = systemFace ? activeFace.css : 'WBInk' + inkIndex + ', fzys, sans-serif';
        nativeStyle += layer + 'p,' + layer + 'p span,' + layer + '.wr_abs' +
          '{font-family:' + family + ' !important;}' +
          layer + '.wr_abs{white-space:nowrap !important;text-align:center !important;}';
        if (systemFace && !activeFace.cached) {
          var target = layer + '.wr_abs[data-wb-glyph]';
          nativeStyle += target + '{visibility:hidden !important;}' +
            target + '::before{content:attr(data-wb-glyph);position:absolute;left:0;top:0;width:100%;' +
            'visibility:visible;pointer-events:none;font-family:inherit !important;}';
        }
      }
      if (inkWipe && inkWipe.steps) {
        nativeStyle = nativeStyle.replace(/#readerContentRenderContainer([^,{]*)/g, '$&,#wb-ink-previous$1');
      }
      setStyleEl('wb-reader-style', nativeStyle);
      return;
    }

    addClass(doc.documentElement, 'wb-active');
    addClass(doc.body, 'wb-active');

    var activeFont = getActiveFont();
    var fontRule = !state.keepPageFont && activeFont && activeFont.css ? ('font-family:' + activeFont.css + ' !important;') : '';
    var weightRule = c.bold ? 'font-weight:700 !important;' : '';
    var lineHeight = (1.2 + c.lineSpacing * 0.05).toFixed(2);
    var paraMarginPt = (c.paraSpacing * 1.2).toFixed(1);
    var indentRule = c.indent ? 'text-indent:2em !important;' : 'text-indent:0 !important;';

    var css = '';

    // Always force crisp high-contrast e-ink theme on WeRead
    css += 'body, #app, #__nuxt, #__layout, .app, .routerView, .readerContent, .app_content, .wr_horizontalReader, .wr_horizontalReader_app_content { background:#ffffff !important; color:#000000 !important; }\n';

    if (state.mode === 'dom') {
      addClass(doc.documentElement, 'wb-dom-locked');
      addClass(doc.body, 'wb-dom-locked');

      // Hide WeRead native bars & chrome in reading mode
      css += '.readerTopBar, .readerControls, .readerFooter, .readerContentHeader, .renderTargetWatermark, #renderTargetWatermark, .wr_reader_header, .wr_reader_footer, .reader_header, .reader_footer, .header_bar, .footer_bar, .nav_bar, .top_bar, .bottom_bar { display:none !important; }\n';

      // Keep native catalog / login dialogs above our reading viewport
      css += '.readerCatalog, .wr_mask, .wr_dialog_mask, .wr_dialog_container, [class*="catalog_panel"], [class*="Catalog"] { z-index:99985 !important; }\n';

      // Typography on reading container
      css += '#wb-stage, #wb-stage .wb-prose-root { background:#ffffff !important; color:#000000 !important; margin:0 !important; padding:0 !important; max-width:none !important; width:100% !important; ' + fontRule + ' }\n';
      css += '#wb-stage p, #wb-stage div, #wb-stage span, #wb-stage li, #wb-stage blockquote { color:#000000 !important; background-color:transparent !important; font-size:' + c.fontSize + 'pt !important; line-height:' + lineHeight + ' !important; ' + fontRule + weightRule + ' }\n';
      css += '#wb-stage p { margin-top:0 !important; margin-bottom:' + paraMarginPt + 'pt !important; ' + indentRule + ' text-align:justify !important; word-wrap:break-word !important; }\n';
      css += '#wb-stage h1, #wb-stage h2, #wb-stage h3, #wb-stage h4 { color:#000000 !important; text-indent:0 !important; word-wrap:break-word !important; white-space:normal !important; line-height:1.35 !important; margin:6pt 0 10pt 0 !important; font-weight:700 !important; ' + fontRule + ' }\n';
      css += '#wb-stage h1 { font-size:' + (c.fontSize + 5) + 'pt !important; }\n';
      css += '#wb-stage h2 { font-size:' + (c.fontSize + 3) + 'pt !important; }\n';
      css += '#wb-stage h3, #wb-stage h4 { font-size:' + (c.fontSize + 1) + 'pt !important; }\n';
      css += '#wb-stage img { max-width:100% !important; height:auto !important; display:block !important; margin:6pt auto !important; }\n';

      if (c.hideUnderline) {
        css += '#wb-stage [class*="underline"], #wb-stage [class*="Underline"], #wb-stage [class*="highlight"], #wb-stage [class*="Highlight"], #wb-stage u, #wb-stage mark { text-decoration:none !important; border-bottom:none !important; background:transparent !important; background-image:none !important; box-shadow:none !important; }\n';
      }

      if (c.removeBlank) {
        css += '#wb-stage .wb-blank-node { display:none !important; }\n';
      }
    } else if (state.mode === 'canvas') {
      removeClass(doc.documentElement, 'wb-dom-locked');
      removeClass(doc.body, 'wb-dom-locked');
      // Desktop Canvas reader cleanup for e-ink
      css += '.readerTopBar, .readerControls, #renderTargetWatermark, .renderTargetWatermark, .renderTargetPageInfo_header { display:none !important; }\n';
      css += '.readerContent .app_content, .wr_horizontalReader .wr_horizontalReader_app_content { padding-top:0 !important; margin-top:0 !important; max-width:100% !important; width:100% !important; }\n';
      css += '.readerChapterContent, .renderTargetContainer, .wr_canvasContainer { max-width:100% !important; margin:0 auto !important; background:#ffffff !important; }\n';
      css += '.wr_canvasContainer canvas { max-width:100% !important; height:auto !important; }\n';
      if (doc.body && !hasClass(doc.body, 'wr_whiteTheme')) {
        addClass(doc.body, 'wr_whiteTheme');
      }
    } else {
      removeClass(doc.documentElement, 'wb-dom-locked');
      removeClass(doc.body, 'wb-dom-locked');
    }

    setStyleEl('wb-reader-style', css);
  }

  // --- Mode & Content Detection ---

  function findBestDomContent() {
    var selectors = [
      '.readerChapterContent',
      '.chapterContent',
      '.wr_reader_content',
      '.reader_content',
      '.bookContent',
      '#readerContent',
      '.chapter_content',
      '.content_area',
      '#renderTargetContent'
    ];
    var i;
    for (i = 0; i < selectors.length; i++) {
      var el = doc.querySelector(selectors[i]);
      if (el && !isInsideWb(el)) {
        var textLen = trimStr(el.innerText || el.textContent || '').length;
        var hasCanvas = el.getElementsByTagName('canvas').length > 0;
        if (textLen > 60 && !hasCanvas) {
          return el;
        }
      }
    }

    // Heuristic fallback: locate largest prose container containing multiple <p> tags
    var best = null;
    var bestScore = 0;
    var candidates = doc.querySelectorAll('article, main, section, div');
    for (i = 0; i < candidates.length; i++) {
      var node = candidates[i];
      if (node === state.viewportEl || node === state.clipEl || node === state.stageEl || isInsideWb(node)) {
        continue;
      }
      var ps = node.getElementsByTagName('p');
      if (ps.length < 2) {
        continue;
      }
      // Prefer innermost container that holds the paragraphs
      var txt = trimStr(node.innerText || node.textContent || '');
      if (txt.length < 180) {
        continue;
      }
      var score = ps.length * 40 + Math.min(txt.length, 4000) - (node.getElementsByTagName('div').length * 15);
      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
    }
    return best;
  }

  function detectMode() {
    var path = (win.location.pathname || '').toLowerCase();
    if (path.indexOf('/login') !== -1 || doc.getElementById('loginPage') || doc.getElementById('qrcode_area')) {
      return 'login';
    }
    if (path.indexOf('/shelf') !== -1 || path.indexOf('/bookshelf') !== -1) {
      return 'shelf';
    }

    // WeRead positions individual glyphs and scopes their font to #readerPage.
    // The render container may still be empty while the chapter is loading.
    if (doc.getElementById('readerContentRenderContainer') ||
        (doc.getElementById('readerPageScroll') && doc.getElementById('readerToolBar_font'))) {
      return 'native';
    }

    // Check desktop Canvas reader
    var canvasWrap = doc.querySelector('.wr_canvasContainer canvas');
    if (canvasWrap) {
      var rtc = doc.getElementById('renderTargetContent');
      var rtcText = rtc ? trimStr(rtc.innerText || rtc.textContent || '') : '';
      if (rtcText.length < 120) {
        return 'canvas';
      }
    }

    // Check HTML DOM reader
    var domEl = findBestDomContent();
    if (domEl) {
      if (domEl !== state.contentEl || !state.viewportEl) {
        state.keepPageFont = requiresPageFont(domEl);
      }
      state.contentEl = domEl;
      return 'dom';
    }

    return 'other';
  }

  function markBlankNodes(root) {
    if (!root) {
      return;
    }
    var nodes = root.querySelectorAll('p, div');
    var i;
    for (i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.getElementsByTagName('img').length > 0) {
        removeClass(n, 'wb-blank-node');
        continue;
      }
      var txt = trimStr((n.textContent || '').replace(/\u00a0|\u3000/g, ''));
      if (txt.length === 0) {
        addClass(n, 'wb-blank-node');
      } else {
        removeClass(n, 'wb-blank-node');
      }
    }
  }

  function extractChapterMeta() {
    state.chapterCur = 0;
    state.chapterTotal = 0;
    state.chapterTitle = '';

    // 1. Try __INITIAL_STATE__ safely
    try {
      var st = win.__INITIAL_STATE__;
      if (st && st.reader) {
        var r = st.reader;
        if (r.chapterInfos && r.chapterInfos.length) {
          state.chapterTotal = r.chapterInfos.length;
        }
        if (typeof r.chapterIdx === 'number') {
          state.chapterCur = r.chapterIdx + 1;
        } else if (r.currentChapter && typeof r.currentChapter.chapterIdx === 'number') {
          state.chapterCur = r.currentChapter.chapterIdx;
        }
        if (r.currentChapter && r.currentChapter.title) {
          state.chapterTitle = r.currentChapter.title;
        }
      }
    } catch (e) {}

    // 2. Try catalog DOM items
    if (!state.chapterTotal) {
      var items = doc.querySelectorAll('.readerCatalog_list_item, .catalog_item, [class*="catalog"] li');
      if (items && items.length) {
        state.chapterTotal = items.length;
        var i;
        for (i = 0; i < items.length; i++) {
          var cls = String(items[i].className || '');
          if (cls.indexOf('selected') !== -1 || cls.indexOf('active') !== -1 || cls.indexOf('current') !== -1) {
            state.chapterCur = i + 1;
            if (!state.chapterTitle) {
              state.chapterTitle = trimStr(items[i].innerText || items[i].textContent || '');
            }
            break;
          }
        }
      }
    }

    // 3. Fallback title from header / heading / document.title
    if (!state.chapterTitle) {
      var tEl = doc.querySelector('.renderTargetPageInfo_header_chapterTitle, .readerTopBar_title_chapter, h1, h2');
      if (tEl && !isInsideWb(tEl)) {
        state.chapterTitle = trimStr(tEl.innerText || tEl.textContent || '');
      } else {
        state.chapterTitle = trimStr(doc.title || '\u5fae\u4fe1\u8bfb\u4e66');
      }
    }
  }

  // --- DOM Viewport & Line-Aware Pagination Engine ---

  function mountDomViewport() {
    if (!state.contentEl) {
      return;
    }
    if (state.viewportEl && state.stageEl && state.contentEl.parentNode === state.stageEl) {
      return;
    }

    state.originalParent = state.contentEl.parentNode;
    state.originalNextSibling = state.contentEl.nextSibling;

    var vp = doc.getElementById('wb-viewport');
    if (!vp) {
      vp = doc.createElement('div');
      vp.id = 'wb-viewport';
      vp.style.position = 'fixed';
      vp.style.left = '0';
      vp.style.right = '0';
      vp.style.top = '0';
      vp.style.bottom = '26px';
      vp.style.overflow = 'hidden';
      vp.style.background = '#ffffff';
      vp.style.zIndex = '50';
      // A transformed or clipped reader ancestor can hide a fixed viewport.
      doc.body.appendChild(vp);
    }

    var clip = doc.getElementById('wb-clip');
    if (!clip) {
      clip = doc.createElement('div');
      clip.id = 'wb-clip';
      clip.style.position = 'relative';
      clip.style.overflow = 'hidden';
      clip.style.width = '100%';
      vp.appendChild(clip);
    }

    var stage = doc.getElementById('wb-stage');
    if (!stage) {
      stage = doc.createElement('div');
      stage.id = 'wb-stage';
      stage.style.position = 'relative';
      stage.style.marginTop = '0px';
      clip.appendChild(stage);
    }

    // Preserve inherited fonts independently of the reader's layout containers.
    var fonts = [];
    var i;
    if (state.keepPageFont && win.getComputedStyle) {
      stage.style.fontFamily = win.getComputedStyle(state.contentEl).fontFamily || '';
      var nodes = state.contentEl.querySelectorAll('p, span, li, blockquote, h1, h2, h3, h4');
      for (i = 0; i < nodes.length; i++) {
        fonts.push({ node: nodes[i], family: win.getComputedStyle(nodes[i]).fontFamily });
      }
    }
    addClass(state.contentEl, 'wb-prose-root');
    stage.appendChild(state.contentEl);
    for (i = 0; i < fonts.length; i++) {
      var item = fonts[i];
      if (item.family && win.getComputedStyle(item.node).fontFamily !== item.family) {
        item.original = item.node.style.fontFamily;
        state.restoredFonts.push(item);
      }
    }
    for (i = 0; i < state.restoredFonts.length; i++) {
      var restore = state.restoredFonts[i];
      restore.node.style.fontFamily = restore.family;
    }

    state.viewportEl = vp;
    state.clipEl = clip;
    state.stageEl = stage;
  }

  function unmountDomViewport() {
    for (var i = 0; i < state.restoredFonts.length; i++) {
      var item = state.restoredFonts[i];
      if (item.node.style.fontFamily === item.family) {
        item.node.style.fontFamily = item.original;
      }
    }
    state.restoredFonts = [];
    try {
      if (state.contentEl && state.originalParent) {
        removeClass(state.contentEl, 'wb-prose-root');
        if (state.originalNextSibling && state.originalNextSibling.parentNode === state.originalParent) {
          state.originalParent.insertBefore(state.contentEl, state.originalNextSibling);
        } else {
          state.originalParent.appendChild(state.contentEl);
        }
      }
    } catch (e) {}
    try {
      if (state.viewportEl && state.viewportEl.parentNode) {
        state.viewportEl.parentNode.removeChild(state.viewportEl);
      }
    } catch (e2) {}
    state.originalParent = null;
    state.originalNextSibling = null;
    state.viewportEl = null;
    state.clipEl = null;
    state.stageEl = null;
  }

  function ptToPx(pt) {
    return Math.round(pt * 1.333);
  }

  function getLineHeightPx(el, fallbackPx) {
    try {
      var cs = win.getComputedStyle ? win.getComputedStyle(el, null) : el.currentStyle;
      if (cs && cs.lineHeight && cs.lineHeight !== 'normal') {
        var v = parseFloat(cs.lineHeight);
        if (!isNaN(v) && v > 8) {
          return v;
        }
      }
    } catch (e) {}
    return fallbackPx;
  }

  function computePagination(keepRatio) {
    if (state.mode !== 'dom' || !state.cfg.enabled || !state.viewportEl || !state.stageEl) {
      return;
    }

    var oldRatio = 0;
    if (keepRatio && state.pages.length > 1) {
      oldRatio = state.pageIndex / (state.pages.length - 1);
    }

    var padX = ptToPx(state.cfg.marginX);
    var padY = ptToPx(state.cfg.marginY);
    var footerH = 26;
    var availH = getWinHeight() - footerH - padY * 2;
    if (availH < 120) {
      availH = 120;
    }

    state.viewportEl.style.paddingLeft = padX + 'px';
    state.viewportEl.style.paddingRight = padX + 'px';
    state.viewportEl.style.paddingTop = padY + 'px';
    state.viewportEl.style.paddingBottom = padY + 'px';
    state.viewportEl.style.boxSizing = 'border-box';
    state.viewportEl.style.webkitBoxSizing = 'border-box';

    // Constrain images so no image exceeds single page height
    var imgs = state.stageEl.getElementsByTagName('img');
    var i;
    for (i = 0; i < imgs.length; i++) {
      imgs[i].style.maxHeight = Math.max(80, availH - 12) + 'px';
    }

    markBlankNodes(state.contentEl);

    // Reset offset to measure cleanly
    state.stageEl.style.marginTop = '0px';
    var totalH = state.stageEl.scrollHeight || state.stageEl.offsetHeight || availH;
    var fallbackLH = Math.round(ptToPx(state.cfg.fontSize) * (1.2 + state.cfg.lineSpacing * 0.05));
    if (fallbackLH < 14) {
      fallbackLH = 20;
    }

    // Collect block elements relative to stageEl
    var stageTop = state.stageEl.getBoundingClientRect ? state.stageEl.getBoundingClientRect().top : 0;
    var blocks = [];
    var rawNodes = state.contentEl.querySelectorAll('p, h1, h2, h3, h4, h5, h6, blockquote, li, pre, img, hr');
    for (i = 0; i < rawNodes.length; i++) {
      var nd = rawNodes[i];
      if (hasClass(nd, 'wb-blank-node')) {
        continue;
      }
      var rect = nd.getBoundingClientRect ? nd.getBoundingClientRect() : null;
      var h = rect ? rect.height : nd.offsetHeight;
      if (!h || h <= 0) {
        continue;
      }
      var top = rect ? Math.round(rect.top - stageTop) : nd.offsetTop;
      blocks.push({
        el: nd,
        tag: nd.tagName.toUpperCase(),
        top: top,
        bottom: top + Math.round(h),
        height: Math.round(h)
      });
    }

    var pages = [0];
    var pageHeights = [];
    var curTop = 0;
    var guard = 0;

    while (curTop + availH < totalH - 4 && guard < 500) {
      guard++;
      var limit = curTop + availH;
      var nextTop = limit;

      for (i = 0; i < blocks.length; i++) {
        var b = blocks[i];
        if (b.bottom <= curTop + 1) {
          continue;
        }
        if (b.top >= limit) {
          break;
        }
        // Block straddles the page boundary
        if (b.top < limit && b.bottom > limit) {
          var isAtomic = (b.tag === 'IMG' || b.tag === 'HR' || b.tag === 'H1' || b.tag === 'H2' || b.tag === 'H3' || b.tag === 'H4');
          if ((isAtomic || b.height <= availH * 0.35) && b.top > curTop + 20) {
            nextTop = b.top;
          } else {
            var lh = getLineHeightPx(b.el, fallbackLH);
            var usable = limit - Math.max(b.top, curTop);
            var linesFit = Math.floor(usable / lh);
            if (linesFit >= 1) {
              nextTop = Math.max(b.top, curTop) + Math.floor(linesFit * lh);
            } else if (b.top > curTop + 20) {
              nextTop = b.top;
            }
          }
          break;
        }
      }

      if (nextTop <= curTop + 16) {
        nextTop = curTop + availH;
      }

      pageHeights.push(Math.min(availH, nextTop - curTop));
      curTop = nextTop;
      pages.push(curTop);
    }

    pageHeights.push(availH);
    state.pages = pages;
    state.pageHeights = pageHeights;
    state.dirtyLayout = false;

    if (keepRatio) {
      state.pageIndex = Math.round(oldRatio * (pages.length - 1));
    } else {
      var savedPos = loadPagePos();
      if (savedPos && typeof savedPos.ratio === 'number') {
        state.pageIndex = Math.round(savedPos.ratio * (pages.length - 1));
      } else {
        state.pageIndex = 0;
      }
    }
    goToPage(state.pageIndex, false);
  }

  function goToPage(idx, countAsTurn) {
    if (state.mode !== 'dom' || !state.stageEl) {
      return;
    }
    if (idx < 0) {
      if (clickNativeNav('prev')) {
        showToast('\u6b63\u5728\u8df3\u8f6c\u4e0a\u4e00\u7ae0...');
      } else {
        showToast('\u5df2\u662f\u672c\u7ae0\u7b2c\u4e00\u9875');
      }
      return;
    }
    if (idx >= state.pages.length) {
      if (clickNativeNav('next')) {
        showToast('\u6b63\u5728\u8df3\u8f6c\u4e0b\u4e00\u7ae0...');
      } else {
        showToast('\u5df2\u662f\u672c\u7ae0\u6700\u540e\u4e00\u9875');
      }
      return;
    }

    state.pageIndex = idx;
    var offset = state.pages[idx] || 0;
    var clipH = state.pageHeights[idx] || (getWinHeight() - 40);
    state.clipEl.style.height = clipH + 'px';
    state.stageEl.style.marginTop = (-offset) + 'px';

    savePagePos();
    updateFooter();

    if (countAsTurn) {
      onPageTurned();
    }

    if (state.cfg.prefetchNext && idx >= state.pages.length - 2) {
      maybePrefetchNextChapter();
    }
  }

  // --- E-Ink Full Refresh ---

  function triggerFullRefresh(force) {
    if (inkWipe) { inkWipe.stop(); }
    if (paperwhite) { paperwhite.refresh(); return; }
    if (localDisplay && localDisplay.refresh()) { return; }
    var fl = doc.getElementById('wb-flash');
    if (!fl) {
      fl = doc.createElement('div');
      fl.id = 'wb-flash';
      doc.body.appendChild(fl);
    }

    // Visual e-ink flash (black -> white -> clear) ensures ghosting clearance
    fl.style.background = '#000000';
    fl.style.display = 'block';
    setTimeout(function () {
      fl.style.background = '#ffffff';
      setTimeout(function () {
        fl.style.display = 'none';
      }, 120);
    }, force ? 200 : 160);
  }

  function onPageTurned() {
    var interval = state.cfg.refreshEvery;
    if (interval <= 0) {
      return;
    }
    state.turnCount++;
    if (state.turnCount >= interval) {
      state.turnCount = 0;
      triggerFullRefresh(false);
    }
  }

  // --- Native WeRead Navigation & Prefetch ---

  function findNativeButtonByText(keywords) {
    var nodes = doc.querySelectorAll('a, button, div[role="button"], span');
    var i, j;
    for (i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (isInsideWb(n)) {
        continue;
      }
      var txt = trimStr(n.innerText || n.textContent || '');
      if (!txt || txt.length > 10) {
        continue;
      }
      for (j = 0; j < keywords.length; j++) {
        if (txt === keywords[j]) {
          return n;
        }
      }
    }
    return null;
  }

  function findNavControl(dir) {
    var sels = dir === 'next'
      ? ['.renderTarget_pager_button_right', 'button[title="\u4e0b\u4e00\u7ae0"]', '.readerFooter_button', '.nextChapter', '.next_chapter', 'a[rel="next"]']
      : ['.renderTarget_pager_button:not(.renderTarget_pager_button_right)', 'button[title="\u4e0a\u4e00\u7ae0"]', '.readerHeaderButton', '.prevChapter', '.prev_chapter', 'a[rel="prev"]'];
    var i;
    for (i = 0; i < sels.length; i++) {
      try {
        var el = doc.querySelector(sels[i]);
        if (el && !isInsideWb(el)) {
          return el;
        }
      } catch (e) {}
    }
    return findNativeButtonByText(dir === 'next' ? ['\u4e0b\u4e00\u7ae0', '\u4e0b\u4e00\u9875', '\u540e\u4e00\u7ae0'] : ['\u4e0a\u4e00\u7ae0', '\u4e0a\u4e00\u9875', '\u524d\u4e00\u7ae0']);
  }

  function clickNativeNav(dir) {
    var el = findNavControl(dir);
    if (!el) {
      return false;
    }
    try {
      if (el.tagName && el.tagName.toUpperCase() === 'A' && el.href && el.href.indexOf('javascript:') !== 0) {
        win.location.href = el.href;
      } else {
        el.click();
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function maybePrefetchNextChapter() {
    var nextEl = findNavControl('next');
    if (!nextEl || !nextEl.href || nextEl.href.indexOf('http') !== 0) {
      return;
    }
    if (state.prefetchedUrl === nextEl.href) {
      return;
    }
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', nextEl.href, true);
      xhr.send(null);
      state.prefetchedUrl = nextEl.href;
    } catch (e) { /* Prefetch is optional on older browsers. */ }
  }

  function openNativeCatalog() {
    closePanel();
    var el = doc.getElementById('readerToolBar_catalog') || doc.querySelector('button.readerControls_item.catalog, [title="\u76ee\u5f55"], .catalog_btn, #catalogBtn') || findNativeButtonByText(['\u76ee\u5f55']);
    if (el) {
      try {
        el.click();
        return;
      } catch (e) {}
    }
    showToast('\u672a\u627e\u5230\u539f\u751f\u76ee\u5f55\u6309\u94ae');
  }

  function goToShelf() {
    closePanel();
    var el = doc.querySelector('a.readerTopBar_home, a[href*="shelf"]') || findNativeButtonByText(['\u6211\u7684\u4e66\u67b6', '\u4e66\u67b6', '\u9996\u9875']);
    if (el && el.href) {
      win.location.href = el.href;
      return;
    }
    if (win.location.pathname.indexOf('/wrwebsimplenjlogic') === 0) {
      win.location.href = '/wrwebsimplenjlogic/shelf';
    } else {
      win.location.href = '/web/shelf';
    }
  }

  function switchToEinkEdition() {
    closePanel();
    win.location.href = 'https://ink.weread.qq.com/';
  }

  // --- Footer, Toast & Floating Entry ---

  function showToast(msg) {
    var el = doc.getElementById('wb-toast');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'wb-toast';
      doc.body.appendChild(el);
    }
    el.innerHTML = '';
    el.appendChild(doc.createTextNode(msg));
    el.style.display = 'block';
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
    }
    state.toastTimer = setTimeout(function () {
      el.style.display = 'none';
    }, 1800);
  }

  function ensureFooter() {
    var ft = doc.getElementById('wb-footer');
    if (!ft) {
      ft = doc.createElement('div');
      ft.id = 'wb-footer';
      var l = doc.createElement('div'); l.className = 'wb-ft-cell wb-ft-l'; l.id = 'wb-ft-l';
      var c = doc.createElement('div'); c.className = 'wb-ft-cell wb-ft-c'; c.id = 'wb-ft-c';
      var r = doc.createElement('div'); r.className = 'wb-ft-cell wb-ft-r'; r.id = 'wb-ft-r';
      ft.appendChild(l);
      ft.appendChild(c);
      ft.appendChild(r);
      ft.onclick = function () {
        togglePanel();
      };
      doc.body.appendChild(ft);
    }
    state.footerEl = ft;
    return ft;
  }

  // The native bar clips everything after the first row. Check the last
  // floated item, since the bar's scrollHeight also includes page padding.
  function fitInkToolbar() {
    var bar = doc.getElementById('readerToolBar');
    var action = doc.getElementById('wb-native-action');
    if (!bar || !action || action.parentNode !== bar || hasClass(bar, 'readerToolBar_EditMode')) { return; }
    removeClass(bar, 'wb-small');
    removeClass(bar, 'wb-compact');
    if (action.offsetTop > 0) {
      addClass(bar, 'wb-compact');
      if (action.offsetTop > 0) { addClass(bar, 'wb-small'); }
    }
  }

  function updateFooter() {
    var fab = doc.getElementById('wb-fab');
    if (state.mode === 'native') {
      var toolbar = doc.getElementById('readerToolBar');
      fab = doc.getElementById('wb-native-action');
      if (!fab) {
        fab = doc.createElement('span');
        fab.id = 'wb-native-action';
      }
      var parent = toolbar || doc.body;
      if (fab.parentNode !== parent) { parent.appendChild(fab); }
      fab.className = toolbar ? 'readerToolBar_catalog' : '';
      fab.style.cssText = toolbar ? 'font-weight:bold;' : 'position:fixed;bottom:8px;right:8px;background:white;z-index:99991;';
      fab.textContent = state.cfg.enabled ? '\u6392\u7248' : '\u7f8e\u5316';
      fitInkToolbar();
      bindAction(fab, function () {
        if (!state.cfg.enabled) {
          state.cfg.enabled = true;
          saveSettings();
          if (savedInkIndex >= 0 || inkLayoutChanged(state.cfg, DEFAULT_CFG)) { win.location.reload(); return; }
          applyAll(false);
        }
        togglePanel();
      });
      return;
    }
    if (!state.cfg.enabled) {
      if (state.footerEl) {
        state.footerEl.style.display = 'none';
      }
      if (!fab) {
        fab = doc.createElement('div');
        fab.id = 'wb-fab';
        fab.onclick = function () {
          state.cfg.enabled = true;
          saveSettings();
          applyAll(false);
          showToast('\u5df2\u6062\u590d\u7f8e\u5316\u6392\u7248');
        };
        doc.body.appendChild(fab);
      }
      fab.innerHTML = '\u5f00\u542f\u7f8e\u5316';
      fab.style.display = 'block';
      return;
    }

    if (state.mode === 'dom' || state.mode === 'canvas') {
      if (fab) {
        fab.style.display = 'none';
      }
      var ft = ensureFooter();
      ft.style.display = 'table';
      var l = doc.getElementById('wb-ft-l');
      var c = doc.getElementById('wb-ft-c');
      var r = doc.getElementById('wb-ft-r');

      var titleTxt = state.chapterTitle || '\u5fae\u4fe1\u8bfb\u4e66';
      if (titleTxt.length > 12) {
        titleTxt = titleTxt.substring(0, 12) + '...';
      }
      l.innerHTML = '';
      l.appendChild(doc.createTextNode(titleTxt));

      var chapTxt = (state.chapterCur && state.chapterTotal)
        ? (state.chapterCur + ' / ' + state.chapterTotal + ' \u7ae0')
        : (state.mode === 'canvas' ? '\u684c\u9762\u7248\u8f85\u52a9' : '\u8f7b\u70b9\u4e2d\u95f4\u8c03\u6392\u7248');
      c.innerHTML = '';
      c.appendChild(doc.createTextNode(chapTxt));

      var pageTxt = state.mode === 'dom'
        ? ('\u672c\u7ae0 ' + (state.pageIndex + 1) + ' / ' + state.pages.length + ' \u9875')
        : '\u70b9\u51fb\u83dc\u5355';
      r.innerHTML = '';
      r.appendChild(doc.createTextNode(pageTxt));
    } else {
      if (state.footerEl) {
        state.footerEl.style.display = 'none';
      }
      if (!fab) {
        fab = doc.createElement('div');
        fab.id = 'wb-fab';
        fab.onclick = function () {
          togglePanel();
        };
        doc.body.appendChild(fab);
      }
      fab.innerHTML = '\u6392\u7248\u8bbe\u7f6e';
      fab.style.display = 'block';
    }
  }

  // --- Settings Panel UI ---

  function ensurePanel() {
    var root = doc.getElementById('wb-root');
    if (!root) {
      root = doc.createElement('div');
      root.id = 'wb-root';
      doc.body.appendChild(root);
    }
    return root;
  }

  function openPanel(view) {
    if (inkWipe) { inkWipe.stop(); }
    state.panelOpen = true;
    state.panelView = view || 'main';
    renderPanel();
    ensurePanel().style.display = 'block';
  }

  function closePanel() {
    state.panelOpen = false;
    if (inkDraft && inkIndex !== savedInkIndex) {
      inkIndex = savedInkIndex;
      applyReaderStyles();
    }
    inkDraft = null;
    var root = doc.getElementById('wb-root');
    if (root) {
      root.style.display = 'none';
    }
    if (state.dirtyLayout && state.mode === 'dom' && state.cfg.enabled) {
      computePagination(true);
    }
  }

  function togglePanel() {
    if (state.panelOpen) {
      closePanel();
    } else {
      openPanel('main');
    }
  }

  function bindAction(el, fn) {
    if (!el) {
      return;
    }
    el.onclick = function (e) {
      if (e && e.stopPropagation) {
        e.stopPropagation();
      }
      fn();
    };
  }

  function updateSetting(key, val, needsRepaginate) {
    state.cfg[key] = val;
    state.cfg = sanitizeCfg(state.cfg);
    saveSettings();
    applyReaderStyles();
    if (needsRepaginate && state.mode === 'dom' && state.cfg.enabled) {
      state.dirtyLayout = true;
    }
    renderPanel();
  }

  function inFullscreen() {
    return doc.fullscreenElement || doc.webkitFullscreenElement;
  }

  function toggleFullscreen() {
    var el = doc.documentElement;
    function failed() { showToast('\u6d4f\u89c8\u5668\u672a\u5141\u8bb8\u5168\u5c4f'); }
    try {
      var result;
      if (inFullscreen()) {
        result = (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      } else if (el.requestFullscreen) {
        result = el.requestFullscreen({navigationUI: 'hide'});
      } else {
        result = el.webkitRequestFullscreen();
      }
      if (result && result.then) {
        result.then(null, failed);
      }
    } catch (err) {
      failed();
    }
  }

  var inkDraft = null;

  function inkLayoutChanged(a, b) {
    return a.inkLine !== b.inkLine || a.inkMargin !== b.inkMargin ||
      a.inkParagraph !== b.inkParagraph || a.inkIndent !== b.inkIndent;
  }

  function renderInkPanel(root) {
    var cfg = state.cfg;
    if (directTurn) { root.className = 'wb-kpw1'; }
    if (!inkDraft) {
      inkDraft = {inkLine: cfg.inkLine, inkMargin: cfg.inkMargin,
        inkParagraph: cfg.inkParagraph, inkIndent: cfg.inkIndent};
    }
    var changed = inkIndex !== savedInkIndex || inkLayoutChanged(inkDraft, cfg);
    var handlers = {};
    function button(id, label, active, fn) {
      handlers[id] = function () {
        if (changed && (id === 'fullscreen' || id === 'act-refresh-now')) {
          showToast('\u8bf7\u5148\u70b9\u5de6\u4e0a\u89d2\u201c\u5e94\u7528\u6392\u7248\u201d');
          return;
        }
        fn();
      };
      return '<span class="wb-btn' + (active ? ' wb-btn-dark' : '') + '" id="wb-' + id + '">' + escapeHtml(label) + '</span>';
    }
    function row(label, controls, extra) {
      return '<div class="wb-row"><div class="wb-row-l">' + label + '</div><div class="wb-row-r ' +
        (extra || '') + '">' + controls + '</div></div>';
    }
    function stepper(label, key, text, step, min, max) {
      function adjust(delta) {
        if (key === 'inkWeight') {
          updateSetting(key, cfg.inkWeight + delta, false);
        } else {
          inkDraft[key] = clamp(inkDraft[key] + delta, min, max);
          renderPanel();
        }
      }
      return row(label, button(key + '-dec', '\u2212', false, function () { adjust(-step); }) +
        '<span class="wb-val">' + text + '</span>' +
        button(key + '-inc', '+', false, function () { adjust(step); }));
    }
    function mount(markup) {
      root.innerHTML = markup;
      if (state.panelView === 'ink-fonts') { root.scrollTop = 0; }
      for (var key in handlers) {
        if (handlers.hasOwnProperty(key)) { bindAction(doc.getElementById('wb-' + key), handlers[key]); }
      }
    }
    function showFonts(page) {
      fontPage = page;
      state.panelView = 'ink-fonts';
      renderPanel();
    }
    function fontItem(index) {
      var face = inkFonts[index], selected = index === inkIndex;
      var source = !face ? '微信读书' : face.cached ? '已转换' : face.personal ? '我的字体' : face.system ? '系统字体' : '扩展字体';
      var sample = SAMPLE_SHORT, family = face && face.css;
      // Render cached previews in the same slot encoding as the reading layer.
      // A bundled face has no second, unconverted font on the device.
      if ((face && face.cached || !family && (!face || selected)) && inkTable.length === 0x5200) {
        if (!family) { family = face ? 'WBInk' + index + ', fzys' : 'fzys'; }
        sample = sample.replace(/[\u4e00-\u9fff]/g, function (ch) {
          var slot = inkTable.indexOf(ch);
          return slot < 0 ? ch : String.fromCharCode(0x4e00 + slot);
        });
      }
      handlers['ink-' + index] = function () { if (!selected) { chooseInkFont(index); } };
      return '<div class="wb-ink-font-item" id="wb-ink-' + index + '"><span class="wb-ink-font-mark">' +
        (selected ? '已选' : '') + '</span><span class="wb-ink-font-name"><b>' +
        escapeHtml(face ? face.name : '原版') + '</b><small>' + source + '</small></span>' +
        '<span class="wb-ink-font-sample"' + (family ? ' style="font-family:' + escapeHtml(family) + '"' : '') + '>' +
        (family ? escapeHtml(sample) : '点按预览') + '</span></div>';
    }
    if (state.panelView === 'ink-fonts') {
      var pages = Math.ceil((inkFonts.length + 1) / pageSize);
      var list = '<div class="wb-head wb-ink-head"><div class="wb-head-cell wb-head-l">' +
        button('font-back', '返回', false, function () { openPanel('main'); }) +
        '</div><div class="wb-head-cell wb-head-c">字体 ' + (fontPage + 1) + ' / ' + pages +
        '</div><div class="wb-head-cell wb-head-r">' +
        button('act-close', changed ? '应用排版' : '完成', changed, finish) +
        '</div></div><div class="wb-ink-font-list">';
      var first = fontPage * pageSize - 1;
      for (var f = first; f < Math.min(first + pageSize, inkFonts.length); f++) { list += fontItem(f); }
      if (pages > 1) {
        list += '<div class="wb-ink-font-pages">' +
          (fontPage ? button('font-prev', '上一页', false, function () { showFonts(fontPage - 1); }) : '') +
          (fontPage + 1 < pages ? button('font-next', '下一页', false, function () { showFonts(fontPage + 1); }) : '') + '</div>';
      }
      mount(list + '</div>');
      return;
    }
    function faceButton(index) {
      var face = inkFonts[index];
      var label = face ? face.name : '\u539f\u7248';
      return button('ink-' + index, label, index === inkIndex, function () { chooseInkFont(index); });
    }
    var deviceTurns = localDisplay && localDisplay.controlsTurns();
    var fb = deviceTurns && localDisplay.framebuffer;
    var wipe = fb || inkWipe;
    function speedButton(ms, label) {
      return button('speed-' + ms, label, fb.delay === ms, function () {
        fb.select(fb.steps, ms);
        renderPanel();
      });
    }
    function wipeButton(steps) {
      return button('wipe-' + steps, steps ? steps + ' 步' : '关', steps === wipe.steps, function () {
        wipe.select(steps);
        applyReaderStyles();
        renderPanel();
      });
    }
    function finish() {
      if (!changed) { closePanel(); return; }
      if (inkIndex !== savedInkIndex) { saveInkFont(); }
      state.cfg = mergeObj(cfg, inkDraft);
      saveSettings();
      closePanel();
      win.location.reload();
    }
    function disable() {
      cfg.enabled = false;
      saveSettings();
      closePanel();
      if (savedInkIndex >= 0 || inkLayoutChanged(state.cfg, DEFAULT_CFG)) { win.location.reload(); return; }
      applyReaderStyles();
      updateFooter();
    }

    var html = '<div class="wb-head wb-ink-head"><div class="wb-head-cell wb-head-l">' +
      button('act-close', changed ? '\u5e94\u7528\u6392\u7248' : '\u5b8c\u6210', changed, finish) +
      '</div><div class="wb-head-cell wb-head-c">\u6392\u7248\u8bbe\u7f6e</div><div class="wb-head-cell wb-head-r">' +
      button('ink-disable', '\u5173\u95ed\u7f8e\u5316', false, disable) + '</div></div><div class="wb-body wb-ink-body">';
    if (inkFonts.length && devicePicker) {
      var current = inkFonts[inkIndex];
      html += row('字体', button('font-picker', (current ? current.name : '原版') + '  ›', false, function () {
        showFonts(Math.floor((inkIndex + 1) / pageSize));
      }));
    } else if (inkFonts.length) {
      var faces = faceButton(-1);
      for (var i = 0; i < inkFonts.length; i++) { faces += faceButton(i); }
      html += row('\u5b57\u4f53', faces, 'wb-faces');
    }
    html += stepper('\u5b57\u91cd', 'inkWeight', cfg.inkWeight, 1, 0, 5);
    html += stepper('\u884c\u8ddd', 'inkLine', (inkDraft.inkLine / 10).toFixed(1) + ' \u500d', 1, 12, 22);
    html += stepper('\u6bb5\u95f4\u8ddd', 'inkParagraph', (inkDraft.inkParagraph / 10).toFixed(1) + ' \u5b57', 2, 0, 30);
    html += row('\u6bb5\u9996\u7f29\u8fdb', button('ink-flush', '\u539f\u7248', !inkDraft.inkIndent, function () {
      inkDraft.inkIndent = false;
      renderPanel();
    }) + button('ink-indent', '\u4e24\u683c', inkDraft.inkIndent, function () {
      inkDraft.inkIndent = true;
      renderPanel();
    }));
    html += stepper('\u8fb9\u8ddd', 'inkMargin', inkDraft.inkMargin + ' pt', 2, 2, 28);
    var fullRefreshBtn = button('act-refresh-now', '\u5168\u5237', false, function () { closePanel(); triggerFullRefresh(true); });
    if (fb || (inkWipe && !deviceTurns)) {
      html += row(fb ? '屏幕分步刷新' : '模拟翻页',
        wipeButton(0) + wipeButton(4) + wipeButton(6) + wipeButton(8) + wipeButton(12));
      if (fb && fb.steps) {
        html += row('翻页速度', speedButton(5, '快速') + speedButton(10, '标准') + speedButton(20, '舒缓'));
      }
    }
    var device = paperwhite || localDisplay;
    if (device) {
      if (device.supported && (!localDisplay || device.fullscreen())) {
        var swipeOn = !!device.enabled();
        html += row(localDisplay ? '原生翻页' : '翻页动画',
          button('swipe-off', '\u5173', !swipeOn, function () {
            if (device.enabled()) {
              device.toggle();
              renderPanel();
            }
          }) + button('swipe-on', '\u5f00', swipeOn, function () {
            if (!device.enabled()) {
              device.toggle();
              renderPanel();
            }
          }));
        if (swipeOn) {
          html += row('触发时机',
            button('swipe-touch', '松手时 0.2.0', device.timing() === 'touch', function () {
              device.setTiming('touch');
              renderPanel();
            }) + button('swipe-paint', '换页后 0.3.0', device.timing() === 'paint', function () {
              device.setTiming('paint');
              renderPanel();
            }));
        }
      }
      if (localDisplay && device.toggleScreen) {
        html += row('显示', button('fullscreen', device.fullscreen() ? '退出全屏' : '全屏', false, function () {
          closePanel();
          device.toggleScreen();
        }));
      }
      html += row('导航', fullRefreshBtn +
        button('shelf', '回书架', false, device.shelf) +
        button('quit', '退出到 Kindle', false, device.exit));
    } else {
      var tools = fullRefreshBtn;
      if ((doc.fullscreenEnabled && doc.documentElement.requestFullscreen && doc.exitFullscreen) ||
          (doc.webkitFullscreenEnabled && doc.documentElement.webkitRequestFullscreen && doc.webkitExitFullscreen)) {
        tools += button('fullscreen', inFullscreen() ? '\u9000\u51fa\u5168\u5c4f' : '\u5168\u5c4f', false, toggleFullscreen);
      }
      html += row('\u663e\u793a', tools);
    }
    mount(html + '</div>');
  }

  function renderPanel() {
    var root = ensurePanel();
    if (state.mode === 'native') { renderInkPanel(root); return; }
    var c = state.cfg;
    var activeFont = getActiveFont();
    var html = '';

    if (state.panelView === 'main') {
      html += '<div class="wb-head">';
      html += '<div class="wb-head-cell wb-head-l"><span class="wb-btn wb-btn-sm" id="wb-act-close">&lt; \u8fd4\u56de</span></div>';
      html += '<div class="wb-head-cell wb-head-c">\u6392\u7248\u8bbe\u7f6e</div>';
      html += '<div class="wb-head-cell wb-head-r"><span class="wb-btn wb-btn-sm" id="wb-act-margin">\u8fb9\u8ddd\u4e0e\u5237\u65b0 &gt;</span></div>';
      html += '</div>';

      html += '<div class="wb-body">';

      if (state.mode === 'canvas') {
        html += '<div class="wb-note">\u5f53\u524d\u4e3a\u5fae\u4fe1\u8bfb\u4e66\u684c\u9762 Canvas \u7248\uff0c\u5b57\u4f53/\u884c\u8ddd\u7531\u753b\u5e03\u56fa\u5b9a\uff1b\u5efa\u8bae\u5207\u6362\u5230\u58a8\u6c34\u5c4f\u7248\u83b7\u5f97\u5b8c\u6574\u6392\u7248\u63a7\u5236\u3002</div>';
        html += '<div class="wb-bar"><div class="wb-bar-cell"><span class="wb-btn wb-btn-dark" id="wb-act-eink">\u5207\u6362\u5230\u58a8\u6c34\u5c4f\u7248 (ink.weread.qq.com)</span></div></div>';
      }

      if (state.mode === 'dom' && state.keepPageFont) {
        html += '<div class="wb-note">\u6b63\u6587\u6cbf\u7528\u5fae\u4fe1\u8bfb\u4e66\u5b57\u4f53\uff0c\u907f\u514d\u9519\u5b57\u3002\u5b57\u53f7\u548c\u884c\u8ddd\u4ecd\u53ef\u8c03\u6574\u3002</div>';
      } else {
        html += '<div class="wb-row"><div class="wb-row-l">\u6b63\u6587\u5b57\u4f53</div><div class="wb-row-r"><span class="wb-btn" id="wb-act-fonts">' + escapeHtml(activeFont.name) + ' &gt;</span></div></div>';
      }
      if ((doc.fullscreenEnabled && doc.documentElement.requestFullscreen && doc.exitFullscreen) ||
          (doc.webkitFullscreenEnabled && doc.documentElement.webkitRequestFullscreen && doc.webkitExitFullscreen)) {
        html += '<div class="wb-row"><div class="wb-row-l">\u6d4f\u89c8\u5668\u663e\u793a</div><div class="wb-row-r"><span class="wb-btn" id="wb-fullscreen">' + (inFullscreen() ? '\u9000\u51fa\u5168\u5c4f' : '\u5168\u5c4f') + '</span></div></div>';
      } else {
        html += '<div class="wb-note">\u6b64\u6d4f\u89c8\u5668\u672a\u5f00\u653e\u7f51\u9875\u5168\u5c4f\uff0c\u5730\u5740\u680f\u7531\u7cfb\u7edf\u63a7\u5236\u3002</div>';
      }

      html += '<div class="wb-row"><div class="wb-row-l">\u52a0\u7c97</div><div class="wb-row-r"><span class="wb-btn' + (c.bold ? ' wb-btn-dark' : '') + '" id="wb-act-bold">' + (c.bold ? '\u5f00' : '\u5173') + '</span></div></div>';
      if (state.mode === 'dom' || state.mode === 'canvas') {
        html += '<div class="wb-row"><div class="wb-row-l">\u6b63\u6587\u5b57\u53f7 (12-28pt)</div><div class="wb-row-r"><span class="wb-btn" id="wb-fs-dec">-</span><span class="wb-val">' + c.fontSize + '</span><span class="wb-btn" id="wb-fs-inc">+</span></div></div>';

        html += '<div class="wb-row"><div class="wb-row-l">\u884c\u95f4\u8ddd</div><div class="wb-row-r"><span class="wb-btn" id="wb-ls-dec">-</span><span class="wb-val">' + c.lineSpacing + '</span><span class="wb-btn" id="wb-ls-inc">+</span></div></div>';

        html += '<div class="wb-row"><div class="wb-row-l">\u6bb5\u95f4\u8ddd</div><div class="wb-row-r"><span class="wb-btn" id="wb-ps-dec">-</span><span class="wb-val">' + c.paraSpacing + '</span><span class="wb-btn" id="wb-ps-inc">+</span></div></div>';

        html += '<div class="wb-row"><div class="wb-row-l">\u6bb5\u9996\u7f29\u8fdb / \u53bb\u9664\u7a7a\u884c</div><div class="wb-row-r">';
        html += '<span class="wb-btn' + (c.indent ? ' wb-btn-dark' : '') + '" id="wb-act-indent">\u7f29\u8fdb:' + (c.indent ? '\u5f00' : '\u5173') + '</span>';
        html += '<span class="wb-btn' + (c.removeBlank ? ' wb-btn-dark' : '') + '" id="wb-act-blank">\u53bb\u7a7a\u884c:' + (c.removeBlank ? '\u5f00' : '\u5173') + '</span>';
        html += '</div></div>';
      }

      html += '<div class="wb-bar">';
      if (state.mode === 'dom') {
        html += '<div class="wb-bar-cell"><span class="wb-btn' + (state.dirtyLayout ? ' wb-btn-dark' : '') + '" id="wb-act-repag">\u91cd\u65b0\u5206\u9875</span></div>';
      }
      html += '<div class="wb-bar-cell"><span class="wb-btn" id="wb-act-cat">\u76ee\u5f55</span></div>';
      html += '<div class="wb-bar-cell"><span class="wb-btn" id="wb-act-shelf">\u4e66\u67b6</span></div>';
      html += '<div class="wb-bar-cell"><span class="wb-btn" id="wb-act-restore">\u6062\u590d\u539f\u7248</span></div>';
      html += '</div>';

      html += '</div>';
      root.innerHTML = html;

      bindAction(doc.getElementById('wb-act-close'), closePanel);
      bindAction(doc.getElementById('wb-fullscreen'), toggleFullscreen);
      bindAction(doc.getElementById('wb-act-margin'), function () { openPanel('margin'); });
      bindAction(doc.getElementById('wb-act-fonts'), function () { openPanel('fonts'); });
      bindAction(doc.getElementById('wb-act-eink'), switchToEinkEdition);
      bindAction(doc.getElementById('wb-fs-dec'), function () { updateSetting('fontSize', c.fontSize - 1, true); });
      bindAction(doc.getElementById('wb-fs-inc'), function () { updateSetting('fontSize', c.fontSize + 1, true); });
      bindAction(doc.getElementById('wb-act-bold'), function () { updateSetting('bold', !c.bold, true); });
      bindAction(doc.getElementById('wb-ls-dec'), function () { updateSetting('lineSpacing', c.lineSpacing - 1, true); });
      bindAction(doc.getElementById('wb-ls-inc'), function () { updateSetting('lineSpacing', c.lineSpacing + 1, true); });
      bindAction(doc.getElementById('wb-ps-dec'), function () { updateSetting('paraSpacing', c.paraSpacing - 1, true); });
      bindAction(doc.getElementById('wb-ps-inc'), function () { updateSetting('paraSpacing', c.paraSpacing + 1, true); });
      bindAction(doc.getElementById('wb-act-indent'), function () { updateSetting('indent', !c.indent, true); });
      bindAction(doc.getElementById('wb-act-blank'), function () { updateSetting('removeBlank', !c.removeBlank, true); });
      bindAction(doc.getElementById('wb-act-repag'), function () {
        computePagination(true);
        showToast('\u5df2\u91cd\u65b0\u5206\u9875 (' + state.pages.length + ' \u9875)');
        renderPanel();
      });
      bindAction(doc.getElementById('wb-act-cat'), openNativeCatalog);
      bindAction(doc.getElementById('wb-act-shelf'), goToShelf);
      bindAction(doc.getElementById('wb-act-restore'), function () {
        state.cfg.enabled = false;
        saveSettings();
        closePanel();
        unmountDomViewport();
        applyReaderStyles();
        updateFooter();
        showToast('\u5df2\u6062\u590d\u539f\u7248\u9875\u9762');
      });
    } else if (state.panelView === 'margin') {
      html += '<div class="wb-head">';
      html += '<div class="wb-head-cell wb-head-l"><span class="wb-btn wb-btn-sm" id="wb-act-back">&lt; \u8fd4\u56de</span></div>';
      html += '<div class="wb-head-cell wb-head-c">\u9875\u8fb9\u8ddd\u4e0e\u5237\u65b0</div>';
      html += '<div class="wb-head-cell wb-head-r"><span class="wb-btn wb-btn-sm" id="wb-act-refresh-now">\u7acb\u5373\u5168\u5237</span></div>';
      html += '</div>';

      html += '<div class="wb-body">';

      html += '<div class="wb-row"><div class="wb-row-l">\u5de6\u53f3\u9875\u8fb9\u8ddd (4-32pt)</div><div class="wb-row-r"><span class="wb-btn" id="wb-mx-dec">-</span><span class="wb-val">' + c.marginX + '</span><span class="wb-btn" id="wb-mx-inc">+</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u4e0a\u4e0b\u9875\u8fb9\u8ddd (2-24pt)</div><div class="wb-row-r"><span class="wb-btn" id="wb-my-dec">-</span><span class="wb-val">' + c.marginY + '</span><span class="wb-btn" id="wb-my-inc">+</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u53bb\u9664\u5212\u7ebf</div><div class="wb-row-r"><span class="wb-btn' + (c.hideUnderline ? ' wb-btn-dark' : '') + '" id="wb-act-ul">' + (c.hideUnderline ? '\u5f00' : '\u5173') + '</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u5168\u5237\u95f4\u9694 (\u9875)</div><div class="wb-row-r"><span class="wb-btn" id="wb-rf-dec">-</span><span class="wb-val">' + c.refreshEvery + '</span><span class="wb-btn" id="wb-rf-inc">+</span></div></div>';

      html += '<div class="wb-note">0 \u5173\u95ed\uff0c1 \u6bcf\u9875\u5168\u5237\uff0c\u6700\u591a\u95f4\u9694 20 \u9875\uff1b\u5efa\u8bae\u8bbe\u4e3a 5 \u51cf\u8f7b\u6b8b\u5f71\u3002</div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u6309\u9700\u9884\u53d6\u4e0b\u7ae0</div><div class="wb-row-r"><span class="wb-btn' + (c.prefetchNext ? ' wb-btn-dark' : '') + '" id="wb-act-pre">' + (c.prefetchNext ? '\u5f00' : '\u5173') + '</span></div></div>';

      html += '<div class="wb-note">Kindle WeRead Beauty v' + VERSION + '</div>';
      html += '</div>';
      root.innerHTML = html;

      bindAction(doc.getElementById('wb-act-back'), function () { openPanel('main'); });
      bindAction(doc.getElementById('wb-act-refresh-now'), function () {
        closePanel();
        triggerFullRefresh(true);
      });
      bindAction(doc.getElementById('wb-mx-dec'), function () { updateSetting('marginX', c.marginX - 2, true); });
      bindAction(doc.getElementById('wb-mx-inc'), function () { updateSetting('marginX', c.marginX + 2, true); });
      bindAction(doc.getElementById('wb-my-dec'), function () { updateSetting('marginY', c.marginY - 2, true); });
      bindAction(doc.getElementById('wb-my-inc'), function () { updateSetting('marginY', c.marginY + 2, true); });
      bindAction(doc.getElementById('wb-act-ul'), function () { updateSetting('hideUnderline', !c.hideUnderline, false); });
      bindAction(doc.getElementById('wb-rf-dec'), function () { updateSetting('refreshEvery', c.refreshEvery - 1, false); });
      bindAction(doc.getElementById('wb-rf-inc'), function () { updateSetting('refreshEvery', c.refreshEvery + 1, false); });
      bindAction(doc.getElementById('wb-act-pre'), function () { updateSetting('prefetchNext', !c.prefetchNext, false); });
    } else if (state.panelView === 'fonts') {
      html += '<div class="wb-head">';
      html += '<div class="wb-head-cell wb-head-l"><span class="wb-btn wb-btn-sm" id="wb-act-back">&lt; \u8fd4\u56de</span></div>';
      html += '<div class="wb-head-cell wb-head-c">\u6b63\u6587\u5b57\u4f53</div>';
      html += '<div class="wb-head-cell wb-head-r"></div>';
      html += '</div>';

      html += '<div class="wb-body">';
      html += '<div class="wb-sample-box" style="' + (activeFont.css ? ('font-family:' + activeFont.css + ';') : '') + (c.bold ? 'font-weight:700;' : '') + '">' + SAMPLE_TEXT + '</div>';

      var i;
      for (i = 0; i < state.fonts.length; i++) {
        var f = state.fonts[i];
        var isSel = (f.id === c.fontId);
        html += '<div class="wb-font-item' + (isSel ? ' wb-font-item-active' : '') + '" data-wb-font-idx="' + i + '">';
        html += '<div class="wb-font-name">' + (isSel ? '\u2713 ' : '') + escapeHtml(f.name) + '</div>';
        html += '<div class="wb-font-sample" style="' + (f.css ? ('font-family:' + f.css + ';') : '') + '">' + SAMPLE_SHORT + '</div>';
        html += '</div>';
      }

      html += '</div>';
      root.innerHTML = html;

      bindAction(doc.getElementById('wb-act-back'), function () { openPanel('main'); });
      var fontItems = root.querySelectorAll('.wb-font-item');
      for (i = 0; i < fontItems.length; i++) {
        (function (itemEl) {
          bindAction(itemEl, function () {
            var idx = parseInt(itemEl.getAttribute('data-wb-font-idx'), 10);
            var chosen = state.fonts[idx];
            if (chosen) {
              state.cfg.fontId = chosen.id;
              state.cfg.fontName = chosen.name;
              saveSettings();
              applyReaderStyles();
              state.dirtyLayout = true;
              renderPanel();
            }
          });
        })(fontItems[i]);
      }
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // --- Tap Zones & Keyboard Page Turn ---

  function turnPage(dir) {
    if (state.mode === 'dom') {
      goToPage(state.pageIndex + (dir === 'next' ? 1 : -1), true);
    } else if (state.mode === 'canvas') {
      if (!clickNativeNav(dir)) {
        var step = Math.round(getWinHeight() * 0.88);
        win.scrollBy(0, dir === 'next' ? step : -step);
      }
      onPageTurned();
    }
  }

  function isNativeModalOpen() {
    var modal = doc.querySelector('.readerCatalog, .wr_mask_Show, .login_dialog_container, .wr_dialog_container');
    if (!modal) {
      return false;
    }
    try {
      var cs = win.getComputedStyle ? win.getComputedStyle(modal, null) : modal.currentStyle;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) {
        return false;
      }
    } catch (e) {}
    return (modal.offsetWidth > 0 || modal.offsetHeight > 0);
  }

  function onDocClick(e) {
    if (!state.cfg.enabled) {
      return;
    }
    if (state.mode !== 'dom' && state.mode !== 'canvas') {
      return;
    }
    e = e || win.event;
    var target = e.target || e.srcElement;
    if (isInsideWb(target)) {
      return;
    }
    if (state.panelOpen) {
      closePanel();
      return;
    }
    if (isNativeModalOpen() || isInteractiveEl(target)) {
      return;
    }

    var x = typeof e.clientX === 'number' ? e.clientX : 0;
    var w = getWinWidth();
    if (x < w * 0.32) {
      turnPage('prev');
    } else if (x > w * 0.68) {
      turnPage('next');
    } else {
      togglePanel();
    }
  }

  function onKeyDown(e) {
    if (!state.cfg.enabled) {
      return;
    }
    if (state.mode !== 'dom' && state.mode !== 'canvas') {
      return;
    }
    e = e || win.event;
    var code = e.keyCode || e.which;
    // Left / Up / PageUp / Kindle Prev
    if (code === 37 || code === 38 || code === 33 || code === 61440) {
      if (e.preventDefault) { e.preventDefault(); }
      turnPage('prev');
    } else if (code === 39 || code === 40 || code === 34 || code === 32 || code === 61441) {
      // Right / Down / PageDown / Space / Kindle Next
      if (e.preventDefault) { e.preventDefault(); }
      turnPage('next');
    }
  }

  // --- Lifecycle & SPA Change Watcher ---

  function applyAll(keepRatio) {
    state.mode = detectMode();
    if (state.mode !== 'native') { lockViewport(); }
    injectBaseUiCss();
    extractChapterMeta();
    applyReaderStyles();

    if (state.mode === 'dom' && state.cfg.enabled) {
      mountDomViewport();
      computePagination(!!keepRatio);
      if (!state.clipEl.offsetHeight || !state.contentEl.getBoundingClientRect().height) {
        // Do not persist a failed layout or leave the reader on an empty screen.
        state.cfg.enabled = false;
        unmountDomViewport();
        applyReaderStyles();
        showToast('\u6392\u7248\u533a\u57df\u4e0d\u53ef\u89c1\uff0c\u5df2\u6062\u590d\u539f\u7248');
      }
      state.lastTextSig = trimStr((state.contentEl.textContent || '').substring(0, 120));
    } else {
      unmountDomViewport();
    }

    updateFooter();
  }

  function startWatcher() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
    }
    state.pollTimer = setInterval(function () {
      var curUrl = win.location.href;
      var changed = (curUrl !== state.lastUrl);

      // The ink reader can replace its toolbar without changing the URL.
      if (!changed && state.mode === 'native') {
        var bar = doc.getElementById('readerToolBar');
        var action = doc.getElementById('wb-native-action');
        // Mesquite lacks MutationObserver. The site's onload handler adds
        // inline padding after our first pass, including on the same node.
        if (bar !== inkToolbar || (!toolbarObserver && toolbarPadding(bar) !== inkToolbarPadding)) {
          applyReaderStyles();
        }
        if (!action || !action.onclick || action.parentNode !== (bar || doc.body)) { updateFooter(); }
      }
      if (!changed && state.mode === 'native' && state.cfg.enabled && inkFonts[inkIndex] &&
          inkFonts[inkIndex].system && !inkFonts[inkIndex].cached) {
        watchSystemGlyphs(doc.getElementById('readerContentRenderContainer'));
      }
      if (!changed && state.mode === 'dom' && state.contentEl) {
        var sig = trimStr((state.contentEl.textContent || '').substring(0, 120));
        if (sig && sig !== state.lastTextSig) {
          changed = true;
        }
      }

      if (!changed && state.mode === 'other') {
        var nextMode = detectMode();
        if (nextMode !== 'other') {
          changed = true;
        }
      }

      if (changed) {
        state.lastUrl = curUrl;
        state.prefetchedUrl = '';
        setTimeout(function () {
          applyAll(false);
        }, 250);
      }
    }, 800);
  }

  function init() {
    initInkFonts();
    loadSettings();

    if (doc.addEventListener) {
      if (!paperwhite) {
        if (win.__WB_WIPE_ONLY__) {
          win.__WB_WIPE_ONLY__.dispose();
          delete win.__WB_WIPE_ONLY__;
          var menu = doc.getElementById('wb-wipe-menu');
          if (menu) { menu.parentNode.removeChild(menu); }
        }
        // On Mesquite 5.6.1.1 even a previously saved wipe must not arm
        // the replaceChild hook. Leave the original reader in charge.
        if (!directTurn) {
          inkWipe = createInkWipe(win, doc, function () {
            return state.mode === 'native' && state.cfg.enabled && !state.panelOpen &&
              !(localDisplay && localDisplay.controlsTurns());
          });
        }
      }
      doc.addEventListener('click', onDocClick, false);
      doc.addEventListener('keydown', onKeyDown, false);
      var fullscreenChanged = function () {
        if (state.panelOpen) { closePanel(); }
        if (state.mode === 'dom' && state.cfg.enabled) { computePagination(true); }
      };
      doc.addEventListener('fullscreenchange', fullscreenChanged, false);
      doc.addEventListener('webkitfullscreenchange', fullscreenChanged, false);
      win.addEventListener('resize', function () {
        if (state.mode === 'native') { fitInkToolbar(); }
        if (state.mode === 'dom' && state.cfg.enabled) {
          computePagination(true);
        }
      }, false);
    }

    applyAll(false);
    if (state.mode === 'native' && state.cfg.enabled) { loadInkFace(false); }
    startWatcher();
  }

  win[INSTANCE_KEY] = {
    version: VERSION,
    togglePanel: togglePanel,
    openPanel: openPanel,
    closePanel: closePanel,
    repaginate: function () { computePagination(true); },
    fullRefresh: function () { triggerFullRefresh(true); },
    getState: function () { return state; }
  };

  if (doc.readyState === 'loading' && doc.addEventListener) {
    doc.addEventListener('DOMContentLoaded', init, false);
  } else {
    init();
  }
})(window, document);
