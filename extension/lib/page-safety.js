/**
 * Page-action safety rules shared by the page script and the background script (and tests).
 * Plain script: assigns globalThis.TaryPageSafety (content scripts can't import modules).
 */
(function (root) {
  // Sites where Tary never acts, captures, or reads fields: money, identity, passwords, account security.
  // The list is lib/never-act.json (loaded as lib/never-act-list.js, which must run before this file).
  // Every listed domain covers its subdomains. With no list, every site is refused.
  function neverActDomains(list) {
    const out = new Set();
    if (!list || typeof list !== "object") return out;
    for (const g of Array.isArray(list.groups) ? list.groups : []) {
      for (const name of g.names || []) for (const tld of g.tlds || []) out.add(`${name}.${tld}`.toLowerCase());
    }
    for (const d of Array.isArray(list.domains) ? list.domains : []) out.add(String(d).toLowerCase());
    return out;
  }

  const DENY_DOMAINS = neverActDomains(root.TaryNeverActList);

  function isDeniedHost(hostname) {
    const h = String(hostname || "").toLowerCase().replace(/\.$/, "");
    if (!h || !DENY_DOMAINS.size) return true;
    const labels = h.split(".");
    for (let i = 0; i < labels.length - 1; i++) if (DENY_DOMAINS.has(labels.slice(i).join("."))) return true;
    return false;
  }

  function isDeniedUrl(url) {
    try {
      const u = new URL(String(url || ""));
      if (u.protocol !== "http:" && u.protocol !== "https:") return true;
      return isDeniedHost(u.hostname);
    } catch {
      return true;
    }
  }

  const SECRET_FIELD_RE =
    /(pass(word|wd|code)?|pwd|pin\b|cvv|cvc|csc|security.?code|card.?(number|no)|cc.?(num|number)|credit|debit|iban|routing|account.?(number|no)|acct|ssn|social.?security|tax.?id|\bein\b|otp|one.?time|2fa|mfa|verification.?code|auth.?code|totp|secret|api.?key|token)/i;

  /** A field Tary may never type into, judged by type, autocomplete and its names/labels. */
  function isSecretField(desc) {
    const type = String(desc?.type || "").toLowerCase();
    if (type === "password" || type === "hidden" || type === "file") return true;
    const ac = String(desc?.autocomplete || "").toLowerCase();
    if (/^(cc-|current-password|new-password|one-time-code)/.test(ac) || /\b(cc-[a-z-]+|one-time-code|current-password|new-password)\b/.test(ac)) return true;
    const words = [desc?.name, desc?.id, desc?.label, desc?.names, desc?.placeholder, desc?.ariaLabel].map((x) => String(x || "")).join(" ");
    return SECRET_FIELD_RE.test(words);
  }

  function luhnOk(digits) {
    let sum = 0;
    let dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = digits.charCodeAt(i) - 48;
      if (dbl) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
      dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  /** Text that must never be typed: card numbers and SSNs. */
  function secretLikeValue(value) {
    const v = String(value || "");
    for (const m of v.match(/(?:\d[ -]?){13,19}/g) || []) {
      const digits = m.replace(/\D/g, "");
      if (digits.length >= 13 && digits.length <= 19 && luhnOk(digits)) return "a card number";
    }
    if (/\b\d{3}-\d{2}-\d{4}\b/.test(v)) return "a Social Security number";
    return null;
  }

  const CONFIRM_LABEL_RE =
    /\b(submit|send|post|publish|tweet|reply|comment|share|pay|payment|buy|purchase|order|checkout|check out|place order|book|reserve|donate|subscribe|sign up|register|join|confirm|agree|accept|approve|transfer|withdraw|deposit|delete|remove|cancel (?:subscription|order|account)|unsubscribe|close account|sign out|log out|logout)\b/i;

  /** A click that changes something outside the page, so it is left to him. */
  function clickNeedsConfirm(desc) {
    const tag = String(desc?.tagName || "").toLowerCase();
    const type = String(desc?.type || "").toLowerCase();
    if (type === "submit" || (tag === "button" && desc?.inForm && (type === "" || type === "submit"))) return true;
    if (tag === "input" && type === "image") return true;
    return CONFIRM_LABEL_RE.test(String(desc?.label || ""));
  }

  const CAPTCHA_FRAME_RE = /(recaptcha|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs|funcaptcha|captcha-delivery|geo\.captcha|perimeterx|px-cloud)/i;

  /** An embedded robot-check frame: she never reads it, gets IDs in it, or clicks inside it. */
  function isCaptchaFrameUrl(url) {
    return CAPTCHA_FRAME_RE.test(String(url || ""));
  }

  root.TaryPageSafety = { isDeniedHost, isDeniedUrl, isSecretField, secretLikeValue, clickNeedsConfirm, isCaptchaFrameUrl };
})(typeof globalThis !== "undefined" ? globalThis : this);
