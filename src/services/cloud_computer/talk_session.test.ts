import test from "node:test";
import assert from "node:assert/strict";
import type { CloudDesktop, ComputerCall } from "./desktop.js";
import type { ComputerSession } from "./loop.js";
import type { LiveConnect, LiveEvent } from "./live_loop.js";
import { HE_TOOK_OVER, NEEDS_HIM, STAND_IN_LINE, runTalkSession, talkToolDeclarations, type Ears } from "./talk_session.js";

function fakeDesktop(log: string[], onClick?: () => void): CloudDesktop {
    let n = 0;
    return {
        id: "t", liveUrl: "", width: 1000, height: 1000,
        async click(x: number, y: number) { onClick?.(); log.push(`click ${x},${y}`); },
        async doubleClick() {}, async move() {}, async drag() {}, async mouseDown() {}, async mouseUp() {},
        async typeText(t: string) { log.push(`type ${t}`); },
        async press() {}, async scroll() {}, async wait() {}, async pause() {},
        async screenshot() { n += 1; return new Uint8Array([1, n]); },
        async frame() { n += 1; return new Uint8Array([0xff, 0xd8, n]); },
    } as CloudDesktop;
}
const newSession = (desktop: CloudDesktop, extra: Partial<ComputerSession> = {}): ComputerSession =>
    ({ desktop, eyes: { async decide() { return { text: "", calls: [] }; } }, goal: "", pending: null, pendingWhy: "", steps: 0, lastText: "", placeName: "Your PC", ...extra });
const call = (name: string, args: Record<string, unknown> = {}): ComputerCall => ({ id: name, name, args });

function fakeEars() {
    const e = { played: 0, stops: 0, closed: false, mic: null as null | ((p: Uint8Array) => void) };
    const ears: Ears = { onMic(cb) { e.mic = cb; }, play() { e.played += 1; }, stopSpeaking() { e.stops += 1; }, close() { e.closed = true; } };
    return { e, ears };
}

/** A scripted model: `script` gets each thing the session sends and may fire events back. */
function model(script: (sent: { kind: "text" | "answer" | "audio"; notes?: string[] }, fire: (e: LiveEvent) => void, n: number) => void, seen: { silent?: boolean; voice?: boolean; audio: number; answers: string[][] }): LiveConnect {
    return async ({ onEvent, voice }) => {
        seen.voice = voice;
        let n = 0;
        // He has asked for something before her first step, unless the test is about exactly that.
        let asked = false;
        const fire = (e: LiveEvent) => setTimeout(() => {
            if (e.kind === "calls" && !asked && !seen.silent) onEvent({ kind: "heard", text: "please do it" });
            asked ||= e.kind === "calls" || e.kind === "heard";
            onEvent(e);
        }, 1);
        return {
            sendFrame() {},
            sendText() { script({ kind: "text" }, fire, n++); },
            sendAudio() { seen.audio += 1; },
            answer(r) { const notes = r.map((x) => x.note); seen.answers.push(notes); script({ kind: "answer", notes }, fire, n++); },
            close() {},
        };
    };
}
const fast = { frameMs: 5, settleMs: 1, idleMs: 300, heardWaitMs: 20 };
const blank = () => ({ audio: 0, answers: [] as string[][], voice: undefined as boolean | undefined });

test("talk tools have end_session and no finish", () => {
    const names = (talkToolDeclarations(false) as any[]).map((t) => t.name);
    assert.ok(names.includes("end_session") && names.includes("click") && !names.includes("finish"));
});

test("his voice flows to her, her voice to the speakers, she acts, and 'that's all' ends it", async () => {
    const log: string[] = [];
    const seen = blank();
    const { e, ears } = fakeEars();
    const run = runTalkSession(newSession(fakeDesktop(log)), model((sent, fire, n) => {
        if (n === 0) { fire({ kind: "audio", pcm: new Uint8Array(4) }); fire({ kind: "heard", text: "open Notepad" }); fire({ kind: "calls", calls: [call("click", { x: 100, y: 200, intent: "Notepad" })] }); }
        else if (n === 1) fire({ kind: "calls", calls: [call("end_session", { reason: "he said that's all" })] });
    }, seen), ears, fast);
    await new Promise((r) => setTimeout(r, 30));
    e.mic?.(new Uint8Array(1600));
    const out = await run;
    assert.equal(out.reason, "he_ended");
    assert.equal(out.steps, 1);
    assert.deepEqual(log, ["click 100,200"]);
    assert.equal(seen.voice, true);
    assert.ok(seen.audio >= 1, "mic reached the model");
    assert.equal(e.played, 1, "her voice reached the speakers");
});

