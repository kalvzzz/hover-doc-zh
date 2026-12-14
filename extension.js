'use strict';

const vscode = require('vscode');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const core = require('./core');
const secrets = require('./secrets');

const VIEW_TYPE = 'hoverDoc.panel';
const CACHE_TTL_MS = 1000 * 60 * 60 * 12;
const CACHE_MAX = 200;

let panel = null;
let lastPayload = null;
let lastRequest = null;
let statusItem = null;

/* ------------------------------------------------------------ 激活 */

function activate(context) {
  secrets.init(context);

  context.subscriptions.push(
    vscode.commands.registerCommand('hoverDoc.explain', function () { safeExplain(context, false); }),
    vscode.commands.registerCommand('hoverDoc.retry', function () { safeExplain(context, true); }),
    vscode.commands.registerCommand('hoverDoc.test', function () { testConnection(context); }),
    vscode.commands.registerCommand('hoverDoc.clearCache', function () { clearCache(context); }),
    vscode.commands.registerCommand('hoverDoc.configure', function () { configureApi(context); })
  );

  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 40);
  statusItem.text = '$(book) 代码讲解';
  statusItem.tooltip = '光标放到函数/语句上，按 Alt+Q：看懂这段代码';
  statusItem.command = 'hoverDoc.explain';
  statusItem.show();
  context.subscriptions.push(statusItem);

  // 首次启动：问一次用不用 AI 版
  firstRunPrompt(context).catch(function () { /* 忽略 */ });
}

/**
 * 首次启动引导：提醒必须配置 API 才能用。
 * 只问一次，结果记在 globalState。
 */
async function firstRunPrompt(context) {
  const asked = context.globalState.get('hoverDoc.askedAIMode');
  if (asked) return;
  await context.globalState.update('hoverDoc.askedAIMode', true);

  const cfg = vscode.workspace.getConfiguration('hoverDoc');
  if (await secrets.hasApiKey(cfg)) return;  // 已经配过了，不打扰

  const pick = await vscode.window.showWarningMessage(
    '代码讲解助手 所有翻译和解释都由 AI 完成，请配置 API 后使用。',
    { modal: false },
    '现在配置',
    '稍后再说'
  );
  if (pick === '现在配置') {
    await configureApi(context);
  } else if (pick === '稍后再说') {
    vscode.window.setStatusBarMessage('未配置 API，功能暂不可用。随时运行命令「配置 API（启用 AI 完整版）」完成设置。', 8000);
  }
}

/**
 * 配置 API：分步问「用哪个服务」→「填 key」→ 存进系统密钥链。
 */
