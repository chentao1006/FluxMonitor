/* Run with node tests/analytics_usage_test.cjs. Uses a fake sender, no network. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/components/AnalyticsProvider.tsx'), 'utf8');
const moduleSource = source + '\nexport function __testReady(ready: boolean) { analyticsReady = ready; }\nexport function __testKnownPage(page: string) { return pagePaths.has(page); }';
const js = ts.transpileModule(moduleSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const recorded = [];
let consent = 'true';
let storageThrows = false;
let sendThrows = false;
const exportsObject = {};
vm.runInNewContext(js, {
  exports: exportsObject,
  require(name) {
    if (name === '@aptabase/web') return {
      trackEvent(...args) {
        if (sendThrows) throw new Error('local mock failure');
        recorded.push(args);
        return Promise.resolve();
      }
    };
    if (name === 'react') return { createContext() { return {}; } };
    if (['react/jsx-runtime', 'next/navigation', '@/lib/LanguageContext'].includes(name)) return {};
    throw new Error('unexpected import ' + name);
  },
  localStorage: {
    getItem(key) {
      assert.equal(key, 'analytics_enabled');
      if (storageThrows) throw new Error('local mock storage failure');
      return consent;
    },
  },
});
const { trackUsageEvent: track, __testReady: ready, __testKnownPage: knownPage } = exportsObject;
track('terminal_execute_requested');
assert.equal(recorded.length, 0, 'SDK must be ready');
ready(true);
for (const state of [null, 'false', '']) {
  consent = state;
  track('terminal_execute_requested');
}
assert.equal(recorded.length, 0, 'explicit opt-in required');
consent = 'true';
track('terminal_execute_requested', 'private test command');
assert.equal(recorded.length, 1);
assert.deepEqual(recorded[0], ['terminal_execute_requested'], 'only categorical event, never arguments');
track('private host or URL');
assert.equal(recorded.length, 1, 'unknown event must not pass');
storageThrows = true;
assert.doesNotThrow(() => track('config_add_requested'));
assert.equal(recorded.length, 1);
storageThrows = false;
sendThrows = true;
assert.doesNotThrow(() => track('docker_action_requested'), 'SDK must not break user action');
sendThrows = false;
consent = 'false';
track('firewall_apply_requested');
assert.equal(recorded.length, 1, 'opt out is checked immediately');
assert.equal(knownPage('/dashboard/processes'), true);
assert.equal(knownPage('/dashboard/processes?pid=123'), false);
assert.equal(knownPage('/dashboard/private-path'), false);
console.log('Analytics usage consent, allowlist, no-payload and static route regression: PASS');
