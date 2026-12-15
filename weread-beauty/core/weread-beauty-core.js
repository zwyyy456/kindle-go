/*
 * Kindle WeRead Beauty - Shared Core Engine (Strict ES5)
 * Compatible with legacy Kindle WebKit (KPW1 / Kindle 7 / KPW2-3, FW 5.4-5.15)
 * and modern Kindle Silk/Chromium browsers (KPW5 / Scribe, FW 5.16+).
 *
 * Supports:
 *   1. WeRead E-Ink / HTML DOM edition (wrwebsimplenjlogic / ink.weread.qq.com)
 *      - Full typography control, local & system fonts with sample preview,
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
  var SERVER_PREFIX = win.__WB_SERVER_PREFIX__ || '/__wb__';
  var HAS_SERVER = !!win.__WB_HAS_SERVER__;
  var SAMPLE_TEXT = '\u6625\u98ce\u660e\u6708\uff0c\u5c71\u6c34\u4eba\u5bb6\u3002';
  var SAMPLE_SHORT = '\u6625\u98ce\u660e\u6708';

  var DEFAULT_CFG = {
    enabled: true,
    fontId: 'original',
    fontName: '\u539f\u7248\u5b57\u4f53',
    fontSize: 16,          // 12 - 28 pt
    bold: false,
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
    { id: 'original', name: '\u539f\u7248\u5b57\u4f53', css: '', local: false },
    { id: 'sys-song', name: '\u5b8b\u4f53 (Songti)', css: '"STSong", "Songti SC", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif', local: false },
    { id: 'sys-hei', name: '\u9ed1\u4f53 (Heiti)', css: '"STHeiti", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif', local: false },
    { id: 'sys-kai', name: '\u6977\u4f53 (Kaiti)', css: '"STKaiti", "Kaiti SC", "KaiTi", "BiauKai", "LXGW WenKai", serif', local: false },
    { id: 'sys-yuan', name: '\u5706\u4f53 (Yuanti)', css: '"STYuanti", "Yuanti SC", "YouYuan", "Hiragino Maru Gothic ProN", sans-serif', local: false }
  ];

  var state = {
    cfg: cloneObj(DEFAULT_CFG),
    mode: 'other', // 'dom' | 'canvas' | 'login' | 'shelf' | 'other'
    fonts: SYSTEM_FONTS.slice(0),
    localFontCount: 0,
    fontPage: 0,
    fontsPerPage: 5,
    panelOpen: false,
    panelView: 'main', // 'main' | 'margin' | 'fonts'
    contentEl: null,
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

  function xhrRequest(method, url, body, cb) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      if (method === 'POST') {
        xhr.setRequestHeader('Content-Type', 'application/json; charset=utf-8');
      }
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4) {
          if (cb) {
            cb(xhr.status >= 200 && xhr.status < 300 ? null : new Error('HTTP ' + xhr.status), xhr.responseText);
          }
        }
      };
      xhr.send(body || null);
    } catch (e) {
      if (cb) {
        cb(e, '');
      }
    }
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

    if (HAS_SERVER) {
      xhrRequest('GET', SERVER_PREFIX + '/settings', null, function (err, text) {
        if (!err && text) {
          var parsed = safeParseJSON(text);
          if (parsed && typeof parsed === 'object') {
            state.cfg = sanitizeCfg(parsed);
            try {
              win.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.cfg));
            } catch (e2) {}
            applyAll(true);
          }
        }
      });
    }
  }

  function saveSettings() {
    try {
      win.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.cfg));
    } catch (e) {}
    if (HAS_SERVER) {
      xhrRequest('POST', SERVER_PREFIX + '/settings', JSON.stringify(state.cfg));
    }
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

  function getActiveFont() {
    var i;
    for (i = 0; i < state.fonts.length; i++) {
      if (state.fonts[i].id === state.cfg.fontId) {
        return state.fonts[i];
      }
    }
    return state.fonts[0];
  }

  function injectLocalFontFaces() {
    var css = '';
    var i;
    for (i = 0; i < state.fonts.length; i++) {
      var f = state.fonts[i];
      if (f.local && f.url && f.family) {
        var fmt = f.ext === 'otf' ? 'opentype' : 'truetype';
        css += '@font-face{font-family:"' + f.family + '";src:url("' + f.url + '") format("' + fmt + '");font-weight:normal;font-style:normal;}\n';
      }
    }
    setStyleEl('wb-local-fonts-style', css);
  }

  function loadLocalFonts() {
    if (!HAS_SERVER) {
      return;
    }
    xhrRequest('GET', SERVER_PREFIX + '/fonts.json', null, function (err, text) {
      if (err || !text) {
        return;
      }
      var data = safeParseJSON(text);
      if (!data || !data.fonts || !data.fonts.length) {
        return;
      }
      var list = [SYSTEM_FONTS[0]]; // original first
      var i;
      for (i = 0; i < data.fonts.length; i++) {
        var item = data.fonts[i];
        var fam = 'WBLocalFont_' + i;
        list.push({
          id: 'local:' + item.file,
          name: item.name || item.file,
          family: fam,
          css: '"' + fam + '", serif',
          url: item.url || (SERVER_PREFIX + '/fonts/' + encodeURIComponent(item.file)),
          ext: item.ext || 'ttf',
          local: true
        });
      }
      // Keep system fallback fonts after local fonts
      for (i = 1; i < SYSTEM_FONTS.length; i++) {
        list.push(SYSTEM_FONTS[i]);
      }
      state.fonts = list;
      state.localFontCount = data.fonts.length;
      injectLocalFontFaces();
      applyReaderStyles();
      if (state.panelOpen) {
        renderPanel();
      }
    });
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

  function applyReaderStyles() {
    var c = state.cfg;
    if (!c.enabled) {
      setStyleEl('wb-reader-style', '');
      removeClass(doc.documentElement, 'wb-active');
      removeClass(doc.body, 'wb-active');
      removeClass(doc.documentElement, 'wb-dom-locked');
      removeClass(doc.body, 'wb-dom-locked');
      return;
    }

    addClass(doc.documentElement, 'wb-active');
    addClass(doc.body, 'wb-active');

    var activeFont = getActiveFont();
    var fontRule = activeFont && activeFont.css ? ('font-family:' + activeFont.css + ' !important;') : '';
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
      if (isInsideWb(node)) {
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

    addClass(state.contentEl, 'wb-prose-root');
    stage.appendChild(state.contentEl);

    state.viewportEl = vp;
    state.clipEl = clip;
    state.stageEl = stage;
  }

  function unmountDomViewport() {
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
    var fl = doc.getElementById('wb-flash');
    if (!fl) {
      fl = doc.createElement('div');
      fl.id = 'wb-flash';
      doc.body.appendChild(fl);
    }

    if (HAS_SERVER) {
      xhrRequest('GET', SERVER_PREFIX + '/eips-refresh?t=' + (new Date().getTime()));
    }

    // Visual e-ink flash (black -> white -> clear) ensures ghosting clearance even without eips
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
    state.prefetchedUrl = nextEl.href;
    xhrRequest('GET', nextEl.href);
  }

  function openNativeCatalog() {
    closePanel();
    var el = doc.querySelector('button.readerControls_item.catalog, [title="\u76ee\u5f55"], .catalog_btn, #catalogBtn') || findNativeButtonByText(['\u76ee\u5f55']);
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
    if (HAS_SERVER) {
      win.location.href = '/wrwebsimplenjlogic/login';
    } else {
      win.location.href = 'https://ink.weread.qq.com/';
    }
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

  function updateFooter() {
    var fab = doc.getElementById('wb-fab');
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
    state.panelOpen = true;
    state.panelView = view || 'main';
    renderPanel();
    ensurePanel().style.display = 'block';
  }

  function closePanel() {
    state.panelOpen = false;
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

  function renderPanel() {
    var root = ensurePanel();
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

      html += '<div class="wb-row"><div class="wb-row-l">\u6b63\u6587\u5b57\u4f53</div><div class="wb-row-r"><span class="wb-btn" id="wb-act-fonts">' + escapeHtml(activeFont.name) + ' &gt;</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u6b63\u6587\u5b57\u53f7 (12-28pt)</div><div class="wb-row-r"><span class="wb-btn" id="wb-fs-dec">-</span><span class="wb-val">' + c.fontSize + '</span><span class="wb-btn" id="wb-fs-inc">+</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u52a0\u7c97</div><div class="wb-row-r"><span class="wb-btn' + (c.bold ? ' wb-btn-dark' : '') + '" id="wb-act-bold">' + (c.bold ? '\u5f00' : '\u5173') + '</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u884c\u95f4\u8ddd</div><div class="wb-row-r"><span class="wb-btn" id="wb-ls-dec">-</span><span class="wb-val">' + c.lineSpacing + '</span><span class="wb-btn" id="wb-ls-inc">+</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u6bb5\u95f4\u8ddd</div><div class="wb-row-r"><span class="wb-btn" id="wb-ps-dec">-</span><span class="wb-val">' + c.paraSpacing + '</span><span class="wb-btn" id="wb-ps-inc">+</span></div></div>';

      html += '<div class="wb-row"><div class="wb-row-l">\u9996\u884c\u7f29\u8fdb / \u53bb\u9664\u7a7a\u884c</div><div class="wb-row-r">';
      html += '<span class="wb-btn' + (c.indent ? ' wb-btn-dark' : '') + '" id="wb-act-indent">\u7f29\u8fdb:' + (c.indent ? '\u5f00' : '\u5173') + '</span>';
      html += '<span class="wb-btn' + (c.removeBlank ? ' wb-btn-dark' : '') + '" id="wb-act-blank">\u53bb\u7a7a\u884c:' + (c.removeBlank ? '\u5f00' : '\u5173') + '</span>';
      html += '</div></div>';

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

      html += '<div class="wb-note">Kindle WeRead Beauty v' + VERSION + (HAS_SERVER ? ' (\u672c\u5730\u4ee3\u7406\u6a21\u5f0f)' : ' (\u4e66\u7b7e\u811a\u672c\u6a21\u5f0f)') + '</div>';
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
      var totalPages = Math.max(1, Math.ceil(state.fonts.length / state.fontsPerPage));
      if (state.fontPage >= totalPages) {
        state.fontPage = totalPages - 1;
      }
      var start = state.fontPage * state.fontsPerPage;
      var end = Math.min(state.fonts.length, start + state.fontsPerPage);

      html += '<div class="wb-head">';
      html += '<div class="wb-head-cell wb-head-l"><span class="wb-btn wb-btn-sm" id="wb-act-back">&lt; \u8fd4\u56de</span></div>';
      html += '<div class="wb-head-cell wb-head-c">\u6b63\u6587\u5b57\u4f53</div>';
      html += '<div class="wb-head-cell wb-head-r">' + (state.fontPage + 1) + ' / ' + totalPages + '</div>';
      html += '</div>';

      html += '<div class="wb-body">';
      html += '<div class="wb-sample-box" style="' + (activeFont.css ? ('font-family:' + activeFont.css + ';') : '') + (c.bold ? 'font-weight:700;' : '') + '">' + SAMPLE_TEXT + '</div>';

      var i;
      for (i = start; i < end; i++) {
        var f = state.fonts[i];
        var isSel = (f.id === c.fontId);
        html += '<div class="wb-font-item' + (isSel ? ' wb-font-item-active' : '') + '" data-wb-font-idx="' + i + '">';
        html += '<div class="wb-font-name">' + (isSel ? '\u2713 ' : '') + escapeHtml(f.name) + '</div>';
        html += '<div class="wb-font-sample" style="' + (f.css ? ('font-family:' + f.css + ';') : '') + '">' + SAMPLE_SHORT + '</div>';
        html += '</div>';
      }

      if (totalPages > 1) {
        html += '<div class="wb-bar">';
        html += '<div class="wb-bar-cell"><span class="wb-btn" id="wb-fp-prev">\u4e0a\u4e00\u9875</span></div>';
        html += '<div class="wb-bar-cell"><span class="wb-btn" id="wb-fp-next">\u4e0b\u4e00\u9875</span></div>';
        html += '</div>';
      }

      var fontNote = HAS_SERVER
        ? ('\u672c\u5730\u5b57\u4f53 ' + state.localFontCount + ' \u6b3e\uff0c\u5c06 TTF/OTF \u653e\u5165 weread-beauty/fonts \u540e\u4ece\u4e66\u5e93\u91cd\u542f\u751f\u6548\u3002')
        : '\u4e66\u7b7e\u6a21\u5f0f\u4f7f\u7528 Kindle \u7cfb\u7edf\u5b57\u4f53\uff1b\u5982\u9700\u81ea\u5b9a\u4e49 TTF/OTF \u5b57\u4f53\u8bf7\u4f7f\u7528\u8d8a\u72f1 .sh \u7248\u6216\u5c40\u57df\u7f51\u4ee3\u7406\u3002';
      html += '<div class="wb-note">' + fontNote + '</div>';
      html += '</div>';
      root.innerHTML = html;

      bindAction(doc.getElementById('wb-act-back'), function () { openPanel('main'); });
      bindAction(doc.getElementById('wb-fp-prev'), function () {
        if (state.fontPage > 0) {
          state.fontPage--;
          renderPanel();
        }
      });
      bindAction(doc.getElementById('wb-fp-next'), function () {
        if (state.fontPage < totalPages - 1) {
          state.fontPage++;
          renderPanel();
        }
      });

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
    lockViewport();
    injectBaseUiCss();

    state.mode = detectMode();
    extractChapterMeta();
    applyReaderStyles();

    if (state.mode === 'dom' && state.cfg.enabled) {
      mountDomViewport();
      computePagination(!!keepRatio);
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
    loadSettings();
    loadLocalFonts();

    if (doc.addEventListener) {
      doc.addEventListener('click', onDocClick, false);
      doc.addEventListener('keydown', onKeyDown, false);
      win.addEventListener('resize', function () {
        if (state.mode === 'dom' && state.cfg.enabled) {
          computePagination(true);
        }
      }, false);
    }

    applyAll(false);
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