async function configureApi(context) {
  const PRESETS = [
    { label: 'DeepSeek（推荐，国内直连）', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', needsKey: true },
    { label: '本地 Ollama（免费，不联网）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', needsKey: false },
    { label: '其他 OpenAI 兼容服务', baseUrl: '', model: '', needsKey: true }
  ];

  const cfg = vscode.workspace.getConfiguration('hoverDoc');
  const curKey = await secrets.getApiKey(cfg);

  // 已经配过 → 给「更换 / 测试 / 清除」三个选项
  if (curKey) {
    const action = await vscode.window.showQuickPick(
      ['更换 API Key', '测试连接', '清除 API Key（清除后功能将无法使用）'],
      { placeHolder: '当前已配置：' + secrets.maskKey(curKey) }
    );
    if (!action) return;
    if (action === '测试连接') { await testConnection(context); return; }
    if (action.indexOf('清除') === 0) {
      await secrets.clearApiKey();
      await cfg.update('apiKey', '', vscode.ConfigurationTarget.Global);
      vscode.window.showWarningMessage('已清除 API Key。功能现在无法使用，需要重新配置才能恢复。');
      return;
    }
  }

  const preset = await vscode.window.showQuickPick(PRESETS, {
    placeHolder: '选择模型服务（决定 baseUrl 和模型名）'
  });
  if (!preset) return;

  let baseUrl = preset.baseUrl;
  let model = preset.model;

  if (!baseUrl) {
    const input = await vscode.window.showInputBox({
      prompt: '接口地址（要带 /v1）',
      placeHolder: 'https://api.example.com/v1',
      value: String(cfg.get('baseUrl') || ''),
      ignoreFocusOut: true
    });
    if (!input) return;
    baseUrl = input.trim();
  }
  if (!model) {
    const input = await vscode.window.showInputBox({
      prompt: '模型名',
      placeHolder: '例如 deepseek-chat、gpt-4o-mini',
      ignoreFocusOut: true
    });
    if (!input) return;
    model = input.trim();
  }

  if (preset.needsKey) {
    const keyInput = await vscode.window.showInputBox({
      prompt: '粘贴 API Key（保存在系统密钥链里，不会写进 settings.json）',
      password: true,
      placeHolder: 'sk-...',
      ignoreFocusOut: true,
      validateInput: function (v) {
        if (!v || !v.trim()) return '不能为空';
        if (v.trim().length < 8) return '看起来太短了';
        return null;
      }
    });
    if (!keyInput) return;
    await secrets.setApiKey(keyInput);
    // 顺手清掉设置里的明文 key，避免两处并存
    if (cfg.get('apiKey')) await cfg.update('apiKey', '', vscode.ConfigurationTarget.Global);
  }

  await cfg.update('baseUrl', baseUrl, vscode.ConfigurationTarget.Global);
  await cfg.update('model', model, vscode.ConfigurationTarget.Global);

  const ok = await testConnection(context, true);
  if (ok) {
    vscode.window.showInformationMessage('配置完成，现在按 Alt+Q 就是 AI 完整版了。');
  }
}

function deactivate() {
  if (panel) { panel.dispose(); panel = null; }
}

async function safeExplain(context, force) {
  try {
    await explainCurrent(context, !!force);
  } catch (err) {
    vscode.window.showErrorMessage('代码讲解出错：' + (err && err.message ? err.message : String(err)));
  }
}

/* ------------------------------------------------------------ 并发控制 */

let runSeq = 0;          // 每次请求自增，用来判断结果是不是过期的
let activeAbort = null;  // 当前请求的取消函数

/**
 * 开一个新的请求代号。之前还没回来的请求会被标记为过期，
 * 它们回来后直接丢弃，不会覆盖面板。
 */
function beginRun() {
  if (activeAbort) { try { activeAbort(); } catch (e) { } }
  runSeq += 1;
  const myId = runSeq;
  activeAbort = function () { /* 由调用方覆盖 */ };
  return {
    id: myId,
    isStale: function () { return myId !== runSeq; },
    setAbort: function (fn) { if (myId === runSeq) activeAbort = fn; }
  };
}

/* ------------------------------------------------------------ 主流程 */

/** 面板上的「重新翻译」：拿面板里那份原文重跑，不重新读光标 */
function retryLast(context) {
  if (lastRequest && (lastRequest.original || lastRequest.codeSnippet)) {
    runPipeline(context, lastRequest.original || '', lastRequest.symbol || '', true, {
      mode: lastRequest.mode || 'symbol',
      codeSnippet: lastRequest.codeSnippet || '',
      codeLine: lastRequest.codeLine || '',
      lang: lastRequest.lang || '',
      langTag: lastRequest.langTag || ''
    }).catch(function (err) {
      vscode.window.showErrorMessage('重新翻译失败：' + (err && err.message ? err.message : String(err)));
    });
    return;
  }
  safeExplain(context, true);
}

async function explainCurrent(context, force) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage('先打开一个文件，把光标放到函数名或变量名上。');
    return;
  }
  const doc = editor.document;
  const sel = editor.selection;
  const pos = sel.active;

  // 语言信息，用于提示词和代码块高亮
  const langId = doc.languageId || '';
  const langTag = core.langTagOf(langId);
  const langName = core.langNameOf(langId);

  // ===== 情况一：选中了一段代码（不是单个词）→ 只翻译这段代码 =====
  const selectedText = doc.getText(sel);
  if (!sel.isEmpty && core.isCodeSelection(selectedText)) {
    const snippet = core.trimSnippet(selectedText);
    let hint = '';
    try {
      const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, pos);
      hint = core.extractHoverText(hovers);
    } catch (e) { hint = ''; }
    await runPipeline(context, hint, core.makeSelectionLabel(snippet), force, {
      mode: 'selection',
      codeSnippet: snippet,
      lang: langName,
      langTag: langTag
    });
    return;
  }

  // ===== 情况二：单个符号 =====
  let symbol = '';
  try {
    const range = doc.getWordRangeAtPosition(pos, /[A-Za-z_$][A-Za-z0-9_$]*/);
    if (range) symbol = doc.getText(range);
  } catch (e) { /* ignore */ }

  let hovers = [];
  try {
    hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, pos);
  } catch (e) {
    hovers = [];
  }

  const text = core.extractHoverText(hovers);
  if (!text || !core.hasEnglish(text)) {
    vscode.window.showInformationMessage('光标这里没有可解释的内容。把光标放到函数名/变量名上（等悬停提示出来）再按 Alt+Q；或者选中一段代码直接翻译。');
    return;
  }

  // 取光标所在那一行，交给模型做「本行代码释义」
  let codeLine = '';
  try {
    codeLine = core.trimSnippet(doc.lineAt(pos.line).text);
  } catch (e) { codeLine = ''; }

  await runPipeline(context, text, symbol, force, {
    mode: 'symbol',
    codeLine: codeLine,
    lang: langName,
    langTag: langTag
  });
}

