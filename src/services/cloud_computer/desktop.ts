/** What the computer loop is allowed to do to a desktop. */
import { canonicalKeys } from "./keys.js";
import { denormalize } from "./policy.js";

export interface CloudDesktop {
    id: string;
    liveUrl: string;
    width: number;
    height: number;
    click(x: number, y: number, button?: "left" | "right" | "middle"): Promise<void>;
    doubleClick(x: number, y: number): Promise<void>;
    move(x: number, y: number): Promise<void>;
    drag(x1: number, y1: number, x2: number, y2: number): Promise<void>;
    mouseDown(x: number, y: number): Promise<void>;
    mouseUp(x: number, y: number): Promise<void>;
    typeText(text: string, pressEnter: boolean): Promise<void>;
    press(keys: string[]): Promise<void>;
    scroll(x: number, y: number, direction: string, pixels: number): Promise<void>;
    wait(seconds: number): Promise<void>;
    screenshot(): Promise<Uint8Array>;
    pause(): Promise<void>;
    /**
     * Uses control [index] from the last controls list (Windows UI Automation on his PC). Only the
     * home PC has it. Returns what was done ("pressed", "toggled, now ON", ...).
     */
    useControl?(index: number, action: string, text: string, name: string): Promise<string>;
    /**
     * One quick JPEG frame for her live view (streaming hands): no settle wait, her hand left in.
     * Desktops without it fall back to screenshot().
     */
    frame?(): Promise<Uint8Array>;
    /**
     * Prefetch a parallel screen frame + accessibility controls + foreground window in one helper
     * round-trip (Cua-style dual-state observation). Optional; desktops without it fall back to separate calls.
     */
    prefetchObserve?(opts?: { maxElements?: number; timeoutMs?: number }): Promise<void>;
    /** Wait until the screen stops changing, between minMs and maxMs (a scroll or a loading page keeps moving for a moment). */
    settle?(minMs: number, maxMs: number): Promise<void>;
    /** What is under a point on her 0-1000 grid, e.g. 'Button "Mute"'; "" when unknown. Must answer fast. */
    elementAt?(x: number, y: number): Promise<string>;
    /** What her last click really landed on, asked just after it, when that is known better than before it. "" when unknown. */
    pressed?(): Promise<string>;
    /**
     * Open an installed app by its name in one step (the home PC: the Start menu's own app list).
     * Returns what was opened; throws when no app has a name like it.
     */
    openApp?(name: string): Promise<string>;
    /** Stop typing now: he spoke. What is already typed stays. halt(false) lets the next step type again. */
    halt?(on?: boolean): void;
    /** He spoke and nothing has let her go on yet. */
    halted?(): boolean;
    /**
     * Run the one step he said yes to. Outside this, a computer that can see the real button under
     * the pointer (his PC) refuses one that sends, pays, deletes or signs in, whatever she calls it.
     */
    approving?<T>(step: () => Promise<T>): Promise<T>;
}

/** The words a refusal uses for a press that is his. */
export const HIS_TO_PRESS = "ready for him to press himself";

/** He took the mouse or the keyboard. */
export const HE_TOOK_IT = /^You (moved the mouse|used the keyboard)/;

/** A step that was sent but whose result nobody saw. The steps planned after it must wait for a look. */
export function unsure(note: string): boolean {
    return /could not see whether it worked|showed no reaction|does not have the keyboard/i.test(note);
}

const TYPED_NOT_ENTERED = "the text is typed, but Enter was not pressed: ";
/** Enter was refused after the text went in. His own stops keep their words, so they still end the job. */
export function typedNotEntered(why: string): string {
    return /^You |^Your PC |^hands /.test(why) ? why : TYPED_NOT_ENTERED + why;
}

/** Windows' words when a text was stopped partway by something that is his to press. */
const PARTLY_TYPED = "part of the text is typed";

/**
 * The step left for him to approve: only the Enter when the text is already there, so a yes never types
 * it twice. Nothing at all when only part of the text went in: she looks at the screen again instead.
 */
export function stepLeft(call: ComputerCall, note: string): ComputerCall | null {
    if (note.includes(PARTLY_TYPED)) return null;
    return call.name === "type" && note.includes(TYPED_NOT_ENTERED) ? { id: call.id, name: "press_key", args: { key: "enter" } } : call;
}

/**
 * Streaming hands for queued jobs: she watches a live stream of the screen through Gemini Live
 * and acts as she sees it, instead of one screenshot per step. On by default since in testing
 * (measured 66 s classic vs 13 s streaming on the same job; talk mode, the same loop with his
 * voice, ran 1-2 s a step in his own sessions). HOME_HANDS_LIVE=0 goes back to the classic loop.
 */
export function liveHandsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.HOME_HANDS_LIVE !== "0";
}

/** Switch for the numbered-controls experiment. */
export function useControlsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.HOME_HANDS_USE_CONTROLS === "1";
}

export const USE_CONTROL_ACTIONS = ["click", "toggle", "expand", "collapse", "select", "set_text"] as const;

export interface ComputerCall {
    id?: string;
    name: string;
    args: Record<string, unknown>;
}

export interface ComputerEyes {
    decide(input: {
        goal: string;
        screenshot: Uint8Array;
        replies?: Array<{ call: ComputerCall; note: string; screenshot: Uint8Array; acknowledged?: boolean }>;
        /** A question inside the same task (her final check), sent with `screenshot`. Keeps the history. */
        check?: string;
    }): Promise<{ text: string; calls: ComputerCall[] }>;
}

/** One real step, in desktop pixels, for Tary's on-screen hand. Never invented: same maths as performCall. */
export interface ComputerStep {
    action: "move" | "click" | "double_click" | "drag" | "scroll" | "type" | "key";
    x?: number;
    y?: number;
    toX?: number;
    toY?: number;
    direction?: string;
    surfaceW: number;
    surfaceH: number;
}

