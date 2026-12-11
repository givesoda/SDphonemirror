'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');

const SERVER_VERSION = '5.0.1';
const SERVER_ASSET = `scrcpy-server-v${SERVER_VERSION}`;
const SERVER_URL = `https://github.com/Genymobile/scrcpy/releases/download/v${SERVER_VERSION}/${SERVER_ASSET}`;
const REMOTE_PATH = `/data/local/tmp/${SERVER_ASSET}`;

const APP_ROOT = path.join(__dirname, '..');

function vendorDir() {
  const candidates = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'vendor'));
  candidates.push(path.join(APP_ROOT, 'vendor'));
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch (_) {}
  }
  return candidates[candidates.length - 1];
}

const VENDOR_DIR = vendorDir();
const SERVER_LOCAL_PATH = path.join(VENDOR_DIR, SERVER_ASSET);

// adb 可执行文件候选路径（按顺序探测）
function adbCandidates() {
  const list = [];
  if (process.env.PHONEMIRROR_ADB) list.push(process.env.PHONEMIRROR_ADB);
  const homes = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT].filter(Boolean);
  for (const h of homes) {
    list.push(path.join(h, 'platform-tools', 'adb.exe'));
    list.push(path.join(h, 'platform-tools', 'adb'));
  }
  list.push('C:\\Program Files (x86)\\Android\\android-sdk\\platform-tools\\adb.exe');
  list.push('C:\\Program Files\\Android\\android-sdk\\platform-tools\\adb.exe');
  list.push(path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe'));
  return list;
}

// 拉流默认参数
const DEFAULT_OPTIONS = {
  maxSize: 1280, // 长边像素
  maxFps: 30,
  bitrate: 8000000,
  videoCodec: 'h264',
};

module.exports = {
  APP_ROOT,
  SERVER_VERSION,
  SERVER_ASSET,
  SERVER_URL,
  REMOTE_PATH,
  SERVER_LOCAL_PATH,
  VENDOR_DIR,
  adbCandidates,
  DEFAULT_OPTIONS,
};
