// 生成应用图标 build/icon.ico（256×256，PNG 内嵌，Windows Vista+ 支持）
// 纯 Node 实现，不引入图像库：手写 PNG 编码 + ICO 容器。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'build');
const SIZE = 256;

const px = new Uint8Array(SIZE * SIZE * 4); // RGBA

function blend(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || a <= 0) return;
  const i = (y * SIZE + x) * 4;
  const sa = a / 255;
  const da = px[i + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  px[i] = Math.round((r * sa + px[i] * da * (1 - sa)) / oa);
  px[i + 1] = Math.round((g * sa + px[i + 1] * da * (1 - sa)) / oa);
  px[i + 2] = Math.round((b * sa + px[i + 2] * da * (1 - sa)) / oa);
  px[i + 3] = Math.round(oa * 255);
}

function roundRect(x0, y0, x1, y1, radius, fn) {
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      const cx = Math.min(Math.max(x, x0 + radius), x1 - radius);
      const cy = Math.min(Math.max(y, y0 + radius), y1 - radius);
      const d = Math.hypot(x - cx, y - cy);
      const cover = Math.min(Math.max(radius - d + 0.5, 0), 1);
      if (cover > 0) fn(x, y, cover);
    }
  }
}

// 背景：圆角方形，竖向渐变
roundRect(8, 8, 248, 248, 54, (x, y, cover) => {
  const t = (y - 8) / 240;
  const r = Math.round(59 + (37 - 59) * t);
  const g = Math.round(130 + (99 - 130) * t);
  const b = Math.round(246 + (235 - 246) * t);
  blend(x, y, r, g, b, cover * 255);
});

// 手机机身
roundRect(86, 44, 170, 212, 18, (x, y, cover) => blend(x, y, 248, 250, 252, cover * 255));
// 屏幕
roundRect(96, 66, 160, 190, 6, (x, y, cover) => blend(x, y, 15, 23, 42, cover * 255));
// 听筒
roundRect(114, 54, 142, 60, 3, (x, y, cover) => blend(x, y, 203, 213, 225, cover * 255));
// 屏幕里的「投屏」示意：一条高亮光带
roundRect(104, 80, 152, 116, 6, (x, y, cover) => blend(x, y, 56, 189, 248, cover * 0.85 * 255));
roundRect(104, 126, 152, 146, 6, (x, y, cover) => blend(x, y, 56, 189, 248, cover * 0.45 * 255));
roundRect(104, 154, 132, 172, 6, (x, y, cover) => blend(x, y, 56, 189, 248, cover * 0.3 * 255));
// 底部导航条
roundRect(110, 200, 146, 205, 3, (x, y, cover) => blend(x, y, 148, 163, 184, cover * 255));

// ---- PNG 编码 ----
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter: none
  Buffer.from(px.buffer, y * SIZE * 4, SIZE * 4).copy(raw, y * (SIZE * 4 + 1) + 1);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

// ---- ICO 容器（单张 256×256 PNG）----
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
const entry = Buffer.alloc(16);
entry[0] = 0; // 256
entry[1] = 0; // 256
entry[2] = 0; // palette
entry[3] = 0;
entry.writeUInt16LE(1, 4); // planes
entry.writeUInt16LE(32, 6); // bpp
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12); // offset

fs.mkdirSync(OUT_DIR, { recursive: true });
const icoPath = path.join(OUT_DIR, 'icon.ico');
fs.writeFileSync(icoPath, Buffer.concat([header, entry, png]));
console.log(`icon: ${icoPath} (${png.length + 22} bytes)`);
