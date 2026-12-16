/**
 * Tary's hands and her Chrome extension, joined (talk mode and queued jobs on the home PC).
 *
 * In Chrome, her hands ask the page itself what can be pressed, through her own extension, and press
 * it by number there: the page's own names and states, no toolbar clutter, no aiming. Everything else
 * on the PC, and any page the extension cannot or may not touch, stays on Windows accessibility and
 * the mouse exactly as before.
 *
 * Off unless HOME_HANDS_PAGE_LINK_KEY names the key file (link-key.json in the extension's folder).
 * Listens on 127.0.0.1 only, takes only a browser extension, and both ends prove the key first.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { WebSocketServer, type WebSocket } from "ws";
import { safetyOf } from "../cloud_computer/policy.js";
import type { HomeDesktop } from "./windows_desktop.js";

export interface PageItem {
    /** The page's own handle for it; "" when it is listed but not hers to use (a password field). */
    id: string;
    kind: string;
    name: string;
    state?: string;
    /** Percent across and down the visible page; null when it is further down or not a spot. */
    at: [number, number] | null;
}

export interface PageList {
    ok: boolean;
    error?: string;
    tabId?: number;
    title?: string;
    url?: string;
    loading?: boolean;
    items?: PageItem[];
    hidden?: number;
    tabs?: Array<{ id: number; title: string }>;
}

export interface PageAnswer {
    ok: boolean;
    error?: string;
    message?: string;
    changed?: boolean;
    already?: boolean;
    slider?: boolean;
    hasFocus?: boolean;
    what?: string;
}

export interface PageLink {
    readonly connected: boolean;
    ask(op: "list" | "use" | "pressed", args: Record<string, unknown>, timeoutMs: number): Promise<any>;
    close(): void;
}

export function readPageLinkKey(file: string | undefined = process.env.HOME_HANDS_PAGE_LINK_KEY): { key: string; port: number } | null {
    if (!file) return null;
    try {
        const cfg = JSON.parse(readFileSync(file, "utf8"));
        const key = String(cfg?.key || "");
        const port = Number(cfg?.port);
        return key.length >= 32 && Number.isInteger(port) && port > 1023 && port < 65536 ? { key, port } : null;
    } catch {
        return null;
    }
}

