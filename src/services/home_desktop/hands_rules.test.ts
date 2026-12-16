/** One test for each way she could act when she should not, or claim what nobody saw. Nothing real is pressed. */
import test from "node:test";
import assert from "node:assert/strict";
import { closesWindow, canonicalKeys } from "../cloud_computer/keys.js";
import { CardPieces } from "../cloud_computer/card_pieces.js";
import { performCall, unsure, type CloudDesktop, type ComputerCall } from "../cloud_computer/desktop.js";
import { runLiveComputerLoop, type LiveConnect, type LiveEvent } from "../cloud_computer/live_loop.js";
import { runComputerLoop, type ComputerSession } from "../cloud_computer/loop.js";
import { safetyOf } from "../cloud_computer/policy.js";
import { asksFor, Spoken } from "../cloud_computer/spoken.js";
import { HE_SPOKE, HE_TOOK_OVER, LOOK_AGAIN, NEEDS_HIM, NOT_ASKED, runTalkSession, type Ears } from "../cloud_computer/talk_session.js";
import { askedToClose, describeCall, latestWish, newHomeRun, runHomeJob, talkRefusal } from "./agent.js";
import { openSiteRoutes } from "./site_routes.js";
import { pageLines, same, withPageLink, type PageLink } from "./page_link.js";
import { handsErrorWords, typeInPieces } from "./windows_desktop.js";

const call = (name: string, args: Record<string, unknown> = {}, id = name): ComputerCall => ({ id, name, args });
const calls = (...list: ComputerCall[]): LiveEvent => ({ kind: "calls", calls: list });
const heard = (text: string): LiveEvent => ({ kind: "heard", text });
const ears: Ears = { onMic() {}, play() {}, stopSpeaking() {}, close() {} };
const talk = { frameMs: 5, settleMs: 1, idleMs: 250, heardWaitMs: 20 };
const live = { maxSteps: 10, frameMs: 100000, settleMs: 1, idleMs: 200 };

function pc(log: string[], extra: Partial<CloudDesktop> = {}): CloudDesktop {
    let n = 0;
    return {
        id: "t", liveUrl: "", width: 1000, height: 1000,
        async click(x: number) { log.push(`click ${x}`); },
        async doubleClick() {}, async move() {}, async drag() {}, async mouseDown() {}, async mouseUp() {},
        async typeText(t: string) { log.push(`type ${t}`); },
        async press(k: string[]) { log.push(`press ${k.join("+")}`); },
        async scroll() {}, async wait() { log.push("wait"); }, async pause() {},
        async screenshot() { return new Uint8Array([1, ++n]); },
        ...extra,
    } as CloudDesktop;
}
const session = (desktop: CloudDesktop, extra: Partial<ComputerSession> = {}): ComputerSession =>
    ({ desktop, eyes: { async decide() { return { text: "", calls: [] }; } }, goal: "g", pending: null, pendingWhy: "", steps: 0, lastText: "", placeName: "Your PC", ...extra });

/** Plays one batch at the start and the next after each answer; `out` is how a test speaks in the middle. */
function scripted(batches: LiveEvent[][], answers: string[][] = [], out: { fire?: (e: LiveEvent) => void; frames?: number } = {}): LiveConnect {
    return async ({ onEvent }) => {
        let i = 0;
        out.fire = onEvent;
        const play = () => { for (const e of batches[i++] || []) setTimeout(() => onEvent(e), 1); };
        return { sendFrame() { out.frames = (out.frames || 0) + 1; }, sendText() { if (i === 0) play(); }, answer(r) { answers.push(r.map((x) => x.note)); play(); }, close() {} };
    };
}
const two = () => calls(call("click", { x: 1, y: 1 }, "a"), call("click", { x: 2, y: 2 }, "b"));

// ---- A stop always wins ----

test("a stop that arrives while the click is still being checked drops that click and the next", async () => {
    for (const where of ["elementAt", "guard"]) {
        const log: string[] = [];
        const answers: string[][] = [];
        const out: { fire?: (e: LiveEvent) => void } = {};
        let once = true;
        const stop = () => { if (once) { once = false; out.fire!(heard("stop")); } };
        const desktop = pc(log, where === "elementAt" ? { async elementAt() { stop(); return 'Button "Open"'; } } : {});
        const s = session(desktop, where === "guard" ? { guard: async () => { stop(); return null; } } : {});
        await runTalkSession(s, scripted([[heard("open both"), two()]], answers, out), ears, talk);
        assert.deepEqual(log, [], where);
        assert.ok(answers[0][0].startsWith(HE_SPOKE), where);
    }
});

