import test from "node:test";
import assert from "node:assert/strict";
import { goalNeedsBrowser, HOME_PC_SAFETY_NOTE, newHomeRun, runHomeJob, typingRefusal } from "./agent.js";
import { normalizeKeys } from "./windows_desktop.js";
import { safetyOf } from "../cloud_computer/policy.js";
import type { CloudDesktop, ComputerCall, ComputerEyes } from "../cloud_computer/desktop.js";

test("she never types into his Claude, IDE or terminal windows, but may press the Windows key there", () => {
    const type: ComputerCall = { name: "type", args: { text: "steam", press_enter: true } };
    assert.match(String(typingRefusal("claude|Claude", type)), /never type/);
    assert.match(String(typingRefusal("Code|tools.ts - backend", { name: "press_key", args: { key: "Return" } })), /never type/);
    assert.match(String(typingRefusal("WindowsTerminal|PowerShell", { name: "hotkey", args: { keys: ["control", "v"] } })), /never type/);
    for (const key of ["Super_L", "super", "win", "Meta_L"]) {
        assert.equal(typingRefusal("claude|Claude", { name: "press_key", args: { key } }), null, key);
    }
    // Escape could cancel his running Claude or IDE work: only outside his work windows.
    assert.match(String(typingRefusal("claude|Claude", { name: "press_key", args: { key: "Escape" } })), /never type/);
    assert.equal(typingRefusal("steamwebhelper|Steam", { name: "press_key", args: { key: "Escape" } }), null);
    // Unknown focus is not permission; Store chat apps are judged by title.
    assert.match(String(typingRefusal("", type)), /could not tell/);
    assert.match(String(typingRefusal("ApplicationFrameHost|WhatsApp", type)), /never type/);
    assert.equal(typingRefusal("ApplicationFrameHost|Settings", type), null);
    assert.equal(typingRefusal("steamwebhelper|Steam Settings", type), null);
    assert.equal(typingRefusal("SearchHost|Search", type), null);
    assert.equal(typingRefusal("claude|Claude", { name: "click", args: { x: 1, y: 1 } }), null, "clicks are not typing");
});

test("no typing into his browser (a live dashboard may be open) unless the job is about a website", () => {
    const type: ComputerCall = { name: "type", args: { text: "steam", press_enter: true } };
    assert.match(String(typingRefusal("chrome|SQL Editor | Dashboard", type)), /never type/);
    assert.equal(typingRefusal("chrome|New Tab", type, { allowBrowsers: true }), null);
    assert.equal(goalNeedsBrowser("Open Steam and switch off Run Steam when my computer starts"), false);
    assert.equal(goalNeedsBrowser("open chrome and go to espn.com"), true);
});

