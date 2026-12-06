// wgcrec — capture a frame sequence of ONE window via Windows.Graphics.Capture.
//
// Why a separate process rather than a helper the PowerShell loop shells out to:
// each `glasscap <hwnd> out.png` invocation costs ~550 ms (runtime start, D3D11
// device creation, PNG encode), which is two frames per second. The capture
// itself is cheap; the setup is not. Keeping the device and the frame pool alive
// for the whole recording is what makes a real frame rate possible.
//
// The output matches what `frames.ps1` already produces, so the encoder half of
// the pipeline does not change:
//
//   <outDir>/f000000.jpg ...   one JPEG per frame
//   <outDir>/frames.jsonl      {"i":0,"t":0,"file":"f000000.jpg"}
//   <outDir>/meta.json         width, height, sourceWidth, sourceHeight, fps, ...
//   <outDir>/done.json         frames, elapsedMs, error
//
// Usage: wgcrec <hwnd> <outDir> <fps> <quality> <maxEdge> <maxSeconds> <stopFile>
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;
using WinRT;
using WinRT.Interop;

namespace WgcRec;

internal static class Program
{
    [DllImport("d3d11.dll")]
    static extern int D3D11CreateDevice(IntPtr adapter, int driverType, IntPtr software,
        uint flags, IntPtr featureLevels, uint featureLevelCount, uint sdkVersion,
        out IntPtr device, out int featureLevel, out IntPtr context);

