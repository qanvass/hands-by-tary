/** Her hands on a page: the real content.js, run against the small page in fake-page.mjs. */
import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./fake-page.mjs";

const BOX = [100, 100, 200, 40];
const cover = (p) => p.document.body.appendChild(p.h("div", { id: "popup", box: [0, 0, 1000, 800] }, "Cookies"));
const page = (build, url) => openPage({ url, build });
/** Names, in the page's words, of everything that changed the page or moved the keyboard. */
const touched = (p) => p.did.filter((d) => !d.startsWith("scroll"));

test("a covered field is refused before focus, selection, writing or events", async () => {
  for (const [make, action] of [
    [(h) => h("input", { id: "notes", "aria-label": "Notes", box: BOX }), "set_text"],
    [(h) => h("textarea", { id: "notes", "aria-label": "Notes", box: BOX }), "set_text"],
    [(h) => h("div", { id: "notes", contenteditable: "true", "aria-label": "Notes", box: BOX }), "set_text"],
    [(h) => h("input", { id: "notes", type: "range", "aria-label": "Notes", box: BOX }), "press"],
    [(h) => h("button", { id: "notes", type: "button", box: BOX }, "Notes"), "press"],
  ]) {
    const p = page((h, body) => body.appendChild(make(h)));
    const id = await p.idOf("Notes");
    assert.ok(id);
    cover(p);
    assert.deepEqual(await p.use(id, action, "hello"), { ok: false, error: "covered" });
    assert.deepEqual(touched(p), []);
  }
});

test("a spot where the page says nothing is there counts as covered", async () => {
  const p = page((h, body) => body.appendChild(h("input", { id: "notes", "aria-label": "Notes", box: BOX })));
  const id = await p.idOf("Notes");
  p.document.elementFromPoint = () => null;
  assert.equal((await p.use(id, "set_text", "hello")).error, "covered");
  assert.deepEqual(touched(p), []);
});

test("an uncovered field and editor take the whole text", async () => {
  for (const make of [
    (h) => h("input", { id: "notes", "aria-label": "Notes", box: BOX }),
    (h) => h("div", { id: "notes", contenteditable: "true", "aria-label": "Notes", box: BOX }, "old words"),
  ]) {
    const p = page((h, body) => body.appendChild(make(h)));
    const res = await p.use(await p.idOf("Notes"), "set_text", "hello there");
    assert.equal(res.ok, true);
    assert.equal(p.find("notes").value ?? p.find("notes").textContent, "hello there");
  }
});

test("something that opens when the field is scrolled to or focused stops the writing", async () => {
  for (const [on, box] of [["focus", BOX], ["scroll", [100, 2000, 200, 40]]]) {
    for (const attrs of [{}, { contenteditable: "true" }]) {
      const p = page((h, body) => body.appendChild(h(attrs.contenteditable ? "div" : "input", { id: "notes", "aria-label": "Notes", box, ...attrs })));
      const id = await p.idOf("Notes");
      p.find("notes").on[on] = () => { p.find("notes").box = BOX; cover(p); };
      assert.equal((await p.use(id, "set_text", "hello")).error, "covered", on);
      assert.equal(p.did.some((d) => /^(write|select|insertText|delete|input|change)/.test(d)), false, p.did.join());
    }
  }
});

test("a field that turns into a code box when focused is not written", async () => {
  const p = page((h, body) => { body.appendChild(h("label", { id: "words", for: "notes" }, "Notes")); body.appendChild(h("input", { id: "notes", box: BOX })); });
  const id = await p.idOf("Notes");
  p.find("notes").on.focus = () => { p.find("words").textContent = "Verification code"; };
  assert.equal((await p.use(id, "set_text", "hello")).ok, false);
  assert.equal(p.find("notes").value, "");
});

test("the keyboard moving away between selecting and typing stops the typing", async () => {
  for (const on of ["focus", "select"]) {
    const p = page((h, body) => { body.appendChild(h("div", { id: "notes", contenteditable: "true", "aria-label": "Notes", box: BOX })); body.appendChild(h("input", { id: "other", "aria-label": "Other", box: [100, 300, 200, 40] })); });
    const id = await p.idOf("Notes");
    p.find("notes").on[on] = () => p.find("other").focus();
    assert.equal((await p.use(id, "set_text", "hello")).error, "focus_moved", on);
    assert.equal(p.did.some((d) => d.startsWith("insertText")), false);
  }
});