test("a stop during the look after his mouse moved keeps her stopped; a changed screen is looked at again", async () => {
    const run = async (change: "stop" | "window" | "button" | "none") => {
        const log: string[] = [];
        const answers: string[][] = [];
        const out: { fire?: (e: LiveEvent) => void } = {};
        let tries = 0, front = "notepad|A", button = 'Button "Open"';
        const desktop = pc(log, {
            async click() { if (++tries === 1) throw new Error(handsErrorWords("owner_moved")); log.push("click"); },
            async elementAt() { return button; },
        });
        await runTalkSession(session(desktop), scripted([[heard("open it"), calls(call("click", { x: 1, y: 1 }))]], answers, out), ears, {
            ...talk, front: async () => front,
            mouseBusy: async () => { if (change === "stop") out.fire!(heard("stop")); if (change === "window") front = "calc|B"; if (change === "button") button = 'Button "Other"'; return false; },
        });
        return { log, note: answers[0][0] };
    };
    assert.deepEqual((await run("none")).log, ["click"], "the same button is pressed once, as he asked");
    for (const change of ["window", "button"] as const) {
        const r = await run(change);
        assert.deepEqual(r.log, [], change);
        assert.ok(r.note.startsWith(LOOK_AGAIN), change);
    }
    const stopped = await run("stop");
    assert.deepEqual(stopped.log, []);
    assert.ok(stopped.note.startsWith(HE_SPOKE));
});

test("his mouse right before Enter: the text is typed once, and Enter is not pressed", async () => {
    const pieces: string[] = [];
    let enters = 0, resumed = 0;
    const answers: string[][] = [];
    const desktop = pc([], { typeText: (t, e) => typeInPieces(t, e, async (p) => { pieces.push(p); }, async () => { enters += 1; throw new Error(handsErrorWords("owner_moved")); }, () => false) });
    await runTalkSession(session(desktop), scripted([[heard("type hello"), calls(call("type", { text: "hello", press_enter: true }))]], answers), ears, { ...talk, front: async () => "notepad|A", mouseBusy: async () => false, resume: async () => { resumed += 1; } });
    assert.deepEqual(pieces, ["hello"]);
    assert.equal(enters, 1);
    assert.equal(resumed, 0);
    assert.ok(answers[0][0].startsWith(HE_TOOK_OVER));
    assert.match(answers[0][0], /before I pressed Enter/, "she knows the text is already there");
});

test("after a stop, a new batch waits for a new request", async () => {
    const log: string[] = [];
    const answers: string[][] = [];
    await runTalkSession(session(pc(log)), scripted([[heard("stop"), two()], [heard("the weather is nice"), two()], [heard("okay, go ahead"), two()]], answers), ears, talk);
    assert.ok(answers[0][0].startsWith(NOT_ASKED));
    assert.ok(answers[1][0].startsWith(NOT_ASKED));
    assert.deepEqual(log, ["click 1", "click 2"]);
});

test("she does nothing before he has said anything, at the start and after a dropped link", async () => {
    const log: string[] = [];
    const answers: string[][] = [];
    await runTalkSession(session(pc(log)), scripted([[two()]], answers), ears, talk);
    assert.deepEqual(log, []);
    assert.ok(answers[0][0].startsWith(NOT_ASKED));
    let links = 0;
    const connect: LiveConnect = async ({ onEvent }) => {
        links += 1;
        return { sendFrame() {}, sendText() { if (links === 1) { onEvent(heard("open it")); setTimeout(() => onEvent({ kind: "closed", why: "gone" }), 1); } else setTimeout(() => onEvent(two()), 1); }, answer() {}, close() {} };
    };
    await runTalkSession(session(pc(log)), connect, ears, talk);
    assert.equal(links, 2);
    assert.deepEqual(log, [], "the old request does not carry over");
});

test("the PC noticing his voice over hers drops what is lined up and quiets her", async () => {
    const log: string[] = [];
    let barge: () => void = () => undefined;
    let quiet = 0;
    const desktop = pc(log, { async click(x: number) { log.push(`click ${x}`); barge(); } });
    await runTalkSession(session(desktop), scripted([[heard("open both"), two()]]), { ...ears, stopSpeaking() { quiet += 1; }, onBarge(cb) { barge = cb; } }, talk);
    assert.deepEqual(log, ["click 1"]);
    assert.ok(quiet >= 1);
});

test("speech in pieces: the rest of a stop is not a request, a new wish is", () => {
    let t = 0;
    const say = (...pieces: string[]) => { const s = new Spoken(() => (t += 100)); for (const p of pieces) s.hear(p); return s.waiting; };
    assert.equal(say("open", " Chrome"), null);
    assert.equal(say("Stop", " don't", " click", " that"), "request");
    assert.equal(say("st", "op"), "request");
    assert.equal(say("Stop,", " open Chrome", " instead"), null);
    assert.equal(say("no, the other one"), null);
    assert.equal(say("stop doing that"), "request");
    assert.equal(asksFor("let me check something"), false);
    assert.equal(asksFor("I was going to open it later"), false);
    const after = new Spoken(() => (t += 5000));
    after.hear("stop");
    after.hear("dinner is at six");
    assert.equal(after.waiting, "request");
    after.hear("go ahead");
    assert.equal(after.waiting, null);
});

