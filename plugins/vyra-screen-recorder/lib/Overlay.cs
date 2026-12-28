// 屏幕覆盖层：框选器 + 录制区域标识。
//
// 为什么不用网页里的浮层：DSH 是 Electron 窗口，网页浮层只能盖住自己那块
// 窗口。用户要的是"在原生界面上框选"——框必须落在真实屏幕上，能跨出 DSH
// 窗口选到其它应用。这里用分层窗口（WS_EX_LAYERED + UpdateLayeredWindow）
// 铺满整个虚拟桌面：外层压暗，拖出来的那块保持原亮度，边框是虚线。
//
// 第二个用途是录制中的区域标识：一个点击穿透的分层窗口，只在录制区域外侧
// 画一圈红色虚线，录制期间一直挂着。
//
// 编译方式是 .NET Framework 的 csc（见 lib/load-cs.ps1），语言级别等同 C# 5：
// 不要用字符串插值、空条件运算符这些新语法。
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;

/// <summary>分层窗口的公共底座：把一张 32bpp 位图推到屏幕上。</summary>
public abstract class LayeredForm : Form
{
    [StructLayout(LayoutKind.Sequential)]
    protected struct POINT { public int x; public int y; }

    [StructLayout(LayoutKind.Sequential)]
    protected struct SIZE { public int cx; public int cy; }

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    protected struct BLENDFUNCTION
    {
        public byte BlendOp;
        public byte BlendFlags;
        public byte SourceConstantAlpha;
        public byte AlphaFormat;
    }

    [DllImport("user32.dll", SetLastError = true)]
    protected static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst,
        ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc,
        int crKey, ref BLENDFUNCTION pblend, int dwFlags);

    [DllImport("user32.dll")] protected static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] protected static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")] protected static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32.dll")] protected static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] protected static extern IntPtr SelectObject(IntPtr hdc, IntPtr h);
    [DllImport("gdi32.dll")] protected static extern bool DeleteObject(IntPtr h);
    [DllImport("kernel32.dll", EntryPoint = "RtlMoveMemory")]
    protected static extern void CopyMemory(IntPtr dest, IntPtr src, UIntPtr count);

    // 32bpp 顶朝下的 DIB：UpdateLayeredWindow 认的是这块内存里的**预乘 alpha**
    // 像素。不能用 Bitmap.GetHbitmap —— 它返回的是丢掉了 alpha 的 DDB，推上去
    // 整扇窗就是全透明（窗口存在、visible=true，但屏幕上一片空白）。
    [StructLayout(LayoutKind.Sequential)]
    protected struct BITMAPINFOHEADER
    {
        public int biSize;
        public int biWidth;
        public int biHeight;
        public short biPlanes;
        public short biBitCount;
        public int biCompression;
        public int biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public int biClrUsed;
        public int biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    protected struct BITMAPINFO
    {
        public BITMAPINFOHEADER bmiHeader;
        public int bmiColors;
    }

    [DllImport("gdi32.dll")]
    protected static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFO pbmi,
        uint usage, out IntPtr ppvBits, IntPtr hSection, uint offset);

    [DllImport("user32.dll")]
    protected static extern bool IsWindowVisible(IntPtr hWnd);

    protected readonly Rectangle Area;
    protected readonly Bitmap Canvas;
    protected readonly Graphics CanvasGraphics;
    private readonly bool _clickThrough;

    protected LayeredForm(Rectangle area, bool clickThrough)
    {
        Area = area;
        _clickThrough = clickThrough;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = area;
        TopMost = true;
        ShowInTaskbar = false;
        AutoScaleMode = AutoScaleMode.None;
        MinimizeBox = false;
        MaximizeBox = false;
        ControlBox = false;
        Canvas = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppPArgb);
        CanvasGraphics = Graphics.FromImage(Canvas);
        CanvasGraphics.SmoothingMode = SmoothingMode.AntiAlias;
    }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x00080000; // WS_EX_LAYERED
            cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW：不进 Alt-Tab
            cp.ExStyle |= 0x00000008; // WS_EX_TOPMOST
            if (_clickThrough)
            {
                cp.ExStyle |= 0x00000020; // WS_EX_TRANSPARENT：鼠标穿透
                cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE：不抢焦点
            }
            return cp;
        }
    }

    /// <summary>把 Canvas 的当前内容推给分层窗口。</summary>
    protected void Push()
    {
        if (!IsHandleCreated) return;
        IntPtr screenDc = GetDC(IntPtr.Zero);
        IntPtr memDc = CreateCompatibleDC(screenDc);
        BITMAPINFO info = new BITMAPINFO();
        info.bmiHeader.biSize = Marshal.SizeOf(typeof(BITMAPINFOHEADER));
        info.bmiHeader.biWidth = Area.Width;
        info.bmiHeader.biHeight = -Area.Height; // 负数 = 顶朝下，和 Bitmap 行序一致
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = 0; // BI_RGB
        IntPtr bits;
        IntPtr hBitmap = CreateDIBSection(memDc, ref info, 0, out bits, IntPtr.Zero, 0);
        IntPtr old = IntPtr.Zero;
        if (hBitmap != IntPtr.Zero && bits != IntPtr.Zero)
        {
            // 把 Bitmap 的预乘 BGRA 像素原样搬进 DIB。
            BitmapData data = Canvas.LockBits(
                new Rectangle(0, 0, Area.Width, Area.Height),
                ImageLockMode.ReadOnly, PixelFormat.Format32bppPArgb);
            try
            {
                int rowBytes = Area.Width * 4;
                for (int y = 0; y < Area.Height; y++)
                {
                    CopyMemory(IntPtr.Add(bits, y * rowBytes),
                        IntPtr.Add(data.Scan0, y * data.Stride), (UIntPtr)(uint)rowBytes);
                }
            }
            finally
            {
                Canvas.UnlockBits(data);
            }
            old = SelectObject(memDc, hBitmap);
        }
        try
        {
            SIZE size;
            size.cx = Area.Width;
            size.cy = Area.Height;
            POINT src;
            src.x = 0;
            src.y = 0;
            POINT dst;
            dst.x = Area.Left;
            dst.y = Area.Top;
            BLENDFUNCTION blend;
            blend.BlendOp = 0;        // AC_SRC_OVER
            blend.BlendFlags = 0;
            blend.SourceConstantAlpha = 255;
            blend.AlphaFormat = 1;    // AC_SRC_ALPHA
            bool pushed = UpdateLayeredWindow(Handle, screenDc, ref dst, ref size, memDc, ref src, 0, ref blend, 2);
            if (Environment.GetEnvironmentVariable("VSR_OVERLAY_DEBUG") == "1")
            {
                try
                {
                    string log = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "vsr-overlay.log");
                    Color sample = Canvas.GetPixel(Area.Width / 2, Area.Height / 2);
                    System.IO.File.AppendAllText(log, DateTime.Now.ToString("HH:mm:ss")
                        + " push ok=" + pushed + " err=" + Marshal.GetLastWin32Error()
                        + " dib=" + (hBitmap != IntPtr.Zero)
                        + " hwnd=" + Handle
                        + " winvis=" + IsWindowVisible(Handle)
                        + " alpha=" + sample.A
                        + " bounds=" + Bounds
                        + " area=" + Area.Width + "x" + Area.Height + " visible=" + Visible + "\r\n");
                }
                catch { }
            }
        }
        finally
        {
            if (old != IntPtr.Zero) SelectObject(memDc, old);
            if (hBitmap != IntPtr.Zero) DeleteObject(hBitmap);
            DeleteDC(memDc);
            ReleaseDC(IntPtr.Zero, screenDc);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            CanvasGraphics.Dispose();
            Canvas.Dispose();
        }
        base.Dispose(disposing);
    }
}

