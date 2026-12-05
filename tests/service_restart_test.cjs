const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');

function setup(supported = true) {
  const timers = [], exits = [];
  const context = {
    exports: {},
    process: { env: supported ? { FLUX_RESTART_SUPPORTED: '1' } : {}, exit: code => exits.push(code) },
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    require: name => name === 'next/server'
      ? { NextResponse: { json: (body, options) => ({ body, ...options }) } }
      : require(name),
  };
  const source = fs.readFileSync(path.join(__dirname, '../src/app/api/system/service/route.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  return { api: context.exports, timers, exits };
}
function request(headers = {}) {
  return new Request('http://0.0.0.0:4210/api/system/service', {
    method: 'POST', headers: {
      origin: 'http://localhost:4210', 'content-type': 'application/json',
      'x-flux-action': 'restart', 'sec-fetch-site': 'same-origin', ...headers,
    },
  });
}

test('browser origin may differ from internal URL; restart is delayed and deduplicated', async () => {
  const { api, timers, exits } = setup();
  const result = await api.POST(request());
  assert.equal(result.status, 202);
  assert.equal(result.body.instance, (await api.GET()).body.instance);
  await api.POST(request());
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 1000);
  assert.equal(exits.length, 0);
  timers[0].fn();
  assert.deepEqual(exits, [75]);
});
test('cross-site and simple requests cannot restart the service', async () => {
  const { api, timers } = setup();
  for (const headers of [
    { 'sec-fetch-site': 'cross-site' },
    { 'x-flux-action': '' },
    { 'content-type': 'text/plain' },
  ]) assert.equal((await api.POST(request(headers))).status, 403);
  assert.equal(timers.length, 0);
});
test('unsupported launch modes never stop the process', async () => {
  const { api, timers } = setup(false);
  const result = await api.POST(request());
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'RESTART_UNSUPPORTED');
  assert.equal(timers.length, 0);
});
