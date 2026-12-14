'use strict';
/* 用假的 vscode 模块跑一遍 activate()，确认扩展能被加载、命令都注册上 */

const path = require('path');
const Module = require('module');

const registered = [];
const messages = [];

const fakeVscode = {
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { Beside: -2, One: 1 },
  commands: {
    registerCommand: function (name, fn) { registered.push(name); return { dispose: function () {} }; },
    executeCommand: function () { return Promise.resolve([]); }
  },
  window: {
    activeTextEditor: null,
    createStatusBarItem: function () {
      return { text: '', tooltip: '', command: '', show: function () {}, hide: function () {}, dispose: function () {} };
    },
    showInformationMessage: function (m) { messages.push(m); return Promise.resolve(); },
    showErrorMessage: function (m) { messages.push(m); return Promise.resolve(); },
    showWarningMessage: function (m) { messages.push(m); return Promise.resolve(); },
    setStatusBarMessage: function () { return { dispose: function () {} }; },
    createWebviewPanel: function () {
      return {
        webview: { html: '', onDidReceiveMessage: function () {} },
        onDidDispose: function () {},
        reveal: function () {},
        dispose: function () {}
      };
    }
  },
  workspace: {
    getConfiguration: function () {
      return { get: function (k) { return undefined; } };
    }
  },
  env: { clipboard: { writeText: function () { return Promise.resolve(); } } }
};

// 把 require('vscode') 劫持到假模块
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === 'vscode') return 'fake-vscode';
  return origResolve.call(this, request, parent, isMain, options);
};
require.cache['fake-vscode'] = { id: 'fake-vscode', filename: 'fake-vscode', loaded: true, exports: fakeVscode };

const ext = require(path.join(__dirname, '..', 'extension.js'));

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  PASS  ' + name); } else { fail++; console.log('  FAIL  ' + name); }
}

console.log('=== extension.js 冒烟测试 ===');
ok('导出 activate', typeof ext.activate === 'function');
ok('导出 deactivate', typeof ext.deactivate === 'function');

const context = { subscriptions: [], globalState: { get: function () { return undefined; }, update: function () { return Promise.resolve(); }, keys: function () { return []; } }, secrets: { get: function () { return Promise.resolve(undefined); }, store: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); } } };
ext.activate(context);
ok('注册了 5 个命令', registered.length === 5);
ok('有 explain 命令', registered.indexOf('hoverDoc.explain') >= 0);
ok('有 retry 命令', registered.indexOf('hoverDoc.retry') >= 0);
ok('有 test 命令', registered.indexOf('hoverDoc.test') >= 0);
ok('有 configure 命令', registered.indexOf('hoverDoc.configure') >= 0);
ok('有 clearCache 命令', registered.indexOf('hoverDoc.clearCache') >= 0);
ok('subscriptions 有内容', context.subscriptions.length > 0);

ext.deactivate();
ok('deactivate 不报错', true);

/* 没有上一次请求时，点「重新翻译」应回落到按光标重来，
   而不是抛异常。这里 activeTextEditor 是 null，所以会提示先打开文件。 */
ok('导出了 retryLast', ext._internals && typeof ext._internals.retryLast === 'function');
messages.length = 0;
ext._internals.retryLast(context);
setTimeout(function () {
  ok('retryLast 没有崩，并给了提示', messages.length > 0);
  console.log('');
  console.log(pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
}, 150);