/// <summary>全屏框选：外层压暗，拖出一块后那块保持原亮度，边框虚线。</summary>
public sealed class PickerForm : LayeredForm
{
    private const int DimAlpha = 96;
    private static readonly Color Accent = Color.FromArgb(255, 74, 163, 255);

    private Rectangle _sel = Rectangle.Empty;
    private bool _hasSelection;
    private string _zone = string.Empty;   // '' | new | move | nw…se
    private Point _origin;
    private Rectangle _startRect;
    private Point _grab;

    // 录屏模式：框完把工具条贴在选区边上（QQ 的做法），点「开始录制」才走。
    private readonly bool _recordMode;
    private bool _bar;
    private bool _hadPreset;
    private string _format = "mp4";
    private bool _sound = true;
    private bool _mic = true;
    private readonly System.Collections.Generic.List<BarHit> _hits = new System.Collections.Generic.List<BarHit>();

    private struct BarHit
    {
        public Rectangle Rect;
        public string Id;
    }

    public Rectangle Selection = Rectangle.Empty;
    public bool Cancelled = true;
    /// <summary>录屏参数（工具条里选的）：格式 / 系统声音 / 麦克风。</summary>
    public string Format = "mp4";
    public bool Sound = true;
    public bool Mic = true;

    public PickerForm(Rectangle area, Rectangle preset, bool recordMode)
        : base(area, false)
    {
        _recordMode = recordMode;
        Cursor = Cursors.Cross;
        KeyPreview = true;
        if (preset.Width > 0 && preset.Height > 0)
        {
            _sel = new Rectangle(preset.Left - area.Left, preset.Top - area.Top, preset.Width, preset.Height);
            _hasSelection = true;
            _hadPreset = true;
            // 预置选区一进来就把工具条摆在边上（QQ 一样），不用再按确认键。
            _bar = true;
        }
        // 测试/排障用的钩子：设了就直接取消，便于在无人值守时验证管线。
        if (Environment.GetEnvironmentVariable("VSR_OVERLAY_AUTOCANCEL") == "1")
        {
            Cancelled = true;
            Shown += delegate { Close(); };
        }
        // 另一个钩子：直接把预置选区当成用户确认，用来验证坐标换算。
        else if (Environment.GetEnvironmentVariable("VSR_OVERLAY_AUTOCONFIRM") == "1"
            && preset.Width > 0 && preset.Height > 0)
        {
            Shown += delegate { Confirm(_sel); };
        }
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Activate();
        Render();
    }

