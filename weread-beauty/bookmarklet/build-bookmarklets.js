#!/usr/bin/env node
/**
 * Build & sync script for Kindle WeRead Beauty:
 *   1. Copies core/weread-beauty-core.js -> jailbreak/weread-beauty/weread-beauty-core.js
 *   2. Builds full and wipe-only offline bookmarklets
 *   3. Generates bookmarklet/bookmarklet-loader.txt
 *   4. Generates bookmarklet/install-bookmarklet.html
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CORE_SRC = path.join(ROOT, 'core', 'weread-beauty-core.js');
const JB_CORE_DEST = path.join(ROOT, 'jailbreak', 'weread-beauty', 'weread-beauty-core.js');

/**
 * Safe JS minifier (strips comments and unnecessary whitespace while
 * strictly preserving string literals and regex literals).
 */
function minifyJs(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  let lastNonWs = '';

  function isIdentChar(ch) {
    return /[A-Za-z0-9_$]/.test(ch);
  }

  function canStartRegex(prev) {
    return !prev || '([{:;,=!?&|+-*~%^<>'.indexOf(prev) !== -1;
  }

  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && code[i] !== '\n') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = code[i];
        out += c;
        if (c === '\\') {
          i++;
          if (i < n) out += code[i];
        } else if (c === quote) {
          break;
        }
        i++;
      }
      i++;
      lastNonWs = quote;
      continue;
    }

    // Regex literal
    if (ch === '/' && canStartRegex(lastNonWs)) {
      out += ch;
      i++;
      let inClass = false;
      while (i < n) {
        const c = code[i];
        out += c;
        if (c === '\\') {
          i++;
          if (i < n) out += code[i];
        } else if (c === '[') {
          inClass = true;
        } else if (c === ']') {
          inClass = false;
        } else if (c === '/' && !inClass) {
          break;
        }
        i++;
      }
      i++;
      while (i < n && /[gimsuy]/.test(code[i])) {
        out += code[i];
        i++;
      }
      lastNonWs = '/';
      continue;
    }

    // Whitespace
    if (/\s/.test(ch)) {
      while (i < n && /\s/.test(code[i])) i++;
      const prev = out[out.length - 1] || '';
      const upcoming = code[i] || '';
      // Keep one space between adjacent identifier/number tokens or +/- sequences
      if (
        (isIdentChar(prev) && isIdentChar(upcoming)) ||
        (prev === '+' && upcoming === '+') ||
        (prev === '-' && upcoming === '-') ||
        (prev === 'return' && upcoming)
      ) {
        out += ' ';
      }
      continue;
    }

    out += ch;
    lastNonWs = ch;
    i++;
  }

  return out.trim();
}

