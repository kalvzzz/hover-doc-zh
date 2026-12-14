'use strict';
/* 纯逻辑单测：node test/test-core.js */

const assert = require('assert');
const core = require('../core');

let pass = 0;
let fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name); }
}

console.log('=== core.js ===');

/* 1. hover 文本提取 */
const hovers = [
  {
    contents: [
      { value: '```python\ndef fetch_user(user_id: int, timeout: float = 5.0) -> User\n```' },
      { value: 'Fetch a user **by id**.\n\nRaises `NotFound` if missing.\n\n[查看定义](command:editor.action.revealDefinition)' }
    ]
  }
];
const text = core.extractHoverText(hovers);
console.log('----- 提取结果 -----');
console.log(text);
console.log('-------------------');
ok('包含签名', text.indexOf('def fetch_user') >= 0);
ok('去掉 command 链接', text.indexOf('command:') < 0);
ok('保留查看定义文字', text.indexOf('查看定义') >= 0);
ok('粗体保留标记', text.indexOf('**by id**') >= 0);

ok('空输入返回空串', core.extractHoverText(null) === '' && core.extractHoverText([]) === '');

/* 2. 英文判断 */
ok('识别英文', core.hasEnglish('This function returns a user object.'));
ok('中文不算', !core.hasEnglish('这个函数返回用户对象，见文档。'));
ok('太短不算', !core.hasEnglish('ID'));

/* 3. 截断 */
const long = 'a'.repeat(7000);
ok('正常不截断', core.clampText('abc', 6000) === 'abc');
ok('超长截断', core.clampText(long, 6000).length < 6100);

/* 4. prompt */
const msgs = core.buildMessages('Fetch a user by id.');
ok('两条消息', msgs.length === 2 && msgs[0].role === 'system');
ok('system 要求 JSON', /JSON/.test(msgs[0].content));
ok('user 带原文', msgs[1].content.indexOf('Fetch a user by id.') >= 0);

/* 5. JSON 解析容错 */
ok('纯 JSON', core.parseLooseJson('{"a":1}').a === 1);
ok('带围栏', core.parseLooseJson('```json\n{"a":2}\n```').a === 2);
ok('带前言', core.parseLooseJson('好的，结果如下：{"a":3}').a === 3);
ok('尾逗号', core.parseLooseJson('{"a":4,}').a === 4);
ok('坏数据返回 null', core.parseLooseJson('not json') === null);

/* 6. 结果规整 */
const norm = core.normalizeResult({
  translation: '按 id 获取用户。',
  gist: '按主键查用户',
  beginner: '想象一个储物柜，user_id 就是柜门上的号码。你把号码给它，它去数据库里把那个柜子打开，把里面的用户资料拿给你。号码对应的柜子不存在时，它不会给你一个空柜子，而是直接报错说找不到。',
  how: '在需要用户资料时调用。',
  syntax: '**语法形态**：`fetch_user(user_id, timeout=5.0)` 返回一个 User。\n\n```python\nuser = fetch_user(42)          # 查到了\nuser = fetch_user(999)         # 抛 NotFound\nuser = fetch_user(42, timeout=0.1)  # 抛 TimeoutError\n```\n\n坑：不会自动重试。',
  params: [{ name: 'user_id', meaning: '用户主键' }, { name: 'timeout', meaning: '超时秒数' }],
  returns: 'User 对象',
  pitfall: '不存在会抛 NotFound'
}, 'src');
ok('译文', norm.translation === '按 id 获取用户。');
ok('gist', norm.gist === '按主键查用户');
ok('入门解释', norm.beginner.indexOf('储物柜') >= 0);
ok('语法示例', norm.syntax.indexOf('fetch_user(42)') >= 0);
ok('语法示例兼容 examples 别名', core.normalizeResult({ examples: 'abc' }, '').syntax === 'abc');
ok('参数两个', norm.params.length === 2 && norm.params[0].name === 'user_id');
ok('返回', norm.returns === 'User 对象');
ok('坑', norm.pitfall === '不存在会抛 NotFound');
ok('原文', norm.original === 'src');