    private Rectangle CurrentRect()
    {
        return _sel;
    }

    private void Render()
    {
        Graphics g = CanvasGraphics;
        g.CompositingMode = CompositingMode.SourceCopy;
        g.FillRectangle(Brushes.Transparent, 0, 0, Area.Width, Area.Height);
        g.CompositingMode = CompositingMode.SourceOver;

        Rectangle hole = _hasSelection ? CurrentRect() : Rectangle.Empty;

        // 压暗：有选区就只压外面，没有就整屏压暗。
        // 排障开关 VSR_OVERLAY_SOLID=1 会画成不透明，用来区分"窗口没显示"和
        // "alpha 没生效"。
        bool solid = Environment.GetEnvironmentVariable("VSR_OVERLAY_SOLID") == "1";
        using (SolidBrush dim = new SolidBrush(solid ? Color.Black : Color.FromArgb(DimAlpha, 0, 0, 0)))
        {
            if (hole.Width > 0 && hole.Height > 0)
            {
                g.FillRectangle(dim, 0, 0, Area.Width, hole.Top);
                g.FillRectangle(dim, 0, hole.Bottom, Area.Width, Math.Max(0, Area.Height - hole.Bottom));
                g.FillRectangle(dim, 0, hole.Top, hole.Left, hole.Height);
                g.FillRectangle(dim, hole.Right, hole.Top, Math.Max(0, Area.Width - hole.Right), hole.Height);
                // 选区那一块抠成全透明，露出真实屏幕。
                g.CompositingMode = CompositingMode.SourceCopy;
                g.FillRectangle(Brushes.Transparent, hole);
                g.CompositingMode = CompositingMode.SourceOver;
            }
            else
            {
                g.FillRectangle(dim, 0, 0, Area.Width, Area.Height);
            }
        }

        if (hole.Width > 0 && hole.Height > 0)
        {
            using (Pen pen = new Pen(Accent, 1f))
            {
                pen.DashStyle = DashStyle.Dash;
                pen.DashPattern = new float[] { 5f, 4f };
                g.DrawRectangle(pen, hole.Left, hole.Top, Math.Max(0, hole.Width - 1), Math.Max(0, hole.Height - 1));
            }
            // 八个把手：拖哪个角/边就改哪个方向（和 QQ 截图一致）。
            using (SolidBrush fill = new SolidBrush(Color.White))
            using (Pen edge = new Pen(Color.FromArgb(255, 22, 119, 255), 1f))
            {
                foreach (Point center in HandleCenters(hole))
                {
                    g.FillRectangle(fill, center.X - 4, center.Y - 4, 9, 9);
                    g.DrawRectangle(edge, center.X - 4, center.Y - 4, 9, 9);
                }
            }
            // 尺寸标签：贴着选区左上角外侧，别盖住框里的内容。
            string label = hole.Width + " × " + hole.Height + "    Enter 确认    Esc 取消";
            using (Font font = new Font("Microsoft YaHei", 9f))
            using (SolidBrush text = new SolidBrush(Color.White))
            using (SolidBrush back = new SolidBrush(Color.FromArgb(220, 20, 20, 22)))
            {
                SizeF size = g.MeasureString(label, font);
                int labelX = hole.Left;
                int labelY = hole.Top - (int)size.Height - 8;
                if (labelY < 0) labelY = hole.Top + 6;
                g.FillRectangle(back, labelX, labelY, size.Width + 10, size.Height + 4);
                g.DrawString(label, font, text, labelX + 5, labelY + 2);
            }
        }
        else
        {
            // 空选区时给一句提示，免得用户以为没进来。
            using (Font font = new Font("Microsoft YaHei", 13f))
            using (SolidBrush text = new SolidBrush(Color.White))
            using (SolidBrush back = new SolidBrush(Color.FromArgb(210, 18, 18, 22)))
            using (StringFormat format = new StringFormat())
            {
                format.Alignment = StringAlignment.Center;
                string hint = "拖动框选区域    Esc 取消";                SizeF size = g.MeasureString(hint, font);
                float x = (Area.Width - size.Width) / 2f - 16;
                float y = 72;
                g.FillRectangle(back, x, y, size.Width + 32, size.Height + 14);
                g.DrawString(hint, font, text, new RectangleF(x, y + 7, size.Width + 32, size.Height), format);
            }
        }

        if (_bar && hole.Width > 0 && hole.Height > 0) DrawBar(g, hole);

        Push();
    }

