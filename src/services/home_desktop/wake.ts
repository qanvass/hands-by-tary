/**
 * "Hey Tary" on the home PC: opens the same talk session Ctrl+Alt+T opens.
 *
 * Off unless HOME_HANDS_WAKE_WORD=1. Two steps, because a talk session can see his screen and hear
 * the room, so a TV must not open one by accident:
 *   1. wake_word.ps1 listens on this PC only, with Windows' own recognizer, and is easily fooled.
 *   2. Only the second or two of sound it took for her name is checked by Gemini. "No", no answer,
 *      or no internet means nothing opens.
 * A session opened this way ends by itself if nobody speaks to her (HOME_TALK_FIRST_WORD_S).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = (name: string) => path.resolve(here, "../../../scripts/home_desktop", name);

// Her name is never mentioned here: told what to expect, the model "heard" it in ordinary speech
// (measured in testing: 294 of 446 near misses passed).
export const WAKE_QUESTION = "Transcribe this audio word for word. It may be cut off at either end. Write only the words you hear. If there is no clear speech, write NONE.";

/** Her name called, and nothing that only sounds close ("hey there", "they carry", "hey Harry"). */
export function isHerName(words: string): boolean {
    return /^\W*(hey|hay|hi|ay|eh)\W+(tary|terry|terri|teri|terrie|tery|tari|tarry|tarie|teary)\b/i.test(words.trim());
}

/** At most `max` checks in an hour, so a loud TV cannot run up a bill. */
export function hourly(max: number, now: () => number = Date.now): () => boolean {
    let used: number[] = [];
    return () => {
        used = used.filter((t) => now() - t < 3_600_000);
        if (used.length >= max) return false;
        used.push(now());
        return true;
    };
}

export function createWakeCheck(apiKey: string, model = process.env.HOME_HANDS_WAKE_MODEL || "gemini-3.5-flash-lite"): (wavBase64: string) => Promise<string> {
    const ai = new GoogleGenAI({ apiKey });
    return async (wavBase64) => {
        const out = await ai.models.generateContent({
            model,
            contents: [{ role: "user", parts: [{ inlineData: { mimeType: "audio/wav", data: wavBase64 } }, { text: WAKE_QUESTION }] }],
            config: { temperature: 0, maxOutputTokens: 40, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL }, abortSignal: AbortSignal.timeout(6000) },
        });
        return String(out.text || "").replace(/\s+/g, " ").trim();
    };
}

/** Reads wake_word.ps1's lines and calls back with each suspected sound. */
export function readSuspects(proc: ChildProcess, on: (s: { c: number; at: number; wav: string }) => void): void {
    let buf = "";
    proc.stdout?.setEncoding("utf8");
    proc.stdout?.on("data", (d: string) => {
        buf += d;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            try {
                const m = JSON.parse(line);
                if (typeof m?.wav === "string") on(m);
            } catch {
                /* not one of ours */
            }
        }
    });
}

export function startListener(args: string[] = []): ChildProcess {
    return spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script("wake_word.ps1"), ...args], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
    });
}

/** Is a talk session open already (his shortcut, or an earlier "Hey Tary")? */
function talking(): Promise<boolean> {
    return new Promise((resolve) => {
        const p = spawn(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-Command", "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'hands\\.js\"?\\s+--talk' }).Count"],
            { windowsHide: true }
        );
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.on("error", () => resolve(true));
        p.on("exit", () => resolve(out.trim() !== "0"));
    });
}

/** Opens the talk window and resolves when it is closed. */
export function openTalk(file = script("talk_to_tary.ps1")): Promise<void> {
    return new Promise((resolve) => {
        // "start" gives it a window of its own, like the shortcut's; /wait lasts until he closes it.
        const p = spawn("cmd.exe", ["/d", "/s", "/c", `"start "Tary" /wait powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${file}""`], {
            windowsVerbatimArguments: true, // "start" takes its first quoted words as the window's title
            windowsHide: true,
            stdio: "ignore",
            env: { ...process.env, HOME_TALK_FIRST_WORD_S: "25" },
        });
        p.on("error", () => resolve());
        p.on("exit", () => resolve());
    });
}

function chime(): void {
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(New-Object Media.SoundPlayer \"$env:WINDIR\\Media\\Speech On.wav\").PlaySync()"], { windowsHide: true, stdio: "ignore" }).on("error", () => undefined);
}

export function startWakeWord(apiKey: string, log: (line: string) => void, env: NodeJS.ProcessEnv = process.env): void {
    if (env.HOME_HANDS_WAKE_WORD !== "1" || process.platform !== "win32") return;
    if (!apiKey || !existsSync(script("wake_word.ps1"))) return log("wake word: cannot start (no key or no listener file)");
    const check = createWakeCheck(apiKey);
    const mayCheck = hourly(Number(env.HOME_HANDS_WAKE_CHECKS_PER_HOUR || 40));
    const minConfidence = Number(env.HOME_HANDS_WAKE_MIN_CONFIDENCE || 0.92);
    let told = false;
    const listen = () => {
        const proc = startListener(["-ParentId", String(process.pid)]);
        const began = Date.now();
        let busy = false;
        let opening: Promise<void> | null = null;
        readSuspects(proc, async (s) => {
            if (busy || s.c < minConfidence) return;
            if (!mayCheck()) {
                if (!told) log("wake word: too many near misses this hour, so it is waiting. Ctrl+Alt+T still works");
                told = true;
                return;
            }
            told = false;
            busy = true;
            try {
                const words = await check(s.wav);
                const yes = isHerName(words);
                // Only whether it was her name is written down, never what was said in the room.
                log(`wake word: ${yes ? "heard her name" : "not her name"} (Windows was ${s.c} sure)`);
                if (yes && !(await talking())) {
                    chime();
                    opening = openTalk();
                    proc.kill(); // lets go of the microphone while they talk
                }
            } catch (err: any) {
                log(`wake word: could not check (${String(err?.message || err).slice(0, 80)}), so nothing opened`);
            } finally {
                busy = false;
            }
        });
        proc.stderr?.on("data", (d) => log(`wake word: ${String(d).trim().slice(0, 160)}`));
        proc.on("error", () => undefined);
        proc.on("close", async () => {
            await opening;
            // A listener that dies at once (no microphone) is not restarted in a tight circle.
            setTimeout(listen, opening ? 1000 : Date.now() - began < 10_000 ? 60_000 : 2000);
        });
    };
    log('wake word: on. Say "Hey Tary"');
    listen();
}
