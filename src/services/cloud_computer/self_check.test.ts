import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { imageMime, pruneOldScreens, SELF_CHECK } from "./gemini_eyes.js";
import { noteWithChange } from "./loop.js";

describe("self-check after each step", () => {
    it("says plainly when a click changed nothing", () => {
        const a = new Uint8Array([1, 2, 3]);
        assert.match(noteWithChange("click", "clicked", a, new Uint8Array([1, 2, 3])), /looked exactly the same/);
        assert.equal(noteWithChange("click", "clicked", a, new Uint8Array([1, 2, 4])), "clicked");
        assert.equal(noteWithChange("wait", "waited", a, a), "waited", "waiting is allowed to change nothing");
    });

    it("tells her to undo a wrong step and not loop on it", () => {
        assert.match(SELF_CHECK, /undo/i);
        assert.match(SELF_CHECK, /more than twice/);
    });
});

describe("fast eyes", () => {
    it("knows JPEG from PNG", () => {
        assert.equal(imageMime(new Uint8Array([0xff, 0xd8, 0xff])), "image/jpeg");
        assert.equal(imageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), "image/png");
    });

    it("keeps only the newest screens in her task memory, and every word", () => {
        const img = { inlineData: { mimeType: "image/jpeg", data: "x" } };
        const fr = (id: string) => ({ functionResponse: { id, name: "click", response: { output: "clicked" }, parts: [img] } });
        const contents: any[] = [{ role: "user", parts: [{ text: "goal" }, img] }];
        for (let i = 0; i < 5; i++) {
            contents.push({ role: "model", parts: [{ functionCall: { name: "click" } }] });
            contents.push({ role: "user", parts: [fr(String(i))] });
        }
        const dropped = pruneOldScreens(contents, 3);
        assert.equal(dropped, 2, "two old step pictures dropped");
        assert.deepEqual(contents[0].parts, [{ text: "goal" }], "the first picture went, the goal stayed");
        const withImages = contents.filter((t) => t.role === "user" && t.parts.some((p: any) => p.inlineData || p.functionResponse?.parts));
        assert.equal(withImages.length, 3);
        assert.equal(contents[2].parts[0].functionResponse.response.output, "clicked", "the step's words stay");
    });
});

import { runComputerLoop } from "./loop.js";
import type { CloudDesktop, ComputerCall, ComputerEyes } from "./desktop.js";

function desk(opts: { frozen?: boolean } = {}): CloudDesktop & { log: string[] } {
    let n = 0;
    const log: string[] = [];
    const d: any = {
        id: "d", liveUrl: "", width: 1000, height: 1000, log,
        click: async () => void log.push("click"), doubleClick: async () => void log.push("double"),
        move: async () => undefined, drag: async () => undefined, mouseDown: async () => undefined, mouseUp: async () => undefined,
        typeText: async () => void log.push("type"), press: async () => void log.push("key"),
        scroll: async () => undefined, wait: async () => undefined, pause: async () => undefined,
        screenshot: async () => new Uint8Array([opts.frozen ? 7 : ++n % 250]),
    };
    return d;
}
function script(turns: Array<{ text?: string; calls?: ComputerCall[] }>, seen: any[] = []): ComputerEyes {
    let i = 0;
    return { async decide(input) { seen.push(input); const t = turns[Math.min(i++, turns.length - 1)]; return { text: t.text || "", calls: t.calls || [] }; } };
}
const base = { goal: "g", pending: null, pendingWhy: "", steps: 0, lastText: "" };

