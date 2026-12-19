// Exercise only bootstrap message ordering, not screen geometry or rendering.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('../core/kindle-reader.js', 'utf8') + fs.readFileSync('src/reader.js', 'utf8');

async function check(book, early) {
  const messages = [];
  const dom = {};
  const context = {
    location: {origin: 'https://weread.qq.com', pathname: '/wrwebsimplenjlogic/' + (book ? 'reader' : 'shelf')},
    addEventListener() {},
    innerWidth: 618, innerHeight: 824,
    wbDisplay: event => messages.push(event),
    document: {
      readyState: 'loading',
      addEventListener(name, action) { dom[name] = action; },
      getElementById: () => ({offsetWidth: 1, offsetHeight: 1, onclick() {}})
    }
  };
  context.window = context.top = context;
  vm.runInNewContext(source, context);
  let installed = 0;
  const deliver = () => context.__wbBookScript(() => { installed++; });
  assert.equal(messages.includes('load-beauty'), book);
  if (book && early) deliver();
  assert.equal(installed, 0);
  const pending = dom.DOMContentLoaded();
  if (book && !early) {
    assert(!messages.includes('ready'));
    deliver();
  }
  await pending;
  assert.equal(context.__wbBookScript, undefined);
  assert.equal(installed, book ? 1 : 0);
  assert.equal(messages.filter(msg => msg === 'ready').length, 1);
}

Promise.all([check(false, false), check(true, false), check(true, true)])
  .then(() => console.log('PASS: shelf bootstrap and both book script delivery orders'))
  .catch(err => { console.error(err); process.exitCode = 1; });
