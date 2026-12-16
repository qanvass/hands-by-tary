/** What Tary's hands can see and press on a web page. Runs in the page; talks only to background.js. */
(() => {
if (globalThis.__taryExtContentLoaded) return;

globalThis.__taryExtContentLoaded = true;

const elementRegistry = new Map();

const stableIds = new WeakMap();

let nextElementId = 0;

const pageNonce = Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join("-");

/** Collect open shadow roots, without reaching into cross-origin frames or closed roots. */
function openRoots() {
  const roots = [document];
  for (let i = 0; i < roots.length && roots.length < 48; i++) {
    for (const el of roots[i].querySelectorAll("*")) {
      if (el.shadowRoot && roots.length < 48) roots.push(el.shadowRoot);
      // Same-origin frames (embedded application forms and editors): their fields count as the page's.
      if (el.tagName === "IFRAME" && roots.length < 48) {
        try {
          const doc = el.contentDocument;
          if (doc?.body && frameIsOurs(doc)) roots.push(doc);
        } catch {
          /* cross-origin: the browser keeps it closed */
        }
      }
    }
  }
  return roots;
}

/** A frame document Tary may read and act in: same origin as the page, never a denied site. */
function frameIsOurs(doc) {
  try {
    return doc.location.origin === location.origin && !(globalThis.TaryPageSafety?.isDeniedHost?.(doc.location.hostname) ?? true);
  } catch {
    return false;
  }
}

/** The document an element lives in is this page or one of its same-origin frames. */
function inOurPage(el) {
  const doc = el?.ownerDocument;
  if (doc === document) return true;
  const frame = doc?.defaultView?.frameElement;
  return !!frame && frame.ownerDocument === document && frameIsOurs(doc);
}

function elementsOf(roots, selector) {
  return roots.flatMap(root => Array.from(root.querySelectorAll(selector)));
}

const formNumbers = new WeakMap();

let nextFormNumber = 0;

/** The form an element belongs to and where that form goes: a button moved to another form is another button. */
function formPrint(el) {
  const form = el.form || el.closest("form");
  if (!form) return null;
  if (!formNumbers.has(form)) formNumbers.set(form, ++nextFormNumber);
  return [formNumbers.get(form), form.getAttribute("action"), form.getAttribute("method"), el.getAttribute("formaction"), el.getAttribute("formmethod")];
}

/** What an element is right now. Its ID stops working when its name, labels, role, form or the form's address change. */
function fingerprint(el) {
  const tag = el.tagName.toLowerCase();
  const label = el.getAttribute("aria-label") || el.getAttribute("title") ||
    el.getAttribute("placeholder") || el.getAttribute("name") ||
    ((tag === "input" && /^(button|submit)$/i.test(el.type)) ? el.value :
      (tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable) ? "" : el.textContent?.trim()) || "";
  return JSON.stringify([tag, el.getAttribute("role"), el.getAttribute("type"), el.getAttribute("href"), label.slice(0, 200), outsideNames(el), formPrint(el)]);
}

function registeredId(el, kind, label) {
  const previous = stableIds.get(el);
  const signature = fingerprint(el);
  const id = previous?.signature === signature ? previous.id : `dom-${kind}-${pageNonce}-${++nextElementId}`;
  stableIds.set(el, { id, signature });
  elementRegistry.set(id, el);
  return id;
}

function visible(el) {
  const style = window.getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
}

function getElementFromRegistry(elementId) {
  const el = elementRegistry.get(elementId);
  const known = stableIds.get(el);
  // Only the newest ID works: one given out under an earlier name never comes back to life.
  return el?.isConnected && inOurPage(el) && known?.id === elementId && known.signature === fingerprint(el) ? el : null;
}

const Safety = globalThis.TaryPageSafety;

/** What the safety rules need to know about an element. */
function describeElement(el) {
  const tag = el.tagName.toLowerCase();
  return {
    tagName: tag,
    type: String(el.getAttribute("type") || (tag === "textarea" ? "textarea" : tag === "select" ? "select" : "")).toLowerCase(),
    autocomplete: el.getAttribute("autocomplete") || "",
    name: el.getAttribute("name") || "",
    id: el.getAttribute("id") || "",
    placeholder: el.getAttribute("placeholder") || "",
    ariaLabel: el.getAttribute("aria-label") || "",
    // What is typed in a field is never part of its name.
    label: (
      el.getAttribute("aria-label") ||
      (tag === "input" ? (/^(button|submit|reset)$/i.test(el.type) ? el.value : /^(checkbox|radio)$/i.test(el.type) ? el.getAttribute("value") : "") || el.getAttribute("placeholder") || ""
        : tag === "textarea" || el.isContentEditable ? el.getAttribute("placeholder") || "" : el.textContent || "") ||
      el.getAttribute("title") ||
      ""
    )
      .trim()
      .slice(0, 120),
    // The words of its <label>s and of what aria-labelledby points at, so a code box named only that way is known.
    names: tag === "textarea" || el.isContentEditable || (tag === "input" && !/^(button|submit|reset|image|checkbox|radio|range|color)$/i.test(el.type)) ? `${outsideNames(el)} ${fieldLabel(el)} ${el.getAttribute("title") || ""}` : "",
    inForm: !!(el.form || el.closest("form")),
  };
}

const IS_TOP = (() => {
  try {
    return window.top === window;
  } catch {
    return false;
  }
})();

/**
 * Never-act: banks, payments, password and account-security sites (in any frame), and an embedded
 * robot-check frame (she gets no IDs inside a captcha and cannot click in one).
 */
function hostDenied() {
  if (!Safety || Safety.isDeniedHost(location.hostname)) return true;
  return !IS_TOP && !!Safety.isCaptchaFrameUrl?.(location.href);
}

// An excluded page: leave before any listener is added, so nothing on it is watched, read or answered.
if (hostDenied()) return;

/** Disabled / checked / pressed / selected / expanded / required, as short words for her page summary. */
function stateWords(el) {
  const out = [];
  if (el.disabled || el.getAttribute("aria-disabled") === "true") out.push("disabled");
  if (isTag(el, "INPUT") && (el.type === "checkbox" || el.type === "radio")) out.push(el.checked ? "checked" : "not checked");
  const pairs = [["aria-checked", "checked", "not checked"], ["aria-pressed", "pressed", ""], ["aria-selected", "selected", ""], ["aria-expanded", "expanded", "collapsed"]];
  for (const [attr, yes, no] of pairs) {
    const v = el.getAttribute(attr);
    if (v === "true" && !out.includes(yes)) out.push(yes);
    else if (v === "false" && no && !out.includes(no)) out.push(no);
  }
  if (el.getAttribute("aria-current") && el.getAttribute("aria-current") !== "false") out.push("current");
  return out.length ? ` [${out.join(", ")}]` : "";
}

/** The words of a label, without what is typed or chosen in a field it wraps. */
function labelText(node) {
  if (!node) return "";
  if (node.nodeType === 3) return node.nodeValue || "";
  if (/^(INPUT|TEXTAREA|SELECT|SCRIPT|STYLE)$/.test(String(node.tagName || "").toUpperCase()) || node.isContentEditable) return "";
  return Array.from(node.childNodes || [], labelText).join(" ");
}

/** The names an element gets from elsewhere on the page: its <label>s and what aria-labelledby points at. */
function outsideNames(el) {
  const root = el.getRootNode();
  const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).map((id) => labelText(root.getElementById?.(id)));
  return [...by, ...Array.from(el.labels || [], labelText)].join(" ").replace(/\s+/g, " ").trim().slice(0, 600);
}

/** The words a person sees for a form field: <label for>, a wrapping <label>, aria-labelledby, or the question above it. */
function fieldLabel(el) {
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 140);
  try {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent || "").join(" ");
      if (clean(t)) return clean(t);
    }
    if (el.id) {
      const lab = el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lab && clean(labelText(lab))) return clean(labelText(lab));
    }
    const wrap = el.closest("label");
    if (wrap && clean(labelText(wrap))) return clean(labelText(wrap));
    // Radio/checkbox groups and many job forms put the question in a fieldset legend.
    const legend = el.closest("fieldset")?.querySelector("legend");
    if (legend && clean(legend.textContent)) return clean(legend.textContent);
  } catch {
    /* odd markup: fall back to attributes */
  }
  return "";
}

