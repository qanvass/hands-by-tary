/**
 * Tary's hands on the owner's own Windows PC: a CloudDesktop (the same interface her computer
 * loop drives) backed by scripts/home_desktop/home_hands.ps1, which captures the screen and sends
 * real mouse and keyboard input. Her hand is drawn where she acts. Runs only on the home PC.
 */
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { typedNotEntered, type CloudDesktop } from "../cloud_computer/desktop.js";
import { canonicalKeys } from "../cloud_computer/keys.js";
import { denormalize } from "../cloud_computer/policy.js";

/** Screenshots sent to her eyes are scaled to this width (coordinates are 0-1000, so scale is free). */
export const SHOT_MAX_WIDTH = 1440;
/** Live-view frames (streaming hands): smaller than a screenshot, sent about once a second. */
export const FRAME_MAX_WIDTH = 1024;
const FRAME_JPEG_QUALITY = 60;

type Answer = { id?: number; ok?: boolean; error?: string; png?: string; ready?: boolean; width?: number; height?: number };

/** Key names as they are given, each chord kept as "a+b", read by the one key reader everything uses. */
export function normalizeKeys(keys: string[]): string[] {
    return keys.map((k) => canonicalKeys([k]).join("+"));
}

/** Why a step was not run because he is talking. */
export const HE_IS_SPEAKING = "he spoke, so this step was not run. Listen to him first";

/** The PC's refusals in plain words. These end the job: she must not keep going. */
export function handsErrorWords(error: string): string {
    if (error === "owner_physical_input") return "You moved the mouse or used the keyboard, so I stopped and let you have it.";
    if (error === "fresh_picture_required") return "I need a fresh picture before I can safely act.";
    if (error === "owner_moved") return "You moved the mouse, so I stopped and let you have it.";
    if (error === "owner_moved_typing") return "You moved the mouse while I was typing, so I stopped partway and let you have it.";
    // No comma after "mouse": these words must never be taken for a step that may simply run again.
    if (error === "owner_moved_partway") return "You moved the mouse partway through this step, so I stopped and let you have it.";
    if (error === "he_spoke") return HE_IS_SPEAKING;
    if (error === "owner_typing") return "You used the keyboard while I was typing, so I stopped partway and let you have it.";
    if (error === "owner_stopped") return "You pressed Escape twice, so I stopped and left your PC alone.";
    if (error === "locked") return "Your PC is locked or showing a Windows security prompt, so I did not touch it.";
    if (error === "elevated_window") return "That window is running as Administrator, so Windows will not let me click or type in it. Please handle that window yourself.";
    return error;
}

/** Letters sent to Windows in one go. Short, so a spoken "stop" ends the typing within a fraction of a second. */
const TYPE_PIECE = 16;

/** Types a text piece by piece, looking between pieces whether he broke in, then Enter if it was asked for. */
export async function typeInPieces(
    text: string,
    pressEnter: boolean,
    type: (piece: string, more: boolean) => Promise<unknown>,
    enter: () => Promise<unknown>,
    halted: () => boolean
): Promise<void> {
    const letters = Array.from(text);
    for (let at = 0; at < letters.length; at += TYPE_PIECE) {
        if (halted()) throw new Error(`he spoke, so the typing stopped after ${at} of ${letters.length} characters. Listen to him first`);
        try {
            await type(letters.slice(at, at + TYPE_PIECE).join(""), at > 0);
        } catch (err: any) {
            // Part of it is already typed, so this must never be taken for a step to simply run again.
            if (at > 0 && /^You moved the mouse, /.test(String(err?.message || err))) throw new Error(handsErrorWords("owner_moved_typing"));
            throw err;
        }
    }
    if (!pressEnter) return;
    if (halted()) throw new Error("he spoke, so the text is typed but Enter was not pressed. Listen to him first");
    try {
        await enter();
    } catch (err: any) {
        const why = String(err?.message || err);
        if (!letters.length) throw new Error(why);
        // The text is in: say so, in words that are never taken for "type it all again".
        if (/^You moved the mouse/.test(why)) throw new Error("You moved the mouse before I pressed Enter. The text is typed, and I left it there for you.");
        if (/^You used the keyboard/.test(why)) throw new Error("You used the keyboard before I pressed Enter. The text is typed, and I left it there for you.");
        throw new Error(typedNotEntered(why));
    }
}