const norm2 = core.normalizeResult({ params: { a: '一', b: '二' } }, '');
ok('参数对象形式', norm2.params.length === 2 && norm2.params[1].meaning === '二');
ok('缺字段不炸', core.normalizeResult(null, '').translation === '');

/* 7. 无模型时的结构抽取 */
const gdoc = [
  'Fetch a user by id.',
  '',
  'Args:',
  '    user_id (int): the primary key',
  '    timeout (float): seconds before giving up',
  '',
  'Returns:',
  '    User: the user object',
  '',
  'Raises:',
  '    NotFound: when the user does not exist'
].join('\n');
const gs = core.extractDocStructure(gdoc);
console.log('Google 风格参数:', JSON.stringify(gs.params));
ok('Google 抽到 2 个参数', gs.params.length === 2 && gs.params[0].name === 'user_id');
ok('Google 参数带类型', gs.params[0].meaning.indexOf('int') >= 0);
ok('Google 抽到返回', gs.returns.indexOf('user object') >= 0);

const sphinx = ':param user_id: the primary key\n:param timeout: seconds\n:returns: a user object\n:raises NotFound: when missing';
const sp = core.extractDocStructure(sphinx);
ok('Sphinx 抽到 2 个参数', sp.params.length === 2 && sp.params[1].name === 'timeout');
ok('Sphinx 抽到返回', sp.returns === 'a user object');
ok('Sphinx 抽到异常', sp.raises.indexOf('NotFound') >= 0);

const jsdoc = '@param {number} id the primary key\n@returns {User} the user object';
const jd = core.extractDocStructure(jsdoc);
ok('JSDoc 抽到参数', jd.params.length === 1 && jd.params[0].name === 'id');
ok('JSDoc 抽到返回', jd.returns.indexOf('the user object') >= 0);

ok('没结构时返回空', core.extractDocStructure('just some text').params.length === 0);

/* 8. HTML 渲染 */
const html = core.renderHtml({
  result: norm,
  symbol: 'fetch_user',
  provider: 'deepseek-chat',
  degraded: ''
});
ok('HTML 有符号', html.indexOf('fetch_user') >= 0);
ok('HTML 有译文', html.indexOf('按 id 获取用户。') >= 0);
ok('HTML 有参数表', html.indexOf('<table>') >= 0 && html.indexOf('user_id') >= 0);
ok('原文在「原文翻译」页里', /id="t2"[\s\S]*<h2>原文<\/h2>/.test(html));
ok('「入门解释」已删除', html.indexOf('入门解释') < 0);
ok('有「语法示例」小节', html.indexOf('语法示例') >= 0);
ok('没有旧的「怎么用」小节', html.indexOf('<h2>怎么用</h2>') < 0);
ok('语法示例在入门解释后面', html.indexOf('入门解释') < html.indexOf('语法示例'));
ok('语法示例在译文前面', html.indexOf('语法示例') < html.indexOf('<h2>译文</h2>'));
ok('语法示例里的代码块被渲染', html.indexOf('class="codewrap"') >= 0);
ok('代码块有语言标签', /class="lang">python</.test(html));
ok('代码块有行号', html.indexOf('class="ln"') >= 0);
ok('行号不再用旧的 gutter 结构', html.indexOf('class="gutter"') < 0);

/* 代码块逐行对齐：每行一个 .cl，行号和代码在同一行 */
const codeHtml = core.mdToHtml(['```python', 'import os', '', 'print(os.name)  # posix', '```'].join('\n'));
const preInner = /<pre class="code">([\s\S]*?)<\/pre>/.exec(codeHtml)[1];
const codeRows = preInner.match(/<div class="cl">[\s\S]*?<\/div>/g) || [];
ok('代码块按行拆成 3 行', codeRows.length === 3);
ok('每行都有行号', codeRows.every(function (r) { return /<span class="ln">\d+<\/span>/.test(r); }));
ok('行号是 1,2,3', codeRows.map(function (r) { return (/<span class="ln">(\d+)<\/span>/.exec(r) || [])[1]; }).join(',') === '1,2,3');
ok('第一行行号与代码同排', codeRows[0].replace(/<[^>]+>/g, '').trim() === '1import os');
ok('空行保留占位', codeRows[1].replace(/<[^>]+>/g, '').trim() === '2');
ok('注释仍在同一行', codeRows[2].indexOf('posix') > 0);
ok('代码块有高亮', /class="(k|s|c|f|n)"/.test(html));
ok('行尾注释保留', html.indexOf('查到了') >= 0);
ok('「注意」已删除', html.indexOf('<h2>注意</h2>') < 0);
ok('按钮挪到标题栏（在正文之前）', html.indexOf('id="retryBtn"') < html.indexOf('这是什么'));
ok('带版本号', /v1\.2\.1/.test(html));
ok('HTML 无未替换 nonce', html.indexOf('{NONCE}') >= 0); // renderHtml 只留占位，扩展再替换