/** IDs stay valid across looks (find, pages of the summary); only elements that left the page are dropped. */
function pruneRegistry() {
  if (elementRegistry.size < 3000) return;
  for (const [id, el] of elementRegistry) if (!el.isConnected) elementRegistry.delete(id);
}

// ---- Tary's signature hand cursor ---------------------------------------------------------
// Drawn only at the real element Tary is acting on (its box measured at that moment). It sits in
// a closed shadow root, never takes pointer events, and leaves the user's own mouse alone.
// Hotspot = tip of the blue index nail = top-left pixel of the image.
const taryHand = (() => {
  const SIZE = 48;
  const GLIDE_MS = 220;
  // Her hand is her brand and her cursor: it stays up between steps while she thinks (a step can
  // take several seconds), and goes away when she is stopped or has been quiet this long.
  const IDLE_MS = 15000;
  let host = null;
  let hand = null;
  let tag = null;
  let layer = null;
  let hideTimer = 0;
  let placed = false;

  function ensure() {
    if (host && host.isConnected) return true;
    try {
      host = document.createElement("tary-hand-cursor");
      host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `
        <style>
          .layer{position:fixed;inset:0;pointer-events:none;overflow:hidden}
          .hand{position:absolute;left:0;top:0;opacity:0;will-change:transform;
            transition:transform ${GLIDE_MS}ms cubic-bezier(.2,.8,.2,1),opacity 250ms ease}
          .hand img{display:block;width:${SIZE}px;height:${SIZE}px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
          .tag{position:absolute;left:${Math.round(SIZE * 0.55)}px;top:${Math.round(SIZE * 0.92)}px;white-space:nowrap;
            font:600 11px/1.2 system-ui,sans-serif;color:#fff;background:#2f6bff;padding:2px 7px;border-radius:999px;
            box-shadow:0 1px 4px rgba(0,0,0,.25)}
          .pulse{position:absolute;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;
            border:2px solid #2f6bff;box-shadow:0 0 10px #2f6bff;animation:p 600ms ease-out forwards}
          @keyframes p{0%{transform:scale(.3);opacity:.95}100%{transform:scale(1.8);opacity:0}}
        </style>
        <div class="layer"><div class="hand"><img alt=""><span class="tag">Tary</span></div></div>`;
      layer = root.querySelector(".layer");
      hand = root.querySelector(".hand");
      tag = root.querySelector(".tag");
      root.querySelector("img").src = chrome.runtime.getURL("icons/tary-hand-64.png");
      document.documentElement.appendChild(host);
      placed = false;
      return true;
    } catch {
      host = null;
      return false;
    }
  }

  function armHide() {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, IDLE_MS);
  }

  function moveTo(x, y, label) {
    if (!ensure()) return;
    tag.textContent = label || "Tary";
    // keep the tag on screen near the right edge
    const flip = x + SIZE * 0.55 + 130 > window.innerWidth;
    tag.style.left = flip ? "auto" : `${Math.round(SIZE * 0.55)}px`;
    tag.style.right = flip ? `${Math.round(SIZE * 0.2)}px` : "auto";
    if (!placed) {
      hand.style.transition = "none";
      hand.style.transform = `translate(${x}px,${y}px)`;
      void hand.offsetWidth;
      hand.style.transition = "";
      placed = true;
    } else {
      hand.style.transform = `translate(${x}px,${y}px)`;
    }
    hand.style.opacity = "1";
    armHide();
  }

  function pulse(x, y) {
    if (!layer) return;
    const p = document.createElement("span");
    p.className = "pulse";
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    layer.appendChild(p);
    window.setTimeout(() => p.remove(), 650);
  }

  function centre(el) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  function hide() {
    window.clearTimeout(hideTimer);
    if (hand) hand.style.opacity = "0";
  }

  return {
    atElement(el, action, label) {
      try {
        const c = centre(el);
        if (!c) return;
        moveTo(c.x, c.y, label);
        if (action === "click") pulse(c.x, c.y);
      } catch {
        /* the hand must never break the action */
      }
    },
    /** Her own drawing on the page, which is never the page reacting. */
    isHers: (node) => !!host && node === host,
  };
})();