// ---- Done means seen ----

test("finished is never accepted without a fresh picture that really went out", async () => {
    const done = calls(call("finish", { status: "done", evidence: "it shows Saved" }));
    const out: { frames?: number } = {};
    const none = await runLiveComputerLoop(session(pc([], { async frame() { throw new Error("no picture"); } })), scripted([[done], [done], [done], [done]], [], out), live);
    assert.equal(none.status, "incomplete");
    assert.equal(out.frames ?? 0, 0);
    let n = 0;
    const later = await runLiveComputerLoop(session(pc([], { async frame() { if (++n > 1) throw new Error("no picture"); return new Uint8Array([1]); } })), scripted([[done], [done], [done]]), live);
    assert.equal(later.status, "incomplete");
    const good = await runLiveComputerLoop(session(pc([], { async frame() { return new Uint8Array([1, ++n]); } })), scripted([[done], [done]]), live);
    assert.equal(good.status, "done");
});

test("a finish with a made-up or missing status is not accepted, the first or the second time", async () => {
    for (const status of [undefined, "", "complete", "yes"]) {
        const odd = calls(call("finish", { status, evidence: "looks fine" }));
        const ok = calls(call("finish", { status: "done", evidence: "looks fine" }));
        assert.notEqual((await runLiveComputerLoop(session(pc([])), scripted([[ok], [odd], [odd]]), { ...live, idleMs: 60 })).status, "done", String(status));
    }
});

test("a step nobody saw the result of holds back the steps planned after it", async () => {
    const note = 'sent the press on "Notes", but I could not see whether it worked: check the next picture';
    assert.ok(unsure(note));
    for (const how of ["talk", "job"]) {
        const log: string[] = [];
        const desktop = pc(log, { async useControl() { return note; } });
        const batch = calls(call("use_control", { index: 0, name: "Notes" }), call("type", { text: "private" }));
        if (how === "talk") await runTalkSession(session(desktop), scripted([[heard("write it"), batch]]), ears, talk);
        else await runLiveComputerLoop(session(desktop), scripted([[batch]]), { ...live, idleMs: 60 });
        assert.deepEqual(log, [], how);
    }
});

// ---- Keys mean one thing ----

test("every spelling of a key is judged and pressed as the same key; no key is ever made up", async () => {
    const risky = [["ctrl", "enter"], ["Control_L", "Return"], ["ctrl+return"], [" Ctrl ", "KP_Enter"], ["Delete "], ["DEL"], ["shift", "del"]];
    for (const keys of risky) assert.equal(safetyOf({ keys }, "hotkey").decision, "confirm", keys.join(","));
    assert.equal(safetyOf({ key: "Delete " }, "press_key").decision, "confirm");
    assert.equal(safetyOf({ key: "ctrl+Return" }, "press_key").decision, "confirm");
    assert.deepEqual(canonicalKeys(["Super_L"]), ["win"]);
    assert.deepEqual(canonicalKeys(["ctrl", "+"]), ["control", "+"]);
    const log: string[] = [];
    for (const c of [call("hotkey", { keys: [] }), call("hotkey"), call("press_key"), call("press_key", { key: " " .repeat(2) }), call("press_key", { key: "ctrl++x" }), call("press_key", { key: "banana" })]) {
        assert.match(await performCall(pc(log), c), /^not run/, JSON.stringify(c.args));
    }
    assert.match(await performCall(pc(log), call("type", { text: "" })), /^not run/);
    assert.deepEqual(log, []);
    for (const keys of [["alt+F4"], ["Alt_L", "f4"], ["ctrl", "W"], ["control", "shift", "w"]]) assert.ok(closesWindow(canonicalKeys(keys)), keys.join(","));
});

test("closing needs his word for that window, in talk and in typed jobs", async () => {
    const EDGE = "msedge|Example - Edge";
    const alt = call("press_key", { key: "alt+f4" });
    assert.match(talkRefusal(alt, EDGE, "", "close Notepad")!, /close or minimize/);
    assert.match(talkRefusal(alt, EDGE, "", "don't close anything")!, /close or minimize/);
    assert.equal(talkRefusal(alt, EDGE, "", "close the browser"), null);
    assert.equal(askedToClose("notepad", "Untitled - Notepad", "open Steam and then close Notepad"), true);
    const log: string[] = [];
    const job = (goal: string) => newHomeRun(pc(log), { async decide() { return { text: "", calls: [] }; } }, goal, undefined, async () => "notepad|Untitled - Notepad");
    assert.match((await job("write a note").session.guard!(alt))!, /close or minimize/);
    assert.equal(await job("close Notepad").session.guard!(alt), null);
});

