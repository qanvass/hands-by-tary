import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { openPageLink, pageLines, proof, readPageLinkKey, withPageLink, type PageLink, type PageList } from "./page_link.js";

const KEY = "k".repeat(40);
const ORIGIN = "chrome-extension://legeclfodcdcoamogcnfdgnfjhgdkfdo";
const PAGE: PageList = {
    ok: true,
    tabId: 7,
    url: "https://shop.example/",
    items: [
        { id: "a", kind: "button", name: "Play", at: [50, 90] },
        { id: "b", kind: "button", name: "Delete file", at: [5, 5] },
        { id: "", kind: "field", name: "Secret box", at: [5, 5] },
    ],
    tabs: [{ id: 9, title: "Sign in to mail" }],
};

function rig(answers: Partial<Record<string, any>> = {}) {
    const asked: any[] = [];
    const state = { front: "chrome|Shop", busy: false, esc: false, connected: true };
    const link: PageLink = {
        get connected() {
            return state.connected;
        },
        async ask(op, args) {
            asked.push({ op, ...args });
            return answers[op] ?? (op === "list" ? PAGE : { ok: true, changed: true, what: 'button "Play"' });
        },
        close() {},
    };
    const desktop: any = {
        foreground: async () => state.front,
        stopped: async () => state.esc,
        mouseBusy: async () => state.busy,
        typeText: async () => undefined,
        elements: async () => "windows list",
        useControl: async () => "windows press",
        elementAt: async () => "windows element",
        pause: async () => undefined,
    };
    return { d: withPageLink(desktop, link), asked, state };
}

test("in Chrome the list and the press go through the page", async () => {
    const { d, asked } = rig();
    const text = await d.elements();
    assert.match(text, /^page: https:\/\/shop\.example\/$/m);
    assert.match(text, /^\[0\] button "Play" \(bottom centre of the page\)$/m);
    assert.match(await d.useControl!(0, "click", "", "Play"), /the page reacted/);
    assert.deepEqual(asked.at(-1), { op: "use", tabId: 7, elementId: "a", action: "click", toTab: undefined, text: "" });
    assert.equal(await d.elementAt!(1, 1), "", "the old Windows list must not name a click on the page");
    assert.equal(await d.pressed!(), "button 'Play'");
});

test("another app, or no extension, works exactly as before", async () => {
    const { d, state } = rig();
    state.front = "steam|Steam";
    assert.equal(await d.elements(), "windows list");
    assert.equal(await d.useControl!(0, "click", "", ""), "windows press");
    assert.equal(await d.elementAt!(1, 1), "windows element");
    state.front = "chrome|Shop";
    state.connected = false;
    assert.equal(await d.elements(), "windows list");
    const denied = rig({ list: { ok: false, error: "denied_site" } });
    assert.match(await denied.d.elements(), /his alone/, "a bank page never falls back to Windows' list of it");
    await assert.rejects(denied.d.useControl!(0, "click", "", ""), /leave it to him/);
    await assert.rejects(denied.d.typeText("x", false), /leave it to him/);
});

test("risky names, his password fields, his Escape and his mouse all stop a page press", async () => {
    const { d, asked, state } = rig();
    await d.elements();
    const before = asked.length;
    await assert.rejects(d.useControl!(1, "click", "", ""), /press himself/);
    await assert.rejects(d.useControl!(2, "set_text", "x", ""), /his to type/);
    await assert.rejects(d.useControl!(0, "click", "", "Pause"), /look at the new list/);
    state.busy = true;
    await assert.rejects(d.useControl!(0, "click", "", ""), /^Error: You moved the mouse/);
    state.busy = false;
    state.esc = true;
    await assert.rejects(d.useControl!(0, "click", "", ""), /^Error: You pressed Escape twice/);
    state.esc = false;
    state.front = "code|x";
    await assert.rejects(d.useControl!(0, "click", "", ""), /in front now/);
    assert.equal(asked.length, before, "nothing reached the page");
});

test("a tab is switched by number even when its title sounds risky", async () => {
    const { d, asked } = rig();
    await d.elements();
    assert.match(await d.useControl!(5, "click", "", "Sign in to mail"), /switched to the tab/);
    assert.equal(asked.at(-1).toTab, 9);
});

test("a press with no answer is told as sent, not as not done; a page refusal is told as not run", async () => {
    const lost = rig({ use: { ok: false, error: "timeout" } });
    await lost.d.elements();
    assert.match(await lost.d.useControl!(0, "click", "", ""), /^sent the press/);
    const held = rig({ use: { ok: false, error: "needs_him" } });
    await held.d.elements();
    await assert.rejects(held.d.useControl!(0, "click", "", ""), /press himself/);
});

test("a page with no controls says so, so she goes to keys or eye", () => {
    assert.match(pageLines({ ok: true, tabId: 1, url: "https://x.y/", items: [] }).text, /page controls: none/);
});

test("the link is off without a key file", () => {
    assert.equal(readPageLinkKey(undefined), null);
    assert.equal(readPageLinkKey("Z:/nowhere/link-key.json"), null);
});

const dial = (port: number, origin: string, key: string) =>
    new Promise<string>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/tary-page-link`, { origin });
        ws.on("error", () => resolve("refused"));
        ws.on("close", () => resolve("dropped"));
        ws.on("message", (raw) => {
            const m = JSON.parse(String(raw));
            if (m.t === "hello") return ws.send(JSON.stringify({ t: "hello", nonce: "ab".repeat(16), mac: proof(key, `page:${m.nonce}:${"ab".repeat(16)}`) }));
            if (m.t === "ok") return resolve("accepted");
            if (m.op) ws.send(JSON.stringify({ id: m.id, ok: true, what: m.op }));
        });
    });

test("only a browser extension holding the key is let in", async () => {
    const link = await openPageLink({ key: KEY, port: 0 });
    try {
        assert.equal(await dial(link.port, "https://evil.example", KEY), "refused");
        assert.equal(await dial(link.port, ORIGIN, "w".repeat(40)), "dropped");
        assert.equal(link.connected, false);
        assert.deepEqual(await link.ask("list", {}, 100), { ok: false, error: "disconnected" });
        assert.equal(await dial(link.port, ORIGIN, KEY), "accepted");
        assert.equal((await link.ask("pressed", {}, 1000)).what, "pressed");
    } finally {
        link.close();
    }
});

test("a busy port turns the link off instead of stopping her", async () => {
    const one = await openPageLink({ key: KEY, port: 0 });
    const two = await openPageLink({ key: KEY, port: one.port });
    assert.equal(two.connected, false);
    two.close();
    one.close();
});

test("whoever comes second to the port gets it when the first one is done", async () => {
    const one = await openPageLink({ key: KEY, port: 0 });
    const port = one.port;
    const two = await openPageLink({ key: KEY, port }, () => undefined, { retryMs: 30 });
    one.close();
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(await dial(port, ORIGIN, KEY), "accepted");
    assert.equal(two.connected, true);
    two.close();
});
