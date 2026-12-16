import test from "node:test";
import assert from "node:assert/strict";
import { liveHandsEnabled, type CloudDesktop, type ComputerCall } from "./desktop.js";
import type { ComputerSession } from "./loop.js";
import { LIVE_FINAL_CHECK, liveToolDeclarations, runLiveComputerLoop, type LiveConnect, type LiveEvent } from "./live_loop.js";

function fakeDesktop(log: string[]): CloudDesktop {
    let n = 0;
    const d: any = {
        id: "t", liveUrl: "", width: 1000, height: 1000,
        async click(x: number, y: number) { log.push(`click ${x},${y}`); },
        async doubleClick() { log.push("dbl"); },
        async move() {}, async drag() {}, async mouseDown() {}, async mouseUp() {},
        async typeText(t: string) { log.push(`type ${t}`); },
        async press(k: string[]) { log.push(`press ${k.join("+")}`); },
        async scroll() {}, async wait() {}, async pause() {},
        async screenshot() { n += 1; return new Uint8Array([1, n]); },
        async frame() { n += 1; return new Uint8Array([0xff, 0xd8, n]); },
    };
    return d;
}

function newSession(desktop: CloudDesktop, extra: Partial<ComputerSession> = {}): ComputerSession {
    return { desktop, eyes: { async decide() { return { text: "", calls: [] }; } }, goal: "do it", pending: null, pendingWhy: "", steps: 0, lastText: "", placeName: "Your PC", ...extra };
}

/** A scripted model: each answer it gets triggers the next batch of calls. */
function scripted(batches: ComputerCall[][], seen: { answers: Array<Array<{ name: string; note: string }>>; frames: number; texts: string[]; closed: boolean }): LiveConnect {
    return async ({ onEvent }) => {
        let i = 0;
        const fire = () => { const b = batches[i++]; if (b) setTimeout(() => onEvent({ kind: "calls", calls: b } as LiveEvent), 1); };
        return {
            sendFrame() { seen.frames += 1; },
            sendText(t) { seen.texts.push(t); if (seen.texts.length === 1) fire(); },
            answer(r) { seen.answers.push(r.map((x) => ({ name: x.call.name, note: x.note }))); fire(); },
            close() { seen.closed = true; },
        };
    };
}
const blank = () => ({ answers: [] as Array<Array<{ name: string; note: string }>>, frames: 0, texts: [] as string[], closed: false });
const fast = { maxSteps: 20, frameMs: 5, settleMs: 1, idleMs: 400 };
const call = (name: string, args: Record<string, unknown> = {}, id = name): ComputerCall => ({ id, name, args });

test("streaming hands are on unless HOME_HANDS_LIVE=0", () => {
    assert.equal(liveHandsEnabled({}), true);
    assert.equal(liveHandsEnabled({ HOME_HANDS_LIVE: "1" }), true);
    assert.equal(liveHandsEnabled({ HOME_HANDS_LIVE: "0" }), false);
});

test("open_app is offered only on a computer that can open apps, and runs in one step", async () => {
    assert.ok(!(liveToolDeclarations(false) as any[]).some((t) => t.name === "open_app"));
    assert.ok((liveToolDeclarations(false, true) as any[]).some((t) => t.name === "open_app"));
    const log: string[] = [];
    const desktop: any = fakeDesktop(log);
    desktop.openApp = async (name: string) => {
        log.push(`app ${name}`);
        return "opened Calculator. Look at the next picture";
    };
    const seen = blank();
    let tools: any[] = [];
    const connect: LiveConnect = async (o) => {
        tools = o.tools as any[];
        return scripted([[call("open_app", { name: "calculator" })], [call("finish", { status: "done", evidence: "Calculator is open" })], [call("finish", { status: "done", evidence: "still open" })]], seen)(o);
    };
    const out = await runLiveComputerLoop(newSession(desktop), connect, fast);
    assert.ok(tools.some((t) => t.name === "open_app"));
    assert.deepEqual(log, ["app calculator"]);
    assert.match(seen.answers[0][0].note, /^opened Calculator/);
    assert.equal(out.status, "done");
});

test("open_app without an app name, or on a computer without it, does nothing", async () => {
    const { performCall } = await import("./desktop.js");
    const log: string[] = [];
    assert.match(await performCall(fakeDesktop(log), call("open_app", { name: "Steam" })), /^not run: this computer cannot open apps/);
    const d: any = fakeDesktop(log);
    d.openApp = async () => {
        throw new Error('no installed app is called "Stem". Closest: Steam.');
    };
    assert.match(await performCall(d, call("open_app", { name: "" })), /^not run: no app name/);
    assert.match(await performCall(d, call("open_app", { name: "Stem" })), /^not run: no installed app.*Closest: Steam/);
    assert.deepEqual(log, []);
});

