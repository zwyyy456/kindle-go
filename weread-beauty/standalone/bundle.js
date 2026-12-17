// Build host only. Do not ship the font tooling or the development runtime.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const core = read('../core/weread-beauty-core.js');
let bridge = read('src/reader.js');
if (process.argv[3] === '--x11-paint') {
  bridge = bridge.replace('/* X11_PAINT */ false', 'true');
}
const tableFile = '../jailbreak/weread-beauty/fonts/ink/fzys-v1.table';
const table = fs.existsSync(path.join(__dirname, tableFile)) ? read(tableFile) : '';
if (!table) console.warn('No glyph table, using WeRead fonts only');
if (table && crypto.createHash('sha256').update(table).digest('hex') !==
    'cc81d9e4a52e96f6da6cbd8e8cc25e90452bf8281e0f0ab45b3b48b1ef19cf3e') {
  throw new Error('Invalid ink glyph table');
}
const beauty = 'window.__wbBookScript(function () {\nwindow.__WB_INK_SYSTEM__ = ' +
  JSON.stringify(table) + ';\n' + core + '\n});';
new Function(bridge);
new Function(beauty);
fs.writeFileSync(process.argv[2], bridge);
fs.writeFileSync(path.join(path.dirname(process.argv[2]), 'beauty.js'), beauty);