test("a job with nothing in it does nothing", async () => {
    const log: string[] = [];
    const out = await runHomeJob(newHomeRun(pc(log), { async decide() { throw new Error("never asked"); } }, "  "), { maxSteps: 3 });
    assert.equal(out.status, "error");
    assert.deepEqual(log, []);
});

test("a card number in pieces is noticed; ordinary numbers are not", async () => {
    const pieces = new CardPieces();
    assert.deepEqual(["4242", "4242", "4242", "4242"].map((p) => pieces.completes(p)), [false, false, false, true]);
    const plain = new CardPieces();
    assert.equal(["2026", "12", "16", "total", "1500"].some((p) => plain.completes(p)), false);
    const log: string[] = [];
    const answers: string[][] = [];
    await runTalkSession(session(pc(log)), scripted([[heard("fill it in"), calls(...["4242", "4242 ", " 4242", "4242"].map((text, i) => call("type", { text }, `t${i}`)))]], answers), ears, talk);
    assert.ok(log.length < 4);
});

// ---- His yes, and limits ----

test("a yes to Enter is not used on a screen that changed, in both kinds of job", async () => {
    for (const how of ["live", "classic"]) {
        const log: string[] = [];
        const s = session(pc(log), { pending: call("press_key", { key: "enter" }), pendingShot: new Uint8Array([9, 9, 9]), eyes: { async decide() { return { text: "NOT DONE: no", calls: [] }; } } });
        if (how === "live") await runLiveComputerLoop(s, scripted([]), { ...live, idleMs: 40, resumePending: true });
        else await runComputerLoop(s, { maxSteps: 3, resumePending: true });
        assert.deepEqual(log, [], how);
    }
});

test("the step limit holds inside a batch, and endless looking ends too", async () => {
    const log: string[] = [];
    await runComputerLoop(session(pc(log), { eyes: { async decide() { return { text: "", calls: [1, 2, 3].map((i) => call("press_key", { key: String(i) }, `k${i}`)) }; } } }), { maxSteps: 1 });
    assert.deepEqual(log, ["press 1"]);
    let looks = 0;
    const out = await runComputerLoop(session(pc([]), { eyes: { async decide() { looks += 1; return { text: "", calls: [call("wait", { seconds: 0 })] }; } } }), { maxSteps: 3 });
    assert.equal(out.status, "incomplete");
    assert.ok(looks <= 10, String(looks));
});

test("a risky step that would not have run anyway is not held for his yes", async () => {
    const s = session(pc([]), { eyes: { async decide() { return { text: "", calls: [call("hotkey", { keys: [] }), call("click", { x: 1, y: 1, intent: "Send" })] }; } } });
    await runComputerLoop(s, { maxSteps: 2 });
    assert.equal(s.pending, null);
});

// ---- The page ----

function page(answers: Record<string, any>, front = "chrome|Page") {
    const log: string[] = [];
    const asked: string[] = [];
    const link: PageLink = { connected: true, async ask(op) { asked.push(op); return answers[op]; }, close() {} };
    const desktop: any = { ...pc(log), foreground: async () => front, stopped: async () => false, mouseBusy: async () => false, elements: async () => "windows list", useControl: async () => { log.push("windows press"); return "x"; }, windowAt: async (x: number) => (x > 500 ? "|notepad|A" : "|chrome|Page") };
    return { d: withPageLink(desktop, link), log, asked };
}

test("a page that is his alone is left alone by every way in, and other windows still work", async () => {
    const { d, log } = page({ list: { ok: false, error: "denied_site" } });
    assert.match(await d.elements(), /his alone/);
    for (const step of [() => d.click(10, 10), () => d.doubleClick(10, 10), () => d.drag(1, 1, 900, 900), () => d.typeText("x", true), () => d.press(["enter"]), () => d.useControl!(0, "click", "", "")]) await assert.rejects(step(), /leave it to him/);
    assert.deepEqual(log, []);
    await d.click(900, 10);
    await d.press(["win"]);
    assert.deepEqual(log, ["click 900", "press win"]);
    // Asked even when no list was read first.
    await assert.rejects(page({ list: { ok: false, error: "denied_site" } }).d.typeText("x", false), /leave it to him/);
});

test("a button the page says is his is not pressed by eye afterwards", async () => {
    const log: string[] = [];
    const answers: string[][] = [];
    const desktop = pc(log, { async useControl() { throw new Error("this one submits. Tell him it is ready for him to press himself"); }, async elementAt() { return 'Button "Go"'; } });
    await runTalkSession(session(desktop), scripted([[heard("fill the form"), calls(call("use_control", { index: 0, name: "Go" }))], [heard("yes go ahead"), calls(call("click", { x: 5, y: 5, intent: "Go" }))]], answers), ears, { ...talk, front: async () => "chrome|Form" });
    assert.deepEqual(log, []);
    assert.ok(answers[1][0].startsWith(NEEDS_HIM));
});

