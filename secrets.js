'use strict';
/**
 * API 密钥的存取。优先用 VS Code 的 SecretStorage（系统密钥链），
 * 读不到时回退到设置项 hoverDoc.apiKey（兼容老版本用户）。
 */

const vscode = require('vscode');

const SECRET_KEY = 'hoverDoc.apiKey';

let secretStorage = null;

function init(context) {
  try {
    secretStorage = context && context.secrets ? context.secrets : null;
  } catch (e) {
    secretStorage = null;
  }
}

/** 读密钥：先看密钥链，再看设置 */
async function getApiKey(cfg) {
  if (secretStorage) {
    try {
      const v = await secretStorage.get(SECRET_KEY);
      if (v) return String(v).trim();
    } catch (e) { /* ignore */ }
  }
  const fromSettings = cfg ? String(cfg.get('apiKey') || '').trim() : '';
  return fromSettings;
}

/** 存密钥到密钥链 */
async function setApiKey(key) {
  if (!secretStorage) throw new Error('当前环境不支持安全存储，请改用设置项 hoverDoc.apiKey');
  const v = String(key || '').trim();
  if (!v) {
    await secretStorage.delete(SECRET_KEY);
    return;
  }
  await secretStorage.store(SECRET_KEY, v);
}

/** 删除密钥 */
async function clearApiKey() {
  if (secretStorage) {
    try { await secretStorage.delete(SECRET_KEY); } catch (e) { /* ignore */ }
  }
}

/** 是否已配置（密钥链或设置里任一有值） */
async function hasApiKey(cfg) {
  const k = await getApiKey(cfg);
  return !!k;
}

/** 脱敏显示，例如 sk-80d5…46e9 */
function maskKey(key) {
  const k = String(key || '');
  if (!k) return '';
  if (k.length <= 8) return k.slice(0, 2) + '****';
  return k.slice(0, 4) + '…' + k.slice(-4);
}

module.exports = {
  init,
  getApiKey,
  setApiKey,
  clearApiKey,
  hasApiKey,
  maskKey,
  SECRET_KEY
};
