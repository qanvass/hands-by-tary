// Added to HomeHands.cs + HomeEars.cs by hands_windows.test.ts. Every rule runs against a stand-in
// for the mouse, keyboard and windows: nothing here presses a key, clicks or moves the mouse.
internal class FakePc : HomeHands.Pc
{
    public List<string> Log = new List<string>();
    public HomeHands.POINT At; public bool IsLocked; public int FrontIs = 10;
    public Dictionary<int, string> Names = new Dictionary<int, string>();
    public Action<string> On = _ => { };
    public Func<HomeHands.Box> Box = () => new HomeHands.Box { Id = "1", Kind = "Edit", Name = "Name" };
    public Func<string> Under = () => "", Focused = () => "";
    void Did(string what) { Log.Add(what); On(what); }
    internal override HomeHands.Box Focus() { return Box(); }
    public override HomeHands.POINT Cursor() { return At; }
    public override void Place(int px, int py) { At.X = px; At.Y = py; Did("place " + px + "," + py); }
    public override void Mouse(uint flags, uint data) { Did("mouse " + flags); }
    public override void Key(ushort vk, bool up) { Did((up ? "up " : "key ") + vk.ToString("x")); }
    public override void Letter(char c) { Did("letter " + c); }
    public override void Layout() { }
    public override bool OnMonitor(int px, int py) { return true; }
    public override bool Locked() { return IsLocked; }
    public override IntPtr Front() { return new IntPtr(FrontIs); }
    public override string ProcessOf(IntPtr h) { string n; return Names.TryGetValue(h.ToInt32(), out n) ? n : "notepad"; }
    public override void Target(int px, int py, bool left) { Log.Add("look"); string no = Under(); if (no.Length > 0) throw new Exception(no); }
    public override void FocusRule(bool enter) { string no = Focused(); if (no.Length > 0) throw new Exception(no); }
    public int Count(string what) { int n = 0; foreach (var l in Log) if (l == what) n++; return n; }
    public string Typed() { var sb = new System.Text.StringBuilder(); foreach (var l in Log) if (l.StartsWith("letter ")) sb.Append(l.Substring(7)); return sb.ToString(); }
}

public static class HandsProbe
{
    const System.Reflection.BindingFlags ANY = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static;
    static void Set(string name, object v) { typeof(HomeHands).GetField(name, ANY).SetValue(null, v); }
    static object Get(string name) { return typeof(HomeHands).GetField(name, ANY).GetValue(null); }
    static List<string> bad = new List<string>();
    static void Is(string what, object got, object want) { if (!Equals(got, want)) bad.Add("WRONG " + what + ": got '" + got + "', want '" + want + "'"); }
    static string Why(Action a) { try { a(); return ""; } catch (Exception e) { return e.Message; } }
    static FakePc Fresh()
    {
        var f = new FakePc();
        f.At.X = 5; f.At.Y = 5;
        HomeHands.pc = f;
        HomeHands.Width = 1000; HomeHands.Height = 800;
        Set("OriginX", 0); Set("OriginY", 0); Set("stopped", false); Set("held", false); Set("guardSaw", IntPtr.Zero); Set("guardBox", null); Set("winKeyAt", -100000L); Set("typed", 0);
        HomeHands.Halt(false); HomeHands.TakeRequest(HomeHands.Halts); Set("hisPhysicalInput", false); Set("needsFreshPicture", false); HomeHands.Forget(); HomeHands.Approved = false;
        return f;
    }

    public static string[] Run()
    {
        Pressing(); Dragging(); Typing(); OtherWindows(); Asking(); Points(); Lines(); Echo(); SkydiveParity();
        return bad.ToArray();
    }

