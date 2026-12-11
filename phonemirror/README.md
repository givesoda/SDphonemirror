# PhoneMirror

把 Android 手机的**实时画面**投到 Windows 桌面，并用鼠标键盘**实时操控**手机。
自研 Electron 客户端，复用官方 [scrcpy](https://github.com/Genymobile/scrcpy) 的 `scrcpy-server`
（Apache-2.0，运行时推送到手机 `/data/local/tmp`，无需 root）。

> 当前版本：MVP（v0.1.0）。已在真机 `DIGIT INFINITY / Android 12 / 480x800` 上验证投屏、触摸、按键、旋转。

## 功能

- **实时投屏**：H.264 硬件解码（WebCodecs），480p ~ 1080p 可选，30 / 60 fps
- **鼠标操控**：单击 = 点击、拖动 = 滑动、滚轮 = 滚动
- **快捷键**：Esc 返回、Home 主页、多任务、音量 ±、电源
- **文字输入**：英文直接注入；中文走「手机剪贴板 + 粘贴」，可输入任意字符
- **工具栏**：旋转屏幕、下拉通知栏、截图保存到 `Pictures/PhoneMirror`、全屏
- **自动重连**：设备掉线提示、重插后自动刷新设备列表

## 环境要求

| 依赖 | 说明 |
| --- | --- |
| Windows 10/11 | 已测 Windows 11 22631 |
| Node.js ≥ 20 | 已测 v26 |
| Android SDK Platform-Tools | 需要 `adb.exe`；可用环境变量 `PHONEMIRROR_ADB` 指定路径 |
| 手机 | Android 7.0+，打开「开发者选项 → USB 调试」，首次连接点「允许」 |

不依赖 scrcpy 本体、不依赖 Java，**只需要 adb**。

## 快速开始

```powershell
cd G:\bigidea\phonemirror
npm install                 # 首次：装 Electron
npm run fetch-server        # 首次：下载 scrcpy-server（约 700KB，存到 vendor/）
npm start                   # 启动界面
```

界面里：顶部下拉选择设备 → 点「连接」。之后画面出现在中间，底部工具栏可直接操作。

> 首次连接时会自动把 `vendor/scrcpy-server` 推到手机 `/data/local/tmp/`（同一版本只推一次）。

## 免安装版

`npm run dist` 会产出可直接双击运行的绿色版：

```
dist/
├─ PhoneMirror-win32-x64/
│  ├─ PhoneMirror.exe        # 双击这个（启动器）
│  ├─ PhoneMirrorApp.exe     # Electron 主体，由启动器拉起
│  ├─ start-compat.cmd       # 兜底：强制关沙箱启动
│  ├─ start-diagnose.cmd     # 排查用：前台运行并打印退出码与启动日志
│  ├─ 开始使用.txt
│  ├─ data/                  # 首次运行后生成：便携配置与缓存
│  └─ resources/vendor/      # scrcpy-server（自动推送到手机）
└─ PhoneMirror-0.1.0-win-x64-portable.zip  # 152 MB，整个目录打成的分发包
```

把 zip 发给别人，**先完整解压**，再双击 `PhoneMirror.exe`（机器上需要已装 adb，见下）。
不要在压缩包预览窗口里直接双击 exe，那样解压不出来会启动失败。

- `PhoneMirror.exe` 是 C# 启动器（`tools/launcher.cs`，用系统自带 csc 编译），做三件事：
  1. 数据目录便携化——程序目录可写时用 `data/`，否则退回 `%APPDATA%\PhoneMirror`；
  2. 若 Chromium 沙箱初始化失败（进程以 `0x80000003`/`0xC0000005` 秒退），自动设 `ELECTRON_DISABLE_SANDBOX=1` 重试一次；
  3. 仍失败时弹窗提示，并把过程写到程序目录的 `launcher.log`。
- 应用图标在 `build/icon.ico`，由 `npm run icon` 用纯 Node 生成（改配色改 `tools/gen-icon.mjs`）
- 用户配置写在数据目录的 `settings.json`（目前只存手动指定的 adb 路径）
- 若机器上没装 adb：首次点「连接」会弹窗让你选 `adb.exe`，选一次就记住；也可设 `PHONEMIRROR_ADB`
- 未签名的 exe 首次运行可能被 SmartScreen 提示「更多信息 → 仍要运行」，属正常现象
- 启动日志：`%TEMP%\PhoneMirror-boot.log`（应用内记录）、`launcher.log`（启动器记录）

## 目录结构

```
phonemirror/
├─ app/                    # 渲染进程（界面）
│  ├─ index.html / styles.css
│  └─ renderer.js          # 解码（WebCodecs）、鼠标→触摸映射、工具栏、日志
├─ electron/               # 主进程
│  ├─ main.js              # 窗口、IPC、会话生命周期、截图
│  ├─ adb.js               # adb 发现与封装（devices/push/forward/spawn shell）
│  ├─ server.js            # 推 jar、adb forward、起 scrcpy-server、建 video/control socket
│  ├─ stream.js            # 视频流解析（codec id / session / 帧头 / Annex-B）
│  ├─ control.js           # 控制消息编码（scrcpy 5.x 协议）
│  └─ mock.js              # 假服务端，无手机时给界面喂测试信号
├─ tools/
│  ├─ fetch-server.mjs      # 下载 scrcpy-server（GitHub/jsDelivr 双源）
│  ├─ gen-icon.mjs          # 生成 build/icon.ico（纯 Node，无图像库）
│  ├─ gen-sample.js         # 生成测试用 H.264 样本（测试信号片）
│  ├─ probe-device.js       # 真机协议探针（验证握手/首包时序）
│  ├─ build.mjs             # 打包免安装目录 + zip（npm run dist）
│  ├─ launcher.cs           # 双击启动器源码（打包时用 csc 编成 PhoneMirror.exe）
│  └─ smoke.mjs             # 冒烟测试入口（--mock / --packaged）
├─ build/                  # 打包资源（icon.ico）
├─ dist/                   # 打包产物（git 忽略）
└─ vendor/                 # scrcpy-server（fetch-server 下载）
```

## 协议要点（自己实现客户端时最容易踩的坑）

1. **握手顺序**：`adb forward tcp:PORT localabstract:scrcpy_00000000` 后启动
   `app_process / com.genymobile.scrcpy.Server 5.0.1 scid=0 ...`。
   服务端**先 accept 视频、再 accept 控制**，两条都连上后才开始推视频头；
   `adb forward` 在服务端就绪前会「连上即断」，必须重试到拿到首包。
2. **视频流**：`u32 codec id`（`0x68323634` = h264）→ 若干 12 字节 session 包
   （`u32 [63]=1|resized` + `u32 width` + `u32 height`）→ 媒体包
   （`u64 flags + u32 size` + 裸 Annex-B 数据）。
   标志位：`[63]=session`、`[62]=config`、`[61]=keyframe`、`[60:0]=pts(µs)`。
3. **别丢首帧**：scrcpy 只在画面变化时推帧，首次关键帧丢一次，静态画面可能永远黑屏。
   配置包（SPS/PPS）要无条件缓存，关键帧到达时再 `configure()` 解码器。
4. **控制消息**（大端）：keycode 的 `action` 是 **1 字节**（不是 4 字节），
   后面才是 `keycode/repeat/metaState` 各 4 字节；touch 用 `pointerId=-1` 表示鼠标。

## 验证与调试

```powershell
npm run smoke:mock            # 无手机，模拟信号跑通解码+输入链路，截图到 .smoke/mock.png
npm run smoke                 # 真机连接 + 截图到 .smoke/device.png
node tools/smoke.mjs --packaged         # 用 dist/ 里的打包版做真机冒烟
node tools/smoke.mjs --packaged --mock  # 用打包版跑模拟信号
```

环境变量：

- `PHONEMIRROR_DEBUG=1`：主进程打印每帧标志位、控制消息长度等诊断日志
- `PHONEMIRROR_MOCK=1`：用假服务端（无 adb / 无手机也能开界面）
- `PHONEMIRROR_ADB`：自定义 adb 路径
- `PHONEMIRROR_SMOKE=1`：冒烟模式（自动连接、截图后退出）

## 打包

```powershell
npm run icon    # 生成 build/icon.ico（首次或改图标后）
npm run dist    # 产出 dist/PhoneMirror-win32-x64/ 与 zip
```

打包用 `@electron/packager`：`asar` 打包、`vendor/` 通过 `extraResource` 放到 `resources/vendor`
（这样 adb 能读到真实的 jar 文件，而不是 asar 内的虚拟路径），`node_modules` 不进入包体
（本项目零运行时依赖，Electron 运行时由 packager 单独提供）。

打完主体后，`build.mjs` 再用系统自带的 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`
把 `tools/launcher.cs` 编成 `PhoneMirror.exe`（需要 .NET Framework 4.x，Win10/11 自带）。
所以包里有两个 exe：外层启动器 `PhoneMirror.exe` + 主体 `PhoneMirrorApp.exe`。

若目标机器无法访问 GitHub，可先把已安装的 Electron 运行时压成
`.electron-zip/electron-v<版本>-win32-x64.zip`，`build.mjs` 会自动优先使用它。

## 已知限制（MVP 范围内可接受）

- **无音频**（`audio=false`）：MVP 先做画面与操控，音频需要额外的 AAC 解码链路
- 静态画面 fps 会掉到 10 左右，这是 scrcpy「只变化才编码」的正常行为，不是卡顿
- 桌面启动器不跟随旋转：旋转指令改的是系统 `user_rotation`（已验证生效），
  但很多 ROM 的 Launcher 自身锁定竖屏，看起来像没转
- 「下拉通知栏」在部分 ROM 上无效（scrcpy 通过反射调用 `StatusBarManager`，可能被系统拦截）
- 中文输入依赖手机端剪贴板同步 + 粘贴，需要目标输入框已经获得焦点
- 仅 Windows 打包验证；macOS / Linux 未测

## 后续路线

1. 音频转发（AAC → WebCodecs AudioDecoder）
2. 无线连接（adb pair / adb connect + 二维码）
3. 多设备同屏、录制（mp4）
4. 打包成免安装 exe（`@electron/packager` 已在 devDependencies）

## 许可

本项目代码 MIT。运行时下载的 `scrcpy-server` 属于 [Genymobile/scrcpy](https://github.com/Genymobile/scrcpy)，遵循 Apache-2.0。
