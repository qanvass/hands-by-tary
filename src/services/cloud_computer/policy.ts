/** Rules for Tary's hands. No network, no keys, no desktop. */
import { keysOf } from "./keys.js";

const RISKY =
    /\b(password|passcode|one[- ]time|2fa|captcha|pay|payment|purchase|buy|checkout|submit|send|delete|uninstall|wire|transfer|card number|cvv|cvc|sign[- ]?in|log[- ]?in|sign[- ]?up|erase|publish|place (your )?order|order now|confirm order|empty (the )?(recycle bin|trash|bin)|factory reset|reset this pc|unsubscribe|permanently|donate|don.?t save|(remove|close|deactivate|disable|cancel) (my |your |this |the )?(account|subscription|membership|plan)|continue with (google|apple|facebook|microsoft|github|twitter|x|email|sso))\b/i;

export function denormalize(value: unknown, size: number): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    const px = Math.round((n / 1000) * size);
    return Math.max(0, Math.min(size - 1, px));
}

export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
    if (bytes.length < 24) return null;
    if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
}

export type SafetyDecision = "allow" | "confirm" | "block";

export function safetyOf(args: Record<string, unknown> | undefined, name: string): {
    decision: SafetyDecision;
    explanation: string;
} {
    const bag = args || {};
    const raw = (bag.safety_decision || bag.safetyDecision) as { decision?: string; explanation?: string } | undefined;
    const decision = String(raw?.decision || "").toLowerCase();
    const explanation = String(raw?.explanation || bag.intent || name || "That step needs you.");
    if (decision.includes("block")) return { decision: "block", explanation };
    if (decision.includes("confirm") || decision.includes("require")) return { decision: "confirm", explanation };
    // Read exactly as the hands will press them, so another spelling never slips past.
    const keys = keysOf({ name, args: bag }) || [];
    if (keys.includes("delete") || (keys.includes("enter") && (keys.includes("control") || keys.includes("win")))) {
        return { decision: "confirm", explanation: "That key press could send or delete something." };
    }
    // For use_control, `name` is the control she is about to press ("Send", "Delete account").
    const blob = `${name} ${explanation} ${String(bag.text || "")} ${typeof bag.name === "string" ? bag.name : ""}`;
    if (RISKY.test(blob)) return { decision: "confirm", explanation };
    const digits = String(bag.text || "").replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19) {
        return { decision: "confirm", explanation: "That looks like a card number. I will not type it." };
    }
    return { decision: "allow", explanation };
}
