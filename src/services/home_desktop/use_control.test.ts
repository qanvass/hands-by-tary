import { test } from "node:test";
import assert from "node:assert/strict";
import { performCall, useControlsEnabled, type CloudDesktop } from "../cloud_computer/desktop.js";
import { safetyOf } from "../cloud_computer/policy.js";
import { typingRefusal, describeCall } from "./agent.js";
import { handsErrorWords } from "./windows_desktop.js";

function fakeDesktop(withControls: boolean, seen: any[] = []): CloudDesktop {
    const noop = async () => undefined;
    const d: any = {
        id: "t", liveUrl: "", width: 1000, height: 1000,
        click: noop, doubleClick: noop, move: noop, drag: noop, mouseDown: noop, mouseUp: noop,
        typeText: noop, press: noop, scroll: noop, wait: noop, pause: noop,
        screenshot: async () => new Uint8Array([1]),
    };
    if (withControls) d.useControl = async (...a: any[]) => { seen.push(a); return "toggled, now OFF"; };
    return d;
}

test("use_control is off unless HOME_HANDS_USE_CONTROLS=1", () => {
    assert.equal(useControlsEnabled({}), false);
    assert.equal(useControlsEnabled({ HOME_HANDS_USE_CONTROLS: "1" }), true);
});

test("use_control runs through the desktop and reports what happened", async () => {
    const seen: any[] = [];
    const note = await performCall(fakeDesktop(true, seen), { name: "use_control", args: { index: 3, name: "Run at startup", action: "toggle" } });
    assert.equal(note, "control [3] toggled, now OFF");
    assert.deepEqual(seen[0], [3, "toggle", "", "Run at startup"]);
});

test("use_control refuses bad input and desktops without controls", async () => {
    assert.match(await performCall(fakeDesktop(false), { name: "use_control", args: { index: 1, name: "x" } }), /^not run/);
    assert.match(await performCall(fakeDesktop(true), { name: "use_control", args: { name: "x" } }), /^not run/);
    assert.match(await performCall(fakeDesktop(true), { name: "use_control", args: { index: 1, action: "delete" } }), /^not run/);
});

test("pressing a risky control by number still stops for his OK", () => {
    assert.equal(safetyOf({ index: 4, name: "Send", action: "click" }, "use_control").decision, "confirm");
    assert.equal(safetyOf({ index: 4, name: "Delete account" }, "use_control").decision, "confirm");
    assert.equal(safetyOf({ index: 4, name: "Interface" }, "use_control").decision, "allow");
});

test("set_text through a control obeys the typing guard; a plain press does not type", () => {
    const setText = { name: "use_control", args: { index: 0, name: "Message", action: "set_text", text: "hi" } };
    assert.match(String(typingRefusal("claude|Claude", setText)), /never type/);
    assert.equal(typingRefusal("claude|Claude", { name: "use_control", args: { index: 0, name: "OK" } }), null);
    assert.equal(typingRefusal("SystemSettings|Settings", setText), null);
});

test("Escape-twice stop reads plainly and logs readably", () => {
    assert.match(handsErrorWords("owner_stopped"), /Escape twice/);
    assert.equal(describeCall({ name: "use_control", args: { index: 2, name: "Save", action: "click" } }), 'control [2] click');
});