test("a code box named only by its label is his to type, in the list and again at the write", async () => {
  const named = [
    (h, body) => { body.appendChild(h("label", { for: "x" }, "Verification code")); body.appendChild(h("input", { id: "x", box: BOX })); },
    (h, body) => body.appendChild(h("label", {}, "Verification code", h("input", { id: "x", box: BOX }))),
    (h, body) => { body.appendChild(h("span", { id: "q" }, "Verification code")); body.appendChild(h("input", { id: "x", "aria-labelledby": "q", box: BOX })); },
    (h, body) => { body.appendChild(h("span", { id: "q" }, "Verification code")); body.appendChild(h("div", { id: "x", contenteditable: "true", "aria-labelledby": "q", box: BOX })); },
  ];
  for (const build of named) {
    const item = (await page(build).list()).find((i) => i.name === "Verification code");
    assert.equal(item.id, "");
    assert.match(item.state, /he types this himself/);
  }
  // It was "Notes" in the list, and the page renamed it since.
  const p = page((h, body) => { body.appendChild(h("label", { id: "words", for: "x" }, "Notes")); body.appendChild(h("input", { id: "x", box: BOX })); });
  const id = await p.idOf("Notes");
  p.find("words").textContent = "Verification code";
  assert.equal((await p.use(id, "set_text", "1234")).ok, false);
  assert.deepEqual(touched(p), []);
});

test("what is typed in a field is never used as its name", async () => {
  const p = page((h, body) => {
    const l = body.appendChild(h("label", { for: "a" }, "Notes"));
    assert.ok(l);
    const a = body.appendChild(h("input", { id: "a", box: BOX }));
    a.typed = "my password is in here";
    body.appendChild(h("div", { id: "b", contenteditable: "true", "aria-label": "Message", box: [100, 200, 200, 40] }, "send the token"));
  });
  const items = await p.list();
  assert.equal(JSON.stringify(items).includes("password"), false);
  assert.equal(JSON.stringify(items).includes("token"), false);
  assert.ok(items.every((i) => i.id), "his words did not turn the fields into secret ones");
});

test("a Go button that submits a form is his; a real search is hers", async () => {
  const press = async (form, inputAttrs, label = "Go", button = {}) => {
    const p = page((h, body) => body.appendChild(h("form", form, h("input", { id: "f", "aria-label": "Field", box: BOX, ...inputAttrs }), h("button", { id: "go", box: [400, 100, 60, 40], ...button }, label))));
    const res = await p.use(await p.idOf(label), "press");
    assert.equal(p.did.includes("click go"), res.ok);
    return res.ok || res.error;
  };
  assert.equal(await press({ action: "/transfer", method: "post" }, {}), "needs_him");
  assert.equal(await press({ action: "/next" }, {}), "needs_him");
  assert.equal(await press({ action: "/next" }, {}, "Search"), "needs_him", "a word on the button proves nothing");
  assert.equal(await press({ action: "/next" }, {}, "Filter", { "aria-haspopup": "true" }), "needs_him");
  assert.equal(await press({ action: "/s", method: "post" }, { type: "search" }), "needs_him");
  assert.equal(await press({ action: "/s" }, { type: "search" }, "Go", { formmethod: "post" }), "needs_him");
  assert.equal(await press({ action: "/s" }, { type: "search" }, "Delete"), "needs_him");
  assert.equal(await press({ action: "/s" }, { type: "search" }), true);
  assert.equal(await press({ action: "/s", method: "GET" }, { type: "search" }, "Search"), true);
  const site = { "aria-label": "Search this site" };
  assert.equal(await press({ action: "/s", role: "search" }, site), true);
  assert.equal(await press({ action: "/s" }, site), "needs_him", "a field that says search, outside a search landmark");
  assert.equal(await press({ action: "/s", role: "search" }, {}), "needs_him", "a landmark with no search field");
  assert.equal(await press({ action: "/s", role: "search", method: "post" }, site), "needs_him");
  assert.equal(await press({ action: "/s", role: "search" }, site, "Go", { formmethod: "post" }), "needs_him");
});

test("a search landmark alone does not let a POST form with no search field be submitted", async () => {
  const p = page((h, body) => body.appendChild(h("form", { role: "search", action: "/transfer", method: "post" }, h("input", { "aria-label": "Amount", box: BOX }), h("button", { id: "go", type: "submit", box: [400, 100, 60, 40] }, "Go"))));
  assert.deepEqual(await p.use(await p.idOf("Go"), "press"), { ok: false, error: "needs_him" });
  assert.deepEqual(touched(p), []);
});

test("a submit button in a search landmark with no form is hers only when its own name says search", async () => {
  for (const [label, want] of [["Search", true], ["Go", "needs_him"]]) {
    const p = page((h, body) => body.appendChild(h("div", { role: "search" }, h("button", { id: "b", type: "submit", box: BOX }, label))));
    const res = await p.use(await p.idOf(label), "press");
    assert.equal(res.ok || res.error, want);
    assert.equal(p.did.includes("click b"), res.ok);
  }
});

test("an ID given out under an earlier name stays dead after the page is listed again", async () => {
  const p = page((h, body) => body.appendChild(h("button", { id: "b", type: "button", box: BOX }, "More")));
  const old = await p.idOf("More");
  p.find("b").textContent = "Less";
  const now = await p.idOf("Less");
  assert.notEqual(now, old);
  assert.deepEqual(await p.use(old, "press"), { ok: false, error: "stale_target" });
  assert.deepEqual(touched(p), []);
  assert.equal((await p.use(now, "press")).ok, true);
});

