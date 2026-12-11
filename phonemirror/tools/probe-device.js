'use strict';
// 真机连接探测：直接走 adb + scrcpy-server，打印拿到的前几个字节，定位协议/时序问题
const net = require('net');
const fs = require('fs');
const path = require('path');
const { Adb } = require('../electron/adb');
const { SERVER_VERSION, REMOTE_PATH, SERVER_LOCAL_PATH } = require('../electron/config');

const SERIAL = process.argv[2] || '48902660308195';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

(async () => {
  const adb = await Adb.discover();
  console.log('adb:', adb.bin);

  const localSize = fs.statSync(SERVER_LOCAL_PATH).size;
  console.log('local jar size:', localSize);
  await adb.push(SERIAL, SERVER_LOCAL_PATH, REMOTE_PATH);
  console.log('pushed');

  const port = await freePort();
  await adb.forward(SERIAL, port, 'localabstract:scrcpy_00000000');
  console.log('forward port:', port);

  const args = [
    'scid=0',
    'log_level=debug',
    'video_codec=h264',
    'video_bit_rate=4000000',
    'max_size=1280',
    'max_fps=30',
    'audio=false',
    'control=true',
    'tunnel_forward=true',
    'send_device_meta=false',
    'send_dummy_byte=false',
    'send_frame_meta=true',
    'send_stream_meta=true',
    'cleanup=true',
    'power_on=true',
  ].join(' ');
  const cmd = `CLASSPATH=${REMOTE_PATH} app_process / com.genymobile.scrcpy.Server ${SERVER_VERSION} ${args}`;
  console.log('spawn:', cmd);
  const child = await adb.spawnShell(SERIAL, cmd);
  child.stdout.on('data', (d) => console.log('[out]', d.toString('utf8').trimEnd()));
  child.stderr.on('data', (d) => console.log('[err]', d.toString('utf8').trimEnd()));
  child.on('close', (c) => console.log('[child closed]', c));

  // 反复重连：adb forward 在服务端 socket 就绪前会“接受后立刻断开”，
  // 只有存活超过 800ms 的连接才是真的被服务端 accept
  let sock = null;
  let control = null;
  for (let attempt = 1; attempt <= 30 && !sock; attempt++) {
    const s = net.createConnection({ port, host: '127.0.0.1' });
    const outcome = await new Promise((resolve) => {
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(v);
      };
      const timer = setTimeout(() => finish('alive'), 800);
      s.once('close', () => finish('closed'));
      s.once('error', () => finish('closed'));
    });
    if (outcome === 'alive') {
      sock = s;
      console.log(`[try ${attempt}] video socket accepted (still open after 800ms)`);
    } else {
      s.destroy();
      await sleep(400);
    }
  }
  if (!sock) {
    console.log('NO_ACCEPT');
    process.exit(1);
  }
  sock.removeAllListeners('close');
  sock.removeAllListeners('error');

  // 关键假设：服务端要先 accept 到 control socket 才会开始推视频头，所以立刻连第二条
  control = net.createConnection({ port, host: '127.0.0.1' });
  control.on('close', () => console.log('[control closed]'));
  control.on('error', (e) => console.log('[control error]', e.message));
  await sleep(300);
  console.log('[control] connected:', !control.destroyed, 'codecId check ...');

  let bytes = 0;
  let firstAt = 0;
  const startedAt = Date.now();
  sock.on('connect', () => console.log('[connected] tcp ok, waiting for video header ...'));
  sock.on('data', (d) => {
    if (!firstAt) {
      firstAt = Date.now();
      console.log(`[first data] after ${firstAt - startedAt}ms, ${d.length} bytes, hex=${d.subarray(0, 32).toString('hex')}`);
      if (d.length >= 4) console.log('  magic/codec id:', d.subarray(0, 4).toString('latin1'));
      if (d.length >= 16) console.log('  flag:', '0x' + d.readUInt32BE(4).toString(16), 'w,h=', d.readUInt32BE(8), d.readUInt32BE(12));
    }
    bytes += d.length;
  });
  sock.on('close', () => console.log(`[closed] total=${bytes}`));
  sock.on('error', (e) => console.log('[sock error]', e.message));

  const waitFirst = Date.now() + 30000;
  while (!firstAt && Date.now() < waitFirst) await sleep(200);
  if (!firstAt) {
    console.log('NO_DATA within 30s');
  } else {
    const before = bytes;
    await sleep(3000);
    console.log(`[3s later] +${bytes - before} bytes, total=${bytes}`);
  }
  try {
    sock.destroy();
  } catch (_) {}

  try {
    child.kill();
  } catch (_) {}
  await adb.removeForward(SERIAL, port);
  console.log('done');
  process.exit(0);
})().catch((e) => {
  console.error('PROBE_FAIL', e && e.stack ? e.stack : e);
  process.exit(1);
});