test("what the page left to him is not pressed by eye or with Enter on that page either", async () => {
    const { d, log } = page({ list: { ok: true, tabId: 1, url: "https://x.y/", items: [{ id: "g", kind: "button", name: "Go", at: [1, 1] }] }, use: { ok: false, error: "needs_him" } });
    await d.elements();
    await assert.rejects(d.useControl!(0, "click", "", "Go"), /press himself/);
    for (const step of [() => d.click(10, 10), () => d.press(["enter"]), () => d.typeText("x", true)]) await assert.rejects(step(), /press himself/);
    assert.deepEqual(log, []);
    await d.typeText("x", false);
    assert.deepEqual(log, ["type x"]);
});

test("a broken proof is a plain no, never an error", () => {
    const good = "a".repeat(64);
    assert.equal(same(good, good), true);
    for (const bad of ["é".repeat(64), "", "a".repeat(63), "A".repeat(64), undefined, null, 7, {}]) assert.equal(same(bad, good), false);
});

// ---- What is written down ----

test("typed text, addresses and names stay out of the log", async () => {
    const before = process.env.HOME_HANDS_LOG_DETAIL;
    delete process.env.HOME_HANDS_LOG_DETAIL;
    try {
        const secret = "MARKER-7731";
        const lines: string[] = [];
        const desktop = pc([], { async useControl() { return "pressed"; } });
        const run = newHomeRun(desktop, { async decide() { return { text: "", calls: [] }; } }, "g", (l) => lines.push(l), async () => `claude|${secret}`);
        const batch = [call("type", { text: secret }), call("open_url", { url: `https://x.y/${secret}` }), call("use_control", { index: 1, name: secret, action: "set_text", text: secret }), call("click", { x: 1, y: 1, intent: `Send ${secret}` })];
        for (const c of batch) lines.push(describeCall(c));
        for (const c of batch) await runTalkSession(run.session, scripted([[heard(`please do ${secret}`), { kind: "text", text: `I see ${secret}` }, calls(c)]]), ears, { ...talk, idleMs: 60, log: (l) => lines.push(l), describeCall });
        await runLiveComputerLoop(run.session, scripted([[{ kind: "text", text: secret }, calls(call("finish", { status: "done", evidence: secret }))]]), { ...live, idleMs: 60, log: (l) => lines.push(l), describeCall });
        assert.ok(lines.length > 5);
        assert.equal(lines.join("\n").includes(secret), false, lines.filter((l) => l.includes(secret)).join("\n"));
    } finally {
        if (before !== undefined) process.env.HOME_HANDS_LOG_DETAIL = before;
    }
});

test("the page's private address part is not passed on, and a tip needs a page", async () => {
    assert.match(pageLines({ ok: true, tabId: 1, url: "https://x.y/mail?token=abc#z", items: [] }).text, /^page: https:\/\/x\.y\/mail$/m);
    let list = "page: https://first.example/";
    const run = newHomeRun(pc([]), { async decide() { return { text: "", calls: [] }; } }, "g", undefined, async () => "", async () => list, openSiteRoutes("Z:/nowhere/routes.json"));
    await run.session.describe!();
    assert.match(run.page!(), /first\.example/);
    list = "window: Notepad";
    await run.session.describe!();
    assert.equal(run.page!(), "");
});

test("a word that only contains a browser's name does not open the browser to typing", async () => {
    const { goalNeedsBrowser } = await import("./agent.js");
    assert.equal(goalNeedsBrowser("write down my knowledge of chess in Notepad"), false);
    assert.equal(goalNeedsBrowser("open Edge and look up chess"), true);
});

test("after he talks over her, the rest of that answer is never played, and her next answer is", async () => {
    const played: number[] = [];
    let barge = () => {};
    const say = (n: number): LiveEvent => ({ kind: "audio", pcm: new Uint8Array([n]) });
    const model = (async (o: any) => {
            let begun = false;
            const start = () => {
                if (begun) return;
                begun = true;
                setTimeout(() => {
                    o.onEvent(say(1));
                    barge();
                    o.onEvent(say(2));
                    o.onEvent(say(3));
                    o.onEvent({ kind: "interrupted" });
                    o.onEvent(say(4));
                }, 5);
            };
            return { sendFrame() {}, sendText: start, sendAudio() {}, answer() {}, close() {} };
    }) as unknown as LiveConnect;
    await runTalkSession(session(pc([])), model, { ...ears, play(p: Uint8Array) { played.push(p[0]); }, onBarge(cb: () => void) { barge = cb; } }, talk);
    assert.deepEqual(played, [1, 4]);
});

