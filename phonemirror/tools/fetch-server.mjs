// 下载 scrcpy-server（Android 端推流的服务端 jar，无扩展名）
// 用法: node tools/fetch-server.mjs [--force]
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { SERVER_VERSION, SERVER_ASSET, SERVER_URL, VENDOR_DIR } from '../electron/config.js';

const force = process.argv.includes('--force');
const dest = path.join(VENDOR_DIR, SERVER_ASSET);

function download(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('重定向过多'));
    https
      .get(url, { headers: { 'user-agent': 'phonemirror/0.1' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve(download(new URL(res.headers.location, url).toString(), redirects + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} ${url}`));
        }
        const total = Number(res.headers['content-length'] || 0);
        let got = 0;
        const tmp = dest + '.part';
        const out = fs.createWriteStream(tmp);
        res.on('data', (d) => {
          got += d.length;
          if (total) process.stdout.write(`\r下载中 ${(got / 1024).toFixed(0)} / ${(total / 1024).toFixed(0)} KB`);
        });
        res.pipe(out);
        out.on('finish', () => {
          out.close(() => {
            fs.renameSync(tmp, dest);
            process.stdout.write('\r');
            resolve({ bytes: got });
          });
        });
        res.on('error', reject);
        out.on('error', reject);
      })
      .on('error', reject);
  });
}

if (fs.existsSync(dest) && !force) {
  console.log(`已存在: ${dest} (${fs.statSync(dest).size} B)，如需重新下载加 --force`);
  process.exit(0);
}

fs.mkdirSync(VENDOR_DIR, { recursive: true });
console.log(`下载 scrcpy-server v${SERVER_VERSION} ...`);
try {
  const { bytes } = await download(SERVER_URL);
  console.log(`完成: ${dest} (${bytes} B)`);
} catch (e) {
  console.error('下载失败:', e.message);
  process.exit(1);
}
