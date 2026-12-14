# 代码讲解助手 · AI 代码读懂器

> 读不懂 AI 写的代码？把光标放上去按 `Alt+Q`，它会告诉你这段代码**是什么、怎么用、参数怎么填**。

专为**编程基础偏弱的 AI 开发者**设计。你用 AI 生成了代码，但有些地方看不懂——不用切到浏览器搜，不用把整段代码贴给 AI 再问一遍，就在 VS Code 里看一眼。

---

## ⚠️ 使用前必须配置 API

**这个扩展的翻译和解释全部由 AI 完成，不配置 API 就无法使用任何功能。**

按 `Alt+Q` 如果看到「还没有配置 API，功能无法使用」，点面板里的「配置 API」完成设置即可，只需要一次。

---

## 快速开始

### 第 1 步：装扩展

**方式一（推荐）**：在 VS Code 扩展面板搜索 **代码讲解助手**，或直接打开：

<https://marketplace.visualstudio.com/items?itemName=KALMzzZ.hover-doc-zh>

**方式二**：下载 [最新版 VSIX](https://github.com/kalvzzz/hover-doc-zh/releases/latest)，扩展面板右上角 `...` → **从 VSIX 安装**。

装完第一次启动会弹提示，点「现在配置」直接进入第 2 步。

### 第 2 步：配置 API（必需）

推荐 **DeepSeek**（便宜、国内直连）：

1. 去 <https://platform.deepseek.com/> 注册，创建一个 API Key（`sk-` 开头）
2. VS Code 里 `Ctrl+Shift+P` → `配置 API（必需）`
3. 选 **DeepSeek**，粘贴 Key，回车
4. 自动测一次连接，成功就完成了

**Key 存在系统密钥链里**（VS Code 的 SecretStorage），不会写进 `settings.json`，也不会被设置同步带走。

其他选择：

| 方案 | 要填什么 |
| --- | --- |
| DeepSeek（推荐） | 选预设即可，只需 Key |
| 本地 Ollama（免费，不联网） | 选预设即可，不用 Key（先 `ollama pull qwen2.5:7b`） |
| 其他 OpenAI 兼容服务 | 选第三项，手填 baseUrl（带 `/v1`）、模型名、Key |

### 第 3 步：用

把光标放到**函数名、变量名、类名**上，按 `Alt+Q`。

---

## 用起来是什么样

拿这一行举例：

```python
HERE = os.path.dirname(os.path.abspath(__file__))
```

光标放到 `dirname` 上按 `Alt+Q`，右边面板给出：

- **这是什么** —— `os.path.dirname(p)` 返回路径里的目录部分
- **本行代码释义** —— 获取当前 Python 脚本所在目录的绝对路径，并保存到变量 `HERE` 中
- **语法示例** —— 两三段能跑的代码，带行号和高亮，行尾注释写结果
- **参数 / 返回值**
- **原文翻译**（另一个标签页）—— 英文原文 + 中文译文对照

## 用法

| 操作 | 效果 |
| --- | --- |
| `Alt+Q`（光标在函数名上） | 解释这个函数：这是什么 / 本行代码释义 / 语法示例 / 参数 |
| `Alt+Q`（选中一段代码） | 只翻译这段代码在做什么，不展开知识点 |
| `Alt+Shift+Q` | 强制重新解释，忽略缓存 |
| 编辑器右键 → 「看懂这行代码」 | 同 Alt+Q |
| 点右下角 `📖` 状态栏 | 同 Alt+Q |
| `Ctrl+Shift+P` → `配置 API（必需）` | 更换 / 测试 / 清除 API Key |

**两个标签页**：`语法解释`（这是什么 / 本行代码释义 / 语法示例 / 参数）、`原文翻译`（译文 + 英文原文）。切换后会被记住。

同样的代码 12 小时内走缓存，不重复花钱。

## 支持的语言

文档来自 VS Code 的语言服务，所以**装了对应语言扩展的语言都能用**：

Python（Pylance）、JavaScript / TypeScript（内置）、C#（C# Dev Kit）、Java、Go、Rust 等。

语法高亮支持 Python / JS / TS / Java / C# / Go / Rust / SQL。

## 隐私

按下 `Alt+Q` 时，**只有光标处那段英文文档原文和当前行代码**会发到你在 `baseUrl` 里配置的接口。其他代码不会发送。

想完全不出机器，用本地 Ollama。

---

## 常见问题

**Q: 按 Alt+Q 显示「还没有配置 API，功能无法使用」**

这是正常的——扩展需要 AI 才能工作。点面板里的「配置 API」，或 `Ctrl+Shift+P` → `配置 API（必需）`。

**Q: 面板一直显示「正在看…」**

模型接口没响应。45 秒后会自动降级成机器翻译，加载页也有「卡住了？点这里重来」按钮。

**Q: 扩展是灰的 / 列表里找不到**

窗口在受限模式（顶部有黄色横幅「Restricted Mode」）。点横幅上的 **Trust**，或 `Ctrl+Shift+P` → `Workspaces: Manage Workspace Trust`。

**Q: 显示 401 / 403**

API Key 不对或没额度。`Ctrl+Shift+P` → `测试模型连接` 看具体错误。

**Q: 显示 404**

`baseUrl` 少了或多了 `/v1`。DeepSeek 要写 `https://api.deepseek.com/v1`。

**Q: 想换回不花钱的方式**

`配置 API` → 选「本地 Ollama」，需要先装 [Ollama](https://ollama.com/) 并 `ollama pull qwen2.5:7b`。

**Q: 代码块没有颜色**

代码太长或太复杂，触发了保护机制降级为纯文本（保证不卡死）。

---

## 设置项

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| `hoverDoc.baseUrl` | `https://api.deepseek.com/v1` | 接口地址，要带 `/v1`（一般用「配置 API」自动填） |
| `hoverDoc.model` | `deepseek-chat` | 模型名 |
| `hoverDoc.apiKey` | 空 | **不推荐手填**，用「配置 API」存密钥链更安全 |
| `hoverDoc.maxChars` | `6000` | 送进模型的文档最大字符数 |
| `hoverDoc.enableExplain` | `true` | 关闭后只做机器翻译，不需要模型 |

---

## 稳定性设计

扩展宿主是单线程的，一个同步死循环就会让所有扩展卡住。所以加了三层保护：

1. **代码高亮有硬上限**：最多 400 行、单行 2000 字符、总扫描 20 万步
2. **渲染超时降级**：渲染超过 800ms 就放弃高亮，改用纯文本
3. **请求超时兜底**：模型 45 秒、翻译接口 20 秒，超时显式 reject

另有并发控制：连续按 Alt+Q 时，旧请求的结果会被丢弃。

## 反馈

遇到问题或有建议，欢迎在 [Issues](https://github.com/kalvzzz/hover-doc-zh/issues) 里提。

## 许可证

MIT
