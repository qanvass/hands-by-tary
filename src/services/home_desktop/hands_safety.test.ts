import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HIS_TO_PRESS, type CloudDesktop, type ComputerCall } from "../cloud_computer/desktop.js";
import { runLiveComputerLoop, type LiveConnect, type LiveEvent } from "../cloud_computer/live_loop.js";
import { runComputerLoop, type ComputerSession } from "../cloud_computer/loop.js";
import { HE_SPOKE, HE_TOOK_OVER, runTalkSession, type Ears } from "../cloud_computer/talk_session.js";
import { handsErrorWords, typeInPieces } from "./windows_desktop.js";

const HELD = `"Delete" is ${HIS_TO_PRESS}: it sends, pays, deletes or signs in. Do not try it another way`;
const call = (name: string, args: Record<string, unknown> = {}, id = name): ComputerCall => ({ id, name, args });
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** A PC whose real buttons are his: every press is refused unless he approved it. */
function pc(log: string[], extra: Partial<CloudDesktop> = {}): CloudDesktop {
    let approved = false;
    const press = (what: string) => {
        if (!approved) throw new Error(HELD);
        log.push(what);
    };
    return {
        id: "t", liveUrl: "", width: 1000, height: 1000,
        async click() { press("click"); },
        async doubleClick() {}, async move() {}, async drag() {}, async mouseDown() {}, async mouseUp() {},
        async typeText(t: string) { log.push(`type ${t}`); },
        async press(k: string[]) { press(`press ${k.join("+")}`); },
        async scroll() {}, async wait() {}, async pause() {},
        async screenshot() { return new Uint8Array([1, 2]); },
        async approving(step) { approved = true; try { return await step(); } finally { approved = false; } },
        ...extra,
    } as CloudDesktop;
}
const session = (desktop: CloudDesktop, extra: Partial<ComputerSession> = {}): ComputerSession =>
    ({ desktop, eyes: { async decide() { return { text: "", calls: [] }; } }, goal: "g", pending: null, pendingWhy: "", steps: 0, lastText: "", placeName: "Your PC", ...extra });

/** Fires the first batch at the start and the next one after each answer. */
function scripted(batches: LiveEvent[][], answers: string[][] = []): LiveConnect {
    return async ({ onEvent, voice }) => {
        let i = 0;
        const fire = () => { for (const e of batches[i++] || []) setTimeout(() => onEvent(e), 1); };
        return { sendFrame() {}, sendText() { if (i === 0) { if (voice) onEvent({ kind: "heard", text: "please do it" }); fire(); } }, answer(r) { answers.push(r.map((x) => x.note)); fire(); }, close() {} };
    };
}
const calls = (...list: ComputerCall[]): LiveEvent => ({ kind: "calls", calls: list });
const live = { maxSteps: 10, frameMs: 5, settleMs: 1, idleMs: 300 };
const ears: Ears = { onMic() {}, play() {}, stopSpeaking() {}, close() {} };
const talk = { frameMs: 5, settleMs: 1, idleMs: 300, heardWaitMs: 20 };

// ---- 1. The real button decides ----

test("a job stops at a button that is really Delete, though she called it Open, and his yes runs it once", async () => {
    for (const how of ["live", "classic"]) {
        const log: string[] = [];
        const s = session(pc(log), { eyes: { async decide() { return { text: "", calls: [call("click", { x: 5, y: 5, intent: "Open" })] }; } } });
        const out = how === "live" ? await runLiveComputerLoop(s, scripted([[calls(call("click", { x: 5, y: 5, intent: "Open" }))]]), live) : await runComputerLoop(s, { maxSteps: 3 });
        assert.equal(out.status, "needs_owner", how);
        assert.match(out.text, /Delete/);
        assert.deepEqual(log, []);
        assert.equal(s.pending?.name, "click");
        // "Continue": that one step runs, and the next one is held again.
        const next = how === "live" ? await runLiveComputerLoop(s, scripted([[calls(call("click", { x: 9, y: 9, intent: "Open" }))]]), { ...live, resumePending: true }) : await runComputerLoop(s, { maxSteps: 5, resumePending: true });
        assert.deepEqual(log, ["click"], how);
        assert.equal(next.status, "needs_owner", how);
    }
});

test("text that is typed but held at Enter waits with only the Enter, so a yes never types it twice", async () => {
    const log: string[] = [];
    const base = pc(log);
    const desktop = pc(log, { approving: base.approving, press: base.press, typeText: (t, e) => typeInPieces(t, e, async (p) => log.push(p), () => base.press(["enter"]), () => false) });
    const s = session(desktop);
    const out = await runLiveComputerLoop(s, scripted([[calls(call("type", { text: "hello", press_enter: true }))]]), live);
    assert.equal(out.status, "needs_owner");
    assert.deepEqual(s.pending, { id: "type", name: "press_key", args: { key: "enter" } });
    await runLiveComputerLoop(s, scripted([]), { ...live, resumePending: true, idleMs: 40 });
    assert.deepEqual(log, ["hello", "press enter"]);
});

