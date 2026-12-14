'use strict';
/**
 * 纯逻辑部分：不依赖 vscode，方便用 node 直接单测。
 *  - 从 hover 结果里抽出文档文本
 *  - 组 prompt
 *  - 解析模型返回的 JSON
 *  - 渲染 webview 的 HTML
 */

/* ------------------------------------------------------------ 实体解码 */

const ENTITIES = {
  '&nbsp;': ' ',
  '&ensp;': ' ',
  '&emsp;': ' ',
  '&thinsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&mdash;': '—',
  '&ndash;': '–',
  '&hellip;': '…',
  '&middot;': '·',
  '&times;': '×'
};

/**
 * 把 &nbsp; 这类 HTML 实体还原成字符。
 * 注意 &nbsp; 还原成「普通空格」而不是 \u00A0 —— 普通空格在 HTML 里会被折叠，
 * 这样行首缩进就不会显示出来；不还原的话会被当成正文原样打印。
 */
function decodeEntities(s) {
  if (!s) return '';
  let t = String(s);
  t = t.replace(/&([a-z]+|#\d+|#x[0-9a-f]+);/gi, function (m, name) {
    const key = '&' + name.toLowerCase() + ';';
    if (Object.prototype.hasOwnProperty.call(ENTITIES, key)) return ENTITIES[key];
    return m;
  });
  t = t.replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
  t = t.replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); });
  t = t.replace(/\u00a0/g, ' ');
  return t;
}

/* ------------------------------------------------------------ 文本提取 */

function textOfMarked(item) {
  if (!item) return '';
  if (typeof item === 'string') return item;
  if (typeof item.value === 'string') return item.value;
  return '';
}

/** hovers: vscode.Hover[] → 合并后的 markdown 文本 */
function extractHoverText(hovers) {
  if (!Array.isArray(hovers) || hovers.length === 0) return '';
  const blocks = [];
  for (const h of hovers) {
    if (!h || !h.contents) continue;
    const list = Array.isArray(h.contents) ? h.contents : [h.contents];
    const parts = [];
    for (const item of list) {
      const t = textOfMarked(item);
      if (t) parts.push(t);
    }
    if (parts.length) blocks.push(parts.join('\n\n'));
  }
  return cleanHoverText(blocks.join('\n\n'));
}

/** 去掉 vscode 特有的 command 链接、零宽字符、多余空行 */
function cleanHoverText(md) {
  let s = String(md == null ? '' : md);
  s = decodeEntities(s);
  s = s.replace(/\u0000/g, '');
  s = s.replace(/\r\n?/g, '\n');
  // [文字](command:xxx) → 文字
  s = s.replace(/\[([^\]]*)\]\(command:[^)]*\)/g, '$1');
  // [文字](https://…) → 文字 (https://…)
  s = s.replace(/\[([^\]]*)\]\((https?:[^)]*)\)/g, '$1 ($2)');
  // 图标 $(icon) 去掉
  s = s.replace(/\$\([a-z\-]+\)/gi, '');
  s = s.replace(/[ \t]+\n/g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/** 判断这段文字值不值得解释（要有一定量的英文单词） */
function hasEnglish(text) {
  if (!text) return false;
  const words = text.match(/[A-Za-z]{2,}/g) || [];
  return words.length >= 3;
}

/** 太长就截断，避免烧 token */
function clampText(text, maxChars) {
  const limit = maxChars || 6000;
  if (text.length <= limit) return text;
  return text.slice(0, limit) + '\n…（文档过长，已截断）';
}

/* ------------------------------------------------------------ 选区与语言 */

const LANG_MAP = {
  python: ['python', 'py'],
  javascript: ['javascript', 'js'],
  javascriptreact: ['javascript', 'jsx'],
  typescript: ['typescript', 'ts'],
  typescriptreact: ['typescript', 'tsx'],
  java: ['java', 'java'],
  csharp: ['csharp', 'cs'],
  go: ['go', 'go'],
  rust: ['rust', 'rust'],
  sql: ['sql', 'sql'],
  c: ['c', 'c'],
  cpp: ['cpp', 'cpp'],
  php: ['php', 'php'],
  ruby: ['ruby', 'ruby'],
  shellscript: ['bash', 'bash'],
  json: ['json', 'json'],
  html: ['html', 'html'],
  css: ['css', 'css'],
  markdown: ['markdown', 'md']
};

function langTagOf(langId) {
  const l = String(langId || '').toLowerCase();
  return (LANG_MAP[l] && LANG_MAP[l][1]) || '';
}

function langNameOf(langId) {
  const l = String(langId || '').toLowerCase();
  return (LANG_MAP[l] && LANG_MAP[l][0]) || l || '代码';
}

/**
 * 判断选中的是不是「一段代码」而不是「一个词」。
 * 规则：去掉首尾空白后，含有空白/换行/括号/运算符等任一特征，或者长度 > 40。
 */
function isCodeSelection(text) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return false;
  if (t.length > 40) return true;
  if (/[\n\r]/.test(t)) return true;
  if (/\s/.test(t)) return true;
  if (/[(){}[\];,=+\-*/<>!&|:%"'`.]/.test(t)) return true;
  return false;
}

/** 去掉代码前后的空白，限制长度，避免把整份文件塞给模型 */
function trimSnippet(text, maxLines, maxChars) {
  const maxL = maxLines || 40;
  const maxC = maxChars || 3000;
  let lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > maxL) {
    lines = lines.slice(0, maxL).concat(['…（后面还有内容，已截断）']);
  }
  let out = lines.join('\n').trim();
  if (out.length > maxC) out = out.slice(0, maxC) + '\n…（已截断）';
  return out;
}

/** 选区模式下面板标题显示什么 */
function makeSelectionLabel(snippet) {
  const first = String(snippet || '').split('\n')[0].trim();
  const t = first.length > 28 ? first.slice(0, 28) + '…' : first;
  return t ? '选中：' + t : '选中的代码';
}

/* ------------------------------------------------------------ prompt */

const BUILD = '1.2.1';

const SYSTEM_PROMPT = [
  '你是一名资深软件工程师，帮中文母语者读英文 API 文档。读者有一定基础，能看懂代码，但还说不清“为什么这么设计、坑在哪”。',
  '你只输出一个 JSON 对象，不要输出任何解释性文字，不要 Markdown 代码围栏。',
  'JSON 字段如下：',
  '- "translation": 文档原文的中文翻译。忠实、通顺、按原顺序；代码标识符、参数名、类型名保持英文原样，不要翻译它们。',
  '- "gist": 一句话说清“这个东西是干什么的”，不超过 40 个汉字。',
  '- "lineExplain": 把“光标所在的那一行代码”翻译成人话。要求：',
  '  · 用一两句中文说清这行代码做了什么、结果存到哪，例如“获取当前脚本所在目录的绝对路径，并保存到变量 HERE 中”；',
  '  · 只解释这一行，不要讲语法知识点，不要举例，不要提别的行；',
  '  · 如果这一行是空行或只是注释，填空字符串。',
  '- "syntax": 用可运行的代码示例讲清语法规则，2~4 个例子，每个例子配一两句中文说明。要求：',
  '  · 先用一句话点出语法形态，例如“os.path.join 接收任意多个字符串，按当前系统分隔符拼起来”；',
  '  · 每个例子都用 ```语言名 代码块，代码要短、能直接看懂，行尾注释写结果；',
  '  · 例子只挑这个符号最常用、最容易出错的用法，不要罗列整个模块的所有函数；',
  '  · 如果有明显坑（比如跨平台、返回元组、抛异常），在例子后面用一句中文点出来；',
  '  · 用当前文件的编程语言写代码。',
  '- "params": 数组，元素 {"name":"参数名","meaning":"参数含义"}；只列文档中出现的参数，没有就给 []。',
  '- "returns": 返回值或抛出的异常说明，一句话；没有就填空字符串。',
  '总原则：宁可少写，不要凑字数。每个字段只放信息，不放铺垫；不要写“X 是一个模块/函数”这类废话。',
  '不要输出 HTML 实体（如 &nbsp;、&amp;），不要用空格做缩进排格式；需要分条就用 Markdown 列表。',
  '不要编造文档里没有的信息；拿不准就留空。'
].join('\n');

function buildMessages(text) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: '文档原文：\n\n' + text }
  ];
}

