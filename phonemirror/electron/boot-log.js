'use strict';
// 启动日志：写到 %TEMP%，用于排查「双击没反应」这类早期失败
// 必须在 electron 模块加载后、app ready 之前尽早调用。
const fs = require('fs');
const os = require('os');
const path = require('path');

function bootLogPath() {
  return path.join(os.tmpdir(), 'PhoneMirror-boot.log');
}

function append(text) {
  try {
    const line = `[${new Date().toISOString()}] ${text}\n`;
    fs.appendFileSync(bootLogPath(), line, 'utf8');
  } catch (_) {}
}

function record(extra = {}) {
  try {
    const { app } = require('electron');
    const lines = [
      '--- PhoneMirror boot ---',
      `argv=${JSON.stringify(process.argv)}`,
      `packaged=${app.isPackaged}`,
      `appPath=${app.getAppPath()}`,
      `resourcesPath=${process.resourcesPath || ''}`,
      `userData=${(() => { try { return app.getPath('userData'); } catch (e) { return 'ERR ' + e.message; } })()}`,
      `exePath=${process.execPath}`,
      `ELECTRON_RUN_AS_NODE=${process.env.ELECTRON_RUN_AS_NODE || ''}`,
      `ELECTRON_DISABLE_SANDBOX=${process.env.ELECTRON_DISABLE_SANDBOX || ''}`,
    ];
    if (app.isPackaged) {
      for (const rel of ['resources/app.asar', 'resources/vendor', 'resources/vendor/scrcpy-server-v5.0.1']) {
        const p = path.join(path.dirname(process.execPath), rel);
        let exists = false;
        try {
          exists = fs.existsSync(p);
        } catch (_) {}
        lines.push(`${rel} exists=${exists}`);
      }
    }
    for (const [k, v] of Object.entries(extra)) lines.push(`${k}=${v}`);
    append(lines.join('\n'));
  } catch (e) {
    append('record failed: ' + (e && e.message));
  }
}

module.exports = { record, append, bootLogPath };
