// Tary's ears and voice on the home PC, for talking to her hands (talk mode).
// Her own code: plain Windows winmm, nothing installed.
//   stdout: his microphone, raw PCM 16-bit mono 16 kHz, in 50 ms pieces, continuously.
//   stdin : frames [1 byte kind][4 bytes little-endian length][payload]
//           kind 1 = her voice to play (PCM 16-bit mono 24 kHz), kind 2 = stop speaking now.
//   stderr: one word per line: "ready", "error ...", and "barge" when he talks over her.
// While she is speaking the mic sends silence, so she does not hear herself through the speakers.
// When he talks over her (MicGate below tells his voice from her echo) her voice stops at once and
// the mic opens again, with the start of his sentence. HOME_EARS_FULL_DUPLEX=1 (headphones) never mutes.
// Nothing is saved to disk.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

/** How loud her own voice is at each moment, so the microphone can be compared with it. Times are in ms, from any clock. */
public class PlayedLevels
{
    struct Bit { public double From, To, Level; }
    readonly List<Bit> bits = new List<Bit>();
    double end;

    /** One stretch of her voice, handed to Windows at `now`. It plays after what is already waiting. */
    public void Add(double now, byte[] pcm, int rate)
    {
        if (end < now) end = now;
        int step = rate / 20 * 2; // 50 ms of 16-bit mono
        for (int at = 0; at < pcm.Length; at += step)
        {
            int n = Math.Min(step, pcm.Length - at);
            double ms = n * 1000.0 / (rate * 2);
            bits.Add(new Bit { From = end, To = end + ms, Level = Rms(pcm, at, n) });
            end += ms;
        }
    }

    /** The loudest she was in the last moment: sound takes a while to leave the speaker, cross the room and come back. */
    public double At(double now)
    {
        double most = 0;
        int old = 0;
        foreach (var b in bits)
        {
            if (b.To < now - 1000) { old++; continue; }
            if (b.From <= now + 50 && b.To >= now - 400 && b.Level > most) most = b.Level;
        }
        if (old > 0) bits.RemoveRange(0, old);
        return most;
    }

    /** She was cut off: nothing after `now` will sound. */
    public void Cut(double now)
    {
        for (int i = bits.Count - 1; i >= 0; i--)
        {
            var b = bits[i];
            if (b.From >= now) bits.RemoveAt(i);
            else if (b.To > now) { b.To = now; bits[i] = b; }
        }
        end = now;
    }

    public static double Rms(byte[] pcm, int at, int n)
    {
        double sum = 0; int count = n / 2;
        for (int i = 0; i < count; i++) { double v = (short)(pcm[at + i * 2] | (pcm[at + i * 2 + 1] << 8)); sum += v * v; }
        return count == 0 ? 0 : Math.Sqrt(sum / count);
    }
}

/**
 * Decides, for each 50 ms of microphone, whether it is passed on or replaced by silence while she
 * speaks, and notices when he talks over her. It learns how loud her own voice comes back in this
 * room (the echo ratio) and only hears him when the microphone is well above that in 3 of the last
 * 4 pieces. No audio device and no clock in here.
 */
public class MicGate
{
    const double FLOOR = 400;      // quieter than this is never him talking over her
    const double ABOVE = 2.0;      // how far above her own echo his voice must be
    const int WARM = 8;            // the first 0.4 s of her voice only teach her the room
    const int PRE_ROLL = 6;        // 300 ms: the start of his sentence, from before it was noticed
    public double Ratio;           // microphone level for each unit of her played level
    double noise = 60;
    int warm, turn = -1, after = -1, quietAfter;
    bool open;
    double triggerRatio;
    readonly Queue<bool> loud = new Queue<bool>();
    readonly Queue<double> loudRatio = new Queue<double>();
    readonly Queue<byte[]> held = new Queue<byte[]>();

    /**
     * What to send for this piece (silence, the piece, or his whole first 300 ms).
     * `speaking`: her voice is sounding or has only just stopped. `played`: how loud it is.
     * `newTurn`: goes up each time she starts speaking again.
     */
    public List<byte[]> Next(byte[] piece, bool speaking, double played, int newTurn, out bool barge)
    {
        barge = false;
        var send = new List<byte[]>();
        double mic = PlayedLevels.Rms(piece, 0, piece.Length);
        if (newTurn != turn) { turn = newTurn; open = false; loud.Clear(); loudRatio.Clear(); }
        CheckLast(mic);
        if (!speaking)
        {
            if (mic < 3 * noise + 100) noise += (mic - noise) * 0.02;
            held.Clear(); loud.Clear(); loudRatio.Clear();
            send.Add(piece);
            return send;
        }
        if (open) { send.Add(piece); return send; }
        held.Enqueue(piece);
        while (held.Count > PRE_ROLL) held.Dequeue();
        bool him = false;
        double now = played > 200 ? mic / played : 0;
        if (warm < WARM)
        {
            if (played > 200) { warm++; if (now > Ratio) Ratio = now; }
        }
        else
        {
            him = mic > Math.Max(Math.Max(FLOOR, 4 * noise), ABOVE * Ratio * played);
            // Her echo, not him: follow the room, quickly up and slowly down.
            if (!him && played > 200) Ratio += (now - Ratio) * (now > Ratio ? 0.3 : 0.03);
        }
        loud.Enqueue(him); loudRatio.Enqueue(him ? now : 0);
        if (loud.Count > 4) { loud.Dequeue(); loudRatio.Dequeue(); }
        int hits = 0; foreach (bool b in loud) if (b) hits++;
        if (hits < 3) { send.Add(new byte[piece.Length]); return send; }
        barge = true; open = true; after = 0; quietAfter = 0; triggerRatio = 0;
        foreach (double r in loudRatio) if (r > triggerRatio) triggerRatio = r;
        send.AddRange(held);
        held.Clear(); loud.Clear(); loudRatio.Clear();
        return send;
    }