/** 选中多行/多个词时的专用提示词：只要翻译，不要任何扩展知识 */
const SELECTION_PROMPT = [
  '你是一名资深软件工程师，帮中文母语者读懂一段代码。',
  '你只输出一个 JSON 对象，不要输出任何解释性文字，不要 Markdown 代码围栏。',
  'JSON 字段如下：',
  '- "lineExplain": 这段代码的中文翻译，一两句话。说清它整体在做什么、结果是什么。',
  '- "translation": 如果这段代码里有英文注释或英文字符串，把它们翻成中文；没有就填空字符串。',
  '严格要求：',
  '· 只做翻译，不要讲解语法知识点，不要给示例，不要给改进建议，不要提“注意”“坑”；',
  '· 代码里的变量名、函数名、类型名保持英文原样，不要翻译；',
  '· 如果这段代码很短（就一个表达式），就直说它算出什么。',
  '不要输出 HTML 实体，不要用空格做缩进排格式。'
].join('\n');

/**
 * 构造请求消息。
 * opts.mode        'symbol'（单符号，默认）或 'selection'（选中代码）
 * opts.codeLine    当前光标所在行的代码
 * opts.codeSnippet 用户选中的代码
 * opts.lang        语言显示名
 * opts.langTag     代码块语言标识
 */
function buildMessagesFor(text, opts) {
  const o = opts || {};
  if (o.mode === 'selection') {
    const parts = [];
    if (o.lang) parts.push('语言：' + o.lang);
    parts.push('选中的代码：\n```' + (o.langTag || '') + '\n' + String(o.codeSnippet || '') + '\n```');
    if (text) parts.push('这段代码的英文文档（供参考，可能为空）：\n\n' + text);
    return [
      { role: 'system', content: SELECTION_PROMPT },
      { role: 'user', content: parts.join('\n\n') }
    ];
  }
  const parts = [];
  if (o.lang) parts.push('语言：' + o.lang);
  if (o.codeLine) parts.push('光标所在的这一行代码：\n```' + (o.langTag || '') + '\n' + String(o.codeLine) + '\n```');
  parts.push('文档原文：\n\n' + text);
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: parts.join('\n\n') }
  ];
}

/* ------------------------------------------------------------ 解析 */

/** 容忍 ```json 围栏、前后废话的 JSON 解析 */
function parseLooseJson(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  // 去掉 "json\n{" 之类的前缀
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first < 0 || last <= first) return null;
  s = s.slice(first, last + 1);
  try {
    return JSON.parse(s);
  } catch (e) {
    // 常见错误：中文引号、尾逗号
    try {
      const fixed = s.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"');
      return JSON.parse(fixed);
    } catch (e2) {
      return null;
    }
  }
}

