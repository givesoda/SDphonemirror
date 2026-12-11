'use strict';
const bootLog = require('./boot-log');
// 最早的启动记录：双击没反应时，%TEMP%\PhoneMirror-boot.log 会留下线索
bootLog.record();
process.on('uncaughtException', (e) => {
  try {
    bootLog.append('uncaughtException: ' + ((e && e.stack) || e));
  } catch (_) {}
  try {
    require('electron').dialog.showErrorBox('PhoneMirror 启动异常', String((e && e.message) || e));
  } catch (_) {}
  process.exit(1);
});

const { app, BrowserWindow, ipcMain, Menu, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Adb } = require('./adb');
const store = require('./store');
const { startSession } = require('./server');
const control = require('./control');

let win = null;
let adb = null;
let adbError = '';
let session = null;
let inFlight = 0;
let pktCount = 0;
const MAX_IN_FLIGHT = 4;
const SMOKE = process.env.PHONEMIRROR_SMOKE === '1';
const MOCK = process.env.PHONEMIRROR_MOCK === '1';
// 开发态把冒烟产物写到项目根目录；打包后 app.asar 只读，改写到用户数据目录
const DATA_ROOT = app.isPackaged ? app.getPath('userData') : path.join(__dirname, '..');
const DIAG_PATH = path.join(DATA_ROOT, '.smoke-diag.log');
if (SMOKE) {
  try {
    fs.writeFileSync(DIAG_PATH, '');
  } catch (_) {}
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function log(message) {
  const line = String(message);
  console.log(line);
  if (SMOKE) {
    try {
      fs.appendFileSync(DIAG_PATH, line + '\n');
    } catch (_) {}
  }
  send('session:log', line);
}

async function getAdb() {
  if (adb) return adb;

  // 1) 用户上次手动指定的 adb
  const saved = store.load().adbPath;
  if (saved) {
    try {
      if (fs.existsSync(saved)) {
        adb = new Adb(saved);
        log(`使用已保存的 adb：${saved}`);
        return adb;
      }
    } catch (_) {}
  }

  // 2) 自动探测（环境变量 / 常见 SDK 路径 / PATH）
  adb = await Adb.discover();
  if (adb) return adb;

  // 3) 让用户手动选一次，并记住
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '未找到 adb',
    message: 'PhoneMirror 需要 adb（Android SDK Platform-Tools）才能连接手机。请选择 adb.exe，或先安装 Platform-Tools。',
    buttonLabel: '选择 adb.exe',
    properties: ['openFile'],
    filters: [{ name: 'adb', extensions: ['exe'] }],
  });
  if (!canceled && filePaths && filePaths[0]) {
    adb = new Adb(filePaths[0]);
    store.save({ adbPath: filePaths[0] });
    log(`已保存 adb 路径：${filePaths[0]}`);
    return adb;
  }

  throw new Error(
    '未找到 adb。请安装 Android SDK Platform-Tools（含 adb.exe），重启后重试；' +
      '也可设置环境变量 PHONEMIRROR_ADB 指向 adb.exe。',
  );
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 880,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: '#0b0e14',
    title: 'PhoneMirror',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => {
    bootLog.append('window shown');
    win.show();
  });
  win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
  win.on('closed', () => {
    win = null;
    stopSession();
  });

  if (SMOKE) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    win.webContents.on('console-message', (...args) => {
      const details = args[1];
      const message = typeof details === 'object' && details ? details.message : args[2];
      console.log(`[renderer] ${message}`);
    });
    win.webContents.once('did-finish-load', async () => {
      await wait(1200);
      try {
        const autoConnect = MOCK || process.env.PHONEMIRROR_AUTOCONNECT === '1';
        if (autoConnect) {
          await win.webContents.executeJavaScript(`document.querySelector('#connectBtn').click(), true`);
          console.log('SMOKE step=connect-clicked');
          await wait(MOCK ? 4000 : 22000);
          if (!MOCK) {
            // 真机：点「通知栏」验证控制通道（下拉通知栏后截图），再点「返回」收起
            const smokeDir = path.join(DATA_ROOT, '.smoke');
            fs.mkdirSync(smokeDir, { recursive: true });
            const clickSel = (sel) =>
              win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).click(), true`);
            // 旋转验证：同时覆盖「会话包重新下发尺寸」的解析路径
            await clickSel('[data-op="rotate"]');
            console.log('SMOKE step=rotate');
            await wait(3500);
            const rotShot = await win.webContents.capturePage();
            fs.writeFileSync(path.join(smokeDir, 'device-rotate.png'), rotShot.toPNG());
            await clickSel('[data-op="rotate"]');
            console.log('SMOKE step=rotate-back');
            await wait(2500);
          }
        }
        if (MOCK) {
          const rect = await win.webContents.executeJavaScript(`(() => {
            const c = document.querySelector('#screen');
            const r = c.getBoundingClientRect();
            return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), shown: getComputedStyle(c).display !== 'none' };
          })()`);
          console.log('SMOKE canvas=' + JSON.stringify(rect));
          win.webContents.sendInputEvent({ type: 'mouseDown', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
          await wait(120);
          win.webContents.sendInputEvent({ type: 'mouseUp', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
          console.log('SMOKE step=canvas-clicked');
          await wait(500);
          win.webContents.sendInputEvent({ type: 'mouseWheel', x: rect.x, y: rect.y, deltaY: -240, deltaX: 0, canScroll: true });
          console.log('SMOKE step=wheel');
          await wait(400);
          await win.webContents.executeJavaScript(`(() => {
            const i = document.querySelector('#textInput');
            i.focus(); i.value = 'hello-mock';
            document.querySelector('#sendTextBtn').click();
            return i.value;
          })()`);
          console.log('SMOKE step=text-sent');
          await wait(1500);
        }
        {
          const dump = await win.webContents.executeJavaScript(`(() => {
            const logEl = document.querySelector('#log');
            const stats = document.querySelector('#stats');
            return {
              log: logEl ? logEl.textContent.split('\\n').slice(-30) : [],
              stats: stats ? stats.textContent : '',
              status: document.querySelector('#statusText').textContent,
              diag: window.__diag || null,
            };
          })()`);
          console.log('SMOKE dump=' + JSON.stringify(dump));
        }
        const img = await win.webContents.capturePage();
        const dir = path.join(DATA_ROOT, '.smoke');
        fs.mkdirSync(dir, { recursive: true });
        const name = MOCK ? 'mock.png' : process.env.PHONEMIRROR_AUTOCONNECT === '1' ? 'device.png' : 'ui.png';
        fs.writeFileSync(path.join(dir, name), img.toPNG());
        console.log('SMOKE_OK ' + path.join(dir, name));
      } catch (e) {
        console.error('SMOKE_FAIL ' + (e && e.message ? e.message : e));
      }
      await stopSession();
      app.quit();
    });
  }
}

async function stopSession() {
  const s = session;
  session = null;
  inFlight = 0;
  if (s) {
    try {
      await s.stop();
    } catch (_) {}
  }
}

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  platform: process.platform,
}));

ipcMain.handle('devices:list', async () => {
  try {
    const a = await getAdb();
    const devices = await a.listDevices();
    return { ok: true, adbPath: a.bin, devices, error: '' };
  } catch (e) {
    adbError = e.message;
    return { ok: false, adbPath: adb ? adb.bin : '', devices: [], error: e.message };
  }
});

ipcMain.handle('device:props', async (_e, serial) => {
  try {
    const a = await getAdb();
    return { ok: true, props: await a.props(serial) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('session:start', async (_e, { serial, options }) => {
  await stopSession();
  try {
    const callbacks = {
      onCodec: (codec) => send('stream:codec', { codec }),
      onSession: (info) => send('stream:session', info),
      onPacket: (p) => {
        if (process.env.PHONEMIRROR_DEBUG === '1') {
          pktCount++;
          if (pktCount <= 15 || pktCount % 60 === 0) {
            log(`[pkt] n=${pktCount} key=${p.key} config=${p.config} size=${p.data.length} inFlight=${inFlight}`);
          }
        }
        if (inFlight >= MAX_IN_FLIGHT && !p.key && !p.config) return;
        inFlight++;
        send('stream:packet', { data: p.data, key: p.key, config: p.config, pts: p.pts });
      },
      onError: (err) => send('stream:error', { message: err.message }),
      onClosed: (info) => {
        send('stream:closed', { reason: info.reason || `服务端退出(${info.code ?? ''})` });
      },
    };

    let s;
    if (MOCK) {
      send('session:status', { phase: 'starting', message: '正在启动模拟信号 ...' });
      const { startMockSession } = require('./mock');
      s = await startMockSession({ callbacks, log, fps: 30 });
    } else {
      const a = await getAdb();
      send('session:status', { phase: 'starting', message: '正在启动手机端服务 ...' });
      s = await startSession({ adb: a, serial, options: { ...options }, log, callbacks });
    }
    session = s;
    send('session:status', { phase: 'streaming', message: '已连接' });
    return { ok: true, codec: s.codec, width: s.width, height: s.height };
  } catch (e) {
    log(`连接失败: ${e.message}`);
    await stopSession();
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('session:stop', async () => {
  await stopSession();
  return { ok: true };
});

ipcMain.on('control', (_e, bytes) => {
  if (process.env.PHONEMIRROR_DEBUG === '1') {
    const b = Buffer.from(bytes);
    log(`[ctl] len=${b.length} type=${b[0]} head=${b.subarray(0, 8).toString('hex')} hasSession=${!!session} hasWrite=${!!(session && session.write)}`);
  }
  if (session && session.write) {
    try {
      session.write(Buffer.from(bytes));
    } catch (e) {
      log(`发送控制指令失败: ${e.message}`);
    }
  }
});

ipcMain.on('frame:ack', (_e, n) => {
  inFlight = Math.max(0, inFlight - (Number(n) || 1));
});

ipcMain.handle('screenshot', async () => {
  if (!session) return { ok: false, error: '未连接设备' };
  try {
    const png = MOCK ? (await win.webContents.capturePage()).toPNG() : await getAdb().then((a) => a.screencap(session.serial));
    const dir = path.join(app.getPath('pictures'), 'PhoneMirror');
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `PhoneMirror-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
    const file = path.join(dir, name);
    fs.writeFileSync(file, png);
    return { ok: true, path: file };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('reveal-path', (_e, p) => {
  try {
    shell.showItemInFolder(p);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.on('control:op', (_e, op) => {
  if (process.env.PHONEMIRROR_DEBUG === '1') {
    log(`[ctl:op] ${op && op.type} hasSession=${!!session} hasWrite=${!!(session && session.write)}`);
  }
  if (!session || !session.write) return;
  try {
    let buf = null;
    switch (op.type) {
      case 'key':
        buf = control.keycode(op.action, op.keycode, op.repeat || 0, op.meta || 0);
        break;
      case 'keyseq':
        session.write(control.keycode(0, op.keycode, 0, op.meta || 0));
        session.write(control.keycode(1, op.keycode, 0, op.meta || 0));
        return;
      case 'touch':
        buf = control.touch(op.action, op.pointerId, op.x, op.y, op.w, op.h, op.pressure, op.actionButton, op.buttons);
        break;
      case 'scroll':
        buf = control.scroll(op.x, op.y, op.w, op.h, op.hscroll, op.vscroll, op.buttons || 0);
        break;
      case 'text':
        buf = control.text(op.text);
        break;
      case 'clipboard':
        buf = control.setClipboard(op.seq || Date.now(), op.text, true);
        break;
      case 'back-or-screen-on':
        buf = control.backOrScreenOn(op.action);
        break;
      case 'display-power':
        buf = control.setDisplayPower(op.on);
        break;
      case 'rotate':
        buf = control.rotateDevice();
        break;
      case 'expand-notification':
        buf = control.expandNotificationPanel();
        break;
      case 'expand-settings':
        buf = control.expandSettingsPanel();
        break;
      case 'collapse':
        buf = control.collapsePanels();
        break;
      case 'reset-video':
        buf = control.resetVideo();
        break;
      default:
        log(`未知操作: ${op.type}`);
        return;
    }
    session.write(buf);
  } catch (e) {
    log(`控制指令失败(${op.type}): ${e.message}`);
  }
});

app.whenReady().then(() => {
  // 打包后检查安装完整性：直接从压缩包里双击运行时，exe 旁边没有 resources/
  if (app.isPackaged) {
    const missing = [];
    for (const rel of ['resources/app.asar', 'resources/vendor/scrcpy-server-v5.0.1']) {
      if (!fs.existsSync(path.join(path.dirname(process.execPath), rel))) missing.push(rel);
    }
    if (missing.length) {
      const msg =
        '安装不完整，缺少：' + missing.join('、') + '\n\n' +
        '请把 zip 完整解压到一个文件夹后再双击 PhoneMirror.exe，' +
        '不要直接在压缩包里双击运行，也不要把 exe 单独拖出来。';
      bootLog.append('incomplete install: ' + missing.join(','));
      dialog.showErrorBox('PhoneMirror 无法启动', msg);
      app.quit();
      return;
    }
    bootLog.append('install check ok');
  }

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '文件',
        submenu: [{ role: 'quit', label: '退出' }],
      },
      {
        label: '视图',
        submenu: [
          { role: 'toggleDevTools', label: '开发者工具' },
          { role: 'reload', label: '重新加载' },
          { type: 'separator' },
          { role: 'resetZoom', label: '实际大小' },
          { role: 'zoomIn', label: '放大' },
          { role: 'zoomOut', label: '缩小' },
          { role: 'togglefullscreen', label: '全屏' },
        ],
      },
    ])
  );
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', () => {
  stopSession();
});