    /**
     * 选区边上的工具条（QQ 的做法）：框完直接出现，点一下就完事，不用再按回车。
     *
     * 录屏：[MP4/WebM] [声音] [麦克风] [开始录制] [取消]
     * 截图（预置选区）：[保存] [取消]
     */
    private void DrawBar(Graphics g, Rectangle hole)
    {
        _hits.Clear();
        string[] labels;
        string[] ids;
        if (_recordMode)
        {
            labels = new string[]
            {
                _format.ToUpperInvariant(),
                _sound ? "声音 ✓" : "声音 ✗",
                _mic ? "麦克风 ✓" : "麦克风 ✗",
                "开始录制",
                "取消",
            };
            ids = new string[] { "format", "sound", "mic", "start", "cancel" };
        }
        else
        {
            labels = new string[] { "保存", "取消" };
            ids = new string[] { "start", "cancel" };
        }

        using (Font font = new Font("Microsoft YaHei", 9.5f))
        using (Font strong = new Font("Microsoft YaHei", 10f, FontStyle.Bold))
        {
            float padH = 12f;
            float gap = 8f;
            SizeF[] sizes = new SizeF[labels.Length];
            float total = gap;
            for (int i = 0; i < labels.Length; i++)
            {
                sizes[i] = g.MeasureString(labels[i], i == 3 || (!_recordMode && i == 0) ? strong : font);
                total += sizes[i].Width + padH * 2 + gap;
            }
            int barH = 38;
            // 贴选区**右下角**（QQ 录屏工具条的位置）：右边缘与选区右边缘对齐。
            int barX = hole.Right - (int)total;
            int barY = hole.Bottom + 10;
            // 始终放在选区正下方；放不下就夹在可见区域内（底部留 8px），
            // 不翻到选区上方——全屏 / 大选区时翻上去会跑到窗口顶栏下面。
            if (barY + barH > Area.Height - 8) barY = Math.Max(0, Area.Height - barH - 8);
            if (barX + (int)total > Area.Width - 8) barX = Math.Max(0, Area.Width - (int)total - 8);
            if (barX < 8) barX = 8;

            using (SolidBrush back = new SolidBrush(Color.FromArgb(245, 26, 26, 30)))
                g.FillRectangle(back, barX, barY, (int)total, barH);

            float cursor = barX + gap;
            for (int i = 0; i < labels.Length; i++)
            {
                float w = sizes[i].Width + padH * 2;
                Rectangle rect = new Rectangle((int)cursor, barY + 5, (int)w, barH - 10);
                bool primary = _recordMode ? ids[i] == "start" : ids[i] == "start";
                using (SolidBrush fill = new SolidBrush(primary
                    ? Color.FromArgb(255, 74, 163, 255)
                    : Color.FromArgb(255, 62, 62, 70)))
                    g.FillRectangle(fill, rect);
                using (SolidBrush text = new SolidBrush(Color.White))
                    g.DrawString(labels[i], primary ? strong : font, text, cursor + padH, barY + (barH - sizes[i].Height) / 2);

                BarHit hit = new BarHit();
                hit.Rect = rect;
                hit.Id = ids[i];
                _hits.Add(hit);
                cursor += w + gap;
            }
        }
    }

    /** 工具条上的点击；命中返回 true。 */
    private bool HandleBarClick(Point p)
    {
        foreach (BarHit hit in _hits)
        {
            if (!hit.Rect.Contains(p)) continue;
            if (hit.Id == "format") _format = _format == "mp4" ? "webm" : "mp4";
            else if (hit.Id == "sound") _sound = !_sound;
            else if (hit.Id == "mic") _mic = !_mic;
            else if (hit.Id == "start")
            {
                Format = _format;
                Sound = _sound;
                Mic = _mic;
                Confirm(_sel);
                return true;
            }
            else if (hit.Id == "cancel")
            {
                Cancelled = true;
                Close();
                return true;
            }
            Render();
            return true;
        }
        return false;
    }