function asString(v) {
  if (v == null) return '';
  if (typeof v === 'string') return decodeEntities(v).trim();
  if (Array.isArray(v)) return v.map(asString).filter(Boolean).join('；');
  return decodeEntities(String(v)).trim();
}

/** 把模型返回的任意结构规整成固定形状 */
function normalizeResult(parsed, originalText) {
  const r = parsed && typeof parsed === 'object' ? parsed : {};
  let params = [];
  if (Array.isArray(r.params)) {
    params = r.params
      .filter(function (p) { return p && (p.name || p.param); })
      .map(function (p) {
        return { name: asString(p.name || p.param), meaning: asString(p.meaning || p.description) };
      });
  } else if (r.params && typeof r.params === 'object') {
    params = Object.keys(r.params).map(function (k) {
      return { name: k, meaning: asString(r.params[k]) };
    });
  }
  return {
    mode: r.mode === 'selection' ? 'selection' : 'symbol',
    translation: asString(r.translation) || asString(r.translate),
    gist: asString(r.gist) || asString(r.summary),
    lineExplain: asString(r.lineExplain) || asString(r.line_explain) || asString(r.lineMeaning),
    codeLine: asString(r.codeLine),
    codeSnippet: asString(r.codeSnippet),
    beginner: clampSentences(stripFluff(asString(r.beginner) || asString(r.beginner_explain) || asString(r.detail)), 3),
    syntax: asString(r.syntax) || asString(r.examples) || asString(r.example),
    how: asString(r.how) || asString(r.usage),
    params: params,
    returns: asString(r.returns),
    pitfall: asString(r.pitfall) || asString(r.pitfalls),
    original: originalText || '',
    degraded: false
  };
}

/* ------------------------------------------------------------ 无模型时的降级：从文档里抽结构 */

const PARAM_LINE = /^\s*([A-Za-z_$][\w$]*)\s*(?:\(([^)]*)\))?\s*:\s*(.*)$/;
const GOOGLE_HEADER = /^(\s*)(Args|Arguments|Parameters|Params)\s*:\s*$/i;
const GOOGLE_RETURN = /^(\s*)(Returns?|Yields?)\s*:\s*$/i;

/**
 * 解析常见 docstring 风格里的参数 / 返回 / 异常。
 * 支持 Google 风格（Args: / Returns:）、Sphinx（:param x:）、JSDoc（@param）。
 * 没有模型的时候至少能把参数表摆出来。
 */
function extractDocStructure(text) {
  const out = { params: [], returns: '', raises: '' };
  if (!text) return out;
  const lines = String(text).split('\n');

  // 1) JSDoc / Sphinx 行内标签
  for (const line of lines) {
    let m = /^\s*@param\s+(?:\{[^}]*\}\s+)?([A-Za-z_$][\w$]*)\s*(?:-\s*)?(.*)$/.exec(line);
    if (m) { pushParam(out, m[1], m[2]); continue; }
    m = /^\s*:param\s+(?:[^:]+:\s*)?([A-Za-z_$][\w$]*)\s*:\s*(.*)$/.exec(line);
    if (m) { pushParam(out, m[1], m[2]); continue; }
    m = /^\s*@returns?\s+(?:\{[^}]*\}\s+)?(.*)$/.exec(line);
    if (m && !out.returns) { out.returns = m[1].trim(); continue; }
    m = /^\s*:returns?\s*:\s*(.*)$/.exec(line);
    if (m && !out.returns) { out.returns = m[1].trim(); continue; }
    m = /^\s*:raises?\s+([^:]+):\s*(.*)$/.exec(line);
    if (m) { out.raises = (out.raises ? out.raises + '；' : '') + m[1].trim() + '：' + m[2].trim(); }
  }

  // 2) Google 风格块
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m = GOOGLE_HEADER.exec(line);
    if (m) {
      const indent = m[1].length;
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        if (!l.trim()) { if (j + 1 < lines.length && !lines[j + 1].trim()) break; continue; }
        const ind = l.length - l.replace(/^\s+/, '').length;
        if (ind <= indent) break;
        const pm = PARAM_LINE.exec(l);
        if (pm) {
          const meta = pm[2] ? '（' + pm[2].trim() + '）' : '';
          pushParam(out, pm[1], (pm[3] || '').trim() + meta);
        }
      }
      continue;
    }
    m = GOOGLE_RETURN.exec(line);
    if (m && !out.returns) {
      const indent = m[1].length;
      const buf = [];
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        if (!l.trim()) break;
        const ind = l.length - l.replace(/^\s+/, '').length;
        if (ind <= indent) break;
        buf.push(l.trim());
      }
      if (buf.length) out.returns = buf.join(' ');
    }
  }

  // 去重（同名参数只留第一个）
  const seen = {};
  out.params = out.params.filter(function (p) {
    const k = p.name.toLowerCase();
    if (seen[k]) return false;
    seen[k] = 1;
    return true;
  });
  return out;
}

function pushParam(out, name, meaning) {
  if (!name) return;
  out.params.push({ name: name, meaning: String(meaning || '').trim() });
}

/* ------------------------------------------------------------ 去废话 */

