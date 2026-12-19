// KPW1 measures the source spans with a narrow default face but paints
// full-em fzys quotes. Use the firmware's full-em STSong quotes only while
// the site measures. Keep the original text node, span count and reader HTML.
function kindleQuoteMeasure(doc, root, original, receiver, args) {
  'use strict';
  if (!root || root.id !== 'readerContentRenderContainer') {
    return original.apply(receiver, args);
  }
  var changes = [], fragments = {}, result;
  function prepare() {
    var nodes = root.querySelectorAll('span[wid="0"],a[wid="0"]');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i], text = node.firstChild;
      if (!text || text.nodeType !== 3 || text.nextSibling ||
          (text.nodeValue !== '\u2018' && text.nodeValue !== '\u2019')) { continue; }
      // An explicit reader font already measures its own punctuation.
      var family = doc.defaultView.getComputedStyle(node, null).fontFamily || '';
      if (!/^(?:["']?PingFang SC["']?|sans-serif)(?:,|$)/i.test(family)) { continue; }
      changes.push({node: node, text: text, holder: doc.createElement('font')});
    }
    // Keep style reads and DOM writes in separate passes. A wrapper outside
    // the source span would shift the site's long-chapter batch boundaries.
    for (var j = 0; j < changes.length; j++) {
      var change = changes[j], holder = change.holder;
      holder.setAttribute('face', 'STSong');
      holder.setAttribute('data-wb-measure', '1');
      change.node.replaceChild(holder, change.text);
      holder.appendChild(change.text);
      fragments[change.text.nodeValue] = holder.outerHTML;
    }
  }
  function restore() {
    for (var k = 0; k < changes.length; k++) {
      var item = changes[k];
      if (item.holder.parentNode === item.node) { item.node.replaceChild(item.text, item.holder); }
    }
  }
  try {
    prepare();
  } catch (ignore) {
    restore();
    return original.apply(receiver, args);
  }
  try {
    result = original.apply(receiver, args);
  } finally {
    restore();
  }
  // collect_html serializes the source span into two page caches. Remove
  // only the exact temporary markup, so fzys and live previews still paint.
  if (changes.length && result) {
    var content = result.content || [], html = result.randomHtml || [];
    var clean = function (s) {
      if (typeof s !== 'string' || s.indexOf('data-wb-measure') === -1) { return s; }
      if (fragments['\u2018']) { s = s.replace(fragments['\u2018'], '\u2018'); }
      if (fragments['\u2019']) { s = s.replace(fragments['\u2019'], '\u2019'); }
      return s;
    };
    for (var c = 0; c < content.length; c++) {
      if (content[c].text === '\u2018' || content[c].text === '\u2019') { content[c].html = clean(content[c].html); }
    }
    for (var h = 0; h < html.length; h++) { html[h] = clean(html[h]); }
  }
  return result;
}
