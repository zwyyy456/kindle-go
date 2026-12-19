// Simulate a private browser pipe with one attached page and a second tab.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const mode = process.argv[2];
if (mode === 'kill') process.on('SIGTERM', () => {});
const sessionId = 'test-session';
const targetId = 'reading-page';
const send = data => fs.writeSync(4, JSON.stringify(data) + '\0');
const event = (method, params) => send({sessionId, method, params});
const buffer = Buffer.alloc(4096);
let pending = '', requested = false;
for (;;) {
  const count = fs.readSync(3, buffer);
  assert.ok(count);
  pending += buffer.toString('utf8', 0, count);
  while (pending.includes('\0')) {
    const end = pending.indexOf('\0');
    const msg = JSON.parse(pending.slice(0, end));
    pending = pending.slice(end + 1);
    const {id, method, params} = msg;
    if (method === 'Target.getTargets') {
      send({id, result: {targetInfos: [{type:'page', targetId}, {type:'page', targetId:'other'}]}});
    } else if (method === 'Target.attachToTarget') {
      assert.equal(params.targetId, targetId);
      send({id, result:{sessionId}});
    } else if (method === 'Page.navigate') {
      event('Page.frameNavigated', {frame:{id:'frame', url:params.url}});
      event('Runtime.executionContextCreated', {context:{id:7, auxData:{isDefault:true, frameId:'frame'}}});
      event('Runtime.bindingCalled', {executionContextId:7, name:'wbDisplay', payload:'exit'});
    } else if (method === 'Target.closeTarget') {
      assert.equal(msg.sessionId, undefined);
      assert.equal(params.targetId, targetId);
      assert.ok(!requested);
      requested = true;
      if (mode === 'page') process.exit(0);
      send({id, error:{code:-32601, message:'Unsupported'}});
    } else if (method === 'Browser.close') {
      assert.ok(requested);
      assert.equal(msg.sessionId, undefined);
      if (mode === 'browser') process.exit(0);
      send({id, error:{code:-32601, message:'Unsupported'}});
    }
  }
}