/** Tag test that also works for elements in same-origin frames (instanceof does not cross frames). */
function isTag(el, tag) {
  return !!el && String(el.tagName || "").toUpperCase() === tag;
}

function setNativeValue(el, value) {
  const W = el.ownerDocument?.defaultView || window; // the frame's own prototypes, so React sees the change
  const proto = isTag(el, "TEXTAREA") ? W.HTMLTextAreaElement.prototype : isTag(el, "SELECT") ? W.HTMLSelectElement.prototype : W.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

/** The longest text put in one field. Longer is refused whole, never cut short. */
const MAX_TEXT = 20000;

const tooLong = (el, value) => value.length > MAX_TEXT || (el.maxLength > 0 && value.length > el.maxLength);

const TOO_LONG = { ok: false, error: "too_long", message: "That text is longer than this field takes, so none of it was typed." };

/** The choice in a dropdown that these words mean, or undefined. */
function choiceFor(el, value) {
  const want = value.trim().toLowerCase();
  const options = Array.from(el.options);
  return options.find((o) => o.value === value || o.text.trim().toLowerCase() === want) ||
    (want ? options.find((o) => o.text.trim().toLowerCase().startsWith(want)) : undefined) ||
    (want.length >= 3 ? options.find((o) => o.text.trim().toLowerCase().includes(want)) : undefined);
}

const noSuchChoice = (el, value) => ({ ok: false, error: "no_such_option", message: `No choice matches "${value.slice(0, 60)}". Choices: ${Array.from(el.options).slice(0, 20).map((o) => o.text.trim()).filter(Boolean).join(" | ").slice(0, 300)}` });

const FILLABLE_INPUT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "number", "date", "time", "datetime-local", "month", "week", "textarea", "select"]);