    private static Point[] HandleCenters(Rectangle r)
    {
        int midX = r.Left + r.Width / 2;
        int midY = r.Top + r.Height / 2;
        return new Point[]
        {
            new Point(r.Left, r.Top), new Point(midX, r.Top), new Point(r.Right, r.Top),
            new Point(r.Right, midY), new Point(r.Right, r.Bottom),
            new Point(midX, r.Bottom), new Point(r.Left, r.Bottom), new Point(r.Left, midY),
        };
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        Point p = new Point(e.X, e.Y);
        // 先看是不是点在工具条上。
        if (_bar && HandleBarClick(p)) return;
        // 已经有选区且按在边上/角上/里面：调大小或平移，和 QQ 截图一样；
        // 按在别处才开始拖一个新框。
        if (_hasSelection)
        {
            string zone = HitZone(p);
            if (zone.Length > 0)
            {
                _bar = false;
                _zone = zone;
                _origin = p;
                _startRect = _sel;
                _grab = new Point(p.X - _sel.Left, p.Y - _sel.Top);
                return;
            }
        }
        _bar = false;
        _zone = "new";
        _origin = p;
        _sel = new Rectangle(p.X, p.Y, 0, 0);
        _hasSelection = false;
        Render();
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        Point p = new Point(e.X, e.Y);
        if (_zone.Length == 0)
        {
            Cursor = Cursors.Cross;
            return;
        }
        if (_zone == "new")
        {
            _sel = RectFrom(_origin, p);
            _hasSelection = _sel.Width >= 2 && _sel.Height >= 2;
        }
        else if (_zone == "move")
        {
            int x = Math.Max(0, Math.Min(Area.Width - _startRect.Width, _startRect.Left + (p.X - _origin.X)));
            int y = Math.Max(0, Math.Min(Area.Height - _startRect.Height, _startRect.Top + (p.Y - _origin.Y)));
            _sel = new Rectangle(x, y, _startRect.Width, _startRect.Height);
        }
        else
        {
            _sel = Resize(_startRect, _zone, p, new Rectangle(0, 0, Area.Width, Area.Height));
            _hasSelection = true;
        }
        Render();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (_zone.Length == 0) return;
        _zone = "";
        // 拖出来的框比几个像素还小：当作一次误点，清掉重来。
        if (_sel.Width < 4 || _sel.Height < 4)
        {
            _hasSelection = false;
            _sel = Rectangle.Empty;
            _bar = false;
            Render();
            return;
        }
        // 松开鼠标就算框完：录屏在选区边上出工具条（点「开始录制」才开录），
        // 截图没有预置选区就直接带着这块进标注编辑器——都不必再按回车确认。
        if (_recordMode || _hadPreset) _bar = true;
        else { Confirm(_sel); return; }
        Render();
    }

    protected override void OnDoubleClick(EventArgs e)
    {
        base.OnDoubleClick(e);
        // 双击框内 = 确认（QQ 的习惯）。
        Point p = PointToClient(Cursor.Position);
        if (_hasSelection && _sel.Contains(p)) Confirm(_sel);
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Escape)
        {
            Cancelled = true;
            Close();
            return;
        }
        if (e.KeyCode == Keys.Enter && _hasSelection)
        {
            Confirm(_sel);
        }
    }

    private static Rectangle RectFrom(Point a, Point b)
    {
        int left = Math.Min(a.X, b.X);
        int top = Math.Min(a.Y, b.Y);
        return new Rectangle(left, top, Math.Abs(b.X - a.X), Math.Abs(b.Y - a.Y));
    }

    /** 光标落在选区的哪个部位：角 / 边 / 内部 / 外面。 */
    private string HitZone(Point p)
    {
        Rectangle r = _sel;
        if (r.Width < 2 || r.Height < 2) return "";
        int h = 9;
        bool nearLeft = Math.Abs(p.X - r.Left) <= h;
        bool nearRight = Math.Abs(p.X - r.Right) <= h;
        bool nearTop = Math.Abs(p.Y - r.Top) <= h;
        bool nearBottom = Math.Abs(p.Y - r.Bottom) <= h;
        bool inX = p.X >= r.Left - h && p.X <= r.Right + h;
        bool inY = p.Y >= r.Top - h && p.Y <= r.Bottom + h;
        if (inX && inY)
        {
            if (nearLeft && nearTop) return "nw";
            if (nearRight && nearTop) return "ne";
            if (nearLeft && nearBottom) return "sw";
            if (nearRight && nearBottom) return "se";
            if (nearTop) return "n";
            if (nearBottom) return "s";
            if (nearLeft) return "w";
            if (nearRight) return "e";
        }
        if (p.X > r.Left && p.X < r.Right && p.Y > r.Top && p.Y < r.Bottom) return "move";
        return "";
    }

    private static Rectangle Resize(Rectangle origin, string zone, Point p, Rectangle bounds)
    {
        int left = origin.Left;
        int top = origin.Top;
        int right = origin.Right;
        int bottom = origin.Bottom;
        if (zone.IndexOf('n') >= 0) top = Math.Min(p.Y, bottom - 2);
        if (zone.IndexOf('s') >= 0) bottom = Math.Max(p.Y, top + 2);
        if (zone.IndexOf('w') >= 0) left = Math.Min(p.X, right - 2);
        if (zone.IndexOf('e') >= 0) right = Math.Max(p.X, left + 2);
        left = Math.Max(bounds.Left, left);
        top = Math.Max(bounds.Top, top);
        right = Math.Min(bounds.Right, right);
        bottom = Math.Min(bounds.Bottom, bottom);
        return new Rectangle(left, top, Math.Max(2, right - left), Math.Max(2, bottom - top));
    }

    private void Confirm(Rectangle rect)
    {
        if (rect.Width < 4 || rect.Height < 4) return;
        Selection = new Rectangle(Area.Left + rect.Left, Area.Top + rect.Top, rect.Width, rect.Height);
        Cancelled = false;
        Close();
    }
}

