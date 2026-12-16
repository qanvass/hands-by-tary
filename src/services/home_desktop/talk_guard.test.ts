import test from "node:test";
import assert from "node:assert/strict";
import type { ComputerCall } from "../cloud_computer/desktop.js";
import { talkRefusal } from "./agent.js";
import { createTaryVoice } from "./voice.js";
import { webAddress } from "./windows_desktop.js";

const call = (name: string, args: Record<string, unknown> = {}): ComputerCall => ({ id: name, name, args });
const CLAUDE = "claude|Claude";
const EDGE = "msedge|New tab - Personal - Microsoft Edge";

test("what once went wrong is now refused: Close buttons, and clicks inside his Claude window", () => {
    assert.match(talkRefusal(call("use_control", { index: 0, name: "Close", action: "click" }), EDGE, "", "go to my website")!, /close or minimize/);
    assert.match(talkRefusal(call("click", { x: 990, y: 5 }), EDGE, "close|msedge|New tab", "go to my website")!, /close or minimize/);
    assert.match(talkRefusal(call("hotkey", { keys: ["alt", "F4"] }), EDGE, "", "go to my website")!, /close or minimize/);
    assert.match(talkRefusal(call("click", { x: 470, y: 56 }), CLAUDE, "|claude|Claude", "go to my website")!, /a window the owner is working in/);
    assert.match(talkRefusal(call("use_control", { index: 3, name: "New", action: "click" }), CLAUDE, "", "go to my website")!, /a window the owner is working in/);
});

test("she may type a web address in a browser in talk mode, but never in his work windows", () => {
    assert.equal(talkRefusal(call("type", { text: "example.org" }), EDGE, "", ""), null);
    assert.equal(talkRefusal(call("use_control", { index: 5, name: "Address and search bar", action: "set_text", text: "x.com" }), EDGE, "", ""), null);
    assert.match(talkRefusal(call("type", { text: "hello" }), CLAUDE, "", "type in claude")!, /never type/);
});

test("ordinary clicks are free, and a window he names out loud is allowed", () => {
    assert.equal(talkRefusal(call("click", { x: 300, y: 300 }), EDGE, "|msedge|Home", ""), null);
    assert.equal(talkRefusal(call("click", { x: 300, y: 300 }), "explorer|", "|explorer|", ""), null);
    assert.equal(talkRefusal(call("click", { x: 300, y: 300 }), CLAUDE, "|claude|Claude", "click the new chat button in Claude"), null);
    assert.equal(talkRefusal(call("click", { x: 300, y: 300 }), "Code|app.ts", "|Code|app.ts - Visual Studio Code", "open the file in my editor"), null);
    assert.equal(talkRefusal(call("use_control", { index: 0, name: "Close", action: "click" }), EDGE, "", "okay close that window"), null);
    assert.equal(talkRefusal(call("open_url", { url: "https://example.com" }), CLAUDE, "", ""), null);
});

test("only real web addresses are opened", () => {
    assert.equal(webAddress("example.org"), "https://example.org/");
    assert.equal(webAddress("https://example.com/a?b=1"), "https://example.com/a?b=1");
    for (const bad of ["", "file:///C:/x", "javascript:alert(1)", "shell:startup", "two words.com", "C:\\Windows\\notepad.exe", "ms-settings:privacy"]) assert.equal(webAddress(bad), "", bad);
});

const pcmStream = (chunks: number[][]) => ({ ok: true, status: 200, body: new ReadableStream({ start(c) { for (const k of chunks) c.enqueue(new Uint8Array(k)); c.close(); } }) }) as any;

test("her voice speaks sentence by sentence, in order, and never plays half a sample", async () => {
    const asked: string[] = [];
    const played: number[] = [];
    const voice = createTaryVoice({
        apiKey: "k", voiceId: "v", play: (p) => played.push(p.length),
        fetchImpl: (async (_u: any, init: any) => { asked.push(JSON.parse(init.body).text); return pcmStream([[1, 2, 3], [4, 5, 6]]); }) as any,
    });
    voice.say("On it. Opening ");
    voice.say("your site");
    voice.end();
    await new Promise((r) => setTimeout(r, 40));
    assert.deepEqual(asked, ["On it.", "Opening your site"]);
    assert.ok(played.length >= 2 && played.every((n) => n % 2 === 0));
    assert.equal(played.reduce((a, b) => a + b, 0), 12);
    assert.equal(voice.working, true);
});

test("when ElevenLabs fails she falls back, and stop drops what was queued", async () => {
    const lines: string[] = [];
    const down = createTaryVoice({ apiKey: "k", voiceId: "v", play: () => undefined, log: (l) => lines.push(l), fetchImpl: (async () => ({ ok: false, status: 401 })) as any });
    down.say("Hello there.");
    down.end();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(down.working, false);
    assert.match(lines[0], /401/);

    let calls = 0;
    const v = createTaryVoice({ apiKey: "k", voiceId: "v", play: () => undefined, fetchImpl: (async () => { calls += 1; return pcmStream([[1, 2]]); }) as any });
    v.say("One. Two. Three. ");
    v.stop();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(calls <= 1, `spoke ${calls} after stop`);
});