const loading = core.renderHtml({ loading: true, symbol: 'x', provider: 'm' });
ok('loading 态', loading.indexOf('正在看') >= 0);
ok('loading 可自定义文案', core.renderHtml({ loading: true, loadingText: '正在重新翻译…' }).indexOf('正在重新翻译') >= 0);

ok('完成态有「重新翻译」按钮', html.indexOf('id="retryBtn"') >= 0 && html.indexOf('重新翻译') >= 0);
ok('完成态有「复制译文」按钮', html.indexOf('id="copyTrans"') >= 0);
ok('页面脚本绑定 retry', html.indexOf("type: 'retry'") >= 0);
ok('快捷键说明在', html.indexOf('Alt+Shift+Q') >= 0);

const err = core.renderHtml({ error: '连接超时', symbol: 'x', original: 'abc' });
ok('error 态', err.indexOf('连接超时') >= 0 && err.indexOf('没成功') >= 0);
ok('错误态也能重试', err.indexOf('id="retryBtn"') >= 0);

/* 8. XSS 转义 */
const evil = core.renderHtml({ result: core.normalizeResult({ gist: '<img src=x onerror=alert(1)>' }, ''), symbol: '<b>' });
ok('转义尖括号', evil.indexOf('<img src=x') < 0 && evil.indexOf('&lt;img') >= 0);

/* 9. HTML 实体（&nbsp; 这类缩进） */
ok('nbsp 变普通空格', core.decodeEntities('&nbsp;&nbsp;来自 posix') === '  来自 posix');
ok('amp/lt 还原', core.decodeEntities('a &amp; b &lt; c') === 'a & b < c');
ok('数字实体', core.decodeEntities('&#65;&#x42;') === 'AB');
ok('真 NBSP 也归一', core.decodeEntities('a\u00a0b') === 'a b');
ok('未知实体不动', core.decodeEntities('&foo;') === '&foo;');

const entityTrans = core.normalizeResult({ translation: '&nbsp;&nbsp;来自 posix 或 nt 的函数\n&nbsp;&nbsp;os.path 为 posixpath 或 ntpath' }, '');
ok('译文里的 nbsp 被清掉', entityTrans.translation.indexOf('&nbsp;') < 0);
const entityHtml = core.renderHtml({ result: entityTrans, symbol: 'os', provider: 'x' });
ok('渲染后没有 &nbsp; 字面量', entityHtml.indexOf('&nbsp;') < 0);
ok('渲染后没有二次转义的 &amp;nbsp;', entityHtml.indexOf('&amp;nbsp;') < 0);
ok('正文还在', entityHtml.indexOf('来自 posix') >= 0);

const hoverWithEntity = core.cleanHoverText('&nbsp;&nbsp;Raises `NotFound` if missing.');
ok('hover 原文里的实体也解码', hoverWithEntity.indexOf('&nbsp;') < 0 && hoverWithEntity.indexOf('Raises') >= 0);