test("when he talks over her, she stops speaking", async () => {
    const { e, ears } = fakeEars();
    await runTalkSession(newSession(fakeDesktop([])), model((_s, fire, n) => { if (n === 0) { fire({ kind: "interrupted" }); fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] }); } }, blank()), ears, fast);
    assert.equal(e.stops, 1);
});

test("a risky step is never run on a spoken yes", async () => {
    const log: string[] = [];
    const seen = blank();
    await runTalkSession(newSession(fakeDesktop(log)), model((_s, fire, n) => {
        if (n === 0) fire({ kind: "calls", calls: [call("click", { x: 1, y: 1, intent: "Send button" })] });
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, seen), fakeEars().ears, fast);
    assert.deepEqual(log, []);
    assert.equal(seen.answers[0][0], NEEDS_HIM);
});

test("when he takes the mouse she waits, and acts again only after he speaks", async () => {
    const log: string[] = [];
    const seen = blank();
    let tookMouse = true;
    let resumed = 0;
    const desktop = fakeDesktop(log, () => { if (tookMouse) throw new Error("You moved the mouse, so I stopped and let you have it."); });
    const click = () => ({ kind: "calls", calls: [call("click", { x: 7, y: 7, intent: "OK" })] }) as LiveEvent;
    const out = await runTalkSession(newSession(desktop), model((_s, fire, n) => {
        if (n === 0) fire(click());                                   // he grabs the mouse: refused
        else if (n === 1) fire({ kind: "calls", calls: [call("click", { x: 8, y: 8, intent: "OK" })] }); // still his: refused without trying
        else if (n === 2) { tookMouse = false; fire({ kind: "heard", text: "go" }); fire({ kind: "calls", calls: [call("click", { x: 9, y: 9, intent: "OK" })] }); }
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, seen), fakeEars().ears, { ...fast, resume: async () => { resumed += 1; } });
    assert.equal(seen.answers[0][0], HE_TOOK_OVER);
    assert.equal(seen.answers[1][0], HE_TOOK_OVER);
    assert.deepEqual(log, ["click 9,9"]);
    assert.equal(resumed, 1);
    assert.equal(out.reason, "he_ended");
});

test("Escape twice ends the session at once", async () => {
    const { e, ears } = fakeEars();
    let pressed = false;
    setTimeout(() => { pressed = true; }, 40);
    const out = await runTalkSession(newSession(fakeDesktop([])), model(() => undefined, blank()), ears, { ...fast, idleMs: 5000, stopped: async () => pressed });
    assert.equal(out.reason, "escape");
    assert.ok(e.stops >= 1);
});

test("the session guard still refuses typing, and silence ends the session", async () => {
    const log: string[] = [];
    const seen = blank();
    const session = newSession(fakeDesktop(log), { guard: async (c) => (c.name === "type" ? "not done: that is his work window" : null) });
    const out = await runTalkSession(session, model((_s, fire, n) => { if (n === 0) fire({ kind: "calls", calls: [call("type", { text: "hi" })] }); }, seen), fakeEars().ears, { ...fast, idleMs: 150 });
    assert.deepEqual(log, []);
    assert.match(seen.answers[0][0], /his work window/);
    assert.equal(out.reason, "idle");
});

test("with her own voice working, the model's voice is dropped and her words are spoken instead", async () => {
    const { e, ears } = fakeEars();
    const v = { working: true, said: "", ends: 0, stops: 0, say(t: string) { this.said += t; }, end() { this.ends += 1; }, stop() { this.stops += 1; } };
    await runTalkSession(newSession(fakeDesktop([])), model((_s, fire, n) => {
        if (n === 0) { fire({ kind: "audio", pcm: new Uint8Array(4) }); fire({ kind: "saying", text: "On it." }); fire({ kind: "text", text: "On it." }); fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] }); }
    }, blank()), ears, { ...fast, voice: v });
    assert.equal(e.played, 0);
    assert.equal(v.said, "On it.");
    assert.ok(v.ends >= 1);

    const second = fakeEars();
    await runTalkSession(newSession(fakeDesktop([])), model((_s, fire, n) => {
        if (n === 0) { fire({ kind: "audio", pcm: new Uint8Array(4) }); fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] }); }
    }, blank()), second.ears, { ...fast, voice: { ...v, working: false } });
    assert.equal(second.e.played, 1, "falls back to the model's voice");
});