/**
 * 用一段确定的文档文本跑「翻译 + 解释」。
 * 面板上的「重新翻译」按钮复用它，直接拿上一份原文重跑，不依赖光标还停在哪。
 * opts.mode = 'symbol'（默认，单个符号）| 'selection'（选中的一段代码）
 */
async function runPipeline(context, text, symbol, force, opts) {
  const o = opts || {};
  const mode = o.mode === 'selection' ? 'selection' : 'symbol';
  const cfg = vscode.workspace.getConfiguration('hoverDoc');
  const maxChars = Number(cfg.get('maxChars')) || 6000;
  const body = core.clampText(text || '', maxChars);
  const snippet = o.codeSnippet || '';
  const codeLine = o.codeLine || '';

  // 缓存键要把「代码」也算进去，否则同一份文档在不同代码行会串结果
  const cacheKey = crypto.createHash('sha1')
    .update(mode + '\u0000' + body + '\u0000' + codeLine + '\u0000' + snippet)
    .digest('hex');

  // 记住这次请求，供「重新翻译」按钮复现
  lastRequest = {
    original: body,
    symbol: symbol,
    mode: mode,
    codeSnippet: snippet,
    codeLine: codeLine,
    lang: o.lang || '',
    langTag: o.langTag || ''
  };

  // ===== 没有 API Key：功能不可用，引导配置 =====
  const key = await secrets.getApiKey(cfg);
  if (!key) {
    const p0 = getPanel(context);
    p0.webview.html = withNonce(core.renderHtml({
      symbol: symbol,
      needConfig: true,
      error: '还没有配置 API，功能无法使用',
      hint: '代码讲解助手的翻译和解释全部由 AI 完成，不配置 API 就无法使用任何功能。',
      original: snippet || body
    }));
    p0.reveal(undefined, true);
    return;
  }

  // 缓存：强制重来时跳过读取，直接重新请求
  if (!force) {
    const cached = readCache(context, cacheKey);
    if (cached) {
      showResult(context, cached, symbol, (cached.provider || '') + ' · 缓存');
      return;
    }
  }

  const run = beginRun();
  const p = getPanel(context);
  p.webview.html = withNonce(core.renderHtml({
    loading: true, symbol: symbol, provider: cfg.get('model') || '',
    loadingText: force ? '正在重新翻译…' : (mode === 'selection' ? '正在翻译这段代码…' : '正在看…')
  }));

  const useLLM = cfg.get('enableExplain') !== false;
  let result = null;
  let provider = '';
  let degraded = '';

  if (useLLM) {
    try {
      provider = (cfg.get('model') || '').trim() || 'model';
      const content = await callLLM(cfg, {
        mode: mode,
        text: body,
        codeSnippet: snippet,
        codeLine: codeLine,
        lang: o.lang || '',
        langTag: o.langTag || ''
      });
      if (run.isStale()) return;  // 已经有更新的请求了，丢弃
      const parsed = core.parseLooseJson(content);
      if (!parsed) throw new Error('模型返回的不是 JSON：' + String(content).slice(0, 160));
      result = core.normalizeResult(parsed, body);
    } catch (err) {
      if (run.isStale()) return;
      degraded = '模型调用失败（' + friendlyError(err, cfg) + '），下面只给机器翻译。';
    }
  } else {
    degraded = '未开启模型解释，只显示翻译。想要“这是什么 / 语法示例”，在设置里打开 hoverDoc.enableExplain 并填上 API Key。';
  }

  // 模型没结果时的兜底
  if (!result) {
    if (mode === 'selection') {
      // 选区模式：只翻译代码本身，Bing 翻不了代码，直接给出原文并说明
      result = {
        mode: 'selection',
        translation: '', gist: '', syntax: '', params: [], returns: '',
        lineExplain: '', codeSnippet: snippet, original: body, degraded: true
      };
      provider = '未翻译';
      if (!degraded) degraded = '选区翻译需要模型。请在设置里配置 hoverDoc.apiKey。';
    } else {
      try {
        const tr = await bingTranslate(body);
        if (run.isStale()) return;
        const st = core.extractDocStructure(body);
        result = {
          mode: 'symbol',
          translation: tr, gist: '', syntax: '', lineExplain: '', codeLine: codeLine,
          params: st.params, returns: st.returns,
          original: body, degraded: true
        };
        provider = 'Bing 翻译';
        if (!degraded) {
          degraded = '只用了机器翻译。参数表是从文档里自动抽的，不一定全。想让它解释“这是什么”，在设置里配好模型。';
        }
      } catch (err) {
        if (run.isStale()) return;
        showError(context, p, symbol, '翻译也失败了：' + friendlyError(err, cfg), body);
        return;
      }
    }
  }

  if (result && !result.codeSnippet && snippet) result.codeSnippet = snippet;
  if (result && !result.codeLine && codeLine) result.codeLine = codeLine;

  if (run.isStale()) return;
  result.degraded = degraded;
  writeCache(context, cacheKey, result, provider);
  showResult(context, result, symbol, provider);
}