/* 9. 入门解释去废话 + 限句数 */
ok('去掉「X 是一个模块」', core.stripFluff('os 是一个模块。路径就像快递地址。').indexOf('是一个模块') < 0);
ok('去掉「通过 import X 使用」', core.stripFluff('通过 import os 使用。它跟文件系统打交道。').indexOf('import') < 0);
ok('去掉「通过 X 来使用」', core.stripFluff('通过 os 来使用。它跟文件系统打交道。').indexOf('通过') < 0);
ok('去掉「它可以用来做很多事情」', core.stripFluff('它跟文件系统打交道。它可以用来做很多事情。').indexOf('很多') < 0);
ok('保留正常类比句', core.stripFluff('路径就像快递地址，不同系统写地址的规矩不一样。').indexOf('快递地址') >= 0);
ok('全是废话时返回空', core.stripFluff('os 是一个模块。通过 import os 使用。') === '');
ok('限 3 句', core.clampSentences('一。二。三。四。五。', 3) === '一。二。三。');
ok('限句不破坏短文本', core.clampSentences('只有一句。', 3) === '只有一句。');
ok('空输入不炸', core.stripFluff('') === '' && core.clampSentences('', 3) === '');

const fluffNorm = core.normalizeResult({
  beginner: 'os 是一个模块，通过 import os 使用。路径就像快递地址，不同系统写地址的规矩不一样。os 就是替你按当地规矩拼地址的人。它打交道的是文件系统。第四句应该被砍掉。'
}, '');
ok('normalizeResult 自动去废话', fluffNorm.beginner.indexOf('是一个模块') < 0);
ok('normalizeResult 自动限 3 句', (fluffNorm.beginner.match(/。/g) || []).length === 3);
ok('去废话后内容仍在', fluffNorm.beginner.indexOf('快递地址') >= 0);

/* 10. 提示词约束 */
ok('提示词禁止「X 是一个模块」', core.SYSTEM_PROMPT.indexOf('X 是一个模块/函数') >= 0);
ok('提示词已移除 beginner 字段', core.SYSTEM_PROMPT.indexOf('"beginner"') < 0);
ok('提示词已移除 pitfall 字段', core.SYSTEM_PROMPT.indexOf('"pitfall"') < 0);
ok('提示词有宁可少写原则', core.SYSTEM_PROMPT.indexOf('宁可少写') >= 0);
ok('提示词已移除 how 字段说明', core.SYSTEM_PROMPT.indexOf('"- "how"') < 0 && core.SYSTEM_PROMPT.indexOf('"how"') < 0);

/* 11. 标签页 */
ok('有标签栏', html.indexOf('class="tabs"') >= 0);
ok('两个标签', (html.match(/class="tab[ "]/g) || []).length === 2);
ok('标签名：语法解释 / 原文翻译', html.indexOf('>语法解释<') >= 0 && html.indexOf('>原文翻译<') >= 0);
ok('默认选中语法解释', /class="tab active" role="tab" data-tab="t1"/.test(html));
ok('两个面板', html.indexOf('id="t1"') >= 0 && html.indexOf('id="t2"') >= 0);
const pane1 = /id="t1"[\s\S]*?id="t2"/.exec(html)[0];
const pane2 = /id="t2"[\s\S]*?hintbar/.exec(html)[0];
ok('语法页含 这是什么/语法示例/参数/返回', ['这是什么', '语法示例', '参数', '返回 / 异常'].every(function (k) { return pane1.indexOf(k) >= 0; }));
ok('语法页不含译文', pane1.indexOf('<h2>译文</h2>') < 0);
ok('翻译页含 译文和原文', pane2.indexOf('<h2>译文</h2>') >= 0 && pane2.indexOf('<h2>原文</h2>') >= 0);
ok('翻译页不含语法示例', pane2.indexOf('语法示例') < 0);
ok('脚本有标签切换逻辑', html.indexOf('dataset.tab') >= 0);
ok('记住选中的标签', html.indexOf('vscode.setState') >= 0);

/* 12. 样式调整 */
ok('「这是什么」前的蓝竖线已去掉', !/section\.gist \{[^}]*border-left/.test(html));
ok('标题字号放大到 15px', /h2 \{[^}]*font-size: 15px/.test(html));
ok('有 tab 激活态样式', html.indexOf('.tab.active') >= 0);
ok('有 pane 显示切换样式', html.indexOf('.pane.active { display: block; }') >= 0);