    [DllImport("d3d11.dll")]
    static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);

    [DllImport("combase.dll")]
    static extern int RoInitialize(int initType);

    [DllImport("combase.dll", CharSet = CharSet.Unicode)]
    static extern int WindowsCreateString(string src, int length, out IntPtr hstring);

    [DllImport("combase.dll")]
    static extern int WindowsDeleteString(IntPtr hstring);

    [DllImport("combase.dll")]
    static extern int RoGetActivationFactory(IntPtr activatableClassId, ref Guid iid, out IntPtr factory);

    [DllImport("user32.dll")]
    static extern bool IsWindow(IntPtr h);

    [DllImport("user32.dll")]
    static extern bool GetWindowRect(IntPtr h, out RECT rect);

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    // Not projected into .NET: reaching the capture factory from a window handle
    // is only possible through this COM interface.
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWgcItemInterop
    {
        [PreserveSig] int CreateForWindow(IntPtr window, ref Guid iid, out IntPtr result);
        [PreserveSig] int CreateForMonitor(IntPtr monitor, ref Guid iid, out IntPtr result);
    }

    static readonly Guid IID_IDXGIDevice = new Guid("54ec77fa-1377-44e6-8c32-88fd5f44c84c");
    static readonly Guid IID_GraphicsCaptureItem = new Guid("79c3f95b-31f7-4ec2-a464-632ef5d30760");
    static readonly Guid IID_IWgcItemInterop = new Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356");

    [DllImport("user32.dll")]
    static extern IntPtr MonitorFromRect(ref RECT rect, uint flags);

    const uint MONITOR_DEFAULTTONEAREST = 2;

    static int Main(string[] args)
    {
        // Two forms:
        //   wgcrec <hwnd> <outDir> <fps> <quality> <maxEdge> <maxSeconds> <stopFile>
        //   wgcrec region <x> <y> <w> <h> <outDir> <fps> <quality> <maxEdge> <maxSeconds> <stopFile>
        //
        // The second captures the MONITOR that contains the rectangle and crops to
        // it. GDI blits the desktop 1440p in ~39 ms, which caps the whole pipeline
        // under 26 fps; a monitor's composited surface arrives already on the GPU.
        bool monitorMode = args.Length >= 11 && args[0] == "region";
        string outDir;
        int fps, quality, maxEdge, maxSeconds;
        string stopFile;
        Rectangle crop = Rectangle.Empty;
        IntPtr target = IntPtr.Zero;

        if (args.Length > 0 && args[0] == "desktop")
        {
            // The virtual desktop as one item: only possible when every monitor is
            // one rectangle (a single display). Otherwise exit 4 and let GDI stitch.
            if (args.Length < 7)
            {
                Console.Error.WriteLine("usage: wgcrec desktop <outDir> <fps> <quality> <maxEdge> <maxSeconds> <stopFile>");
                return 2;
            }
            outDir = args[1];
            fps = Math.Clamp(ParseInt(args[2], 8), 1, 60);
            quality = Math.Clamp(ParseInt(args[3], 65), 30, 95);
            maxEdge = Math.Max(ParseInt(args[4], 1920), 0);
            maxSeconds = Math.Clamp(ParseInt(args[5], 600), 2, 3600);
            stopFile = args[6];

            int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77);
            int vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
            if (vw <= 0 || vh <= 0)
            {
                Console.Error.WriteLine("virtual desktop is empty");
                return 4;
            }
            int rectX = vx, rectY = vy, rectW = vw, rectH = vh;
            target = ResolveMonitor(rectX, rectY, rectW, rectH, out crop);
            if (target == IntPtr.Zero) return 4;
            monitorMode = true;
        }
        else if (monitorMode)
        {
            outDir = args[5];
            fps = Math.Clamp(ParseInt(args[6], 8), 1, 60);
            quality = Math.Clamp(ParseInt(args[7], 65), 30, 95);
            maxEdge = Math.Max(ParseInt(args[8], 1920), 0);
            maxSeconds = Math.Clamp(ParseInt(args[9], 600), 2, 3600);
            stopFile = args[10];

            int x = ParseInt(args[1], 0), y = ParseInt(args[2], 0);
            int w = ParseInt(args[3], 0), h = ParseInt(args[4], 0);
            if (w <= 0 || h <= 0)
            {
                Console.Error.WriteLine("region must be non-empty");
                return 2;
            }

            RECT probe = new RECT { Left = x, Top = y, Right = x + w, Bottom = y + h };
            target = MonitorFromRect(ref probe, MONITOR_DEFAULTTONEAREST);
            if (target == IntPtr.Zero)
            {
                Console.Error.WriteLine("no monitor contains that rectangle");
                return 4;
            }
            // Crop coordinates are relative to the monitor's top-left corner; the
            // caller only gets here when the region fits inside one monitor.
            MonitorRect(target, out RECT monitor);
            int left = Math.Max(x, monitor.Left);
            int top = Math.Max(y, monitor.Top);
            int right = Math.Min(x + w, monitor.Right);
            int bottom = Math.Min(y + h, monitor.Bottom);
            if (right - left != w || bottom - top != h)
            {
                Console.Error.WriteLine("region spans more than one monitor");
                return 4;
            }
            crop = new Rectangle(left - monitor.Left, top - monitor.Top, w, h);
        }
        else
        {
            if (args.Length < 7)
            {
                Console.Error.WriteLine("usage: wgcrec <hwnd> <outDir> <fps> <quality> <maxEdge> <maxSeconds> <stopFile>");
                Console.Error.WriteLine("       wgcrec region <x> <y> <w> <h> <outDir> <fps> <quality> <maxEdge> <maxSeconds> <stopFile>");
                return 2;
            }
            if (!long.TryParse(args[0], out long hwndValue) || hwndValue == 0)
            {
                Console.Error.WriteLine("hwnd must be a non-zero decimal window handle");
                return 2;
            }
            outDir = args[1];
            fps = Math.Clamp(ParseInt(args[2], 8), 1, 60);
            quality = Math.Clamp(ParseInt(args[3], 65), 30, 95);
            maxEdge = Math.Max(ParseInt(args[4], 1920), 0);
            maxSeconds = Math.Clamp(ParseInt(args[5], 600), 2, 3600);
            stopFile = args[6];

            target = new IntPtr(hwndValue);
            if (!IsWindow(target))
            {
                Console.Error.WriteLine("not a window handle: " + hwndValue);
                return 3;
            }
        }

        Directory.CreateDirectory(outDir);

        try
        {
            return Record(target, monitorMode, crop, outDir, fps, quality, maxEdge, maxSeconds, stopFile);
        }
        catch (Exception ex)
        {
            WriteDone(outDir, 0, 0, ex.Message);
            Console.Error.WriteLine("EX " + ex.ToString());
            return 9;
        }
    }

    [DllImport("user32.dll")]
    static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);

    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int index);

    /// <summary>
    /// The monitor that fully contains the rectangle; returns null-ish (IntPtr.Zero)
    /// when it does not fit inside one monitor. Only then is WGC usable for it.
    /// </summary>
    static IntPtr ResolveMonitor(int x, int y, int w, int h, out Rectangle crop)
    {
        crop = Rectangle.Empty;
        RECT probe = new RECT { Left = x, Top = y, Right = x + w, Bottom = y + h };
        IntPtr monitor = MonitorFromRect(ref probe, MONITOR_DEFAULTTONEAREST);
        if (monitor == IntPtr.Zero) return IntPtr.Zero;
        var info = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
        if (!GetMonitorInfo(monitor, ref info)) return IntPtr.Zero;
        RECT m = info.rcMonitor;
        if (x < m.Left || y < m.Top || x + w > m.Right || y + h > m.Bottom)
        {
            Console.Error.WriteLine("rectangle spans more than one monitor");
            return IntPtr.Zero;
        }
        crop = new Rectangle(x - m.Left, y - m.Top, w, h);
        return monitor;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    static void MonitorRect(IntPtr monitor, out RECT rect)
    {
        var info = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
        if (GetMonitorInfo(monitor, ref info)) { rect = info.rcMonitor; return; }
        rect = new RECT();
    }

    static int ParseInt(string text, int fallback) =>
        int.TryParse(text, out int value) ? value : fallback;

    /// <summary>
    /// The recording loop. One D3D11 device and one frame pool for the whole run;
    /// everything expensive happens once.
    /// </summary>
    static int Record(IntPtr target, bool monitorMode, Rectangle crop, string outDir, int fps, int quality, int maxEdge, int maxSeconds, string stopFile)
    {
        RoInitialize(1);

        IntPtr devicePtr = IntPtr.Zero, contextPtr = IntPtr.Zero, dxgiPtr = IntPtr.Zero, inspectablePtr = IntPtr.Zero;
        uint bgra = 0x20; // D3D11_CREATE_DEVICE_BGRA_SUPPORT
        int hr = D3D11CreateDevice(IntPtr.Zero, 1, IntPtr.Zero, bgra, IntPtr.Zero, 0, 7, out devicePtr, out _, out contextPtr);
        if (hr != 0)
            hr = D3D11CreateDevice(IntPtr.Zero, 5, IntPtr.Zero, bgra, IntPtr.Zero, 0, 7, out devicePtr, out _, out contextPtr); // WARP
        if (hr != 0) throw new InvalidOperationException(string.Format("D3D11CreateDevice 0x{0:X8}", hr));

        Guid dxgiId = IID_IDXGIDevice;
        Marshal.QueryInterface(devicePtr, ref dxgiId, out dxgiPtr);
        hr = CreateDirect3D11DeviceFromDXGIDevice(dxgiPtr, out inspectablePtr);
        if (hr != 0) throw new InvalidOperationException(string.Format("CreateDirect3D11DeviceFromDXGIDevice 0x{0:X8}", hr));
        // C#/WinRT projects these; Marshal.GetObjectForIUnknown does not.
        var device = MarshalInspectable<IDirect3DDevice>.FromAbi(inspectablePtr);

        string className = "Windows.Graphics.Capture.GraphicsCaptureItem";
        WindowsCreateString(className, className.Length, out IntPtr hClass);
        Guid interopIid = IID_IWgcItemInterop;
        hr = RoGetActivationFactory(hClass, ref interopIid, out IntPtr factoryPtr);
        WindowsDeleteString(hClass);
        if (hr != 0) throw new InvalidOperationException(string.Format("RoGetActivationFactory 0x{0:X8}", hr));
        var interop = (IWgcItemInterop)Marshal.GetObjectForIUnknown(factoryPtr);

        Guid itemIid = IID_GraphicsCaptureItem;
        IntPtr itemPtr;
        hr = monitorMode
            ? interop.CreateForMonitor(target, ref itemIid, out itemPtr)
            : interop.CreateForWindow(target, ref itemIid, out itemPtr);
        if (hr != 0 || itemPtr == IntPtr.Zero)
            throw new InvalidOperationException(string.Format(monitorMode ? "CreateForMonitor 0x{0:X8}" : "CreateForWindow 0x{0:X8}", hr));
        var item = MarshalInspectable<GraphicsCaptureItem>.FromAbi(itemPtr);

        // A window is captured whole; a monitor capture may be cropped to the
        // region the user picked. Both keep the source in monitor/window space.
        if (crop.IsEmpty) crop = new Rectangle(0, 0, item.Size.Width, item.Size.Height);
        int sourceWidth = crop.Width;
        int sourceHeight = crop.Height;
        int outWidth = sourceWidth, outHeight = sourceHeight;
        if (maxEdge > 0)
        {
            double scale = Math.Min(1.0, (double)maxEdge / Math.Max(sourceWidth, sourceHeight));
            outWidth = (int)Math.Round(sourceWidth * scale);
            outHeight = (int)Math.Round(sourceHeight * scale);
        }
        // VP9 dislikes odd dimensions; the encoder half expects even sizes.
        outWidth -= outWidth % 2;
        outHeight -= outHeight % 2;

        WriteMeta(outDir, outWidth, outHeight, sourceWidth, sourceHeight, fps, monitorMode ? 0 : target.ToInt64());

        using var sink = new JpegSink(item.Size.Width, item.Size.Height, crop, outWidth, outHeight, quality);
        var framesPath = Path.Combine(outDir, "frames.jsonl");
        var stopwatch = Stopwatch.StartNew();
        int index = 0;
        // Set once the first frame is on disk: the recorder waits for READY
        // before it reports the recording as started.
        bool announced = false;
        string error = null;
        // The last frame's raw pixels, so a still page can be re-emitted
        // without asking the capture for a new one.
        byte[] lastBytes = null;

        var pool = Direct3D11CaptureFramePool.CreateFreeThreaded(device, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, item.Size);
        var session = pool.CreateCaptureSession(item);
        Direct3D11CaptureFrame pending = null;
        using var frameReady = new AutoResetEvent(false);
        pool.FrameArrived += (sender, _) =>
        {
            var next = sender.TryGetNextFrame();
            if (next == null) return;
            Interlocked.Exchange(ref pending, next)?.Dispose();
            frameReady.Set();
        };

        using (var writer = new StreamWriter(framesPath, false, new System.Text.UTF8Encoding(false)) { AutoFlush = true })
        {
            session.StartCapture();
            long baseTicks = -1;
            while (true)
            {
                if (stopwatch.Elapsed.TotalSeconds >= maxSeconds) break;
                if (!string.IsNullOrEmpty(stopFile) && File.Exists(stopFile)) break;

                long targetMs = (long)(index * 1000.0 / fps);
                long waitMs = targetMs - stopwatch.ElapsedMilliseconds;
                if (waitMs > 0) frameReady.WaitOne((int)waitMs);

                // WGC pushes a frame only when the surface CHANGED. A still page
                // delivers one frame and then nothing, so an empty read here is
                // not an error: keep the last bitmap and repeat it. Without this
                // a five-second recording of a static screen produced one frame.
                var frame = Interlocked.Exchange(ref pending, null);
                if (frame == null)
                {
                    if (lastBytes == null) continue;
                    string repeat = string.Format("f{0:d6}.jpg", index);
                    sink.Save(lastBytes, Path.Combine(outDir, repeat));
                    if (baseTicks < 0) baseTicks = stopwatch.ElapsedMilliseconds;
                    long repeatTicks = stopwatch.ElapsedMilliseconds - baseTicks;
                    writer.WriteLine("{\"i\":" + index + ",\"t\":" + repeatTicks + ",\"file\":\"" + repeat + "\"}");
                    index++;
                    if (!announced) { announced = true; Console.WriteLine("READY"); }
                    continue;
                }
                try
                {
                    var bitmap = SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface).AsTask().GetAwaiter().GetResult();
                    var converted = SoftwareBitmap.Convert(bitmap, BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore);
                    string file = string.Format("f{0:d6}.jpg", index);
                    // The frame is the whole monitor/window; the crop is applied
                    // when writing JPEG so a region capture costs only its own pixels.
                    lastBytes = ReadPixels(converted, item.Size.Width, item.Size.Height);
                    sink.Save(lastBytes, Path.Combine(outDir, file));
                    if (baseTicks < 0)
                    {
                        baseTicks = stopwatch.ElapsedMilliseconds;
                        // The first frame defines t=0 of the video timeline. Pin the wall
                        // clock here so the cursor telemetry sidecar lines up with it.
                        PatchFirstFrameWallClock(outDir, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                    }
                    long frameTicks = stopwatch.ElapsedMilliseconds - baseTicks;
                    writer.WriteLine("{\"i\":" + index + ",\"t\":" + frameTicks + ",\"file\":\"" + file + "\"}");
                    index++;
                    if (!announced) { announced = true; Console.WriteLine("READY"); }
                }
                finally
                {
                    frame.Dispose();
                }
            }
            session.Dispose();
            pool.Dispose();
        }

        WriteDone(outDir, index, stopwatch.ElapsedMilliseconds, error);
        Console.WriteLine("DONE " + index + " in " + stopwatch.ElapsedMilliseconds + "ms");
        return 0;
    }

    /// <summary>Copy a SoftwareBitmap into a JPEG on disk, scaling when asked.</summary>
    /// <summary>Copy one frame's pixels out of its SoftwareBitmap.</summary>
    static byte[] ReadPixels(SoftwareBitmap bitmap, int sourceWidth, int sourceHeight)
    {
        // CopyToBuffer hands back zeros for a Convert(...) result: the converted
        // bitmap is a new object whose buffer is not exposed the way the capture
        // surface's is. Locking the buffer and asking its ABI for the memory is
        // the path that carries pixels.
        int stride = sourceWidth * 4;
        var bytes = new byte[stride * sourceHeight];
        using (var locked = bitmap.LockBuffer(BitmapBufferAccessMode.Read))
        using (var reference = locked.CreateReference())
        {
            // C#/WinRT wraps the reference in IInspectable, which [ComImport]
            // cannot cast from. The ABI pointer can be queried for the byte-access
            // interface directly.
            IntPtr unknown = ((IWinRTObject)reference).NativeObject.ThisPtr;
            Guid iid = typeof(IMemoryBufferByteAccess).GUID;
            Marshal.QueryInterface(unknown, ref iid, out IntPtr accessPtr);
            if (accessPtr == IntPtr.Zero) throw new InvalidOperationException("the frame buffer does not expose its bytes");
            try
            {
                var access = (IMemoryBufferByteAccess)Marshal.GetObjectForIUnknown(accessPtr);
                access.GetBuffer(out IntPtr data, out uint capacity);
                if (capacity == 0) throw new InvalidOperationException("the frame buffer is empty");
                Marshal.Copy(data, bytes, 0, (int)Math.Min(capacity, (uint)bytes.Length));
            }
            finally
            {
                Marshal.Release(accessPtr);
            }
        }
        return bytes;
    }

    // The WinRT ABI that exposes a locked buffer's memory. Not projected into
    // the managed surface, so it is declared here.
    [ComImport, Guid("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMemoryBufferByteAccess
    {
        void GetBuffer(out IntPtr buffer, out uint capacity);
    }

    /// <summary>A cheap sum over a slice, for diagnostics only.</summary>
    static long Sample(byte[] bytes)
    {
        long total = 0;
        for (int i = 0; i < bytes.Length; i += 997) total += bytes[i];
        return total;
    }

    /// <summary>Write one frame to disk, scaling when asked.</summary>
    /// <summary>
    /// Turns raw BGRA frames into JPEGs, reusing its bitmaps.
    ///
    /// A fresh 1440p Bitmap per frame costs ~8 ms just in allocation, plus the
    /// encoder target; at 30 fps that is a quarter of the frame budget. The
    /// sizes are fixed for a whole recording, so allocate the buffers once.
    /// </summary>
    sealed class JpegSink : IDisposable
    {
        readonly Bitmap full;
        readonly Bitmap target;
        readonly Graphics graphics;
        readonly Rectangle crop;
        readonly int width, height;
        readonly bool draws;
        readonly EncoderParameters parameters;
        readonly ImageCodecInfo codec;

        public JpegSink(int sourceWidth, int sourceHeight, Rectangle crop, int width, int height, int quality)
        {
            this.crop = crop;
            this.width = width;
            this.height = height;
            full = new Bitmap(sourceWidth, sourceHeight, PixelFormat.Format32bppArgb);
            draws = crop.X != 0 || crop.Y != 0 || crop.Width != sourceWidth || crop.Height != sourceHeight
                || width != sourceWidth || height != sourceHeight;
            if (draws)
            {
                target = new Bitmap(width, height, PixelFormat.Format32bppArgb);
                graphics = Graphics.FromImage(target);
                graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
                graphics.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
            }
            foreach (var candidate in ImageCodecInfo.GetImageEncoders())
            {
                if (candidate.MimeType == "image/jpeg") { codec = candidate; break; }
            }
            parameters = new EncoderParameters(1);
            parameters.Param[0] = new EncoderParameter(Encoder.Quality, (long)quality);
        }

        public void Save(byte[] bytes, string path)
        {
            var data = full.LockBits(new Rectangle(0, 0, full.Width, full.Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try
            {
                Marshal.Copy(bytes, 0, data.Scan0, Math.Min(bytes.Length, data.Stride * full.Height));
            }
            finally
            {
                full.UnlockBits(data);
            }

            if (draws)
            {
                graphics.DrawImage(full, new Rectangle(0, 0, width, height), crop, GraphicsUnit.Pixel);
                target.Save(path, codec, parameters);
            }
            else
            {
                full.Save(path, codec, parameters);
            }
        }

        public void Dispose()
        {
            graphics?.Dispose();
            target?.Dispose();
            full.Dispose();
            parameters.Dispose();
        }
    }

    static void WriteMeta(string outDir, int width, int height, int sourceWidth, int sourceHeight, int fps, long hwnd)
    {
        // firstWallMs 由第一帧落盘时再补写：它钉的是视频时间轴的原点，
        // 光标遥测有自己的 t0Wall，两者相减才对得上。
        string json = "{\"width\":" + width + ",\"height\":" + height
            + ",\"sourceWidth\":" + sourceWidth + ",\"sourceHeight\":" + sourceHeight
            + ",\"fps\":" + fps + ",\"hwnd\":" + hwnd
            + ",\"source\":\"wgc\""
            + ",\"startedAt\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            + ",\"firstWallMs\":0}";
        File.WriteAllText(Path.Combine(outDir, "meta.json"), json);
    }

    /// <summary>Rewrite meta.json with the wall-clock instant of the first frame.</summary>
    static void PatchFirstFrameWallClock(string outDir, long firstWallMs)
    {
        string path = Path.Combine(outDir, "meta.json");
        string json = File.ReadAllText(path);
        json = json.Replace("\"firstWallMs\":0", "\"firstWallMs\":" + firstWallMs);
        File.WriteAllText(path, json);
    }

    static void WriteDone(string outDir, int frames, long elapsedMs, string error)
    {
        string json = "{\"frames\":" + frames + ",\"elapsedMs\":" + elapsedMs
            + ",\"error\":" + (error == null ? "null" : "\"" + error.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"") + "}";
        File.WriteAllText(Path.Combine(outDir, "done.json"), json);
    }
}

