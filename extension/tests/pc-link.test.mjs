import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../lib/never-act-list.js";
import "../lib/page-safety.js";
import { createPageOps, proof, readLinkKey, sameProof, startPcLink } from "../lib/pc-link.js";

const KEY = "a".repeat(64);
const NONCE = "0123456789abcdef".repeat(2);
const BANK = "https://www.paypal.com/";
const safety = globalThis.TaryPageSafety;
const event = () => ({ addListener() {}, removeListener() {} });
const tick = () => new Promise((r) => setTimeout(r, 30));

function fake({ pendingUrl, url = "https://shop.example/a?token=1", focused = true, page = {}, tabs = [] } = {}) {
  const sent = [];
  const tab = { id: 7, active: true, url, pendingUrl, title: "Shop", status: "complete" };
  return {
    sent,
    tab,
    runtime: { getURL: (p) => p, onStartup: event() },
    windows: { getLastFocused: async () => ({ focused, tabs: [tab, ...tabs] }), onFocusChanged: event() },
    tabs: {
      onCreated: event(), onActivated: event(), onUpdated: event(),
      get: async () => tab,
      update: async (id) => sent.push({ activated: id }),
      create: async (o) => sent.push({ opened: o.url }),
      sendMessage: async (id, msg) => {
        sent.push({ id, ...msg });
        if (page instanceof Error) throw page;
        return page;
      },
    },
    scripting: { executeScript: async () => sent.push({ injected: true }) },
    alarms: { create() {}, onAlarm: event() },
  };
}

test("no key file, or a weak one, means the link never starts", async () => {
  const chrome = fake();
  assert.equal(await readLinkKey(chrome, async () => { throw new Error("no file"); }), null);
  assert.equal(await readLinkKey(chrome, async () => ({ ok: true, json: async () => ({ key: "short", port: 48918 }) })), null);
  let dialled = 0;
  startPcLink(chrome, safety, { fetch: async () => ({ ok: false }), WebSocket: class { constructor() { dialled++; } } });
  await tick();
  assert.equal(dialled, 0);
  assert.match(readFileSync(new URL("../.gitignore", import.meta.url), "utf8"), /^link-key\.json$/m);
});

test("reads only his Chrome window in front, never a never-act site, and no address details", async () => {
  const bank = BANK;
  const chrome = fake({ page: { ok: true, items: [] }, tabs: [{ id: 8, url: bank, title: "Money" }, { id: 9, url: "https://news.example/", title: "News" }] });
  const got = await createPageOps(chrome, safety).list({});
  assert.equal(got.url, "https://shop.example/a");
  assert.deepEqual(got.tabs, [{ id: 9, title: "News" }]);
  assert.equal((await createPageOps(fake({ focused: false }), safety).list({})).error, "not_in_front");
  const denied = fake({ url: bank });
  assert.equal((await createPageOps(denied, safety).list({})).error, "denied_site");
  assert.equal((await createPageOps(denied, safety).use({ tabId: 7, action: "click" })).error, "denied_site");
  assert.equal(denied.sent.length, 0);
});

test("a press for another tab is refused, and a lost reply is never sent twice", async () => {
  const ops = createPageOps(fake(), safety);
  assert.equal((await ops.use({ tabId: 99, action: "click", elementId: "x" })).error, "tab_changed");
  const lost = fake({ page: new Error("The message channel closed before a response was received") });
  assert.equal((await createPageOps(lost, safety).use({ tabId: 7, action: "click", elementId: "x" })).error, "unknown_outcome");
  assert.equal(lost.sent.length, 1);
});

test("a new-tab link opens its tab; a never-act one does not", async () => {
  const ok = fake({ page: { ok: true, newTab: "https://two.example/" } });
  await createPageOps(ok, safety).use({ tabId: 7, action: "click", elementId: "x" });
  assert.ok(ok.sent.some((s) => s.opened === "https://two.example/"));
  const bad = fake({ page: { ok: true, newTab: "https://www.paypal.com/" } });
  await createPageOps(bad, safety).use({ tabId: 7, action: "click", elementId: "x" });
  assert.equal(bad.sent.some((s) => s.opened), false);
});