test("a plain field whose focus handler moves the keyboard to another field is not written", async () => {
  for (const tag of ["input", "textarea"]) {
    const p = page((h, body) => { body.appendChild(h(tag, { id: "notes", "aria-label": "Notes", box: BOX })); body.appendChild(h("input", { id: "other", "aria-label": "Other", box: [100, 300, 200, 40] })); });
    const id = await p.idOf("Notes");
    p.find("notes").on.focus = () => p.find("other").focus();
    assert.equal((await p.use(id, "set_text", "hello")).error, "focus_moved", tag);
    assert.equal(p.find("notes").value, "");
    assert.deepEqual(touched(p), ["focus notes", "focus other"]);
  }
});

test("a dropdown that has the keyboard still takes a choice", async () => {
  const p = page((h, body) => body.appendChild(h("select", { id: "s", "aria-label": "Size", box: BOX }, h("option", {}, "Small"), h("option", {}, "Large"))));
  assert.equal((await p.use(await p.idOf("Size"), "set_text", "Large")).ok, true);
  assert.equal(p.find("s").value, "Large");
});

test("a button whose outside label, role, form or form address changed is not the one she was shown", async () => {
  const changes = {
    label: (p) => { p.find("words").textContent = "Delete everything"; },
    "what labels it": (p) => p.find("b").setAttribute("aria-labelledby", "other"),
    role: (p) => p.find("b").setAttribute("role", "switch"),
    "form address": (p) => p.find("form").setAttribute("action", "/pay"),
    "its own address": (p) => p.find("b").setAttribute("formaction", "/pay"),
    form: (p) => { const b = p.find("b"); b.remove(); p.document.body.appendChild(p.h("form", { action: "/a" })).appendChild(b); },
  };
  for (const [what, change] of Object.entries(changes)) {
    const p = page((h, body) => {
      body.appendChild(h("span", { id: "words" }, "Show more"));
      body.appendChild(h("span", { id: "other" }, "Other"));
      body.appendChild(h("form", { id: "form", action: "/a" }, h("button", { id: "b", type: "button", "aria-labelledby": "words", box: BOX }, "+")));
    });
    const id = await p.idOf("Show more");
    change(p);
    assert.deepEqual(await p.use(id, "press"), { ok: false, error: "stale_target" }, what);
    assert.deepEqual(touched(p), [], what);
  }
});

test("an excluded page registers no listener and is never answered", async () => {
  const bank = page((h, body) => body.appendChild(h("button", { box: BOX }, "Hello")), "https://www.paypal.com/");
  assert.deepEqual(bank.heard, []);
  await assert.rejects(bank.list(), /Receiving end/);
  const shop = page();
  assert.ok(shop.heard.includes("message") && shop.heard.includes("click"));
});

test("text is held whole or said not to be", async () => {
  const field = (h, body) => body.appendChild(h("input", { id: "n", "aria-label": "Notes", box: BOX }));
  const long = `${"same start of the text, forty characters "}and then the rest`;
  const cutShort = page(field);
  cutShort.find("n").takes = (v) => v.slice(0, 45);
  assert.equal((await cutShort.use(await cutShort.idOf("Notes"), "set_text", long)).error, "text_not_taken");
  const added = page(field);
  added.find("n").takes = (v) => `${v} and more`;
  assert.equal((await added.use(await added.idOf("Notes"), "set_text", long)).error, "text_not_taken");
  const big = page(field);
  assert.equal((await big.use(await big.idOf("Notes"), "set_text", "a".repeat(20001))).error, "too_long");
  assert.deepEqual(touched(big), []);
  const most = page(field);
  assert.equal((await most.use(await most.idOf("Notes"), "set_text", "a".repeat(20000))).ok, true);
  assert.equal(most.find("n").value.length, 20000);
  const small = page(field);
  small.find("n").maxLength = 5;
  assert.equal((await small.use(await small.idOf("Notes"), "set_text", "sixsix")).error, "too_long");
  const card = page(field);
  assert.equal((await card.use(await card.idOf("Notes"), "set_text", `${"x ".repeat(1500)}4111 1111 1111 1111`)).error, "secret_value");
  const empty = page((h, body) => body.appendChild(h("div", { id: "n", contenteditable: "true", "aria-label": "Notes", box: BOX }, "old")));
  assert.equal((await empty.use(await empty.idOf("Notes"), "set_text", "")).ok, true);
  assert.equal(empty.find("n").textContent, "");
});

test("her own hand appearing is not the page reacting", async () => {
  for (const [hers, expected] of [[true, false], [false, true]]) {
    const p = page((h, body) => body.appendChild(h("button", { id: "b", type: "button", box: BOX }, "Show more")));
    const pressed = p.use(await p.idOf("Show more"), "press");
    const hand = p.document.documentElement.childNodes.find((n) => n.tagName === "TARY-HAND-CURSOR");
    assert.ok(hand, "her hand is drawn");
    const node = hers ? hand : p.find("b");
    p.moved([{ type: "childList", target: p.document.body, addedNodes: [node], removedNodes: [] }]);
    assert.equal((await pressed).changed, expected);
  }
});