export function findHandsScript(): string {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
        path.resolve(here, "../../../scripts/home_desktop/home_hands.ps1"), // dist/services/home_desktop or src/services/home_desktop
        path.resolve(process.cwd(), "scripts/home_desktop/home_hands.ps1"),
    ];
    const found = candidates.find((p) => existsSync(p));
    if (!found) throw new Error("home_hands.ps1 not found next to the package");
    return found;
}

/** A plain http(s) address, or "" when the text is not one. A bare "example.com" gets https://. */
export function webAddress(text: string): string {
    const raw = String(text || "").trim();
    if (!raw || /\s/.test(raw)) return "";
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    try {
        const u = new URL(withScheme);
        if (u.protocol !== "http:" && u.protocol !== "https:") return "";
        if (!u.hostname.includes(".") && u.hostname !== "localhost") return "";
        return u.toString();
    } catch {
        return "";
    }
}

/** One entry of the Start menu's app list (Get-StartApps). */
export interface StartApp {
    name: string;
    id: string;
}

const squash = (s: string) =>
    String(s || "")
        .toLowerCase()
        .replace(/\b(the|app|application|program)\b/g, " ")
        .replace(/[^a-z0-9]+/g, "");

/** Uninstallers, help files and readmes share an app's name but are never what he means. */
const NOT_AN_APP = /\b(uninstall|uninstaller|remove|help|readme|read me|documentation|manual|release notes|license|website)\b/i;

/**
 * The installed app he means, or null. Only names from the Start menu's own list can come back,
 * so the words she heard choose an entry and are never run themselves.
 * Order: the same name, then a name that starts with it, then one that contains it, then one his
 * words contain ("open the Steam app" -> Steam). The shortest name wins inside each step.
 */
export function pickStartApp(apps: StartApp[], wanted: string): StartApp | null {
    const w = squash(wanted);
    if (!w) return null;
    const words = (s: string) => String(s || "").toLowerCase().split(/[^a-z0-9+]+/).map(squash).filter(Boolean);
    // Every run of whole words, joined: "Microsoft Edge" -> microsoftedge, edge; "open spotify please" -> ..., spotify, ...
    const runs = (s: string) => {
        const ws = words(s);
        const out = new Set<string>();
        for (let i = 0; i < ws.length; i++) for (let j = i + 1; j <= ws.length; j++) out.add(ws.slice(i, j).join(""));
        return out;
    };
    const said = runs(wanted);
    const real = apps.filter((a) => a.name && a.id && !NOT_AN_APP.test(a.name));
    const tiers: Array<(a: StartApp) => boolean> = [
        (a) => squash(a.name) === w,
        (a) => squash(a.name).startsWith(w),
        // A later word of the name starts with what he said ("Edge" -> Microsoft Edge), never the middle of a word.
        (a) => [...runs(a.name)].some((r) => r.startsWith(w)),
        // He said the app's whole name among other words ("open the Spotify app please").
        (a) => said.has(squash(a.name)),
    ];
    for (const fits of tiers) {
        const hits = real.filter(fits).sort((a, b) => a.name.length - b.name.length);
        if (hits.length) return hits[0];
    }
    return null;
}

/** A few installed names that look like what he said, for when nothing matched. */
export function nearStartApps(apps: StartApp[], wanted: string, max = 5): string[] {
    const w = squash(wanted);
    const grams = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
    const g = grams(w);
    const score = (n: string) => {
        const h = grams(squash(n));
        let same = 0;
        for (const x of g) if (h.has(x)) same += 1;
        return same / Math.max(1, g.size + h.size - same);
    };
    return apps
        .filter((a) => a.name && !NOT_AN_APP.test(a.name))
        .map((a) => ({ name: a.name, s: score(a.name) }))
        .filter((a) => a.s >= 0.3)
        .sort((a, b) => b.s - a.s)
        .slice(0, max)
        .map((a) => a.name);
}