test("a program on the port that cannot prove the key gets nothing", async () => {
  for (const good of [true, false]) {
    let ws;
    const said = [];
    class Socket {
      readyState = 1;
      constructor() { ws = this; }
      send(s) { said.push(JSON.parse(s)); }
      close() { this.closed = true; }
    }
    const chrome = fake({ page: { ok: true, items: [] } });
    startPcLink(chrome, safety, { knock: async () => ({}), WebSocket: Socket, fetch: async () => ({ ok: true, json: async () => ({ key: KEY, port: 48918 }) }) });
    await tick();
    await ws.onmessage({ data: JSON.stringify({ t: "hello", nonce: NONCE }) });
    assert.equal(said[0].mac, await proof(KEY, `page:${NONCE}:${said[0].nonce}`));
    await ws.onmessage({ data: JSON.stringify({ t: "ok", mac: good ? await proof(KEY, `hands:${said[0].nonce}:${NONCE}`) : "0".repeat(64) }) });
    if (!good) {
      assert.equal(ws.closed, true);
      assert.equal(chrome.sent.length, 0);
      continue;
    }
    await ws.onmessage({ data: JSON.stringify({ id: 1, op: "constructor" }) });
    assert.equal(said.at(-1).error, "unknown_op");
    await ws.onmessage({ data: JSON.stringify({ id: 2, op: "list" }) });
    assert.equal(said.at(-1).ok, true);
  }
});

/** A line to whoever is on the port. say() is what they send; said is what the extension sent them. */
async function dial(opts = {}) {
  let ws;
  const said = [];
  class Socket {
    readyState = 1;
    constructor() { ws = this; }
    send(s) { said.push(JSON.parse(s)); }
    close() { this.closed = true; }
  }
  const chrome = fake({ page: { ok: true, items: [] } });
  startPcLink(chrome, safety, { knock: async () => ({}), WebSocket: Socket, fetch: async () => ({ ok: true, json: async () => ({ key: KEY, port: 48918 }) }), ...opts });
  await tick();
  return { ws, said, chrome, say: (m) => ws.onmessage({ data: typeof m === "string" ? m : JSON.stringify(m) }) };
}

test("malformed nonces and proofs close the line and never throw", async () => {
  for (const nonce of ["", "n", NONCE.toUpperCase(), `${NONCE}0`, `${NONCE}\n`, 5, null, [NONCE], { length: 32 }]) {
    const { ws, said, say } = await dial();
    await say({ t: "hello", nonce });
    assert.equal(ws.closed, true, JSON.stringify(nonce));
    assert.equal(said.length, 0);
  }
  for (const bad of ["", "0", "é".repeat(64), "0".repeat(63), "0".repeat(65), 7, null, true, [], {}, "upper", "newline", "list"]) {
    const { ws, said, say, chrome } = await dial();
    await say({ t: "hello", nonce: NONCE });
    const real = await proof(KEY, `hands:${said[0].nonce}:${NONCE}`);
    await say({ t: "ok", mac: { upper: real.toUpperCase(), newline: `${real}\n`, list: [real] }[bad] ?? bad });
    assert.equal(ws.closed, true, JSON.stringify(bad));
    await say({ id: 1, op: "list" });
    assert.equal(said.length, 1);
    assert.equal(chrome.sent.length, 0);
  }
  for (const raw of ["null", "5", "[]", "not json", '{"t":"ok"}', '{"id":1,"op":"list"}']) {
    const { ws, said, say } = await dial();
    await say(raw);
    assert.equal(ws.closed, true, raw);
    assert.equal(said.length, 0);
  }
  const good = "ab".repeat(32);
  assert.equal(sameProof(good, good), true);
  assert.equal(sameProof(`${good.slice(0, 63)}c`, good), false);
  assert.equal(sameProof(undefined, undefined), false);
});