// ---- The reviewer's second round: each of these once got through ----

test("only a real request lets her act: at the start, after a stop, and after chatter", async () => {
    const run = async (...pieces: string[]) => {
        const log: string[] = [];
        await runTalkSession(session(pc(log)), scripted([[...pieces.map(heard), two()]]), ears, { ...talk, idleMs: 120 });
        return log.length;
    };
    for (const said of [["please click here. ", "stop Tary"], ["please click here. ", "no", " thanks"], ["nice weather"], ["don't click that"], ["cancel the download"], ["stop", " clicking"]]) assert.equal(await run(...said), 0, said.join("|"));
    for (const said of [["open both"], ["No, open the other one"], ["Stop.", " Then open Notepad"], ["no, the blue one"]]) assert.ok((await run(...said)) > 0, said.join("|"));
});

test("steps planned before he asked for anything are not made his by what he asks next", async () => {
    const log: string[] = [];
    const answers: string[][] = [];
    const out: { fire?: (e: LiveEvent) => void } = {};
    setTimeout(() => out.fire!(heard("open Notepad")), 12);
    await runTalkSession(session(pc(log)), scripted([[two()]], answers, out), ears, { ...talk, heardWaitMs: 200 });
    assert.deepEqual(log, []);
    assert.match(answers[0][0], /not run/);
});

test("closing and minimizing are two wishes, a name wins over 'that', and an old wish is over", () => {
    const CHROME = "chrome|Example";
    const alt = call("hotkey", { keys: ["alt", "F4"] });
    for (const said of ["minimize Chrome", "close that Notepad", "close everything except Chrome", "close the thing behind it"]) assert.match(talkRefusal(alt, CHROME, "", said)!, /close or minimize/, said);
    for (const said of ["close that", "close that window please", "close Chrome and open Notepad", "close all the Chrome windows", "close everything except Notepad"]) assert.equal(talkRefusal(alt, CHROME, "", said), null, said);
    assert.match(talkRefusal(call("hotkey", { keys: ["win", "m"] }), CHROME, "", "close Chrome")!, /close or minimize/);
    const wish = (...said: Array<[number, string]>) => latestWish(said.map(([at, text]) => ({ at, text })));
    assert.equal(wish([0, "close"], [300, " Chrome"], [9000, "now read the news"]), "now read the news");
    assert.equal(wish([0, "close"], [300, " Chrome"], [9000, "yes please"]), "close Chrome");
    assert.match(talkRefusal(alt, CHROME, "", "close Chrome now read the news", "now read the news")!, /close or minimize/);
});

test("holding a key down is refused, and a half-typed text is never queued again", async () => {
    const log: string[] = [];
    for (const name of ["key_down", "key_up"]) assert.match(await performCall(pc(log), call(name, { key: "Enter" })), /^not run/);
    assert.deepEqual(log, []);
    const partly = "part of the text is typed (1 characters), and then: Send is ready for him to press himself";
    for (const how of ["live", "classic"]) {
        const type = call("type", { text: "A\nBC" });
        const desktop = pc([], { async typeText() { throw new Error(partly); } });
        const s = session(desktop, { eyes: { async decide() { return { text: "", calls: [type] }; } } });
        const out = how === "live" ? await runLiveComputerLoop(s, scripted([[calls(type)]]), live) : await runComputerLoop(s, { maxSteps: 3 });
        assert.equal(out.status, "needs_owner", how);
        assert.equal(s.pending, null, how);
    }
});

test("'done' said twice at once is one 'done': the second cannot have seen the new picture", async () => {
    const done = () => calls(call("finish", { status: "done", evidence: "it is there" }));
    const both = await runLiveComputerLoop(session(pc([])), scripted([[done(), done()]]), live);
    assert.notEqual(both.status, "done");
    const inTurn = await runLiveComputerLoop(session(pc([])), scripted([[done()], [done()]]), live);
    assert.equal(inTurn.status, "done");
});

test("when the time is up nothing more is pressed, and slow eyes are not waited for", async () => {
    for (const ms of [20, 100000]) {
        const log: string[] = [];
        const s = session(pc(log), { eyes: { decide: () => new Promise((r) => setTimeout(() => r({ text: "", calls: [call("click", { x: 1, y: 1 })] }), ms).unref?.()) } });
        const out = await runComputerLoop(s, { maxSteps: 3, totalMs: 5 });
        assert.equal(out.status, "incomplete");
        assert.deepEqual(log, []);
    }
    const log: string[] = [];
    const slow = session(pc(log), { guard: async () => { await new Promise((r) => setTimeout(r, 40)); return null; } });
    await runLiveComputerLoop(slow, scripted([[two()]]), { ...live, totalMs: 20 });
    assert.deepEqual(log, []);
});

