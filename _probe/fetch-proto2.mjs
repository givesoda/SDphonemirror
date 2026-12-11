import https from 'node:https';

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'phonemirror-build' } }, (res) => {
      if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode + ' ' + url)); res.resume(); return; }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('timeout ' + url)));
  });
}

const rel = JSON.parse(await get('https://api.github.com/repos/Genymobile/scrcpy/releases/latest'));
console.log('LATEST TAG:', rel.tag_name, '| published:', rel.published_at);
for (const a of rel.assets) console.log('  asset:', a.name, a.size, a.browser_download_url);

const opt = await get('https://raw.githubusercontent.com/Genymobile/scrcpy/master/server/src/main/java/com/genymobile/scrcpy/Options.java');
console.log('\n===== Options.java: stream/meta flags =====');
for (const line of opt.split('\n')) {
  if (/sendDeviceMeta|sendFrameMeta|sendDummyByte|sendStreamMeta|rawStream|SEND_DEVICE_META|SEND_FRAME_META|SEND_DUMMY_BYTE|SEND_STREAM_META|RAW_STREAM/.test(line)) console.log('  ' + line.trim());
}

const dc = await get('https://raw.githubusercontent.com/Genymobile/scrcpy/master/server/src/main/java/com/genymobile/scrcpy/device/DesktopConnection.java');
console.log('\n===== DesktopConnection.java =====');
const lines = dc.split('\n');
const start = lines.findIndex((l) => /void sendDeviceMeta|open\(/.test(l));
for (let i = Math.max(0, start - 5); i < Math.min(lines.length, start + 90); i++) console.log(String(i + 1).padStart(4) + ': ' + lines[i]);