    /** Her voice stopped and the room went silent with it: that was her own echo, so the room is louder than it had learned. */
    void CheckLast(double mic)
    {
        if (after < 0) return;
        after++;
        if (after > 8 && mic < Math.Max(FLOOR, 4 * noise)) quietAfter++;
        if (after < 16) return;
        if (quietAfter >= 7 && triggerRatio > Ratio) Ratio = triggerRatio;
        after = -1;
    }
}

public static class HomeEars
{
    [StructLayout(LayoutKind.Sequential)]
    struct WAVEFORMATEX { public ushort wFormatTag, nChannels; public uint nSamplesPerSec, nAvgBytesPerSec; public ushort nBlockAlign, wBitsPerSample, cbSize; }
    [StructLayout(LayoutKind.Sequential)]
    struct WAVEHDR { public IntPtr lpData; public uint dwBufferLength, dwBytesRecorded; public IntPtr dwUser; public uint dwFlags, dwLoops; public IntPtr lpNext, reserved; }

    [DllImport("winmm.dll")] static extern int waveInGetNumDevs();
    [DllImport("winmm.dll")] static extern int waveInOpen(out IntPtr h, uint dev, ref WAVEFORMATEX f, IntPtr cb, IntPtr inst, uint flags);
    [DllImport("winmm.dll")] static extern int waveInPrepareHeader(IntPtr h, IntPtr hdr, uint size);
    [DllImport("winmm.dll")] static extern int waveInAddBuffer(IntPtr h, IntPtr hdr, uint size);
    [DllImport("winmm.dll")] static extern int waveInStart(IntPtr h);
    [DllImport("winmm.dll")] static extern int waveInReset(IntPtr h);
    [DllImport("winmm.dll")] static extern int waveInClose(IntPtr h);
    [DllImport("winmm.dll")] static extern int waveOutOpen(out IntPtr h, uint dev, ref WAVEFORMATEX f, IntPtr cb, IntPtr inst, uint flags);
    [DllImport("winmm.dll")] static extern int waveOutPrepareHeader(IntPtr h, IntPtr hdr, uint size);
    [DllImport("winmm.dll")] static extern int waveOutUnprepareHeader(IntPtr h, IntPtr hdr, uint size);
    [DllImport("winmm.dll")] static extern int waveOutWrite(IntPtr h, IntPtr hdr, uint size);
    [DllImport("winmm.dll")] static extern int waveOutReset(IntPtr h);
    [DllImport("winmm.dll")] static extern int waveOutClose(IntPtr h);

    const uint MAPPER = 0xFFFFFFFF, DONE = 1, PREPARED = 2;
    static readonly uint HDR = (uint)Marshal.SizeOf(typeof(WAVEHDR));
    static volatile bool running = true;
    static readonly object outLock = new object();
    static readonly List<IntPtr> playing = new List<IntPtr>();
    static long quietUntilTicks = 0;
    static IntPtr hOut = IntPtr.Zero;
    static readonly PlayedLevels levels = new PlayedLevels();
    static int turn;             // how often she has started speaking
    static bool dropping;        // he talked over her: what was still on its way is not played
    static double Now() { return DateTime.UtcNow.Ticks / 10000.0; }

    /** Silence, now. Safe from any thread. */
    static void Hush(bool drop)
    {
        lock (outLock)
        {
            dropping = drop;
            waveOutReset(hOut);
            FreeDone(true);
            levels.Cut(Now());
        }
    }

    static WAVEFORMATEX Pcm(uint rate)
    {
        return new WAVEFORMATEX { wFormatTag = 1, nChannels = 1, nSamplesPerSec = rate, nAvgBytesPerSec = rate * 2, nBlockAlign = 2, wBitsPerSample = 16, cbSize = 0 };
    }

    /** True while her voice is coming out of the speakers (plus a short tail for the room's echo). */
    static bool Speaking()
    {
        lock (outLock) { if (playing.Count > 0) return true; }
        return DateTime.UtcNow.Ticks < Interlocked.Read(ref quietUntilTicks);
    }

