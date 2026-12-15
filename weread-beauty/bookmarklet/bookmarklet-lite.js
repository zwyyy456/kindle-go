/*
 * Kindle WeRead Beauty - Compact Offline Bookmarklet Source (Strict ES5)
 * Minifies under 6 KB for legacy KPW1 and modern KPW5 stock browsers.
 */
(function (W, D) {
  var K = '__WB_LITE__';
  if (W[K]) { W[K](); return; }
  var S = 'wb_kindle_lite_v1';
  var F = [
    ['\u539f\u7248', ''],
    ['\u5b8b\u4f53', 'STSong,Songti SC,SimSun,serif'],
    ['\u9ed1\u4f53', 'STHeiti,PingFang SC,sans-serif'],
    ['\u6977\u4f53', 'STKai,STKaiti,Kaiti SC,KaiTi,serif']
  ];
  var c = { on: 1, fi: 0, fs: 16, b: 0, ls: 14, ps: 6, ind: 1, nb: 0, mx: 8, my: 6, ul: 1, rf: 5 };
  try {
    var sv = JSON.parse(W.localStorage.getItem(S) || '{}');
    for (var k in sv) { if (c.hasOwnProperty(k)) c[k] = sv[k]; }
  } catch (e) {}
  var st = { open: 0, el: null, par: null, sib: null, vp: null, stg: null, pgs: [0], pi: 0, tc: 0, cv: 0 };

  // Keep the native renderer, page controls and scoped glyph font together.
  if (D.getElementById('readerContentRenderContainer') || D.getElementById('readerPageScroll')) {
    var bar = D.getElementById('readerToolBar');
    if (!bar) return;
    var bold = D.createElement('span');
    bold.className = 'readerToolBar_catalog';
    var inkBold = function() {
      bold.textContent = c.b ? '\u5e38\u89c4' : '\u52a0\u7c97';
      css('wb-s', c.b ? '#readerContentRenderContainer .wr_abs{-webkit-text-stroke:0.4px currentColor}' : '');
    };
    W[K] = bold.onclick = function(e) {
      if (e) e.stopPropagation();
      c.b = c.b ? 0 : 1;
      save();
      inkBold();
    };
    bar.appendChild(bold);
    inkBold();
    return;
  }

  function save() { try { W.localStorage.setItem(S, JSON.stringify(c)); } catch (e) {} }
  function cl(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function css(id, t) {
    var e = D.getElementById(id);
    if (!e) { e = D.createElement('style'); e.id = id; (D.head || D.documentElement).appendChild(e); }
    e.textContent = t;
  }
  function B(a, l) { return '<i data-a=' + a + '>' + l + '</i>'; }
  function lockVP() {
    var m = D.querySelector('meta[name=viewport]');
    if (!m) { m = D.createElement('meta'); m.name = 'viewport'; (D.head || D.documentElement).appendChild(m); }
    m.content = 'width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no';
  }
  function findDom() {
    var sels = ['.readerChapterContent', '.chapterContent', '.wr_reader_content', '.reader_content', '#readerContent', '#renderTargetContent'];
    for (var i = 0; i < sels.length; i++) {
      var e = D.querySelector(sels[i]);
      if (e && (e.textContent || '').replace(/\s+/g, '').length > 60 && !e.getElementsByTagName('canvas').length) return e;
    }
    var best = null, bs = 0, ds = D.querySelectorAll('article,main,section,div');
    for (var j = 0; j < ds.length; j++) {
      var d = ds[j], ps = d.getElementsByTagName('p').length;
      if (ps < 2 || d.id.indexOf('wb-') === 0) continue;
      var sc = ps * 40 + Math.min((d.textContent || '').length, 3000) - d.getElementsByTagName('div').length * 15;
      if (sc > bs) { bs = sc; best = d; }
    }
    return best;
  }
  function flash() {
    var f = D.getElementById('wb-fl');
    if (!f) { f = D.createElement('div'); f.id = 'wb-fl'; f.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:999999;display:none'; D.body.appendChild(f); }
    f.style.background = '#000'; f.style.display = 'block';
    setTimeout(function () { f.style.background = '#fff'; setTimeout(function () { f.style.display = 'none'; }, 120); }, 160);
  }
  function nav(dir) {
    var sels = dir > 0 ? ['.renderTarget_pager_button_right', '.readerFooter_button', '.nextChapter'] : ['.readerHeaderButton', '.prevChapter'];
    for (var i = 0; i < sels.length; i++) { var b = D.querySelector(sels[i]); if (b) { b.click(); return 1; } }
    return 0;
  }
  function keepFont(el) {
    var ink = /\/wrwebsimplenjlogic\//.test(W.location.pathname);
    if (ink) return true;
    if (!D.fonts || !D.fonts.forEach || !W.getComputedStyle) return false;
    var family = W.getComputedStyle(el.querySelector('p') || el).fontFamily || '';
    D.fonts.forEach(function(f) {
      if (family.indexOf(f.family.replace(/['"]/g,'')) >= 0) ink = true;
    });
    return ink;
  }
  function paint() {
    if (!c.on) { css('wb-s', ''); return; }
    var ff = !st.keep && F[c.fi] && F[c.fi][1] ? 'font-family:' + F[c.fi][1] + '!important;' : '';
    var lh = (1.2 + c.ls * 0.05).toFixed(2);
    var t = 'html,body{background:#fff!important;color:#000!important;margin:0!important;padding:0!important}' +
      '.readerTopBar,.readerControls,.readerFooter,.readerContentHeader,#renderTargetWatermark{display:none!important}' +
      '#wb-ft{position:fixed;left:0;right:0;bottom:0;height:24px;line-height:24px;background:#fff;color:#000;border-top:1px solid #bbb;font:12px sans-serif;text-align:right;padding:0 10px;z-index:99990}' +
      '#wb-p{position:fixed;left:0;right:0;bottom:0;background:#fff;color:#000;border-top:2px solid #000;font:13px sans-serif;padding:8px 10px;z-index:99995;display:none}' +
      '#wb-p .r{padding:5px 0;border-bottom:1px solid #ddd}#wb-p b{display:inline-block;min-width:24px;text-align:center}' +
      '#wb-p i,#wb-p a{font-style:normal;display:inline-block;border:1px solid #000;padding:2px 7px;margin:0 2px;color:#000;text-decoration:none;font-weight:bold;cursor:pointer}';
    if (!st.cv) {
      t += 'html,body{overflow:hidden!important;height:100%!important}' +
        '#wb-stg p,#wb-stg div,#wb-stg span{color:#000!important;background:transparent!important;font-size:' + c.fs + 'pt!important;line-height:' + lh + '!important;' + ff + (c.b ? 'font-weight:700!important;' : '') + '}' +
        '#wb-stg p{margin:0 0 ' + (c.ps * 1.2).toFixed(1) + 'pt 0!important;text-indent:' + (c.ind ? '2em' : '0') + '!important;text-align:justify!important}' +
        '#wb-stg h1,#wb-stg h2,#wb-stg h3{text-indent:0!important;font-weight:700!important;' + ff + '}#wb-stg img{max-width:100%!important;height:auto!important}';
      if (c.ul) t += '#wb-stg [class*=underline],#wb-stg [class*=highlight],#wb-stg u{text-decoration:none!important;border-bottom:none!important;background:transparent!important}';
      if (c.nb) t += '#wb-stg .wb-e{display:none!important}';
    } else if (D.body && D.body.className.indexOf('wr_whiteTheme') < 0) {
      D.body.className += ' wr_whiteTheme';
    }
    css('wb-s', t);
  }
  function paginate(keep) {
    if (st.cv || !st.vp || !st.stg) return;
    var ratio = keep && st.pgs.length > 1 ? st.pi / (st.pgs.length - 1) : 0;
    var px = Math.round(c.mx * 1.33), py = Math.round(c.my * 1.33);
    var av = (W.innerHeight || 760) - 24 - py * 2;
    if (av < 100) av = 100;
    st.vp.style.cssText = 'position:fixed;left:0;right:0;top:0;bottom:24px;overflow:hidden;background:#fff;z-index:50;box-sizing:border-box;padding:' + py + 'px ' + px + 'px';
    var ps = st.el.querySelectorAll('p,div');
    for (var i = 0; i < ps.length; i++) {
      var n = ps[i], emp = !n.getElementsByTagName('img').length && !(n.textContent || '').replace(/[\s\u00a0\u3000]+/g, '');
      n.className = emp ? (n.className + ' wb-e') : n.className.replace(/\bwb-e\b/g, '');
    }
    st.stg.style.marginTop = '0px';
    var th = st.stg.scrollHeight || av, lh = Math.round(c.fs * 1.33 * (1.2 + c.ls * 0.05));
    var step = Math.max(lh, Math.floor(av / lh) * lh);
    st.pgs = [0];
    for (var y = step; y < th - 4; y += step) st.pgs.push(y);
    st.pi = Math.round(ratio * (st.pgs.length - 1));
    go(st.pi, 0);
  }
  function go(i, turn) {
    if (st.cv) {
      if (!nav(i > 0 ? 1 : -1)) W.scrollBy(0, (i > 0 ? 1 : -1) * Math.round((W.innerHeight || 700) * 0.85));
    } else {
      if (i < 0) { nav(-1); return; }
      if (i >= st.pgs.length) { nav(1); return; }
      st.pi = i;
      st.stg.style.marginTop = (-st.pgs[i]) + 'px';
      var ft = D.getElementById('wb-ft');
      if (ft) ft.textContent = '\u672c\u7ae0 ' + (st.pi + 1) + ' / ' + st.pgs.length + ' \u9875';
    }
    if (turn && c.rf > 0) { st.tc++; if (st.tc >= c.rf) { st.tc = 0; flash(); } }
  }
  function renderP() {
    var p = D.getElementById('wb-p');
    if (!p) { p = D.createElement('div'); p.id = 'wb-p'; D.body.appendChild(p); }
    p.innerHTML =
      '<div class=r><b>\u6392\u7248</b> ' + (st.keep ? '\u539f\u7248\u5b57\u4f53' : B('fi', '\u5b57\u4f53:' + F[c.fi][0])) + B('b', '\u52a0\u7c97:' + (c.b ? '\u5f00' : '\u5173')) + B('x', '\u5173\u95ed') + '</div>' +
      '<div class=r>\u5b57\u53f7' + B('fs-', '-') + '<b>' + c.fs + '</b>' + B('fs+', '+') +
      ' \u884c\u8ddd' + B('ls-', '-') + '<b>' + c.ls + '</b>' + B('ls+', '+') +
      ' \u6bb5\u8ddd' + B('ps-', '-') + '<b>' + c.ps + '</b>' + B('ps+', '+') + '</div>' +
      '<div class=r>\u8fb9\u8ddd' + B('mx-', '-') + '<b>' + c.mx + '</b>' + B('mx+', '+') +
      ' \u5168\u5237' + B('rf-', '-') + '<b>' + c.rf + '</b>' + B('rf+', '+') + B('fl', '\u7acb\u5373\u5168\u5237') + '</div>' +
      '<div class=r>' + B('ind', '\u7f29\u8fdb:' + (c.ind ? '\u5f00' : '\u5173')) + B('nb', '\u53bb\u7a7a\u884c:' + (c.nb ? '\u5f00' : '\u5173')) + B('ul', '\u53bb\u5212\u7ebf:' + (c.ul ? '\u5f00' : '\u5173')) +
      (st.cv ? '<a href=https://ink.weread.qq.com/>\u58a8\u6c34\u5c4f\u7248</a>' : '') + B('off', '\u6062\u590d\u539f\u7248') + '</div>';
    p.onclick = function (e) {
      e = e || W.event;
      var t = e.target || e.srcElement, a = t && t.getAttribute && t.getAttribute('data-a');
      if (!a) return;
      if (e.stopPropagation) e.stopPropagation();
      if (a === 'x') { st.open = 0; p.style.display = 'none'; return; }
      if (a === 'fl') { st.open = 0; p.style.display = 'none'; flash(); return; }
      if (a === 'off') {
        c.on = 0; save(); st.open = 0; p.style.display = 'none'; css('wb-s', '');
        if (st.el && st.par) { try { st.par.insertBefore(st.el, st.sib); } catch (er) {} }
        if (st.vp && st.vp.parentNode) st.vp.parentNode.removeChild(st.vp);
        var ft = D.getElementById('wb-ft'); if (ft) ft.style.display = 'none';
        return;
      }
      if (a === 'fi') c.fi = (c.fi + 1) % F.length;
      if (a === 'b') c.b = c.b ? 0 : 1;
      if (a === 'fs-') c.fs = cl(c.fs - 1, 12, 28);
      if (a === 'fs+') c.fs = cl(c.fs + 1, 12, 28);
      if (a === 'ls-') c.ls = cl(c.ls - 1, 0, 30);
      if (a === 'ls+') c.ls = cl(c.ls + 1, 0, 30);
      if (a === 'ps-') c.ps = cl(c.ps - 1, 0, 30);
      if (a === 'ps+') c.ps = cl(c.ps + 1, 0, 30);
      if (a === 'mx-') c.mx = cl(c.mx - 2, 4, 32);
      if (a === 'mx+') c.mx = cl(c.mx + 2, 4, 32);
      if (a === 'rf-') c.rf = cl(c.rf - 1, 0, 20);
      if (a === 'rf+') c.rf = cl(c.rf + 1, 0, 20);
      if (a === 'ind') c.ind = c.ind ? 0 : 1;
      if (a === 'nb') c.nb = c.nb ? 0 : 1;
      if (a === 'ul') c.ul = c.ul ? 0 : 1;
      save(); paint(); paginate(1); renderP();
    };
  }
  function tog() {
    if (!c.on) { c.on = 1; save(); boot(); return; }
    st.open = !st.open;
    renderP();
    D.getElementById('wb-p').style.display = st.open ? 'block' : 'none';
  }
  function boot() {
    lockVP();
    st.cv = !!D.querySelector('.wr_canvasContainer canvas');
    st.el = st.cv ? null : findDom();
    if (!st.cv && st.el) {
      st.keep = keepFont(st.el);
      st.par = st.el.parentNode; st.sib = st.el.nextSibling;
      st.vp = D.createElement('div'); st.vp.id = 'wb-vp';
      st.stg = D.createElement('div'); st.stg.id = 'wb-stg';
      if (st.keep && W.getComputedStyle) st.stg.style.fontFamily = W.getComputedStyle(st.el.querySelector('p') || st.el).fontFamily || '';
      st.stg.appendChild(st.el); st.vp.appendChild(st.stg); D.body.appendChild(st.vp);
    }
    var ft = D.getElementById('wb-ft');
    if (!ft) {
      ft = D.createElement('div'); ft.id = 'wb-ft';
      ft.textContent = st.cv ? '\u684c\u9762\u7248\u8f85\u52a9' : '\u70b9\u4e2d\u95f4\u8c03\u6392\u7248';
      ft.onclick = tog;
      D.body.appendChild(ft);
    }
    ft.style.display = 'block';
    paint();
    paginate(0);
  }
  D.addEventListener('click', function (e) {
    if (!c.on) return;
    var t = e.target;
    while (t && t !== D.body) {
      if (t.id === 'wb-p' || t.id === 'wb-ft' || t.tagName === 'A' || t.tagName === 'BUTTON') return;
      t = t.parentNode;
    }
    if (st.open) { tog(); return; }
    var x = e.clientX || 0, w = W.innerWidth || 600;
    if (x < w * 0.32) go(st.cv ? -1 : st.pi - 1, 1);
    else if (x > w * 0.68) go(st.cv ? 1 : st.pi + 1, 1);
    else tog();
  }, false);
  W[K] = tog;
  boot();
})(window, document);