const DENIED = { ok: false, error: "denied_site", message: "Tary does not act on banking, payment, password or account-security sites." };

/** Checked / pressed / selected / expanded, as one short string; "" when the element has none. */
function toggleState(el) {
  if (!el) return "";
  const parts = [];
  if (isTag(el, "INPUT") && (el.type === "checkbox" || el.type === "radio")) parts.push(`checked=${el.checked}`);
  for (const name of ["aria-checked", "aria-pressed", "aria-selected", "aria-expanded"]) {
    const v = el.getAttribute(name);
    if (v != null) parts.push(`${name.slice(5)}=${v}`);
  }
  if (el.tagName === "DETAILS" || el.tagName === "DIALOG") parts.push(`open=${el.open === true}`);
  return parts.join(",");
}

/** Centre of an element in the tab's viewport (CSS pixels), across same-origin frames. */
function viewportPoint(el) {
  const r = el.getBoundingClientRect();
  let x = r.left + r.width / 2;
  let y = r.top + r.height / 2;
  let frame = el.ownerDocument?.defaultView?.frameElement || null;
  while (frame) {
    const fr = frame.getBoundingClientRect();
    x += fr.left + (frame.clientLeft || 0);
    y += fr.top + (frame.clientTop || 0);
    frame = frame.ownerDocument?.defaultView?.frameElement || null;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

/** The deepest element at a viewport point, through open shadow roots and same-origin frames. */
function elementAtPoint(x, y) {
  let doc = document;
  let el = null;
  let px = x;
  let py = y;
  for (let depth = 0; depth < 6; depth += 1) {
    let hit = doc.elementFromPoint(px, py);
    while (hit?.shadowRoot) {
      const innerHit = hit.shadowRoot.elementFromPoint(px, py);
      if (!innerHit || innerHit === hit) break;
      hit = innerHit;
    }
    if (!hit) break;
    el = hit;
    if (!isTag(hit, "IFRAME") && !isTag(hit, "FRAME")) break;
    let inner = null;
    try {
      inner = hit.contentDocument;
    } catch {
      inner = null;
    }
    if (!inner) break;
    const r = hit.getBoundingClientRect();
    px -= r.left + (hit.clientLeft || 0);
    py -= r.top + (hit.clientTop || 0);
    doc = inner;
  }
  return el;
}
const HANDS_SELECTOR =
  'button,input:not([type="hidden"]),select,textarea,a[href],summary,video,[contenteditable="true"],[contenteditable="plaintext-only"],[onclick],[tabindex="0"],' +
  ["button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "checkbox", "switch", "radio", "option", "combobox", "textbox", "searchbox", "slider", "treeitem"].map((r) => `[role="${r}"]`).join(",");

/** The name the page gives an element for accessibility, with fallbacks for pages that name things poorly. */
function handsName(el) {
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 90);
  const tag = el.tagName.toLowerCase();
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const root = el.getRootNode();
    const t = clean(by.split(/\s+/).map((id) => root.getElementById?.(id)?.textContent || "").join(" "));
    if (t) return t;
  }
  const said = clean(el.getAttribute("aria-label"));
  if (said) return said;
  if (tag === "input" && /^(button|submit|reset)$/.test(el.type)) return clean(el.value || el.type);
  if (tag === "input" || tag === "select" || tag === "textarea" || el.isContentEditable) {
    return clean(fieldLabel(el) || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name"));
  }
  // A switch or button that a <label> elsewhere on the page names.
  if (el.labels?.length && clean(el.labels[0].textContent)) return clean(el.labels[0].textContent);
  return clean(el.innerText) || clean(el.querySelector("img[alt]")?.getAttribute("alt")) || clean(el.querySelector("svg title")?.textContent) ||
    clean(el.getAttribute("title") || el.getAttribute("data-tooltip") || el.querySelector("[aria-label]")?.getAttribute("aria-label") || el.querySelector("[title]")?.getAttribute("title"));
}

function handsKind(el) {
  const role = (el.getAttribute("role") || "").split(" ")[0];
  if (role) return role;
  const tag = el.tagName.toLowerCase();
  if (tag === "a") return "link";
  if (tag === "select") return "dropdown";
  if (tag === "textarea" || el.isContentEditable) return "field";
  if (tag === "input") return { checkbox: "checkbox", radio: "radio", range: "slider", button: "button", submit: "button", reset: "button", image: "button", file: "file" }[el.type] || "field";
  return "button";
}

/** Is `el` really what a press at this spot would reach (not under a pop-up or a banner)? Nothing there is a no. */
function reachable(el, p) {
  const hit = elementAtPoint(p.x, p.y);
  if (!hit) return false;
  for (let n = hit; n; n = n.parentNode || n.host) if (n === el) return true;
  return el.contains(hit) || !!(el.labels && Array.from(el.labels).some((l) => l.contains(hit)));
}

/** The page's player, when it has one big enough to be what he is watching. */
function mainVideo() {
  const v = elementsOf(openRoots(), "video").sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  if (!v || v.clientWidth < 200 || v.clientHeight < 110 || !(v.currentSrc || v.srcObject) || !visible(v)) return null;
  const p = viewportPoint(v);
  return p.x >= 0 && p.y >= 0 && p.x <= innerWidth && p.y <= innerHeight ? v : null;
}

/** A field that is his to type in, by the same names the list shows. Asked for the list and again before every change. */
function secretForHands(el) {
  if (!/^(field|textbox|searchbox|combobox)$/.test(handsKind(el)) && !isTag(el, "INPUT") && !isTag(el, "TEXTAREA") && !el.isContentEditable) return false;
  return el.type === "password" || Safety.isSecretField(describeElement(el));
}

/** What can be pressed or filled: what is on screen first, then the nearest things further down. */
function listForHands(max) {
  if (hostDenied()) return { ok: false, error: "denied_site" };
  pruneRegistry();
  const cap = Math.max(10, Math.min(200, Number(max) || 120));
  const on = [];
  const off = [];
  const seen = new Set();
  let hidden = 0;
  const video = mainVideo();
  if (video) on.push({ id: "video", kind: "video", name: video.paused ? "Play the video" : "Pause the video", state: video.paused ? " [paused]" : " [playing]", at: null });
  for (const el of elementsOf(openRoots(), HANDS_SELECTOR).slice(0, 6000)) {
    if (el.tagName === "VIDEO") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const p = viewportPoint(el);
    const inView = p.x >= 0 && p.y >= 0 && p.x <= innerWidth && p.y <= innerHeight;
    if (!inView && (p.y < 0 || off.length >= 400)) { hidden++; continue; }
    if (!visible(el)) continue;
    const name = handsName(el);
    if (!name) continue;
    // A wrapper that only repeats the real button inside it.
    if (!/^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName) && !el.isContentEditable && el.querySelector("a[href],button,input,select,textarea,[role=button]")) continue;
    const kind = handsKind(el);
    const href = el.tagName === "A" ? el.href : "";
    const key = href ? `${name}|${href}` : "";
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    const secret = secretForHands(el);
    const item = { id: secret ? "" : registeredId(el, "hands", name), kind, name, state: stateWords(el), at: [Math.round((p.x / innerWidth) * 100), Math.round((p.y / innerHeight) * 100)] };
    if (secret) item.state += " [he types this himself]";
    if (!inView) { item.at = null; off.push({ y: p.y, item }); }
    else if (!reachable(el, p)) { item.state += " [covered by something]"; off.push({ y: 0, item }); }
    else on.push(item);
  }
  const rest = off.sort((a, b) => a.y - b.y).map((o) => o.item).slice(0, Math.max(0, Math.min(40, cap - on.length)));
  return { ok: true, items: [...on.slice(0, cap), ...rest], hidden: hidden + off.length - rest.length + Math.max(0, on.length - cap) };
}

/** Watches for the page reacting: resolves true at the first change, false when nothing moved in time. */
function pageReacts(el, ms) {
  const before = { url: location.href, state: toggleState(el), focus: document.activeElement };
  let changed = false;
  const hers = (m) => taryHand.isHers(m.target) || (m.type === "childList" && [...m.addedNodes, ...m.removedNodes].every((n) => taryHand.isHers(n)));
  const watcher = new MutationObserver((list) => { if (!list.every(hers)) changed = true; });
  if (document.body) watcher.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const now = changed || location.href !== before.url || toggleState(el) !== before.state;
      if (!now && Date.now() - started < ms) return setTimeout(tick, 30);
      watcher.disconnect();
      resolve(now || document.activeElement !== before.focus);
    };
    setTimeout(tick, 60);
  });
}

