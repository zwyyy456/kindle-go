// Build host only. Do not ship the font tooling or the development runtime.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const core = read('../core/weread-beauty-core.js');
const bridge = read('src/reader.js');
const tableFile = '../jailbreak/weread-beauty/fonts/ink/fzys-v1.table';
const table = fs.existsSync(path.join(__dirname, tableFile)) ? read(tableFile) : '';
if (!table) console.warn('No glyph table, using WeRead fonts only');
if (table && crypto.createHash('sha256').update(table).digest('hex') !==
    'cc81d9e4a52e96f6da6cbd8e8cc25e90452bf8281e0f0ab45b3b48b1ef19cf3e') {
  throw new Error('Invalid ink glyph table');
}
const src = bridge.replace('/* SHARED_READER */', () =>
  'window.__WB_INK_SYSTEM__ = ' + JSON.stringify(table) + ';\n' + core);
new Function(src);
fs.writeFileSync(process.argv[2], src);
