'use strict';
const net = require('net');
const fs = require('fs');
const { spawn } = require('child_process');
const {
  SERVER_VERSION,
  SERVER_LOCAL_PATH,
  REMOTE_PATH,
} = require('./config');
const { VideoStreamParser } = require('./stream');

const SCID = 0;
const SOCKET_NAME = `scrcpy_${SCID.toString(16).padStart(8, '0')}`;
const CONNECT_TIMEOUT_MS = 25000;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function connectOnce(port) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ port, host: '127.0.0.1' });
    const onErr = (e) => {
      sock.destroy();
      reject(e);
    };
    sock.once('error', onErr);
    sock.once('connect', () => {
      sock.removeListener('error', onErr);
      sock.setNoDelay(true);
      resolve(sock);
    });
  });
}

// 连上后 ms 毫秒内就被关闭/出错 => true
// （adb forward 在服务端 abstract socket 就绪前会“接受连接后立刻断开”）
function closesWithin(sock, ms) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.removeListener('close', onClose);
      sock.removeListener('error', onErr);
      resolve(v);
    };
    const onClose = () => finish(true);
    const onErr = () => finish(true);
    const timer = setTimeout(() => finish(false), ms);
    sock.once('close', onClose);
    sock.once('error', onErr);
  });
}

// 等第一块数据（scrcpy 视频头）。超时或断开返回 null；返回后 socket 处于 paused
function waitFirstData(sock, ms) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.removeListener('data', onData);
      sock.removeListener('close', onClose);
      sock.removeListener('error', onErr);
      resolve(v);
    };
    const onData = (d) => {
      sock.pause();
      finish(d);
    };
    const onClose = () => finish(null);
    const onErr = () => finish(null);
    const timer = setTimeout(() => {
      sock.pause();
      finish(null);
    }, ms);
    sock.on('data', onData);
    sock.once('close', onClose);
    sock.once('error', onErr);
  });
}

/**
 * 真机 forward 隧道下：服务端先 accept video、再 accept control，
 * 两条都连上之后才开始推视频头（已用 tools/probe-device.js 实测确认）。
 * adb forward 在服务端就绪前会“连上即断”，所以要一直重试到拿到视频头为止。
 */
async function openVideoPair({ port, deadline, isDead }) {
  let lastErr;
  while (Date.now() < deadline) {
    if (isDead()) throw new Error('服务端进程已退出');
    let video = null;
    let control = null;
    try {
      video = await connectOnce(port);
      if (await closesWithin(video, 500)) throw new Error('video 连接被立即关闭（服务端未就绪）');
      control = await connectOnce(port);
      if (await closesWithin(control, 400)) throw new Error('control 连接被立即关闭（服务端未就绪）');
      const first = await waitFirstData(video, 12000);
      if (!first) throw new Error('等待视频头超时');
      return { video, control, first };
    } catch (e) {
      lastErr = e;
      for (const s of [control, video]) {
        try {
          if (s) s.destroy();
        } catch (_) {}
      }
      await sleep(250);
    }
  }
  throw new Error(`连接手机失败: ${lastErr ? lastErr.message : '超时'}`);
}

async function ensureJar(adb, serial, log) {
  const localSize = fs.statSync(SERVER_LOCAL_PATH).size;
  try {
    const { stdout } = await adb.run(['-s', serial, 'shell', `stat -c %s ${REMOTE_PATH}`], {
      timeoutMs: 10000,
    });
    const remoteSize = parseInt(stdout.toString('utf8').trim(), 10);
    if (remoteSize === localSize) return;
  } catch (_) {
    /* 未安装或不支持 stat，直接推送 */
  }
  log('推送服务端到手机 ...');
  await adb.push(serial, SERVER_LOCAL_PATH, REMOTE_PATH);
}

function buildArgs(options) {
  return [
    `scid=${SCID}`,
    'log_level=info',
    `video_codec=${options.videoCodec || 'h264'}`,
    `video_bit_rate=${options.bitrate || 8000000}`,
    `max_size=${options.maxSize || 1280}`,
    `max_fps=${options.maxFps || 30}`,
    'audio=false',
    'control=true',
    'tunnel_forward=true',
    'send_device_meta=false',
    'send_dummy_byte=false',
    'send_frame_meta=true',
    'send_stream_meta=true',
    'cleanup=true',
    'power_on=true',
    'stay_awake=true',
  ].join(' ');
}

/**
 * 与“手机端”建立两条 socket（video / control）并解析视频流
 * 真机：端口来自 adb forward；模拟：端口来自本地假服务端
 */