/** Raw UTF-8 bytes, so an app called "Café" keeps its name whatever code page Windows uses. */
export const utf8Out = (command: string) => `$j = [string](${command}); $b = [Text.Encoding]::UTF8.GetBytes($j); $o = [Console]::OpenStandardOutput(); $o.Write($b, 0, $b.Length); $o.Flush()`;
const LIST_APPS = utf8Out("Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress");

function readStartApps(): Promise<StartApp[]> {
    return new Promise((resolve, reject) => {
        const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", LIST_APPS], {
            windowsHide: true,
        });
        let out = "";
        const timer = setTimeout(() => {
            p.kill();
            reject(new Error("the app list took too long"));
        }, 15_000);
        p.stdout.setEncoding("utf8");
        p.stdout.on("data", (d: string) => (out += d));
        p.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
        });
        p.on("close", () => {
            clearTimeout(timer);
            try {
                const raw = JSON.parse(out.trim() || "[]");
                const list = Array.isArray(raw) ? raw : [raw];
                resolve(list.map((a: any) => ({ name: String(a?.Name || ""), id: String(a?.AppID || "") })).filter((a) => a.name && a.id));
            } catch {
                reject(new Error("could not read the app list"));
            }
        });
    });
}

let startApps: { at: number; apps: StartApp[] } | null = null;
async function installedApps(): Promise<StartApp[]> {
    if (startApps && Date.now() - startApps.at < 10 * 60_000) return startApps.apps;
    const apps = await readStartApps();
    startApps = { at: Date.now(), apps };
    return apps;
}

export type HomeDesktop = CloudDesktop & {
    /**
     * "process|title" of the window that has keyboard focus. What she types or presses next must go
     * to the window this answered about; `look` (only looking, not deciding) leaves that alone.
     */
    foreground(look?: boolean): Promise<string>;
    /** He spoke, and nothing has been let through since. */
    halted(): boolean;
    /** The focused window's controls from Windows UI Automation, one per line. */
    elements(max?: number, timeoutMs?: number): Promise<string>;
    /** He pressed Escape twice since the job began. */
    stopped(): Promise<boolean>;
    /** Talk mode: after he took the mouse and asked for something new, she may act again. */
    resume(): Promise<void>;
    /** "part|process|title" of the window under a point on her 0-1000 grid ("close" part = its close button). */
    windowAt(x: number, y: number): Promise<string>;
    /** He is moving the mouse right now. */
    mouseBusy(): Promise<boolean>;
    /** Open a web address in his default browser (http and https only). */
    openUrl(url: string): Promise<void>;
    /** Draw a click-through, capture-excluded annotation or notice pill on screen. */
    annotate?(opts: { kind: "box" | "circle" | "arrow" | "label" | "notice"; x?: number; y?: number; x2?: number; y2?: number; text?: string; color?: string; durationMs?: number }): Promise<void>;
    /** Clear all on-screen annotations and notice pills. */
    clearAnnotations?(): Promise<void>;
    close(): void;
};

/** Resolves once Windows has started the program, so "could not start" is never reported as opened. */
function begun(child: ChildProcess): Promise<void> {
    return new Promise((resolve, reject) => {
        child.once("spawn", () => {
            child.unref();
            resolve();
        });
        child.once("error", (err) => reject(new Error(`Windows could not open it (${err.message})`)));
    });
}

/** Steps that touch his PC. "may_act" only asks whether something outside the helper may go ahead. */
const ACTS = new Set(["click", "move", "drag", "down", "up", "scroll", "type", "press", "use", "may_act"]);

/** One line to the helper. It reads a halt the moment it arrives, also while a step is running. */
export const haltLine = (on: boolean) => `{"op":"halt","on":${on}}\n`;

