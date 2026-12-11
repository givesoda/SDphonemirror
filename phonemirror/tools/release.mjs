// 发布到 GitHub Releases：创建 release + 上传附件
// 用法：
//   node tools/release.mjs --check            # 校验 token 与仓库可达
//   node tools/release.mjs --create           # 创建/复用 release 并上传附件
// token 来源：环境变量 GITHUB_TOKEN，或仓库根目录上一级的 .gh-token 文件
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'givesoda/SDphonemirror';
const TAG = 'v0.1.0';
const TITLE = 'PhoneMirror v0.1.0 — Android 投屏与实时操控（MVP）';
const NOTES = path.join(ROOT, 'RELEASE_NOTES_v0.1.0.md');
const ASSETS = [
  path.join(ROOT, 'dist', 'PhoneMirror-0.1.0-win-x64-portable.zip'),
  path.join(ROOT, 'dist', 'PhoneMirror-0.1.0-win-x64-portable.zip.sha256'),
];

function cleanToken(s) {
  // 兼容用户把占位符的尖括号一起复制进来的情况
  return s
    .trim()
    .replace(/^[<"'`\s]+/, '')
    .replace(/[>"'`\s]+$/, '');
}

function readToken() {
  if (process.env.GITHUB_TOKEN) return cleanToken(process.env.GITHUB_TOKEN);
  const candidates = [path.join(ROOT, '..', '.gh-token'), path.join(ROOT, '.gh-token')];
  for (const p of candidates) {
    if (fs.existsSync(p)) return cleanToken(fs.readFileSync(p, 'utf8'));
  }
  throw new Error('没找到 token（环境变量 GITHUB_TOKEN 或 .gh-token 文件）');
}

const TOKEN = readToken();

function request(method, { host = 'api.github.com', path: urlPath, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        method,
        host,
        path: urlPath,
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'PhoneMirror-release-script',
          'X-GitHub-Api-Version': '2022-11-28',
          ...headers,
        },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => {
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch (_) {}
          resolve({ status: res.statusCode, json, text });
        });
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function uploadAsset(uploadUrl, file) {
  const name = path.basename(file);
  const size = fs.statSync(file).size;
  const url = uploadUrl.replace('{?name,label}', `?name=${encodeURIComponent(name)}`);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        method: 'POST',
        host: 'uploads.github.com',
        path: url,
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'PhoneMirror-release-script',
          'Content-Type': 'application/octet-stream',
          'Content-Length': size,
        },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {}
          resolve({ status: res.statusCode, json, text });
        });
      },
    );
    req.on('error', reject);
    let sent = 0;
    const rs = fs.createReadStream(file);
    rs.on('data', (chunk) => {
      sent += chunk.length;
      if (sent % (10 * 1024 * 1024) < chunk.length) {
        console.log(`  上传 ${name}: ${Math.round((sent / size) * 100)}% (${(sent / 1048576).toFixed(1)}/${(size / 1048576).toFixed(1)} MB)`);
      }
    });
    rs.on('error', reject);
    rs.pipe(req);
  });
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--check') {
    const me = await request('GET', { path: '/user' });
    console.log(`token 校验: HTTP ${me.status} login=${me.json?.login || '(无)'}`);
    const repo = await request('GET', { path: `/repos/${REPO}` });
    console.log(`仓库校验: HTTP ${repo.status} full_name=${repo.json?.full_name || '(无)'} private=${repo.json?.private}`);
    const perm = await request('GET', { path: `/repos/${REPO}/releases/tags/${TAG}` });
    console.log(`现有 release: HTTP ${perm.status}${perm.status === 200 ? ` id=${perm.json.id}` : '（尚未创建）'}`);
    return;
  }

  if (mode !== '--create') {
    console.log('用法：node tools/release.mjs --check | --create');
    return;
  }

  let release = null;
  const existing = await request('GET', { path: `/repos/${REPO}/releases/tags/${TAG}` });
  if (existing.status === 200) {
    release = existing.json;
    console.log(`复用已有 release id=${release.id}`);
  } else {
    const body = fs.readFileSync(NOTES, 'utf8');
    const created = await request('POST', {
      path: `/repos/${REPO}/releases`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag_name: TAG, name: TITLE, body, draft: false, prerelease: false }),
    });
    if (created.status !== 201) {
      console.error(`创建 release 失败: HTTP ${created.status}\n${created.text}`);
      process.exit(1);
    }
    release = created.json;
    console.log(`已创建 release id=${release.id} url=${release.html_url}`);
  }

  const present = new Set((release.assets || []).map((a) => a.name));
  for (const file of ASSETS) {
    const name = path.basename(file);
    if (!fs.existsSync(file)) {
      console.error(`缺少附件: ${file}`);
      continue;
    }
    if (present.has(name)) {
      console.log(`跳过已存在附件 ${name}`);
      continue;
    }
    console.log(`上传 ${name} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB) ...`);
    const res = await uploadAsset(release.upload_url, file);
    if (res.status === 201) {
      console.log(`  ✓ ${name} → ${res.json.browser_download_url} (${res.json.size} bytes)`);
    } else {
      console.error(`  ✗ ${name}: HTTP ${res.status}\n${res.text.slice(0, 500)}`);
    }
  }

  const final = await request('GET', { path: `/repos/${REPO}/releases/tags/${TAG}` });
  if (final.status === 200) {
    console.log(`\nRelease: ${final.json.html_url}`);
    for (const a of final.json.assets) console.log(`  - ${a.name}  ${(a.size / 1048576).toFixed(1)} MB`);
  }
}

main().catch((e) => {
  console.error('失败:', e && e.message);
  process.exit(1);
});
