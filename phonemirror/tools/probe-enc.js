'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const BLANK = path.join(__dirname, '..', 'tools', '.blank.html');
fs.writeFileSync(BLANK, '<!doctype html><meta charset="utf-8"><title>blank</title>');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await win.loadFile(BLANK);
  const out = await win.webContents.executeJavaScript(`(async () => {
    const r = { secure: isSecureContext, hasEnc: typeof VideoEncoder, hasDec: typeof VideoDecoder, res: [] };
    for (const c of ['avc1.42001E','avc1.42E01F','avc1.4D401F','avc1.64001F','avc1.42E01E','vp8','vp09.00.10.08']) {
      for (const fmt of ['annexb','avc']) {
        try {
          const s = await VideoEncoder.isConfigSupported({ codec: c, width: 720, height: 1280, bitrate: 2000000, framerate: 30, avc: { format: fmt } });
          r.res.push(c + ' ' + fmt + ' => ' + s.supported);
        } catch (e) { r.res.push(c + ' ' + fmt + ' => ERR ' + e.name + ' ' + e.message); }
      }
    }
    return r;
  })()`, true);
  console.log(JSON.stringify(out, null, 2));
  app.quit();
});