// 典型的“复述名字/解释概念”的废话开头，出现就整句丢掉
const FLUFF_PATTERNS = [
  /^[A-Za-z_$][\w.$]*\s*是(?:一个|个|一种)?\s*(?:内置的?|标准的?|常用的?)?\s*(?:模块|函数|方法|类|包|库|对象|工具)/,
  /^(?:它|这|该)[^，。]{0,12}是(?:一个|个|一种)\s*(?:模块|函数|方法|类|包|库|对象)/,
  /^(?:通过|使用)\s*`?[A-Za-z_$][\w.$]*`?\s*(?:来)?(?:使用|调用|导入|引用)/,
  /^(?:通过|使用)\s+(?:import|from|require|using|include|#include)\b/i,
  /^(?:import|from|require|using)\s+[A-Za-z_$][\w.$]*/i,
  /(?:^|[，,；;])\s*(?:通过|使用)\s+(?:import|from|require)\b/i,
  /^首先[，,]/,
  /^(?:总的来说|综上所述|简单来说|简单地说|需要注意的是)[，,：:]?/,
  /可以(?:用来)?(?:做|实现)?很多(?:事情|功能|东西)/
];

/** 按句拆开，去掉废话句，返回干净的文本 */
function stripFluff(text) {
  if (!text) return '';
  let t = String(text).trim();
  if (!t) return t;
  // 以中文句号/问号/感叹号/换行为句界
  const parts = t.split(/(?<=[。！？])|\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
  const kept = parts.filter(function (sentence) {
    return !FLUFF_PATTERNS.some(function (re) { return re.test(sentence); });
  });
  if (kept.length === 0) return '';
  return kept.join('');
}

/** 限制句数：超过 max 句就截断（按中文句号/问号/感叹号算） */
function clampSentences(text, max) {
  if (!text) return '';
  const sentences = String(text).match(/[^。！？!?]+[。！？!?]?/g) || [];
  const kept = sentences.map(function (s) { return s.trim(); }).filter(Boolean).slice(0, max);
  return kept.join('');
}

/* ------------------------------------------------------------ HTML */

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 极简 markdown → html：代码块、行内代码、粗体、列表、有序列表 */
function mdToHtml(md) {
  const src = String(md == null ? '' : md);
  const parts = src.split(/```/);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      out += renderCodeBlock(parts[i]);
    } else {
      out += inlineMd(parts[i]);
    }
  }
  return out;
}

/**
 * 带兜底的 mdToHtml：渲染超过 budgetMs 还没完成，就放弃高亮，改用纯文本 <pre>。
 * JS 是单线程的，没法真正中断同步函数，所以这里在渲染前后比对时间，
 * 一旦超时就把已算出的部分换成降级版本，保证面板一定能出内容。
 */
function mdToHtmlSafe(md, budgetMs) {
  const limit = (typeof budgetMs === 'number' && budgetMs >= 0) ? budgetMs : 800;
  const src = String(md == null ? '' : md);
  const t0 = Date.now();
  let out = '';
  try {
    out = mdToHtml(src);
  } catch (e) {
    return '<pre class="code plain">' + escapeHtml(decodeEntities(src)) + '</pre>';
  }
  const cost = Date.now() - t0;
  if (cost >= limit) {
    // 太慢，丢掉高亮结果，退回纯文本，避免把扩展宿主拖死
    return '<pre class="code plain">' + escapeHtml(decodeEntities(src)) + '</pre>';
  }
  return out;
}

/* ------------------------------------------------------------ 代码块 */

const KEYWORDS = {
  python: 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self',
  js: 'var let const function return if else for while do switch case break continue class new this typeof instanceof in of null undefined true false async await try catch finally throw import export from default extends super yield delete void',
  ts: 'var let const function return if else for while do switch case break continue class new this typeof instanceof in of null undefined true false async await try catch finally throw import export from default extends super yield delete void interface type enum implements private public readonly',
  java: 'public private protected class interface extends implements return if else for while do switch case break continue new this null true false static final void int long double float boolean char String import package throws try catch finally throw',
  csharp: 'public private protected internal class interface struct return if else for foreach while do switch case break continue new this null true false static readonly void int string var using namespace async await try catch finally throw',
  go: 'func var const return if else for range switch case break continue package import type struct interface map chan go defer nil true false',
  rust: 'fn let mut return if else for while loop match impl struct enum trait use pub mod self Self true false async await where',
  sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit as and or not null'
};

const COMMENT_TOKENS = {
  python: '#', js: '//', ts: '//', java: '//', csharp: '//', go: '//', rust: '//', sql: '--'
};

function langFamily(lang) {
  const l = String(lang || '').toLowerCase();
  if (l === 'py' || l === 'python' || l === 'python3') return 'python';
  if (l === 'js' || l === 'javascript' || l === 'jsx' || l === 'node') return 'js';
  if (l === 'ts' || l === 'typescript' || l === 'tsx') return 'ts';
  if (l === 'java' || l === 'kotlin' || l === 'scala' || l === 'groovy') return 'java';
  if (l === 'cs' || l === 'c#' || l === 'csharp') return 'csharp';
  if (l === 'go' || l === 'golang') return 'go';
  if (l === 'rs' || l === 'rust') return 'rust';
  if (l === 'sql') return 'sql';
  if (l === 'c' || l === 'cpp' || l === 'c++') return 'c';
  return 'other';
}

/**
 * 语法高亮：先切字符串和注释，再对剩余部分标关键字/数字/函数调用。
 * 注意：这是纯字符扫描，任何输入都必须在有限步内结束。
 * 上限保护（代码行数、单行长度、总步数）是为了防止病态输入把扩展宿主卡死。
 */
const HL_MAX_LINES = 400;
const HL_MAX_LINE_LEN = 2000;
const HL_MAX_STEPS = 200000;

function highlight(code, lang) {
  const fam = langFamily(lang);
  const kw = new Set((KEYWORDS[fam] || KEYWORDS.js).split(' '));
  const comment = COMMENT_TOKENS[fam] || '//';
  let lines = String(code).split('\n');
  if (lines.length > HL_MAX_LINES) {
    lines = lines.slice(0, HL_MAX_LINES).concat(['…（代码过长，已截断）']);
  }
  const budget = { left: HL_MAX_STEPS };
  const out = [];
  for (const raw of lines) {
    const line = raw.length > HL_MAX_LINE_LEN ? raw.slice(0, HL_MAX_LINE_LEN) + '…' : raw;
    out.push(highlightLine(line, kw, comment, fam, budget));
  }
  return out.join('\n');
}

function highlightLine(line, kw, commentToken, fam, budget) {
  let html = '';
  let i = 0;
  const n = line.length;
  // 每个字符至少消耗一次预算；预算耗尽就原样输出剩余部分，绝不死循环
  while (i < n) {
    if (budget) {
      budget.left -= 1;
      if (budget.left <= 0) {
        html += escapeHtml(line.slice(i));
        break;
      }
    }
    const ch = line[i];
    // 注释
    if (line.startsWith(commentToken, i)) {
      html += '<span class="c">' + escapeHtml(line.slice(i)) + '</span>';
      return html;
    }
    // 字符串：扫描时必须夹紧在 [i+1, n] 区间内，防止 j 越界后无限前进
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      let j = i + 1;
      while (j < n) {
        if (line[j] === '\\') { j += 2; continue; }
        if (line[j] === q) { j++; break; }
        j++;
      }
      if (j > n) j = n;
      if (j <= i) j = i + 1;
      html += '<span class="s">' + escapeHtml(line.slice(i, j)) + '</span>';
      i = j;
      continue;
    }
    // 数字
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      let j = i;
      while (j < n && /[0-9a-fA-FxX._]/.test(line[j])) j++;
      html += '<span class="n">' + escapeHtml(line.slice(i, j)) + '</span>';
      i = j;
      continue;
    }
    // 标识符 / 关键字 / 函数名
    if (/[A-Za-z_$@]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      const after = line.slice(j).replace(/^\s+/, '');
      if (kw.has(word)) {
        html += '<span class="k">' + escapeHtml(word) + '</span>';
      } else if (after[0] === '(') {
        html += '<span class="f">' + escapeHtml(word) + '</span>';
      } else {
        html += escapeHtml(word);
      }
      i = j;
      continue;
    }
    html += escapeHtml(ch);
    i++;
  }
  return html;
}

/** 代码块：语言标签 + 行号 + 高亮 */
function renderCodeBlock(raw) {
  let code = String(raw == null ? '' : raw);
  // 第一行是语言标识
  let lang = '';
  const firstNl = code.indexOf('\n');
  if (firstNl >= 0) {
    const head = code.slice(0, firstNl).trim();
    if (/^[a-zA-Z0-9+#._-]*$/.test(head)) {
      lang = head;
      code = code.slice(firstNl + 1);
    }
  } else {
    code = '';
  }
  code = decodeEntities(code).replace(/\n+$/, '');
  if (!code.trim()) return '';
  const highlighted = highlight(code, lang);
  const lines = highlighted.split('\n');
  // 每行一个 <div class="cl">，行号和代码在同一行里，保证对齐
  const rows = lines.map(function (line, idx) {
    const num = String(idx + 1);
    return '<div class="cl"><span class="ln">' + num + '</span><span class="lc">' + (line || ' ') + '</span></div>';
  }).join('');
  return '<div class="codewrap">' +
    '<div class="codehead"><span class="lang">' + escapeHtml(lang || 'code') + '</span></div>' +
    '<pre class="code">' + rows + '</pre>' +
    '</div>';
}

function inlineMd(text) {
  const lines = String(text).split('\n');
  let html = '';
  let inList = false;
  let inOl = false;
  for (const line of lines) {
    const m = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (m) {
      if (inOl) { html += '</ol>'; inOl = false; }
      if (!inList) { html += '<ul>'; inList = true; }
      html += '<li>' + inlineSpan(m[1]) + '</li>';
      continue;
    }
    const om = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (om) {
      if (inList) { html += '</ul>'; inList = false; }
      if (!inOl) { html += '<ol>'; inOl = true; }
      html += '<li>' + inlineSpan(om[1]) + '</li>';
      continue;
    }
    if (inList) { html += '</ul>'; inList = false; }
    if (inOl) { html += '</ol>'; inOl = false; }
    if (line.trim() === '') { html += '<div class="gap"></div>'; continue; }
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (h) { html += '<h3>' + inlineSpan(h[1]) + '</h3>'; continue; }
    html += '<p>' + inlineSpan(line) + '</p>';
  }
  if (inList) html += '</ul>';
  if (inOl) html += '</ol>';
  return html;
}

function inlineSpan(s) {
  return escapeHtml(decodeEntities(s))
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

/* ------------------------------------------------------------ 配置入口 */

/** 「配置 API」——蓝字下划线，可点 */
function configureLink(text) {
  return '<a class="cfg-link" id="openConfig" href="#" role="button">' +
    escapeHtml(text || '配置 API') + '</a>';
}

/** 未配置 API 时占满整个面板的提示页 */
function needConfigPage(st) {
  return doc(
    '<div class="head"><span class="sym">' + escapeHtml(st.symbol || '') + '</span>' +
    '<span class="ver">v' + BUILD + '</span></div>' +
    '<div class="blocker">' +
    '<div class="blocker-title">' + escapeHtml(st.error || '还没有配置 API，功能无法使用') + '</div>' +
    '<div class="blocker-body">' +
    escapeHtml(st.hint || '代码讲解助手的翻译和解释全部由 AI 完成，不配置 API 就无法使用任何功能。') +
    '</div>' +
    '<div class="blocker-action">' + configureLink('配置 API') + '完成设置。</div>' +
    '</div>' +
    (st.original ? '<details class="src"><summary>原文</summary><div class="srcbody">' + mdToHtmlSafe(st.original) + '</div></details>' : '')
  );
}

function renderHtml(state) {
  const st = state || {};

  // 未配置 API：整页提示，功能不可用
  if (st.needConfig) {
    return needConfigPage(st);
  }

  if (st.loading) {
    return doc(
      '<div class="head"><span class="sym">' + escapeHtml(st.symbol || '') + '</span>' +
      '<span class="badge">' + escapeHtml(st.provider || '') + '</span></div>' +
      '<div class="loading"><span class="dot"></span><span class="dot d2"></span><span class="dot d3"></span> ' +
      escapeHtml(st.loadingText || '正在看…') + '</div>' +
      '<div class="actions"><button class="mini" id="retryBtn">卡住了？点这里重来</button></div>'
    );
  }

  if (st.error) {
    return doc(
      '<div class="head"><span class="sym">' + escapeHtml(st.symbol || '') + '</span></div>' +
      '<div class="errbox"><div class="err-title">没成功</div><div class="err-body">' + escapeHtml(st.error) + '</div>' +
      (st.hint ? '<div class="err-hint">' + escapeHtml(st.hint) + '</div>' : '') +
      '<div class="actions"><button class="mini primary" id="retryBtn">重试</button></div></div>' +
      (st.original ? '<details class="src"><summary>原文</summary><div class="srcbody">' + mdToHtmlSafe(st.original) + '</div></details>' : '')
    );
  }

  const r = st.result || {};
  let body = '';
  // 按钮放在标题栏，长文档不用滚到底也能看见
  body += '<div class="head"><span class="sym">' + escapeHtml(st.symbol || '') + '</span>' +
    (st.provider ? '<span class="badge">' + escapeHtml(st.provider) + '</span>' : '') +
    '<span class="ver">v' + BUILD + '</span>' +
    '<span class="spacer"></span>' +
    '<button class="mini" id="copyTrans">复制译文</button>' +
    '<button class="mini primary" id="retryBtn">重新翻译</button>' +
    '</div>';

  // ===== 标签页 1：语法解释 =====
  let tab1 = '';
  if (r.gist) {
    tab1 += '<section class="gist"><h2>这是什么</h2><p>' + escapeHtml(r.gist) + '</p></section>';
  }
  if (r.lineExplain) {
    tab1 += '<section class="lineexp"><h2>本行代码释义</h2>' +
      (r.codeLine ? '<pre class="codeline">' + escapeHtml(r.codeLine) + '</pre>' : '') +
      '<div class="body">' + mdToHtmlSafe(r.lineExplain) + '</div></section>';
  }
  if (r.syntax) {
    tab1 += '<section class="syntax"><h2>语法示例</h2><div>' + mdToHtmlSafe(r.syntax) + '</div></section>';
  }
  if (r.params && r.params.length) {
    tab1 += '<section class="params"><h2>参数</h2><table>';
    for (const p of r.params) {
      tab1 += '<tr><td class="pn"><code>' + escapeHtml(p.name) + '</code></td><td>' + escapeHtml(p.meaning) + '</td></tr>';
    }
    tab1 += '</table></section>';
  }
  if (r.returns) {
    tab1 += '<section class="ret"><h2>返回 / 异常</h2><p>' + escapeHtml(r.returns) + '</p></section>';
  }
  if (!tab1) {
    tab1 = '<div class="empty">没有解析出语法信息。</div>';
  }

  // ===== 标签页 2：原文翻译 =====
  let tab2 = '';
  if (r.codeSnippet) {
    tab2 += '<section class="snip"><h2>选中的代码</h2><pre class="codeline">' + escapeHtml(r.codeSnippet) + '</pre></section>';
  }
  if (r.translation) {
    tab2 += '<section class="trans"><h2>译文</h2><div class="body">' + mdToHtmlSafe(r.translation) + '</div></section>';
  }
  const src = r.original || st.original || '';
  if (src) {
    tab2 += '<section class="origin"><h2>原文</h2><div class="body">' + mdToHtmlSafe(src) + '</div></section>';
  }
  if (!tab2) {
    tab2 = '<div class="empty">没有可显示的原文。</div>';
  }

  if (st.degraded) {
    tab2 += '<div class="note">' + escapeHtml(st.degraded) + '</div>';
  }

  body += '<div class="tabs" role="tablist">' +
    '<button class="tab active" role="tab" data-tab="t1">语法解释</button>' +
    '<button class="tab" role="tab" data-tab="t2">原文翻译</button>' +
    '</div>' +
    '<div class="pane active" id="t1" role="tabpanel">' + tab1 + '</div>' +
    '<div class="pane" id="t2" role="tabpanel">' + tab2 + '</div>' +
    '<div class="hintbar">Alt+Q 走缓存 · Alt+Shift+Q 强制重来</div>';
  return doc(body);
}

function doc(body) {
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'nonce-{NONCE}\';">' +
    '<style>' + CSS + '</style></head><body>' + body +
    '<script nonce="{NONCE}">' + SCRIPT + '</script></body></html>';
}

const CSS = `
* { box-sizing: border-box; }
body {
  margin: 0; padding: 20px 22px 40px;
  font-family: var(--vscode-font-family, "Segoe UI", "Microsoft YaHei UI", sans-serif);
  font-size: 13px; line-height: 1.75;
  color: var(--vscode-editor-foreground, #ddd);
  background: transparent;
  max-width: 820px;
}
.head {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-bottom: 4px; padding-bottom: 10px;
  border-bottom: 1px solid var(--vscode-panel-border, rgba(128,128,128,.18));
}
.head .mini { margin-top: 0; }
.spacer { flex: 1 1 auto; }
.ver { font-size: 10px; opacity: .5; color: var(--vscode-descriptionForeground, #777); }
.sym {
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
  font-size: 15px; font-weight: 600;
  color: var(--vscode-textLink-foreground, #4daafc);
  word-break: break-all;
}
.badge {
  font-size: 10px; padding: 1px 6px; border-radius: 8px;
  color: var(--vscode-descriptionForeground, #999);
  border: 1px solid var(--vscode-panel-border, #333);
}
h2 {
  margin: 26px 0 10px; font-size: 15px; font-weight: 600; letter-spacing: .02em;
  color: var(--vscode-editor-foreground, #e8e8e8);
}
p { margin: 0 0 2px; }
.gap { height: 6px; }
section.gist p { font-size: 14px; line-height: 1.7; color: var(--vscode-editor-foreground, #ddd); }
section.syntax .codewrap { margin: 10px 0 6px; }
.hintbar { margin-top: 30px; font-size: 11px; color: var(--vscode-descriptionForeground, #777); }
section.trans .body,
section.origin .body { border-left: 1px solid var(--vscode-panel-border, #333); padding-left: 12px; }
section.origin .body { opacity: .82; }
.empty { color: var(--vscode-descriptionForeground, #888); padding: 16px 0; }

/* 「配置 API」蓝色下划线链接 */
.cfg-link {
  color: var(--vscode-textLink-foreground, #4daafc);
  text-decoration: underline;
  cursor: pointer;
  font-weight: 600;
}
.cfg-link:hover { color: var(--vscode-textLink-activeForeground, #6cc0ff); }

/* 未配置 API 时的整页提示 */
.blocker {
  margin-top: 18px; padding: 18px 20px; border-radius: 5px;
  background: rgba(242, 101, 101, .07);
  border-left: 3px solid var(--vscode-editorError-foreground, #f26565);
}
.blocker-title {
  font-size: 15px; font-weight: 600; margin-bottom: 10px;
  color: var(--vscode-editorError-foreground, #f26565);
}
.blocker-body {
  font-size: 13px; line-height: 1.8;
  color: var(--vscode-editor-foreground, #ccc);
}
.blocker-action { margin-top: 16px; font-size: 14px; }

/* 本行代码释义：把代码行拎出来放在解释上面 */
section.lineexp {
  margin-top: 18px; padding: 12px 14px; border-radius: 4px;
  background: var(--vscode-textCodeBlock-background, rgba(128,128,128,.08));
}
section.lineexp h2 { margin-top: 0; }
section.lineexp .body { color: var(--vscode-editor-foreground, #ddd); }
.codeline {
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
  font-size: 12px; line-height: 1.6;
  margin: 8px 0 10px; padding: 8px 10px;
  background: var(--vscode-editor-background, rgba(0,0,0,.25));
  border-left: 2px solid var(--vscode-textLink-foreground, #4daafc);
  border-radius: 3px;
  white-space: pre-wrap; word-break: break-word;
  color: var(--vscode-editor-foreground, #ddd);
}
section.snip .codeline { margin-top: 6px; }

/* 标签页 */
.tabs {
  display: flex; gap: 4px; margin: 14px 0 4px;
  border-bottom: 1px solid var(--vscode-panel-border, rgba(128,128,128,.22));
}
.tab {
  appearance: none; border: none; background: transparent; cursor: pointer;
  padding: 8px 14px; font-size: 13px; font-family: inherit;
  color: var(--vscode-descriptionForeground, #999);
  border-bottom: 2px solid transparent; margin-bottom: -1px;
  outline: none;
}
.tab:hover { color: var(--vscode-editor-foreground, #ddd); }
.tab.active {
  color: var(--vscode-editor-foreground, #eee);
  border-bottom-color: var(--vscode-textLink-foreground, #4daafc);
  font-weight: 600;
}
.pane { display: none; }
.pane.active { display: block; }
.pane > section:first-child h2 { margin-top: 18px; }
.code {
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
  font-size: 12px; line-height: 1.6;
  background: var(--vscode-textCodeBlock-background, rgba(128,128,128,.10));
  padding: 8px 0; border-radius: 0 0 4px 4px; margin: 0;
  overflow-x: auto;
  white-space: pre; word-break: normal;
}
.code .cl { display: flex; align-items: flex-start; min-height: 1.6em; }
.code .ln {
  flex: 0 0 auto; width: 2.6em; padding-right: 10px; margin-right: 10px;
  text-align: right;
  color: var(--vscode-editorLineNumber-foreground, #6e7681);
  user-select: none;
  border-right: 1px solid var(--vscode-panel-border, rgba(128,128,128,.15));
}
.code .lc { flex: 1 1 auto; padding-right: 12px; white-space: pre; }
.code.plain { padding: 10px 12px; white-space: pre-wrap; word-break: break-word; }
.codewrap {
  margin: 8px 0 10px; border-radius: 4px; overflow: hidden;
  border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.22));
}
.codehead {
  padding: 4px 10px;
  background: var(--vscode-editorGroupHeader-tabsBackground, rgba(128,128,128,.14));
  border-bottom: 1px solid var(--vscode-panel-border, rgba(128,128,128,.22));
}
.codehead .lang {
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
  font-size: 10px; letter-spacing: .06em; text-transform: uppercase;
  color: var(--vscode-descriptionForeground, #999);
}

.code .k { color: var(--vscode-debugTokenExpression-string, #c586c0); }
.code .s { color: var(--vscode-debugTokenExpression-string, #ce9178); }
.code .c { color: var(--vscode-descriptionForeground, #6a9955); font-style: italic; }
.code .n { color: var(--vscode-debugTokenExpression-number, #b5cea8); }
.code .f { color: var(--vscode-symbolIcon-functionForeground, #dcdcaa); }
h3 { margin: 16px 0 6px; font-size: 13px; font-weight: 600; }
ol { margin: 4px 0; padding-left: 22px; }
code { font-family: var(--vscode-editor-font-family, Consolas, monospace); font-size: 12px; }
table { border-collapse: collapse; width: 100%; }
td { padding: 3px 10px 3px 0; vertical-align: top; }
td.pn { white-space: nowrap; width: 1%; }
td.pn code { color: var(--vscode-textLink-foreground, #4daafc); }
ul { margin: 4px 0; padding-left: 20px; }
li { margin: 2px 0; }
.errbox {
  margin-top: 14px; padding: 12px 14px; border-radius: 4px;
  border: 1px solid var(--vscode-editorWarning-foreground, #c90);
  background: rgba(204,153,0,.08);
}
.err-title { font-weight: 600; margin-bottom: 6px; color: var(--vscode-editorWarning-foreground, #c90); }
.err-body { font-family: var(--vscode-editor-font-family, Consolas, monospace); font-size: 12px; word-break: break-all; }
.err-hint { margin-top: 8px; color: var(--vscode-descriptionForeground, #999); font-size: 12px; }
.note { margin-top: 14px; font-size: 12px; color: var(--vscode-descriptionForeground, #999); }
.foot { margin-top: 26px; font-size: 11px; color: var(--vscode-descriptionForeground, #777); }
.src { margin-top: 24px; }
.src summary {
  cursor: pointer; font-size: 11px; color: var(--vscode-descriptionForeground, #999);
  outline: none; user-select: none;
}
.srcbody { margin-top: 8px; opacity: .75; font-size: 12px; }
.srcbody .code { opacity: .9; }
.mini {
  margin-top: 8px; padding: 3px 10px; font-size: 11px; cursor: pointer;
  color: var(--vscode-button-secondaryForeground, #ddd);
  background: var(--vscode-button-secondaryBackground, #3a3d41);
  border: none; border-radius: 3px;
}
.mini:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
.mini.primary {
  background: var(--vscode-button-background, #0e639c);
  color: var(--vscode-button-foreground, #fff);
}
.mini.primary:hover { background: var(--vscode-button-hoverBackground, #1177bb); }
.mini:disabled { opacity: .6; cursor: default; }
.actions { margin-top: 26px; display: flex; align-items: center; gap: 10px; }
.actions .hint { font-size: 11px; color: var(--vscode-descriptionForeground, #777); }
.errbox .actions { margin-top: 12px; }
.loading { margin-top: 18px; color: var(--vscode-descriptionForeground, #999); }
.dot {
  display: inline-block; width: 6px; height: 6px; border-radius: 50%;
  background: var(--vscode-textLink-foreground, #4daafc); margin-right: 3px;
  animation: blink 1.2s infinite;
}
.dot.d2 { animation-delay: .2s; }
.dot.d3 { animation-delay: .4s; }
@keyframes blink { 0%, 80%, 100% { opacity: .2 } 40% { opacity: 1 } }
`;

const SCRIPT = `
(function () {
  const vscode = acquireVsCodeApi();

  /* 标签页切换，记住上次选中的那个 */
  const state = vscode.getState() || {};
  const tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  const panes = Array.prototype.slice.call(document.querySelectorAll('.pane'));
  function activate(id) {
    tabs.forEach(function (t) { t.classList.toggle('active', t.dataset.tab === id); });
    panes.forEach(function (p) { p.classList.toggle('active', p.id === id); });
    const next = Object.assign({}, vscode.getState() || {}, { tab: id });
    vscode.setState(next);
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { activate(t.dataset.tab); });
  });
  if (state.tab) { activate(state.tab); }

  const copyBtn = document.getElementById('copyTrans');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      vscode.postMessage({ type: 'copy' });
      copyBtn.textContent = '已复制';
      setTimeout(function () { copyBtn.textContent = '复制译文'; }, 1500);
    });
  }
  const retryBtn = document.getElementById('retryBtn');
  if (retryBtn) {
    retryBtn.addEventListener('click', function () {
      retryBtn.textContent = '重新请求中…';
      retryBtn.disabled = true;
      vscode.postMessage({ type: 'retry' });
    });
  }

  /* 「配置 API」：点一下就通知扩展弹出输入框 */
  document.addEventListener('click', function (e) {
    const t = e.target;
    if (t && t.id === 'openConfig') {
      e.preventDefault();
      vscode.postMessage({ type: 'configure' });
    }
  });
})();
`;

/* ------------------------------------------------------------ 导出 */

module.exports = {
  extractHoverText,
  cleanHoverText,
  hasEnglish,
  clampText,
  buildMessages,
  buildMessagesFor,
  SELECTION_PROMPT,
  isCodeSelection,
  trimSnippet,
  makeSelectionLabel,
  langTagOf,
  langNameOf,
  parseLooseJson,
  normalizeResult,
  extractDocStructure,
  decodeEntities,
  stripFluff,
  clampSentences,
  renderHtml,
  escapeHtml,
  mdToHtml,
  mdToHtmlSafe,
  SYSTEM_PROMPT
};