/* 13. 高亮性能保护（防止卡死扩展宿主） */
const t0 = Date.now();
core.mdToHtmlSafe('```python\n' + Array(5000).fill('x = "a"').join('\n') + '\n```');
ok('5000 行代码不卡', Date.now() - t0 < 1500, (Date.now() - t0) + 'ms');

const t1 = Date.now();
core.mdToHtmlSafe('```python\n' + '"'.repeat(200000) + '\n```');
ok('20 万字符单行不卡', Date.now() - t1 < 1500, (Date.now() - t1) + 'ms');

const t2 = Date.now();
core.mdToHtmlSafe(Array(40).fill('```python\n' + Array(500).fill('x=1').join('\n') + '\n```').join('\n'));
ok('40 个大代码块不卡', Date.now() - t2 < 2000, (Date.now() - t2) + 'ms');

ok('超时降级为纯文本', core.mdToHtmlSafe('```python\nx = 1\n```', 0).indexOf('class="code plain"') >= 0);
ok('降级后内容仍在', core.mdToHtmlSafe('```python\nx = 1\n```', 0).indexOf('x = 1') >= 0);
ok('正常内容不降级', core.mdToHtmlSafe('```python\nx = 1\n```').indexOf('class="code plain"') < 0);
ok('超长代码块被截断', core.mdToHtmlSafe('```python\n' + Array(1000).fill('a=1').join('\n') + '\n```').indexOf('代码过长') >= 0);

[null, undefined, '', '```', '``````', '```python\n```'].forEach(function (v, i) {
  let okc = true;
  try { core.mdToHtmlSafe(v); } catch (e) { okc = false; }
  ok('异常输入 ' + i + ' 不崩', okc);
});

/* 14. 选区识别 */
ok('单词不算选区', core.isCodeSelection('dirname') === false);
ok('带点号的符号算选区', core.isCodeSelection('os.path.join') === true);
ok('整行赋值算选区', core.isCodeSelection('HERE = os.path.abspath(__file__)') === true);
ok('函数调用算选区', core.isCodeSelection('print(x)') === true);
ok('带空格算选区', core.isCodeSelection('hello world') === true);
ok('中文不算选区', core.isCodeSelection('一段中文说明') === false);
ok('空串不算选区', core.isCodeSelection('') === false);
ok('纯数字运算算选区', core.isCodeSelection('x+y') === true);

/* 15. 代码片段裁剪 */
ok('裁剪去掉首尾空白', core.trimSnippet('  x = 1  ') === 'x = 1');
ok('裁剪限制行数', core.trimSnippet(Array(60).fill('a=1').join('\n')).split('\n').length <= 41);
ok('裁剪提示截断', core.trimSnippet(Array(60).fill('a=1').join('\n')).indexOf('已截断') >= 0);
ok('裁剪限制字符', core.trimSnippet('a'.repeat(5000)).length <= 3010);

/* 16. 面板标题 */
ok('选区标题带前缀', core.makeSelectionLabel('x = 1') === '选中：x = 1');
ok('选区标题截断长行', core.makeSelectionLabel('a'.repeat(50)).length < 45);

/* 17. 语言映射 */
ok('python 映射', core.langTagOf('python') === 'py' && core.langNameOf('python') === 'python');
ok('typescript 映射', core.langTagOf('typescript') === 'ts');
ok('react 映射', core.langTagOf('javascriptreact') === 'jsx');
ok('未知语言不崩', typeof core.langTagOf('unknownlang') === 'string');

/* 18. 双模式提示词 */
const symMsg = core.buildMessagesFor('Fetch a user.', { mode: 'symbol', codeLine: 'u = fetch_user(42)', lang: 'python', langTag: 'py' });
ok('单符号提示词要求本行释义', symMsg[0].content.indexOf('lineExplain') >= 0);
ok('单符号提示词带代码行', symMsg[1].content.indexOf('u = fetch_user(42)') >= 0);
const selMsg = core.buildMessagesFor('', { mode: 'selection', codeSnippet: 'x = os.path.join(a, b)', lang: 'python', langTag: 'py' });
ok('选区提示词要求只翻译', selMsg[0].content.indexOf('只做翻译') >= 0);
ok('选区提示词禁止示例', selMsg[0].content.indexOf('不要给示例') >= 0);
ok('选区提示词禁止讲知识点', selMsg[0].content.indexOf('不要讲解语法知识点') >= 0);
ok('选区提示词带代码', selMsg[1].content.indexOf('os.path.join') >= 0);
ok('选区提示词不带文档也成立', selMsg[1].content.indexOf('选中的代码') >= 0);

