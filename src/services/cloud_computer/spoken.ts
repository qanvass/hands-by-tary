/**
 * Reading what he just said, for one purpose: may she act now? His words stay in memory for the
 * moment and are never written down.
 *
 * Speech arrives in small pieces ("Stop", " don't", " click that"), so the pieces of one breath are
 * read together: the rest of the sentence that stopped her is not a new request.
 */

/** Words people put in front: "please don't", "okay, stop", "actually no". */
const FILLER = "(?:(?:please|just|hey|okay|ok|tary|oh|um|uh|well|actually|sorry|yeah|yes|you)\\W+)*";

/**
 * Words that stop her at once, even when the service does not report an interruption. "Don't" counts
 * wherever it is said, except where it only adds to a request ("open Chrome and don't close Notepad").
 */
export const STOP_WORDS = new RegExp(
    `\\b(?:stop|hold on|hold up|hang on|cancel|abort|halt|enough|never ?mind)\\b|(?:^|[.,;!?])\\W*${FILLER}(?:wait|no|nope)\\b|\\bno,? (?:wait|no)\\b|\\bwait,? no\\b|(?<!\\b(?:and|but|why|also)\\s+)\\b(?:don't|dont|do not)\\b`,
    "i"
);
const EVERY_STOP = new RegExp(STOP_WORDS.source, "gi");
/** "open Chrome and" + "don't close Notepad": the piece only adds to the request. */
const ADDS_TO_IT = /\b(?:and|but|why|also)\s*$/i;

/** Phones and speech services write curly apostrophes; the rules below know only the plain one. */
export const plainWords = (text: string): string => String(text || "").replace(/[‘’ʼ`´]/g, "'");

/**
 * What is left of a breath after the word that stopped her. "Stop Tary", "cancel the download" and
 * "don't click that" are all one clause: the rest of it is about what to stop, not a new request.
 * "No, open the other one" and "stop, then open Notepad" do go on to ask for something.
 */
function afterStop(stop: string, rest: string): string {
    if (/\b(wait|no|nope)$/i.test(stop)) return rest;
    const next = rest.search(/[,.;!?]|\b(instead|but|then|and)\b/i);
    return next < 0 ? "" : rest.slice(next);
}

/** What he said after his last stop, or null when he did not stop her. */
export function sinceStop(text: string): string | null {
    const said = plainWords(text);
    const last = [...said.matchAll(EVERY_STOP)].at(-1);
    return last ? afterStop(last[0], said.slice(last.index! + last[0].length)) : null;
}

/** Clauses about not doing something, about leaving things alone, or about himself: never a request. */
const NOT_A_REQUEST =
    /\b(?:don't|dont|do not|not|never|quit|(?:is|was|are|were|does|did|has|have|had|ca|wo|should|could|would)n't|let me|i'?ll|i'm|i am|i was|i have|i've|we|he's|she's|they're|leave|keep (?!\w+ing\b)|go away|back off|get off|get out|get away|take it easy|take your time|give me an?|i (?:need|want) an? (?:second|sec|minute|moment|break)|(?:can|could|will|would|do|did) you (?:hear|see|understand|know|mean|think))\b[^,.;!?]*/gi;
/** Enough on its own to answer "shall I?", but not in the breath that stopped her. */
const YES_WORDS = /\b(yes|yeah|yep)\b/i;
const GO_WORDS =
    /\b(go|continue|carry on|resume|proceed|keep \w+ing|again|open|click|press|type|write|search|find|look|check|read|show|play|pause|scroll|close|minimi[sz]e|put|make|turn|set|move|delete|send|start|try|do (?:it|this|that|the)|pick|choose|select|use|change|add|remove|fill|copy|paste|save|download|switch|skip|mute|unmute|bring|give|tell|take|get|run|launch|help|next|back|up|down|other|instead|the one|i want|i need|i'?d like|i would like|let's|refresh|reload|zoom|maximi[sz]e|restart|rewind|fast forward|visit|hit|enter|submit|log|sign me|drag|swipe|reply|answer|louder|quieter|faster|slower|full ?screen|list|create|build|populate|fix|correct|clear|undo|browse|navigate|finish|complete|whatever|whichever|your choice|you pick|you choose|any (?:ten|\d+|of them|ones?)|number (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)|what's on|what is on|on the (?:left|right|top|bottom)|(?:that|this|the \w+) one)\b/i;

/**
 * Does this ask her for something? Strict: talk in the room is not a yes, and neither is "please" or
 * "okay" alone. `stopping`: these words came in the breath that stopped her, where "yeah" is no request either.
 */
export function asksFor(text: string, stopping = false): boolean {
    const said = plainWords(text).replace(/\bwhy don't (you|we)\b/gi, " ").replace(NOT_A_REQUEST, " ");
    return GO_WORDS.test(said) || (!stopping && YES_WORDS.test(said));
}

/** The pieces of one breath. A pause longer than this starts a new sentence. */
const SAME_BREATH_MS = 2000;

/** What she is waiting for before she may act. */
export type Waiting =
    /** Nothing: he has asked for something. */
    | null
    /** A request (the start of a session, a reconnect, or he spoke over her). She can be quicker than his written words, so they are given a moment to arrive. */
    | "words"
    /** A clear request or "go" (he said stop, or took the mouse). */
    | "request";

export class Spoken {
    private breath = "";
    /** The word that stopped her, when this breath had one. */
    private stop = "";
    private at = -Infinity;
    waiting: Waiting = "words";
    constructor(private readonly now: () => number = Date.now) {}

    /** She must hear a request again before she acts: what he said before this does not count. A stronger wait is never weakened. */
    wait(forWhat: "words" | "request"): void {
        if (this.waiting !== "request") this.waiting = forWhat;
        this.breath = this.stop = "";
    }

    /** One piece of his speech. True when it just told her to stop. */
    hear(words: string): boolean {
        const piece = plainWords(words);
        const t = this.now();
        if (t - this.at > SAME_BREATH_MS) this.breath = this.stop = "";
        this.at = t;
        const joined = (this.breath + piece).slice(-600);
        // In the joined breath ("sto", "p"), or at the start of this piece (" no" after a finished sentence).
        const last = [...joined.matchAll(EVERY_STOP)].at(-1);
        const alone = last ? null : STOP_WORDS.exec(piece);
        const here = alone && /do(n't|nt| not)$/i.test(alone[0]) && ADDS_TO_IT.test(this.breath) ? null : alone;
        const stopped = Boolean(last || here);
        if (last) {
            this.stop = last[0];
            this.breath = joined.slice(last.index! + last[0].length);
        } else if (here) {
            this.stop = here[0];
            this.breath = piece.slice(here.index + here[0].length);
        } else this.breath = joined;
        if (stopped) this.waiting = "request";
        // Read again with every piece: "wait, give me" may still turn out to be "wait, give me a second".
        if (this.stop) this.waiting = asksFor(afterStop(this.stop, this.breath), true) ? null : "request";
        else if (this.waiting && asksFor(this.breath)) this.waiting = null;
        return stopped;
    }
}
