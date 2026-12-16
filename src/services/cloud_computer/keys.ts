/**
 * One reading of key names for everything: the rules that decide and the hands that press must
 * never understand the same words differently ("Ctrl + Return", "control_l+enter" and "KP_Enter"
 * with Ctrl are all Ctrl+Enter). No keyboard is touched here.
 */
const SAME: Record<string, string> = {
    ctrl: "control", ctl: "control", controll: "control", controlr: "control", controlleft: "control", controlright: "control", lctrl: "control", rctrl: "control", lcontrol: "control", rcontrol: "control",
    return: "enter", kpenter: "enter", numpadenter: "enter", numenter: "enter", linefeed: "enter",
    esc: "escape", del: "delete", kpdelete: "delete", numpaddelete: "delete", ins: "insert", back: "backspace", spacebar: "space",
    pgup: "pageup", prior: "pageup", pgdn: "pagedown", pgdown: "pagedown", next: "pagedown",
    arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right",
    altl: "alt", altr: "alt", altleft: "alt", altright: "alt", lalt: "alt", ralt: "alt", menu: "alt", option: "alt",
    shiftl: "shift", shiftr: "shift", shiftleft: "shift", shiftright: "shift", lshift: "shift", rshift: "shift",
    windows: "win", lwin: "win", rwin: "win", winkey: "win", windowskey: "win", winl: "win", winr: "win",
    meta: "win", metal: "win", metar: "win", metaleft: "win", metaright: "win", super: "win", superl: "win", superr: "win", cmd: "win", command: "win", os: "win",
    prtsc: "printscreen", print: "printscreen", caps: "capslock",
    minus: "-", plus: "+", equal: "=", equals: "=", comma: ",", period: ".", dot: ".", slash: "/", backslash: "\\", semicolon: ";",
};
const NAMED = new Set([
    "enter", "tab", "escape", "space", "backspace", "delete", "insert", "home", "end", "pageup", "pagedown", "up", "down", "left", "right",
    "shift", "control", "alt", "win", "capslock", "printscreen", ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`),
]);

/** Flat list of plain key names, in order, each once. Throws when there is no key, or one it does not know. */
export function canonicalKeys(keys: unknown[]): string[] {
    const out: string[] = [];
    for (const raw of keys) {
        const text = String(raw ?? "");
        const parts = text.trim() === "+" ? ["+"] : text === " " ? ["space"] : text.split("+");
        for (const part of parts) {
            const p = part.trim().toLowerCase();
            if (!p) {
                if (parts.length === 1) continue;
                throw new Error(`"${text.slice(0, 30)}" is not a key`);
            }
            const squeezed = p.length === 1 ? p : p.replace(/[\s_-]+/g, "").replace(/key$/, "");
            const name = SAME[squeezed] || squeezed;
            if (!NAMED.has(name) && Array.from(name).length !== 1) throw new Error(`"${part.trim().slice(0, 30)}" is not a key`);
            if (!out.includes(name)) out.push(name);
        }
    }
    if (!out.length) throw new Error("no key was given");
    return out;
}

/** The keys a call would press, or null when it is not a key call or they cannot be read. */
export function keysOf(call: { name: string; args?: Record<string, unknown> }): string[] | null {
    const a = call.args || {};
    if (!["press_key", "hotkey", "key_down", "key_up"].includes(call.name)) return null;
    try {
        return canonicalKeys(call.name === "hotkey" ? (Array.isArray(a.keys) ? a.keys : a.keys != null ? [a.keys] : a.key != null ? [a.key] : []) : [a.key]);
    } catch {
        return null;
    }
}

/** Would these keys put windows away? */
export function minimizesWindow(keys: string[] | null): boolean {
    return Boolean(keys?.includes("win") && ["m", "d", "down", "arrowdown"].some((k) => keys.includes(k)));
}

/** Would these keys close a window or a tab? */
export function closesWindow(keys: string[] | null): boolean {
    if (!keys) return false;
    const has = (k: string) => keys.includes(k);
    return (has("alt") && has("f4")) || (has("control") && (has("w") || has("q") || has("f4")));
}
