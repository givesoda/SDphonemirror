'use strict';
// 本地“假手机”端：按 scrcpy 协议在 127.0.0.1 上模拟推送 H.264 画面 + 接收控制指令
// 仅用于无真机时验证客户端整条链路（无 adb、无 Android）
const net = require('net');
const fs = require('fs');
const path = require('path');
const { connectClient } = require('./server');
const { VENDOR_DIR } = require('./config');

// 打包后 vendor 在 resources/vendor，开发态在项目根目录
const SAMPLE_PATH = path.join(VENDOR_DIR, 'sample.h264.json');
const CONTROL_SIZES = { 0: 14, 2: 32, 3: 21, 4: 2, 5: 1, 6: 1, 7: 1, 8: 2, 10: 2, 11: 1, 15: 1, 16: 1, 17: 1 };
const TYPE_NAME = {
  0: 'KEYCODE',
  1: 'TEXT',
  2: 'TOUCH',
  3: 'SCROLL',
  4: 'BACK_OR_SCREEN_ON',
  5: 'EXPAND_NOTIFICATION',
  6: 'EXPAND_SETTINGS',
  7: 'COLLAPSE',
  8: 'GET_CLIPBOARD',
  9: 'SET_CLIPBOARD',
  10: 'SET_DISPLAY_POWER',
  11: 'ROTATE',
  15: 'OPEN_HARD_KEYBOARD_SETTINGS',
  16: 'START_APP',
  17: 'RESET_VIDEO',
};

function splitConfig(buf) {
  // 把 SPS(7)/PPS(8) 拆出来作为独立的 config 包，其余作为关键帧数据
  const nals = [];
  let i = 0;
  while (i + 4 < buf.length) {
    if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
      const scLen = buf[i + 2] === 1 ? 3 : 4;
      const start = i + scLen;
      let j = start;
      while (j + 3 < buf.length) {
        if (buf[j] === 0 && buf[j + 1] === 0 && (buf[j + 2] === 1 || (buf[j + 2] === 0 && buf[j + 3] === 1))) break;
        j++;
      }
      const end = j + 3 < buf.length ? j : buf.length;
      nals.push({ start: i, end, type: buf[start] & 0x1f });
      i = end;
    } else {
      i++;
    }
  }
  const cfg = [];
  const rest = [];
  for (const n of nals) {
    (n.type === 7 || n.type === 8 ? cfg : rest).push(buf.subarray(n.start, n.end));
  }
  return { config: Buffer.concat(cfg), frame: Buffer.concat(rest) };
}

function mediaHeader({ pts, key, config, size }) {
  const flags = (config ? 1n << 62n : 0n) | (key ? 1n << 61n : 0n) | (BigInt(pts) & 0x1fffffffffffffffn);
  const b = Buffer.alloc(12);
  b.writeBigUInt64BE(flags, 0);
  b.writeUInt32BE(size, 8);
  return b;
}

function sessionPacket(width, height) {
  const b = Buffer.alloc(12);
  b.writeUInt32BE(0x80000000, 0);
  b.writeUInt32BE(width, 4);
  b.writeUInt32BE(height, 8);
  return b;
}