test("a yes without the picture from when she stopped is not enough", async () => {
    for (const how of ["live", "classic"]) {
        const log: string[] = [];
        const s = session(pc(log), { pending: call("press_key", { key: "enter" }), eyes: { async decide() { return { text: "NOT DONE: no", calls: [] }; } } });
        if (how === "live") await runLiveComputerLoop(s, scripted([]), { ...live, idleMs: 40, resumePending: true });
        else await runComputerLoop(s, { maxSteps: 3, resumePending: true });
        assert.deepEqual(log, [], how);
    }
});

test("once a page was his alone it stays so until another page clearly answers", async () => {
    const answers: Record<string, any> = { list: { ok: false, error: "denied_site" } };
    const log: string[] = [];
    let asked = 0;
    const link = { connected: true, async ask(op: string) { asked++; return answers[op]; }, close() {} };
    const desktop: any = { ...pc(log), foreground: async () => "chrome|Same title", stopped: async () => false, mouseBusy: async () => false, elements: async () => "windows list", windowAt: async () => "|chrome|Same title", async scroll() { log.push("scroll"); } };
    const d = withPageLink(desktop, link as PageLink);
    const steps = [() => d.click(1, 1), () => d.scroll(1, 1, "down", 300), () => d.typeText("x", false)];
    const refused = async (why: string) => {
        for (const s of steps) await assert.rejects(s(), /leave it to him/, why);
        assert.match(await d.elements(), /his alone/, why);
    };
    await d.elements();
    await refused("denied");
    answers.list = { ok: false, error: "timeout" };
    await refused("no answer");
    link.connected = false;
    await refused("link dropped");
    link.connected = true;
    answers.list = { ok: true, tabId: 1, url: "https://x.y/", items: [] };
    await d.click(1, 1);
    assert.deepEqual(log, ["click 1"]);
    // Another tab with the very same title: asked again, not guessed from the title.
    answers.list = { ok: false, error: "denied_site" };
    const before = asked;
    await assert.rejects(d.click(1, 1), /leave it to him/);
    assert.ok(asked > before);
    assert.deepEqual(log, ["click 1"]);
});

test("a stop during the last checks of a page press is seen, and a page without the keyboard says so", async () => {
    const list = { ok: true, tabId: 1, url: "https://x.y/", items: [{ id: "g", kind: "button", name: "Menu", at: [1, 1] }] };
    const asked: string[] = [];
    let stopped = false;
    const desktop: any = { ...pc([]), foreground: async () => "chrome|P", stopped: async () => stopped, mouseBusy: async () => { stopped = true; return false; }, elements: async () => "" };
    const d = withPageLink(desktop, { connected: true, async ask(op) { asked.push(op); return list as any; }, close() {} });
    await d.elements();
    await assert.rejects(d.useControl!(0, "click", "", "Menu"), /Escape twice/);
    assert.equal(asked.includes("use"), false);
    const p = page({ list, use: { ok: true, changed: true, hasFocus: false } });
    await p.d.elements();
    assert.equal(unsure(await p.d.useControl!(0, "click", "", "Menu")), true);
});

test("a single letter pressed as a key is not written down, and a failed list leaves no site behind", async () => {
    const before = process.env.HOME_HANDS_LOG_DETAIL;
    delete process.env.HOME_HANDS_LOG_DETAIL;
    try {
        for (const keys of [["q"], ["shift", "q"]]) assert.equal(describeCall(call("hotkey", { keys })), "keys (one character)");
        assert.equal(describeCall(call("hotkey", { keys: ["ctrl", "c"] })), "keys control+c");
    } finally {
        if (before !== undefined) process.env.HOME_HANDS_LOG_DETAIL = before;
    }
    let fail = false;
    const run = newHomeRun(pc([]), { async decide() { return { text: "", calls: [] }; } }, "g", undefined, async () => "", async () => { if (fail) throw new Error("x"); return "page: https://first.example/"; }, openSiteRoutes("Z:/nowhere/routes.json"));
    await run.session.describe!();
    assert.match(run.page!(), /first/);
    fail = true;
    await run.session.describe!().catch(() => "");
    assert.equal(run.page!(), "");
});

test("the everyday ways to ask for something are all heard as a request", () => {
    for (const said of ["zoom in", "refresh the page", "visit CNN", "maximize it", "louder", "hit enter", "full screen", "number three", "what's on my screen", "I'd like to see sports", "log me in", "scroll down", "the second one"]) assert.equal(asksFor(said), true, said);
    for (const said of ["nice weather", "dinner is at six", "thanks", "I'm going out", "that was a long day"]) assert.equal(asksFor(said), false, said);
});

