#!/usr/bin/env node
/**
 * Automated verification for Kindle WeRead Beauty:
 *   1. Strict ES5 compatibility audit (KPW1 WebKit 534+ safe)
 *   2. Syntax parsing check on all JS sources & minified bookmarklets
 *   3. Simulated DOM execution test for both E-Ink HTML mode & Canvas mode
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

function stripStringsAndComments(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && code[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      while (i < n) {
        if (code[i] === '\\') { i += 2; continue; }
        if (code[i] === q) { i++; break; }
        i++;
      }
      out += '""';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function assertStrictES5(label, code) {
  // 1. Parse syntax
  new Function(code);

  // 2. Check forbidden ES6+ tokens outside comments/strings
  const stripped = stripStringsAndComments(code);
  const forbidden = [
    { re: /\blet\s+[A-Za-z_$]/, name: 'let declaration' },
    { re: /\bconst\s+[A-Za-z_$]/, name: 'const declaration' },
    { re: /=>/, name: 'arrow function' },
    { re: /`/, name: 'template literal' },
    { re: /\bclass\s+[A-Za-z_$]/, name: 'ES6 class' },
    { re: /\?\./, name: 'optional chaining' },
    { re: /\?\?/, name: 'nullish coalescing' },
    { re: /\bPromise\b/, name: 'Promise' },
    { re: /\bfetch\s*\(/, name: 'fetch()' },
    { re: /Object\.assign\b/, name: 'Object.assign' },
    { re: /\.includes\s*\(/, name: '.includes()' },
    { re: /\.startsWith\s*\(/, name: '.startsWith()' },
    { re: /\.endsWith\s*\(/, name: '.endsWith()' },
    { re: /\bfor\s*\([^)]*\bof\b/, name: 'for..of loop' }
  ];

  for (const rule of forbidden) {
    if (rule.re.test(stripped)) {
      throw new Error(`[ES5 Violation] ${label} uses ${rule.name}`);
    }
  }
  console.log(`  [PASS] Strict ES5 & syntax: ${label}`);
}

function createFakeDom(mode) {
  const storage = {};
  const listeners = {};
  const elementsById = {};

  function makeEl(tag, opts) {
    opts = opts || {};
    const el = {
      tagName: tag.toUpperCase(),
      id: opts.id || '',
      className: opts.className || '',
      style: {},
      children: [],
      parentNode: null,
      nextSibling: null,
      _text: opts.text || '',
      get textContent() {
        if (this._text) return this._text;
        return this.children.map(c => c.textContent || '').join(' ');
      },
      set textContent(v) { this._text = String(v); },
      get innerText() { return this.textContent; },
      set innerText(v) { this._text = String(v); },
      _html: '',
      get innerHTML() { return this._html; },
      set innerHTML(v) {
        this._html = String(v);
        if (!v) this.children = [];
      },
      href: opts.href || '',
      scrollHeight: opts.scrollHeight || 1800,
      offsetHeight: opts.offsetHeight || 40,
      offsetWidth: opts.offsetWidth || 600,
      offsetTop: opts.offsetTop || 0,
      attrs: opts.attrs || {},
      contains(node) {
        for (; node; node = node.parentNode) if (node === this) return true;
        return false;
      },
      clicked: 0,
      click() { this.clicked++; },
      getAttribute(k) { return this.attrs[k] || null; },
      removeAttribute(k) { delete this.attrs[k]; },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
        if (k === 'id') { this.id = String(v); elementsById[this.id] = this; }
      },
      appendChild(child) {
        if (child.parentNode && child.parentNode.children) {
          const idx = child.parentNode.children.indexOf(child);
          if (idx >= 0) child.parentNode.children.splice(idx, 1);
        }
        child.parentNode = this;
        if (this.children.length) {
          this.children[this.children.length - 1].nextSibling = child;
        }
        child.nextSibling = null;
        this.children.push(child);
        if (child.id) elementsById[child.id] = child;
        return child;
      },
      insertBefore(child, ref) {
        return this.appendChild(child);
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        child.parentNode = null;
        if (child.id && elementsById[child.id] === child) delete elementsById[child.id];
      },
      getElementsByTagName(t) {
        const target = t.toUpperCase();
        const res = [];
        function walk(node) {
          for (const c of node.children) {
            if (c.tagName === target) res.push(c);
            walk(c);
          }
        }
        walk(this);
        return res;
      },
      querySelectorAll(sel) {
        const res = [];
        const parts = sel.split(',').map(s => s.trim());
        function matches(node, s) {
          if (s.startsWith('#')) return node.id === s.slice(1);
          if (s.startsWith('.')) return (' ' + node.className + ' ').indexOf(' ' + s.slice(1) + ' ') !== -1;
          if (/^[a-z0-9]+$/i.test(s)) return node.tagName === s.toUpperCase();
          return false;
        }
        function walk(node) {
          for (const c of node.children) {
            if (parts.some(p => matches(c, p))) res.push(c);
            walk(c);
          }
        }
        walk(this);
        return res;
      },
      querySelector(sel) {
        const all = this.querySelectorAll(sel);
        return all[0] || null;
      },
      getBoundingClientRect() {
        return { top: this.offsetTop, height: this.offsetHeight, bottom: this.offsetTop + this.offsetHeight };
      }
    };
    if (el.id) elementsById[el.id] = el;
    return el;
  }

  const htmlEl = makeEl('html');
  const headEl = makeEl('head');
  const bodyEl = makeEl('body');
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  let nextBtn = null;
  if (mode === 'dom') {
    const chap = makeEl('div', { className: 'readerChapterContent', scrollHeight: 1900 });
    const h1 = makeEl('h2', { text: '第二章 七个应当避免的错误', offsetTop: 0, offsetHeight: 44 });
    chap.appendChild(h1);
    for (let i = 0; i < 20; i++) {
      const p = makeEl('p', {
        text: i === 3 ? '   ' : ('这是测试段落第 ' + (i + 1) + ' 段，用于验证行边界分页、段首缩进、段间距与空行折叠功能。'),
        offsetTop: 50 + i * 90,
        offsetHeight: 80
      });
      chap.appendChild(p);
    }
    bodyEl.appendChild(chap);
    nextBtn = makeEl('a', { className: 'nextChapter', text: '下一章', href: 'http://127.0.0.1:8797/wrwebsimplenjlogic/chapter/2' });
    bodyEl.appendChild(nextBtn);
  } else {
    const wrap = makeEl('div', { className: 'wr_canvasContainer' });
    wrap.appendChild(makeEl('canvas'));
    bodyEl.appendChild(wrap);
    nextBtn = makeEl('button', { className: 'renderTarget_pager_button_right', text: '下一页' });
    bodyEl.appendChild(nextBtn);
  }

  const doc = {
    readyState: 'complete',
    title: '测试书籍 - 微信读书',
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    createElement: (tag) => makeEl(tag),
    createTextNode: (t) => makeEl('#text', { text: t }),
    getElementById: (id) => elementsById[id] || null,
    getElementsByTagName: (t) => htmlEl.getElementsByTagName(t),
    querySelector: (s) => {
      if (s === '.wr_canvasContainer canvas') {
        const w = htmlEl.querySelector('.wr_canvasContainer');
        return w ? w.getElementsByTagName('canvas')[0] || null : null;
      }
      return htmlEl.querySelector(s);
    },
    querySelectorAll: (s) => htmlEl.querySelectorAll(s),
    addEventListener(ev, fn) { listeners[ev] = fn; }
  };

  const win = {
    innerWidth: 600,
    innerHeight: 800,
    location: {
      href: mode === 'dom' ? 'http://127.0.0.1:8797/wrwebsimplenjlogic/reader/1' : 'https://weread.qq.com/web/reader/abc',
      pathname: mode === 'dom' ? '/wrwebsimplenjlogic/reader/1' : '/web/reader/abc',
      search: ''
    },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); }
    },
    getComputedStyle: () => ({ lineHeight: '32px', display: 'block', visibility: 'visible' }),
    addEventListener(ev, fn) { listeners[ev] = fn; },
    scrollBy() {},
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    document: doc
  };
  win.window = win;

  return { win, doc, listeners, nextBtn };
}

function run() {
  console.log('Running Kindle WeRead Beauty verification...');

  const corePath = path.join(ROOT, 'core', 'weread-beauty-core.js');
  const fullBmPath = path.join(ROOT, 'bookmarklet', 'bookmarklet-full.txt');

  const coreCode = fs.readFileSync(corePath, 'utf8');
  const fullBm = fs.readFileSync(fullBmPath, 'utf8').trim();


  assertStrictES5('core/weread-beauty-core.js', coreCode);
  {
    const {win, doc} = createFakeDom('dom');
    for (const id of ['wb-direct-turn', 'readerContentRenderContainer', 'readerToolBar', 'wb-font-picker', 'wb-font-back']) {
      doc.body.appendChild(doc.createElement('div')).setAttribute('id', id);
    }
    win.localStorage.setItem('wb_ink_wipe_steps_v1', '12');
    let poll;
    win.setInterval = fn => { poll = fn; return 1; };
    win.__WB_INK_SYSTEM__ = '丁一' + '字'.repeat(0x5200 - 2);
    win.localStorage.setItem('wb_ink_font_v1', '@STSong');
    const glyph = doc.createElement('span');
    glyph.className = 'wr_abs';
    glyph.textContent = '一';
    doc.getElementById('readerContentRenderContainer').appendChild(glyph);
    win.__WB_INK_FONTS__ = [{name:'文楷',url:'/__wb__/ink-fonts/wen.woff?v=1'}];
    const add = doc.addEventListener;
    doc.addEventListener = function (type, fn, capture) {
      assert(!(type === 'click' && capture));
      add.call(this, type, fn, capture);
    };
    vm.runInNewContext(coreCode, win);
    win.__WB_KINDLE_BEAUTY__.openPanel();
    const panel = doc.getElementById('wb-root').innerHTML;
    assert.strictEqual(doc.getElementById('wb-root').className, 'wb-kpw1');
    assert(panel.includes('宋体') && !panel.includes('文楷'));
    doc.getElementById('wb-font-picker').onclick();
    const picker = doc.getElementById('wb-root').innerHTML;
    assert(picker.includes('宋体') && picker.includes('黑体') && !picker.includes('楷体'));
    assert(picker.includes('文楷') && picker.includes('点按预览'));
    doc.getElementById('wb-font-back').onclick();
    assert.strictEqual(glyph.getAttribute('data-wb-glyph'), '丁');
    assert(!panel.includes('wb-wide') && panel.includes('wb-inkMargin-inc'));
    assert(!panel.includes('模拟翻页') && !panel.includes('wb-wipe-12'));
    assert.strictEqual(win.localStorage.getItem('wb_ink_wipe_steps_v1'), '12');
    const bar = doc.getElementById('readerToolBar');
    const css = () => doc.getElementById('wb-reader-style').textContent;
    bar.style.setProperty = (name,value,priority) => {
      assert.strictEqual(name,'padding-bottom');
      assert.strictEqual(priority,'important');
      bar.style.paddingBottom = value;
    };
    bar.style.paddingBottom = '187.5px';
    poll();
    assert.strictEqual(bar.style.paddingBottom,'0px');
    assert(css().includes('#readerPageScroll > #readerToolBar{position:absolute !important;bottom:0 !important;'));
    bar.style.paddingBottom = '42px';
    poll();
    assert.strictEqual(bar.style.paddingBottom,'0px');
  }
  {
    const metricsCode = fs.readFileSync(path.join(ROOT, 'core', 'kindle-metrics.js'), 'utf8');
    const quoteCode = fs.readFileSync(path.join(ROOT, 'core', 'kindle-quote.js'), 'utf8');
    assertStrictES5('core/kindle-metrics.js', metricsCode);
    assertStrictES5('core/kindle-quote.js', quoteCode);
    const handlers = {}, timers = {}, rows = [];
    const source = {
      textContent: '‘', offsetHeight: 40, scrollWidth: 9, family: 'private face',
      getBoundingClientRect: () => ({left: 100, right: 108.89})
    };
    const drawn = {...source, family: 'fzys, sans-serif', scrollWidth: 32, getAttribute: () => 'private-id'};
    const root = {querySelector: () => source, querySelectorAll: () => [drawn]};
    const result = {content: [{id: 'private-id', _offset: 12345, text: '‘', rect: {w: 8.89}}, {text: 'private text'}]};
    const doc = {
      addEventListener() {}, getElementById: () => root,
      createRange: () => ({
        selectNodeContents(node) { this.node = node; },
        getBoundingClientRect() { return {left: 100, right: this.node === source ? 108.89 : 132}; }
      })
    };
    const win = {
      k_collect(node, data) { assert.strictEqual(this, win); assert.strictEqual(data, 42); return result; },
      getComputedStyle: node => ({fontFamily: node.family, fontSize: '32px', textIndent: '0px'}),
      __WB_KINDLE_BEAUTY__: {getState: () => ({cfg: {enabled: false, inkIndent: false}})},
      addEventListener(type, fn) { handlers[type] = fn; },
      setTimeout(fn, ms) { timers[ms] = fn; }, clearTimeout() {}
    };
    const observe = vm.runInNewContext(quoteCode + metricsCode + '\nkindleTypeMetrics');
    observe(win, doc, (cmd, async) => {
      assert.strictEqual(async, true);
      assert(/^type=[0-9,-]+$/.test(cmd));
      rows.push(cmd.slice(5).split(',').map(Number));
    });
    handlers.load();
    assert.strictEqual(win.k_collect(root, 42), result);
    timers[100]();
    assert.deepStrictEqual(rows[1].slice(2, 14), [1, 1, 0, 0, 0, 0, 6, 3200, 0, 889, 889, 889]);
    assert.deepStrictEqual(rows[2].slice(8, 16), [1, 3200, 0, 889, 889, 3200, 0, 3200]);
    doc.createRange = undefined;
    timers[16000]();
    assert.strictEqual(rows[3][13], -999999);
    assert.strictEqual(rows[3][15], 3200);
    assert(rows.every(row => row.length === 24));
    console.log('  [PASS] Quote measurement, paint, delayed sample and missing Range');
    const events = [], pending = [];
    let clocked = {}, loaded = false, click;
    const page = {id: 'readerContent'};
    let perfTime = 0;
    const timedPerf = vm.runInNewContext(metricsCode + '\nkindleReaderPerf', {Date: function () {return {valueOf: () => perfTime};}});
    const meter = timedPerf({
      addEventListener(type, cb) { if (type === 'click') click = cb; },
      setTimeout(cb) { pending.push(cb); }, innerWidth: 758
    }, {
      body: {appendChild(el) { el.parentNode = this; }, removeChild(el) { el.parentNode = null; }},
      getElementById() { return clocked; },
      createElement() {
        return {style: {}, get offsetWidth() {
          return loaded ? (this.textContent === 'iii' ? 79 : 264) : 180;
        }};
      }
    }, (value, async) => {
      assert(async && /^perf=[0-9,]+$/.test(value));
      events.push(value.slice(5).split(',').map(Number));
    });
    const local = {system: 'local:private', personal: true, css: '"private"'};
    meter.font(local, 2);
    perfTime = 1600;
    pending.shift()();
    assert.strictEqual(events[1][2], 2); // Do not count fallback as a match.
    loaded = true;
    meter.font({...local}, 2);
    pending.shift()();
    click({target:page, clientX:700});
    meter.mapped(15);
    clocked = {querySelector: () => true, querySelectorAll: () => ({length:320}), offsetHeight:900};
    pending.shift()();
    assert.deepStrictEqual(events[4].slice(2,5), [3,2,0]);
    assert.deepStrictEqual(events[4].slice(6), [15,320,0,0,1]);
    loaded = false;
    meter.font({name:'private'}, 3);
    pending.shift()();
    loaded = true;
    pending.shift()();
    assert.deepStrictEqual(events[6].slice(2,4), [1,3]);
    assert.deepStrictEqual(events[6].slice(8), [79,264,1]);
    console.log('  [PASS] WebKit perf, fallback, measured local turn and delayed WOFF');
    const correct = vm.runInNewContext(quoteCode + '\nkindleQuoteMeasure');
    const stub = {
      defaultView: { getComputedStyle: node => ({fontFamily: node.family}) },
      createElement(tag) {
        assert.strictEqual(tag, 'font');
        return {
          setAttribute(key, value) { this[key] = value; },
          appendChild(node) { this.outerHTML = '<font face="' + this.face + '" data-wb-measure="1">' + node.nodeValue + '</font>'; }
        };
      }
    };
    const spans = ['‘', '’', "'", '，', '字', '‘', '’'].map((ch, i) => ({
      family: i === 5 ? 'WBInk3, fzys' : i === 6 ? 'MYing Hei S' : '"PingFang SC", sans-serif',
      firstChild: {nodeType: 3, nodeValue: ch},
      replaceChild(next, old) { assert.strictEqual(old, this.firstChild); this.firstChild = next; next.parentNode = this; }
    }));
    const originalNodes = spans.map(x => x.firstChild);
    const layer = {id: 'readerContentRenderContainer', querySelectorAll: () => spans};
    const checked = correct(stub, layer, () => {
      assert(spans.slice(0, 2).every(x => x.firstChild.face === 'STSong'));
      assert(spans.slice(2).every((x, i) => x.firstChild === originalNodes[i + 2]));
      const content = spans.slice(0, 2).map((node, i) => ({
        text: originalNodes[i].nodeValue, html: '<span>' + node.firstChild.outerHTML + '</span>'
      }));
      return {content, randomHtml: content.map(x => x.html).reverse()};
    }, null, []);
    assert.deepStrictEqual(checked.randomHtml, ['<span>’</span>', '<span>‘</span>']);
    assert.deepStrictEqual(checked.content.map(x => x.html), ['<span>‘</span>', '<span>’</span>']);
    assert.throws(() => correct(stub, layer, () => { throw Error('reader'); }, null, []), /reader/);
    assert(spans.every((node, i) => node.firstChild === originalNodes[i]));
    console.log('  [PASS] Only default single quotes change during measurement, both page caches and DOM restored');
  }
  const displayCode = ['kindle-reader.js', 'kindle-display.js'].map(file =>
    fs.readFileSync(path.join(ROOT, 'core', file), 'utf8')).join('\n');
  assertStrictES5('core/kindle-display.js', displayCode);
  for (const model of ['KPW1', 'KPW2', 'KPW3', 'KPW4', 'KPW5', 'KO2', 'KO3', 'KV', 'Generic']) {
    const {win, doc} = createFakeDom('dom');
    win.top = win;
    const handlers = {}, turns = [];
    win.addEventListener = (type, fn) => { handlers[type] = fn; };
    win.XMLHttpRequest = function () {
      this.open = this.setRequestHeader = () => {};
      this.send = () => { this.status = 200; this.responseText = '4'; };
    };
    for (const id of ['wb-device', 'wb-direct-turn', 'readerContentRenderContainer', 'readerToolBar',
                      'readerToolBar_nextPage', 'readerToolBar_prevPage']) {
      const el = doc.body.appendChild(doc.createElement('div'));
      el.setAttribute('id', id);
      el.click = () => turns.push(id);
    }
    doc.getElementById('wb-device').setAttribute('data-session', 'test');
    doc.getElementById('wb-device').setAttribute('data-model', model);
    vm.runInNewContext(displayCode, win);
    assert.strictEqual(win.__WB_LOCAL_DISPLAY__.webKitModel, model);
    if (model === 'KV' || /^KO/.test(model)) {
      const key = (code, other) => handlers.keydown(Object.assign({
        keyCode: code, preventDefault() {}, stopPropagation() {}
      }, other));
      key(33); key(34); key(34, {repeat:true}); key(33, {target: {tagName:'INPUT'}});
      key(34, {defaultPrevented:true}); key(34, {isTrusted:false});
      const expected = ['readerToolBar_prevPage', 'readerToolBar_nextPage'];
      assert.deepStrictEqual(turns, model === 'KV' ? expected : expected.reverse());
      const panel = doc.body.appendChild(doc.createElement('div'));
      panel.setAttribute('id','wb-navigation');
      key(33);
      assert.strictEqual(turns.length, 2);
      doc.body.removeChild(panel);
    } else {
      assert.strictEqual(handlers.keydown, undefined);
    }
    win.__WB_INK_SYSTEM__ = '字'.repeat(0x5200);
    win.localStorage.setItem('wb_ink_font_v1', '@STSong');
    vm.runInNewContext(coreCode, win);
    const css = doc.getElementById('wb-reader-style').textContent;
    assert(css.includes(model === 'KPW1' ? 'font-family:STSong,' : 'font-family:STBShusong, STSong,'));
  }
  console.log('  [PASS] WebKit device fonts, Oasis/Voyage page keys, input and navigation guards');
  for (const webkit of [false, true]) {
    const {win, doc} = createFakeDom('dom');
    const ids = ['readerContentRenderContainer','readerToolBar','wb-font-picker','wb-font-back',
      'wb-font-next','wb-font-prev','wb-ink-2','wb-ink-3','wb-ink-4','wb-act-close'];
    if (webkit) ids.push('wb-direct-turn');
    for (const id of ids) doc.body.appendChild(doc.createElement('span')).setAttribute('id',id);
    win.MutationObserver = function () { this.observe = this.disconnect = () => {}; };
    win.__WB_INK_SYSTEM__ = '丁一' + '字'.repeat(0x5200-2);
    const names = 'Local & Song\nLOCAL & SONG\nBad";}body{color:red\n霞鹜文楷\nMy third\nFourth';
    if (webkit) {
      win.__WB_LOCAL_DISPLAY__ = {families:names,webKitModel:'KPW1',controlsTurns:() => false};
    } else {
      win.__WB_PAPERWHITE__ = {};
      win.__WB_FONT_FAMILIES__ = names;
    }
    const selected = webkit ? 3 : 4;
    let reloads = 0;
    win.location.reload = () => reloads++;
    const panel = () => doc.getElementById('wb-root').innerHTML;
    const click = id => doc.getElementById('wb-' + id).onclick();
    const css = () => doc.getElementById('wb-reader-style').textContent;
    vm.runInNewContext(coreCode, win);
    win.__WB_KINDLE_BEAUTY__.openPanel();
    click('font-picker');
    assert(panel().includes('春风明月') && panel().includes('字体 1 / 2'));
    assert.strictEqual((panel().match(/class="wb-ink-font-item"/g) || []).length, 4);
    click('font-next');
    assert(panel().includes('字体 2 / 2') && panel().includes('霞鹜文楷') && panel().includes('我的字体'));
    assert(!panel().includes('body{') && !panel().includes('LOCAL &amp;'));
    click('ink-' + selected);
    assert(css().includes('"霞鹜文楷"') && css().includes('attr(data-wb-glyph)'));
    assert(!css().includes('@font-face') && !doc.getElementById('wb-ink-face-' + selected));
    click('font-back');
    assert(panel().includes('霞鹜文楷') && panel().includes('应用排版'));
    win.__WB_KINDLE_BEAUTY__.closePanel();
    assert(!css().includes('霞鹜文楷'));
    win.__WB_KINDLE_BEAUTY__.openPanel();
    click('font-picker'); click('font-next'); click('ink-' + selected); click('act-close');
    assert.strictEqual(win.localStorage.getItem('wb_ink_font_v1'), '@local:霞鹜文楷');
    assert.strictEqual(reloads, 1);
  }
  for (const available of [true, false]) {
    const {win, doc} = createFakeDom('dom');
    for (const id of ['readerContentRenderContainer','readerToolBar']) {
      doc.body.appendChild(doc.createElement('span')).setAttribute('id',id);
    }
    win.__WB_PAPERWHITE__ = {};
    win.MutationObserver = function () { this.observe = this.disconnect = () => {}; };
    win.__WB_INK_SYSTEM__ = '字'.repeat(0x5200);
    win.__WB_FONT_FAMILIES__ = available ? 'Other\nLocal Face\nAdded' : 'Other\nAdded';
    win.localStorage.setItem('wb_ink_font_v1', '@local:Local Face');
    vm.runInNewContext(coreCode, win);
    win.__WB_KINDLE_BEAUTY__.openPanel();
    assert.strictEqual(doc.getElementById('wb-reader-style').textContent.includes('"Local Face"'), available);
    assert.strictEqual(doc.getElementById('wb-root').innerHTML.includes('原版  ›'), !available);
  }
  console.log('  [PASS] Shared Kindle local font picker, bounded preview, filtering, cancel and apply');
  for (const webkit of [true,false]) {
    for (const cached of [true,false]) {
      const {win,doc}=createFakeDom('dom');
      for(const id of ['readerContentRenderContainer','readerToolBar','wb-font-picker'].concat(webkit?['wb-direct-turn']:[])){
        doc.body.appendChild(doc.createElement('span')).setAttribute('id',id);
      }
      const glyph=doc.createElement('span');
      glyph.className='wr_abs';glyph.textContent='一';
      doc.getElementById('readerContentRenderContainer').appendChild(glyph);
      const alias='WBInk'+'a'.repeat(24);
      const families='LXGW WenKai'+(cached?'\t'+alias:'');
      win.MutationObserver=function(){this.observe=this.disconnect=()=>{};};
      win.__WB_INK_SYSTEM__='丁一春风明月'+'字'.repeat(0x5200-6);
      if (webkit) win.__WB_LOCAL_DISPLAY__={families,webKitModel:'KPW1',controlsTurns:()=>false};
      else {win.__WB_PAPERWHITE__={};win.__WB_FONT_FAMILIES__=families;}
      win.localStorage.setItem('wb_ink_font_v1',webkit?'@local:霞鹜文楷':'@local:LXGW WenKai');
      vm.runInNewContext(coreCode,win);
      const style=doc.getElementById('wb-reader-style').textContent;
      assert.equal(style.includes(alias),cached);
      assert.equal(style.includes('attr(data-wb-glyph)'),!cached);
      assert.equal(glyph.getAttribute('data-wb-glyph'),cached?null:'丁');
      assert(!style.includes('undefined')&&!style.includes('@font-face'));
      win.__WB_KINDLE_BEAUTY__.openPanel();
      doc.getElementById('wb-font-picker').onclick();
      const html=doc.getElementById('wb-root').innerHTML;
      assert(html.includes('霞鹜文楷') && html.includes(cached?'已转换':'我的字体'));
      assert.equal(html.includes(alias),cached);
      if (cached) {
        assert(!html.includes('LXGW WenKai'), 'preview must work without a separate source TTF');
        assert(html.includes(String.fromCharCode(0x4e02,0x4e03,0x4e04,0x4e05)), 'preview must use remapped slots');
      }
    }
  }
  console.log('  [PASS] Same selection uses the cached TTF or maps glyphs at runtime on both readers');
  for (const mode of [0, 1, 2, 3, 4]) {
    const {win, doc, listeners} = createFakeDom('dom');
    win.top = win;
    const capture = {};
    win.addEventListener = (type, fn) => { capture[type] = fn; };
    win.localStorage.setItem('wb_ink_wipe_steps_v1', '8');
    const ops = [];
    win.XMLHttpRequest = function () {
      const headers = {};
      this.open = (method, url, async) => {
        assert.deepStrictEqual([method, url, async], ['POST', '/__wb__/display', false]);
      };
      this.setRequestHeader = (name, value) => { headers[name] = value; };
      this.send = () => {
        if (headers['X-WB-Session'] !== 'test') return;
        const op = headers['X-WB-Display'];
        ops.push(op);
        this.status = 200;
        this.responseText = String(op === '?' ? mode : 1);
      };
    };
    for (const id of ['wb-device', 'readerContentRenderContainer', 'readerToolBar',
                      'readerContent', 'wb-swipe-off', 'wb-swipe-paint', 'wb-quit', 'wb-fullscreen', 'wb-speed-20', 'wb-wipe-6', 'wb-wipe-12']) {
      const el = doc.createElement('div');
      el.id = id;
      doc.body.appendChild(el);
    }
    const script = doc.getElementById('wb-device');
    if (mode === 4) {
      const direct = doc.createElement('script');
      direct.id = 'wb-direct-turn';
      doc.body.appendChild(direct);
    }
    script.setAttribute('data-session', 'test');
    vm.runInNewContext(displayCode, win);
    assert(!script.getAttribute('data-session'));
    assert.strictEqual(!!win.__WB_LOCAL_DISPLAY__, mode !== 0);
    if (mode) {
      const touch = {clientX: 540, clientY: 380, target: doc.getElementById('readerContent')};
      listeners.touchstart({touches: [touch]});
      listeners.touchend({touches: [], changedTouches: [touch], target: touch.target});
      listeners.click(touch);
      if (mode === 2) {
        const device = win.__WB_LOCAL_DISPLAY__;
        device.setTiming('paint');
        assert.strictEqual(win.localStorage.getItem('wb_paperwhite_swipe_timing_v1'), 'paint');
        listeners.touchstart({touches: [touch]});
        listeners.touchend({touches: [], changedTouches: [touch], target: touch.target});
        assert.deepStrictEqual(ops, ['?', '>']);
        listeners.click(touch);
        assert.strictEqual(ops.pop(), '>');
      }
    }
    assert.deepStrictEqual(ops, mode === 3 ? ['?', '>12:10'] : mode === 2 ? ['?', '>'] : ['?']);
    if (mode === 4) {
      let hold;
      const timer = win.setTimeout;
      win.setTimeout = (fn, ms) => { assert.strictEqual(ms, 1200); hold = fn; };
      capture.mousedown({clientX: 8, clientY: 8, button: 0});
      hold();
      win.setTimeout = timer;
      const buttons = doc.getElementById('wb-navigation').getElementsByTagName('button');
      assert.deepStrictEqual(buttons.map(b => b.textContent), ['收起', '回书架', '退出到 Kindle']);
      buttons[0].onclick();
      vm.runInNewContext(coreCode, win);
      doc.getElementById('wb-native-action').onclick();
      const panel = doc.getElementById('wb-root').innerHTML;
      assert(!/退出全屏|模拟翻页|屏幕分步刷新/.test(panel));
      assert(panel.includes('退出到 Kindle'));
      doc.getElementById('wb-quit').onclick();
      assert.deepStrictEqual(ops, ['?', 'h']);
      continue;
    }
    if (mode) {
      let hold;
      const timer = win.setTimeout;
      win.setTimeout = (fn, ms) => { assert.strictEqual(ms, 1200); hold = fn; };
      for (const expected of [false, true]) {
        capture.touchstart({touches: [{clientX: 10, clientY: 10}]});
        hold();
        capture.touchend({target: doc.body, preventDefault() {}, stopImmediatePropagation() {}});
        const buttons = doc.getElementById('wb-navigation').getElementsByTagName('button');
        assert.deepStrictEqual(buttons.map(b => b.textContent),
          ['收起', '回书架', expected ? '全屏' : '退出全屏', '退出到 Kindle']);
        buttons[2].onclick();
        assert(!doc.getElementById('wb-navigation'));
        assert.strictEqual(win.__WB_LOCAL_DISPLAY__.fullscreen(), expected);
      }
      win.setTimeout = timer;
      assert.deepStrictEqual(ops.slice(-2), ['r', '?']);
    }
    vm.runInNewContext(coreCode, win);
    doc.getElementById('wb-native-action').onclick();
    const html = doc.getElementById('wb-root').innerHTML;
    assert.strictEqual(html.includes('模拟翻页'), mode < 2);
    assert.strictEqual(html.includes('屏幕分步刷新'), mode === 3);
    if (mode === 3) {
      doc.getElementById('wb-speed-20').onclick();
      doc.getElementById('wb-wipe-6').onclick();
      assert.strictEqual(win.localStorage.getItem('wb_fb_turn_v1'), '6:20');
      assert.strictEqual(win.localStorage.getItem('wb_ink_wipe_steps_v1'), '8');
    }
    assert.strictEqual(html.includes('原生翻页'), mode === 2);
    assert.strictEqual(html.includes('触发时机'), mode === 2);
    assert.strictEqual(html.includes('退出到 Kindle'), !!mode);
    if (mode) {
      doc.getElementById('wb-fullscreen').onclick();
      assert.strictEqual(ops.pop(), 'r');
      doc.getElementById('wb-native-action').onclick();
      assert(doc.getElementById('wb-root').innerHTML.includes('wb-wipe-12'));
      doc.getElementById('wb-wipe-12').onclick();
      assert.strictEqual(win.localStorage.getItem('wb_ink_wipe_steps_v1'), '12');
      doc.getElementById('wb-quit').onclick();
      assert.strictEqual(ops.pop(), 'h');
    }
  }
  console.log('  [PASS] Local display capability, single touch signal and restore');

  {
    const session = new Map();
    let reloads = 0;
    function open(pathname, resize) {
      const {win, doc} = createFakeDom('dom');
      win.top = win;
      win.location = {pathname, reload() { reloads++; }};
      win.screen = {width: 600, height: 800};
      win.innerHeight = 640;
      win.sessionStorage = {getItem: k => session.get(k), setItem: (k,v) => session.set(k,v)};
      win.setTimeout = callback => { callback(); };
      win.XMLHttpRequest = function () {
        this.open = this.setRequestHeader = () => {};
        this.send = () => {
          if (resize) win.innerHeight = 800;
          this.status = 200;
          this.responseText = '1';
        };
      };
      const script = doc.createElement('script');
      script.id = 'wb-device';
      script.setAttribute('data-session', 'session');
      doc.head.appendChild(script);
      vm.runInNewContext(displayCode, win);
    }
    open('/wrwebsimplenjlogic/login', true);
    open('/wrwebsimplenjlogic/reader/1', true);
    open('/wrwebsimplenjlogic/shelf', false);
    assert.strictEqual(reloads, 0);
    open('/wrwebsimplenjlogic/shelf', true);
    open('/wrwebsimplenjlogic/shelf', true);
    assert.strictEqual(reloads, 1);
  }
  console.log('  [PASS] Only a resized short shelf reloads once');

  assert(fullBm.startsWith('javascript:'), 'bookmarklet-full.txt must start with javascript:');
  const decodedFull = decodeURIComponent(fullBm.slice('javascript:'.length));
  assertStrictES5('bookmarklet-full.txt (minified)', decodedFull);
  const wipe = fs.readFileSync(path.join(ROOT, 'bookmarklet', 'bookmarklet-wipe.txt'), 'utf8').trim();
  assert(wipe.startsWith('javascript:'));
  assertStrictES5('bookmarklet-wipe.txt (minified)', decodeURIComponent(wipe.slice('javascript:'.length)));
  {
    const {win, doc, listeners} = createFakeDom('dom');
    let ms = 0, advance;
    win.Date = function () { this.valueOf = () => ms; };
    win.setTimeout = fn => { advance = fn; return 1; };
    win.clearTimeout = () => { advance = null; };
    const page = doc.body.appendChild(doc.createElement('div'));
    page.id = 'readerContent';
    page.clientWidth = 480;
    page.replaceChild = function (next, old) {
      this.removeChild(old);
      this.appendChild(next);
      return old;
    };
    function layer(text) {
      const el = doc.createElement('div');
      el.id = 'readerContentRenderContainer';
      el.textContent = text;
      el.querySelector = s => s === '.wr_abs' ? el : null;
      el.cloneNode = () => doc.createElement('div');
      return el;
    }
    const prev = page.appendChild(layer('A'));
    vm.runInNewContext(decodeURIComponent(wipe.slice('javascript:'.length)), win);
    doc.getElementById('wb-wipe-12').onclick();
    listeners.click({clientX: 550, target: page});
    assert.strictEqual(page.replaceChild(layer('B'), prev), prev);
    const mask = () => doc.getElementById('wb-ink-wipe');
    assert.strictEqual(mask().style.clip, 'rect(0px,440px,auto,0px)');
    ms = 150;
    advance();
    assert.strictEqual(mask().style.clip, 'rect(0px,200px,auto,0px)');
    ms = 245;
    advance();
    assert(!mask() && !advance);
    // A 30ms clone misses the first 12-step frame but still animates.
    const current = doc.getElementById('readerContentRenderContainer');
    current.cloneNode = () => { ms += 30; return doc.createElement('div'); };
    listeners.click({clientX: 10, target: page});
    page.replaceChild(layer('C'), current);
    assert.strictEqual(mask().style.clip, 'rect(0px,480px,auto,80px)');
    listeners.touchstart();
    assert(!mask() && !advance);
    console.log('  [PASS] Delayed WebKit timers skip expired wipe frames');
  }


  // The ink reader builds absolutely positioned glyphs inside a scoped font
  // container. It can be empty at startup, before the first chapter renders.
  {
    const {win, doc, listeners} = createFakeDom('dom');
    function append(parent, id) {
      const node = doc.createElement('div');
      node.id = id;
      parent.appendChild(node);
      return node;
    }
    const scroll = append(doc.body, 'readerPageScroll');
    const bar = append(scroll, 'readerToolBar');
    append(bar, 'readerToolBar_font');
    const content = append(scroll, 'readerContent');
    const glyphs = append(content, 'readerContentRenderContainer');
    glyphs.className = 'readerContentRenderContainer randomFont';
    bar.style.paddingBottom = '55px';
    const appendItem = bar.appendChild;
    let wrapped = true;
    bar.appendChild = function (item) {
      if (item.id === 'wb-native-action') {
        Object.defineProperty(item, 'offsetTop', {
          get: () => wrapped && !bar.className.includes('wb-compact') ? 35 : 0
        });
      }
      return appendItem.call(this, item);
    };
    let poll;
    win.setInterval = fn => { poll = fn; return 1; };
    const styles = new Map();
    win.MutationObserver = class {
      constructor(fn) { this.fn = fn; }
      observe(el) { this.el = el; styles.set(el, this.fn); }
      disconnect() { styles.delete(this.el); }
    };
    vm.runInNewContext(decodedFull, win);
    const glyph = append(glyphs, 'sample');
    glyph.className = 'wr_abs';
    glyph.textContent = '字';
    assert.strictEqual(content.parentNode, scroll);
    assert.strictEqual(glyphs.parentNode, content);
    assert(!doc.getElementById('wb-viewport'));
    assert.strictEqual(bar.children.length, 2);
    const api = win.__WB_KINDLE_BEAUTY__;
    assert.strictEqual(api.getState().mode, 'native');
    const action = doc.getElementById('wb-native-action');
    assert.strictEqual(action.offsetTop, 0, 'action must stay on the visible toolbar row');
    assert(!bar.className.includes('wb-small'), 'preserve font size when spacing suffices');
    wrapped = false;
    listeners.resize();
    assert(!bar.className.includes('wb-compact'), 'restore native spacing after rotation');
    listeners.click({clientX: 500, target: glyph});
    assert.strictEqual(api.getState().panelOpen, false);
    scroll.removeChild(bar);
    const replacement = append(scroll, 'readerToolBar');
    replacement.style.paddingBottom = '42px';
    append(replacement, 'wb-native-action'); // A cloned node has no click handler.
    poll();
    const css = () => doc.getElementById('wb-reader-style').textContent;
    assert(css().includes('bottom:-42px') && !styles.has(bar));
    replacement.style.paddingBottom = '64px';
    styles.get(replacement)();
    assert(css().includes('bottom:-64px'));
    doc.getElementById('wb-native-action').onclick();
    const panel = doc.getElementById('wb-root').innerHTML;
    assert(!panel.includes('wb-native-font') && !panel.includes('调整字号'));
    assert(!panel.includes('wb-act-fonts') && !panel.includes('wb-act-repag'));
    assert(!doc.getElementById('wb-reader-style').textContent.includes('font-family'));
  }
  console.log('  [PASS] Native ink renderer keeps its glyphs, controls and page turns');

  // The prepared font must only affect the ink glyph layer. An unavailable
  // saved choice must fall back to the page rather than another local font.
  for (const selected of ['文楷', 'Removed']) {
    const {win, doc} = createFakeDom('dom');
    const container = doc.createElement('div');
    container.id = 'readerContentRenderContainer';
    doc.body.appendChild(container);
    win.__WB_INK_FONTS__ = [{name: '文楷', url: '/__wb__/ink-fonts/%E6%96%87%E6%A5%B7.woff?v=42'}];
    win.localStorage.setItem('wb_ink_font_v1', selected);
    const requested = [];
    doc.fonts = {load(family) { requested.push(family); return {then(done) { done([{}]); }}; }};
    vm.runInNewContext(coreCode, win);
    assert.deepStrictEqual(requested, selected === '文楷' ? ['16px WBInk0'] : []);
    const css = doc.getElementById('wb-reader-style').textContent;
    assert.strictEqual(css.includes('#readerContentRenderContainer.randomFont .wr_abs'), selected === '文楷');
    assert.strictEqual(css.includes('WBInk0, fzys, sans-serif'), selected === '文楷');
    assert.strictEqual(!!doc.getElementById('wb-ink-face-0'), selected === '文楷');
    win.__WB_KINDLE_BEAUTY__.openPanel();
    assert(doc.getElementById('wb-root').innerHTML.includes('文楷'));
  }
  {
    const {win, doc} = createFakeDom('dom');
    for (const id of ['readerContentRenderContainer', 'wb-ink-0', 'wb-ink-1']) {
      const el = doc.createElement('span');
      el.id = id;
      doc.body.appendChild(el);
    }
    win.__WB_INK_FONTS__ = [{name:'文楷',url:'/__wb__/ink-fonts/wen.woff?v=1'},
                            {name:'测试',url:'/__wb__/ink-fonts/other.woff?v=2'}];
    const requests = [];
    doc.fonts = {load(name) { requests.push(name); return Promise.resolve([]); }};
    vm.runInNewContext(decodedFull, win);
    win.__WB_KINDLE_BEAUTY__.openPanel();
    assert(!doc.getElementById('wb-ink-face-0') && !doc.getElementById('wb-ink-face-1'));
    assert.deepStrictEqual(requests, []);
    doc.getElementById('wb-ink-0').onclick();
    assert.deepStrictEqual(requests, ['16px WBInk0']);
    assert(doc.getElementById('wb-ink-face-0').textContent.includes('wen.woff?v=1'));
    assert(!doc.getElementById('wb-ink-face-1'));
  }
  console.log('  [PASS] Native ink on-demand font selection, persistence and fallback');

  for (const selected of ['@STSong', '@STKai', '@STHeiti', '黑体', '文楷']) {
    const {win, doc} = createFakeDom('dom');
    const layer = doc.createElement('div');
    layer.id = 'readerContentRenderContainer';
    layer.className = 'randomFont';
    const content = doc.createElement('div');
    content.id = 'readerContent';
    doc.body.appendChild(content);
    content.appendChild(layer);
    const nativeSwap = content.replaceChild = function (next, prev) {
      assert.strictEqual(next.children[0].getAttribute('data-wb-glyph'), '丁', 'prepare before inserting');
      this.removeChild(prev);
      this.appendChild(next);
      return prev;
    };
    const glyph = doc.createElement('span');
    glyph.className = 'wr_abs';
    glyph.textContent = '一';
    layer.appendChild(glyph);
    let repaint;
    win.MutationObserver = function (fn) {
      this.observe = el => { assert.strictEqual(el, content); repaint = fn; };
      this.disconnect = () => { repaint = null; };
    };
    win.__WB_INK_SYSTEM__ = '丁一' + '字'.repeat(0x5200 - 2);
    win.__WB_INK_FONTS__ = [{name: '黑体', url: '/__wb__/ink-fonts/hei.woff?v=42'},
                            {name: '文楷', url: '/__wb__/ink-fonts/wen.woff?v=42'}];
    win.localStorage.setItem('wb_ink_font_v1', selected);
    const original = doc.createElement('span');
    let reloads = 0;
    win.location.reload = () => { reloads++; };
    const finish = doc.createElement('span');
    finish.id = 'wb-act-close';
    doc.body.appendChild(finish);
    original.id = 'wb-ink--1';
    doc.body.appendChild(original);
    vm.runInNewContext(decodedFull, win);
    win.__WB_KINDLE_BEAUTY__.openPanel();
    const panel = doc.getElementById('wb-root').innerHTML;
    for (const text of ['宋体', '楷体', '黑体', '文楷', '段首缩进', '关闭美化', '字重', '边距', '行距']) { assert(panel.includes(text)); }
    assert(!panel.includes('代理字体') && !panel.includes('使用设备字体'));
    assert(!panel.includes('font-family:') && !panel.includes('保留微信读书分页'));
    const css = doc.getElementById('wb-reader-style');
    assert.strictEqual((panel.match(/黑体/g) || []).length, 1);
    assert(!panel.includes('首行缩进') && !panel.includes('调整字号') && !panel.includes('扩展'));
    assert(css.textContent.includes('randomFont p,') && css.textContent.includes('randomFont .wr_abs{font-family:'));
    assert(css.textContent.includes('white-space:nowrap'));
    if (selected === '文楷') {
      assert(css.textContent.includes('WBInk3') && !repaint);
    } else {
      const family = selected === '黑体' ? 'STHeiti' : selected.slice(1);
      assert(!doc.getElementById('wb-ink-face-3'));
      assert(css.textContent.includes('font-family:' + family + ','));
      assert.strictEqual(glyph.textContent, '一');
      assert.strictEqual(glyph.getAttribute('data-wb-glyph'), '丁');
      glyph.textContent = '丁';
      repaint();
      assert.strictEqual(glyph.getAttribute('data-wb-glyph'), '一');
      const next = doc.createElement('div');
      next.id = layer.id;
      const newGlyph = doc.createElement('span');
      newGlyph.className = 'wr_abs';
      newGlyph.textContent = '一';
      next.appendChild(newGlyph);
      assert.strictEqual(content.replaceChild(next, layer), layer);
      assert.strictEqual(newGlyph.textContent, '一');
      repaint([{target:content, addedNodes:[next]}]);
      original.onclick();
      assert.strictEqual(content.replaceChild, nativeSwap);
      assert(!repaint && !newGlyph.getAttribute('data-wb-glyph'));
      assert(!css.textContent.includes('visibility:hidden'));
      assert.strictEqual(glyph.textContent, '丁');
      assert.strictEqual(win.localStorage.getItem('wb_ink_font_v1'), selected);
      assert(doc.getElementById('wb-root').innerHTML.includes('应用排版'));
      assert.strictEqual(reloads, 0);
      finish.onclick();
      assert.strictEqual(reloads, 1);
      assert.strictEqual(win.localStorage.getItem('wb_ink_font_v1'), '');
    }
  }
  console.log('  [PASS] Device faces, proxy names, glyph redraw and reset');

  {
    const {win, doc} = createFakeDom('dom');
    let reloads = 0;
    win.location.reload = () => { reloads++; };
    const setting = 'wb_kindle_cfg_v1';
    win.localStorage.setItem(setting, JSON.stringify({bold:true}));
    const nodes = {};
    for (const id of ['readerContentRenderContainer', 'readerToolBar', 'wb-act-close', 'wb-ink-disable',
                      'wb-inkLine-inc', 'wb-inkMargin-dec', 'wb-inkWeight-inc', 'wb-ink-indent',
                      'wb-inkParagraph-dec', 'wb-fullscreen']) {
      const el = doc.createElement('div');
      el.id = id;
      doc.body.appendChild(el);
      nodes[id] = el;
    }
    nodes.readerToolBar.style.paddingBottom = '60px';
    let navigationUI;
    doc.fullscreenEnabled = true;
    doc.documentElement.requestFullscreen = options => { navigationUI = options.navigationUI; };
    doc.exitFullscreen = () => {};

    vm.runInNewContext(coreCode, win);
    const css = () => doc.getElementById('wb-reader-style').textContent;
    const saved = () => JSON.parse(win.localStorage.getItem(setting));
    assert(css().includes('stroke:0.4px') && css().includes('bottom:-60px'));
    doc.getElementById('wb-native-action').onclick();
    nodes['wb-fullscreen'].onclick();
    assert.strictEqual(navigationUI, 'hide');
    nodes['wb-inkWeight-inc'].onclick();
    assert(css().includes('stroke:0.6px') && saved().inkWeight === 3);
    nodes['wb-ink-indent'].onclick();
    assert(doc.getElementById('wb-root').innerHTML.includes('应用排版'));
    nodes['wb-inkParagraph-dec'].onclick();
    assert(!css().includes('text-indent') && !css().includes('margin-bottom'));
    nodes['wb-inkLine-inc'].onclick();
    nodes['wb-inkMargin-dec'].onclick();
    assert(doc.getElementById('wb-root').innerHTML.includes('应用排版'));
    assert(!css().includes('line-height') && reloads === 0);
    nodes['wb-act-close'].onclick();
    assert(saved().inkParagraph === 8 && saved().inkIndent === true);
    assert(saved().inkLine === 16 && saved().inkMargin === 8 && reloads === 1);
    delete win.__WB_KINDLE_BEAUTY__;
    vm.runInNewContext(coreCode, win);
    assert(css().includes('line-height:1.6') && css().includes('left:8pt') && css().includes('right:8pt'));
    assert(css().includes('p:not(:last-child){margin-bottom:0.8em'));
    assert(css().includes('#readerContentRenderContainer p{text-indent:2em'));
    assert(css().includes('#assist_contentPadding{width:8pt'));
    doc.getElementById('wb-native-action').onclick();
    nodes['wb-ink-disable'].onclick();
    assert(!saved().enabled && saved().inkWeight === 3 && saved().inkMargin === 8 && reloads === 2);
  }
  console.log('  [PASS] Native weight migration, draft spacing, pagination and disable');

  {
    const {win, doc} = createFakeDom('dom');
    let enabled = false;
    let timing = 'touch';
    let refreshed = 0;
    win.__WB_PAPERWHITE__ = {
      supported: true,
      enabled: () => enabled,
      toggle: () => { enabled = !enabled; },
      timing: () => timing,
      setTiming: v => { timing = v; },
      refresh: () => { refreshed++; },
      shelf: () => {},
      exit: () => {}
    };
    const nodes = {};
    for (const id of ['readerContentRenderContainer', 'readerToolBar',
                      'wb-swipe-off', 'wb-swipe-on', 'wb-swipe-touch', 'wb-swipe-paint',
                      'wb-act-refresh-now', 'wb-shelf', 'wb-quit']) {
      const el = doc.createElement('div');
      el.id = id;
      doc.body.appendChild(el);
      nodes[id] = el;
    }
    vm.runInNewContext(coreCode, win);
    doc.getElementById('wb-native-action').onclick();
    const html = () => doc.getElementById('wb-root').innerHTML;
    assert(html().includes('翻页动画') && html().includes('wb-swipe-off') && html().includes('wb-swipe-on'));
    assert(!html().includes('触发时机') && !html().includes('wb-swipe-touch') && !html().includes('wb-swipe-paint'));
    assert(!html().includes('>显示<'));
    assert(html().includes('>导航<') && html().includes('wb-act-refresh-now') && html().includes('wb-shelf') && html().includes('wb-quit'));
    nodes['wb-swipe-on'].onclick();
    assert.strictEqual(enabled, true);
    assert(html().includes('触发时机') && html().includes('wb-swipe-touch') && html().includes('wb-swipe-paint'));
    nodes['wb-swipe-paint'].onclick();
    assert.strictEqual(timing, 'paint');
    nodes['wb-swipe-off'].onclick();
    assert.strictEqual(enabled, false);
    assert(!html().includes('触发时机') && !html().includes('wb-swipe-touch'));
    nodes['wb-act-refresh-now'].onclick();
    assert.strictEqual(refreshed, 1);
  }
  console.log('  [PASS] Paperwhite panel: page-turn toggle, conditional timing, refresh in navigation');

  // The outer reader can supply the font that makes an encoded chapter legible.
  for (const usePageFont of [true, false]) {
    const { win, doc } = createFakeDom('dom');
    const content = doc.querySelector('.readerChapterContent');
    const reader = doc.createElement('section');
    doc.body.appendChild(reader);
    reader.appendChild(content);
    win.location.pathname = '/reader';
    doc.fonts = [{ family: '"ChapterFace"' }];
    win.getComputedStyle = () => ({
      fontFamily: usePageFont ? 'ChapterFace, serif' : 'serif',
      display: 'block', visibility: 'visible', lineHeight: '32px'
    });
    win.localStorage.setItem('wb_kindle_cfg_v1', JSON.stringify({fontId: 'sys-song'}));
    vm.runInNewContext(decodedFull, win);
    const vp = doc.getElementById('wb-viewport');
    assert.strictEqual(vp.parentNode, doc.body, 'Avoid clipping inside transformed reader ancestors');
    const css = doc.getElementById('wb-reader-style').textContent;
    assert.strictEqual(css.includes('STSong'), !usePageFont);
    if (usePageFont) assert.strictEqual(content.parentNode.style.fontFamily, 'ChapterFace, serif');
    const api = win.__WB_KINDLE_BEAUTY__;
    api.openPanel();
    const panel = doc.getElementById('wb-root');
    assert.strictEqual(panel.innerHTML.includes('wb-act-fonts'), !usePageFont);
    assert(!panel.innerHTML.includes('wb-fullscreen'));
    doc.fullscreenEnabled = true;
    doc.documentElement.requestFullscreen = doc.exitFullscreen = () => {};
    api.openPanel();
    assert(panel.innerHTML.includes('wb-fullscreen'));
  }
  // A selector tied to the original reader can disappear when pagination moves
  // the chapter. The ink edition must retain it even before font registration.
  const ink = createFakeDom('dom');
  const chapter = ink.doc.querySelector('.readerChapterContent');
  const paragraph = chapter.querySelector('p');
  ink.doc.fonts = [{family: 'UnrelatedFace'}];
  ink.win.getComputedStyle = (node) => ({
    fontFamily: node === paragraph && chapter.parentNode === ink.doc.body ? 'InkFace' : 'serif'
  });
  ink.win.localStorage.setItem('wb_kindle_cfg_v1', JSON.stringify({fontId: 'sys-song'}));
  vm.runInNewContext(decodedFull, ink.win);
  assert.strictEqual(paragraph.style.fontFamily, 'InkFace');
  assert(!ink.doc.getElementById('wb-reader-style').textContent.includes('STSong'));

  const empty = createFakeDom('dom');
  const zeroHeight = empty.doc.querySelector('.readerChapterContent');
  zeroHeight.offsetHeight = 0;
  vm.runInNewContext(decodedFull, empty.win);
  assert.strictEqual(zeroHeight.parentNode, empty.doc.body);
  assert.strictEqual(empty.doc.getElementById('wb-viewport'), null);
  assert.strictEqual(empty.win.localStorage.getItem('wb_kindle_cfg_v1'), null);

  console.log('  [PASS] Chapter fonts, user fonts and fullscreen capability');

  // Simulated DOM test: E-Ink HTML DOM mode
  const domEnv = createFakeDom('dom');
  vm.runInNewContext(coreCode, domEnv.win);
  const apiDom = domEnv.win.__WB_KINDLE_BEAUTY__;
  assert(apiDom, 'Core API should initialize in DOM mode');
  const stDom = apiDom.getState();
  assert.strictEqual(stDom.mode, 'dom', 'Should detect E-Ink HTML DOM mode');
  assert(stDom.pages.length >= 2, `Should paginate chapter into >=2 pages, got ${stDom.pages.length}`);
  // Simulate right-side tap -> next page
  domEnv.listeners.click({ clientX: 520, target: domEnv.doc.body });
  assert.strictEqual(stDom.pageIndex, 1, 'Right tap should advance to page 2');
  // Simulate center tap -> toggle panel open
  domEnv.listeners.click({ clientX: 300, target: domEnv.doc.body });
  assert.strictEqual(stDom.panelOpen, true, 'Center tap should open typography panel');
  console.log(`  [PASS] E-Ink HTML DOM simulation (${stDom.pages.length} pages, tap zones & panel verified)`);

  // Simulated DOM test: Desktop Canvas mode
  const canvasEnv = createFakeDom('canvas');
  vm.runInNewContext(coreCode, canvasEnv.win);
  const apiCanvas = canvasEnv.win.__WB_KINDLE_BEAUTY__;
  assert.strictEqual(apiCanvas.getState().mode, 'canvas', 'Should detect Desktop Canvas mode');
  canvasEnv.listeners.click({ clientX: 520, target: canvasEnv.doc.body });
  assert.strictEqual(canvasEnv.nextBtn.clicked, 1, 'Right tap in Canvas mode should click native next button');
  console.log('  [PASS] Desktop Canvas simulation (white theme & tap delegation verified)');

  console.log('ALL CHECKS PASSED.');
}

run();