test("open_url goes to the website in one step and she is told which window is in front", async () => {
    const opened: string[] = [];
    const seen = blank();
    const heard: string[] = [];
    await runTalkSession(newSession(fakeDesktop([])), model((_s, fire, n) => {
        if (n === 0) { fire({ kind: "heard", text: "go to example.com" }); fire({ kind: "calls", calls: [call("open_url", { url: "https://example.com" })] }); }
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, seen), fakeEars().ears, { ...fast, openUrl: async (u) => { opened.push(u); }, front: async () => "msedge|Example Domain", onHeard: (t) => heard.push(t) });
    assert.deepEqual(opened, ["https://example.com"]);
    assert.match(seen.answers[0][0], /^opened https:\/\/example\.com/);
    assert.match(seen.answers[0][0], /In front now: msedge \("Example Domain"\)/);
    assert.deepEqual(heard, ["go to example.com"]);
    const names = (talkToolDeclarations(false, true) as any[]).map((t) => t.name);
    assert.ok(names.includes("open_url"));
});

test("a mouse he moved earlier and let go of does not stop her; one moving right now does", async () => {
    const log: string[] = [];
    let first = true;
    let resumed = 0;
    const desktop = Object.assign(fakeDesktop(log, () => { if (first) { first = false; throw new Error("You moved the mouse, so I stopped and let you have it."); } }), { elementAt: async () => 'Button "OK"' });
    const out = await runTalkSession(newSession(desktop), model((_s, fire, n) => {
        if (n === 0) fire({ kind: "calls", calls: [call("click", { x: 5, y: 5, intent: "OK" })] });
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, blank()), fakeEars().ears, { ...fast, front: async () => "notepad|Notes", mouseBusy: async () => false, resume: async () => { resumed += 1; } });
    assert.deepEqual(log, ["click 5,5"]);
    assert.equal(resumed, 1);
    assert.equal(out.steps, 1);

    const seen = blank();
    const busy = fakeDesktop([], () => { throw new Error("You moved the mouse, so I stopped and let you have it."); });
    await runTalkSession(newSession(busy), model((_s, fire, n) => {
        if (n === 0) fire({ kind: "calls", calls: [call("click", { x: 5, y: 5, intent: "OK" })] });
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, seen), fakeEars().ears, { ...fast, mouseBusy: async () => true });
    assert.equal(seen.answers[0][0], HE_TOOK_OVER);
});

test("a voice that is not Tary's own introduces itself as her assistant, at the start or the moment hers fails", async () => {
    // Her own voice works: the usual opening, and no stand-in line.
    const texts: string[] = [];
    const scripted = (onText: (t: string, fire: (e: LiveEvent) => void, n: number) => void): LiveConnect => async ({ onEvent }) => {
        let n = 0;
        const fire = (e: LiveEvent) => setTimeout(() => onEvent(e), 1);
        return { sendFrame() {}, sendText(t) { texts.push(t); onText(t, fire, n++); }, sendAudio() {}, answer() {}, close() {} };
    };
    const bye = (fire: (e: LiveEvent) => void) => fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    const v = { working: true, say() {}, end() {}, stop() {} };
    await runTalkSession(newSession(fakeDesktop([])), scripted((_t, fire) => bye(fire)), fakeEars().ears, { ...fast, voice: v });
    assert.match(texts[0], /I'm listening/);
    assert.ok(!texts.join(" ").includes(STAND_IN_LINE));

    // No voice of her own from the start: the opening is the stand-in line.
    texts.length = 0;
    await runTalkSession(newSession(fakeDesktop([])), scripted((_t, fire) => bye(fire)), fakeEars().ears, fast);
    assert.ok(texts[0].includes(STAND_IN_LINE));
    assert.match(texts[0], /never say you are Tary/);

    // Her voice fails partway through: the stand-in introduces itself once.
    texts.length = 0;
    const failing = { working: true, say() {}, end() {}, stop() {} };
    await runTalkSession(newSession(fakeDesktop([])), scripted((_t, fire, n) => { if (n === 0) failing.working = false; else bye(fire); }), fakeEars().ears, { ...fast, voice: failing });
    assert.match(texts[0], /I'm listening/);
    assert.equal(texts.filter((t) => t.includes(STAND_IN_LINE)).length, 1);
});

test("she is told what she really pressed, and the next picture waits for the screen to stop moving", async () => {
    const log: string[] = [];
    const seen = blank();
    const settled: Array<[number, number]> = [];
    const order: string[] = [];
    const desktop = Object.assign(fakeDesktop(log, () => order.push("click")), {
        async elementAt(x: number, _y: number) { order.push("look"); return x === 100 ? 'Button "Mute"' : ""; },
        async settle(min: number, max: number) { settled.push([min, max]); },
    });
    await runTalkSession(newSession(desktop), model((_s, fire, n) => {
        if (n === 0) fire({ kind: "calls", calls: [call("click", { x: 100, y: 200, intent: "Play" })] });
        else if (n === 1) fire({ kind: "calls", calls: [call("type", { text: "hi" })] });
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, seen), fakeEars().ears, fast);
    assert.deepEqual(order.slice(0, 2), ["look", "click"], "asked before the click");
    assert.match(seen.answers[0][0], /What you pressed: Button "Mute"\. If that is not what you meant/);
    assert.ok(!/What you pressed/.test(seen.answers[1][0]));
    assert.deepEqual(settled, [[40, 350]]);
});

test("she can save a route for the site she is on, even while he has the mouse", async () => {
    const saved: string[] = [];
    const seen = blank();
    await runTalkSession(newSession(fakeDesktop([])), model((_s, fire, n) => {
        if (n === 0) fire({ kind: "calls", calls: [call("remember_route", { tip: "Mute is the M key here." })] });
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, seen), fakeEars().ears, { ...fast, rememberRoute: (t) => { saved.push(t); return "saved for example.com"; } });
    assert.deepEqual(saved, ["Mute is the M key here."]);
    assert.equal(seen.answers[0][0], "saved for example.com");
    assert.ok((talkToolDeclarations(false, false, true) as any[]).some((t) => t.name === "remember_route"));
    assert.ok(!(talkToolDeclarations(false) as any[]).some((t) => t.name === "remember_route"));
});

test("a talk nobody speaks into ends soon; one word from him keeps it open", async () => {
    const alone = await runTalkSession(newSession(fakeDesktop([])), model(() => undefined, blank()), fakeEars().ears, { ...fast, idleMs: 5000, firstWordMs: 60 });
    assert.equal(alone.reason, "idle");
    assert.match(alone.text, /Nobody spoke/);
    const t0 = Date.now();
    await runTalkSession(newSession(fakeDesktop([])), model((_s, fire, n) => { if (n === 0) fire({ kind: "heard", text: "hello" }); }, blank()), fakeEars().ears, { ...fast, idleMs: 900, firstWordMs: 60 });
    assert.ok(Date.now() - t0 >= 850);
});

test("physical takeover never auto-retries; a failed post-resume frame keeps control yielded", async () => {
    const log: string[] = [];
    const seen = blank();
    let physical = true, failFrame = false, resumes = 0;
    const desktop = fakeDesktop(log, () => { if (physical) throw new Error("You moved the mouse or used the keyboard, so I stopped and let you have it."); });
    const originalFrame = desktop.frame!;
    desktop.frame = async () => { if (failFrame) throw new Error("capture failed"); return originalFrame(); };
    const click = () => ({ kind: "calls", calls: [call("click", { x: 7, y: 7, intent: "OK" })] }) as LiveEvent;
    await runTalkSession(newSession(desktop), model((_s, fire, n) => {
        if (n === 0) fire(click());
        else if (n === 1) { assert.equal(resumes, 0); physical = false; failFrame = true; fire({ kind: "heard", text: "go" }); fire(click()); }
        else if (n === 2) { assert.deepEqual(log, []); failFrame = false; fire({ kind: "heard", text: "go again" }); fire(click()); }
        else fire({ kind: "calls", calls: [call("end_session", { reason: "bye" })] });
    }, seen), fakeEars().ears, { ...fast, front: async () => "notepad|Notes", mouseBusy: async () => false, resume: async () => { resumes++; } });
    assert.equal(resumes, 2);
    assert.deepEqual(log, ["click 7,7"]);
    assert.match(seen.answers[0][0], /he took|you moved/i);
    assert.ok(seen.answers[1][0].startsWith(HE_TOOK_OVER));
});
