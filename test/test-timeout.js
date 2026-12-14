'use strict';
/* 超时回归测试：起一个永不响应的本地服务器，确认请求会按时 reject 而不是挂死 */

const http = require('http');
const path = require('path');
const Module = require('module');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  → ' + extra : '')); }
}

/* 1. 起一个永不回应的服务器 */
const silent = http.createServer(function (req, res) {
  // 故意不写任何东西，也不 end
});
let silentPort = 0;

function stubVscode(baseUrl) {
  const fake = {
    StatusBarAlignment: { Left: 1, Right: 2 },
    ViewColumn: { Beside: -2, One: 1 },
    commands: { registerCommand: function () { return { dispose: function () {} }; }, executeCommand: function () { return Promise.resolve([]); } },
    window: {
      activeTextEditor: null,
      createStatusBarItem: function () { return { text: '', show: function () {}, dispose: function () {} }; },
      showInformationMessage: function () { return Promise.resolve(); },
      showErrorMessage: function () { return Promise.resolve(); },
      showWarningMessage: function () { return Promise.resolve(); },
      setStatusBarMessage: function () { return { dispose: function () {} }; },
      createWebviewPanel: function () {
        return { webview: { html: '', onDidReceiveMessage: function () {} }, onDidDispose: function () {}, reveal: function () {}, dispose: function () {} };
      }
    },
    workspace: { getConfiguration: function () { return { get: function (k) { if (k === 'baseUrl') return baseUrl; if (k === 'apiKey') return 'sk-test'; if (k === 'model') return 'test-model'; return undefined; } }; } },
    env: { clipboard: { writeText: function () { return Promise.resolve(); } } }
  };
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request === 'vscode') return 'fake-vscode';
    return origResolve.call(this, request, parent, isMain, options);
  };
  require.cache['fake-vscode'] = { id: 'fake-vscode', filename: 'fake-vscode', loaded: true, exports: fake };
}

(async function main() {
  console.log('=== 超时回归测试 ===');

  await new Promise(function (r) { silent.listen(0, '127.0.0.1', r); });
  silentPort = silent.address().port;
  console.log('  静默服务器端口: ' + silentPort);

  stubVscode('http://127.0.0.1:' + silentPort + '/v1');
  const extPath = path.join(__dirname, '..', 'extension.js');
  delete require.cache[extPath];
  const ext = require(extPath);

  const context = { subscriptions: [], globalState: { get: function () { return undefined; }, update: function () {}, keys: function () { return []; } } };
  ext.activate(context);

  const t0 = Date.now();
  let outcome = null;
  const GUARD_MS = 70000;   // 模型超时 45s + Bing 兜底 20s + 余量
  const timeoutGuard = new Promise(function (resolve) {
    setTimeout(function () { resolve({ kind: 'HUNG' }); }, GUARD_MS);
  });

  const run = ext._internals.runPipeline(context, 'Fetch a user by id from the database.', 'fetch_user', true)
    .then(function () { return { kind: 'RESOLVED' }; })
    .catch(function (e) { return { kind: 'REJECTED', msg: e && e.message }; });

  outcome = await Promise.race([run, timeoutGuard]);
  const elapsed = Date.now() - t0;

  console.log('  结果: ' + outcome.kind + (outcome.msg ? ' (' + outcome.msg + ')' : '') + '  耗时 ' + elapsed + 'ms');

  ok('请求没有挂死（不是 HUNG）', outcome.kind !== 'HUNG', '等了 ' + elapsed + 'ms');
  ok('整体在 70 秒内结束', elapsed < GUARD_MS, elapsed + 'ms');
  ok('模型超时不超过 50 秒', elapsed < 50000 || outcome.kind === 'RESOLVED', elapsed + 'ms');

  silent.close();
  ext.deactivate();

  console.log('');
  console.log(pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.log('测试自身出错: ' + e.message);
  process.exit(1);
});
