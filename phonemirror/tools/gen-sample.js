'use strict';
// 用 Chromium 自带编码器生成一段 H.264(Annex-B) 样片，供无真机时模拟推流
// 运行: electron tools/gen-sample.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'vendor', 'sample.h264.json');
const W = 720;
const H = 1280;
const FPS = 30;
const FRAMES = 60;

const PAGE_SCRIPT = `
(async () => {
  const W = ${W}, H = ${H}, FPS = ${FPS}, N = ${FRAMES};
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');

  function draw(i) {
    const t = i / FPS;
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'hsl(' + ((t * 60) % 360) + ', 70%, 22%)');
    g.addColorStop(1, 'hsl(' + ((t * 60 + 120) % 360) + ', 70%, 12%)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 网格
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    for (let x = 0; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

    // 移动圆
    const cx = W / 2 + Math.sin(t * 2) * (W / 3);
    const cy = H / 2 + Math.cos(t * 2) * (H / 4);
    const rg = ctx.createRadialGradient(cx, cy, 8, cx, cy, 150);
    rg.addColorStop(0, 'rgba(120,200,255,0.95)');
    rg.addColorStop(1, 'rgba(120,200,255,0)');
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(cx, cy, 150, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.font = 'bold 64px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PhoneMirror 测试信号', W / 2, H / 2 - 40);
    ctx.font = 'bold 120px monospace';
    ctx.fillText(String(i).padStart(2, '0'), W / 2, H / 2 + 120);
    ctx.font = '36px monospace';
    ctx.fillText(t.toFixed(2) + 's', W / 2, H / 2 + 200);
  }

  const configs = ['avc1.42E01F', 'avc1.4D401F', 'avc1.64001F'];
  let codec = null;
  for (const c of configs) {
    try {
      const s = await VideoEncoder.isConfigSupported({ codec: c, width: W, height: H, bitrate: 2000000, framerate: FPS });
      if (s.supported) { codec = c; break; }
    } catch (e) {}
  }
  if (!codec) throw new Error('当前环境不支持 H.264 编码');

  const chunks = [];
  let description = null;
  let error = null;

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      let b64 = '';
      for (let i = 0; i < buf.length; i += 0x8000) {
        b64 += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      }
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !description) {
        const d = new Uint8Array(meta.decoderConfig.description);
        let db64 = '';
        for (let i = 0; i < d.length; i += 0x8000) {
          db64 += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
        }
        description = btoa(db64);
      }
      chunks.push({ key: chunk.type === 'key', data: btoa(b64) });
    },
    error: (e) => { error = String(e); },
  });

  encoder.configure({ codec, width: W, height: H, bitrate: 2000000, framerate: FPS, avc: { format: 'annexb' }, latencyMode: 'quality' });

  for (let i = 0; i < N; i++) {
    draw(i);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    encoder.encode(frame, { keyFrame: i % 30 === 0 });
    frame.close();
    await new Promise((r) => setTimeout(r, 8));
  }
  await encoder.flush();
  encoder.close();
  if (error) throw new Error(error);
  return { codec, width: W, height: H, fps: FPS, description, chunks };
})()
`;

app.commandLine.appendSwitch('disable-gpu-sandbox');

app.whenReady().then(async () => {
  const blank = path.join(__dirname, '.blank.html');
  fs.writeFileSync(blank, '<!doctype html><meta charset="utf-8"><title>blank</title>');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: false, backgroundThrottling: false },
  });
  await win.loadFile(blank);
  try {
    const result = await win.webContents.executeJavaScript(PAGE_SCRIPT, true);
    const payload = {
      codec: result.codec,
      width: result.width,
      height: result.height,
      fps: result.fps,
      description: result.description,
      chunks: result.chunks,
    };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(payload));
    console.log(`GEN_OK ${OUT} codec=${result.codec} chunks=${result.chunks.length} bytes=${fs.statSync(OUT).size}`);
  } catch (e) {
    console.error('GEN_FAIL ' + (e && e.message ? e.message : e));
  }
  app.quit();
});
