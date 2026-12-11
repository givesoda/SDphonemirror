using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;

// PhoneMirror 启动器：
// 1. 正常启动 PhoneMirrorApp.exe（Chromium 沙箱开启）；
// 2. 若默认 userData 目录不可写（受限账户 / 安全软件 / 被重定向的 AppData），
//    自动追加 --user-data-dir 指向可写的本地目录；
// 3. 若进程在 4 秒内以 0x80000003 / 0xC0000005 退出（Chromium 沙箱初始化失败的典型症状），
//    设置 ELECTRON_DISABLE_SANDBOX=1 重试一次。
class Launcher
{
    const int SandboxBreak = unchecked((int)0x80000003);
    const int AccessViolation = unchecked((int)0xC0000005);
    const string AppName = "PhoneMirrorApp.exe";
    const string ProductName = "PhoneMirror";

    [STAThread]
    static int Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string target = Path.Combine(dir, AppName);
        if (!File.Exists(target))
        {
            MessageBox.Show("缺少 " + AppName + "。\n请确认压缩包已完整解压，不要在压缩包里直接运行。",
                ProductName + " 无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }

        ProcessStartInfo psi = new ProcessStartInfo(target);
        psi.WorkingDirectory = dir;
        psi.UseShellExecute = false;

        string extra = BuildExtraArgs(args);
        psi.Arguments = JoinArgs(args) + extra;

        Process p;
        try { p = Process.Start(psi); }
        catch (Exception ex)
        {
            Log("start failed: " + ex.Message);
            MessageBox.Show("启动失败：" + ex.Message, ProductName + " 无法启动",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 3;
        }
        if (p == null) return 3;
        Log("started pid=" + p.Id + " args=" + psi.Arguments);

        if (p.WaitForExit(4000))
        {
            Log("exited code=0x" + p.ExitCode.ToString("X8"));
            return HandleExit(p.ExitCode, psi);
        }
        Log("still running pid=" + p.Id);
        return 0;
    }

    static void Log(string text)
    {
        try
        {
            File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher.log"),
                "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] " + text + Environment.NewLine, Encoding.UTF8);
        }
        catch { }
    }

    // 默认 userData 不可写时补一个 --user-data-dir
    static string BuildExtraArgs(string[] args)
    {
        foreach (string a in args)
            if (a.StartsWith("--user-data-dir", StringComparison.OrdinalIgnoreCase)) return "";

        // 免安装优先：数据放在程序目录下，整个文件夹可整体拷走
        string portable = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data");
        if (CanWrite(portable)) return " --user-data-dir=\"" + portable + "\"";

        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrEmpty(appData)) appData = Environment.GetEnvironmentVariable("APPDATA");
        if (!string.IsNullOrEmpty(appData) && CanWrite(Path.Combine(appData, ProductName))) return "";

        string fallback = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrEmpty(fallback)) fallback = Path.GetTempPath();
        string profile = Path.Combine(fallback, ProductName, "profile");
        return " --user-data-dir=\"" + profile + "\"";
    }

    static bool CanWrite(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            string probe = Path.Combine(dir, ".write-probe");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch { return false; }
    }

    static int HandleExit(int code, ProcessStartInfo psi)
    {
        if (code != SandboxBreak && code != AccessViolation) return code;

        psi.EnvironmentVariables["ELECTRON_DISABLE_SANDBOX"] = "1";
        Log("retry without sandbox");
        Process p2;
        try { p2 = Process.Start(psi); }
        catch (Exception ex)
        {
            MessageBox.Show("启动失败：" + ex.Message, ProductName + " 无法启动",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return code;
        }
        if (p2 == null) return code;
        if (!p2.WaitForExit(4000)) return 0;

        int code2 = p2.ExitCode;
        Log("retry exited code=0x" + code2.ToString("X8"));
        if (code2 != 0)
        {
            MessageBox.Show("启动失败（退出码 0x" + code2.ToString("X8") + "）。\n\n请双击 start-diagnose.cmd 查看详细日志，\n或把本目录下的 launcher.log 发给开发者。",
                ProductName + " 无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        return code2;
    }

    static string JoinArgs(string[] args)
    {
        StringBuilder sb = new StringBuilder();
        foreach (string a in args)
        {
            if (sb.Length > 0) sb.Append(' ');
            if (a.Length == 0 || a.IndexOf(' ') >= 0 || a.IndexOf('"') >= 0)
                sb.Append('"').Append(a.Replace("\"", "\\\"")).Append('"');
            else
                sb.Append(a);
        }
        return sb.ToString();
    }
}
