/**
 * Tary's PC hands work a web page through this extension (talk mode on his own computer).
 *
 * Her hands process listens on 127.0.0.1 only while he is talking to her. This link reads what the
 * page itself declares (names, roles, states) and presses things by number, instead of Windows
 * accessibility and a click by eye.
 *
 * Off unless link-key.json is in this extension's folder ({ "key": "...", "port": 48918 }); that file
 * is made on his PC and is never in the repository or the package. Both ends prove they hold the key
 * before anything is said, so neither a web page nor another program on the port can use it.
 *
 * The same rules as her other page work: never-act sites are not read or touched, secret fields are
 * his to type, and a press that sends, posts, pays or deletes is refused here and left to him.
 */
const LIST_MS = 1500;
const ACT_MS = 4000;
const HANDSHAKE_MS = 3000;
export const PAGE_FILES = ["lib/never-act-list.js", "lib/page-safety.js", "content.js"];
const NO_RECEIVER = /Receiving end does not exist|Could not establish connection/i;

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export async function proof(key, words) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(words)));
}

const NONCE = /^[0-9a-f]{32}$/;
const MAC = /^[0-9a-f]{64}$/;
/** Is this exactly the proof we expect? Takes as long whatever is wrong with it, and never throws. */
export function sameProof(got, want) {
  if (typeof got !== "string" || !MAC.test(got) || !MAC.test(want)) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

/** The key file, or null when the link is not set up (then nothing ever connects). */
export async function readLinkKey(chromeApi = globalThis.chrome, get = globalThis.fetch) {
  try {
    const res = await get(chromeApi.runtime.getURL("link-key.json"));
    if (!res.ok) return null;
    const cfg = await res.json();
    const key = String(cfg?.key || "");
    const port = Number(cfg?.port);
    return key.length >= 32 && Number.isInteger(port) && port > 1023 && port < 65536 ? { key, port } : null;
  } catch {
    return null;
  }
}

const within = (p, ms, why) => {
  let timer;
  return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error(why)), ms); })]).finally(() => clearTimeout(timer));
};