    static void FreeDone(bool all)
    {
        lock (outLock)
        {
            for (int i = playing.Count - 1; i >= 0; i--)
            {
                var h = (WAVEHDR)Marshal.PtrToStructure(playing[i], typeof(WAVEHDR));
                if (!all && (h.dwFlags & DONE) == 0) continue;
                waveOutUnprepareHeader(hOut, playing[i], HDR);
                Marshal.FreeHGlobal(h.lpData);
                Marshal.FreeHGlobal(playing[i]);
                playing.RemoveAt(i);
                Interlocked.Exchange(ref quietUntilTicks, DateTime.UtcNow.AddMilliseconds(300).Ticks);
            }
        }
    }

    static void Mic(bool fullDuplex)
    {
        const int PIECE = 1600; // 50 ms at 16 kHz, 16-bit mono
        IntPtr hIn;
        var f = Pcm(16000);
        int err = waveInOpen(out hIn, MAPPER, ref f, IntPtr.Zero, IntPtr.Zero, 0);
        if (err != 0) { Console.Error.WriteLine("error mic_open " + err); running = false; return; }
        var hdrs = new IntPtr[8];
        for (int i = 0; i < hdrs.Length; i++)
        {
            var h = new WAVEHDR { lpData = Marshal.AllocHGlobal(PIECE), dwBufferLength = PIECE };
            hdrs[i] = Marshal.AllocHGlobal((int)HDR);
            Marshal.StructureToPtr(h, hdrs[i], false);
            waveInPrepareHeader(hIn, hdrs[i], HDR);
            waveInAddBuffer(hIn, hdrs[i], HDR);
        }
        waveInStart(hIn);
        Console.Error.WriteLine("ready");
        var stdout = Console.OpenStandardOutput();
        var piece = new byte[PIECE];
        var gate = new MicGate();
        int next = 0;
        try
        {
            while (running)
            {
                var h = (WAVEHDR)Marshal.PtrToStructure(hdrs[next], typeof(WAVEHDR));
                if ((h.dwFlags & DONE) == 0) { Thread.Sleep(8); continue; }
                int n = (int)Math.Min(h.dwBytesRecorded, PIECE);
                Marshal.Copy(h.lpData, piece, 0, n);
                if (fullDuplex) stdout.Write(piece, 0, n);
                else
                {
                    var mine = new byte[n]; // the gate keeps the last few pieces
                    Buffer.BlockCopy(piece, 0, mine, 0, n);
                    bool speaking = Speaking(), barge; double played; int at;
                    lock (outLock) { played = levels.At(Now()); at = turn; }
                    var send = gate.Next(mine, speaking, played, at, out barge);
                    if (barge) { Hush(true); Console.Error.WriteLine("barge"); }
                    foreach (var part in send) stdout.Write(part, 0, part.Length);
                }
                stdout.Flush();
                h.dwFlags = PREPARED; h.dwBytesRecorded = 0;
                Marshal.StructureToPtr(h, hdrs[next], false);
                waveInAddBuffer(hIn, hdrs[next], HDR);
                next = (next + 1) % hdrs.Length;
            }
        }
        catch (IOException) { running = false; }
        waveInReset(hIn); waveInClose(hIn);
    }

    static bool ReadFull(Stream s, byte[] b, int n)
    {
        int got = 0;
        while (got < n) { int r = s.Read(b, got, n - got); if (r <= 0) return false; got += r; }
        return true;
    }

    public static void Run()
    {
        bool fullDuplex = Environment.GetEnvironmentVariable("HOME_EARS_FULL_DUPLEX") == "1";
        if (waveInGetNumDevs() < 1) { Console.Error.WriteLine("error no_microphone"); return; }
        var fo = Pcm(24000);
        if (waveOutOpen(out hOut, MAPPER, ref fo, IntPtr.Zero, IntPtr.Zero, 0) != 0) { Console.Error.WriteLine("error speaker_open"); return; }
        var mic = new Thread(() => Mic(fullDuplex)) { IsBackground = true };
        mic.Start();
        var tidy = new Thread(() => { while (running) { FreeDone(false); Thread.Sleep(40); } }) { IsBackground = true };
        tidy.Start();
        var stdin = Console.OpenStandardInput();
        var head = new byte[5];
        while (running && ReadFull(stdin, head, 5))
        {
            int len = BitConverter.ToInt32(head, 1);
            if (len < 0 || len > 4 * 1024 * 1024) break;
            var body = new byte[len];
            if (len > 0 && !ReadFull(stdin, body, len)) break;
            if (head[0] == 2) { Hush(false); continue; }
            if (head[0] != 1 || len == 0) continue;
            var h = new WAVEHDR { lpData = Marshal.AllocHGlobal(len), dwBufferLength = (uint)len };
            Marshal.Copy(body, 0, h.lpData, len);
            IntPtr p = Marshal.AllocHGlobal((int)HDR);
            Marshal.StructureToPtr(h, p, false);
            lock (outLock)
            {
                if (dropping) { Marshal.FreeHGlobal(h.lpData); Marshal.FreeHGlobal(p); continue; }
                waveOutPrepareHeader(hOut, p, HDR);
                if (playing.Count == 0) turn++;
                playing.Add(p);
                levels.Add(Now(), body, 24000);
                waveOutWrite(hOut, p, HDR);
            }
        }
        running = false;
        waveOutReset(hOut); FreeDone(true); waveOutClose(hOut);
    }
}
