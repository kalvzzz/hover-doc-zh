# 发布到 VS Code 应用商店 · 操作手册

这份文档按顺序做，每步做完打个勾。

---

## 先看清楚：这台机器的网络有个问题

我实测过：

| 域名 | 结果 | 影响 |
| --- | --- | --- |
| `registry.npmjs.org` | ✅ 通 | 装打包工具没问题 |
| `dev.azure.com` | ❌ 不通（000） | **卡住第 2 步**：建不了组织、生成不了 PAT |
| `marketplace.visualstudio.com` | ❌ 不通（000） | **卡住第 5 步**：上传不了 |
| `app.vssps.visualstudio.com` | ✅ 302 | 登录能过 |

你的系统代理配的是 `127.0.0.1:7890`，但没生效。**发布之前先把代理开起来**，否则第 2 步和第 5 步必然失败。

验证代理生效的办法（在 PowerShell 里）：

```powershell
curl.exe -s -m 10 -o NUL -w "%{http_code}`n" https://dev.azure.com
```

返回 `302` 或 `200` 就说明通了，返回 `000` 就是没通。

---

## 第 0 步：改掉占位信息（必须先做）

`package.json` 里有几处我填的是占位值，**不改会被市场拒绝或指向错误的仓库**：

```json
"publisher": "local",                                    ← 改成你第 1 步注册的名字
"repository": { "url": "https://github.com/your-name/hover-doc-zh.git" },   ← 改成你的仓库
"bugs":       { "url": "https://github.com/your-name/hover-doc-zh/issues" },
"homepage":   "https://github.com/your-name/hover-doc-zh#readme"
```

没有 GitHub 仓库的话，把 `repository` / `bugs` / `homepage` 三个字段**整段删掉**，打包时加 `--allow-missing-repository` 参数（我在命令里已经加了）。

---

## 第 1 步：注册 publisher（约 5 分钟）

1. 打开 <https://marketplace.visualstudio.com/manage>
2. 用**微软账号**登录（没有就现场注册一个，outlook / hotmail 都行）
3. 第一次会让你**创建 publisher**：
   - **ID**：全小写、只能字母数字和连字符，**建了就不能改**。建议 `your-name` 或 `yourname-hoverdoc`
   - **Name**：显示名，可以是中文，比如「代码讲解助手」
4. 建好后，把 `package.json` 里的 `"publisher": "local"` 改成你刚填的 ID

> ⚠️ publisher ID 一旦发布过扩展就永久占用，想好再填。

---

## 第 2 步：生成访问令牌 PAT（约 5 分钟，需要代理）

1. 打开 <https://dev.azure.com>，用同一个微软账号登录
2. 第一次会要求创建组织（Organization），随便起名，区域选 `East Asia` 或默认
3. 进组织后，右上角头像 → **Personal access tokens** → **New Token**
4. 关键设置：
   - **Name**：`vscode-publish`
   - **Organization**：选 **All accessible organizations**（这一项错了会报 401）
   - **Expiration**：90 天或自定义
   - **Scopes**：点 **Show all scopes** → 找到 **Marketplace** → 勾选 **Manage**
5. 创建后**立刻复制 token**（只显示一次，形如 `xxxxxxxxxxxxxxxxxxxxxxxxxxxx`）

---

## 第 3 步：登录（在本机终端）

```powershell
& "$env:USERPROFILE\.vsce-tool\node_modules\.bin\vsce.cmd" login <你的publisher-ID>
```

粘贴第 2 步的 token，回车。

> 如果卡在“正在等待浏览器登录”，按 `Ctrl+C` 中断，改用带 token 的方式发布（见第 5 步的 `--pat`）。

---

## 第 4 步：打包前自检

```powershell
cd "C:\Users\10922\Documents\deepseek-harness\default-workspace\vscode-hover-doc"

# 跑测试
node test/test-core.js
node test/test-activate.js

# 打包（会列出将上传的文件）
& "$env:USERPROFILE\.vsce-tool\node_modules\.bin\vsce.cmd" package --no-dependencies --allow-missing-repository
```

打包成功的输出应该类似：

```
├─ LICENSE.txt
├─ changelog.md
├─ core.js
├─ extension.js
├─ icon.png
├─ package.json
└─ readme.md
DONE  Packaged: hover-doc-zh-0.5.0.vsix (9 files, 31.32 KB)
```

**确认 `test/` 和 `.vsix` 没被打进去**（`.vscodeignore` 已经排除）。

---

## 第 5 步：发布（需要代理）

```powershell
& "$env:USERPROFILE\.vsce-tool\node_modules\.bin\vsce.cmd" publish --no-dependencies --allow-missing-repository --pat "<第2步的token>"
```

成功后会输出类似：

```
DONE  Published hover-doc-zh@0.5.0
Your extension will be available in a few minutes at:
https://marketplace.visualstudio.com/items?itemName=<publisher>.hover-doc-zh
```

**大概 5~10 分钟后**才能在 VS Code 扩展面板搜到（市场有 CDN 缓存）。

---

## 第 6 步：发布之后

### 别人怎么装

在 VS Code 扩展面板搜 **代码讲解助手**，点安装。

或者给链接：`https://marketplace.visualstudio.com/items?itemName=<publisher>.hover-doc-zh`

### 更新版本

1. 改 `package.json` 的 `version`（比如 `0.5.1`）
2. 在 `CHANGELOG.md` 顶部加一段
3. `core.js` 里的 `const BUILD = '0.5.0'` 也同步改（这是面板标题栏显示的那串）
4. 重新 `vsce publish`

**版本号不能重复**，市场会拒绝。

### 下架

```powershell
& "$env:USERPROFILE\.vsce-tool\node_modules\.bin\vsce.cmd" unpublish <publisher>.hover-doc-zh
```

---

## 发布前值得再想想的三件事

### 1. 密钥怎么存

现在 `apiKey` 是明文存在 VS Code 的 `settings.json` 里。上传市场后，用户会在设置里填自己的 key。

明文存设置有两个问题：

- 设置同步（Settings Sync）会把 key 同步到其他设备
- 截图 / 分享配置时容易泄露

**更好的做法**是用 VS Code 的 `SecretStorage` API（系统密钥链）。要我改的话说一声，大概 20 行代码，改动不大。

### 2. 免费额度问题

每个用户用自己的 key，所以你的 key 不会被别人消耗——这点没问题。

但用户第一次用会卡在“没有 key”这一步。可以考虑：

- README 里放一段“30 秒拿到 DeepSeek key”的图文
- 或者做一个“不配 key 也能看翻译”的引导（这个已经支持了，只是没解释功能）

### 3. 名字可能撞车

「代码讲解助手」这种通用名，市场里可能有类似的。上传前先在 <https://marketplace.visualstudio.com/search?term=代码讲解&target=VSCode> 搜一下，撞了就换个更具体的，比如「AI 代码读懂器」。

---

## 附：打包工具的位置

vsce 装在 `%USERPROFILE%\.vsce-tool`，没污染项目目录。

想升级：

```powershell
cd "$env:USERPROFILE\.vsce-tool"
npm install @vscode/vsce@latest
```