/**
 * Where a call will really act. Pointer calls carry the exact pixels performCall uses. Scroll, type
 * and keys happen wherever the pointer already is (scrolling happens at the mouse), so they carry no point.
 */
export function stepOf(desktop: CloudDesktop, call: ComputerCall): ComputerStep | null {
    const args = call.args || {};
    const px = (key: string, size: number) => denormalize(args[key], size);
    const base = { surfaceW: desktop.width, surfaceH: desktop.height };
    const at = () => ({ x: px("x", desktop.width), y: px("y", desktop.height) });
    switch (call.name) {
        case "click":
        case "right_click":
        case "middle_click":
            return { ...base, action: "click", ...at() };
        case "double_click":
        case "triple_click":
            return { ...base, action: "double_click", ...at() };
        case "move":
        case "mouse_down":
        case "mouse_up":
            return { ...base, action: "move", ...at() };
        case "drag_and_drop":
            return {
                ...base,
                action: "drag",
                x: px("start_x", desktop.width),
                y: px("start_y", desktop.height),
                toX: px("end_x", desktop.width),
                toY: px("end_y", desktop.height),
            };
        case "scroll":
            return { ...base, action: "scroll", direction: String(args.direction || "down") };
        case "type":
            return { ...base, action: "type" };
        case "press_key":
        case "key_down":
        case "key_up":
        case "hotkey":
            return { ...base, action: "key" };
        default:
            return null;
    }
}

export async function performCall(desktop: CloudDesktop, call: ComputerCall): Promise<string> {
    const args = call.args || {};
    const x = (key: string, size: number) => denormalize(args[key], size);
    const name = call.name;
    const needsPoint = ["click", "right_click", "middle_click", "double_click", "triple_click", "move", "mouse_down", "mouse_up"];
    const has = (k: string) => args[k] != null && args[k] !== "" && Number.isFinite(Number(args[k]));
    if (needsPoint.includes(name) && !(has("x") && has("y"))) {
        return "not run: no position was given for this step, so nothing was clicked";
    }
    if (name === "drag_and_drop" && !(has("start_x") && has("start_y") && has("end_x") && has("end_y"))) {
        return "not run: the drag had no start or end position";
    }
    if (name === "click" || name === "right_click" || name === "middle_click") {
        const button = name === "right_click" ? "right" : name === "middle_click" ? "middle" : "left";
        await desktop.click(x("x", desktop.width), x("y", desktop.height), button);
        return "clicked";
    }
    if (name === "double_click" || name === "triple_click") {
        await desktop.doubleClick(x("x", desktop.width), x("y", desktop.height));
        if (name === "triple_click") await desktop.click(x("x", desktop.width), x("y", desktop.height));
        return "clicked";
    }
    if (name === "move") {
        await desktop.move(x("x", desktop.width), x("y", desktop.height));
        return "moved";
    }
    if (name === "mouse_down") {
        await desktop.mouseDown(x("x", desktop.width), x("y", desktop.height));
        return "mouse down";
    }
    if (name === "mouse_up") {
        await desktop.mouseUp(x("x", desktop.width), x("y", desktop.height));
        return "mouse up";
    }
    if (name === "drag_and_drop") {
        await desktop.drag(
            x("start_x", desktop.width),
            x("start_y", desktop.height),
            x("end_x", desktop.width),
            x("end_y", desktop.height)
        );
        return "dragged";
    }
    if (name === "open_app") {
        const app = String(args.name || "").trim();
        if (!app) return "not run: no app name was given";
        if (!desktop.openApp) return "not run: this computer cannot open apps by name; press the Windows key, type the app's name and press Enter";
        try {
            return await desktop.openApp(app);
        } catch (err: any) {
            return `not run: ${String(err?.message || err).slice(0, 200)}`;
        }
    }
    if (name === "type") {
        const text = String(args.text ?? "");
        if (!text) return "not run: no text was given, so nothing was typed";
        await desktop.typeText(text, Boolean(args.press_enter ?? args.pressEnter));
        return "typed";
    }
    if (name === "key_down" || name === "key_up") return "not run: a key cannot be held down here. Use hotkey for keys pressed together";
    if (name === "press_key" || name === "hotkey") {
        let keys: string[];
        try {
            keys = canonicalKeys(name === "hotkey" ? (Array.isArray(args.keys) ? args.keys : [args.keys ?? args.key]) : [args.key]);
        } catch (err: any) {
            // A key is never guessed: "nothing" used to become Enter.
            return `not run: ${String(err?.message || err)}, so nothing was pressed`;
        }
        await desktop.press(keys);
        return "pressed";
    }
    if (name === "scroll") {
        await desktop.scroll(
            x("x", desktop.width),
            x("y", desktop.height),
            String(args.direction || "down"),
            Math.min(6000, Math.max(40, Number(args.magnitude_in_pixels || args.magnitude || 600)))
        );
        return "scrolled";
    }
    if (name === "wait") {
        await desktop.wait(Math.min(5, Number(args.seconds || 1)));
        return "waited";
    }
    if (name === "use_control") {
        if (!desktop.useControl) return "not run: this computer has no numbered controls; click by position instead";
        const index = Number(args.index);
        if (!Number.isInteger(index) || index < 0) return "not run: no control number was given";
        const action = String(args.action || "click").toLowerCase();
        if (!(USE_CONTROL_ACTIONS as readonly string[]).includes(action)) return `not run: unknown action "${action}"`;
        const did = await desktop.useControl(index, action, String(args.text ?? ""), String(args.name ?? ""));
        return `control [${index}] ${did}`;
    }
    if (name === "take_screenshot") return "screenshot";
    return `skipped ${name}`;
}