    static void Pressing()
    {
        var f = Fresh();
        HomeHands.Click(100, 100, "left", 1);
        Is("move, look, press", string.Join("|", f.Log.ToArray()), "place 100,100|look|mouse 2|mouse 4");
        foreach (string no in new[] { "his", "unknown" })
        {
            f = Fresh(); string say = no; f.Under = () => say;
            Is("refused under pointer", Why(() => HomeHands.Click(1, 1, "left", 2)), no);
            Is("nothing pressed", f.Count("mouse 2"), 0);
        }
        // Something new under the pointer, his voice, Escape, his mouse or a lock between the two presses of a double click.
        var between = new Dictionary<string, Action<FakePc>> {
            { "Delete is his", x => x.Under = () => "Delete is his" },
            { "he spoke, so I stopped partway through the double click. Listen to him first", x => HomeHands.Halt(true) },
            { "owner_stopped", x => Set("stopped", true) },
            { "owner_moved_partway", x => x.At.X += 50 },
            { "locked", x => x.IsLocked = true },
        };
        foreach (var b in between)
        {
            f = Fresh(); var g = f; var happens = b.Value;
            f.On = what => { if (what == "mouse 4") happens(g); };
            Is("double click, " + b.Key, Why(() => HomeHands.Click(1, 1, "left", 2)), b.Key);
            Is("one press only, " + b.Key, f.Count("mouse 2") + "/" + f.Count("mouse 4"), "1/1");
        }
        // The same things while Windows is being asked: not even the first press.
        f = Fresh(); f.Under = () => { HomeHands.Halt(true); return ""; };
        Is("spoke during the look", Why(() => HomeHands.Click(1, 1, "left", 1)), "he_spoke"); Is("no press", f.Count("mouse 2"), 0);
        f = Fresh(); var m = f; f.Under = () => { m.At.X += 50; return ""; };
        Is("mouse taken during the look", Why(() => HomeHands.Click(1, 1, "left", 1)), "owner_moved"); Is("no press", f.Count("mouse 2"), 0);
        f = Fresh(); var m2 = f; int looks = 0; f.Under = () => { if (++looks == 1) m2.At.X += 5; return ""; };
        HomeHands.Click(20, 20, "left", 1);
        Is("a nudge goes back, and the point is looked at again", string.Join("|", f.Log.ToArray()), "place 20,20|look|place 20,20|look|mouse 2|mouse 4");
        f = Fresh(); var m3 = f; f.Under = () => { m3.At.X += 3; return ""; };
        Is("a mouse that keeps moving", Why(() => HomeHands.Click(20, 20, "left", 1)), "owner_moved"); Is("no press", f.Count("mouse 2"), 0);
        // He speaks while the pointer is being put back, or another window comes up during the look.
        f = Fresh(); var m4 = f; looks = 0; int put = 0; f.Under = () => { if (++looks == 1) m4.At.X += 3; return ""; };
        f.On = w => { if (w.StartsWith("place") && ++put == 2) HomeHands.Halt(true); };
        Is("spoke while the pointer went back", Why(() => HomeHands.Click(20, 20, "left", 1)), "he_spoke"); Is("no press", f.Count("mouse 2"), 0);
        f = Fresh(); var m5 = f; f.Under = () => { m5.FrontIs = 11; return ""; };
        Is("another window during the look", Why(() => HomeHands.Click(20, 20, "left", 1)), "another window came to the front, so I stopped before pressing. Look at the screen first"); Is("no press", f.Count("mouse 2"), 0);
        // A step asked for before he spoke stays refused after the halt is over.
        Fresh(); HomeHands.Halt(true); HomeHands.Halt(false);
        Is("old step", HomeHands.Halted(), true); HomeHands.TakeRequest(HomeHands.Halts); Is("new step", HomeHands.Halted(), false);
    }