test("a second hello is refused, and an order sent right behind the proof is not lost", async () => {
  const twice = await dial();
  await Promise.all([twice.say({ t: "hello", nonce: NONCE }), twice.say({ t: "hello", nonce: NONCE })]);
  assert.equal(twice.ws.closed, true);
  const quick = await dial();
  await quick.say({ t: "hello", nonce: NONCE });
  const mac = await proof(KEY, `hands:${quick.said[0].nonce}:${NONCE}`);
  await Promise.all([quick.say({ t: "ok", mac }), quick.say({ id: 3, op: "list" })]);
  assert.equal(quick.said.at(-1).id, 3);
  assert.equal(quick.said.at(-1).ok, true);
});

test("a line that does not prove the key in time is closed; one that did stays", async () => {
  const silent = await dial({ handshakeMs: 60 });
  await silent.say({ t: "hello", nonce: NONCE });
  const proved = await dial({ handshakeMs: 60 });
  await proved.say({ t: "hello", nonce: NONCE });
  await proved.say({ t: "ok", mac: await proof(KEY, `hands:${proved.said[0].nonce}:${NONCE}`) });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(silent.ws.closed, true);
  assert.equal(proved.ws.closed, undefined);
});

test("both the page shown and the page being loaded are judged, for every order", async () => {
  for (const where of [{ url: BANK, pendingUrl: "https://shop.example/" }, { url: "https://shop.example/", pendingUrl: BANK }, { url: BANK }]) {
    const chrome = fake({ ...where, page: { ok: true, items: [] }, tabs: [{ id: 9, url: "https://news.example/", title: "News" }] });
    const ops = createPageOps(chrome, safety);
    assert.deepEqual(await ops.list({}), { ok: false, error: "denied_site" });
    for (const action of ["press", "set_text", "back", "reload"]) assert.equal((await ops.use({ tabId: 7, action, elementId: "x" })).error, "denied_site", action);
    assert.equal((await ops.use({ tabId: 7, action: "tab", toTab: 9 })).error, "denied_site", "not even to leave it for another tab");
    assert.equal((await ops.pressed()).error, "denied_site");
    assert.equal(chrome.sent.length, 0);
  }
  for (const to of [{ url: BANK }, { url: "https://news.example/", pendingUrl: BANK }, { url: BANK, pendingUrl: "https://news.example/" }]) {
    const chrome = fake({ page: { ok: true, items: [] }, tabs: [{ id: 9, title: "News", ...to }] });
    const ops = createPageOps(chrome, safety);
    assert.deepEqual((await ops.list({})).tabs, []);
    assert.equal((await ops.use({ tabId: 7, action: "tab", toTab: 9 })).error, "denied_site");
    assert.equal(chrome.sent.some((s) => s.activated), false);
  }
  const fine = fake({ tabs: [{ id: 9, url: "https://news.example/", title: "News" }] });
  assert.equal((await createPageOps(fine, safety).use({ tabId: 7, action: "tab", toTab: 9 })).ok, true);
});

test("nothing is loaded into a page he moved on to that is not hers", async () => {
  const chrome = fake({ page: new Error("Could not establish connection. Receiving end does not exist.") });
  chrome.tabs.get = async () => ({ ...chrome.tab, url: BANK });
  assert.equal((await createPageOps(chrome, safety).list({})).error, "denied_site");
  assert.equal(chrome.sent.some((s) => s.injected), false);
});

test("when she is not listening, no WebSocket is opened, so Chrome logs no error", async () => {
  let dialled = 0;
  startPcLink(fake(), safety, { knock: async () => { throw new Error("refused"); }, WebSocket: class { constructor() { dialled++; } }, fetch: async () => ({ ok: true, json: async () => ({ key: KEY, port: 48918 }) }) });
  await tick();
  assert.equal(dialled, 0);
});