/** The operations her hands may ask for. Nothing else is answered. */
export function createPageOps(chromeApi, safety) {
  const closed = (url) => (!/^https?:/i.test(url) ? "not_a_web_page" : safety.isDeniedUrl(url) ? "denied_site" : "");
  /** Why a tab is not hers: judged by the page it shows and by the one it is going to. */
  const closedTab = (t) => closed(t.url || t.pendingUrl || "") || (t.pendingUrl ? closed(t.pendingUrl) : "");

  /** His Chrome window in front, and the tab showing in it. */
  async function front() {
    const win = await chromeApi.windows.getLastFocused({ populate: true }).catch(() => null);
    if (!win?.focused || win.incognito) return null;
    const tab = (win.tabs || []).find((t) => t.active);
    return tab ? { win, tab, url: tab.pendingUrl || tab.url || "", why: closedTab(tab) } : null;
  }

  /** acting: a lost reply means "may have happened", so it is never sent twice. */
  async function askPage(tabId, msg, ms, acting) {
    const send = () => within(chromeApi.tabs.sendMessage(tabId, msg, { frameId: 0 }), ms, "no answer");
    try {
      return await send();
    } catch (err) {
      if (!NO_RECEIVER.test(String(err?.message || err))) return acting ? { ok: false, error: "unknown_outcome" } : null;
      try {
        // Nothing of hers goes into a page he has moved on to that is not hers.
        const now = await chromeApi.tabs.get(tabId);
        const why = closedTab(now);
        if (why) return { ok: false, error: why };
        await within(chromeApi.scripting.executeScript({ target: { tabId }, files: PAGE_FILES }), ms, "no answer");
        return await send();
      } catch {
        return null;
      }
    }
  }

  return {
    async list(req) {
      const at = await front();
      if (!at) return { ok: false, error: "not_in_front" };
      if (at.why) return { ok: false, error: at.why };
      const page = await askPage(at.tab.id, { type: "TARY_HANDS_LIST", max: Number(req.max) || 120 }, LIST_MS, false);
      if (!page?.ok) return { ok: false, error: page?.error || "no_answer" };
      return {
        ok: true,
        tabId: at.tab.id,
        title: String(at.tab.title || "").slice(0, 100),
        url: at.url.split(/[?#]/)[0].slice(0, 200),
        loading: at.tab.status === "loading",
        items: page.items,
        hidden: page.hidden || 0,
        // Her way between his open tabs; tabs on never-act sites are not mentioned.
        tabs: at.win.tabs.filter((t) => !t.active && !closedTab(t)).slice(0, 15).map((t) => ({ id: t.id, title: String(t.title || "").slice(0, 60) })),
      };
    },

    async use(req) {
      const at = await front();
      if (!at) return { ok: false, error: "not_in_front" };
      if (at.tab.id !== req.tabId) return { ok: false, error: "tab_changed" };
      if (at.why) return { ok: false, error: at.why };
      if (req.action === "tab") {
        const to = at.win.tabs.find((t) => t.id === req.toTab);
        if (!to) return { ok: false, error: "stale_target" };
        const why = closedTab(to);
        if (why) return { ok: false, error: why };
        await chromeApi.tabs.update(to.id, { active: true });
        return { ok: true, changed: true };
      }
      if (req.action === "back" || req.action === "reload") {
        await (req.action === "back" ? chromeApi.tabs.goBack(at.tab.id) : chromeApi.tabs.reload(at.tab.id)).catch(() => undefined);
        return { ok: true, changed: true };
      }
      let opened = false;
      const onNew = () => { opened = true; };
      chromeApi.tabs.onCreated.addListener(onNew);
      try {
        const res = (await askPage(at.tab.id, { type: "TARY_HANDS_USE", elementId: req.elementId, action: req.action, text: req.text }, ACT_MS, true)) || { ok: false, error: "no_answer" };
        // The page leaving is what took the reply with it: that is the result, not a failure.
        if (res.error === "unknown_outcome") {
          const now = await chromeApi.tabs.get(at.tab.id).catch(() => null);
          const url = now?.pendingUrl || now?.url || "";
          if (now && (url !== at.url || now.status === "loading")) return { ok: true, changed: true };
          return res;
        }
        // A link made to open a new tab is stopped by the pop-up blocker when no hand clicked it.
        if (res.ok && res.newTab && !opened && !closed(res.newTab)) {
          await chromeApi.tabs.create({ url: res.newTab, openerTabId: at.tab.id });
          return { ok: true, changed: true, newTab: undefined };
        }
        return { ...res, newTab: undefined, changed: res.changed || opened };
      } finally {
        chromeApi.tabs.onCreated.removeListener(onNew);
      }
    },

    /** What her last click by eye really landed on, as the page saw it. */
    async pressed() {
      const at = await front();
      if (!at) return { ok: false };
      if (at.why) return { ok: false, error: at.why };
      return (await askPage(at.tab.id, { type: "TARY_HANDS_PRESSED" }, 400, false)) || { ok: false };
    },
  };
}

/** Keeps one connection to her hands while they are listening. */
export function startPcLink(chromeApi, safety, opts = {}) {
  const Socket = opts.WebSocket || globalThis.WebSocket;
  const ops = createPageOps(chromeApi, safety);
  let ws = null;
  let lastTry = 0;
  let cfg;

  async function connect() {
    if (ws || Date.now() - lastTry < 1500) return;
    lastTry = Date.now();
    cfg = cfg || (await readLinkKey(chromeApi, opts.fetch));
    if (!cfg || ws) return;
    // Knock first: most of the time she is not listening, and a refused WebSocket shows up as a red
    // error on Chrome's extensions page while a refused fetch does not. Any answer means someone is there.
    const knock = opts.knock || ((url) => fetch(url, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(1000) }));
    try {
      await knock(`http://127.0.0.1:${cfg.port}/`);
    } catch {
      return;
    }
    if (ws) return;
    let mine;
    try {
      mine = new Socket(`ws://127.0.0.1:${cfg.port}/tary-page-link`);
    } catch {
      return;
    }
    ws = mine;
    const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
    let theirs = "";
    let trusted = false;
    let over = false;
    const drop = () => {
      over = true;
      clearTimeout(tooSlow);
      if (ws === mine) ws = null;
      try { mine.close(); } catch { /* already closed */ }
    };
    // Whoever is there must prove the key quickly, or the line is closed and she tries again later.
    const tooSlow = setTimeout(() => !trusted && drop(), opts.handshakeMs ?? HANDSHAKE_MS);
    mine.onclose = drop;
    mine.onerror = drop;
    const say = (o) => { if (!over && mine.readyState === 1) mine.send(JSON.stringify(o)); };
    const hear = async (ev) => {
      if (over) return;
      let m;
      try { m = JSON.parse(String(ev.data)); } catch { return drop(); }
      if (!m || typeof m !== "object") return drop();
      if (!trusted) {
        if (m.t === "hello" && typeof m.nonce === "string" && NONCE.test(m.nonce) && !theirs) {
          theirs = m.nonce;
          return say({ t: "hello", nonce, mac: await proof(cfg.key, `page:${theirs}:${nonce}`) });
        }
        if (m.t === "ok" && theirs && sameProof(m.mac, await proof(cfg.key, `hands:${nonce}:${theirs}`)) && !over) {
          trusted = true;
          clearTimeout(tooSlow);
          return;
        }
        return drop();
      }
      if (m.t === "ping") return say({ t: "pong" });
      const op = Object.hasOwn(ops, m.op) ? ops[m.op] : null;
      let out;
      try {
        out = op ? await op(m) : { ok: false, error: "unknown_op" };
      } catch (err) {
        out = { ok: false, error: String(err?.message || err).slice(0, 120) };
      }
      say({ ...out, id: m.id });
    };
    // Until the key is proved, one message at a time: a proof still being worked out is never overtaken.
    let line = Promise.resolve();
    mine.onmessage = (ev) => (trusted ? hear(ev) : (line = line.then(() => hear(ev)).catch(drop)));
  }

  const tryNow = () => void connect();
  chromeApi.windows.onFocusChanged.addListener(tryNow);
  chromeApi.tabs.onActivated.addListener(tryNow);
  chromeApi.tabs.onUpdated.addListener(tryNow);
  chromeApi.runtime.onStartup.addListener(tryNow);
  chromeApi.alarms?.onAlarm.addListener(tryNow);
  void readLinkKey(chromeApi, opts.fetch).then((found) => {
    if (!found) return;
    cfg = found;
    chromeApi.alarms?.create("tary-pc-link", { periodInMinutes: 0.5 });
    tryNow();
  });
  return { connect };
}
