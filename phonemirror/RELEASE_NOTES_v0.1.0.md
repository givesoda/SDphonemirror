# PhoneMirror v0.1.0 — Android 投屏与实时操控（MVP）

把 Android 手机画面实时投到 Windows 桌面，并用鼠标键盘直接操控手机。
免安装、无需 root、不写注册表。

## 功能

- **实时画面**：scrcpy-server 推送 H.264 流，渲染层用 WebCodecs 硬解，480×800 手机实测 10–22 fps（静态画面自动降帧是 scrcpy 的正常行为）
- **鼠标操控**：左键点按、拖动、滚轮滚动、右键返回；坐标按「等比缩放 + 黑边」精确映射到设备
- **键盘操控**：方向键/回车/退格/ESC → 手机按键；单字符直接注入，中文经剪贴板同步后粘贴（不再丢字）
- **工具栏**：返回 / 主页 / 多任务 / 音量 ± / 电源 / 旋转 / 通知栏 / 发送文字 / 截图 / 全屏
- **设备管理**：自动发现 adb 设备、下拉切换、一键连接/断开；没装 adb 时可点选 `adb.exe` 并记住
- **无手机也能开**：内置模拟服务端（`PHONEMIRROR_MOCK=1`），用测试信号验证界面与交互

## 使用步骤

1. 手机打开「开发者选项」→ 打开「USB 调试」，用数据线连电脑，在手机上点「允许 USB 调试」；
2. 本压缩包**完整解压**到任意文件夹（不要在压缩包预览窗口里直接双击 exe）；
3. 双击 `PhoneMirror.exe`，等 3–5 秒窗口出现，在顶部下拉框选手机，点「连接」。

电脑需要已安装 adb（Android SDK platform-tools）；没有的话第一次点「连接」会让你选 `adb.exe`。

## 为什么要套一层 PhoneMirror.exe

包里有 `PhoneMirror.exe`（启动器）和 `PhoneMirrorApp.exe`（Electron 主体）。启动器解决两类「双击没反应」：

- 数据目录：程序目录可写就用同目录 `data\`（整个文件夹可拷走），不可写才退回 `%APPDATA%`；
- Chromium 沙箱：若进程以 `0x80000003` / `0xC0000005` 秒退，自动设 `ELECTRON_DISABLE_SANDBOX=1` 重试一次；
- 仍失败会弹窗，并把过程写进同目录 `launcher.log`。

还有两个兜底：`start-compat.cmd`（强制兼容模式）、`start-diagnose.cmd`（前台运行并打印退出码与启动日志）。

## 系统要求

- Windows 10 / 11 x64
- Android 5.0+（本项目在 Android 12 / API 31 上验证）
- 电脑已安装 adb；USB 数据线（本版未做无线连接）

## 校验

```
PhoneMirror-0.1.0-win-x64-portable.zip
size    159717363 bytes (152.3 MB)
sha256  b5ef4fbea41ba5eabd5b624107e291addf9212067fca0f8637718ff351feac64
```

## 已知限制

- 无音频（`audio=false`）
- 静态画面 fps 会掉到 10 左右，属 scrcpy「只变化才编码」的正常行为
- 桌面启动器不跟随旋转：旋转改的是系统 `user_rotation`，部分 ROM 的 Launcher 锁定竖屏
- 「下拉通知栏」在部分 ROM 被系统拦截而无效
- 中文输入依赖剪贴板同步 + 粘贴，需要目标输入框已获得焦点
- 未签名 exe 首次运行可能被 SmartScreen 提示「更多信息 → 仍要运行」
- 仅 Windows 验证；macOS / Linux 未测