/**
 * The one kind of submit she may press: a real search. Its own form holds a search field and only asks
 * for a page (GET). A search landmark or a label like "Go" alone proves nothing.
 */
function searchSubmit(el) {
  const landmark = el.closest('[role="search"],search');
  const form = el.form || el.closest("form");
  if (!form) return !!landmark && /\bsearch\b/i.test(handsName(el));
  if (!/^get$/i.test(el.getAttribute("formmethod") || form.getAttribute("method") || "get")) return false;
  if (form.querySelector('input[type="password"]')) return false;
  const saysSearch = (f) => /\bsearch\b/i.test([handsName(f), outsideNames(f), f.getAttribute("placeholder"), f.getAttribute("title"), f.getAttribute("name")].join(" "));
  return Array.from(form.querySelectorAll("input,textarea")).some((f) => f.form === form && visible(f) &&
    (f.type === "search" || (/^(text|textarea)$/.test(f.type) && !!f.closest('[role="search"],search') && saysSearch(f))));
}

/** Does pressing this submit, send, post, pay or delete? Judged by every name it has. */
function pressIsHis(el) {
  const d = describeElement(el);
  const field = /^(field|textbox|searchbox|combobox|dropdown|slider)$/.test(handsKind(el));
  const says = [d.label, field ? "" : handsName(el), field ? "" : outsideNames(el)];
  if (says.some((label) => Safety.clickNeedsConfirm({ tagName: "a", type: "", inForm: false, label }))) return true;
  return Safety.clickNeedsConfirm(d) && !searchSubmit(el);
}