/// <summary>录制中的区域标识：只在区域外侧画一圈红色虚线。
/// 带桌面停止条时（requestFile 非空）窗口可按，但分层窗口的透明像素仍然
/// 穿透鼠标，只有画出来的停止条 / 按钮接收点击。</summary>
public sealed class IndicatorForm : LayeredForm
{
    private const int BarWidth = 224;
    private const int BarHeight = 40;

    private readonly Rectangle _target;
    private readonly string _stopFile;
    private readonly string _requestFile;
    private readonly long _startedAtWall;
    private readonly Timer _timer;
    private readonly bool _hasBar;
    private readonly Rectangle _bar;
    private readonly Rectangle _stopButton;
    private bool _requested;
    private int _lastSecond = -1;
    private long _shownAtWall;

    public IndicatorForm(Rectangle area, Rectangle target, string stopFile, string requestFile, long startedAt)
        : base(area, string.IsNullOrEmpty(requestFile))
    {
        _target = target;
        _stopFile = stopFile ?? string.Empty;
        _requestFile = requestFile ?? string.Empty;
        _startedAtWall = startedAt;
        _hasBar = _requestFile.Length > 0;
        if (_hasBar)
        {
            Rectangle screenBar = BarScreenRect(target);
            _bar = new Rectangle(
                screenBar.Left - area.Left,
                screenBar.Top - area.Top,
                screenBar.Width,
                screenBar.Height);
            int stopW = 80;
            int stopH = 28;
            _stopButton = new Rectangle(_bar.Right - 8 - stopW, _bar.Top + (BarHeight - stopH) / 2, stopW, stopH);
        }
        _timer = new Timer();
        _timer.Interval = 250;
        _timer.Tick += delegate
        {
            if (_stopFile.Length > 0 && System.IO.File.Exists(_stopFile))
            {
                Close();
                return;
            }
            // 会话目录被清掉时 stop 文件也不会再出现；目录没了就自己退出，
            // 避免红色虚线在录制结束后继续留在屏幕上。
            if (_stopFile.Length > 0)
            {
                try
                {
                    string sessionDir = System.IO.Path.GetDirectoryName(_stopFile);
                    if (!string.IsNullOrEmpty(sessionDir) && !System.IO.Directory.Exists(sessionDir))
                    {
                        Close();
                        return;
                    }
                }
                catch { }
            }
            if (_hasBar && _lastSecond != CurrentSecond()) Render();
        };
    }

    /// <summary>停止条贴着录制区域所在显示器的顶部居中（物理像素坐标）。</summary>
    private static Rectangle BarScreenRect(Rectangle target)
    {
        Rectangle monitor;
        try
        {
            Screen screen = (target.Width > 0 && target.Height > 0)
                ? Screen.FromRectangle(target)
                : Screen.PrimaryScreen;
            monitor = screen.Bounds;
        }
        catch
        {
            monitor = Screen.PrimaryScreen.Bounds;
        }
        int x = monitor.Left + (monitor.Width - BarWidth) / 2;
        int y = monitor.Top + 16;
        return new Rectangle(x, y, BarWidth, BarHeight);
    }

    private static long NowEpochMs()
    {
        return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
    }

    private int CurrentSecond()
    {
        long origin = _startedAtWall > 0 ? _startedAtWall : _shownAtWall;
        double seconds = (NowEpochMs() - origin) / 1000.0;
        return (int)Math.Floor(Math.Max(0, seconds));
    }

    private static string FormatTime(int seconds)
    {
        int s = Math.Max(0, seconds);
        int hours = s / 3600;
        int minutes = (s % 3600) / 60;
        int secs = s % 60;
        if (hours > 0) return hours + ":" + minutes.ToString("00") + ":" + secs.ToString("00");
        return minutes.ToString("00") + ":" + secs.ToString("00");
    }

