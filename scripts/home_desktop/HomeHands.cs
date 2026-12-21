// Tary's hands on the home PC: screen capture, mouse, keyboard, and her hand drawn over the screen.
// Loaded by home_hands.ps1 with Add-Type (C# 5, .NET Framework). No network, no files except the hand image.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Windows.Automation;
using System.Collections.Generic;

public static class HomeHands
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc fn, IntPtr mod, uint thread);
    [DllImport("user32.dll", SetLastError = true)] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr hwnd, uint dwAffinity);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr proc, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int infoClass, out int info, int len, out int retLen);
    [StructLayout(LayoutKind.Sequential)] struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr extra; }

    // Private extra-info tag stamped on every SendInput call so low-level hooks distinguish Tary's own input from physical human input.
    internal static readonly IntPtr AGENT_INPUT_TAG = new IntPtr(0x54415259);
    const uint WDA_EXCLUDEFROMCAPTURE = 0x00000011;

    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }

    const uint MOUSE = 0, KEYBOARD = 1;
    const uint LEFTDOWN = 0x2, LEFTUP = 0x4, RIGHTDOWN = 0x8, RIGHTUP = 0x10, MIDDLEDOWN = 0x20, MIDDLEUP = 0x40, WHEEL = 0x800, HWHEEL = 0x1000;
    const uint KEYUP = 0x2, UNICODE = 0x4, EXTENDED = 0x1;

    public static int Width, Height;
    static int OriginX, OriginY;
    static bool HasCursorPosition;
    static string MonitorLayout()
    {
        var entries = new List<string>();
        foreach (var screen in Screen.AllScreens) entries.Add(screen.DeviceName + ":" + screen.Bounds.ToString());
        entries.Sort(StringComparer.Ordinal);
        return string.Join("|", entries.ToArray());
    }
    static string InitialLayout;
    static void CheckLayout()
    {
        if (GetSystemMetrics(76) != OriginX || GetSystemMetrics(77) != OriginY ||
            GetSystemMetrics(78) != Width || GetSystemMetrics(79) != Height || MonitorLayout() != InitialLayout)
            throw new InvalidOperationException("Display layout changed; reconnect Tary Hands and observe again.");
    }
    static void SendChecked(INPUT[] inputs)
    {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) != inputs.Length)
        {
            IntPtr fg = GetForegroundWindow();
            if (fg != IntPtr.Zero && IsElevatedWindow(fg))
                throw new InvalidOperationException("elevated_window");
            throw new InvalidOperationException("Windows rejected input (possibly a protected or elevated window).");
        }
    }

    // ---- Elevated / UIPI window integrity cache (3-second TTL per PID) -----------------------
    static readonly object integrityLock = new object();
    static readonly Dictionary<uint, long> integrityExpires = new Dictionary<uint, long>();
    static readonly Dictionary<uint, bool> integrityElevated = new Dictionary<uint, bool>();
    static bool selfElevatedChecked;
    static bool selfElevated;

    static bool IsProcessElevated(IntPtr procHandle)
    {
        IntPtr token = IntPtr.Zero;
        if (!OpenProcessToken(procHandle, 0x0008 /* TOKEN_QUERY */, out token)) return false;
        try
        {
            int elev = 0, retLen = 0;
            if (GetTokenInformation(token, 20 /* TokenElevation */, out elev, sizeof(int), out retLen))
                return elev != 0;
            return false;
        }
        finally { CloseHandle(token); }
    }

    static bool IsSelfElevated()
    {
        if (!selfElevatedChecked)
        {
            try { selfElevated = IsProcessElevated(System.Diagnostics.Process.GetCurrentProcess().Handle); } catch { selfElevated = false; }
            selfElevatedChecked = true;
        }
        return selfElevated;
    }

    /** True when `hwnd` belongs to an elevated (Administrator) process while Tary is running non-elevated. */
    public static bool IsElevatedWindow(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero || IsSelfElevated()) return false;
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        if (pid == 0 || pid == (uint)System.Diagnostics.Process.GetCurrentProcess().Id) return false;
        long now = Environment.TickCount;
        lock (integrityLock)
        {
            long exp;
            bool cached;
            if (integrityExpires.TryGetValue(pid, out exp) && now - exp < 0 && integrityElevated.TryGetValue(pid, out cached))
                return cached;
        }
        bool elevated = false;
        IntPtr hProc = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
        if (hProc == IntPtr.Zero)
        {
            // ERROR_ACCESS_DENIED (5) when querying another desktop window's process usually means higher integrity/PPL.
            if (Marshal.GetLastWin32Error() == 5) elevated = true;
        }
        else
        {
            try { elevated = IsProcessElevated(hProc); }
            finally { CloseHandle(hProc); }
        }
        lock (integrityLock)
        {
            integrityExpires[pid] = now + 3000;
            integrityElevated[pid] = elevated;
        }
        return elevated;
    }

    static HandForm hand;
    static OverlayForm overlay;

    /** Everything that reads or moves the real mouse, keyboard and windows, in one place, so a test can run every rule below without touching either. */
    internal class Pc
    {
        public virtual POINT Cursor() { POINT p; if (!GetCursorPos(out p)) throw new InvalidOperationException("Cursor position unavailable."); return p; }
        public virtual void Place(int px, int py) { if (!SetCursorPos(px, py)) throw new InvalidOperationException("Windows rejected cursor movement."); HandAt(px, py); }
        public virtual void Mouse(uint flags, uint data)
        {
            var i = new INPUT[1];
            i[0].type = MOUSE; i[0].u.mi.dwFlags = flags; i[0].u.mi.mouseData = data; i[0].u.mi.dwExtraInfo = AGENT_INPUT_TAG;
            SendChecked(i);
        }
        public virtual void Key(ushort vk, bool up)
        {
            var i = new INPUT[1];
            i[0].type = KEYBOARD; i[0].u.ki.wVk = vk;
            uint f = up ? KEYUP : 0;
            if (vk == 0x2E || vk == 0x2D || (vk >= 0x21 && vk <= 0x28) || vk == 0x5B) f |= EXTENDED;
            i[0].u.ki.dwFlags = f; i[0].u.ki.dwExtraInfo = AGENT_INPUT_TAG;
            SendChecked(i);
        }
        /** Typed as a Unicode character, so the keyboard layout does not matter. */
        public virtual void Letter(char c)
        {
            var i = new INPUT[2];
            i[0].type = KEYBOARD; i[0].u.ki.wScan = c; i[0].u.ki.dwFlags = UNICODE; i[0].u.ki.dwExtraInfo = AGENT_INPUT_TAG;
            i[1].type = KEYBOARD; i[1].u.ki.wScan = c; i[1].u.ki.dwFlags = UNICODE | KEYUP; i[1].u.ki.dwExtraInfo = AGENT_INPUT_TAG;
            SendChecked(i);
        }
        public virtual void Layout() { CheckLayout(); }
        public virtual bool OnMonitor(int px, int py)
        {
            foreach (var screen in Screen.AllScreens) if (screen.Bounds.Contains(px, py)) return true;
            return false;
        }
        public virtual bool Locked() { return HomeHands.Locked(); }
        public virtual IntPtr Front() { return GetForegroundWindow(); }
        public virtual string ProcessOf(IntPtr h) { return HomeHands.ProcessOf(h); }
        /** Throws when what is really under this screen point is his to press, or cannot be read. */
        public virtual void Target(int px, int py, bool left) { LeaveHisAt(px, py, left); }
        /** Throws when Enter or Space would press something that is his, or that cannot be read. */
        public virtual void FocusRule(bool enter) { LeaveHisFocus(enter); }
        internal virtual Box Focus() { return FocusBox(); }
    }
    internal static Pc pc = new Pc();

    /** Her 0-based point on the whole desktop to a real screen point. The only place the desktop's origin is added. */
    public static POINT ToScreen(int x, int y)
    {
        POINT p;
        p.X = Math.Max(0, Math.Min(Width - 1, x)) + OriginX;
        p.Y = Math.Max(0, Math.Min(Height - 1, y)) + OriginY;
        return p;
    }

    // ---- He spoke: nothing that was already asked for may still happen -----------------------
    // "halt" is read the moment it arrives (HandsInput), also while a step is running. A step
    // that was asked for before he spoke stays refused after the halt is lifted again.
    static volatile bool haltOn;
    static int halts, requestHalts;
    public static int Halts { get { return Thread.VolatileRead(ref halts); } }
    public static void Halt(bool on)
    {
        if (!on) { haltOn = false; return; }
        haltOn = true;
        Interlocked.Increment(ref halts);
        LetGo();
    }
    /** The step about to run was asked for when this many halts had been seen. */
    public static void TakeRequest(int seen) { requestHalts = seen; }
    public static bool Halted() { return haltOn || requestHalts != Halts; }

    // ---- A held button is always let go ------------------------------------------------------
    static readonly object buttonLock = new object();
    static bool held;
    /** Lets go of the mouse button if she is holding it. True when she was. */
    public static bool LetGo()
    {
        lock (buttonLock)
        {
            if (!held) return false;
            try { pc.Mouse(LEFTUP, 0); held = false; } catch { }
            return true;
        }
    }

    /** Asked right before anything is pressed: he has not stopped her, spoken, locked the PC or taken the mouse/keyboard. */
    static void StillOurs()
    {
        if (stopped) throw new Exception("owner_stopped");
        if (Halted()) throw new Exception("he_spoke");
        if (pc.Locked()) throw new Exception("locked");
        if (hisPhysicalInput) throw new Exception("owner_physical_input");
        if (NeedsFreshPicture()) throw new Exception("fresh_picture_required");
        if (!HasCursorPosition) return;
        POINT p = pc.Cursor();
        if (Math.Abs(p.X - LastX) > 12 || Math.Abs(p.Y - LastY) > 12) { MarkTakeover(false); throw new Exception("owner_moved"); }
    }

    /** The same refusals once part of the step has happened, in words that never read as "run it again". */
    static Exception Partway(Exception e, string what)
    {
        if (e.Message == "owner_moved" || e.Message == "owner_physical_input" || e.Message == "fresh_picture_required") return new Exception("owner_moved_partway");
        if (e.Message == "he_spoke") return new Exception("he spoke, so I stopped partway through " + what + ". Listen to him first");
        return e;
    }

    // ---- Asking Windows, with an honest "I do not know" ----------------------------------------
    /** The answer, or null when Windows did not give one in time or the question failed. Uses ThreadPool (MTA) to avoid per-char OS thread overhead. */
    internal static T Ask<T>(int ms, Func<T> ask) where T : class
    {
        T got = null;
        var done = new ManualResetEventSlim(false);
        ThreadPool.QueueUserWorkItem(_ =>
        {
            try { T a = ask(); Interlocked.Exchange(ref got, a); }
            catch { }
            finally { try { done.Set(); } catch { } }
        });
        return done.Wait(ms) ? got : null;
    }

    /** Asks twice at most. No answer is a refusal, never a yes. */
    internal static T Sure<T>(int ms, Func<T> ask, string unknown) where T : class
    {
        T a = Ask(ms, ask) ?? Ask(ms, ask);
        if (a == null) throw new Exception(unknown);
        return a;
    }

    const string UNKNOWN_SPOT = "I could not tell what is really under the pointer, so I did not press it. Look at the screen again, and if it stays like this leave it to him";
    const string UNKNOWN_FOCUS = "I could not tell where the cursor is, so I did not press or type anything there. Look at the screen again, and if it stays like this leave it to him";

    /**
     * Older Windows programs say what their buttons are only through Windows' own extra readers,
     * which are not loaded by themselves here: without them a "Delete" button reads as a plain pane.
     */
    public static void ReadClassicControls()
    {
        try
        {
            ClientSettings.RegisterClientSideProviderAssembly(new System.Reflection.AssemblyName(
                "UIAutomationClientsideProviders, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35"));
        }
        catch { /* newer apps still read without it */ }
    }

    public static void Init(string handPng)
    {
        // Per-monitor DPI aware (v2) so pixels stay physical if he changes scaling; older Windows: system aware.
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { SetProcessDPIAware(); }
        OriginX = GetSystemMetrics(76);
        OriginY = GetSystemMetrics(77);
        Width = GetSystemMetrics(78);
        Height = GetSystemMetrics(79);
        if (Width <= 0 || Height <= 0) throw new InvalidOperationException("No interactive desktop.");
        InitialLayout = MonitorLayout();
        // Without his Escape-twice stop she does not start at all.
        if (!StartEscWatch()) throw new InvalidOperationException("Windows did not let me start both keyboard (Escape stop) and mouse takeover hooks, so my hands did not start.");
        ReadClassicControls();
        if (!string.IsNullOrEmpty(handPng) && File.Exists(handPng))
        {
            var ready = new ManualResetEvent(false);
            var t = new Thread(() =>
            {
                hand = new HandForm(handPng);
                hand.HandleCreated += (s, e) => ready.Set();
                Application.Run(hand);
            });
            t.IsBackground = true;
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            ready.WaitOne(5000);
        }
    }

    /**
     * JPEG of the whole virtual desktop, scaled so its width is at most maxW (~5x smaller than PNG, so
     * each step uploads faster). Her hand stays up: it is a layered window, and CopyFromScreen without
     * CAPTUREBLT leaves layered windows out, so it is never in her own picture and never flickers.
     */
    public static string Screenshot(int maxW)
    {
        CheckLayout();
        long pictureGeneration = BeginPicture();
        {
            using (var full = new Bitmap(Width, Height, PixelFormat.Format24bppRgb))
            {
                // Her hand is her brand: he, a screen share and a recording always see it. Only her
                // own picture must not, or it would cover the very control she just pressed (seen
                // live in testing: this Windows build captures the layered hand window). So it
                // blinks out for one frame while she looks, then comes straight back.
                bool handWasUp = HideHandForCapture();
                try { using (var g = Graphics.FromImage(full)) g.CopyFromScreen(OriginX, OriginY, 0, 0, new Size(Width, Height)); }
                finally { if (handWasUp) RestoreHandAfterCapture(); }
                Bitmap outBmp = full;
                if (maxW > 0 && Width > maxW)
                {
                    int h = (int)Math.Round(Height * (maxW / (double)Width));
                    outBmp = new Bitmap(maxW, h, PixelFormat.Format24bppRgb);
                    using (var g2 = Graphics.FromImage(outBmp))
                    {
                        g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g2.DrawImage(full, 0, 0, maxW, h);
                    }
                }
                using (var ms = new MemoryStream())
                {
                    // PNG, not JPEG: Gemini computer use refuses a function response whose image is
                    // not image/png (400 INVALID_ARGUMENT, seen live in testing).
                    outBmp.Save(ms, ImageFormat.Png);
                    if (!ReferenceEquals(outBmp, full)) outBmp.Dispose();
                    string picture = Convert.ToBase64String(ms.ToArray());
                    CompletePicture(pictureGeneration);
                    return picture;
                }
            }
        }
    }

    /**
     * One frame of her live view (streaming hands): JPEG, no waiting for the screen to settle,
     * and her hand stays in the picture, so it never blinks and she sees her own pointer the way
     * he does. Small and quick so about one a second costs little.
     */
    public static string Frame(int maxW, int quality)
    {
        CheckLayout();
        long pictureGeneration = BeginPicture();
        using (var full = new Bitmap(Width, Height, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(full)) g.CopyFromScreen(OriginX, OriginY, 0, 0, new Size(Width, Height));
            Bitmap outBmp = full;
            if (maxW > 0 && Width > maxW)
            {
                int h = (int)Math.Round(Height * (maxW / (double)Width));
                outBmp = new Bitmap(maxW, h, PixelFormat.Format24bppRgb);
                using (var g2 = Graphics.FromImage(outBmp))
                {
                    g2.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    g2.DrawImage(full, 0, 0, maxW, h);
                }
            }
            using (var ms = new MemoryStream())
            using (var ep = new EncoderParameters(1))
            {
                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(30, Math.Min(95, quality)));
                outBmp.Save(ms, Jpeg(), ep);
                if (!ReferenceEquals(outBmp, full)) outBmp.Dispose();
                string picture = Convert.ToBase64String(ms.ToArray());
                CompletePicture(pictureGeneration);
                return picture;
            }
        }
    }

    static ImageCodecInfo jpeg;
    static ImageCodecInfo Jpeg()
    {
        if (jpeg == null) foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
        return jpeg;
    }

    /** Parallel screen frame + UIA controls + foreground window in one IPC round-trip. */
    public static Dictionary<string, string> Observe(int maxW, int quality, int maxElements, int timeoutMs)
    {
        string jpg = "";
        string els = "";
        string front = "";
        Exception frameErr = null;
        var tFrame = new Thread(() =>
        {
            try { jpg = Frame(maxW, quality); }
            catch (Exception e) { frameErr = e; }
        });
        var tEls = new Thread(() =>
        {
            try { els = Elements(maxElements, timeoutMs); }
            catch { els = ""; }
        });
        tFrame.IsBackground = true;
        tEls.IsBackground = true;
        tEls.SetApartmentState(ApartmentState.MTA);
        tFrame.Start();
        tEls.Start();
        try { front = Foreground(true); } catch { front = ""; }
        tFrame.Join();
        tEls.Join(Math.Max(200, timeoutMs + 200));
        if (frameErr != null) throw frameErr;
        var res = new Dictionary<string, string>();
        res["jpg"] = jpg;
        res["elements"] = els;
        res["foreground"] = front;
        return res;
    }

    /** A tiny grey copy of the screen, to tell "still changing" from "settled" cheaply (LockBits, ~10x faster than GetPixel). */
    static byte[] Thumb()
    {
        int sw = 96;
        int sh = Math.Max(1, sw * Height / Math.Max(1, Width));
        using (var full = new Bitmap(Width, Height, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(full)) g.CopyFromScreen(OriginX, OriginY, 0, 0, new Size(Width, Height));
            using (var small = new Bitmap(sw, sh, PixelFormat.Format24bppRgb))
            {
                using (var g2 = Graphics.FromImage(small))
                {
                    g2.InterpolationMode = InterpolationMode.NearestNeighbor;
                    g2.PixelOffsetMode = PixelOffsetMode.Half;
                    g2.DrawImage(full, 0, 0, sw, sh);
                }
                var data = small.LockBits(new Rectangle(0, 0, sw, sh), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
                try
                {
                    int stride = data.Stride;
                    var raw = new byte[stride * sh];
                    Marshal.Copy(data.Scan0, raw, 0, raw.Length);
                    var b = new byte[sw * sh];
                    for (int y = 0; y < sh; y++)
                    {
                        int row = y * stride;
                        int dst = y * sw;
                        for (int x = 0; x < sw; x++)
                        {
                            int o = row + x * 3;
                            b[dst + x] = (byte)((raw[o] + raw[o + 1] + raw[o + 2]) / 3);
                        }
                    }
                    return b;
                }
                finally { small.UnlockBits(data); }
            }
        }
    }

    static bool Close(byte[] a, byte[] b)
    {
        if (a.Length != b.Length) return false;
        int off = 0;
        for (int i = 0; i < a.Length; i++) if (Math.Abs(a[i] - b[i]) > 12) off++;
        return off <= a.Length / 400; // a blinking caret or a spinner pixel still counts as settled
    }

    /**
     * Waits until the screen stops changing (two close thumbnails 80 ms apart), at least minMs and at
     * most maxMs. Replaces a fixed 600 ms: quick screens are read sooner, slow pages get longer.
     */
    public static int Settle(int minMs, int maxMs)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        Thread.Sleep(Math.Max(0, minMs));
        byte[] prev = Thumb();
        while (sw.ElapsedMilliseconds < maxMs)
        {
            Thread.Sleep(80);
            byte[] next = Thumb();
            if (Close(prev, next)) break;
            prev = next;
        }
        return (int)sw.ElapsedMilliseconds;
    }

    public static int LastX = -1, LastY = -1;

    /** He took the mouse or keyboard since her last action (click/scroll/key or >12 px move), or is moving it as she starts. */
    public static bool OwnerMoved()
    {
        if (hisPhysicalInput) return true;
        if (!HasCursorPosition)
        {
            // Nothing to compare with yet: a brief look whether it is moving now.
            if (MouseBusy(100)) { MarkTakeover(false); return true; }
            Remember();
            return false;
        }
        POINT p = pc.Cursor();
        bool moved = Math.Abs(p.X - LastX) > 12 || Math.Abs(p.Y - LastY) > 12;
        if (moved) MarkTakeover(false);
        return moved;
    }

    // A resume never substitutes for an image. Match the successful capture to the input
    // generation so a click/key arriving while a frame is captured cannot clear its fence.
    static readonly object pictureLock = new object();
    static volatile bool needsFreshPicture;
    static long pictureGeneration;
    public static bool NeedsFreshPicture() { return needsFreshPicture; }
    public static bool PhysicalTakeover() { return hisPhysicalInput; }
    internal static void MarkTakeover(bool physical)
    {
        lock (pictureLock)
        {
            if (physical) hisPhysicalInput = true;
            needsFreshPicture = true;
            pictureGeneration++;
        }
    }
    internal static long BeginPicture() { lock (pictureLock) return pictureGeneration; }
    internal static void CompletePicture(long generation)
    {
        lock (pictureLock)
            if (generation == pictureGeneration && !hisPhysicalInput && !stopped) needsFreshPicture = false;
    }
    static void ResumePictureFence(bool resetStop)
    {
        lock (pictureLock)
        {
            if (hisPhysicalInput || needsFreshPicture || (resetStop && stopped))
            {
                needsFreshPicture = true;
                pictureGeneration++;
            }
            hisPhysicalInput = false;
            if (resetStop) stopped = false;
        }
    }

    /** Talk mode: is he moving the mouse right now (two looks, a moment apart)? Not knowing counts as yes. */
    public static bool MouseBusy(int ms)
    {
        try
        {
            POINT a = pc.Cursor();
            Thread.Sleep(ms);
            POINT b = pc.Cursor();
            return Math.Abs(a.X - b.X) > 3 || Math.Abs(a.Y - b.Y) > 3;
        }
        catch { return true; }
    }

    /**
     * What is under a screen point, from Windows accessibility: 'Button "Mute"'. Asked just before
     * she clicks, so she is told what she really pressed and can catch a wrong click herself.
     * A bare text or picture inside a button or link is reported as that button or link.
     * Empty when Windows cannot say within the time allowed; it never holds her up longer.
     */
    public static string ElementAt(int x, int y, int timeoutMs)
    {
        POINT spot = ToScreen(x, y); // her point in, screen points from here on
        x = spot.X; y = spot.Y;
        string listedHit = "";
        try { listedHit = ListedAt(x, y); } catch { }
        if (listedHit.Length > 0) return listedHit;
        string found = "";
        var t = new Thread(() =>
        {
            try
            {
                var el = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                if (el == null) return;
                var c = el.Current;
                if (c.ProcessId == System.Diagnostics.Process.GetCurrentProcess().Id) return;
                var walker = TreeWalker.ControlViewWalker;
                var at = el;
                for (int up = 0; up < 3; up++)
                {
                    var ct = at.Current.ControlType;
                    bool passive = ct == ControlType.Text || ct == ControlType.Image || ct == ControlType.Group || ct == ControlType.Custom || ct == ControlType.Pane;
                    if (!passive) break;
                    var parent = walker.GetParent(at);
                    if (parent == null) break;
                    var pt = parent.Current.ControlType;
                    bool actionable = pt == ControlType.Button || pt == ControlType.Hyperlink || pt == ControlType.MenuItem || pt == ControlType.TabItem || pt == ControlType.ListItem || pt == ControlType.CheckBox || pt == ControlType.SplitButton;
                    at = parent;
                    if (actionable) break;
                }
                var use = at.Current;
                bool landed = use.ControlType == ControlType.Button || use.ControlType == ControlType.Hyperlink || use.ControlType == ControlType.MenuItem || use.ControlType == ControlType.TabItem || use.ControlType == ControlType.ListItem || use.ControlType == ControlType.CheckBox || use.ControlType == ControlType.SplitButton;
                // A bare pane or page says nothing useful: stay silent rather than confuse her.
                if (!landed && !(c.ControlType == ControlType.Edit || c.ControlType == ControlType.ComboBox || c.ControlType == ControlType.RadioButton || c.ControlType == ControlType.TreeItem)) return;
                if (!landed) use = c;
                string name = (use.Name ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
                if (name.Length == 0 && c.Name != null) name = c.Name.Replace("\r", " ").Replace("\n", " ").Trim();
                if (name.Length == 0) return;
                if (name.Length > 70) name = name.Substring(0, 70);
                string type = use.ControlType.ProgrammaticName.Replace("ControlType.", "");
                found = type + " \"" + name + "\"";
            }
            catch { }
        });
        t.IsBackground = true;
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
        t.Join(Math.Max(20, timeoutMs));
        return found;
    }

    /**
     * "part|process|title" of the window under a screen point, so she knows whose window a click
     * would land in before she clicks. part is "close", "minimize" or "maximize" when the point is
     * on that title-bar button, else empty. Her own pointer window answers as nothing.
     */
    public static string WindowAt(int x, int y)
    {
        POINT p = ToScreen(x, y);
        x = p.X; y = p.Y;
        IntPtr child = WindowFromPoint(p);
        if (child == IntPtr.Zero) return "||";
        IntPtr top = GetAncestor(child, 2);
        if (top == IntPtr.Zero) top = child;
        uint pid;
        GetWindowThreadProcessId(top, out pid);
        if (pid == (uint)System.Diagnostics.Process.GetCurrentProcess().Id) return "||";
        string name = "";
        try { name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { }
        var sb = new System.Text.StringBuilder(256);
        GetWindowText(top, sb, 256);
        string part = "";
        IntPtr res;
        IntPtr where = (IntPtr)(((y & 0xFFFF) << 16) | (x & 0xFFFF));
        if (SendMessageTimeout(top, 0x0084, IntPtr.Zero, where, 0x0002, 120, out res) != IntPtr.Zero)
        {
            long code = res.ToInt64();
            if (code == 20) part = "close"; else if (code == 8) part = "minimize"; else if (code == 9) part = "maximize";
        }
        return part + "|" + name + "|" + sb.ToString();
    }

    /** Talk mode: he took the mouse and then asked for something new, so she may act again from wherever it is. */
    public static void Forget() { HasCursorPosition = false; ResumePictureFence(false); }

    static void Remember() { POINT p = pc.Cursor(); LastX = p.X; LastY = p.Y; HasCursorPosition = true; }

    /** The screen is locked or on a secure desktop (UAC prompt, Ctrl+Alt+Del): never act there. */
    public static bool Locked()
    {
        IntPtr h = OpenInputDesktop(0, false, 0x0100);
        if (h == IntPtr.Zero) return true;
        CloseDesktop(h);
        return false;
    }

    public static void Move(int x, int y)
    {
        pc.Layout();
        if (pc.Locked()) throw new InvalidOperationException("Desktop locked.");
        if (x < 0 || y < 0 || x >= Width || y >= Height) throw new ArgumentOutOfRangeException("point");
        POINT to = ToScreen(x, y);
        if (!pc.OnMonitor(to.X, to.Y)) throw new InvalidOperationException("Target is in a gap between monitors.");
        pc.Place(to.X, to.Y);
        POINT actual = pc.Cursor();
        if (actual.X != to.X || actual.Y != to.Y) throw new InvalidOperationException("Windows did not reach the requested target.");
        // Where she put it, not where it is after the pause: if he moves it now, the next check sees that.
        LastX = to.X; LastY = to.Y; HasCursorPosition = true;
        Thread.Sleep(40);
    }

    // ---- The browser's own "may this site use your microphone?" pop-ups are his to answer ----
    // Seen live in testing: she pressed "Block" on one without being asked. Only the browser's own
    // buttons count; an "Allow" inside a web page or an app's page is an ordinary button.
    const string HIS_PERMISSION = "that button answers the browser's permission question (Allow or Block), and only the owner answers those. Leave it, tell him it is waiting, and do not answer it another way";
    static readonly System.Text.RegularExpressions.Regex PermissionName = new System.Text.RegularExpressions.Regex(
        "^(allow|block|deny|don.?t allow|never allow|always allow)( this time| once| always| while (visiting|using) (the|this) site| on every visit| for this site)?$",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    public static bool PermissionWords(string name) { return PermissionName.IsMatch((name ?? "").Trim()); }

    static bool BrowserWindow(IntPtr h)
    {
        if (h == IntPtr.Zero) return false;
        IntPtr top = GetAncestor(h, 2);
        var cls = new System.Text.StringBuilder(64);
        GetClassName(top == IntPtr.Zero ? h : top, cls, 64);
        return cls.ToString().StartsWith("Chrome_WidgetWin") || cls.ToString().StartsWith("Mozilla");
    }

    /** True when this element, or the button it sits in, is one of those buttons and is not part of a page. */
    public static bool AnswersPermission(AutomationElement el)
    {
        var walker = TreeWalker.ControlViewWalker;
        bool named = false;
        var at = el;
        for (int up = 0; at != null && up < 40; up++)
        {
            var ct = at.Current.ControlType;
            if (ct == ControlType.Document) return false;
            if (up < 3 && ct == ControlType.Button && PermissionWords(at.Current.Name)) named = true;
            if (up >= 2 && !named) return false;
            at = walker.GetParent(at);
        }
        return named;
    }

    // ---- The real button decides, not what she thinks it is -------------------------------
    // Her own words for a step are checked before it gets here (policy.ts). This asks Windows what
    // is really under the pointer, or what Enter would really press, right before it is pressed.
    // Approved is set only while a step he said yes to is running.
    public static bool Approved;

    static readonly System.Text.RegularExpressions.Regex HisWords = new System.Text.RegularExpressions.Regex(
        "\\b(pay|payment|purchase|buy|checkout|check out|place (your )?order|order now|confirm order|submit|send|delete|erase|uninstall|empty (the )?(recycle bin|trash|bin)|factory reset|reset this pc|wire|transfer|sign[- ]?in|log[- ]?in|sign[- ]?up|publish"
        + "|(move|throw)\\b.{0,40}\\b(to|in|into) (the )?(recycle bin|recycling bin|trash|bin)|unsubscribe|discard|don.?t save|permanently|donate"
        + "|(remove|close|deactivate|disable|cancel) (my |your |this |the )?(account|subscription|membership|plan)"
        + "|continue with (google|apple|facebook|microsoft|github|twitter|x|email|sso))\\b|^(post|post now|tweet|reply all)$",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);
    static readonly System.Text.RegularExpressions.Regex MessageBoxName = new System.Text.RegularExpressions.Regex(
        "^(?!.*\\b(search|find|filter|body)\\b).*\\b(message|reply|comment|chat|sms)\\b",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant | System.Text.RegularExpressions.RegexOptions.Singleline);

    /** Would pressing this send, pay, delete or sign in? A long link or menu line is a title to open, not a button. */
    public static bool HisToPress(string kind, string name)
    {
        string k = (kind ?? "").ToLowerInvariant();
        string n = (name ?? "").Trim();
        bool link = k == "hyperlink" || k == "link";
        int most = link ? 4 : k == "button" || k == "splitbutton" || k == "menuitem" ? 10 : 0;
        if (most == 0 || n.Length == 0) return false;
        int words = n.Split(new[] { ' ', '\n', '\r', '\t' }, StringSplitOptions.RemoveEmptyEntries).Length;
        // "Sign in to your work account", "Already have an account? Log in": longer, and still the way in.
        if (link && words > most) return words <= 10 && SignInLink.IsMatch(n);
        return words <= most && HisWords.IsMatch(n);
    }

    static readonly System.Text.RegularExpressions.Regex SignInLink = new System.Text.RegularExpressions.Regex(
        "^(please )?(sign|log)[- ]?(in|up)\\b|\\b(sign|log)[- ]?(in|up)( here| now)?[.!]?$|^continue with (google|apple|facebook|microsoft|github|twitter|x|email|sso)\\b",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    static readonly System.Text.RegularExpressions.Regex AgreeWords = new System.Text.RegularExpressions.Regex(
        "^(yes|yes to all|ok|continue|confirm|proceed|remove|move)$",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    /** "Yes" in a Windows box called "Delete File" deletes, though the button does not say so. */
    public static bool AgreesToHis(string name, string dialogTitle)
    {
        return AgreeWords.IsMatch((name ?? "").Replace("&", "").Trim()) && HisWords.IsMatch(dialogTitle ?? "");
    }

    /** The title of the ordinary Windows dialog this window is, or is part of; else "". */
    static string DialogTitle(IntPtr h)
    {
        IntPtr top = GetAncestor(h, 2);
        if (top == IntPtr.Zero) top = h;
        var sb = new System.Text.StringBuilder(256);
        GetClassName(top, sb, 256);
        if (sb.ToString() != "#32770") return "";
        sb.Length = 0;
        GetWindowText(top, sb, 256);
        return sb.ToString();
    }

    /** Enter in a box with this name sends a message to someone. */
    public static bool EnterSends(string name) { return MessageBoxName.IsMatch((name ?? "").Trim()); }

    static string KindOf(AutomationElement el) { return el.Current.ControlType.ProgrammaticName.Replace("ControlType.", ""); }

    /** The name of the button, link or menu line this element is, or sits in, when it is his to press; else "". */
    static string HisName(AutomationElement el, string dialogTitle)
    {
        var walker = TreeWalker.ControlViewWalker;
        var at = el;
        for (int up = 0; at != null && up < 5; up++)
        {
            string kind = KindOf(at);
            string name = at.Current.Name ?? "";
            if (HisToPress(kind, name) || (kind == "Button" && AgreesToHis(name, dialogTitle))) return Clip(name);
            if (kind != "Text" && kind != "Image" && kind != "Group" && kind != "Custom" && kind != "Pane") return "";
            at = walker.GetParent(at);
        }
        return "";
    }

    static Exception HisButton(string name)
    {
        if (name.Length > 40) name = name.Substring(0, 40);
        return new Exception("\"" + name + "\" is ready for him to press himself: it sends, pays, deletes or signs in. Do not try it another way");
    }

    /** What is at a screen point, seen through her own drawn hand. */
    static AutomationElement SeenAt(int px, int py)
    {
        var at = new System.Windows.Point(px, py);
        var el = AutomationElement.FromPoint(at);
        if (el == null || el.Current.ProcessId != System.Diagnostics.Process.GetCurrentProcess().Id) return el;
        if (!HideHandForCapture()) return el;
        try { return AutomationElement.FromPoint(at); } finally { RestoreHandAfterCapture(); }
    }

    /** `left`: a press. A right or middle click only opens a menu or a tab, so only the browser's permission buttons are held then. */
    static void LeaveHisAt(int px, int py, bool left)
    {
        POINT p; p.X = px; p.Y = py;
        IntPtr under = WindowFromPoint(p);
        bool browser = BrowserWindow(under);
        bool judge = left && !Approved;
        if (!browser && !judge) return;
        string dialog = DialogTitle(under);
        Refuse(Sure(700, () =>
        {
            var el = SeenAt(px, py);
            if (el == null) return null;
            if (browser && AnswersPermission(el)) return "permission";
            return "his:" + (judge ? HisName(el, dialog) : "");
        }, UNKNOWN_SPOT));
    }

    static void Refuse(string said)
    {
        if (said == "permission") throw new Exception(HIS_PERMISSION);
        if (said.Length > 4) throw HisButton(said.Substring(4));
    }

    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);

    /** What a dialog's answer about its default button means: a name, "" for "it has none", or null for "I do not know". */
    internal static string DefaultIn(bool answered, long res, Func<int, string> nameOf)
    {
        if (!answered) return null;
        return ((res >> 16) & 0xFFFF) != 0x534B ? "" : nameOf((int)(res & 0xFFFF));
    }

    /** The button Enter presses in an ordinary Windows dialog, whatever box the cursor is in; null when it cannot be told. */
    static string DialogDefault()
    {
        IntPtr h = GetForegroundWindow();
        var cls = new System.Text.StringBuilder(64);
        GetClassName(h, cls, 64);
        if (cls.ToString() != "#32770") return "";
        IntPtr res;
        bool answered = SendMessageTimeout(h, 0x0400, IntPtr.Zero, IntPtr.Zero, 0x0002, 120, out res) != IntPtr.Zero;
        return DefaultIn(answered, res.ToInt64(), id =>
        {
            IntPtr item = GetDlgItem(h, id);
            if (item == IntPtr.Zero) return null;
            // Through accessibility: another program's button does not give its words to GetWindowText.
            return (AutomationElement.FromHandle(item).Current.Name ?? "").Replace("&", "");
        });
    }

    /** Enter or Space would press whatever has the focus: never a button that is his, and Enter never sends a message. */
    static void LeaveHisFocus(bool enter)
    {
        IntPtr front = GetForegroundWindow();
        bool browser = BrowserWindow(front);
        if (Approved && !browser) return;
        string dialog = DialogTitle(front);
        Refuse(Sure(700, () =>
        {
            var el = AutomationElement.FocusedElement;
            if (el == null) return null;
            if (browser && AnswersPermission(el)) return "permission";
            if (Approved) return "his:";
            string kind = KindOf(el);
            string his = HisName(el, dialog);
            if (his.Length == 0 && enter && kind != "Button")
            {
                if (el.Current.IsPassword) his = "Sign in";
                else if ((kind == "Edit" || kind == "Document" || kind == "Group" || kind == "Custom" || kind == "ComboBox") && EnterSends(el.Current.Name)) his = "Enter in " + Clip(el.Current.Name);
                else { string d = DialogDefault(); if (d == null) return null; if (HisToPress("button", d) || AgreesToHis(d, dialog)) his = d; }
            }
            return "his:" + his;
        }, UNKNOWN_FOCUS));
    }

    /** The box the cursor is in. */
    internal class Box { public string Id = "", Kind = "", Name = ""; public bool Secret; public System.Windows.Rect R; }

    static Box FocusBox()
    {
        return Sure(700, () =>
        {
            var el = AutomationElement.FocusedElement;
            if (el == null) return null;
            var c = el.Current;
            string id = "";
            foreach (int part in el.GetRuntimeId()) id += part + ".";
            return new Box { Id = id, Kind = c.ControlType.ProgrammaticName.Replace("ControlType.", ""), Name = c.Name ?? "", Secret = c.IsPassword, R = c.BoundingRectangle };
        }, UNKNOWN_FOCUS);
    }

    static bool Writable(Box b) { return b.Kind == "Edit" || b.Kind == "Document"; }

    /** Some apps rebuild a box while it is typed into: the same kind and name in the same place is the same box. A box without a name has only its own identity. */
    static bool SameBox(Box a, Box b)
    {
        if (a.Id == b.Id) return true;
        if (a.Kind != b.Kind || a.Name.Length == 0 || a.Name != b.Name || a.R.IsEmpty || b.R.IsEmpty) return false;
        var both = System.Windows.Rect.Intersect(a.R, b.R);
        return !both.IsEmpty && both.Width * both.Height > 0.5 * Math.Min(a.R.Width * a.R.Height, b.R.Width * b.R.Height);
    }

    /** Never letters in a password box, and never half a text in one box and the rest in the next. */
    static void StillSameBox()
    {
        Box now = pc.Focus();
        if (now.Secret) throw new Exception(typed > 0
            ? "the cursor is in a password box now, so the typing stopped after " + typed + " characters. Only he types passwords"
            : "that box is for a password, and only he types those");
        // A spreadsheet cell opens its own editor at the first letter, and Enter goes on to the next cell.
        bool cell = typingCell && ((typingBox.Kind == "DataItem" && Writable(now)) || (afterLine && (now.Kind == "DataItem" || Writable(now))));
        if (typingBox != null && !cell && !SameBox(typingBox, now))
            throw new Exception("the cursor moved to another box, so the typing stopped after " + typed + " characters. Look at the screen: part of the text may be in the first box");
        if (typingBox == null) typingCell = now.Kind == "DataItem";
        typingBox = now;
    }

    // ---- The window the guard saw is the window that gets the keys -----------------------------
    static IntPtr guardSaw;
    static Box guardBox; // and the box the cursor was in then, when it was one to write in
    static void GuardDone() { guardSaw = IntPtr.Zero; guardBox = null; }
    static long winKeyAt = -100000;

    static void SameWindow()
    {
        if (guardSaw == IntPtr.Zero) return;
        IntPtr front = pc.Front();
        if (front == guardSaw) return;
        // She just opened Start, or Start handed over to its own search window.
        if (IsStart(pc.ProcessOf(front)) && (IsStart(pc.ProcessOf(guardSaw)) || Environment.TickCount - winKeyAt < 5000)) return;
        throw new Exception("another window came to the front just before this, so nothing was typed or pressed. Look at the screen first");
    }

    /** Everything that must hold at the instant of a press on a point. The pointer is already there. `also`: a check of the caller's own. */
    static void MayPress(bool left, Action also)
    {
        IntPtr front = pc.Front();
        for (int look = 0; ; look++)
        {
            pc.Target(LastX, LastY, left);
            if (also != null) also();
            StillOurs();
            if (pc.Front() != front) throw new Exception("another window came to the front, so I stopped before pressing. Look at the screen first");
            POINT p = pc.Cursor();
            if (p.X == LastX && p.Y == LastY) return;
            // A nudged mouse (under 12 px) goes back once, and then everything is looked at again.
            if (look > 0) throw new Exception("owner_moved");
            pc.Place(LastX, LastY);
        }
    }

    /** The press itself. Inside the lock, so a stop that arrives now either prevents it or comes after it. */
    static void ButtonDown(uint flags, bool hold)
    {
        lock (buttonLock)
        {
            if (stopped) throw new Exception("owner_stopped");
            if (Halted()) throw new Exception("he_spoke");
            held = hold;
            pc.Mouse(flags, 0);
        }
    }

    public static void Click(int x, int y, string button, int count) { Click(x, y, button, count, null); }

    static void Click(int x, int y, string button, int count, Action also)
    {
        LetGo();
        Move(x, y);
        uint down = LEFTDOWN, up = LEFTUP;
        if (button == "right") { down = RIGHTDOWN; up = RIGHTUP; }
        if (button == "middle") { down = MIDDLEDOWN; up = MIDDLEUP; }
        for (int n = 0; n < Math.Max(1, count); n++)
        {
            // Asked again before the second press: the first one may have put something new there.
            try { MayPress(down == LEFTDOWN, also); ButtonDown(down, false); }
            catch (Exception e) { if (n > 0) throw Partway(e, "the double click"); throw; }
            GuardDone();
            try { Thread.Sleep(30); } finally { pc.Mouse(up, 0); }
            Thread.Sleep(60);
        }
    }

    public static void Down(int x, int y)
    {
        LetGo();
        Move(x, y);
        MayPress(true, null);
        ButtonDown(LEFTDOWN, true);
        GuardDone();
    }

    public static void Up(int x, int y)
    {
        if (!held) throw new Exception("the mouse button was already let go");
        try { StillOurs(); Move(x, y); StillOurs(); }
        catch (Exception e) { throw Partway(e, "the drag"); }
        finally { LetGo(); }
    }

    public static void Drag(int x1, int y1, int x2, int y2)
    {
        Down(x1, y1);
        try
        {
            for (int s = 1; s <= 12; s++)
            {
                StillOurs();
                Move(x1 + (x2 - x1) * s / 12, y1 + (y2 - y1) * s / 12);
                Thread.Sleep(15);
            }
            StillOurs();
        }
        catch (Exception e) { throw Partway(e, "the drag"); }
        finally { LetGo(); }
    }

    public static void Scroll(int x, int y, string direction, int pixels)
    {
        Move(x, y);
        int notches = Math.Max(1, Math.Min(15, pixels / 100));
        bool horizontal = direction == "left" || direction == "right";
        int sign = (direction == "down" || direction == "left") ? -1 : 1;
        if (direction == "right") sign = 1;
        for (int n = 0; n < notches; n++)
        {
            try { StillOurs(); } catch (Exception e) { if (n > 0) throw Partway(e, "the scroll"); throw; }
            pc.Mouse(horizontal ? HWHEEL : WHEEL, unchecked((uint)(sign * 120)));
            Thread.Sleep(20);
        }
    }

    public static void Type(string text) { Type(text, true); }

    // Where a piece of typing began. Long text arrives in short pieces, so these last across them.
    static IntPtr typingIn; static int typed, keysBefore; static POINT mouseBefore; static Box typingBox; static bool typingCell, afterLine;
    static volatile int hisKeys;
    static bool spaceChecked; // once per text: asking Windows before every piece would slow long text down

    static bool IsStart(string proc)
    {
        string p = (proc ?? "").ToLowerInvariant();
        return p == "searchhost" || p == "startmenuexperiencehost" || p == "searchapp" || p == "searchui";
    }

    static string ProcessOf(IntPtr h)
    {
        uint pid; GetWindowThreadProcessId(h, out pid);
        try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
    }

    /** Checked before every letter: his Escape, his voice, his mouse, his keyboard, or another window in front ends the typing there. */
    public static void StillMayType()
    {
        if (stopped) throw new Exception("owner_stopped");
        if (Halted()) throw new Exception(typed > 0 ? "he spoke, so the typing stopped after " + typed + " characters. Listen to him first" : "he_spoke");
        if (pc.Locked()) throw new Exception("locked");
        if (hisKeys != keysBefore) { MarkTakeover(true); throw new Exception("owner_typing"); }
        if (hisPhysicalInput) throw new Exception(typed > 0 ? "owner_moved_typing" : "owner_physical_input");
        if (NeedsFreshPicture()) throw new Exception(typed > 0 ? "owner_moved_typing" : "fresh_picture_required");
        POINT now = pc.Cursor();
        if (Math.Abs(now.X - mouseBefore.X) > 12 || Math.Abs(now.Y - mouseBefore.Y) > 12) { MarkTakeover(false); throw new Exception(typed > 0 ? "owner_moved_typing" : "owner_moved"); }
        IntPtr front = pc.Front();
        if (front == typingIn) return;
        // Start hands over to its own search window at the first letter: that is the same place.
        if (IsStart(pc.ProcessOf(typingIn)) && IsStart(pc.ProcessOf(front))) { typingIn = front; typingBox = null; return; }
        throw new Exception("another window came to the front, so the typing stopped after " + typed + " characters. Look at the screen: part of the text may be in the first window");
    }

    /** `begin` is false for the later pieces of one long text. */
    public static void Type(string text, bool begin)
    {
        pc.Layout();
        if (begin)
        {
            SameWindow();
            typingIn = pc.Front(); typed = 0; keysBefore = hisKeys; mouseBefore = pc.Cursor();
            // The box the guard saw, or the one the cursor is in now.
            typingBox = guardSaw != IntPtr.Zero && guardSaw == typingIn ? guardBox : null;
            typingCell = typingBox != null && typingBox.Kind == "DataItem"; afterLine = false;
            spaceChecked = false;
        }
        StillMayType();
        StillSameBox();
        try { Letters(text); }
        catch (Exception e)
        {
            // Never a step to say yes to as a whole: that would type the first part twice.
            if (typed > 0 && e.Message.Contains("ready for him to press himself")) throw new Exception("part of the text is typed (" + typed + " characters), and then: " + e.Message);
            throw;
        }
    }

    static void Letters(string text)
    {
        bool line = text.IndexOf('\n') >= 0;
        if (line || (!spaceChecked && text.IndexOf(' ') >= 0)) { pc.FocusRule(line); spaceChecked = true; }
        foreach (char c in text)
        {
            if (c == '\r') continue;
            // Before every letter: a form can jump to its next box, or to the password, at any one of them.
            var took = System.Diagnostics.Stopwatch.StartNew();
            StillMayType();
            StillSameBox();
            StillMayType();
            if (c == '\t') { Press(new[] { 0x09 }, false, StillSameBox); typed++; afterLine = true; continue; }
            if (c == '\n') { Press(new[] { 0x0D }, false, StillSameBox); typed++; afterLine = true; continue; }
            pc.Letter(c);
            typed++; afterLine = false;
            Thread.Sleep((int)Math.Max(1, 8 - took.ElapsedMilliseconds));
        }
    }

    /** The Enter that belongs to the text just typed: only in the window and the box the text went into. */
    public static void EnterAfterTyping()
    {
        StillMayType();
        StillSameBox();
        Press(new[] { 0x0D }, false, StillSameBox);
    }

    /** Press a chord: all keys down in order, then up in reverse. */
    public static void Press(int[] vks) { Press(vks, true, null); }

    /** `last` is asked after everything else, right before the first key. */
    static void Press(int[] vks, bool asGuarded, Action last)
    {
        if (vks == null || vks.Length == 0) throw new Exception("no key was given");
        pc.Layout();
        if (pc.Locked()) throw new InvalidOperationException("Desktop locked.");
        Func<int, bool> has = v => Array.IndexOf(vks, v) >= 0;
        bool win = has(0x5B);
        IntPtr front = pc.Front();
        // The Windows key belongs to no window, so it may be pressed whatever is in front.
        if (asGuarded && !win) SameWindow();
        // Shift+Enter is a new line in a message box; Alt+Enter shows details. Neither presses a button.
        bool plain = !has(0x10) && !has(0x12);
        bool enter = has(0x0D);
        if (!win && !has(0x11) && !has(0x12) && Array.Exists(vks, v => v == 0x20 || (v >= 0x30 && v <= 0x5A) || v >= 0xBA) && pc.Focus().Secret)
            throw new Exception("that box is for a password, and only he types those");
        if (enter || has(0x20)) pc.FocusRule(enter && plain);
        if (last != null) last();
        var down = new List<int>();
        try
        {
            foreach (var v in vks)
            {
                // Before every key of a chord: a Ctrl that is already down is let go again without its letter.
                try
                {
                    StillOurs();
                    if (!win && pc.Front() != front) throw new Exception(down.Count > 0 ? "another window came to the front, so the keys were not finished. Look at the screen first" : "another window came to the front just before this, so nothing was typed or pressed. Look at the screen first");
                }
                catch (Exception e) { if (down.Count > 0) throw Partway(e, "the keys"); throw; }
                pc.Key((ushort)v, false); down.Add(v); Thread.Sleep(20);
            }
        }
        finally {
            Exception failure = null;
            for (int n = down.Count - 1; n >= 0; n--) {
                try { pc.Key((ushort)down[n], true); } catch (Exception e) { failure = e; }
            }
            if (win) winKeyAt = Environment.TickCount;
            GuardDone();
            if (failure != null) throw failure;
        }
    }

    /**
     * "process|title" of the window that has keyboard focus. The window is remembered: what she
     * types or presses next must go to the window this answer was about. `look` only looks.
     */
    public static string Foreground(bool look)
    {
        IntPtr h = pc.Front();
        if (!look)
        {
            guardSaw = h;
            Box b = Ask(300, () => pc.Focus());
            guardBox = b != null && (Writable(b) || b.Kind == "DataItem") ? b : null;
        }
        string name = pc.ProcessOf(h);
        var sb = new System.Text.StringBuilder(256);
        GetWindowText(h, sb, 256);
        return name + "|" + sb.ToString();
    }

    /**
     * The focused window's controls from Windows UI Automation (the accessibility tree), the idea
     * Windows-MCP and Microsoft UFO are built on. One line each: type, name, state, centre in the
     * same 0-1000 grid she clicks in. Capped in count and time so a huge window never stalls her.
     */
    class Found { public AutomationElement El; public string Kind, Name, State; public int X, Y; public System.Windows.Rect R; public bool InPage; }

    static string KindWord(ControlType ct)
    {
        if (ct == ControlType.Button) return "button";
        if (ct == ControlType.CheckBox) return "checkbox";
        if (ct == ControlType.RadioButton) return "radio";
        if (ct == ControlType.Edit) return "textbox";
        if (ct == ControlType.ComboBox) return "dropdown";
        if (ct == ControlType.MenuItem) return "menuitem";
        if (ct == ControlType.TabItem) return "tab";
        if (ct == ControlType.ListItem) return "listitem";
        if (ct == ControlType.Hyperlink) return "link";
        if (ct == ControlType.TreeItem) return "treeitem";
        if (ct == ControlType.Slider) return "slider";
        return null;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);

    public static string Elements(int max, int timeoutMs)
    {
        // In a browser (and in apps built like one: Claude, Discord, Steam) the window's own tabs
        // and toolbar come first in the tree and used to fill the list before the page was reached.
        // The page's own controls, as the site declares them for accessibility, now come first in
        // the count: a few of the browser's are kept (address bar, back, tabs) and the rest is page.
        var found = new List<Found>();
        string title = "";
        string page = "";
        IntPtr fg = GetForegroundWindow();
        var cls = new System.Text.StringBuilder(64);
        GetClassName(fg, cls, 64);
        bool webby = cls.ToString().StartsWith("Chrome_WidgetWin") || cls.ToString().StartsWith("Mozilla");
        int outsideCap = webby ? 250 : max;
        var t = new Thread(() =>
        {
            try
            {
                var root = AutomationElement.FromHandle(fg);
                if (root == null) return;
                lock (found) { title = root.Current.Name ?? ""; }
                var walker = TreeWalker.ControlViewWalker;
                var stack = new Stack<KeyValuePair<AutomationElement, bool>>();
                stack.Push(new KeyValuePair<AutomationElement, bool>(root, false));
                int seen = 0, inPageCount = 0, outsideCount = 0;
                while (stack.Count > 0 && seen < 6000 && inPageCount < max && outsideCount <= outsideCap)
                {
                    var top = stack.Pop();
                    var el = top.Key;
                    bool inPage = top.Value;
                    seen++;
                    AutomationElement.AutomationElementInformation c;
                    try { c = el.Current; } catch { continue; }
                    if (c.IsOffscreen && !ReferenceEquals(el, root)) continue;
                    var ct = c.ControlType;
                    string kind = KindWord(ct);
                    if (kind != null && !string.IsNullOrWhiteSpace(c.Name))
                    {
                        if (!inPage && kind == "textbox" && System.Text.RegularExpressions.Regex.IsMatch(c.Name, "address", System.Text.RegularExpressions.RegexOptions.IgnoreCase))
                        {
                            object vp;
                            try { if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) { string v = ((ValuePattern)vp).Current.Value ?? ""; lock (found) { if (page.Length == 0) page = Clip(v); } } } catch { }
                        }
                        var r = c.BoundingRectangle;
                        if (!r.IsEmpty && r.Width > 0 && r.Height > 0)
                        {
                            string state = "";
                            object pat;
                            if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                            {
                                try { state = ((TogglePattern)pat).Current.ToggleState == ToggleState.On ? " [ON]" : " [OFF]"; } catch { }
                            }
                            if (!c.IsEnabled) state += " [disabled]";
                            int nx = (int)Math.Round((r.X + r.Width / 2 - OriginX) * 1000.0 / Width);
                            int ny = (int)Math.Round((r.Y + r.Height / 2 - OriginY) * 1000.0 / Height);
                            if (nx >= 0 && nx <= 1000 && ny >= 0 && ny <= 1000)
                            {
                                lock (found) { found.Add(new Found { El = el, Kind = kind, Name = Clip(c.Name), State = state, X = nx, Y = ny, R = r, InPage = inPage }); }
                                if (inPage) inPageCount++; else outsideCount++;
                            }
                        }
                    }
                    bool kidsInPage = inPage || (webby && ct == ControlType.Document);
                    var kids = new List<AutomationElement>();
                    try { for (var k = walker.GetFirstChild(el); k != null; k = walker.GetNextSibling(k)) kids.Add(k); } catch { }
                    for (int i = kids.Count - 1; i >= 0; i--) stack.Push(new KeyValuePair<AutomationElement, bool>(kids[i], kidsInPage));
                }
            }
            catch { }
        });
        t.IsBackground = true;
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
        t.Join(timeoutMs);
        var order = new List<Found>();
        var lines = new List<string>();
        lock (found)
        {
            var inside = new List<Found>();
            var outside = new List<Found>();
            foreach (var x in found) { if (x.InPage) inside.Add(x); else outside.Add(x); }
            if (inside.Count == 0)
            {
                for (int i = 0; i < outside.Count && order.Count < max; i++) order.Add(outside[i]);
            }
            else
            {
                // The browser's own: the address bar, the navigation buttons, then up to eight tabs.
                var nav = new System.Text.RegularExpressions.Regex("^(back|forward|reload|refresh|new tab|close|minimize|maximize|restore)\\b", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                foreach (var x in outside) if (x.Kind == "textbox" && order.Count < 16) order.Add(x);
                foreach (var x in outside) if (x.Kind == "button" && nav.IsMatch(x.Name) && order.Count < 16) order.Add(x);
                int tabs = 0;
                foreach (var x in outside) if (x.Kind == "tab" && tabs < 8 && order.Count < 16) { order.Add(x); tabs++; }
                int browserOwn = order.Count;
                for (int i = 0; i < inside.Count && order.Count < max; i++) order.Add(inside[i]);
                lines.Add("page controls: [" + browserOwn + "] to [" + (order.Count - 1) + "] are the page's own, as the site declares them for accessibility; [0] to [" + (browserOwn - 1) + "] are the window's own frame and toolbar");
            }
            lines.Insert(0, "window: " + title);
            if (page.Length > 0) lines.Insert(1, "page: " + page);
        }
        var els = new List<AutomationElement>(); var names = new List<string>(); var rects = new List<System.Windows.Rect>(); var kinds = new List<string>();
        for (int i = 0; i < order.Count; i++)
        {
            var x = order[i];
            if (webby && !x.InPage && x.Kind == "button" && PermissionWords(x.Name)) x.State += " [his to answer: do not press]";
            lines.Add("[" + i + "] " + x.Kind + " \"" + x.Name + "\"" + x.State + " at " + x.X + "," + x.Y);
            els.Add(x.El); names.Add(x.Name); rects.Add(x.R); kinds.Add(x.Kind);
        }
        listed = els; listedNames = names; listedRects = rects; listedKinds = kinds;
        return string.Join("\n", lines.ToArray());
    }


    // ---- Stop & physical input takeover (WH_KEYBOARD_LL + WH_MOUSE_LL) ----------------------
    // Low-level keyboard and mouse hooks on their own thread. Events Tary sends carry both the
    // INJECTED flag and AGENT_INPUT_TAG so only physical human input can trigger takeover or stop.
    static HookProc escProc; // kept alive so the GC never frees the keyboard hook callback
    static HookProc mouseProc; // kept alive so the GC never frees the mouse hook callback
    static long lastEscMs = -10000;
    static volatile bool stopped;
    static volatile bool hisPhysicalInput;
    static volatile int hisMouseActions;
    public static bool Stopped() { return stopped; }
    public static void ResetStop() { lastEscMs = -10000; ResumePictureFence(true); }

    internal static bool HooksReady(IntPtr keyboard, IntPtr mouse) { return keyboard != IntPtr.Zero && mouse != IntPtr.Zero; }

    static bool StartEscWatch()
    {
        IntPtr kHook = IntPtr.Zero;
        IntPtr mHook = IntPtr.Zero;
        var set = new ManualResetEvent(false);
        var t = new Thread(() =>
        {
            escProc = (code, wParam, lParam) =>
            {
                try
                {
                    if (code >= 0 && (wParam.ToInt32() == 0x100 || wParam.ToInt32() == 0x104))
                    {
                        var k = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
                        bool injected = (k.flags & 0x10) != 0 || k.extra == AGENT_INPUT_TAG;
                        // His own typing (not the volume and media keys) is him taking over.
                        if (!injected && (k.vkCode < 0xAD || k.vkCode > 0xB7))
                        {
                            hisKeys++;
                            MarkTakeover(true);
                        }
                        if (k.vkCode == 0x1B && !injected)
                        {
                            long now = Environment.TickCount;
                            if (now - lastEscMs <= 1000)
                            {
                                stopped = true;
                                ThreadPool.QueueUserWorkItem(_ => LetGo());
                                var h = hand; if (h != null) try { h.BeginInvoke((MethodInvoker)(() => h.SetShown(false))); } catch { }
                                ClearAnnotations();
                            }
                            lastEscMs = now;
                        }
                    }
                }
                catch { }
                return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
            };
            mouseProc = (code, wParam, lParam) =>
            {
                try
                {
                    if (code >= 0)
                    {
                        int msg = wParam.ToInt32();
                        // Physical mouse button press or scroll wheel = immediate human takeover even without 12px cursor travel.
                        bool isClickOrScroll = msg == 0x0201 || msg == 0x0204 || msg == 0x0207 || msg == 0x020B || msg == 0x020A || msg == 0x020E;
                        if (isClickOrScroll)
                        {
                            var m = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                            bool injected = (m.flags & 0x01) != 0 || m.extra == AGENT_INPUT_TAG;
                            if (!injected)
                            {
                                hisMouseActions++;
                                MarkTakeover(true);
                            }
                        }
                    }
                }
                catch { }
                return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
            };
            try
            {
                IntPtr mod = GetModuleHandle(null);
                kHook = SetWindowsHookEx(13, escProc, mod, 0);
                if (kHook != IntPtr.Zero)
                    mHook = SetWindowsHookEx(14, mouseProc, mod, 0);
            }
            catch { }
            if (!HooksReady(kHook, mHook))
            {
                if (kHook != IntPtr.Zero) UnhookWindowsHookEx(kHook);
                if (mHook != IntPtr.Zero) UnhookWindowsHookEx(mHook);
                kHook = mHook = IntPtr.Zero;
                set.Set();
                return;
            }
            set.Set();
            try { Application.Run(); } // message loop the hooks need
            finally { UnhookWindowsHookEx(kHook); UnhookWindowsHookEx(mHook); }
        });
        t.IsBackground = true;
        t.Start();
        return set.WaitOne(5000) && HooksReady(kHook, mHook);
    }

    // ---- Numbered controls: she names a control by its number instead of by pixels ----------
    static List<AutomationElement> listed = new List<AutomationElement>();
    static List<string> listedNames = new List<string>();
    static List<System.Windows.Rect> listedRects = new List<System.Windows.Rect>();
    static List<string> listedKinds = new List<string>();

    /** The control from the newest list that a screen point is on (the smallest one), or just beside. */
    static string ListedAt(int x, int y)
    {
        int best = -1; double bestArea = double.MaxValue; bool beside = false;
        int n = Math.Min(listedRects.Count, Math.Min(listedNames.Count, listedKinds.Count));
        for (int pass = 0; pass < 2 && best < 0; pass++)
        {
            double grow = pass == 0 ? 0 : 10;
            for (int i = 0; i < n; i++)
            {
                var r = listedRects[i];
                if (x < r.X - grow || x > r.X + r.Width + grow || y < r.Y - grow || y > r.Y + r.Height + grow) continue;
                double area = r.Width * r.Height;
                if (area < bestArea) { bestArea = area; best = i; beside = pass == 1; }
            }
        }
        if (best < 0) return "";
        return (beside ? "just beside " : "") + "[" + best + "] " + listedKinds[best] + " \"" + listedNames[best] + "\"";
    }

    static string Clip(string name) { name = (name ?? "").Replace("\n", " ").Trim(); return name.Length > 80 ? name.Substring(0, 80) : name; }

    const string GONE = "that control is gone from the screen: look at the new list";
    const string UNSEEN = "I could not see whether it worked: ";

    /** A listed control as it is now, not as it was when the list was made. */
    internal class Live { public bool Gone, Enabled, Offscreen, Secret; public string Kind, Name; public System.Windows.Rect R; }

    static Live ReadLive(AutomationElement el)
    {
        try
        {
            var c = el.Current;
            return new Live { Enabled = c.IsEnabled, Offscreen = c.IsOffscreen, Secret = c.IsPassword, Kind = KindWord(c.ControlType) ?? "", Name = Clip(c.Name), R = c.BoundingRectangle };
        }
        catch (ElementNotAvailableException) { return new Live { Gone = true }; }
    }

    /** Why this control must not be used as it is now, or "". */
    internal static string WhyNotLive(Live c, int index, string listedKind, string listedName, string action)
    {
        if (c.Gone) return GONE;
        if (c.Name != listedName || c.Kind != listedKind) return "control [" + index + "] is now " + (c.Kind.Length > 0 ? c.Kind + " " : "") + "\"" + c.Name + "\", not \"" + listedName + "\": look at the new list";
        if (!c.Enabled) return "\"" + listedName + "\" is disabled";
        if (c.Offscreen || c.R.IsEmpty || c.R.Width <= 0 || c.R.Height <= 0) return "\"" + listedName + "\" is not on the screen now: scroll to it, then look at the new list";
        if (action == "set_text" && c.Secret) return "that box is for a password, and only he types those";
        return "";
    }

    /** Is `hit` this very thing, or something inside it? Its neighbours and what it stands in do not count. */
    internal static bool Inside<T>(T hit, T el, Func<T, T> parent, Func<T, T, bool> same) where T : class
    {
        for (int up = 0; up < 16 && hit != null; up++, hit = parent(hit)) if (same(hit, el)) return true;
        return false;
    }

    /** Is this control really what a press at this screen point would reach, with nothing in front of it? */
    static bool Reaches(AutomationElement el, int px, int py)
    {
        return Inside(SeenAt(px, py), el, TreeWalker.RawViewWalker.GetParent, Automation.Compare);
    }

    /** One use of a control: either it begins before the time is up, or it never happens. */
    internal class Once
    {
        int state; // 0 waiting, 1 begun, 2 given up
        /** Called right before the control is touched. */
        public void Begin() { StillOurs(); if (Interlocked.CompareExchange(ref state, 1, 0) == 2) throw new Exception("too late"); }
        public bool Begun { get { return Thread.VolatileRead(ref state) == 1; } }
        /** True when it had not begun, and now never will. */
        public bool GiveUp() { return Interlocked.CompareExchange(ref state, 2, 0) != 1; }
    }

    /**
     * Uses control [index] from the last Elements() list through Windows UI Automation: press a
     * button, flip a toggle, open/close a menu, pick a list item, or put text in a field, with no
     * mouse hunting. `expectName` must match the listed name, and the control must still carry that
     * name, be enabled, and have nothing in front of it, so a list from an old screen can never hit
     * a different control. Falls back to a real click on the control's centre.
     * Returns what was done, or throws with a plain reason. "click_and_type" means the box is
     * clicked and its text selected, and the caller types (in pieces, so he can break in).
     */
    public static string Use(int index, string action, string text, string expectName, int timeoutMs)
    {
        if (index < 0 || index >= listed.Count) throw new Exception("there is no control [" + index + "] in the last list: look at the new list");
        if (Clip(expectName).Length == 0) throw new Exception("give the control's name with its number, so an old number can never press something else");
        string name = listedNames[index], kind = listedKinds[index];
        if (!string.Equals(Clip(expectName), name, StringComparison.OrdinalIgnoreCase))
            throw new Exception("control [" + index + "] is \"" + name + "\", not \"" + expectName + "\": look at the new list");
        var el = listed[index];
        string a = (action ?? "click").ToLowerInvariant();
        var live = Sure(1000, () => ReadLive(el), "I could not read that control, so I did not use it. Look at the screen again");
        string why = WhyNotLive(live, index, kind, name, a);
        if (why.Length > 0) throw new Exception(why);
        POINT centre; centre.X = (int)(live.R.X + live.R.Width / 2); centre.Y = (int)(live.R.Y + live.R.Height / 2);
        IntPtr under = WindowFromPoint(centre);
        // The live name is judged, not only the name she gave.
        if (live.Kind == "button" && PermissionWords(live.Name) && (BrowserWindow(under) || BrowserWindow(GetForegroundWindow()))
            && Sure(1000, () => AnswersPermission(el) ? "yes" : "no", UNKNOWN_SPOT) == "yes") throw new Exception(HIS_PERMISSION);
        if (!Approved && a != "set_text" && (HisToPress(live.Kind, live.Name) || (live.Kind == "button" && AgreesToHis(live.Name, DialogTitle(under))))) throw HisButton(live.Name);
        // Her cursor is always her hand: the real pointer and her hand go to the control together
        // before she uses it, so he sees exactly what she is about to press. Move() also records
        // the spot, so this is never mistaken for him taking the mouse.
        Move(centre.X - OriginX, centre.Y - OriginY);
        string result = null; Exception err = null;
        var once = new Once();
        // Asked once more with the pointer on it, right before it is used: hovering can change a page, and time has passed.
        Action sameStill = () =>
        {
            var now = ReadLive(el);
            string not = WhyNotLive(now, index, kind, name, a);
            if (not.Length > 0) throw new Exception(not);
            if (!now.R.Contains(centre.X, centre.Y)) throw new Exception("\"" + name + "\" moved: look at the new list");
            if (!Reaches(el, centre.X, centre.Y)) throw new Exception("something is in front of \"" + name + "\", so I did not use it. Look at the screen");
        };
        Action begin = () => { sameStill(); once.Begin(); };
        var t = new Thread(() =>
        {
            try
            {
                object p;
                if (a == "set_text")
                {
                    if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p) && !((ValuePattern)p).Current.IsReadOnly)
                    { begin(); ((ValuePattern)p).SetValue(text ?? ""); result = "text set"; }
                    else sameStill(); // clicked and typed instead
                    return;
                }
                if (a == "toggle" && el.TryGetCurrentPattern(TogglePattern.Pattern, out p))
                { begin(); result = ToggleAndRead((TogglePattern)p); return; }
                if ((a == "expand" || a == "collapse") && el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p))
                { begin(); if (a == "expand") ((ExpandCollapsePattern)p).Expand(); else ((ExpandCollapsePattern)p).Collapse(); result = a == "expand" ? "opened" : "closed"; return; }
                if (a == "select" && el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p))
                { begin(); ((SelectionItemPattern)p).Select(); result = "selected"; return; }
                if (el.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { begin(); ((InvokePattern)p).Invoke(); result = "pressed"; return; }
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { begin(); result = ToggleAndRead((TogglePattern)p); return; }
                if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { begin(); ((SelectionItemPattern)p).Select(); result = "selected"; return; }
                if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) { begin(); ((ExpandCollapsePattern)p).Expand(); result = "opened"; return; }
                sameStill();
            }
            catch (Exception e) { err = e; }
        });
        t.IsBackground = true;
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
        bool answered = t.Join(timeoutMs);
        GuardDone();
        if (!answered) throw new Exception(once.GiveUp()
            ? "the app did not answer in time, so \"" + name + "\" was not used"
            : UNSEEN + "the app did not answer in time. Look at the screen before doing anything else");
        if (err is ElementNotEnabledException) throw new Exception("\"" + name + "\" is disabled");
        if (err != null && once.Begun) throw new Exception(UNSEEN + (err is ElementNotAvailableException ? "the control went away as I used it" : err.Message) + ". Look at the screen before doing anything else");
        if (err is ElementNotAvailableException) throw new Exception(GONE);
        if (err != null) throw new Exception(err.Message);
        if (result != null) return result;
        // Windows cannot use it directly: a real click on the centre, with the same checks as any click.
        Click(centre.X - OriginX, centre.Y - OriginY, "left", 1, () => Sure(700, () => { sameStill(); return "yes"; }, "\"" + name + "\" changed or is covered now, so I did not use it. Look at the new list"));
        if (a != "set_text") return "clicked";
        Thread.Sleep(80);
        Box box = pc.Focus();
        if (box.Secret) throw new Exception("that box is for a password, and only he types those");
        if (box.R.IsEmpty || !(box.R.Contains(centre.X, centre.Y) || live.R.Contains(box.R.X + box.R.Width / 2, box.R.Y + box.R.Height / 2)))
            throw new Exception("I clicked \"" + name + "\" but the cursor is not in it, so I typed nothing. Look at the screen");
        // Ctrl+A: replace what is there
        Press(new[] { 0x11, 0x41 }, false, () => { if (pc.Focus().Id != box.Id) throw new Exception("the cursor moved out of \"" + name + "\", so I typed nothing. Look at the screen"); });
        guardSaw = pc.Front(); guardBox = box;
        return "click_and_type";
    }

    /**
     * Flips a toggle and reports its real new state. Browsers (Chrome, Edge, Electron apps) update
     * the state a moment after the flip, so reading it at once gave the OLD value (seen live
     * in testing: told "now OFF" while the box was ON). Waits up to 600 ms for it to change.
     */
    static string ToggleAndRead(TogglePattern t)
    {
        ToggleState before = t.Current.ToggleState;
        t.Toggle();
        var sw = System.Diagnostics.Stopwatch.StartNew();
        ToggleState now = t.Current.ToggleState;
        while (now == before && sw.ElapsedMilliseconds < 600) { Thread.Sleep(40); now = t.Current.ToggleState; }
        if (now == before) return "toggled, but it still reads " + (now == ToggleState.On ? "ON" : "OFF") + ": look at the screen to check";
        return "toggled, now " + (now == ToggleState.On ? "ON" : "OFF");
    }

    /** Hides her hand for one capture unless WDA_EXCLUDEFROMCAPTURE is active (zero flicker, 0 ms wait). */
    static bool HideHandForCapture()
    {
        var h = hand;
        if (h == null || !h.IsShown || h.CaptureExcluded) return false;
        try { h.Invoke((MethodInvoker)(() => h.SetShown(false))); } catch { return false; }
        Thread.Sleep(34); // two display frames, so the screen no longer shows it
        return true;
    }

    static void RestoreHandAfterCapture()
    {
        var h = hand;
        if (h == null || stopped) return; // after an Escape-twice stop her hand stays away
        try { h.BeginInvoke((MethodInvoker)(() => h.SetShown(true))); } catch { }
    }

    public static void HandAt(int x, int y)
    {
        if (hand == null) return;
        try { hand.BeginInvoke((MethodInvoker)(() => hand.PointAt(x, y))); } catch { }
    }

    public static void HandVisible(bool visible)
    {
        if (hand == null) return;
        try { hand.Invoke((MethodInvoker)(() => hand.SetShown(visible))); } catch { }
    }

    // ---- Live On-Screen Annotations & Safety Notice Pill (WDA_EXCLUDEFROMCAPTURE) -----------
    static readonly object overlayLock = new object();
    static void EnsureOverlay()
    {
        if (overlay != null) return;
        lock (overlayLock)
        {
            if (overlay != null) return;
            var ready = new ManualResetEvent(false);
            var t = new Thread(() =>
            {
                overlay = new OverlayForm(OriginX, OriginY, Width, Height);
                overlay.HandleCreated += (s, e) => ready.Set();
                Application.Run(overlay);
            });
            t.IsBackground = true;
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            ready.WaitOne(3000);
        }
    }

    /** Draw a click-through, capture-excluded annotation (box, circle, arrow, label, notice) on the screen. */
    public static void Annotate(string kind, int x, int y, int x2, int y2, string text, string colorHex, int durationMs)
    {
        EnsureOverlay();
        var o = overlay;
        if (o == null) return;
        POINT p1 = ToScreen(x, y);
        POINT p2 = ToScreen(x2, y2);
        try
        {
            o.BeginInvoke((MethodInvoker)(() => o.AddItem(kind ?? "box", p1.X - OriginX, p1.Y - OriginY, p2.X - OriginX, p2.Y - OriginY, text ?? "", colorHex ?? "", durationMs)));
        }
        catch { }
    }

    /** Clear all on-screen annotations and safety notice pills immediately. */
    public static void ClearAnnotations()
    {
        var o = overlay;
        if (o == null) return;
        try { o.BeginInvoke((MethodInvoker)(() => o.ClearAll())); } catch { }
    }

    internal static bool ExcludeWindowFromCapture(IntPtr hwnd)
    {
        try { return SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE); } catch { return false; }
    }
}

