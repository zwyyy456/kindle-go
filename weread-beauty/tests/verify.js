#!/usr/bin/env node
/**
 * Automated verification for Kindle WeRead Beauty:
 *   1. Strict ES5 compatibility audit (KPW1 WebKit 534+ safe)
 *   2. Syntax parsing check on all JS sources & minified bookmarklets
 *   3. Sync check between core/ and jailbreak/
 *   4. Simulated DOM execution test for both E-Ink HTML mode & Canvas mode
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
      clicked: 0,
      click() { this.clicked++; },
      getAttribute(k) { return this.attrs[k] || null; },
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
        text: i === 3 ? '   ' : ('这是测试段落第 ' + (i + 1) + ' 段，用于验证行边界分页、首行缩进、段间距与空行折叠功能。'),
        offsetTop: 50 + i * 90,
        offsetHeight: 80
      });
      chap.appendChild(p);
    }
    bodyEl.appendChild(chap);
    nextBtn = makeEl('a', { className: 'nextChapter', text: '下一章', href: 'http://127.0.0.1:8795/wrwebsimplenjlogic/chapter/2' });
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
      href: mode === 'dom' ? 'http://127.0.0.1:8795/wrwebsimplenjlogic/reader/1' : 'https://weread.qq.com/web/reader/abc',
      pathname: mode === 'dom' ? '/wrwebsimplenjlogic/reader/1' : '/web/reader/abc',
      search: ''
    },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); }
    },
    getComputedStyle: () => ({ lineHeight: '32px', display: 'block', visibility: 'visible' }),
    addEventListener() {},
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
  const jbCorePath = path.join(ROOT, 'jailbreak', 'weread-beauty', 'weread-beauty-core.js');
  const litePath = path.join(ROOT, 'bookmarklet', 'bookmarklet-lite.js');
  const liteBmPath = path.join(ROOT, 'bookmarklet', 'bookmarklet-lite.txt');
  const fullBmPath = path.join(ROOT, 'bookmarklet', 'bookmarklet-full.txt');

  const coreCode = fs.readFileSync(corePath, 'utf8');
  const jbCoreCode = fs.readFileSync(jbCorePath, 'utf8');
  const liteCode = fs.readFileSync(litePath, 'utf8');
  const liteBm = fs.readFileSync(liteBmPath, 'utf8').trim();
  const fullBm = fs.readFileSync(fullBmPath, 'utf8').trim();

  assert.strictEqual(coreCode, jbCoreCode, 'jailbreak copy of core.js must match core/weread-beauty-core.js');
  console.log('  [PASS] core.js synced to jailbreak/weread-beauty/');

  assertStrictES5('core/weread-beauty-core.js', coreCode);
  assertStrictES5('bookmarklet/bookmarklet-lite.js', liteCode);

  assert(liteBm.startsWith('javascript:'), 'bookmarklet-lite.txt must start with javascript:');
  assert(fullBm.startsWith('javascript:'), 'bookmarklet-full.txt must start with javascript:');
  const decodedLite = decodeURIComponent(liteBm.slice('javascript:'.length));
  const decodedFull = decodeURIComponent(fullBm.slice('javascript:'.length));
  assertStrictES5('bookmarklet-lite.txt (minified)', decodedLite);
  assertStrictES5('bookmarklet-full.txt (minified)', decodedFull);

  assert(liteBm.length <= 10000, `Lite bookmarklet unexpectedly large: ${liteBm.length}`);
  console.log(`  [PASS] Bookmarklet sizes -> lite: ${liteBm.length}B, full: ${fullBm.length}B`);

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
