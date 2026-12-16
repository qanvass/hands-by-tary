/**
 * A very small stand-in for a web page, enough to run the real content.js in Node: no browser, no packages.
 * Elements have a box; the one drawn last at a point is the one a press there would reach. Everything the
 * script does to the page is written down in `did`, in order.
 */
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

/** One selector without commas: tags, .class, [attr], [attr="v"], :not([..]), :disabled, and spaces for "inside". */
function fits(el, selector) {
  const steps = selector.trim().split(/\s+(?![^[]*\])/);
  const one = (n, s) => {
    const not = [];
    s = s.replace(/:not\(([^)]*)\)/g, (_, x) => (not.push(x), ""));
    if (not.some((x) => one(n, x))) return false;
    const tag = /^[a-z][\w-]*/i.exec(s)?.[0];
    if (tag && n.tagName !== tag.toUpperCase()) return false;
    if (/:disabled/.test(s) && !n.disabled) return false;
    for (const [, c] of s.matchAll(/\.([\w-]+)/g)) if (!(n.getAttribute("class") || "").split(" ").includes(c)) return false;
    for (const [, name, op, value] of s.matchAll(/\[([\w-]+)(?:(~?=)"?([^"\]]*)"?)?\]/g)) {
      const v = n.getAttribute(name);
      if (v === null || (op && v !== value)) return false;
    }
    return true;
  };
  if (!one(el, steps.pop())) return false;
  for (let n = el.parentNode; steps.length; n = n.parentNode) {
    if (!n?.tagName) return false;
    if (one(n, steps.at(-1))) steps.pop();
  }
  return true;
}
const fitsAny = (el, selector) => selector.split(",").some((s) => fits(el, s));

