// 冒烟测试：拉起 Electron，自动连接并截图到 .smoke/ 目录
// 用法：
//   node tools/smoke.mjs --mock     模拟信号（不需要手机）
//   node tools/smoke.mjs            真机（需要一台已授权的 USB 调试设备）
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mock = process.argv.includes('--mock');
const packaged = process.argv.includes('--packaged');
// --exe <path>：冒烟任意一个已打包的 exe（比如从 zip 解压出来的）
const exeArgIndex = process.argv.indexOf('--exe');
const exeOverride = exeArgIndex >= 0 ? path.resolve(process.argv[exeArgIndex + 1] || '') : '';
const usePackaged = packaged || Boolean(exeOverride);

const packagedExe =
  exeOverride ||
  (process.platform === 'win32'
    // 用主体 exe（启动器 PhoneMirror.exe 会立刻退出，冒烟拿不到输出）
    ? path.join(root, 'dist', 'PhoneMirror-win32-x64', 'PhoneMirrorApp.exe')
    : path.join(root, 'dist', 'PhoneMirror-linux-x64', 'PhoneMirror'));

const electronBin = usePackaged
  ? packagedExe
  : process.platform === 'win32'
    ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
    : path.join(root, 'node_modules', 'electron', 'dist', 'electron');

if (!fs.existsSync(electronBin)) {
  console.error(`未找到可执行程序: ${electronBin}\n开发态请先 npm install；打包态请先 npm run dist`);
  process.exit(1);
}

const env = { ...process.env, PHONEMIRROR_SMOKE: '1' };
delete env.ELECTRON_RUN_AS_NODE; // 某些 Node/Electron 环境会带这个变量，会让 Electron 退化成本 Node 进程
if (mock) env.PHONEMIRROR_MOCK = '1';
else env.PHONEMIRROR_AUTOCONNECT = '1';

const args = usePackaged
  ? [`--user-data-dir=${path.join(root, '.userdata-packaged')}`, '--no-sandbox']
  : ['.', `--user-data-dir=${path.join(root, '.userdata')}`, '--no-sandbox'];
const child = spawn(electronBin, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });

let out = '';
child.stdout.on('data', (d) => {
  out += d.toString('utf8');
  process.stdout.write(d);
});
child.stderr.on('data', (d) => process.stderr.write(d));

child.on('close', (code) => {
  const ok = /SMOKE_OK/.test(out);
  const kill = /SMOKE_FAIL/.test(out);
  console.log(`\n[smoke] exit=${code} ok=${ok} fail=${kill}`);
  process.exit(ok && !kill ? 0 : 1);
});