/** Her hand: a small always-on-top window that clicks pass straight through and screenshots exclude. */
public class HandForm : Form
{
    readonly Point tip;
    public bool IsShown;
    public bool CaptureExcluded;

    public HandForm(string png)
    {
        var img = Image.FromFile(png);
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.Magenta;
        TransparencyKey = Color.Magenta;
        BackgroundImage = img;
        BackgroundImageLayout = ImageLayout.None;
        Size = img.Size;
        // Fingertip of the cut-out hand (home_hands_cursor.png): near the top-left corner.
        tip = new Point(3, 3);
        Location = new Point(-2000, -2000);
        Opacity = 0;
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        CaptureExcluded = HomeHands.ExcludeWindowFromCapture(Handle);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            // layered | transparent (click-through) | tool window (no Alt-Tab) | no-activate
            cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000;
            return cp;
        }
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    public void PointAt(int x, int y)
    {
        Location = new Point(x - tip.X, y - tip.Y);
        SetShown(true);
    }

    public void SetShown(bool v)
    {
        IsShown = v;
        Opacity = v ? 1 : 0;
        if (v) TopMost = true;
    }
}

/** Full-desktop click-through annotation & safety-notice overlay, invisible to Tary's own screenshots. */
public class OverlayForm : Form
{
    class Item
    {
        public string Kind, Text;
        public int X1, Y1, X2, Y2;
        public Color Color;
        public long ExpiresAt;
    }
    readonly List<Item> items = new List<Item>();
    readonly System.Windows.Forms.Timer pruneTimer;