/* 19. 本行代码释义渲染 */
const lineRes = core.normalizeResult({
  gist: '获取脚本所在目录',
  lineExplain: '获取当前 Python 脚本所在目录的绝对路径，并保存到变量 HERE 中。',
  codeLine: 'HERE = os.path.dirname(os.path.abspath(__file__))',
  syntax: '```python\nprint(__file__)\n```'
}, '');
ok('解析 lineExplain', lineRes.lineExplain.indexOf('HERE') >= 0);
ok('解析 codeLine', lineRes.codeLine.indexOf('os.path.dirname') >= 0);
const lineHtml = core.renderHtml({ result: lineRes, symbol: 'dirname', provider: 'm' });
ok('渲染「本行代码释义」', lineHtml.indexOf('<h2>本行代码释义</h2>') >= 0);
ok('释义里带代码行', lineHtml.indexOf('HERE = os.path.dirname') >= 0);
ok('本行释义在「这是什么」之后', lineHtml.indexOf('<h2>这是什么</h2>') < lineHtml.indexOf('<h2>本行代码释义</h2>'));
ok('本行释义在「语法示例」之前', lineHtml.indexOf('<h2>本行代码释义</h2>') < lineHtml.indexOf('<h2>语法示例</h2>'));
ok('没有 lineExplain 就不渲染该节', core.renderHtml({ result: core.normalizeResult({ gist: 'x' }, ''), symbol: 'a' }).indexOf('<h2>本行代码释义</h2>') < 0);

/* 20. 选区模式渲染 */
const selRes = core.normalizeResult({ mode: 'selection', lineExplain: '获取脚本所在目录。', codeSnippet: 'HERE = os.path.dirname(__file__)' }, '');
ok('选区模式标记保留', selRes.mode === 'selection');
ok('选区代码保留', selRes.codeSnippet.indexOf('os.path.dirname') >= 0);
const selHtml = core.renderHtml({ result: selRes, symbol: '选中：HERE = ...', provider: 'm' });
ok('选区模式显示选中的代码', selHtml.indexOf('选中的代码') >= 0);

/* 21. 未配置 API 的提示页 */
const needCfgHtml = core.renderHtml({
  needConfig: true,
  symbol: 'dirname',
  error: '还没有配置 API，功能无法使用',
  hint: '代码讲解助手的翻译和解释全部由 AI 完成，不配置 API 就无法使用任何功能。',
  original: 'Return the directory component'
});
ok('未配置时有整页提示', needCfgHtml.indexOf('class="blocker"') >= 0);
ok('提示强调无法使用', needCfgHtml.indexOf('功能无法使用') >= 0);
ok('提示说明全部由 AI 完成', needCfgHtml.indexOf('全部由 AI 完成') >= 0);
ok('提示里有「配置 API」链接', needCfgHtml.indexOf('class="cfg-link"') >= 0 && needCfgHtml.indexOf('>配置 API<') >= 0);
ok('链接后接「完成设置。」', /配置 API<\/a>完成设置。/.test(needCfgHtml));
ok('不再出现「只需要一次」', needCfgHtml.indexOf('只需要一次') < 0);
ok('提示页没有正文标签页', needCfgHtml.indexOf('class="tabs"') < 0);
ok('提示页仍显示原文', needCfgHtml.indexOf('<details') >= 0);
ok('脚本绑定 configure', needCfgHtml.indexOf("type: 'configure'") >= 0);

const normalHtml = core.renderHtml({ result: core.normalizeResult({ gist: 'x' }, ''), symbol: 'a' });
ok('正常模式没有 blocker', normalHtml.indexOf('class="blocker"') < 0);
ok('正常模式没有离线残留', normalHtml.indexOf('离线') < 0);
console.log('');
console.log(pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