class ControlDecoder {
  constructor(onMessage) {
    this.buf = Buffer.alloc(0);
    this.onMessage = onMessage;
  }

  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      if (this.buf.length < 1) return;
      const type = this.buf[0];
      let size = CONTROL_SIZES[type];
      if (type === 1) {
        if (this.buf.length < 5) return;
        size = 5 + this.buf.readUInt32BE(1);
      } else if (type === 9) {
        if (this.buf.length < 14) return;
        size = 14 + this.buf.readUInt32BE(10);
      }
      if (size === undefined) {
        this.onMessage(`[mock] 未知控制消息 type=${type}，丢弃缓冲区`);
        this.buf = Buffer.alloc(0);
        return;
      }
      if (this.buf.length < size) return;
      const msg = this.buf.subarray(0, size);
      this.buf = this.buf.subarray(size);
      this.onMessage(this.describe(type, msg));
    }
  }

  describe(type, msg) {
    const name = TYPE_NAME[type] || `TYPE_${type}`;
    switch (type) {
      case 0:
        return `[mock] ${name} action=${msg[1]} keycode=${msg.readUInt32BE(2)} meta=${msg.readUInt32BE(10)}`;
      case 1:
        return `[mock] ${name} "${msg.subarray(5).toString('utf8')}"`;
      case 2:
        return `[mock] ${name} action=${msg[1]} id=${msg.readBigUInt64BE(2)} x=${msg.readUInt32BE(10)} y=${msg.readUInt32BE(14)} w=${msg.readUInt16BE(18)} h=${msg.readUInt16BE(20)} btn=${msg.readUInt32BE(24)}/${msg.readUInt32BE(28)}`;
      case 3:
        return `[mock] ${name} x=${msg.readUInt32BE(1)} y=${msg.readUInt32BE(5)} h=${msg.readUInt16BE(13)} v=${msg.readUInt16BE(15)}`;
      case 9:
        return `[mock] ${name} paste=${msg[9]} "${msg.subarray(14).toString('utf8')}"`;
      case 10:
        return `[mock] ${name} on=${msg[1]}`;
      default:
        return `[mock] ${name}`;
    }
  }
}

async function startMockSession({ callbacks = {}, log = () => {}, fps = 30 } = {}) {
  if (!fs.existsSync(SAMPLE_PATH)) {
    throw new Error('缺少测试样片 vendor/sample.h264.json，请先运行 npm run sample');
  }
  const sample = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8'));
  const chunks = sample.chunks.map((c) => ({ key: c.key, data: Buffer.from(c.data, 'base64') }));
  const firstKey = chunks.find((c) => c.key);
  const { config, frame } = splitConfig(firstKey.data);
  const width = sample.width;
  const height = sample.height;
  const frameDuration = Math.round(1e6 / fps);

  const state = { video: null, control: null, timer: 0, index: 0, pts: 0, stopped: false };

  const server = net.createServer((sock) => {
    sock.setNoDelay(true);
    if (!state.video) {
      state.video = sock;
      log(`[mock] 视频连接已建立 (${width}x${height} @${fps}fps)`);

      const codecId = Buffer.alloc(4);
      codecId.writeUInt32BE(0x68323634, 0); // "h264"
      sock.write(codecId);
      sock.write(sessionPacket(width, height));
      if (config.length) {
        sock.write(mediaHeader({ pts: 0, key: false, config: true, size: config.length }));
        sock.write(config);
      }

      const sendNext = () => {
        if (!state.video.destroyed) {
          const idx = state.index % chunks.length;
          const chunk = chunks[idx];
          let payload = chunk.data;
          if (idx === 0 && frame.length) payload = frame;
          const header = mediaHeader({ pts: state.pts, key: chunk.key, config: false, size: payload.length });
          state.pts += frameDuration;
          state.index++;
          try {
            sock.write(Buffer.concat([header, payload]));
          } catch (_) {}
        }
      };
      state.timer = setInterval(sendNext, 1000 / fps);
      sock.on('close', () => {
        clearInterval(state.timer);
        log('[mock] 视频连接关闭');
      });
      sock.on('error', () => {});
      return;
    }

    if (!state.control) {
      state.control = sock;
      log('[mock] 控制连接已建立');
      const decoder = new ControlDecoder((line) => log(line));
      sock.on('data', (d) => decoder.push(d));
      sock.on('close', () => log('[mock] 控制连接关闭'));
      sock.on('error', () => {});
      return;
    }

    log('[mock] 多余的连接，已忽略');
    sock.destroy();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  log(`[mock] 模拟服务端已监听 127.0.0.1:${port}`);

  let client;
  try {
    client = await connectClient({
      port,
      serial: 'MOCK',
      log,
      callbacks,
      isDead: () => state.stopped,
      onStop: async () => {
        state.stopped = true;
        clearInterval(state.timer);
        for (const s of [state.control, state.video]) {
          try {
            if (s && !s.destroyed) s.destroy();
          } catch (_) {}
        }
        await new Promise((r) => server.close(r));
      },
    });
  } catch (e) {
    state.stopped = true;
    clearInterval(state.timer);
    await new Promise((r) => server.close(r));
    throw e;
  }

  return client;
}

module.exports = { startMockSession };