function toBookmarklet(minifiedJs) {
  // Preserve ASCII readability while escaping characters unsafe in href/bookmarks
  return 'javascript:' + minifiedJs.replace(/%/g, '%25').replace(/"/g, '%22').replace(/#/g, '%23');
}

function escapeHtmlAttr(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 1. Sync core.js into jailbreak package
const coreCode = fs.readFileSync(CORE_SRC, 'utf8');
fs.writeFileSync(JB_CORE_DEST, coreCode, 'utf8');

// 2. Build Full Bookmarklet
const fullMin = minifyJs(coreCode);
const fullBm = toBookmarklet(fullMin);
fs.writeFileSync(path.join(ROOT, 'bookmarklet', 'bookmarklet-full.txt'), fullBm + '\n', 'utf8');

const engine = coreCode.match(/  function createInkWipe\([\s\S]*?\n  \}\n  \/\/ End of offline bookmarklet code\./);
if (!engine) throw new Error('Missing shared ink wipe engine');
const wipeScript = fs.readFileSync(path.join(__dirname, 'wipe.js'), 'utf8')
  .replace('/* INK_WIPE */', () => engine[0]);
const wipeBm = toBookmarklet(minifyJs(wipeScript));
fs.writeFileSync(path.join(__dirname, 'bookmarklet-wipe.txt'), wipeBm + '\n', 'utf8');

// 3. Build Short LAN Loader Bookmarklet
const loaderJs = "(function(){var s=document.createElement('script');s.src='http://192.168.1.100:8795/__wb__/core.js?t='+(+new Date());document.body.appendChild(s);})();";
const loaderBm = 'javascript:' + loaderJs;
fs.writeFileSync(path.join(ROOT, 'bookmarklet', 'bookmarklet-loader.txt'), loaderBm + '\n', 'utf8');

// 4. Generate install-bookmarklet.html
const installHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Kindle 微信读书美化 - 免越狱书签安装页</title>
  <style>
    body { font-family: sans-serif; background: #fff; color: #000; max-width: 700px; margin: 0 auto; padding: 16px; line-height: 1.6; }
    h1 { font-size: 20px; border-bottom: 2px solid #000; padding-bottom: 6px; }
    h2 { font-size: 16px; margin-top: 20px; }
    .card { border: 2px solid #000; padding: 12px; margin: 12px 0; }
    .bm-link { display: inline-block; background: #000; color: #fff; padding: 8px 14px; text-decoration: none; font-weight: bold; margin: 6px 0; }
    textarea { width: 100%; height: 90px; font-family: monospace; font-size: 11px; border: 1px solid #000; box-sizing: border-box; }
    .tip { font-size: 13px; color: #333; }
  </style>
</head>
<body>
  <h1>Kindle 微信读书美化（免越狱书签版）</h1>
  <p class="tip">使用步骤：先将下方链接保存为书签（或复制代码新建书签），再打开 <strong>https://ink.weread.qq.com</strong>（或 <strong>https://weread.qq.com</strong>）进入任意一本书的阅读页，点击该书签即可生效。</p>

  <div class="card">
    <h2>KPW1–KPW4 模拟翻页（${Buffer.byteLength(wipeBm)} 字节）</h2>
    <p class="tip">打开墨水屏版正文后运行书签，选择关、4 步、6 步或 8 步。再次运行可切换。只需翻页时用这个短书签，完整版已包含此功能。浏览器需能保存和执行脚本书签。</p>
    <a class="bm-link" href="${escapeHtmlAttr(wipeBm)}">微信读书模拟翻页</a>
    <textarea readonly onclick="this.select()">${escapeHtmlAttr(wipeBm)}</textarea>
  </div>

  <div class="card">
    <h2>完整离线版（${Buffer.byteLength(fullBm)} 字节）</h2>
    <p class="tip">包含完整的双子面板 UI（排版设置 + 页边距与刷新 + 样字预览字体选择器）、章节进度与下章预取。</p>
    <a class="bm-link" href="${escapeHtmlAttr(fullBm)}">微信读书美化(完整版)</a>
    <textarea readonly onclick="this.select()">${escapeHtmlAttr(fullBm)}</textarea>
  </div>

  <div class="card">
    <h2>局域网超短加载器（${loaderBm.length} 字节）</h2>
    <p class="tip">如果你在电脑上运行 <code>python3 server.py --lan</code>，将下方 IP 改为你的电脑局域网 IP 后保存为书签（默认端口 8795）。</p>
    <textarea readonly onclick="this.select()">${escapeHtmlAttr(loaderBm)}</textarea>
  </div>
</body>
</html>
`;
fs.writeFileSync(path.join(ROOT, 'bookmarklet', 'install-bookmarklet.html'), installHtml, 'utf8');

console.log('Build complete:');
console.log('  synced:', JB_CORE_DEST);
console.log('  bookmarklet-full.txt:', Buffer.byteLength(fullBm), 'bytes');
console.log('  bookmarklet-wipe.txt:', Buffer.byteLength(wipeBm), 'bytes');
console.log('  bookmarklet-loader.txt:', loaderBm.length, 'bytes');