async function connectClient({ port, serial, log = () => {}, callbacks = {}, isDead = () => false, onStop }) {
  const session = {
    serial,
    port,
    codec: null,
    width: 0,
    height: 0,
    control: null,
    video: null,
    stop: null,
    write: null,
  };

  let resolveCodec;
  const codecPromise = new Promise((res) => {
    resolveCodec = res;
  });
  let resolveFirstSession;
  const firstSessionPromise = new Promise((res) => {
    resolveFirstSession = res;
  });

  const parser = new VideoStreamParser({
    onCodec: (name) => {
      session.codec = name;
      resolveCodec(name);
      if (callbacks.onCodec) callbacks.onCodec(name);
    },
    onSession: (s) => {
      session.width = s.width;
      session.height = s.height;
      resolveFirstSession(s);
      if (callbacks.onSession) callbacks.onSession(s);
    },
    onPacket: (p) => {
      if (callbacks.onPacket) callbacks.onPacket(p);
    },
    onError: (e) => {
      log(`流解析错误: ${e.message}`);
      if (callbacks.onError) callbacks.onError(e);
    },
  });

  let stopped = false;
  let video = null;
  let control = null;

  async function cleanup() {
    if (stopped) return;
    stopped = true;
    for (const s of [control, video]) {
      try {
        if (s && !s.destroyed) s.destroy();
      } catch (_) {}
    }
    if (onStop) {
      try {
        await onStop();
      } catch (_) {}
    }
  }

  let pair;
  try {
    pair = await openVideoPair({ port, deadline: Date.now() + CONNECT_TIMEOUT_MS, isDead });
  } catch (e) {
    await cleanup();
    throw e;
  }

  video = pair.video;
  control = pair.control;
  session.video = video;
  session.control = control;

  video.on('data', (d) => parser.push(d));
  video.on('error', (e) => log(`视频连接错误: ${e.message}`));
  video.on('close', () => {
    log('视频连接关闭');
    if (callbacks.onClosed && !stopped) callbacks.onClosed({ reason: '视频连接关闭' });
  });
  control.on('error', (e) => log(`控制连接错误: ${e.message}`));
  control.on('close', () => log('控制连接关闭'));

  // 首块数据里已经有 codec id，先喂给解析器，再恢复流动
  if (pair.first) parser.push(pair.first);
  video.resume();

  try {
    await Promise.race([
      codecPromise,
      sleep(10000).then(() => {
        throw new Error('等待视频头超时');
      }),
    ]);
  } catch (e) {
    await cleanup();
    throw e;
  }

  await Promise.race([firstSessionPromise, sleep(3000)]);

  session.stop = cleanup;
  session.write = (buf) => {
    if (control && !control.destroyed) control.write(buf);
  };
  return session;
}

/**
 * 启动手机端 scrcpy-server 并建立连接
 * @param {object} p
 * @param {Adb} p.adb
 * @param {string} p.serial
 * @param {object} p.options
 * @param {(msg:string)=>void} [p.log]
 * @param {{onCodec?:Function,onSession?:Function,onPacket?:Function,onClosed?:Function}} [p.callbacks]
 */
async function startSession({ adb, serial, options, log = () => {}, callbacks = {} }) {
  if (!fs.existsSync(SERVER_LOCAL_PATH)) {
    throw new Error(`缺少服务端文件: ${SERVER_LOCAL_PATH}，请先运行 npm run fetch-server`);
  }

  await ensureJar(adb, serial, log);

  const port = await freePort();
  await adb.forward(serial, port, `localabstract:${SOCKET_NAME}`);

  const cmd = `CLASSPATH=${REMOTE_PATH} app_process / com.genymobile.scrcpy.Server ${SERVER_VERSION} ${buildArgs(options)}`;
  log(`启动服务端: ${cmd}`);
  const child = await adb.spawnShell(serial, cmd);
  let serverLog = '';
  const appendLog = (label, d) => {
    const text = d.toString('utf8');
    serverLog += text;
    if (serverLog.length > 20000) serverLog = serverLog.slice(-20000);
    log(`[server:${label}] ${text.trimEnd()}`);
  };
  child.stdout.on('data', (d) => appendLog('out', d));
  child.stderr.on('data', (d) => appendLog('err', d));

  let exited = false;
  child.on('close', (code, signal) => {
    exited = true;
    log(`服务端退出 code=${code} signal=${signal}`);
    if (callbacks.onClosed) callbacks.onClosed({ code, signal, log: serverLog });
  });
  child.on('error', () => {
    exited = true;
  });

  let session;
  try {
    session = await connectClient({
      port,
      serial,
      log,
      callbacks,
      isDead: () => exited,
      onStop: async () => {
        try {
          if (!exited) child.kill();
        } catch (_) {}
        await adb.removeForward(serial, port);
      },
    });
  } catch (e) {
    throw new Error(`${e.message}${serverLog ? '\n--- 服务端日志 ---\n' + serverLog.slice(-3000) : ''}`);
  }

  session.child = child;
  session.serverLog = () => serverLog;
  return session;
}

module.exports = { startSession, connectClient, freePort, SOCKET_NAME };