test("live tools match the actions performCall knows, and use_control only when asked", () => {
    const names = (liveToolDeclarations(false) as any[]).map((t) => t.name);
    assert.ok(["click", "type", "press_key", "hotkey", "scroll", "finish"].every((n) => names.includes(n)));
    assert.ok(!names.includes("use_control"));
    assert.ok((liveToolDeclarations(true) as any[]).some((t) => t.name === "use_control"));
});

test("she acts, then done counts only after she confirms it on a fresh picture", async () => {
    const log: string[] = [];
    const seen = blank();
    const out = await runLiveComputerLoop(newSession(fakeDesktop(log)), scripted([
        [call("click", { x: 500, y: 500, intent: "Seven" })],
        [call("finish", { status: "done", evidence: "the display shows 7" })],
        [call("finish", { status: "done", evidence: "the display shows 7" })],
    ], seen), fast);
    assert.equal(out.status, "done");
    assert.equal(out.text, "the display shows 7");
    assert.equal(out.steps, 1);
    assert.deepEqual(log, ["click 500,500"]);
    assert.equal(seen.answers[1][0].note, LIVE_FINAL_CHECK);
    assert.ok(seen.frames >= 3, "task frame, action result, fresh picture for the check");
    assert.ok(seen.texts[0].startsWith("Task: do it"));
    assert.equal(seen.closed, true);
});

test("a second 'done' after more work must be confirmed again", async () => {
    const seen = blank();
    const out = await runLiveComputerLoop(newSession(fakeDesktop([])), scripted([
        [call("finish", { status: "done", evidence: "looks right" })],
        [call("click", { x: 1, y: 1, intent: "OK" })],
        [call("finish", { status: "done", evidence: "now it is right" })],
        [call("finish", { status: "done", evidence: "now it is right" })],
    ], seen), fast);
    assert.equal(out.status, "done");
    assert.equal(seen.answers[2][0].note, LIVE_FINAL_CHECK);
});

test("a risky step stops for his OK and is not run", async () => {
    const log: string[] = [];
    const session = newSession(fakeDesktop(log));
    const out = await runLiveComputerLoop(session, scripted([[call("click", { x: 10, y: 10, intent: "Send button" })]], blank()), fast);
    assert.equal(out.status, "needs_owner");
    assert.deepEqual(log, []);
    assert.equal(session.pending?.name, "click");
});

/** A screen that has not changed since she stopped for his yes. */
const STILL = new Uint8Array([7, 7, 7]);
const stillScreen = <T extends object>(desktop: T): T => Object.assign(desktop, { screenshot: async () => STILL });

test("after his yes the held step runs first, and she is told", async () => {
    const log: string[] = [];
    const session = newSession(stillScreen(fakeDesktop(log)), { pending: call("click", { x: 10, y: 10, intent: "Send button" }), pendingShot: STILL });
    const seen = blank();
    const out = await runLiveComputerLoop(session, scripted([
        [call("finish", { status: "done", evidence: "sent" })], [call("finish", { status: "done", evidence: "sent" })],
    ], seen), { ...fast, resumePending: true });
    assert.equal(out.status, "done");
    assert.deepEqual(log, ["click 10,10"]);
    assert.match(seen.texts[0], /He said yes .* just run/);
});

test("the session guard still refuses typing, and she is told why", async () => {
    const log: string[] = [];
    const seen = blank();
    const session = newSession(fakeDesktop(log), { guard: async (c) => (c.name === "type" ? "not done: that is his work window" : null) });
    const out = await runLiveComputerLoop(session, scripted([
        [call("type", { text: "hello" }), call("press_key", { key: "enter" })],
        [call("finish", { status: "not_done", evidence: "cannot type there" })],
    ], seen), fast);
    assert.deepEqual(log, []);
    assert.match(seen.answers[0][0].note, /his work window/);
    assert.match(seen.answers[0][1].note, /^not run/);
    assert.equal(out.status, "error");
    assert.match(out.text, /It is not done: cannot type there/);
});

test("the same exact step is refused the third time", async () => {
    const log: string[] = [];
    const seen = blank();
    const same = () => [call("click", { x: 5, y: 5, intent: "OK" })];
    await runLiveComputerLoop(newSession(fakeDesktop(log)), scripted([same(), same(), same(), [call("finish", { status: "not_done", evidence: "stuck" })]], seen), fast);
    assert.equal(log.length, 2);
    assert.match(seen.answers[2][0].note, /already did this exact step twice/);
});

test("his Escape-twice stop ends the job with his words", async () => {
    const d = fakeDesktop([]);
    d.click = async () => { throw new Error("You pressed Escape twice, so I stopped and left your PC alone."); };
    const out = await runLiveComputerLoop(newSession(d), scripted([[call("click", { x: 5, y: 5, intent: "OK" })]], blank()), fast);
    assert.equal(out.status, "error");
    assert.match(out.text, /^You pressed Escape twice/);
});