test("she gets the window's accessibility controls on her first look and after each action", async () => {
    const seen: string[] = [];
    let turn = 0;
    const eyes: ComputerEyes = {
        async decide(input) {
            seen.push(input.replies?.length ? input.replies[input.replies.length - 1].note : input.goal);
            turn += 1;
            if (turn === 1) return { text: "", calls: [{ name: "click", args: { x: 650, y: 448 } }] };
            return { text: "Done.", calls: [] };
        },
    };
    let state = "ON";
    const actions: string[] = [];
    const run = newHomeRun(fakeDesktop(actions), eyes, "switch it off", undefined, undefined, async () => `checkbox "Run at startup" [${state}] at 650,448`);
    const desktop = run.session.desktop;
    const click = desktop.click.bind(desktop);
    desktop.click = async (x, y, b) => {
        state = "OFF";
        await click(x, y, b);
    };
    await runHomeJob(run, { maxSteps: 5 });
    assert.match(seen[0], /checkbox "Run at startup" \[ON\] at 650,448/);
    // (The fake screen never changes, so the loop may add its "looked exactly the same" note first.)
    assert.match(seen[1], /^clicked[^\n]*\n\n\(What follows is read from the screen[^\n]*Controls in the focused window[\s\S]*\[OFF\]/);
});

test("her PC screenshots stay PNG: Gemini computer use refuses JPEG in a step's answer", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const cs = readFileSync(fileURLToPath(new URL("../../../scripts/home_desktop/HomeHands.cs", import.meta.url)), "utf8");
    // Her live-view frames (Frame, streaming hands) are JPEG on purpose; only Screenshot must stay PNG.
    const shot = cs.slice(cs.indexOf("public static string Screenshot("), cs.indexOf("public static string Frame("));
    assert.match(shot, /ImageFormat\.Png/);
    assert.doesNotMatch(shot, /Save\(ms, Jpeg\(\)/);
});

test("Gemini's key names reach the PC helper as names it knows", () => {
    assert.deepEqual(normalizeKeys(["Super_L", "Return", "control+a", "Meta_R"]), ["win", "enter", "control+a", "win"]);
});

test("signing in, uninstalling and buying stop for his OK", () => {
    for (const intent of ["Sign in to Steam", "click Log in", "Uninstall GTA V", "Buy this game"]) {
        assert.equal(safetyOf({ intent }, "click").decision, "confirm", intent);
    }
    assert.equal(safetyOf({ intent: "Uncheck Run Steam when my computer starts" }, "click").decision, "allow");
});

function fakeDesktop(actions: string[]): CloudDesktop {
    const note = (s: string) => async () => {
        actions.push(s);
    };
    return {
        id: "fake",
        liveUrl: "",
        width: 1000,
        height: 1000,
        click: async (x, y) => {
            actions.push(`click ${x},${y}`);
        },
        doubleClick: note("dbl"),
        move: note("move"),
        drag: note("drag"),
        mouseDown: note("down"),
        mouseUp: note("up"),
        typeText: async (text) => {
            actions.push(`type ${text}`);
        },
        press: async (keys) => {
            actions.push(`press ${keys.join("+")}`);
        },
        scroll: note("scroll"),
        wait: note("wait"),
        screenshot: async () => new Uint8Array([1]),
        pause: note("pause"),
    };
}

test("the home run uses the home PC safety note, and the guard's refusal is her answer instead of the keystroke", async () => {
    const actions: string[] = [];
    const goals: string[] = [];
    const answers: string[] = [];
    let turn = 0;
    const eyes: ComputerEyes = {
        async decide(input) {
            goals.push(input.goal);
            for (const r of input.replies || []) answers.push(r.note);
            turn += 1;
            if (turn === 1) return { text: "", calls: [{ name: "type", args: { text: "steam" } }] };
            if (turn === 2) return { text: "", calls: [{ name: "click", args: { x: 500, y: 990 } }] };
            return { text: input.check ? "DONE: The setting is off." : "The setting is off.", calls: [] };
        },
    };
    let focus = "claude|Claude";
    const run = newHomeRun(fakeDesktop(actions), eyes, "Switch off Run Steam when my computer starts", undefined, async () => focus);
    const result = await runHomeJob(run, { maxSteps: 10 });
    assert.equal(result.status, "done");
    assert.equal(result.text, "The setting is off.");
    assert.ok(goals[0].startsWith(HOME_PC_SAFETY_NOTE));
    assert.deepEqual(actions, ["click 500,990"], "nothing was typed into Claude");
    assert.match(answers[0], /^not done: the window with keyboard focus is claude/);
    focus = "steamwebhelper|Steam";
    assert.ok(result.log?.some((l) => l.includes("guard:")));
});

test("a PC job that could not be confirmed is never described as done", async () => {
    const eyes: ComputerEyes = { async decide(input) { return { text: input.check ? "Hard to say." : "I think that worked.", calls: [] }; } };
    const run = newHomeRun(fakeDesktop([]), eyes, "Switch off Run Steam when my computer starts", undefined, async () => "claude|Claude");
    const result = await runHomeJob(run, { maxSteps: 4 });
    assert.equal(result.status, "incomplete");
});