    private static GraphicsPath RoundedRect(Rectangle rect, int radius)
    {
        GraphicsPath path = new GraphicsPath();
        int diameter = Math.Min(Math.Min(radius * 2, rect.Width), rect.Height);
        if (diameter <= 1)
        {
            path.AddRectangle(rect);
            return path;
        }
        path.AddArc(rect.Left, rect.Top, diameter, diameter, 180, 90);
        path.AddArc(rect.Right - diameter, rect.Top, diameter, diameter, 270, 90);
        path.AddArc(rect.Right - diameter, rect.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(rect.Left, rect.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            // 点停止条不抢走当前应用的焦点；透明区域由 alpha 命中测试放行。
            cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
            return cp;
        }
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        _shownAtWall = NowEpochMs();
        Render();
        if (_hasBar)
        {
            // 把停止条在屏幕上的矩形告诉宿主：编码时要在成片里抹掉它。
            try
            {
                Console.Out.WriteLine("READY " + (_bar.Left + Area.Left) + "," + (_bar.Top + Area.Top)
                    + "," + _bar.Width + "," + _bar.Height);
                Console.Out.Flush();
            }
            catch { }
        }
        if (_stopFile.Length > 0 || _hasBar) _timer.Start();
    }

    private void Render()
    {
        Graphics g = CanvasGraphics;
        g.CompositingMode = CompositingMode.SourceCopy;
        g.FillRectangle(Brushes.Transparent, 0, 0, Area.Width, Area.Height);
        g.CompositingMode = CompositingMode.SourceOver;

        // 线画在录制区域**外侧** 3px：区域内的像素会被录进成片，压在外面才
        // 不会被录到（整屏录制时这条自然落在屏幕外，看不见也不影响）。
        Rectangle local = new Rectangle(
            _target.Left - Area.Left,
            _target.Top - Area.Top,
            _target.Width,
            _target.Height);
        local.Inflate(3, 3);
        using (Pen pen = new Pen(Color.FromArgb(255, 229, 72, 77), 2f))
        {
            pen.DashStyle = DashStyle.Dash;
            pen.DashPattern = new float[] { 6f, 4f };
            g.DrawRectangle(pen, local.Left, local.Top, Math.Max(1, local.Width - 1), Math.Max(1, local.Height - 1));
        }
        if (_hasBar) DrawBar(g);
        Push();
    }

    private void DrawBar(Graphics g)
    {
        int second = CurrentSecond();
        _lastSecond = second;

        using (GraphicsPath path = RoundedRect(_bar, BarHeight / 2))
        using (SolidBrush back = new SolidBrush(Color.FromArgb(245, 24, 24, 27)))
            g.FillPath(back, path);

        int dotX = _bar.Left + 16;
        int dotY = _bar.Top + BarHeight / 2;
        using (SolidBrush dot = new SolidBrush(Color.FromArgb(255, 229, 72, 77)))
            g.FillEllipse(dot, dotX - 5, dotY - 5, 10, 10);

        string label = (_requested ? "正在停止 " : "录制中 ") + FormatTime(second);
        using (Font font = new Font("Microsoft YaHei", 9.5f))
        using (SolidBrush text = new SolidBrush(Color.White))
        using (StringFormat format = new StringFormat())
        {
            format.LineAlignment = StringAlignment.Center;
            format.FormatFlags = StringFormatFlags.NoWrap;
            g.DrawString(label, font, text,
                new RectangleF(_bar.Left + 28, _bar.Top, _stopButton.Left - _bar.Left - 32, BarHeight), format);
        }

        using (GraphicsPath path = RoundedRect(_stopButton, _stopButton.Height / 2))
        using (SolidBrush fill = new SolidBrush(_requested
            ? Color.FromArgb(255, 90, 90, 98)
            : Color.FromArgb(255, 229, 72, 77)))
            g.FillPath(fill, path);

        using (Font font = new Font("Microsoft YaHei", 9f, FontStyle.Bold))
        using (SolidBrush text = new SolidBrush(Color.White))
        using (StringFormat format = new StringFormat())
        {
            format.Alignment = StringAlignment.Center;
            format.LineAlignment = StringAlignment.Center;
            format.FormatFlags = StringFormatFlags.NoWrap;
            if (_requested)
            {
                g.DrawString("正在停止…", font, text,
                    new RectangleF(_stopButton.Left, _stopButton.Top, _stopButton.Width, _stopButton.Height), format);
            }
            else
            {
                int cy = _stopButton.Top + _stopButton.Height / 2;
                g.FillRectangle(text, _stopButton.Left + 14, cy - 4, 8, 8);
                g.DrawString("停止", font, text,
                    new RectangleF(_stopButton.Left + 24, _stopButton.Top, _stopButton.Width - 30, _stopButton.Height), format);
            }
        }
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (!_hasBar || _requested || e.Button != MouseButtons.Left) return;
        if (!_stopButton.Contains(e.Location)) return;
        _requested = true;
        // 只写信号文件：真正停录 / 编码由宿主和浏览器那一侧完成。
        try { System.IO.File.WriteAllText(_requestFile, "1"); } catch { }
        Render();
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (!_hasBar) return;
        Cursor = _stopButton.Contains(e.Location) ? Cursors.Hand : Cursors.Default;
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        _timer.Stop();
        _timer.Dispose();
        base.OnFormClosed(e);
    }
}

/// <summary>录制前的倒计时：区域中央的大数字，点击穿透、不抢焦点。</summary>
public sealed class CountdownForm : LayeredForm
{
    private readonly Rectangle _target;
    private readonly Timer _timer;
    private int _left;

