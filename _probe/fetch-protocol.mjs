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

const doc = await get('https://raw.githubusercontent.com/Genymobile/scrcpy/master/doc/develop.md');
const i = doc.indexOf('## Protocol');
console.log('===== develop.md from "## Protocol" =====');
console.log(doc.slice(i, i + 9000));

const cm = await get('https://raw.githubusercontent.com/Genymobile/scrcpy/master/server/src/main/java/com/genymobile/scrcpy/control/ControlMessage.java');
console.log('\n===== ControlMessage.java (types/sizes) =====');
for (const line of cm.split('\n')) {
  if (/static final int|public static .*\(|buffer\.put|data\[/.test(line)) console.log(line.trim());
}
