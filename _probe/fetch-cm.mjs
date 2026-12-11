import https from 'node:https';

function getOnce(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'phonemirror-build' } }, (res) => {
      if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode)); res.resume(); return; }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('timeout')));
  });
}

async function get(path) {
  const urls = [
    'https://raw.githubusercontent.com/Genymobile/scrcpy/master/' + path,
    'https://cdn.jsdelivr.net/gh/Genymobile/scrcpy@master/' + path,
    'https://raw.gitmirror.com/Genymobile/scrcpy/master/' + path,
  ];
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const u of urls) {
      try { return await getOnce(u); } catch (e) { last = e; }
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw last;
}

const cm = await get('server/src/main/java/com/genymobile/scrcpy/control/ControlMessage.java');
console.log(cm);