    static void Dragging()
    {
        var f = Fresh(); HomeHands.Drag(0, 0, 120, 0);
        Is("drag lets go", f.Log[f.Log.Count - 1], "mouse 4"); Is("drag presses once", f.Count("mouse 2"), 1);
        var ways = new Dictionary<string, Action<FakePc>> {
            { "he spoke, so I stopped partway through the drag. Listen to him first", x => HomeHands.Halt(true) },
            { "owner_stopped", x => Set("stopped", true) }, { "owner_moved_partway", x => x.At.Y += 40 } };
        foreach (var w in ways)
        {
            f = Fresh(); var g = f; int places = 0; var happens = w.Value;
            f.On = what => { if (what.StartsWith("place") && ++places == 5) ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(15); happens(g); }); };
            Is("drag, " + w.Key, Why(() => HomeHands.Drag(0, 0, 120, 0)), w.Key);
            Is("let go once, " + w.Key, f.Count("mouse 4"), 1);
            Is("stopped early, " + w.Key + " after " + places, places <= 6, true);
        }
        f = Fresh(); HomeHands.Down(1, 1); HomeHands.Halt(true);
        Is("held button let go when he speaks", f.Count("mouse 4"), 1);
        Is("letting go twice", Why(() => HomeHands.Up(5, 5)), "the mouse button was already let go"); Is("still once", f.Count("mouse 4"), 1);
        f = Fresh(); HomeHands.Down(1, 1); f.At.X += 60;
        Is("his mouse before letting go", Why(() => HomeHands.Up(5, 5)), "owner_moved_partway"); Is("let go anyway", f.Count("mouse 4"), 1);
    }

    static void Typing()
    {
        var f = Fresh(); HomeHands.Type("hello there"); HomeHands.EnterAfterTyping();
        Is("typed", f.Typed(), "hello there"); Is("Enter", f.Count("key d"), 1);
        f = Fresh(); f.Box = () => new HomeHands.Box { Id = "1", Kind = "Edit", Secret = true };
        Is("password box", Why(() => HomeHands.Type("hunter2")), "that box is for a password, and only he types those"); Is("no letters", f.Typed(), "");
        Is("password by single keys", Why(() => HomeHands.Press(new[] { 0x41 })), "that box is for a password, and only he types those");
        // The form jumps to another box, or to the password box, while she types.
        foreach (bool secret in new[] { false, true })
        {
            f = Fresh(); var g = f; bool s = secret;
            f.On = w => { if (g.Typed().Length == 5) g.Box = () => new HomeHands.Box { Id = "2", Kind = "Edit", Name = "Other", Secret = s }; };
            string why = Why(() => HomeHands.Type("0123456789abcdef"));
            Is("jump, secret " + secret + ": " + why, why.Contains(secret ? "in a password box now, so the typing stopped after 5" : "moved to another box, so the typing stopped after 5"), true);
        }
        // A spreadsheet cell opens its editor at the first letter; an app rebuilds its box; a suggestion list shows.
        f = Fresh(); var c = f; f.Box = () => new HomeHands.Box { Id = c.Typed().Length == 0 ? "cell" : "editor", Kind = c.Typed().Length == 0 ? "DataItem" : "Edit" };
        HomeHands.Type("=SUM(A1:A9)+12345"); Is("cell to editor", f.Typed(), "=SUM(A1:A9)+12345");
        f = Fresh(); var c2 = f; f.Box = () => new HomeHands.Box { Id = "n" + c2.Typed().Length, Kind = "Edit", Name = "Chat", R = new System.Windows.Rect(10, 10, 200, 30 + c2.Typed().Length) };
        HomeHands.Type("a rebuilt box is the same box"); Is("rebuilt box", f.Typed(), "a rebuilt box is the same box");
        f = Fresh(); var c3 = f; f.Box = () => c3.Typed().Length < 8 ? new HomeHands.Box { Id = "1", Kind = "Edit" } : new HomeHands.Box { Id = "s", Kind = "ListItem" };
        Is("a jump to something that is not a box", Why(() => HomeHands.Type("weather today")).Contains("stopped after 8"), true); Is("nothing typed there", f.Typed(), "weather ");
        // Two more: the password box at the first letter, and a new box while Enter goes down.
        f = Fresh(); var c4 = f; f.On = w => { if (w == "letter a") c4.Box = () => new HomeHands.Box { Id = "2", Kind = "Edit", Secret = true }; };
        Is("password at the first letter", Why(() => HomeHands.Type("abcdef")).Contains("password box"), true); Is("one letter", f.Typed(), "a");
        f = Fresh(); var c5 = f; f.On = w => { if (w == "key d") c5.Box = () => new HomeHands.Box { Id = "2", Kind = "Edit", Name = "Next" }; };
        Is("new box after a line", Why(() => HomeHands.Type("A\nBC")).Contains("moved to another box"), true); Is("only the first line", f.Typed(), "A");
        // Enter in the middle of a text turns out to be his: said as partly typed.
        f = Fresh(); var c8 = f; f.Focused = () => c8.Typed().Length == 0 ? "" : "Send is ready for him to press himself";
        Is("his Enter in the middle", Why(() => HomeHands.Type("A\nBC")).StartsWith("part of the text is typed (1 characters)"), true); Is("no Enter there", f.Count("key d"), 0);
        // Two boxes without a name in about the same place are two boxes.
        f = Fresh(); var c6 = f; f.Box = () => new HomeHands.Box { Id = "n" + c6.Typed().Length, Kind = "Edit", R = new System.Windows.Rect(10, 10, 200, 30) };
        Is("no name, same place", Why(() => HomeHands.Type("abc")).Contains("moved to another box"), true); Is("one letter there", f.Typed(), "a");
        // The box the guard saw is the one that gets the first letter.
        f = Fresh(); HomeHands.Foreground(false); f.Box = () => new HomeHands.Box { Id = "2", Kind = "Edit", Name = "Other" };
        Is("box changed before the first letter", Why(() => HomeHands.Type("abc")).Contains("moved to another box"), true); Is("no letters", f.Typed(), "");
        // Lines down a spreadsheet column: cell, its editor, next cell.
        f = Fresh(); var c7 = f; int at = 0; bool open = false;
        f.On = w => { if (w == "key d") { at++; open = false; } else if (w.StartsWith("letter")) open = true; };
        f.Box = () => new HomeHands.Box { Id = (open ? "editor" : "cell") + at, Kind = open ? "Edit" : "DataItem", Name = open ? "" : "A" + at };
        Is("down a column", Why(() => HomeHands.Type("12\n34\n56")), ""); Is("all of it", f.Typed(), "123456");
        // What stops it between letters.
        var ways = new Dictionary<string, Action<FakePc>> {
            { "owner_stopped", x => Set("stopped", true) }, { "owner_moved_typing", x => x.At.X += 99 }, { "owner_typing", x => Set("hisKeys", (int)Get("hisKeys") + 1) },
            { "he spoke, so the typing stopped after 3 characters. Listen to him first", x => HomeHands.Halt(true) }, { "locked", x => x.IsLocked = true },
            { "another window came to the front, so the typing stopped after 3 characters. Look at the screen: part of the text may be in the first window", x => x.FrontIs = 11 } };
        foreach (var w in ways)
        {
            f = Fresh(); var g = f; var happens = w.Value; bool done = false;
            f.On = _ => { if (!done && g.Typed() == "abc") { done = true; happens(g); } };
            Is("stops, " + w.Key, Why(() => HomeHands.Type("abcdef")), w.Key); Is("three letters, " + w.Key, f.Typed(), "abc");
        }
        f = Fresh(); HomeHands.Type("abc"); f.At.X += 99;
        Is("mouse before Enter", Why(HomeHands.EnterAfterTyping), "owner_moved_typing"); Is("no Enter", f.Count("key d"), 0);
    }

    static void OtherWindows()
    {
        const string OTHER = "another window came to the front just before this, so nothing was typed or pressed. Look at the screen first";
        var f = Fresh(); HomeHands.Foreground(false); f.FrontIs = 11;
        Is("typing after the window changed", Why(() => HomeHands.Type("x")), OTHER);
        Is("keys after the window changed", Why(() => HomeHands.Press(new[] { 0x11, 0x53 })), OTHER);
        HomeHands.Foreground(true); Is("only looking changes nothing", Why(() => HomeHands.Type("x")), OTHER);
        Is("the Windows key belongs to none", Why(() => HomeHands.Press(new[] { 0x5B })), "");
        // She pressed the Windows key and Start came up.
        f = Fresh(); HomeHands.Press(new[] { 0x5B }); HomeHands.Foreground(false); f.FrontIs = 12; f.Names[12] = "SearchHost";
        Is("Start after the Windows key", Why(() => HomeHands.Type("x")), "");
        f = Fresh(); f.Names[12] = "SearchHost"; HomeHands.Foreground(false); f.FrontIs = 12;
        Is("Start that she did not open", Why(() => HomeHands.Type("x")), OTHER);
        f = Fresh(); var g = f; f.Focused = () => { g.FrontIs = 11; return ""; };
        Is("window changes while Enter is looked at", Why(() => HomeHands.Press(new[] { 0x0D })), OTHER); Is("no key", f.Count("key d"), 0);
        f = Fresh(); f.Focused = () => "unknown"; Is("focus unknown", Why(() => HomeHands.Press(new[] { 0x20 })), "unknown"); Is("no key", f.Count("key 20"), 0);
        // He speaks, or another window comes up, between two keys of one chord.
        f = Fresh(); f.On = w => { if (w == "key 11") HomeHands.Halt(true); };
        Is("spoke during Ctrl+A", Why(() => HomeHands.Press(new[] { 0x11, 0x41 })), "he spoke, so I stopped partway through the keys. Listen to him first"); Is("Ctrl let go, no A", string.Join("|", f.Log.ToArray()), "key 11|up 11");
        f = Fresh(); var k = f; f.On = w => { if (w == "key 11") k.FrontIs = 11; };
        Is("window during Ctrl+A", Why(() => HomeHands.Press(new[] { 0x11, 0x41 })).Contains("were not finished"), true); Is("no A", f.Count("key 41"), 0);
        Is("no key at all", Why(() => HomeHands.Press(new int[0])), "no key was given");
    }

    static void Asking()
    {
        Is("an error is no answer", HomeHands.Ask<string>(200, () => { throw new Exception("x"); }), null);
        Is("too slow is no answer", HomeHands.Ask<string>(30, () => { Thread.Sleep(200); return "late"; }), null);
        int tries = 0;
        Is("refused when unknown", Why(() => HomeHands.Sure<string>(500, () => { tries++; return null; }, "cannot tell")), "cannot tell"); Is("asked twice", tries, 2);
        // A dialog's Enter button: known, none, or not known.
        Is("default button", HomeHands.DefaultIn(true, 0x534B0001, id => "b" + id), "b1"); Is("no default", HomeHands.DefaultIn(true, 1, id => "x"), "");
        Is("no answer is unknown", HomeHands.DefaultIn(false, 0, id => "x"), null); Is("a button that cannot be found is unknown", HomeHands.DefaultIn(true, 0x534B0001, id => null), null);
        // What counts as being on a control: itself or something inside it, never a neighbour over it or what it stands in.
        var up = new Dictionary<string, string> { { "label", "button" }, { "button", "form" }, { "overlay", "form" }, { "form", "root" } };
        Func<string, string> parent = s => { string p; return up.TryGetValue(s, out p) ? p : null; }; Func<string, string, bool> same = (a, b) => a == b;
        foreach (var c in new Dictionary<string, bool> { { "button", true }, { "label", true }, { "overlay", false }, { "form", false }, { "root", false } }) Is("on it: " + c.Key, HomeHands.Inside(c.Key, "button", parent, same), c.Value);
        Is("nothing there", HomeHands.Inside(null, "button", parent, same), false);
        Fresh();
        var once = new HomeHands.Once(); Is("given up in time", once.GiveUp(), true); Is("never begins after that", Why(once.Begin), "too late");
        once = new HomeHands.Once(); once.Begin(); Is("already begun", once.GiveUp(), false);
        once = new HomeHands.Once(); HomeHands.Halt(true); Is("he spoke", Why(once.Begin), "he_spoke"); Is("not begun", once.Begun, false);
        var r = new System.Windows.Rect(0, 0, 10, 10);
        Func<string, string, HomeHands.Live, string> live = (k, a, l) => HomeHands.WhyNotLive(l, 3, k, "Open", a);
        Is("same", live("button", "click", new HomeHands.Live { Kind = "button", Name = "Open", Enabled = true, R = r }), "");
        Is("renamed", live("button", "click", new HomeHands.Live { Kind = "button", Name = "Delete", Enabled = true, R = r }), "control [3] is now button \"Delete\", not \"Open\": look at the new list");
        Is("disabled", live("button", "click", new HomeHands.Live { Kind = "button", Name = "Open", R = r }), "\"Open\" is disabled");
        Is("off screen", live("button", "click", new HomeHands.Live { Kind = "button", Name = "Open", Enabled = true, Offscreen = true, R = r }).Contains("not on the screen"), true);
        Is("secret", live("textbox", "set_text", new HomeHands.Live { Kind = "textbox", Name = "Open", Enabled = true, Secret = true, R = r }), "that box is for a password, and only he types those");
        Fresh(); HomeHands.pc = new NoMouse();
        Is("mouse unreadable counts as busy", HomeHands.MouseBusy(1), true); Is("and as his", HomeHands.OwnerMoved(), true);
        var f = Fresh(); Is("still mouse, first step", HomeHands.OwnerMoved(), false); f.At.X += 30; Is("then moved", HomeHands.OwnerMoved(), true);
    }
    class NoMouse : FakePc { public override HomeHands.POINT Cursor() { throw new Exception("no mouse"); } }

    static void Points()
    {
        var f = Fresh(); Set("OriginX", -1920); Set("OriginY", -200);
        var p = HomeHands.ToScreen(10, 20); Is("a monitor to the left and above", p.X + "," + p.Y, "-1910,-180");
        p = HomeHands.ToScreen(99999, -5); Is("kept on the desktop", p.X + "," + p.Y, "-921,-200");
        HomeHands.Click(10, 20, "left", 1); Is("origin once", f.Log[0], "place -1910,-180");
        // The same spot asked about and pressed: the list keeps screen positions.
        Set("listedRects", new List<System.Windows.Rect> { new System.Windows.Rect(-1915, -190, 20, 20) }); Set("listedNames", new List<string> { "Mute" }); Set("listedKinds", new List<string> { "button" });
        Is("what is under it", HomeHands.ElementAt(10, 20, 20), "[0] button \"Mute\"");
        Set("listedRects", new List<System.Windows.Rect>()); Set("listedNames", new List<string>()); Set("listedKinds", new List<string>());
    }

    static void Lines()
    {
        Fresh();
        HandsInput.Feed("{\"id\":1}"); HandsInput.Feed("{\"op\":\"halt\",\"on\":true}"); HandsInput.Feed("{\"op\":\"halt\",\"on\":false}"); HandsInput.Feed("{\"id\":2}");
        Is("first", HandsInput.Next(), "{\"id\":1}"); Is("asked before he spoke", HomeHands.Halted(), true);
        Is("second", HandsInput.Next(), "{\"id\":2}"); Is("asked after", HomeHands.Halted(), false);
    }

    // ---- Ears: synthetic sound, and a clock that is only a number ----
    static byte[] Tone(double level, int ms, int rate)
    {
        var b = new byte[rate * ms / 1000 * 2];
        for (int i = 0; i < b.Length / 2; i++) { short v = (short)Math.Max(-32000, Math.Min(32000, level * 1.414 * Math.Sin(i * 0.2))); b[i * 2] = (byte)v; b[i * 2 + 1] = (byte)(v >> 8); }
        return b;
    }
    class Room
    {
        public MicGate Gate = new MicGate(); public PlayedLevels Her = new PlayedLevels();
        public double Now = 1000; public int Turn = 1, Barges, Silent, Passed;
        double stopAt;
        public void Say(double level, int ms) { if (Now > stopAt) Turn++; Her.Add(Now, Tone(level, ms, 24000), 24000); stopAt = Math.Max(stopAt, Now) + ms; }
        /** `echo` of what she plays, plus his voice, for a while. Stops her on a barge, as the ears do. */
        public void Hear(double echo, double his, int ms)
        {
            for (int t = 0; t < ms; t += 50)
            {
                Now += 50;
                double played = Her.At(Now); bool barge;
                double mic = Math.Max(20, (Now < stopAt + 100 ? echo * played : 0) + his);
                foreach (var p in Gate.Next(Tone(mic, 50, 16000), Now < stopAt + 300, played, Turn, out barge)) { if (PlayedLevels.Rms(p, 0, p.Length) > 0) Passed++; else Silent++; }
                if (barge) { Barges++; Her.Cut(Now); stopAt = Now; }
            }
        }
    }
    static void Echo()
    {
        foreach (double echo in new[] { 0.02, 0.15, 0.6, 1.5 })
        {
            var r = new Room(); r.Hear(0, 0, 500); r.Passed = 0;
            for (int i = 0; i < 10; i++) { r.Say(i % 3 == 0 ? 1500 : 4000, 400); r.Hear(echo, 0, 400); }
            Is("her own echo " + echo, r.Barges + "/" + r.Passed, "0/0");
            r.Say(4000, 2000); r.Hear(echo, 0, 200);
            r.Hear(echo, Math.Max(3000, echo * 4000 * 2.5), 250);
            Is("he talks over her, echo " + echo, r.Barges, 1); Is("his first words come along " + echo, r.Passed >= 6, true);
            int was = r.Passed; r.Hear(echo, 3000, 300); Is("open after that " + echo, r.Passed - was, 6);
        }
        var q = new Room(); q.Say(4000, 1500); q.Hear(0.1, 0, 800); q.Hear(0.1, 6000, 100); q.Hear(0.1, 0, 400); Is("a cough of 100 ms is not him", q.Barges, 0);
        // The speakers are turned up: one mistake at most, then it has learned the room.
        q = new Room(); q.Say(4000, 1500); q.Hear(0.05, 0, 1500); q.Say(4000, 3000); q.Hear(0.5, 0, 4000); int first = q.Barges;
        q.Say(4000, 3000); q.Hear(0.5, 0, 4000); Is("learns a louder room, " + first + " then " + q.Barges, first <= 1 && q.Barges == first, true);
    }

    static void SkydiveParity()
    {
        var f = Fresh();
        Is("fresh picture initially false", HomeHands.NeedsFreshPicture(), false);
        Is("both hooks required: neither", HomeHands.HooksReady(IntPtr.Zero, IntPtr.Zero), false);
        Is("both hooks required: keyboard only", HomeHands.HooksReady(new IntPtr(1), IntPtr.Zero), false);
        Is("both hooks required: mouse only", HomeHands.HooksReady(IntPtr.Zero, new IntPtr(2)), false);
        Is("both hooks required: both", HomeHands.HooksReady(new IntPtr(1), new IntPtr(2)), true);
        long before = HomeHands.BeginPicture();
        HomeHands.MarkTakeover(true);
        Is("physical input triggers OwnerMoved", HomeHands.OwnerMoved(), true);
        Is("physical input sets NeedsFreshPicture", HomeHands.NeedsFreshPicture(), true);
        Is("physical input blocks click", Why(() => HomeHands.Click(50, 50, "left", 1)), "owner_physical_input");
        Is("no click sent after takeover", f.Count("mouse 2"), 0);
        HomeHands.CompletePicture(before);
        Is("capture begun before takeover does not clear fence", HomeHands.NeedsFreshPicture(), true);
        HomeHands.Forget();
        Is("resume retains fresh picture fence", HomeHands.NeedsFreshPicture(), true);
        Is("resume alone blocks click", Why(() => HomeHands.Click(50, 50, "left", 1)), "fresh_picture_required");
        long failedCapture = HomeHands.BeginPicture(); // no successful completion
        Is("failed capture retains fence", HomeHands.NeedsFreshPicture(), true);
        HomeHands.MarkTakeover(true); HomeHands.Forget();
        HomeHands.CompletePicture(failedCapture);
        Is("late completion after another takeover retains fence", HomeHands.NeedsFreshPicture(), true);
        HomeHands.CompletePicture(HomeHands.BeginPicture());
        Is("successful current picture clears fence", HomeHands.NeedsFreshPicture(), false);
        Is("action resumes after fresh picture", Why(() => HomeHands.Click(50, 50, "left", 1)), "");
        Is("one click only", f.Count("mouse 2"), 1);
        f = Fresh();
        var g = f;
        f.On = w => { if (g.Typed() == "abc") HomeHands.MarkTakeover(true); };
        Is("stationary physical click breaks typing", Why(() => HomeHands.Type("abcdef")), "owner_moved_typing");
        Is("no more letters after physical click", f.Typed(), "abc");
        HomeHands.ResetStop();
        Is("reset after takeover also needs fresh picture", HomeHands.NeedsFreshPicture(), true);
        Is("agent tag non-zero", HomeHands.AGENT_INPUT_TAG != IntPtr.Zero, true);
    }
}