function showResult(context, result, symbol, provider) {
  const p = getPanel(context);
  lastPayload = { translation: result.translation || '' };
  // 渲染放到下一个 tick：给事件循环一次喘息机会，避免长时间同步阻塞宿主
  setImmediate(function () {
    try {
      p.webview.html = withNonce(core.renderHtml({
        result: result, symbol: symbol, provider: provider, degraded: result.degraded || ''
      }));
    } catch (err) {
      p.webview.html = withNonce(core.renderHtml({
        symbol: symbol,
        error: '渲染失败：' + (err && err.message ? err.message : String(err)),
        original: result.original || ''
      }));
    }
  });
  p.reveal(undefined, true);
  if (statusItem) statusItem.text = '$(book) ' + (symbol || '代码讲解');
}

function showError(context, p, symbol, message, original) {
  p.webview.html = withNonce(core.renderHtml({
    symbol: symbol,
    error: message,
    hint: '在设置里搜 “hoverDoc”：enableExplain 打开、baseUrl 填接口地址、apiKey 填密钥、model 填模型名。Ollama 的话 baseUrl 填 http://127.0.0.1:11434/v1。',
    original: original
  }));
  p.reveal(undefined, true);
}

/* ------------------------------------------------------------ 面板 */

function getPanel(context) {
  if (panel) return panel;
  panel = vscode.window.createWebviewPanel(
    VIEW_TYPE,
    '代码讲解',
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    { enableScripts: true, retainContextWhenHidden: true }
  );
  panel.onDidDispose(function () { panel = null; }, null, context.subscriptions);
  panel.webview.onDidReceiveMessage(async function (msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'copy' && lastPayload) {
      await vscode.env.clipboard.writeText(lastPayload.translation || '');
      vscode.window.setStatusBarMessage('译文已复制', 1500);
    }
    if (msg.type === 'retry') {
      retryLast(context);
    }
    if (msg.type === 'configure') {
      await configureApi(context);
    }
  }, null, context.subscriptions);
  return panel;
}

function withNonce(html) {
  const nonce = crypto.randomBytes(16).toString('base64');
  return html.split('{NONCE}').join(nonce);
}

/* ------------------------------------------------------------ 缓存 */

function cacheKeyName(k) { return 'hoverDoc.cache8.' + k; }

function readCache(context, key) {
  try {
    const v = context.globalState.get(cacheKeyName(key));
    if (!v || !v.at) return null;
    if (Date.now() - v.at > CACHE_TTL_MS) return null;
    return v.result || null;
  } catch (e) { return null; }
}