    public OverlayForm(int originX, int originY, int width, int height)
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        Bounds = new Rectangle(originX, originY, Math.Max(1, width), Math.Max(1, height));
        BackColor = Color.Magenta;
        TransparencyKey = Color.Magenta;
        DoubleBuffered = true;
        Opacity = 0;
        pruneTimer = new System.Windows.Forms.Timer();
        pruneTimer.Interval = 250;
        pruneTimer.Tick += (s, e) => Prune();
        pruneTimer.Start();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        HomeHands.ExcludeWindowFromCapture(Handle);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000;
            return cp;
        }
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    static Color ParseColor(string hex)
    {
        try { if (!string.IsNullOrEmpty(hex)) return ColorTranslator.FromHtml(hex); } catch { }
        return Color.FromArgb(255, 56, 189, 248); // Tary sky-blue accent
    }

    public void AddItem(string kind, int x1, int y1, int x2, int y2, string text, string colorHex, int durationMs)
    {
        long exp = durationMs > 0 ? Environment.TickCount + durationMs : 0;
        if (kind == "notice") items.RemoveAll(it => it.Kind == "notice");
        items.Add(new Item { Kind = kind.ToLowerInvariant(), X1 = x1, Y1 = y1, X2 = x2, Y2 = y2, Text = text, Color = ParseColor(colorHex), ExpiresAt = exp });
        Opacity = 1;
        TopMost = true;
        Invalidate();
    }

    public void ClearAll()
    {
        items.Clear();
        Opacity = 0;
        Invalidate();
    }

    void Prune()
    {
        if (items.Count == 0) return;
        long now = Environment.TickCount;
        int removed = items.RemoveAll(it => it.ExpiresAt > 0 && now - it.ExpiresAt >= 0);
        if (removed > 0)
        {
            if (items.Count == 0) Opacity = 0;
            Invalidate();
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (items.Count == 0) return;
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var font = new Font("Segoe UI", 11f, FontStyle.Bold))
        {
            foreach (var it in items)
            {
                using (var pen = new Pen(it.Color, 3f))
                using (var brush = new SolidBrush(it.Color))
                {
                    if (it.Kind == "box" || it.Kind == "rect")
                    {
                        int rx = Math.Min(it.X1, it.X2), ry = Math.Min(it.Y1, it.Y2);
                        int rw = Math.Max(20, Math.Abs(it.X2 - it.X1)), rh = Math.Max(20, Math.Abs(it.Y2 - it.Y1));
                        g.DrawRectangle(pen, rx, ry, rw, rh);
                        if (!string.IsNullOrEmpty(it.Text)) DrawTag(g, font, it.Text, rx, Math.Max(4, ry - 26), it.Color);
                    }
                    else if (it.Kind == "circle")
                    {
                        int r = Math.Max(16, (int)Math.Sqrt((it.X2 - it.X1) * (it.X2 - it.X1) + (it.Y2 - it.Y1) * (it.Y2 - it.Y1)));
                        if (it.X2 == it.X1 && it.Y2 == it.Y1) r = 28;
                        g.DrawEllipse(pen, it.X1 - r, it.Y1 - r, r * 2, r * 2);
                        if (!string.IsNullOrEmpty(it.Text)) DrawTag(g, font, it.Text, it.X1 - r, Math.Max(4, it.Y1 - r - 26), it.Color);
                    }
                    else if (it.Kind == "arrow" || it.Kind == "line")
                    {
                        if (it.Kind == "arrow") pen.EndCap = LineCap.ArrowAnchor;
                        g.DrawLine(pen, it.X1, it.Y1, it.X2, it.Y2);
                        if (!string.IsNullOrEmpty(it.Text)) DrawTag(g, font, it.Text, it.X1, Math.Max(4, it.Y1 - 26), it.Color);
                    }
                    else if (it.Kind == "notice")
                    {
                        string msg = string.IsNullOrEmpty(it.Text) ? "Tary Hands active" : it.Text;
                        SizeF sz = g.MeasureString(msg, font);
                        int pw = (int)sz.Width + 28, ph = (int)sz.Height + 14;
                        int px = (Width - pw) / 2, py = 24;
                        using (var bg = new SolidBrush(Color.FromArgb(245, 32, 34, 38)))
                        using (var fg = new SolidBrush(Color.White))
                        {
                            g.FillRectangle(bg, px, py, pw, ph);
                            g.DrawRectangle(pen, px, py, pw, ph);
                            g.DrawString(msg, font, fg, px + 14, py + 7);
                        }
                    }
                    else
                    {
                        DrawTag(g, font, string.IsNullOrEmpty(it.Text) ? "Here" : it.Text, it.X1, it.Y1, it.Color);
                    }
                }
            }
        }
    }

    static void DrawTag(Graphics g, Font font, string text, int x, int y, Color accent)
    {
        SizeF sz = g.MeasureString(text, font);
        int pw = (int)sz.Width + 14, ph = (int)sz.Height + 6;
        using (var bg = new SolidBrush(Color.FromArgb(240, 24, 26, 30)))
        using (var border = new Pen(accent, 1.5f))
        using (var fg = new SolidBrush(Color.White))
        {
            g.FillRectangle(bg, x, y, pw, ph);
            g.DrawRectangle(border, x, y, pw, ph);
            g.DrawString(text, font, fg, x + 7, y + 3);
        }
    }
}

