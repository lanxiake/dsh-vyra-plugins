// 鼠标遥测采集（C# 5 语法，供 PowerShell Add-Type 编译）。
//
// 为什么用轮询而不是全局钩子：SetWindowsHookEx 要注入别的进程，杀软会拦、
// 权限不足会静默失败；GetCursorPos + GetAsyncKeyState 每 16ms 读一次，对这
// 个插件需要的精度（1.25x 自动缩放）完全够，而且不碰别人一行代码。
//
// 坐标：一律物理像素、虚拟桌面原点。前提是进程已经做成 Per-Monitor V2
// 感知 —— mouse.ps1 会先加载 Screen.cs（它静态构造里设），再加载本类。
// 输出：每行一个 JSON，全部是 UTF-8 无 BOM；首行是 header。
//
//   {"v":1,"t0Wall":1796341121988,"rect":[x,y,w,h],"hz":60}
//   {"t":0,"cx":0.501,"cy":0.480,"k":"move"}
//   {"t":42,"cx":0.501,"cy":0.480,"k":"down","b":"left"}
//   {"t":98,"cx":0.501,"cy":0.480,"k":"up","b":"left"}
//
// 只在状态变化时写：静止不产生数据，拖拽时每帧一条 move。
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class MouseTracker
{
    private const int VK_LBUTTON = 0x01;
    private const int VK_RBUTTON = 0x02;
    private const int VK_MBUTTON = 0x04;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    private static extern uint GetDoubleClickTime();

    private static Thread worker;
    private static volatile bool running;
    private static string outputPath;
    private static string stopPath;
    private static int rectX, rectY, rectW, rectH;
    private static int pollHz;

    /** 启动后台采集线程。可重复调用：先停掉上一路。 */
    public static string Start(string file, int x, int y, int w, int h, int hz, string stopFile)
    {
        Stop();
        if (string.IsNullOrEmpty(file)) throw new ArgumentException("output file required");
        if (w == 0 || h == 0) throw new ArgumentException("capture rect must be non-empty");
        if (hz < 10) hz = 10;
        if (hz > 240) hz = 240;

        outputPath = file;
        stopPath = stopFile ?? "";
        rectX = x;
        rectY = y;
        rectW = w;
        rectH = h;
        pollHz = hz;
        running = true;

        worker = new Thread(Loop);
        worker.IsBackground = true;
        worker.Start();
        return file;
    }

    /** 停止线程并等待落盘。可重复调用。 */
    public static void Stop()
    {
        Thread thread = worker;
        if (thread == null) return;
        running = false;
        try { thread.Join(3000); } catch { }
        worker = null;
    }

    public static bool IsRunning()
    {
        return worker != null && running;
    }

    private static void Loop()
    {
        long t0 = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long stopwatchBase = t0;
        Dictionary<string, bool> down = new Dictionary<string, bool>();
        down["left"] = false;
        down["right"] = false;
        down["middle"] = false;

        double lastCx = double.NaN;
        double lastCy = double.NaN;
        long lastLeftDownAt = -1;
        double lastLeftDownCx = 0;
        double lastLeftDownCy = 0;
        int doubleClickMs = 350;
        try { uint systemDoubleClick = GetDoubleClickTime(); if (systemDoubleClick > 0 && systemDoubleClick < 1000) doubleClickMs = (int)systemDoubleClick; } catch { }

        StreamWriter writer = null;
        try
        {
            writer = new StreamWriter(outputPath, false, new UTF8Encoding(false)) { AutoFlush = true };
            long t0Wall = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            writer.WriteLine("{\"v\":1,\"t0Wall\":" + t0Wall + ",\"rect\":[" + rectX + "," + rectY + "," + rectW + "," + rectH + "],\"hz\":" + pollHz + "}");
            stopwatchBase = t0Wall;

            int sleepMs = Math.Max(4, 1000 / pollHz);
            while (running)
            {
                if (!string.IsNullOrEmpty(stopPath) && File.Exists(stopPath)) break;

                long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - stopwatchBase;

                POINT point;
                bool hasPoint = GetCursorPos(out point);
                if (hasPoint)
                {
                    double cx = ((double)point.X - rectX) / rectW;
                    double cy = ((double)point.Y - rectY) / rectH;
                    bool moved = double.IsNaN(lastCx)
                        || Math.Abs(cx - lastCx) > 0.0005
                        || Math.Abs(cy - lastCy) > 0.0005
                        || point.X != (int)(lastCx * rectW + rectX)
                        || point.Y != (int)(lastCy * rectH + rectY);
                    if (moved)
                    {
                        writer.WriteLine(Line(nowMs, cx, cy, "move", null, false));
                        lastCx = cx;
                        lastCy = cy;
                    }
                }

                CheckButton(writer, down, "left", VK_LBUTTON, nowMs, point, hasPoint, ref lastLeftDownAt, ref lastLeftDownCx, ref lastLeftDownCy, doubleClickMs);
                CheckButton(writer, down, "right", VK_RBUTTON, nowMs, point, hasPoint, ref lastLeftDownAt, ref lastLeftDownCx, ref lastLeftDownCy, doubleClickMs);
                CheckButton(writer, down, "middle", VK_MBUTTON, nowMs, point, hasPoint, ref lastLeftDownAt, ref lastLeftDownCx, ref lastLeftDownCy, doubleClickMs);

                Thread.Sleep(sleepMs);
            }

            writer.WriteLine("{\"done\":true,\"elapsedMs\":" + (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - stopwatchBase) + "}");
        }
        catch (Exception error)
        {
            try
            {
                if (writer != null) writer.WriteLine("{\"error\":\"" + Escape(error.Message) + "\"}");
            }
            catch { }
        }
        finally
        {
            try { if (writer != null) writer.Flush(); } catch { }
            try { if (writer != null) { writer.Dispose(); writer = null; } } catch { }
            running = false;
        }
    }

    private static void CheckButton(
        StreamWriter writer,
        Dictionary<string, bool> down,
        string name,
        int vk,
        long nowMs,
        POINT point,
        bool hasPoint,
        ref long lastLeftDownAt,
        ref double lastLeftDownCx,
        ref double lastLeftDownCy,
        int doubleClickMs)
    {
        bool isDown;
        try { isDown = (GetAsyncKeyState(vk) & 0x8000) != 0; }
        catch { return; }

        if (isDown == down[name]) return;

        double cx = hasPoint ? ((double)point.X - rectX) / rectW : 0;
        double cy = hasPoint ? ((double)point.Y - rectY) / rectH : 0;

        if (isDown)
        {
            bool isDouble = false;
            if (name == "left")
            {
                bool nearLast = lastLeftDownAt >= 0
                    && nowMs - lastLeftDownAt <= doubleClickMs
                    && Math.Abs(cx - lastLeftDownCx) <= 0.04
                    && Math.Abs(cy - lastLeftDownCy) <= 0.04;
                // 双击是"两次独立的 down"，第二次标 dbl；不吞掉第一次。
                isDouble = nearLast;
                if (!nearLast)
                {
                    lastLeftDownAt = nowMs;
                    lastLeftDownCx = cx;
                    lastLeftDownCy = cy;
                }
            }
            writer.WriteLine(Line(nowMs, cx, cy, "down", name, isDouble));
        }
        else
        {
            writer.WriteLine(Line(nowMs, cx, cy, "up", name, false));
        }
        down[name] = isDown;
    }

    private static string Line(long t, double cx, double cy, string kind, string button, bool dbl)
    {
        StringBuilder builder = new StringBuilder(96);
        builder.Append("{\"t\":").Append(t);
        builder.Append(",\"cx\":").Append(cx.ToString("0.#####", CultureInfo.InvariantCulture));
        builder.Append(",\"cy\":").Append(cy.ToString("0.#####", CultureInfo.InvariantCulture));
        builder.Append(",\"k\":\"").Append(kind).Append('"');
        if (button != null) builder.Append(",\"b\":\"").Append(button).Append('"');
        if (dbl) builder.Append(",\"dbl\":true");
        builder.Append('}');
        return builder.ToString();
    }

    private static string Escape(string text)
    {
        if (text == null) return "";
        return text.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ");
    }
}