test("in talk mode his button is left to him, and the steps after it do not run", async () => {
    const log: string[] = [];
    const answers: string[][] = [];
    await runTalkSession(session(pc(log)), scripted([[calls(call("click", { x: 5, y: 5, intent: "Open" }), call("type", { text: "x" }))]], answers), ears, talk);
    assert.match(answers[0][0], new RegExp(HIS_TO_PRESS));
    assert.match(answers[0][1], /^not run/);
    assert.deepEqual(log, []);
});

// ---- 2. Breaking in drops what is lined up ----

/** Two lined-up clicks; he breaks in while the first one runs. */
async function brokenInto(e: LiveEvent) {
    const log: string[] = [];
    const answers: string[][] = [];
    const halts: boolean[] = [];
    let fire: (e: LiveEvent) => void = () => undefined;
    const desktop = pc(log, {
        async click(x: number) { log.push(`click ${x}`); fire(e); await tick(); },
        halt(on = true) { halts.push(on); },
    });
    const script = scripted([[calls(call("click", { x: 1, y: 1 }, "a"), call("click", { x: 2, y: 2 }, "b"))]], answers);
    await runTalkSession(session(desktop), (o) => { fire = o.onEvent; return script(o); }, ears, talk);
    return { log, answers, halts };
}

test("interrupting her, or saying stop, drops the steps still lined up", async () => {
    for (const e of [{ kind: "interrupted" }, { kind: "heard", text: " Stop, stop." }, { kind: "heard", text: "wait" }, { kind: "closed", why: "gone" }] as LiveEvent[]) {
        const r = await brokenInto(e);
        assert.deepEqual(r.log, ["click 1"], JSON.stringify(e));
        assert.ok(r.answers[0][1].startsWith(HE_SPOKE));
        assert.equal(r.halts.at(-1), true, "typing is told to stop too");
    }
});

test("the end of his own request, heard late, does not drop the steps it asked for", async () => {
    assert.deepEqual((await brokenInto({ kind: "heard", text: "and then the second one please" })).log, ["click 1", "click 2"]);
});

test("steps the service took back do not run and get no answer, in talk and in jobs", async () => {
    const r = await brokenInto({ kind: "cancelled", ids: ["a", "b"] });
    assert.deepEqual(r.log, ["click 1"]);
    assert.equal(r.answers[0].length, 1);
    const log: string[] = [];
    await runLiveComputerLoop(session(pc(log)), scripted([[{ kind: "cancelled", ids: ["t"] }, calls(call("type", { text: "x" }, "t"))]]), { ...live, idleMs: 60 });
    assert.deepEqual(log, []);
});

// ---- 3. Typing stops partway ----

test("a long text stops within one piece when he speaks, and Enter is not pressed", async () => {
    const got: string[] = [];
    let halted = false;
    let entered = false;
    const text = "abcdefgh".repeat(20);
    await assert.rejects(typeInPieces(text, true, async (p) => { got.push(p); if (got.length === 2) halted = true; }, async () => { entered = true; }, () => halted), /stopped after 32 of 160/);
    assert.equal(got.join(""), text.slice(0, 32));
    assert.equal(entered, false);
    got.length = 0;
    halted = false;
    const more: boolean[] = [];
    await typeInPieces("smile 😀 ".repeat(5), true, async (p, m) => { got.push(p); more.push(m); }, async () => { entered = true; }, () => halted);
    assert.equal(got.join(""), "smile 😀 ".repeat(5));
    assert.deepEqual(more, [false, true, true]);
    assert.equal(entered, true);
});

test("half-typed text is never started again after he takes the mouse or keyboard", async () => {
    let n = 0;
    await assert.rejects(typeInPieces("x".repeat(40), false, async () => { if (++n === 2) throw new Error(handsErrorWords("owner_moved")); }, async () => undefined, () => false), /while I was typing/);
    for (const code of ["owner_moved_typing", "owner_typing"]) {
        let tries = 0;
        const answers: string[][] = [];
        const desktop = pc([], { async typeText() { tries += 1; throw new Error(handsErrorWords(code)); } });
        await runTalkSession(session(desktop), scripted([[calls(call("type", { text: "hello" }))]], answers), ears, { ...talk, mouseBusy: async () => false });
        assert.equal(tries, 1, code);
        assert.ok(answers[0][0].startsWith(HE_TOOK_OVER), code);
    }
});

// ---- The Windows side itself. Nothing here presses a key or moves the mouse. ----

test("Windows helper: real names, real controls, and what stops typing", { skip: process.platform !== "win32" }, () => {
    const cs = fileURLToPath(new URL("../../../scripts/home_desktop/HomeHands.cs", import.meta.url));
    const ps = readFileSync(fileURLToPath(new URL("./hands_safety.probe.ps1", import.meta.url)), "utf8");
    const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", ps], { encoding: "utf8", env: { ...process.env, HANDS_CS: cs }, timeout: 60000 });
    assert.equal(out.stdout.trim().split(/\r?\n/).at(-1), "ALL OK", out.stdout + out.stderr);
});