test("polite, curly and chatty stops stop her, in one piece or word by word; a new request after one is heard", async () => {
    const after = async (said: string, byWord: boolean, start: string) => {
        const log: string[] = [];
        const pieces = byWord ? said.split(/(?= )/) : [said];
        await runTalkSession(session(pc(log)), scripted([[...(start ? [heard(start)] : []), ...pieces.map(heard), two()]]), ears, { ...talk, idleMs: 60, heardWaitMs: 1 });
        return log.length;
    };
    const stops = ["Stop, please.", "stop, okay", "please stop", "okay stop yeah", "please don't click that", "don\u2019t click that", "Tary, don\u2019t do it please", "no, leave Chrome open", "no, keep it open", "wait, give me a second", "stop, can you hear me", "stop, back off", "hold on, let me look", "actually no", "no, that's not the one", "cancel that, thanks", "I said don't open it", "enough, go away", "nope"];
    for (const said of stops) for (const byWord of [false, true]) for (const start of ["please click here. ", ""]) assert.equal(await after(said, byWord, start), 0, `${start}${said} ${byWord}`);
    for (const said of ["stop, then open Notepad", "no, the other one", "Stop. Open Notepad", "don't click that, open Notepad", "open Chrome and don't close Notepad", "why don't you open Chrome"]) for (const byWord of [false, true]) assert.ok((await after(said, byWord, "")) > 0, `${said} ${byWord}`);
    for (const said of ["please", "okay", "okay thanks", "sure"]) assert.equal(await after(said, false, ""), 0, said);
});

test("a close he took back is not a wish any more, in one transcript or in quick pieces", () => {
    const alt = call("hotkey", { keys: ["alt", "F4"] });
    const may = (said: string, byWord: boolean) => {
        const list = (byWord ? said.split(/(?= )/) : [said]).map((text, i) => ({ at: i * 150, text }));
        return talkRefusal(alt, "chrome|Example", "", said, latestWish(list)) === null;
    };
    for (const byWord of [false, true]) {
        for (const said of ["Close Chrome. Stop. Open Notepad.", "Close Chrome. No, leave Chrome open.", "close Chrome no wait", "Close Chrome. Don\u2019t close Chrome.", "Close Chrome, never mind", "don\u2019t close Chrome", "Close Chrome. Now open Notepad."]) assert.equal(may(said, byWord), false, said);
        for (const said of ["close Chrome and open Notepad", "Close Chrome. Please.", "No, close Chrome.", "Stop the video and close Chrome", "open Notepad and then close Chrome"]) assert.equal(may(said, byWord), true, said);
    }
});

test("a page that turns out to be his at the press itself stays his when the link drops or goes quiet", async () => {
    for (const op of ["use", "pressed"]) for (const then of ["dropped", "quiet"]) {
        const answers: Record<string, any> = { list: { ok: true, tabId: 1, url: "https://x.y/", items: [{ id: "g", kind: "button", name: "Open", at: [1, 1] }] }, [op]: { ok: false, error: "denied_site" } };
        const log: string[] = [];
        const link = { connected: true, async ask(o: string) { return answers[o]; }, close() {} };
        const desktop: any = { ...pc(log), foreground: async () => "chrome|P", stopped: async () => false, mouseBusy: async () => false, elements: async () => "", windowAt: async () => "|chrome|P" };
        const d = withPageLink(desktop, link as PageLink);
        await d.elements();
        if (op === "use") await assert.rejects(d.useControl!(0, "click", "", "Open"), /leave it to him/);
        else await d.pressed!();
        if (then === "dropped") link.connected = false;
        else answers.list = { ok: false, error: "timeout" };
        await assert.rejects(d.click(1, 1), /leave it to him/, `${op} ${then}`);
        assert.deepEqual(log, []);
    }
});

test("one Chrome window's page says nothing about another Chrome window; other apps still work", async () => {
    const log: string[] = [];
    let front = "notepad|A", under = "|chrome|Other";
    const ok = { ok: true, tabId: 1, url: "https://x.y/", items: [] };
    const desktop: any = { ...pc(log), foreground: async () => front, stopped: async () => false, mouseBusy: async () => false, elements: async () => "", windowAt: async () => under };
    const d = withPageLink(desktop, { connected: true, async ask() { return ok as any; }, close() {} });
    await assert.rejects(d.click(1, 1), /bring it to the front/);
    front = "chrome|Allowed";
    await assert.rejects(d.click(1, 1), /bring it to the front/);
    front = "notepad|A";
    for (under of ["||", ""]) await assert.rejects(d.click(1, 1), /could not tell/);
    assert.deepEqual(log, []);
    under = "|notepad|A";
    await d.click(2, 1);
    front = "chrome|Allowed";
    for (under of ["|chrome|Allowed", "|chrome|", "|explorer|Files"]) await d.click(3, 1);
    assert.deepEqual(log, ["click 2", "click 3", "click 3", "click 3"]);
});