export const proof = (key: string, words: string) => createHmac("sha256", key).update(words).digest("hex");
const HEX64 = /^[0-9a-f]{64}$/;
/** Are these the same proof? Anything that is not a proof at all is simply "no", never an error. */
export const same = (a: unknown, b: string) => typeof a === "string" && HEX64.test(a) && HEX64.test(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const goodNonce = (n: unknown): n is string => typeof n === "string" && /^[0-9a-f]{32}$/.test(n);

/** Listens for her extension. Never throws: without the port she simply works the old way. */
export async function openPageLink(cfg: { key: string; port: number }, log: (line: string) => void = () => undefined, opts: { retryMs?: number } = {}): Promise<PageLink & { port: number }> {
    let live: WebSocket | null = null;
    let nextId = 1;
    const waiting = new Map<number, (a: any) => void>();
    let server: WebSocketServer | null = null;
    let again: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let told = false;
    /** A queued job and a talk session share the port: whoever comes second waits here for it. */
    const listen = async (): Promise<boolean> => {
        const s = new WebSocketServer({
            host: "127.0.0.1",
            port: cfg.port,
            path: "/tary-page-link",
            maxPayload: 512 * 1024,
            // The browser sets Origin itself, so a web page cannot pose as an extension.
            verifyClient: (info: { origin: string }) => /^chrome-extension:\/\/[a-p]{32}$/.test(String(info.origin || "")),
        });
        const ok = await new Promise<boolean>((resolve) => {
            s.once("listening", () => resolve(true));
            s.once("error", (err) => {
                if (!told) log(`page link is off for now: ${String((err as Error)?.message || err).slice(0, 120)}`);
                told = true;
                resolve(false);
            });
        });
        s.on("error", () => undefined);
        if (closed) {
            s.close();
            return false;
        }
        if (ok) {
            server = s;
            s.on("connection", welcome);
        } else {
            again = setTimeout(() => void listen(), opts.retryMs ?? 2000);
            again.unref();
        }
        return ok;
    };
    const fail = () => {
        for (const fn of waiting.values()) fn({ ok: false, error: "disconnected" });
        waiting.clear();
    };
    const welcome = (ws: WebSocket) => {
        const nonce = randomBytes(16).toString("hex");
        let trusted = false;
        const tooSlow = setTimeout(() => !trusted && ws.terminate(), 3000);
        ws.on("error", () => undefined);
        ws.on("close", () => {
            clearTimeout(tooSlow);
            if (live !== ws) return;
            live = null;
            fail();
            log("her Chrome extension disconnected");
        });
        ws.on("message", (raw) => {
            let m: any;
            try {
                m = JSON.parse(String(raw));
            } catch {
                return ws.terminate();
            }
            if (!trusted) {
                if (m?.t !== "hello" || !goodNonce(m.nonce) || !same(m.mac, proof(cfg.key, `page:${nonce}:${m.nonce}`))) return ws.terminate();
                trusted = true;
                ws.send(JSON.stringify({ t: "ok", mac: proof(cfg.key, `hands:${m.nonce}:${nonce}`) }));
                if (live) {
                    const old = live;
                    live = null;
                    fail();
                    old.terminate();
                }
                live = ws;
                log("her Chrome extension is connected: she works web pages through the page itself");
                return;
            }
            const fn = waiting.get(Number(m?.id));
            if (fn) {
                waiting.delete(Number(m.id));
                fn(m);
            }
        });
        ws.send(JSON.stringify({ t: "hello", nonce }));
    };
    const ready = await listen();
    // Chrome puts an extension to sleep after 30 quiet seconds; this keeps it awake while he talks.
    const awake = setInterval(() => live?.send('{"t":"ping"}'), 20_000);
    awake.unref();
    const address = ready ? (server as WebSocketServer | null)?.address() : null;
    return {
        port: address && typeof address === "object" ? address.port : 0,
        get connected() {
            return Boolean(live);
        },
        ask(op, args, timeoutMs) {
            return new Promise((resolve) => {
                if (!live) return resolve({ ok: false, error: "disconnected" });
                const id = nextId++;
                const timer = setTimeout(() => {
                    waiting.delete(id);
                    resolve({ ok: false, error: "timeout" });
                }, timeoutMs);
                waiting.set(id, (a) => {
                    clearTimeout(timer);
                    resolve(a);
                });
                live.send(JSON.stringify({ ...args, op, id }));
            });
        },
        close() {
            closed = true;
            clearInterval(awake);
            if (again) clearTimeout(again);
            fail();
            for (const c of server?.clients || []) c.terminate();
            server?.close();
        },
    };
}

type Entry = { name: string; kind: string; action?: "tab" | "back" | "reload"; toTab?: number; id: string };

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").replace(/"/g, "'").trim().slice(0, n);

function place(at: [number, number] | null): string {
    if (!at) return "";
    const row = at[1] < 33 ? "top" : at[1] < 67 ? "middle" : "bottom";
    const col = at[0] < 33 ? "left" : at[0] < 67 ? "centre" : "right";
    return ` (${row} ${col} of the page)`;
}

/** The address without what comes after "?" or "#": that part often holds private codes. */
export function plainAddress(url: unknown): string {
    try {
        const u = new URL(String(url || ""));
        return `${u.origin}${u.pathname}`;
    } catch {
        return "";
    }
}