/** Opens a page at `url` and runs the extension's page scripts in it. build(h, page) adds what is on it. */
export function openPage({ url = "https://shop.example/", build = () => undefined } = {}) {
  const did = [];
  const heard = [];
  const observers = [];
  let onMessage = null;
  let active = null;
  let range = null;
  const at = new URL(url);

  class Node {
    childNodes = [];
    parentNode = null;
    get isConnected() { return this.getRootNode() === document; }
    getRootNode() { let n = this; while (n.parentNode) n = n.parentNode; return n; }
    contains(o) { for (let n = o; n; n = n.parentNode) if (n === this) return true; return false; }
    get textContent() { return this.childNodes.map((n) => n.textContent).join(""); }
    set textContent(t) { this.childNodes = t ? [Object.assign(new Text(), { nodeValue: t, parentNode: this })] : []; }
    appendChild(n) { n.parentNode = this; this.childNodes.push(n); return n; }
    remove() { const p = this.parentNode; p.childNodes = p.childNodes.filter((n) => n !== this); this.parentNode = null; }
    all() { return this.childNodes.flatMap((n) => (n.tagName ? [n, ...n.all()] : [])); }
    querySelectorAll(s) { return s === "*" ? this.all() : this.all().filter((e) => fitsAny(e, s)); }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; }
    addEventListener(type) { heard.push(type); }
    removeEventListener() {}
  }
  class Text extends Node {
    nodeType = 3;
    get textContent() { return this.nodeValue; }
  }
  class Element extends Node {
    nodeType = 1;
    style = {};
    on = {};
    box = null;
    constructor(tag, attrs = {}) {
      super();
      this.tagName = tag.toUpperCase();
      this.attrs = { ...attrs };
    }
    get ownerDocument() { return document; }
    get id() { return this.attrs.id || ""; }
    get say() { return this.id || this.tagName.toLowerCase(); }
    getAttribute(n) { return n in this.attrs ? String(this.attrs[n]) : null; }
    setAttribute(n, v) { this.attrs[n] = v; }
    hasAttribute(n) { return n in this.attrs; }
    matches(s) { return fitsAny(this, s); }
    closest(s) { for (let n = this; n?.tagName; n = n.parentNode) if (fitsAny(n, s)) return n; return null; }
    getBoundingClientRect() { const [left, top, width, height] = this.box || [0, 0, 0, 0]; return { left, top, width, height }; }
    getClientRects() { return this.box ? [this.box] : []; }
    get clientWidth() { return this.box?.[2] || 0; }
    get clientHeight() { return this.box?.[3] || 0; }
    get offsetWidth() { return this.clientWidth; }
    get disabled() { return "disabled" in this.attrs; }
    get isContentEditable() { return this.attrs.contenteditable === "true"; }
    get innerText() { return this.textContent; }
    get href() { return this.attrs.href || ""; }
    get target() { return this.attrs.target || ""; }
    get form() { return /^(INPUT|BUTTON|SELECT|TEXTAREA)$/.test(this.tagName) ? this.closest("form") : undefined; }
    get labels() {
      if (!/^(INPUT|BUTTON|SELECT|TEXTAREA)$/.test(this.tagName)) return undefined;
      return document.querySelectorAll("label").filter((l) => l.contains(this) || (this.id && l.attrs.for === this.id));
    }
    get type() { return this.attrs.type || { BUTTON: "submit", INPUT: "text", TEXTAREA: "textarea", SELECT: "select-one" }[this.tagName] || ""; }
    scrollIntoView() { did.push(`scroll ${this.say}`); this.on.scroll?.(); }
    focus() { did.push(`focus ${this.say}`); active = this; this.on.focus?.(); }
    click() { did.push(`click ${this.say}`); this.on.click?.(); }
    dispatchEvent(e) { did.push(`${e.type} ${this.say}`); this.on[e.type]?.(); return true; }
    attachShadow() {
      const parts = { ".layer": new Element("div"), ".hand": new Element("div"), ".tag": new Element("span"), img: new Element("img") };
      return { querySelector: (s) => parts[s] };
    }
  }
  const withValue = () => class extends Element {
    typed = "";
    get value() { return this.typed; }
    set value(v) { did.push(`write ${this.say}`); this.typed = this.takes ? this.takes(String(v)) : String(v); }
  };
  class HTMLInputElement extends withValue() {}
  class HTMLTextAreaElement extends withValue() {}
  class HTMLSelectElement extends withValue() {
    get options() { return this.known ??= this.childNodes.map((o) => ({ value: o.attrs.value ?? o.textContent, text: o.textContent })); }
    get selectedOptions() { return this.options.filter((o) => o.value === this.typed); }
  }
  const kinds = { input: HTMLInputElement, textarea: HTMLTextAreaElement, select: HTMLSelectElement };

  const document = Object.assign(new Node(), {
    hasFocus: () => true,
    getElementById: (id) => document.all().find((e) => e.id === id) || null,
    /** What is drawn last there; her own hand lets presses through. */
    elementFromPoint: (x, y) => document.all().filter((e) => e.box && x >= e.box[0] && y >= e.box[1] && x <= e.box[0] + e.box[2] && y <= e.box[1] + e.box[3]).at(-1) || null,
    createElement: (tag) => new (kinds[tag] || Element)(tag),
    createRange: () => ({ selectNodeContents(el) { this.commonAncestorContainer = el; } }),
    getSelection: () => ({ removeAllRanges() { range = null; }, addRange(r) { range = r; did.push("select"); r.commonAncestorContainer.on.select?.(); }, get rangeCount() { return range ? 1 : 0; }, getRangeAt: () => range }),
    execCommand(name, _ui, text = "") {
      did.push(`${name} ${active?.say}`);
      const el = range?.commonAncestorContainer;
      if (el) el.textContent = el.takes ? el.takes(text) : text;
      return true;
    },
  });
  Object.defineProperty(document, "activeElement", { get: () => active || document.body });
  document.documentElement = document.appendChild(new Element("html"));
  document.body = document.documentElement.appendChild(new Element("body"));

  /** h("input", {id:"a", box:[x,y,w,h]}, "words" or elements...) */
  const h = (tag, { box = null, ...attrs } = {}, ...inside) => {
    const el = new (kinds[tag] || Element)(tag, attrs);
    el.box = box;
    for (const x of inside) el.appendChild(typeof x === "string" ? Object.assign(new Text(), { nodeValue: x }) : x);
    return el;
  };
  build((...a) => h(...a), document.body);

  const world = {
    document, Element, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, URL, crypto, console, setTimeout, clearTimeout,
    location: { href: at.href, origin: at.origin, hostname: at.hostname },
    innerWidth: 1000, innerHeight: 800,
    CSS: { escape: (s) => s },
    getComputedStyle: (el) => ({ display: el.attrs.hidden ? "none" : "block", visibility: "visible" }),
    addEventListener: (type) => heard.push(type),
    Event: class { constructor(type) { this.type = type; } },
    MutationObserver: class {
      constructor(fn) { this.fn = fn; }
      observe() { observers.push(this); }
      disconnect() { observers.splice(observers.indexOf(this), 1); }
    },
    chrome: {
      runtime: { getURL: (p) => p, sendMessage: async () => undefined, onMessage: { addListener(fn) { heard.push("message"); const before = onMessage; onMessage = (...a) => before?.(...a) || fn(...a); } } },
      storage: { local: { get: async () => ({}) }, onChanged: { addListener() { heard.push("storage"); } } },
    },
  };
  document.defaultView = world.window = world.top = world;
  vm.createContext(world);
  for (const f of ["lib/never-act-list.js", "lib/page-safety.js", "content.js"]) vm.runInContext(source(f), world, { filename: f });

  const ask = (msg) => new Promise((resolve, reject) => {
    if (!onMessage) return reject(new Error("Receiving end does not exist"));
    if (!onMessage(msg, {}, (r) => resolve(JSON.parse(JSON.stringify(r))))) reject(new Error("nobody answered"));
  });
  const list = async () => (await ask({ type: "TARY_HANDS_LIST", max: 120 })).items;
  return {
    did, heard, ask, list, h, document,
    find: (id) => document.getElementById(id),
    moved: (records) => observers.forEach((o) => o.fn(records)),
    idOf: async (name) => (await list()).find((i) => i.name === name)?.id,
    use: (elementId, action, text) => ask({ type: "TARY_HANDS_USE", elementId, action, text }),
  };
}
