// Built with the shared ES5 wipe engine. No remote script or font requests.
(function (win, doc) {
  'use strict';
  /* INK_WIPE */
  if (win.__WB_KINDLE_BEAUTY__) { win.__WB_KINDLE_BEAUTY__.openPanel(); return; }
  if (win.__WB_PAPERWHITE__ || !doc.getElementById('readerContentRenderContainer')) { return; }
  var bar = doc.getElementById('wb-wipe-menu');
  if (bar) { bar.parentNode.removeChild(bar); return; }
  var wipe = win.__WB_WIPE_ONLY__;
  if (!wipe) {
    wipe = createInkWipe(win, doc, function () { return !doc.getElementById('wb-wipe-menu'); });
    win.__WB_WIPE_ONLY__ = wipe;
  }
  wipe.stop();
  bar = doc.createElement('div');
  bar.id = 'wb-wipe-menu';
  bar.style.cssText = 'position:fixed;bottom:0;left:0;right:0;background:white;text-align:center;' +
    'padding:8px 0;border-top:2px solid black;z-index:99999;';
  function add(steps) {
    var btn = doc.createElement('button');
    btn.id = 'wb-wipe-' + steps;
    btn.textContent = steps ? steps + ' 步' : '关';
    btn.style.cssText = 'font-size:16px;padding:8px;margin:3px;border:1px solid black;' +
      (steps === wipe.steps ? 'color:white;background:black;' : 'color:black;background:white;');
    btn.onclick = function () {
      wipe.select(steps);
      bar.parentNode.removeChild(bar);
    };
    bar.appendChild(btn);
  }
  add(0);
  add(4);
  add(6);
  add(8);
  add(12);
  doc.body.appendChild(bar);
})(window, document);