/** Looked at again right before she changes it: the same thing, showing, on top, switched on, and not his to fill in. "" means go. */
function refusalNow(id, el) {
  if (getElementFromRegistry(id) !== el) return "stale_target";
  if (secretForHands(el)) return "secret_field";
  if (el.disabled || el.getAttribute("aria-disabled") === "true" || el.matches(":disabled")) return "disabled";
  if (!visible(el) || !reachable(el, viewportPoint(el))) return "covered";
  return "";
}

/** Does this element have the keyboard (through shadow roots)? */
function hasKeyboard(el) {
  const active = el.getRootNode().activeElement;
  return !!active && (active === el || el.contains(active) || (active.isContentEditable === true && active.contains(el)));
}

const FOCUS_MOVED = { ok: false, error: "focus_moved", message: "the page moved the keyboard somewhere else, so nothing was typed: use the new list" };

/** Does the field hold exactly this text? (Line ends and an editor's own spacing aside.) */
function holdsText(el, text) {
  if (isTag(el, "SELECT")) return el.selectedOptions[0] === choiceFor(el, text);
  if (el.isContentEditable) {
    const plain = (t) => String(t || "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
    return plain(el.innerText) === plain(text);
  }
  const lines = (t) => t.replace(/\r\n?/g, "\n");
  // The browser itself drops the spaces around these.
  if (/^(email|url|number)$/.test(el.type)) return String(el.value).trim() === text.trim();
  return lines(String(el.value)) === (isTag(el, "INPUT") ? text.replace(/[\r\n]+/g, "") : lines(text));
}

/** Replaces what a field or editor holds. Every check runs before focus, again after it, and again before the words go in. */
async function writeForHands(id, el, text) {
  // A code editor shows only part of the file: "replace what is there" would wreck it.
  if (el.closest(".cm-editor,.monaco-editor")) return { ok: false, error: "code_editor" };
  const editable = el.isContentEditable;
  const type = String(el.getAttribute("type") || "").toLowerCase();
  if (!editable && !isTag(el, "TEXTAREA") && !isTag(el, "SELECT") && !(isTag(el, "INPUT") && FILLABLE_INPUT_TYPES.has(type))) return { ok: false, error: "not_fillable" };
  if (el.readOnly) return { ok: false, error: "read_only" };
  if (Safety.secretLikeValue(text)) return { ok: false, error: "secret_value" };
  if (!isTag(el, "SELECT") && tooLong(el, text)) return { ...TOO_LONG };
  if (isTag(el, "SELECT") && !choiceFor(el, text)) return noSuchChoice(el, text);
  taryHand.atElement(el, "type", "Tary is typing");
  el.focus();
  let why = refusalNow(id, el);
  if (why) return { ok: false, error: why };
  // Right before the words go in, whatever kind of field it is.
  if (!hasKeyboard(el)) return { ...FOCUS_MOVED };
  if (editable) {
    // Select what is there, then put the words in as typing would: rich editors ignore a plain text swap.
    const doc = el.ownerDocument;
    const root = el.getRootNode();
    const sel = root.getSelection?.() || doc.getSelection();
    const range = doc.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    why = refusalNow(id, el);
    if (why) return { ok: false, error: why };
    if (!hasKeyboard(el) || !sel.rangeCount || (root === doc && !el.contains(sel.getRangeAt(0).commonAncestorContainer))) return { ...FOCUS_MOVED };
    if (text) doc.execCommand("insertText", false, text);
    else doc.execCommand("delete");
  } else {
    setNativeValue(el, isTag(el, "SELECT") ? choiceFor(el, text).value : text);
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  }
  // Some editors take the words a moment later, and some pages put the old text back.
  for (let i = 0; i < 10 && !holdsText(el, text); i++) await new Promise((r) => setTimeout(r, 40));
  await new Promise((r) => setTimeout(r, 30));
  return holdsText(el, text) ? { ok: true, changed: true } : { ok: false, error: "text_not_taken" };
}

async function useForHands(msg) {
  if (hostDenied()) return DENIED;
  if (msg.elementId === "video") {
    const v = mainVideo();
    if (!v) return { ok: false, error: "stale_target" };
    const play = v.paused;
    taryHand.atElement(v, "click", play ? "Tary pressed play" : "Tary paused it");
    if (play) await Promise.race([v.play().catch(() => undefined), new Promise((r) => setTimeout(r, 600))]);
    else v.pause();
    return v.paused === !play ? { ok: true, changed: true, hasFocus: document.hasFocus() } : { ok: false, error: "player_refused" };
  }
  const id = String(msg.elementId || "");
  const el = getElementFromRegistry(id);
  if (!el) return { ok: false, error: "stale_target" };
  const at = viewportPoint(el);
  if (at.x < 0 || at.y < 0 || at.x > innerWidth || at.y > innerHeight) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  const open = el.getAttribute("aria-expanded");
  if ((msg.action === "expand" && open === "true") || (msg.action === "collapse" && open === "false")) return { ok: true, already: true, changed: true };
  const why = refusalNow(id, el);
  if (why) return { ok: false, error: why };
  if (msg.action === "set_text") {
    const res = await writeForHands(id, el, String(msg.text ?? ""));
    return res.ok ? { ...res, hasFocus: document.hasFocus() } : res;
  }
  if (handsKind(el) === "slider") {
    const reacts = pageReacts(el, 700);
    el.focus();
    const late = refusalNow(id, el);
    if (late) return { ok: false, error: late };
    if (!hasKeyboard(el)) return { ...FOCUS_MOVED };
    taryHand.atElement(el, "move");
    return { ok: true, slider: true, changed: await reacts, hasFocus: document.hasFocus() };
  }
  if (pressIsHis(el)) return { ok: false, error: "needs_him" };
  const link = el.closest("a[href]");
  const newTab = link && link.target === "_blank" && /^https?:/i.test(link.href) ? link.href : undefined;
  const reacts = pageReacts(el, 700);
  taryHand.atElement(el, "click");
  el.click();
  return { ok: true, changed: await reacts, hasFocus: document.hasFocus(), newTab };
}

/** The last thing a real mouse click landed on here. Kept in this page only, and only its name is ever told. */
let lastPress = null;

window.addEventListener("click", (e) => {
  if (e.isTrusted) lastPress = { el: e.composedPath()[0], at: Date.now() };
}, true);

function pressedForHands() {
  if (hostDenied() || !lastPress || Date.now() - lastPress.at > 1500 || !(lastPress.el instanceof Element)) return { ok: false };
  const el = lastPress.el.closest(HANDS_SELECTOR);
  if (!el) return { ok: true, what: "an empty part of the page, not a button" };
  return { ok: true, what: `${el.tagName === "VIDEO" ? "video" : handsKind(el)} "${el.tagName === "VIDEO" ? "the player" : handsName(el)}"` };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  try {
    if (msg?.type === "TARY_HANDS_LIST") {
      sendResponse(listForHands(msg.max));
      return true;
    }
    if (msg?.type === "TARY_HANDS_PRESSED") {
      sendResponse(pressedForHands());
      return true;
    }
    if (msg?.type === "TARY_HANDS_USE") {
      useForHands(msg).then(sendResponse, (err) => sendResponse({ ok: false, error: String(err?.message || err).slice(0, 120) }));
      return true;
    }
  } catch (err) {
    sendResponse({ ok: false, error: String(err?.message || err).slice(0, 120) });
    return true;
  }
  return false;
});
})();
