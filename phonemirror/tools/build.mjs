// 打包为免安装（green）Windows 目录：dist/PhoneMirror-win32-x64/PhoneMirror.exe
// 并额外压成 zip，解压即用，不写注册表、不需要管理员权限。
//
// 用法：npm run dist
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const APP_NAME = 'PhoneMirror';
// Electron 主体用 PhoneMirrorApp.exe，外层再套一个 C# 启动器 PhoneMirror.exe：
// 启动器在 Chromium 沙箱初始化失败时自动关沙箱重试，保证"双击就能开"。
const APP_EXE = `${APP_NAME}App`;
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const packagerMod = await import('@electron/packager');
const packager = packagerMod.default || packagerMod.packager || packagerMod;

function fail(msg) {
  console.error(`\n[build] 失败：${msg}`);
  process.exit(1);
}

// ---- 前置检查 ----
const icon = path.join(ROOT, 'build', 'icon.ico');
if (!fs.existsSync(icon)) fail('缺少 build/icon.ico，先运行 node tools/gen-icon.mjs');

const vendorDir = path.join(ROOT, 'vendor');
const serverJar = fs.readdirSync(vendorDir).find((f) => f.startsWith('scrcpy-server-v'));
if (!serverJar) fail('vendor/ 下没有 scrcpy-server，先运行 npm run fetch-server');
console.log(`[build] scrcpy-server: ${serverJar}`);

// 运行时用不到、不该进包的东西
const ignore = [
  /[\\/]node_modules([\\/]|$)/, // 本项目零运行时依赖，Electron 运行时由 packager 单独放进目录
  /[\\/]\.electron-zip([\\/]|$)/,
  /[\\/]\.cache([\\/]|$)/,
  /[\\/]dist([\\/]|$)/,
  /[\\/]\.git([\\/]|$)/,
  /[\\/]\.smoke([\\/]|$)/,
  /[\\/]\.userdata[^\\/]*([\\/]|$)/,
  /[\\/]\.ud-[^\\/]*([\\/]|$)/,
  /[\\/]\.verify-dist([\\/]|$)/,
  /[\\/]\.npm-cache([\\/]|$)/,
  /[\\/]\.cache([\\/]|$)/,
  /[\\/]tools([\\/]|$)/,
  /[\\/]vendor([\\/]|$)/, // 通过 extraResource 单独放进 resources/vendor
  /[\\/]build[\\/]icon-preview\.png$/,
  /\.log$/,
  /\.smoke-[^\\/]*\.txt$/,
  /[\\/]README\.md$/,
  /[\\/]\.gitignore$/,
];

console.log('[build] 开始打包 ...');

// 内网 / 无外网时用本地 Electron 运行时 zip，避免 packager 去 GitHub 下载
const zipDir = path.join(ROOT, '.electron-zip');
let electronZipDir;
if (fs.existsSync(zipDir)) {
  const cached = fs.readdirSync(zipDir).find((f) => /^electron-v.+-win32-x64\.zip$/.test(f));
  if (cached) {
    electronZipDir = zipDir;
    console.log(`[build] 使用本地 Electron 运行时：${cached}`);
  }
}

const appPaths = await packager({
  dir: ROOT,
  out: DIST,
  name: APP_NAME,
  executableName: APP_EXE,
  platform: 'win32',
  arch: 'x64',
  appVersion: version,
  asar: true,
  prune: true,
  overwrite: true,
  icon,
  extraResource: [vendorDir],
  ...(electronZipDir ? { electronZipDir } : {}),
  win32metadata: {
    CompanyName: 'PhoneMirror',
    FileDescription: 'PhoneMirror - Android 手机投屏与实时操控',
    ProductName: 'PhoneMirror',
    OriginalFilename: `${APP_EXE}.exe`,
    'requested-execution-level': 'asInvoker',
  },
  ignore,
});
const appDir = appPaths[0];
if (!appDir) fail('packager 没有返回输出目录');
console.log(`[build] 输出目录：${appDir}`);

// ---- 完整性检查 ----
const exe = path.join(appDir, `${APP_EXE}.exe`);
const asarFile = path.join(appDir, 'resources', 'app.asar');
const packedJar = path.join(appDir, 'resources', 'vendor', serverJar);
for (const f of [exe, asarFile, packedJar]) {
  if (!fs.existsSync(f)) fail(`缺少打包产物：${f}`);
}
const kb = (p) => Math.round(fs.statSync(p).size / 1024);
console.log(`[build] exe: ${kb(exe)} KB, app.asar: ${kb(asarFile)} KB, scrcpy-server: ${kb(packedJar)} KB`);

