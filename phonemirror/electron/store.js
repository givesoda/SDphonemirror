'use strict';
// 用户级配置（打包后写在 %APPDATA%/PhoneMirror/settings.json，免安装包不污染系统）
const fs = require('fs');
const path = require('path');

let cachedPath = null;

function settingsPath() {
  if (!cachedPath) {
    const { app } = require('electron');
    cachedPath = path.join(app.getPath('userData'), 'settings.json');
  }
  return cachedPath;
}

function load() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {};
  } catch (_) {
    return {};
  }
}

function save(patch) {
  const next = { ...load(), ...patch };
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch (_) {}
  return next;
}

module.exports = { load, save, settingsPath };