function writeCache(context, key, result, provider) {
  try {
    const all = context.globalState.keys().filter(function (k) { return k.indexOf('hoverDoc.cache') === 0; });
    if (all.length > CACHE_MAX) {
      all.slice(0, all.length - CACHE_MAX + 1).forEach(function (k) { context.globalState.update(k, undefined); });
    }
    const payload = Object.assign({}, result, { provider: provider });
    context.globalState.update(cacheKeyName(key), { at: Date.now(), result: payload });
  } catch (e) { /* ignore */ }
}

function clearCache(context) {
  try {
    context.globalState.keys()
      .filter(function (k) { return k.indexOf('hoverDoc.cache') === 0; })
      .forEach(function (k) { context.globalState.update(k, undefined); });
    vscode.window.showInformationMessage('已清空缓存。');
  } catch (e) { /* ignore */ }
}

/* ------------------------------------------------------------ HTTP */

function requestJson(method, urlStr, headers, bodyObj, timeoutMs) {
  return new Promise(function (resolve, reject) {
    let u;
    try { u = new URL(urlStr); } catch (e) { reject(new Error('地址不对：' + urlStr)); return; }
    const lib = u.protocol === 'http:' ? http : https;
    const payload = bodyObj == null ? null : Buffer.from(JSON.stringify(bodyObj), 'utf8');
    const limit = timeoutMs || 60000;
    let settled = false;
    function done(fn, val) {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      fn(val);
    }
    // 兜底：不管底层怎么卡，到点一定 reject
    const hardTimer = setTimeout(function () {
      done(reject, new Error('请求超时（' + Math.round(limit / 1000) + ' 秒）'));
      try { req.destroy(); } catch (e) { }
    }, limit);
    let req;
    try {
      req = lib.request({
        method: method,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + (u.search || ''),
        headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers || {}),
        timeout: limit
      }, function (res) {
        const chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () {
          done(resolve, { status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', function (err) { done(reject, err); });
      });
    } catch (e) {
      clearTimeout(hardTimer);
      reject(e);
      return;
    }
    // 用 setTimeout + 显式 reject，避免 destroy(err) 不触发 error 导致 Promise 永远挂起
    req.setTimeout(limit, function () {
      done(reject, new Error('请求超时（' + Math.round(limit / 1000) + ' 秒）'));
      try { req.destroy(); } catch (e) { }
    });
    req.on('error', function (err) { done(reject, err); });
    if (payload) req.write(payload);
    req.end();
  });
}

function requestText(urlStr, headers, timeoutMs) {
  return new Promise(function (resolve, reject) {
    let u;
    try { u = new URL(urlStr); } catch (e) { reject(new Error('地址不对：' + urlStr)); return; }
    const lib = u.protocol === 'http:' ? http : https;
    const limit = timeoutMs || 20000;
    let settled = false;
    function done(fn, val) {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      fn(val);
    }
    const hardTimer = setTimeout(function () {
      done(reject, new Error('请求超时（' + Math.round(limit / 1000) + ' 秒）'));
      try { req.destroy(); } catch (e) { }
    }, limit);
    let req;
    try {
      req = lib.request({
        method: 'GET',
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + (u.search || ''),
        headers: headers || {},
        timeout: limit
      }, function (res) {
        const chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () {
          done(resolve, { status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', function (err) { done(reject, err); });
      });
    } catch (e) {
      clearTimeout(hardTimer);
      reject(e);
      return;
    }
    req.setTimeout(limit, function () {
      done(reject, new Error('请求超时（' + Math.round(limit / 1000) + ' 秒）'));
      try { req.destroy(); } catch (e) { }
    });
    req.on('error', function (err) { done(reject, err); });
    req.end();
  });
}

async function callLLM(cfg, input) {
  const base = String(cfg.get('baseUrl') || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('没有配置 hoverDoc.baseUrl');
  const key = String(cfg.get('apiKey') || '').trim();
  const model = String(cfg.get('model') || '').trim();
  if (!model) throw new Error('没有配置 hoverDoc.model');

  // 兼容两种调用：传字符串（旧用法）或传 { mode, text, codeLine, codeSnippet, lang, langTag }
  const opts = (typeof input === 'string') ? { text: input } : (input || {});
  const messages = core.buildMessagesFor(opts.text || '', opts);

  const headers = {};
  if (key) headers['Authorization'] = 'Bearer ' + key;
  const body = {
    model: model,
    messages: messages,
    temperature: 0.2,
    stream: false
  };
  const res = await requestJson('POST', base + '/chat/completions', headers, body, 45000);
  if (res.status < 200 || res.status >= 300) {
    const e = new Error('HTTP ' + res.status + ' ' + res.text.slice(0, 240));
    e.httpStatus = res.status;
    throw e;
  }
  let data;
  try { data = JSON.parse(res.text); } catch (e) { throw new Error('接口返回的不是 JSON'); }
  const choice = data && data.choices && data.choices[0];
  const content = choice && ((choice.message && choice.message.content) || choice.text);
  if (!content) throw new Error('模型没有返回内容');
  return content;
}

async function bingTranslate(text) {
  const auth = await requestText('https://edge.microsoft.com/translate/auth', { 'User-Agent': 'Mozilla/5.0' }, 15000);
  if (auth.status !== 200) throw new Error('取 Bing 令牌失败 HTTP ' + auth.status);
  const token = auth.text.trim();
  const chunks = splitForTranslate(text, 4000);
  const items = chunks.map(function (t) { return { Text: t }; });
  const res = await requestJson(
    'POST',
    'https://api-edge.cognitive.microsofttranslator.com/translate?from=en&to=zh-Hans&api-version=3.0&textType=plain',
    { Authorization: 'Bearer ' + token },
    items,
    30000
  );
  if (res.status !== 200) throw new Error('Bing 翻译失败 HTTP ' + res.status);
  const arr = JSON.parse(res.text);
  return arr.map(function (it) {
    return it && it.translations && it.translations[0] ? it.translations[0].text : '';
  }).join('\n\n');
}

function splitForTranslate(text, maxLen) {
  const paras = String(text).split(/\n{2,}/);
  const out = [];
  let buf = '';
  for (const p of paras) {
    if (p.length > maxLen) {
      if (buf) { out.push(buf); buf = ''; }
      for (let i = 0; i < p.length; i += maxLen) out.push(p.slice(i, i + maxLen));
      continue;
    }
    if ((buf + '\n\n' + p).length > maxLen) { out.push(buf); buf = p; }
    else { buf = buf ? buf + '\n\n' + p : p; }
  }
  if (buf) out.push(buf);
  return out.length ? out : [String(text).slice(0, maxLen)];
}

function friendlyError(err, cfg) {
  const msg = err && err.message ? err.message : String(err);
  if (err && err.httpStatus === 401) return '401 未授权，检查 hoverDoc.apiKey 是否正确';
  if (err && err.httpStatus === 403) return '403 被拒绝，检查 key 的权限或额度';
  if (err && err.httpStatus === 404) return '404，检查 hoverDoc.baseUrl 是否少/多了路径（一般要带 /v1）';
  if (err && err.httpStatus === 429) return '429 触发限流，稍等一会儿';
  if (/ECONNREFUSED/i.test(msg)) return '连不上 ' + (cfg ? cfg.get('baseUrl') : '') + '，Ollama 没启动或端口不对？';
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) return '域名解析失败，检查网络或 baseUrl';
  if (/超时/.test(msg)) return '请求超时，网络太慢或接口无响应';
  return msg;
}

/* ------------------------------------------------------------ 测试连接 */

async function testConnection(context, quiet) {
  const cfg = vscode.workspace.getConfiguration('hoverDoc');
  const status = vscode.window.setStatusBarMessage('代码讲解：正在测试…');
  try {
    const base = String(cfg.get('baseUrl') || '').trim();
    const model = String(cfg.get('model') || '').trim();
    if (!quiet) vscode.window.showInformationMessage('正在请求 ' + base + '（模型 ' + model + '）…');
    const content = await callLLM(cfg, '简要说明：Python 的 dict.get 方法做什么用？用一句话回答。');
    status.dispose();
    if (!quiet) {
      const snippet = String(content).replace(/\s+/g, ' ').slice(0, 160);
      vscode.window.showInformationMessage('连接正常：' + snippet);
    }
    return true;
  } catch (err) {
    status.dispose();
    const f = friendlyError(err, cfg);
    vscode.window.showErrorMessage('连接失败：' + f);
    const pick = await vscode.window.showErrorMessage('要打开设置吗？', '打开设置');
    if (pick === '打开设置') {
      vscode.commands.executeCommand('workbench.action.openSettings', 'hoverDoc');
    }
    return false;
  }
}

module.exports = { activate, deactivate, _internals: { retryLast: retryLast, runPipeline: runPipeline } };