/** The page as numbered lines for her, and what each number stands for. */
export function pageLines(page: PageList): { text: string; entries: Entry[] } {
    const entries: Entry[] = [];
    const lines: string[] = [];
    for (const item of page.items || []) {
        const name = clip(item.name, 90);
        lines.push(`[${entries.length}] ${item.kind} "${name}"${item.state || ""}${place(item.at)}`);
        entries.push({ name, kind: item.kind, id: item.id });
    }
    const pageCount = entries.length;
    const extra = (entry: Entry) => {
        lines.push(`[${entries.length}] ${entry.kind} "${entry.name}"`);
        entries.push(entry);
    };
    extra({ name: "Back", kind: "browser button", action: "back", id: "back" });
    extra({ name: "Reload", kind: "browser button", action: "reload", id: "reload" });
    for (const t of page.tabs || []) extra({ name: clip(t.title, 60) || "untitled", kind: "open tab", action: "tab", toTab: t.id, id: "tab" });
    const head = [
        `page: ${plainAddress(page.url)}`,
        pageCount
            ? `page controls: [0] to [${pageCount - 1}], straight from the page itself, what is on screen first; the rest are the browser's own. use_control works on all of them, even the ones further down.`
            : "page controls: none. This page hides its controls (or is drawn as a picture): use keys or click by eye.",
        ...(page.hidden ? [`${page.hidden} more are not listed: scroll to reach them.`] : []),
        ...(page.loading ? ["The page is still loading."] : []),
    ];
    return { text: [...head, ...lines].join("\n"), entries };
}

const HIS_PAGE = "This page is a money, password or account-security site, and those are his alone: nothing on it is listed and nothing on it may be pressed or typed. Tell him, or leave the page with open_url or open_app.";

/** Plain words for her about a press that did not happen. They follow "not run: ". */
export function pageRefusal(answer: PageAnswer): string {
    switch (answer.error) {
        case "needs_him":
            return "this one submits, sends, posts, pays or deletes. Tell him it is ready for him to press himself, and do not try it another way.";
        case "stale_target":
            return "that control is gone or changed: use the new list";
        case "tab_changed":
        case "not_in_front":
            return "a different tab or window is in front now: use the new list";
        case "covered":
            return "something is on top of it (a pop-up or banner): deal with that first";
        case "denied_site":
            return "this is a money, password or account-security site: leave it to him";
        case "secret_field":
        case "secret_value":
            return "passwords, card numbers and codes are his to type. Tell him.";
        case "disabled":
            return "that control is switched off on the page right now";
        case "text_not_taken":
            return "the field did not take the text: click it by eye, then type";
        case "code_editor":
            return "that is a code file, so do not replace its text: ask in the chat box beside it for the change";
        case "player_refused":
            return "the player ignored that: press Space or K instead";
        case "unknown_outcome":
        case "timeout":
            return "I could not see whether it worked: check the next picture before doing it again";
        default:
            return clip(answer.message || answer.error || "the page did not answer", 150);
    }
}

/**
 * Her hands with the page link: the numbered list and the presses go through the page while his
 * Chrome is in front and the extension answers; everything else is passed to `desktop` unchanged.
 */