export async function openWindowsDesktop(
    opts: { showHand?: boolean; log?: (line: string) => void; /** Tests only: a stand-in for the Windows helper. */ helper?: () => ChildProcessWithoutNullStreams } = {}
): Promise<HomeDesktop> {
    if (process.platform !== "win32" && !opts.helper) throw new Error("Tary's PC hands run only on the Windows home PC.");
    const proc: ChildProcessWithoutNullStreams = opts.helper
        ? opts.helper()
        : spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", findHandsScript()], {
              windowsHide: true,
              env: { ...process.env, HOME_HANDS_NO_CURSOR: opts.showHand === false ? "1" : "0" },
          });
    let buf = "";
    let nextId = 1;
    const waiting = new Map<number, (a: Answer) => void>();
    let onReady: ((a: Answer) => void) | null = null;
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith("{")) continue;
            let a: Answer;
            try {
                a = JSON.parse(line);
            } catch {
                continue;
            }
            if (onReady && a.id == null) {
                onReady(a);
                onReady = null;
                continue;
            }
            const fn = a.id != null ? waiting.get(a.id) : undefined;
            if (fn) {
                waiting.delete(a.id!);
                fn(a);
            }
        }
    });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (d: string) => opts.log?.(`[hands] ${d.trim()}`));
    /** Why the helper is gone, once it is. */
    let gone = "";
    const failAll = (why: string) => {
        gone = gone || why;
        for (const fn of waiting.values()) fn({ ok: false, error: why });
        waiting.clear();
        onReady?.({ ok: false, error: why });
    };
    proc.on("exit", (code) => failAll(`hands process exited (${code})`));
    proc.on("error", (err) => failAll(`hands could not start (${err.message})`));
    proc.stdin.on("error", () => failAll("hands process stopped listening"));

    const ready = await new Promise<Answer>((resolve) => {
        const timer = setTimeout(() => resolve({ ok: false, error: "hands did not start in 20 s" }), 20000);
        onReady = (a) => {
            clearTimeout(timer);
            resolve(a);
        };
        if (gone) onReady({ ok: false, error: gone });
    });
    if (!ready.ready || !ready.width || !ready.height) {
        proc.kill();
        throw new Error(ready.error || "hands did not start");
    }

    /** True only while the one step he said yes to is running. */
    let approved = false;
    /** He spoke while she was typing. */
    let halted = false;
    const ask = (op: string, args: Record<string, unknown> = {}, timeoutMs = 20000): Promise<Answer> =>
        new Promise((resolve, reject) => {
            if (gone) return reject(new Error(gone));
            // Looked at last, right before it is sent: nothing of hers starts once he is talking.
            if (halted && ACTS.has(op)) return reject(new Error(HE_IS_SPEAKING));
            const id = nextId++;
            const timer = setTimeout(() => {
                waiting.delete(id);
                // Given up on, so it must not happen later either: a halt and its end drop every step asked for before it.
                if (ACTS.has(op)) proc.stdin.write(haltLine(true) + (halted ? "" : haltLine(false)));
                reject(new Error(ACTS.has(op) ? `hands ${op} timed out, so I could not see whether it worked` : `hands ${op} timed out`));
            }, timeoutMs);
            waiting.set(id, (a) => {
                clearTimeout(timer);
                if (a.ok) resolve(a);
                else reject(new Error(handsErrorWords(a.error || `hands ${op} failed`)));
            });
            proc.stdin.write(JSON.stringify({ id, op, ...args, ...(approved ? { approved: true } : {}) }) + "\n");
        });
    const typeText = (text: string, pressEnter: boolean) =>
        typeInPieces(text, pressEnter, (piece, more) => ask("type", { text: piece, more }, 60000), () => ask("press", { keys: ["enter"], afterTyping: text.length > 0 }), () => halted);
    /** For what Windows opens itself. He may have spoken while the answer was on its way. */
    const mayAct = async () => {
        await ask("may_act");
        if (halted) throw new Error(HE_IS_SPEAKING);
    };
    /** Her 0-1000 grid to a pixel: the same sum a click uses, so what is asked about is what is pressed. */
    const point = (x: number, y: number) => ({ x: denormalize(x, width), y: denormalize(y, height) });

    /** Short-lived single-use cache populated by `observe` so frame + elements + foreground(true) run in one parallel C# call. */
    let observed: { at: number; jpg?: string; elements?: string; foreground?: string } | null = null;
    const takeObserved = <K extends "jpg" | "elements" | "foreground">(key: K): string | undefined => {
        if (!observed) return undefined;
        if (Date.now() - observed.at > 500) {
            observed = null;
            return undefined;
        }
        const val = observed[key];
        if (val !== undefined) delete observed[key];
        if (observed.jpg === undefined && observed.elements === undefined && observed.foreground === undefined) observed = null;
        return val;
    };

    // A new job: forget any earlier Escape-twice stop.
    await ask("reset").catch(() => undefined);
    const width = ready.width;
    const height = ready.height;
    return {
        id: "home-pc",
        liveUrl: "",
        width,
        height,
        async click(x, y, button = "left") {
            observed = null;
            await ask("click", { x, y, button, count: 1 });
        },
        async doubleClick(x, y) {
            observed = null;
            await ask("click", { x, y, button: "left", count: 2 });
        },
        async move(x, y) {
            await ask("move", { x, y });
        },
        async drag(x1, y1, x2, y2) {
            observed = null;
            await ask("drag", { x: x1, y: y1, x2, y2 });
        },
        async mouseDown(x, y) {
            observed = null;
            await ask("down", { x, y });
        },
        async mouseUp(x, y) {
            observed = null;
            await ask("up", { x, y });
        },
        typeText,
        halt(on = true) {
            if (on === halted) return;
            halted = on;
            if (!gone) proc.stdin.write(haltLine(on));
        },
        halted() {
            return halted;
        },
        async approving(step) {
            approved = true;
            try {
                return await step();
            } finally {
                approved = false;
            }
        },
        async press(keys) {
            observed = null;
            await ask("press", { keys: canonicalKeys(keys) });
        },
        async scroll(x, y, direction, pixels) {
            observed = null;
            await ask("scroll", { x, y, direction, pixels });
        },
        async wait(seconds) {
            await new Promise((r) => setTimeout(r, Math.max(0, seconds) * 1000));
        },
        async screenshot() {
            // Wait until the screen stops changing (150 ms to 2.5 s) instead of a fixed 600 ms:
            // quick screens are read sooner, a slow page or a cold Start menu gets longer.
            await ask("settle", { minMs: 150, maxMs: 2500 }, 10000).catch(() => new Promise((r) => setTimeout(r, 600)));
            const a = await ask("screenshot", { maxW: SHOT_MAX_WIDTH });
            return new Uint8Array(Buffer.from(String(a.png || ""), "base64"));
        },
        async prefetchObserve(opts = {}) {
            const a = (await ask("observe", { maxW: FRAME_MAX_WIDTH, quality: FRAME_JPEG_QUALITY, max: opts.maxElements ?? 60, timeoutMs: opts.timeoutMs ?? 800 }, 8000)) as Answer & {
                jpg?: string;
                elements?: string;
                foreground?: string;
            };
            observed = { at: Date.now(), jpg: String(a.jpg || ""), elements: String(a.elements || ""), foreground: String(a.foreground || "") };
        },
        async frame() {
            const cached = takeObserved("jpg");
            if (cached !== undefined) return new Uint8Array(Buffer.from(cached, "base64"));
            const a = (await ask("frame", { maxW: FRAME_MAX_WIDTH, quality: FRAME_JPEG_QUALITY }, 8000)) as Answer & { jpg?: string };
            return new Uint8Array(Buffer.from(String(a.jpg || ""), "base64"));
        },
        async settle(minMs, maxMs) {
            observed = null;
            await ask("settle", { minMs, maxMs }, maxMs + 3000).catch(() => new Promise((r) => setTimeout(r, 250)));
        },
        async elementAt(x, y) {
            const a = (await ask("element_at", point(x, y), 2000).catch(() => ({}))) as Answer & { element?: string };
            return String(a.element || "");
        },
        async elements(max = 60, timeoutMs?: number) {
            const cached = takeObserved("elements");
            if (cached !== undefined) return cached;
            const a = (await ask("elements", { max, timeoutMs }, 8000)) as Answer & { elements?: string };
            return String(a.elements || "");
        },
        async useControl(index, action, text, name) {
            observed = null;
            const a = (await ask("use", { index, action, text, name }, 10000)) as Answer & { did?: string };
            if (a.did !== "click_and_type") return String(a.did || "done");
            // The helper clicked the box and selected what was in it. The text goes in piece by piece, so he can break in.
            if (text) await typeText(text, false);
            else await ask("press", { keys: ["backspace"] });
            return "clicked and typed";
        },
        async foreground(look = false) {
            // Only read-only looks may reuse a prefetched foreground; typing guards always ask Windows live.
            if (look) {
                const cached = takeObserved("foreground");
                if (cached !== undefined) return cached;
            }
            const a = (await ask("foreground", look ? { look: true } : {})) as Answer & { foreground?: string };
            return String(a.foreground || "");
        },
        async stopped() {
            // No answer is not a "no": she stops.
            const a = (await ask("stopped").catch(() => ({ stopped: true }))) as Answer & { stopped?: boolean };
            return Boolean(a.stopped);
        },
        async resume() {
            await ask("resume");
        },
        async windowAt(x, y) {
            const a = (await ask("window_at", point(x, y))) as Answer & { window?: string };
            return String(a.window || "");
        },
        async mouseBusy() {
            const a = (await ask("mouse_busy").catch(() => ({ busy: true }))) as Answer & { busy?: boolean };
            return Boolean(a.busy);
        },
        async openUrl(url) {
            const clean = webAddress(url);
            if (!clean) throw new Error("that is not a web address");
            // Handed straight to Windows, with no shell in between to read the address as a command.
            await mayAct();
            await begun(spawn("rundll32.exe", ["url.dll,FileProtocolHandler", clean], { stdio: "ignore", detached: true, windowsHide: true }));
        },
        async openApp(name) {
            let apps = await installedApps();
            let app = pickStartApp(apps, name);
            if (!app) {
                // Installed in the last few minutes? Read the list once more before saying no.
                startApps = null;
                apps = await installedApps();
                app = pickStartApp(apps, name);
            }
            if (!app) {
                const near = nearStartApps(apps, name);
                throw new Error(`no installed app is called "${String(name).slice(0, 60)}".${near.length ? ` Closest: ${near.join(", ")}.` : ""} Ask him which one he means, or use a website with open_url.`);
            }
            // The id comes from Windows' own list, never from her words, and no shell reads it.
            // Asked last: reading the list can take seconds, and he may have stopped her meanwhile.
            await mayAct();
            observed = null;
            await begun(spawn("explorer.exe", [`shell:AppsFolder\\${app.id}`], { stdio: "ignore", detached: true, windowsHide: true }));
            await ask("settle", { minMs: 250, maxMs: 1200 }, 4000).catch(() => new Promise((r) => setTimeout(r, 400)));
            return `opened ${app.name}. Look at the next picture before doing anything in it; some apps take a few seconds to appear.`;
        },
        async pause() {
            await ask("hand", { visible: false }).catch(() => undefined);
            await ask("clear_annotations").catch(() => undefined);
        },
        async annotate(opts) {
            const p1 = point(opts.x ?? 500, opts.y ?? 500);
            const p2 = point(opts.x2 ?? opts.x ?? 500, opts.y2 ?? opts.y ?? 500);
            await ask("annotate", {
                kind: opts.kind,
                x: p1.x,
                y: p1.y,
                x2: p2.x,
                y2: p2.y,
                text: opts.text ?? "",
                color: opts.color ?? "",
                durationMs: opts.durationMs ?? 4000,
            }).catch(() => undefined);
        },
        async clearAnnotations() {
            await ask("clear_annotations").catch(() => undefined);
        },
        close() {
            try {
                proc.stdin.write(JSON.stringify({ id: 0, op: "quit" }) + "\n");
            } catch {
                /* already gone */
            }
            setTimeout(() => proc.kill(), 1500);
        },
    };
}