// ---- 编译启动器 PhoneMirror.exe（csc 来自系统自带 .NET Framework） ----
const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
if (!fs.existsSync(csc)) fail('找不到 csc.exe（.NET Framework 4.x），无法编译启动器');
const launcherExe = path.join(appDir, `${APP_NAME}.exe`);
const cscRes = spawnSync(
  csc,
  [
    '/nologo',
    '/target:winexe',
    '/codepage:65001',
    `/win32icon:${icon}`,
    `/out:${launcherExe}`,
    '/r:System.dll',
    '/r:System.Windows.Forms.dll',
    path.join(ROOT, 'tools', 'launcher.cs'),
  ],
  { stdio: 'inherit' },
);
if (cscRes.status !== 0 || !fs.existsSync(launcherExe)) fail('启动器编译失败');
console.log(`[build] 启动器：${launcherExe} (${kb(launcherExe)} KB)`);

// ---- 附带的启动脚本（启动器失效时的兜底方案） ----
const compatCmd = `@echo off
rem 兼容模式：部分机器的 Chromium 沙箱不可用，关掉沙箱后启动
setlocal
set ELECTRON_DISABLE_SANDBOX=1
start "" "%~dp0${APP_EXE}.exe" %*
exit /b 0
`;
const diagCmd = `@echo off
rem 诊断模式：前台运行并显示退出码与启动日志，启动失败时窗口会停住
setlocal
set ELECTRON_DISABLE_SANDBOX=1
echo [PhoneMirror] 诊断模式启动中...
echo 若长时间没有窗口，请截图本窗口内容。
echo.
"%~dp0${APP_EXE}.exe" %*
set CODE=%ERRORLEVEL%
echo.
echo [PhoneMirror] 已退出，退出码 %CODE%
echo ---- 启动日志 %TEMP%\\PhoneMirror-boot.log ----
if exist "%TEMP%\\PhoneMirror-boot.log" type "%TEMP%\\PhoneMirror-boot.log"
echo -----------------------------------------------
pause
`;
fs.writeFileSync(path.join(appDir, 'start-compat.cmd'), compatCmd.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(appDir, 'start-diagnose.cmd'), diagCmd.replace(/\n/g, '\r\n'), 'utf8');
console.log('[build] 已附带 start-compat.cmd / start-diagnose.cmd');

// ---- 包内使用说明 ----
const guide = `PhoneMirror 免安装版 —— 使用步骤

1. 先把整个压缩包完整解压到任意文件夹（不要在压缩包预览窗口里直接双击 exe）。
2. 手机打开「开发者选项」→ 打开「USB 调试」，用数据线连电脑，手机上点「允许 USB 调试」。
3. 双击 PhoneMirror.exe，窗口出现后在下拉框选手机，点「连接」。

常见问题
- 双击后没反应：先等 5 秒（首次启动慢）；仍无窗口请双击 start-diagnose.cmd，
  把弹出的黑色窗口内容截图发给开发者。
- 启动器日志：本目录下 launcher.log；应用启动日志：%TEMP%\\PhoneMirror-boot.log。
- 安全软件 / 受限账户导致 Chromium 沙箱秒退时，启动器会自动关沙箱重试；
  也可以直接双击 start-compat.cmd。
- 配置与缓存放在本目录 data 文件夹，整个文件夹可以整体拷到别的电脑继续用。
- 没装 adb：第一次点「连接」会让你选 adb.exe（也可设置环境变量 PHONEMIRROR_ADB）。

依赖：Windows 10/11 x64，电脑上需有 adb（Android SDK platform-tools）。
`;
fs.writeFileSync(path.join(appDir, '开始使用.txt'), guide.replace(/\n/g, '\r\n'), 'utf8');
console.log('[build] 已写入 开始使用.txt');


// ---- 压缩成 zip ----
const zip = path.join(DIST, `${APP_NAME}-${version}-win-x64-portable.zip`);
if (fs.existsSync(zip)) fs.unlinkSync(zip);
const ps = spawnSync(
  'powershell',
  ['-NoProfile', '-Command', `Compress-Archive -Path '${appDir}' -DestinationPath '${zip}' -CompressionLevel Optimal`],
  { stdio: 'inherit' },
);
if (ps.status !== 0) {
  console.warn('[build] zip 失败，可手动压缩目录使用');
} else {
  console.log(`[build] zip：${zip} (${Math.round(fs.statSync(zip).size / 1024 / 1024)} MB)`);
}

console.log(`\n[build] 完成。免安装使用：双击 ${launcherExe}`);
console.log('[build] 分发：把 zip 发给别人，解压后运行 PhoneMirror.exe');
