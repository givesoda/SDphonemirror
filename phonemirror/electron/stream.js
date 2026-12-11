'use strict';
// 媒体包头（12B，big-endian）：u64 flags，其中 [63]=会话包标记（媒体包为 0）、
// [62]=config（SPS/PPS 等非媒体帧）、[61]=关键帧、[60:0]=pts(µs)；随后 u32 size，再跟裸 Annex-B 数据
// 会话包头（12B）：u32 = [31]=1（会话标记）[0]=resized，随后 u32 width、u32 height

const CODEC_NAMES = new Map([
  [0x68323634, 'h264'],
  [0x68323635, 'h265'],
  [0x00637661, 'av1'],
]);

const MAX_PACKET = 64 * 1024 * 1024;

class VideoStreamParser {
  constructor({ onCodec, onSession, onPacket, onError } = {}) {
    this.onCodec = onCodec || (() => {});
    this.onSession = onSession || (() => {});
    this.onPacket = onPacket || (() => {});
    this.onError = onError || (() => {});
    this.chunks = [];
    this.length = 0;
    this.state = 'codec';
    this.pending = null;
  }

  push(chunk) {
    if (!chunk || chunk.length === 0) return;
    this.chunks.push(chunk);
    this.length += chunk.length;
    try {
      this.drain();
    } catch (e) {
      this.onError(e);
    }
  }

  // 取出 n 字节（不消费）；不足返回 null
  peek(n) {
    if (this.length < n) return null;
    const first = this.chunks[0];
    if (first.length >= n) return first.subarray(0, n);
    const out = Buffer.allocUnsafe(n);
    let off = 0;
    for (const c of this.chunks) {
      const take = Math.min(c.length, n - off);
      c.copy(out, off, 0, take);
      off += take;
      if (off === n) break;
    }
    return out;
  }

  consume(n) {
    const out = Buffer.allocUnsafe(n);
    let off = 0;
    while (off < n) {
      const c = this.chunks[0];
      const take = Math.min(c.length, n - off);
      c.copy(out, off, 0, take);
      off += take;
      if (take === c.length) this.chunks.shift();
      else this.chunks[0] = c.subarray(take);
    }
    this.length -= n;
    return out;
  }

  reset() {
    this.chunks = [];
    this.length = 0;
    this.state = 'codec';
    this.pending = null;
  }

  drain() {
    for (;;) {
      if (this.state === 'codec') {
        const head = this.peek(4);
        if (!head) return;
        const id = head.readUInt32BE(0);
        this.consume(4);
        const name = CODEC_NAMES.get(id) || `0x${id.toString(16)}`;
        this.state = 'session';
        this.onCodec(name, id);
        continue;
      }

      if (this.state === 'session') {
        const head = this.peek(12);
        if (!head) return;
        const flags = head.readUInt32BE(0);
        const width = head.readUInt32BE(4);
        const height = head.readUInt32BE(8);
        this.consume(12);
        this.state = 'header';
        this.onSession({ width, height, resized: (flags & 1) !== 0 });
        continue;
      }

      if (this.state === 'header') {
        const head = this.peek(12);
        if (!head) return;
        if (head[0] & 0x80) {
          // 旋转/尺寸变化时会重新出现会话包头
          const flags = head.readUInt32BE(0);
          const width = head.readUInt32BE(4);
          const height = head.readUInt32BE(8);
          this.consume(12);
          this.onSession({ width, height, resized: (flags & 1) !== 0 });
          continue;
        }
        const ptsFlags = head.readBigUInt64BE(0);
        const size = head.readUInt32BE(8);
        this.consume(12);
        if (size > MAX_PACKET) {
          throw new Error(`媒体包过大: ${size} 字节`);
        }
        this.pending = {
          size,
          pts: Number(ptsFlags & 0x1fffffffffffffffn),
          config: (ptsFlags & (1n << 62n)) !== 0n,
          key: (ptsFlags & (1n << 61n)) !== 0n,
        };
        this.state = 'payload';
        continue;
      }

      if (this.state === 'payload') {
        const { size, pts, config, key } = this.pending;
        if (size === 0) {
          this.pending = null;
          this.state = 'header';
          continue;
        }
        if (this.length < size) return;
        const data = this.consume(size);
        this.pending = null;
        this.state = 'header';
        this.onPacket({ data, pts, config, key });
        continue;
      }

      return;
    }
  }
}

module.exports = { VideoStreamParser, CODEC_NAMES };