    public CountdownForm(Rectangle area, Rectangle target, int seconds)
        : base(area, true)
    {
        _target = target;
        _left = Math.Max(1, Math.Min(10, seconds));
        _timer = new Timer();
        _timer.Interval = 1000;
        _timer.Tick += delegate
        {
            _left -= 1;
            if (_left <= 0) Close();
            else Render();
        };
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Render();
        _timer.Start();
    }

    private void Render()
    {
        Graphics g = CanvasGraphics;
        g.CompositingMode = CompositingMode.SourceCopy;
        g.FillRectangle(Brushes.Transparent, 0, 0, Area.Width, Area.Height);
        g.CompositingMode = CompositingMode.SourceOver;

        int cx;
        int cy;
        if (_target.Width > 0 && _target.Height > 0)
        {
            cx = _target.Left - Area.Left + _target.Width / 2;
            cy = _target.Top - Area.Top + _target.Height / 2;
        }
        else
        {
            cx = Area.Width / 2;
            cy = Area.Height / 2;
        }

        // 半透明底衬，数字压在任何画面上都看得清。
        int radius = 86;
        using (SolidBrush back = new SolidBrush(Color.FromArgb(150, 15, 15, 18)))
        {
            g.FillEllipse(back, cx - radius, cy - radius, radius * 2, radius * 2);
        }
        using (Font font = new Font("Segoe UI", 64f, FontStyle.Bold, GraphicsUnit.Pixel))
        using (SolidBrush text = new SolidBrush(Color.White))
        using (StringFormat format = new StringFormat())
        {
            format.Alignment = StringAlignment.Center;
            format.LineAlignment = StringAlignment.Center;
            g.DrawString(_left.ToString(), font, text,
                new RectangleF(cx - radius, cy - radius, radius * 2, radius * 2), format);
        }
        Push();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        _timer.Stop();
        _timer.Dispose();
        base.OnFormClosed(e);
    }
}

/// <summary>给 PowerShell 用的入口。</summary>
public static class ScreenOverlay
{
    /// <summary>
    /// 打开全屏框选。返回 "x,y,w,h"（取消返回空串）。
    /// mode 为 "record" 时，录屏工具条里的参数接在矩形后面：
    ///   "x,y,w,h|mp4|1|1"（格式 | 系统声音 | 麦克风）。
    /// preset 为空串表示没有预置选区。
    /// </summary>
    public static string Pick(string preset, int areaX, int areaY, int areaW, int areaH, string mode)
    {
        Rectangle area = new Rectangle(areaX, areaY, areaW, areaH);
        Rectangle presetRect = Rectangle.Empty;
        if (!string.IsNullOrEmpty(preset))
        {
            string[] parts = preset.Split(',');
            if (parts.Length == 4)
            {
                int x, y, w, h;
                if (int.TryParse(parts[0], out x) && int.TryParse(parts[1], out y)
                    && int.TryParse(parts[2], out w) && int.TryParse(parts[3], out h) && w > 0 && h > 0)
                {
                    presetRect = new Rectangle(x, y, w, h);
                }
            }
        }
        bool recordMode = string.Equals(mode, "record", StringComparison.OrdinalIgnoreCase);
        using (PickerForm form = new PickerForm(area, presetRect, recordMode))
        {
            Application.Run(form);
            if (form.Cancelled) return string.Empty;
            Rectangle r = form.Selection;
            string rect = r.Left + "," + r.Top + "," + r.Width + "," + r.Height;
            if (!recordMode) return rect;
            return rect + "|" + form.Format + "|" + (form.Sound ? "1" : "0") + "|" + (form.Mic ? "1" : "0");
        }
    }

    /// <summary>
    /// 挂一个录制区域标识，直到 stopFile 出现（或进程被杀）。
    /// requestFile 非空时额外在桌面顶部显示可点击的「停止」条，点击写 requestFile。
    /// </summary>
    public static void Indicator(int areaX, int areaY, int areaW, int areaH, int x, int y, int w, int h, string stopFile, string requestFile, long startedAt)
    {
        Rectangle area = new Rectangle(areaX, areaY, areaW, areaH);
        Rectangle target = new Rectangle(x, y, w, h);
        using (IndicatorForm form = new IndicatorForm(area, target, stopFile ?? string.Empty, requestFile ?? string.Empty, startedAt))
        {
            Application.Run(form);
        }
    }

    /// <summary>录制前的倒计时：在选区中央显示 seconds 秒，结束后返回。</summary>
    public static void Countdown(int areaX, int areaY, int areaW, int areaH,
        int x, int y, int w, int h, int seconds)
    {
        Rectangle area = new Rectangle(areaX, areaY, areaW, areaH);
        Rectangle target = new Rectangle(x, y, w, h);
        using (CountdownForm form = new CountdownForm(area, target, seconds))
        {
            Application.Run(form);
        }
    }
}