describe("she does not act blind or claim done on trust", () => {
    it("a click that changed nothing stops the rest of the batch (no blind typing or Enter)", async () => {
        const d = desk({ frozen: true });
        const seen: any[] = [];
        const eyes = script([
            { calls: [{ id: "1", name: "click", args: { x: 1, y: 1 } }, { id: "2", name: "type", args: { text: "secret", press_enter: true } }] },
            { text: "DONE: it worked" },
        ], seen);
        await runComputerLoop({ ...base, desktop: d, eyes }, { maxSteps: 5 });
        assert.deepEqual(d.log, ["click"], "the typing did not run");
        const notes = seen[1].replies.map((r: any) => r.note);
        assert.match(notes[1], /^not run/);
    });

    it("the third identical try is refused", async () => {
        const d = desk();
        const same = { id: "x", name: "click", args: { x: 5, y: 5 } };
        const eyes = script([{ calls: [same] }, { calls: [same] }, { calls: [same] }, { text: "DONE: ok" }]);
        await runComputerLoop({ ...base, desktop: d, eyes }, { maxSteps: 10 });
        assert.equal(d.log.length, 2);
    });

    it("her final check can send her back to work", async () => {
        const d = desk();
        const eyes = script([{ text: "All done." }, { calls: [{ id: "k", name: "press_key", args: { key: "enter" } }] }, { text: "ok" }, { text: "DONE: the dialog closed." }]);
        const r = await runComputerLoop({ ...base, desktop: d, eyes }, { maxSteps: 5 });
        assert.deepEqual(d.log, ["key"], "the check found it unfinished and she kept going");
        assert.equal(r.status, "done");
    });

    it("NOT DONE and an empty answer are never reported as done", async () => {
        const r1 = await runComputerLoop({ ...base, desktop: desk(), eyes: script([{ text: "Finished" }, { text: "NOT DONE: the file is not saved" }]) }, { maxSteps: 3 });
        assert.equal(r1.status, "error");
        assert.match(r1.text, /It is not done: the file is not saved/);
        const r2 = await runComputerLoop({ ...base, desktop: desk(), eyes: script([{ text: "" }, { text: "" }]) }, { maxSteps: 3 });
        assert.equal(r2.status, "incomplete");
        assert.match(r2.text, /Do not say it is done/);
    });

    it("a final look with no clear answer is not confirmed, never done", async () => {
        // She says finished; the fresh look answers with something that is neither DONE: nor NOT DONE:.
        const vague = await runComputerLoop({ ...base, desktop: desk(), eyes: script([{ text: "Finished, the setting is off." }, { text: "Looks fine to me." }]) }, { maxSteps: 3 });
        assert.equal(vague.status, "incomplete");
        assert.match(vague.text, /could not confirm/i);
        assert.match(vague.text, /Do not say it is done/);
        // "DONE:" with nothing observed after it is not evidence either.
        const bare = await runComputerLoop({ ...base, desktop: desk(), eyes: script([{ text: "done" }, { text: "DONE:" }]) }, { maxSteps: 3 });
        assert.equal(bare.status, "incomplete");
    });

    it("running out of steps is not finished", async () => {
        const d = desk();
        const eyes = script([{ calls: [{ id: "k", name: "press_key", args: { key: "tab" } }] }]);
        const r = await runComputerLoop({ ...base, desktop: d, eyes }, { maxSteps: 2 });
        assert.equal(r.status, "incomplete");
        assert.match(r.text, /It is not finished/);
        assert.match(r.text, /Do not say it is done/);
    });

    it("work done after a first check gets its own fresh look", async () => {
        const seen: any[] = [];
        // finished -> check sends her back -> she acts -> says finished again -> that claim is checked too.
        const eyes = script([{ text: "All done." }, { calls: [{ id: "k", name: "press_key", args: { key: "enter" } }] }, { text: "Now it is done." }, { text: "Not sure." }], seen);
        const r = await runComputerLoop({ ...base, desktop: desk(), eyes }, { maxSteps: 5 });
        assert.equal(seen.filter((i) => i.check).length, 2, "two final looks");
        assert.equal(r.status, "incomplete");
    });

    it("DONE: is stripped from what she says", async () => {
        const r = await runComputerLoop({ ...base, desktop: desk(), eyes: script([{ text: "done" }, { text: "DONE: Notepad shows the saved file." }]) }, { maxSteps: 3 });
        assert.equal(r.text, "Notepad shows the saved file.");
    });
});

import { performCall } from "./desktop.js";
import { safetyOf } from "./policy.js";

describe("review fixes", () => {
    it("never clicks at an invented 0,0", async () => {
        const d = desk();
        assert.match(await performCall(d, { name: "click", args: {} }), /^not run/);
        assert.match(await performCall(d, { name: "double_click", args: { x: 5 } }), /^not run/);
        assert.deepEqual(d.log, []);
    });

    it("keyboard send and delete need his OK", () => {
        assert.equal(safetyOf({ key: "Delete" }, "press_key").decision, "confirm");
        assert.equal(safetyOf({ keys: ["shift", "delete"] }, "hotkey").decision, "confirm");
        assert.equal(safetyOf({ keys: ["control", "enter"] }, "hotkey").decision, "confirm");
        assert.equal(safetyOf({ key: "enter" }, "press_key").decision, "allow");
        assert.equal(safetyOf({ key: "backspace" }, "press_key").decision, "allow");
    });

    it("continue after his yes looks again if the screen moved on", async () => {
        const d = desk();
        const seen: any[] = [];
        const session: any = { ...base, desktop: d, eyes: script([{ text: "DONE: ok" }], seen), pending: { id: "p", name: "click", args: { x: 1, y: 1 } }, pendingShot: new Uint8Array([200]) };
        await runComputerLoop(session, { maxSteps: 3, resumePending: true });
        assert.deepEqual(d.log, [], "the old click was not replayed");
        assert.match(seen[0].replies[0].note, /screen changed since you stopped/);
    });

    it("a second click planned on the old picture waits for a fresh look", async () => {
        const d = desk();
        const eyes = script([
            { calls: [{ id: "1", name: "click", args: { x: 1, y: 1 } }, { id: "2", name: "click", args: { x: 9, y: 9 } }] },
            { text: "DONE: ok" },
        ]);
        await runComputerLoop({ ...base, desktop: d, eyes }, { maxSteps: 5 });
        assert.deepEqual(d.log, ["click"]);
    });

    it("his PC's stops read in plain words", async () => {
        const d: any = desk();
        d.click = async () => { throw new Error("You moved the mouse, so I stopped and let you have it."); };
        const r = await runComputerLoop({ ...base, desktop: d, placeName: "Your PC", eyes: script([{ calls: [{ id: "1", name: "click", args: { x: 1, y: 1 } }] }]) } as any, { maxSteps: 3 });
        assert.equal(r.text, "You moved the mouse, so I stopped and let you have it.");
    });
});