/**
 * What she is asked to do, one line each, read on its own thread so that a "halt" is obeyed while
 * a step is still running. UTF-8 without a byte-order mark, whatever code page Windows uses.
 */
public static class HandsInput
{
    class Line { public string Text; public int Halts; }
    static readonly Queue<Line> waiting = new Queue<Line>();
    static bool ended;

    public static void Start(Stream from)
    {
        var t = new Thread(() =>
        {
            try
            {
                var reader = new StreamReader(from, new System.Text.UTF8Encoding(false));
                string line;
                while ((line = reader.ReadLine()) != null) Feed(line);
            }
            catch { }
            HomeHands.Halt(true); // whoever was asking is gone: finish nothing
            lock (waiting) { ended = true; Monitor.PulseAll(waiting); }
        });
        t.IsBackground = true;
        t.Start();
    }

    public static void Feed(string line)
    {
        if (line.StartsWith("{\"op\":\"halt\"", StringComparison.Ordinal)) { HomeHands.Halt(line.IndexOf("\"on\":true", StringComparison.Ordinal) >= 0); return; }
        lock (waiting) { waiting.Enqueue(new Line { Text = line, Halts = HomeHands.Halts }); Monitor.PulseAll(waiting); }
    }

    /** The next line, or null when there will be no more. */
    public static string Next()
    {
        lock (waiting)
        {
            while (waiting.Count == 0 && !ended) Monitor.Wait(waiting);
            if (waiting.Count == 0) return null;
            var line = waiting.Dequeue();
            HomeHands.TakeRequest(line.Halts);
            return line.Text;
        }
    }
}
