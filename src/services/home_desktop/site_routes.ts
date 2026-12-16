/**
 * What Tary has learned about getting around each website: a short list of tips per site
 * ("the play button is not in the controls list here; press K"), kept on this PC only.
 *
 * Different sites need different routes to their buttons. The first time she works a site out
 * she saves the route that worked; the next time she is on that site the tips are put in front
 * of her with the page's controls, so she starts with the fastest way instead of finding it again.
 * Tips are plain words about buttons and keys. Anything that looks like a secret is refused.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const MAX_TIPS_PER_SITE = 8;
export const MAX_TIP_LENGTH = 200;

/** Routes that are true of a site for everyone, so she does not have to discover them. */
const BUILT_IN: Record<string, string[]> = {
    "youtube.com": ["Player keys: K play/pause, M mute, F full screen, J and L back/forward 10 s, / puts the cursor in search."],
    "netflix.com": ["Player keys: Space play/pause, M mute, F full screen, arrow keys seek."],
    "twitch.tv": ["Player keys: Space play/pause, M mute, F full screen."],
};

/** "www.Example.com/a/b" or "https://example.com" → "example.com". "" when it is not a site. */
export function siteOf(page: string): string {
    const raw = String(page || "").trim();
    if (!raw || /\s/.test(raw)) return "";
    try {
        const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, "");
        return host.includes(".") ? host : "";
    } catch {
        return "";
    }
}

/** The address of the page in a controls list ("page: ..." line), or "". */
export function pageIn(controls: string): string {
    return /^page: (.+)$/m.exec(String(controls || ""))?.[1]?.trim() || "";
}

function looksSecret(text: string): boolean {
    return /\b(password|passcode|passphrase|pin code|cvv|card number|ssn|social security|api[ _-]?key|token|secret)\b/i.test(text) || /\d{6,}/.test(text.replace(/[\s-]/g, ""));
}

export interface SiteRoutes {
    /** Tips for the site this page is on, as a block to put after the controls list ("" when none). */
    notesFor(page: string): string;
    /** Save one tip for the site. Returns what happened, in words for her. */
    remember(page: string, tip: string): string;
}

export function openSiteRoutes(file: string): SiteRoutes {
    type Store = Record<string, { tips: Array<{ text: string; at: string }> }>;
    const load = (): Store => {
        try {
            const data = JSON.parse(readFileSync(file, "utf8"));
            return data && typeof data === "object" && !Array.isArray(data) ? (data as Store) : {};
        } catch {
            return {};
        }
    };
    const tipsFor = (site: string): string[] => {
        const own = (load()[site]?.tips || []).map((t) => String(t?.text || "")).filter(Boolean);
        const builtIn = Object.entries(BUILT_IN).find(([host]) => site === host || site.endsWith(`.${host}`))?.[1] || [];
        return [...builtIn, ...own];
    };
    return {
        notesFor(page) {
            const site = siteOf(page);
            if (!site) return "";
            const tips = tipsFor(site);
            return tips.length ? `\n\nWhat is already known about ${site} (use these routes first):\n${tips.map((t) => `- ${t}`).join("\n")}` : "";
        },
        remember(page, tip) {
            const site = siteOf(page);
            const text = String(tip || "").replace(/\s+/g, " ").trim().slice(0, MAX_TIP_LENGTH);
            if (!site) return "not saved: I do not know which website this is";
            if (text.length < 8) return "not saved: the tip is too short to help later";
            if (looksSecret(text)) return "not saved: a tip is about buttons and keys, never a password, code or number";
            const store = load();
            const tips = (store[site]?.tips || []).filter((t) => t?.text && t.text.toLowerCase() !== text.toLowerCase());
            tips.push({ text, at: new Date().toISOString() });
            store[site] = { tips: tips.slice(-MAX_TIPS_PER_SITE) };
            try {
                mkdirSync(path.dirname(file), { recursive: true });
                const tmp = `${file}.tmp`;
                writeFileSync(tmp, JSON.stringify(store, null, 2));
                renameSync(tmp, file);
            } catch (err: any) {
                return `not saved: ${String(err?.message || err).slice(0, 80)}`;
            }
            return `saved for ${site}`;
        },
    };
}

export function siteRoutesExist(file: string): boolean {
    return existsSync(file);
}
