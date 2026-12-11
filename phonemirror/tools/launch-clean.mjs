// 诊断：模拟资源管理器双击启动（干净环境、无 --no-sandbox / 无 --user-data-dir）
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const exe = process.argv[2];
if (!exe || !fs.existsSync(exe)) {
  console.error('用法: node tools/launch-clean.mjs <exe>');
  process.exit(2);
}

const keep = ['SystemRoot', 'windir', 'SystemDrive', 'TEMP', 'TMP', 'PATH', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'ComSpec', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'HOMEDRIVE', 'HOMEPATH', 'PUBLIC', 'PSModulePath', 'ELECTRON_ENABLE_LOGGING', 'ELECTRON_DISABLE_SANDBOX'];
const env = {};
for (const k of keep) if (process.env[k]) env[k] = process.env[k];

const extraArgs = process.argv.slice(3);

console.log('env keys:', Object.keys(env).length, '| ELECTRON_RUN_AS_NODE present:', 'ELECTRON_RUN_AS_NODE' in env);

const child = spawn(exe, extraArgs, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
let out = '';
child.stdout.on('data', (d) => { out += d; process.stdout.write('[out] ' + d); });
child.stderr.on('data', (d) => { out += d; process.stdout.write('[err] ' + d); });
child.on('exit', (code, signal) => console.log(`\n[exit] code=${code} signal=${signal}`));

setTimeout(() => {
  console.log('[alive]', !child.killed && child.exitCode === null);
  try { child.kill(); } catch (_) {}
  setTimeout(() => process.exit(0), 800);
}, 12000);