export function withPageLink(desktop: HomeDesktop, link: PageLink, log: (line: string) => void = () => undefined): HomeDesktop {
    /** The newest list, when it came from the page; null when it came from Windows. */
    let shown: { tabId: number; entries: Entry[] } | null = null;
    let lastWhy = "";
    /**
     * The last clear answer was "a page that is his alone" (bank, passwords, account security). Kept until the page
     * link clearly says another page is showing: a dropped link or no answer never opens it again.
     */
    let his = false;
    const inChrome = async () => /^chrome\|/i.test(await desktop.foreground(true).catch(() => ""));

    /** Is his Chrome showing one of those pages right now? Asked before every step: a title can stay the same while the tab changes. */
    async function onHisPage(): Promise<boolean> {
        if (!(await inChrome())) return false;
        if (link.connected) judge((await link.ask("list", { max: 1 }, 1500)) as PageList);
        return his;
    }
    const judge = (page: PageList) => {
        if (page?.error === "denied_site") his = true;
        else if (page?.ok || page?.error === "not_a_web_page") his = false;
    };
    /** Refuses on those pages by every way in: the page, Windows' controls, the mouse and the keys. */
    const notHis = async () => {
        if (await onHisPage()) throw new Error(pageRefusal({ ok: false, error: "denied_site" }));
    };
    /** A click is judged by the window under it, so another app beside the page still works. */
    const notHisAt = async (x: number, y: number) => {
        if (link.connected) linked = true;
        const under = String((await desktop.windowAt?.((x / desktop.width) * 1000, (y / desktop.height) * 1000).catch(() => "")) || "");
        const [, proc = "", ...rest] = under.split("|");
        if (proc && proc.toLowerCase() !== "chrome") return;
        await notHis();
        if (!desktop.windowAt || !(linked || his)) return;
        // Only the Chrome window in front can be asked what page it shows; its answer says nothing about another one.
        const [frontProc = "", ...front] = (await desktop.foreground(true).catch(() => "")).split("|");
        if (!proc) {
            if (frontProc.toLowerCase() !== "chrome") throw new Error("not done: I could not tell which window is at that spot, so nothing was pressed. Look at the new picture first");
            return;
        }
        // A menu or bubble of the window in front has no title of its own.
        const title = rest.join("|");
        if (frontProc.toLowerCase() !== "chrome" || (title && title !== front.join("|"))) throw new Error("not done: that is a Chrome window behind the one in front, and I cannot check its page there. Ask him to bring it to the front first");
    };
    /** The extension has answered in this run, so pages can be checked and unchecked ones are not guessed at. */
    let linked = false;

    /** A button the page left to him, and the window it is in. It is not pressed by eye or with Enter instead. */
    const held = new Map<string, string>();
    const hold = async (name: string) => void held.set(name.toLowerCase(), await desktop.foreground(true).catch(() => ""));
    const notHeld = async (x?: number, y?: number) => {
        if (!held.size) return;
        const front = await desktop.foreground(true).catch(() => "");
        const names = [...held].filter(([, where]) => where === front).map(([name]) => name);
        if (!names.length) return;
        const what = x == null || y == null ? "" : String((await desktop.elementAt?.((x / desktop.width) * 1000, (y / desktop.height) * 1000).catch(() => "")) || "").toLowerCase();
        // A key, or a spot Windows cannot name: on that page it may well be the same button.
        if (!what || names.some((n) => what.includes(`"${n}"`))) throw new Error(pageRefusal({ ok: false, error: "needs_him" }));
    };
    const entersOrPresses = (keys: string[]) => keys.includes("enter") || keys.includes("space");

    async function pageList(): Promise<string> {
        if (!(await inChrome())) return "";
        if (!link.connected) return his ? HIS_PAGE : "";
        const page = (await link.ask("list", { max: 120 }, 2000)) as PageList;
        judge(page);
        if (!page?.ok || page.tabId == null) {
            const why = String(page?.error || "no answer");
            if (his) {
                if (why !== lastWhy) log("this page is his alone: no controls are read and nothing is pressed there");
                lastWhy = why;
                return HIS_PAGE;
            }
            if (why !== lastWhy) log(`page list from Windows instead (${why})`);
            lastWhy = why;
            return "";
        }
        lastWhy = "";
        const { text, entries } = pageLines(page);
        shown = { tabId: page.tabId, entries };
        return text;
    }

    return {
        ...desktop,
        async elements(max, timeoutMs) {
            shown = null;
            // A page that is his gives its own line here, never Windows' list of it.
            return (await pageList()) || desktop.elements(max, timeoutMs);
        },
        async click(x, y, button) {
            await notHisAt(x, y);
            await notHeld(x, y);
            return desktop.click(x, y, button);
        },
        async doubleClick(x, y) {
            await notHisAt(x, y);
            await notHeld(x, y);
            return desktop.doubleClick(x, y);
        },
        async drag(x1, y1, x2, y2) {
            await notHisAt(x1, y1);
            await notHisAt(x2, y2);
            return desktop.drag(x1, y1, x2, y2);
        },
        async scroll(x, y, direction, pixels) {
            await notHisAt(x, y);
            return desktop.scroll(x, y, direction, pixels);
        },
        async mouseDown(x, y) {
            await notHisAt(x, y);
            return desktop.mouseDown(x, y);
        },
        async typeText(text, pressEnter) {
            await notHis();
            if (pressEnter) await notHeld();
            return desktop.typeText(text, pressEnter);
        },
        async press(keys) {
            // The Windows key leaves the page; everything else would act on it.
            if (!(keys.length === 1 && keys[0] === "win")) await notHis();
            if (entersOrPresses(keys)) await notHeld();
            return desktop.press(keys);
        },
        async elementAt(x, y) {
            // The Windows list is not refreshed while the page gives the list, so it could name the
            // wrong thing here. The page says what was really clicked, right after the click.
            return shown ? "" : ((await desktop.elementAt?.(x, y)) ?? "");
        },
        async pressed() {
            if (!shown || !link.connected) return "";
            const a = (await link.ask("pressed", {}, 450)) as PageAnswer;
            if (a?.error === "denied_site") his = true;
            return a?.ok ? clip(a.what, 120) : "";
        },
        async useControl(index, action, text, name) {
            if (!shown) {
                await notHis();
                return desktop.useControl!(index, action, text, name);
            }
            const { entries, tabId } = shown;
            const entry = entries[index];
            if (!entry) throw new Error(`there is no control [${index}] in the last list: look at the new list`);
            if (name && clip(name, 90).toLowerCase() !== entry.name.toLowerCase()) throw new Error(`control [${index}] is "${entry.name.slice(0, 60)}", not "${clip(name, 60)}": look at the new list`);
            if (!entry.id) throw new Error(pageRefusal({ ok: false, error: "secret_field" }));
            // Judged by the page's own name for it, whatever name she gave. A tab's title is not a button.
            if (entry.action !== "tab" && safetyOf({ name: entry.name, text }, "use_control").decision !== "allow") {
                await hold(entry.name);
                throw new Error(pageRefusal({ ok: false, error: "needs_him" }));
            }
            // The same rules as her hands on the mouse: his Escape and his mouse come first.
            if (await desktop.mouseBusy()) throw new Error("You moved the mouse, so I stopped and let you have it.");
            if (!(await inChrome())) throw new Error(pageRefusal({ ok: false, error: "not_in_front" }));
            // Her hand is drawn inside the page at the thing she presses; the one over the desktop steps aside.
            await desktop.pause?.();
            // He may have stopped her or spoken while those were checked, so this is asked last.
            if (await desktop.stopped()) throw new Error("You pressed Escape twice, so I stopped and left your PC alone.");
            if (desktop.halted?.()) throw new Error("he spoke, so this step was not run. Listen to him first");
            const a = (await link.ask("use", { tabId, elementId: entry.id, action: entry.action || action, toTab: entry.toTab, text }, 4500)) as PageAnswer;
            // The tab moved on to a page that is his: remembered like a list that said so.
            if (a?.error === "denied_site") his = true;
            // It may have worked: said as a step that was sent, never as one that did not run.
            if (a?.error === "unknown_outcome" || a?.error === "timeout") return `sent the press on "${entry.name.slice(0, 60)}", but ${pageRefusal(a)}`;
            if (a?.error === "needs_him") await hold(entry.name);
            if (!a?.ok) throw new Error(pageRefusal(a || { ok: false }));
            const what = `"${entry.name.slice(0, 60)}"`;
            if (entry.action) return entry.action === "tab" ? `switched to the tab ${what}` : `${entry.name.toLowerCase()}: done`;
            const keys = a.hasFocus === false ? ". The page does not have the keyboard yet: click the page by eye before pressing a key" : "";
            if (a.already) return `${what} was already that way${keys}`;
            if (a.slider) return a.hasFocus === false ? `${what} is chosen${keys}` : `${what} is ready: move it with the arrow keys`;
            if (action === "set_text") return `${what} now holds that text${keys}`;
            return a.changed
                ? `pressed ${what}, and the page reacted${keys}`
                : `pressed ${what}, but the page showed no reaction. If the next picture shows nothing new, click it once by eye instead${keys}`;
        },
    };
}
