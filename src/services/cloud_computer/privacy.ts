/**
 * What may be written to a log. By default only kinds of steps and how they ended: never typed text,
 * page addresses, window titles or her words about what is on the screen.
 * HOME_HANDS_LOG_DETAIL=1 adds names, addresses and her words, for tracing a miss. Typed text is never written.
 */
export function logDetail(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.HOME_HANDS_LOG_DETAIL === "1";
}

/** Words for the log: themselves with detail on, else only how many there were. */
export function forLog(text: string, most = 200): string {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (logDetail()) return t.slice(0, most);
    const n = t ? t.split(" ").length : 0;
    return `(${n} word${n === 1 ? "" : "s"}, not logged)`;
}