test("a closed link or a silent model is never 'done'", async () => {
    const closing: LiveConnect = async ({ onEvent }) => ({ sendFrame() {}, sendText() { setTimeout(() => onEvent({ kind: "closed", why: "gone" }), 1); }, answer() {}, close() {} });
    assert.equal((await runLiveComputerLoop(newSession(fakeDesktop([])), closing, fast)).status, "error");
    const seen = blank();
    const out = await runLiveComputerLoop(newSession(fakeDesktop([])), scripted([], seen), { ...fast, idleMs: 120 });
    assert.equal(out.status, "incomplete");
    assert.ok(seen.texts.length >= 2, "she was nudged once before giving up");
});

test("a dropped link is reopened and she carries on from the screen", async () => {
    const log: string[] = [];
    let opened = 0;
    const texts: string[] = [];
    const flaky: LiveConnect = async ({ onEvent }) => {
        const n = ++opened;
        return {
            sendFrame() {},
            sendText(t) {
                texts.push(t);
                if (n === 1) setTimeout(() => onEvent({ kind: "calls", calls: [call("click", { x: 3, y: 3, intent: "One" })] }), 1);
                else setTimeout(() => onEvent({ kind: "calls", calls: [call("finish", { status: "done", evidence: "shows 1" })] }), 1);
            },
            answer(r) {
                if (n === 1) setTimeout(() => onEvent({ kind: "closed", why: "The service is currently unavailable." }), 1);
                else if (r[0].call.name === "finish") setTimeout(() => onEvent({ kind: "calls", calls: [call("finish", { status: "done", evidence: "shows 1" })] }), 1);
            },
            close() {},
        };
    };
    const out = await runLiveComputerLoop(newSession(fakeDesktop(log)), flaky, fast);
    assert.equal(out.status, "done");
    assert.equal(opened, 2);
    assert.deepEqual(log, ["click 3,3"]);
    assert.match(texts[1], /connection dropped and is back/);
});

const onHisPc = (use: (i: number, name: string) => string, extra: Record<string, unknown> = {}) =>
    newSession(Object.assign(fakeDesktop([]), { async useControl(i: number, _a: string, _t: string, name: string) { return use(i, name); } }) as CloudDesktop, { placeName: "Your PC", ...extra });
const finishTwice = [[call("finish", { status: "done", evidence: "ok" })], [call("finish", { status: "done", evidence: "ok" })]];

test("on his PC a press that could not be done is told to her, and the job goes on", async () => {
    const seen = blank();
    let n = 0;
    const session = onHisPc(() => { if (n++ === 0) throw new Error("that control is gone or changed: use the new list"); return "pressed"; });
    const press = (index: number) => [call("use_control", { index, name: "Play", action: "click" })];
    const out = await runLiveComputerLoop(session, scripted([press(1), press(2), ...finishTwice], seen), { ...fast, useControls: true });
    assert.equal(out.status, "done");
    assert.match(seen.answers[0][0].note, /^not run: that control is gone/);
});

test("his Escape and his mouse still end the job", async () => {
    for (const why of ["You pressed Escape twice, so I stopped and left your PC alone.", "You moved the mouse, so I stopped and let you have it."]) {
        const out = await runLiveComputerLoop(onHisPc(() => { throw new Error(why); }), scripted([[call("use_control", { index: 1, name: "Play", action: "click" })]], blank()), fast);
        assert.equal(out.status, "error");
        assert.equal(out.text, why);
    }
});

test("a button the page says submits or pays waits for his yes, whatever its name", async () => {
    const session = onHisPc(() => { throw new Error("this one submits, sends, posts, pays or deletes. Tell him it is ready for him to press himself, and do not try it another way."); });
    const out = await runLiveComputerLoop(session, scripted([[call("use_control", { index: 4, name: "Continue", action: "click" })]], blank()), fast);
    assert.equal(out.status, "needs_owner");
    assert.equal(session.pending?.args?.name, "Continue");
});

test("after his yes a numbered button is found again by name, and never guessed between two", async () => {
    for (const [list, want] of [
        ['window: Shop\n[0] button "Back" at 1,1\n[7] button "Continue" at 5,5', [7]],
        ['[1] button "Continue" at 1,1\n[2] button "Continue" at 5,5', []],
        ['[1] button "Continue shopping" at 1,1', []],
    ] as Array<[string, number[]]>) {
        const pressed: number[] = [];
        const seen = blank();
        const session = onHisPc((i) => { pressed.push(i); return "pressed"; }, { describe: async () => list, pending: call("use_control", { index: 4, name: "Continue", action: "click" }), pendingShot: STILL });
        stillScreen(session.desktop);
        await runLiveComputerLoop(session, scripted(finishTwice, seen), { ...fast, resumePending: true });
        assert.deepEqual(pressed, want);
        assert.match(seen.texts[0], want.length ? /was just run/ : /did not run/);
    }
});
