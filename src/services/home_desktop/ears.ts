/**
 * Tary's ears and voice on the home PC (talk mode): his microphone in, her voice out, through
 * scripts/home_desktop/home_ears.ps1 + HomeEars.cs (plain Windows audio, nothing installed).
 * Nothing is saved to disk.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Ears } from "../cloud_computer/talk_session.js";

function findEarsScript(): string {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const found = [
        path.resolve(here, "../../../scripts/home_desktop/home_ears.ps1"),
        path.resolve(process.cwd(), "scripts/home_desktop/home_ears.ps1"),
    ].find((p) => existsSync(p));
    if (!found) throw new Error("home_ears.ps1 not found next to the package");
    return found;
}

export function earsErrorWords(error: string): string {
    if (/no_microphone/.test(error)) return "I could not find a microphone on this PC.";
    if (/mic_open/.test(error)) return "Windows would not let me use the microphone. Check Settings, Privacy, Microphone.";
    if (/speaker_open/.test(error)) return "I could not open this PC's speakers.";
    return error;
}

/** Whole lines out of a stream that arrives in pieces: two words in one piece, or one word in two. */
export function byLine(each: (line: string) => void): (piece: string) => void {
    let rest = "";
    return (piece) => {
        const lines = (rest + piece).split(/\r?\n/);
        rest = lines.pop() || "";
        for (const line of lines) if (line.trim()) each(line.trim());
    };
}

/** His microphone and her voice. `onBarge`: he talked over her; her voice is already silent by then. */
export type HomeEars = Ears & { onBarge(cb: () => void): void };

export async function openEars(opts: { log?: (line: string) => void } = {}): Promise<HomeEars> {
    if (process.platform !== "win32") throw new Error("Tary's ears run only on the Windows home PC.");
    const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", findEarsScript()], { windowsHide: true });
    let onMic: ((pcm: Uint8Array) => void) | null = null;
    let onBarge: (() => void) | null = null;
    let closed = false;
    const frame = (kind: number, body: Uint8Array) => {
        if (closed) return;
        const head = Buffer.alloc(5);
        head[0] = kind;
        head.writeInt32LE(body.length, 1);
        try {
            proc.stdin.write(Buffer.concat([head, Buffer.from(body)]));
        } catch {
            /* ears already gone */
        }
    };
    proc.stdin.on("error", () => {
        closed = true;
    });
    proc.stdout.on("data", (b: Buffer) => onMic?.(new Uint8Array(b)));
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("my ears did not start in 20 s")), 20000);
        proc.stderr.setEncoding("utf8");
        proc.stderr.on(
            "data",
            byLine((line) => {
                if (line === "ready") {
                    clearTimeout(timer);
                    resolve();
                } else if (line === "barge") {
                    // Everything sent before this is dropped by the ears; this says what comes next is new.
                    frame(2, new Uint8Array(0));
                    onBarge?.();
                } else if (line.startsWith("error ")) {
                    clearTimeout(timer);
                    reject(new Error(earsErrorWords(line)));
                } else opts.log?.(`[ears] ${line.slice(0, 160)}`);
            })
        );
        proc.on("error", (err) => {
            closed = true;
            clearTimeout(timer);
            reject(new Error(`my ears could not start (${err.message})`));
        });
        proc.on("exit", (code) => {
            closed = true;
            clearTimeout(timer);
            reject(new Error(`my ears stopped (${code})`));
        });
    });
    return {
        onMic(cb) {
            onMic = cb;
        },
        onBarge(cb) {
            onBarge = cb;
        },
        play(pcm) {
            frame(1, pcm);
        },
        stopSpeaking() {
            frame(2, new Uint8Array(0));
        },
        close() {
            if (closed) return;
            closed = true;
            try {
                proc.stdin.end();
            } catch {
                /* already gone */
            }
            setTimeout(() => proc.kill(), 800);
        },
    };
}
