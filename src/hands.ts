/**
 * Hands by Tary: Tary's hands on your own Windows PC.
 *
 *   node dist/hands.js --talk            talk to her; she watches the screen and works
 *   node dist/hands.js --goal "..."      do one typed job, then exit
 *   node dist/hands.js --listen          wait for "Hey Tary", then open a talk
 *   node dist/hands.js --doctor          check setup; does not start talk, listen or a job
 *
 * Keys come from the environment or the .env file in this folder, and are never printed.
 * Each run's log goes to %LOCALAPPDATA%\HandsByTary\runs\<id>\ (typed jobs also keep their screenshots).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGeminiEyes } from "./services/cloud_computer/gemini_eyes.js";
import { createGeminiLive } from "./services/cloud_computer/gemini_live.js";
import { liveHandsEnabled, useControlsEnabled } from "./services/cloud_computer/desktop.js";
import { forLog, logDetail } from "./services/cloud_computer/privacy.js";
import { runTalkSession } from "./services/cloud_computer/talk_session.js";
import { openEars } from "./services/home_desktop/ears.js";
import { openWindowsDesktop } from "./services/home_desktop/windows_desktop.js";
import { createTaryVoice } from "./services/home_desktop/voice.js";
import { openSiteRoutes } from "./services/home_desktop/site_routes.js";
import { openPageLink, readPageLinkKey, withPageLink } from "./services/home_desktop/page_link.js";
import { startWakeWord } from "./services/home_desktop/wake.js";
import { formatDoctor, runDoctor } from "./services/home_desktop/doctor.js";
import { HOME_PC_TALK_NOTE, describeCall, latestWish, talkRefusal, newHomeRun, recordingDesktop, runHomeJob, type HomeRun } from "./services/home_desktop/agent.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, "..");
const MAX_STEPS = Number(process.env.HOME_HANDS_MAX_STEPS || 30);

function keyFrom(file: string, key: string): string {
    if (!existsSync(file)) return "";
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, "").trim();
    }
    return "";
}

for (const name of ["GEMINI_API_KEY", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID"]) {
    if (process.env[name]) continue;
    const value = keyFrom(path.join(packageRoot, ".env"), name);
    if (value) process.env[name] = value;
}
const geminiKey = String(process.env.GEMINI_API_KEY || "");
if (!process.env.HOME_HANDS_USE_CONTROLS) process.env.HOME_HANDS_USE_CONTROLS = "1";
// The Chrome extension, once paired (npm run pair makes this key file).
const pairFile = path.join(packageRoot, "extension", "link-key.json");
if (!process.env.HOME_HANDS_PAGE_LINK_KEY && existsSync(pairFile)) process.env.HOME_HANDS_PAGE_LINK_KEY = pairFile;
const runsDir = path.join(process.env.LOCALAPPDATA || process.env.TEMP || packageRoot, "HandsByTary", "runs");

/** What she has learned about each website's buttons; on this PC only. */
const siteRoutes = openSiteRoutes(path.join(runsDir, "site_routes.json"));

function runDir(id: string): string {
    const dir = path.join(runsDir, id);
    mkdirSync(dir, { recursive: true });
    return dir;
}

async function doJob(id: string, goal: string, prior: HomeRun | null, resume: boolean, onLog: (l: string) => void) {
    const dir = runDir(id);
    const logFile = path.join(dir, "log.txt");
    const log = (line: string) => {
        console.log(line);
        try {
            appendFileSync(logFile, line + "\n");
        } catch {
            /* ignore */
        }
        onLog(line);
    };
    // In Chrome, a job reads and presses pages through her own extension too (HOME_HANDS_PAGE_LINK_KEY).
    // Not when he said yes to a stopped step: then she presses that one thing as Windows shows it.
    const pageKey = resume ? null : readPageLinkKey();
    const [pc, pageLink] = await Promise.all([
        openWindowsDesktop({ log }),
        pageKey ? openPageLink(pageKey, log) : Promise.resolve(null),
    ]);
    const desktop = pageLink ? withPageLink(pc, pageLink, log) : pc;
    try {
        let run: HomeRun;
        if (resume && prior?.session.pending) {
            run = prior;
            run.session.desktop = recordingDesktop(desktop, dir);
            run.session.guard = newHomeRun(desktop, run.session.eyes, goal, log, () => desktop.foreground()).session.guard;
            run.session.describe = () => desktop.elements();
        } else {
            run = newHomeRun(recordingDesktop(desktop, dir), createGeminiEyes(geminiKey), goal, log, () => desktop.foreground(), () => desktop.elements(), siteRoutes);
        }
        log(`job ${id} ${resume ? "continue" : "run"} on ${desktop.width}x${desktop.height}: ${forLog(goal)}`);
        const live = liveHandsEnabled() ? createGeminiLive(geminiKey) : undefined;
        if (live) log("streaming hands on (HOME_HANDS_LIVE=1)");
        const result = await runHomeJob(run, { maxSteps: MAX_STEPS, resume, live });
        writeFileSync(path.join(dir, "result.json"), JSON.stringify(result, null, 2));
        return { run, result };
    } finally {
        pageLink?.close();
        desktop.close();
    }
}

/** `--talk`: he talks to her hands. Started on purpose only (a shortcut he clicks); or by "Hey Tary" when --listen is running. */
async function talk(): Promise<number> {
    const id = `talk-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
    const dir = runDir(id);
    const logFile = path.join(dir, "log.txt");
    const log = (line: string) => {
        console.log(line);
        try {
            appendFileSync(logFile, line + "\n");
        } catch {
            /* ignore */
        }
    };
    // Start Windows hands, Chrome page link, and microphone/speakers in parallel so talk mode opens immediately.
    const pageKey = readPageLinkKey();
    const [pcRes, pageRes, earsRes] = await Promise.allSettled([
        openWindowsDesktop({ log }),
        pageKey ? openPageLink(pageKey, log) : Promise.resolve(null),
        openEars({ log }),
    ]);
    const pc = pcRes.status === "fulfilled" ? pcRes.value : null;
    const pageLink = pageRes.status === "fulfilled" ? pageRes.value : null;
    const ears = earsRes.status === "fulfilled" ? earsRes.value : null;
    if (!pc) {
        ears?.close();
        pageLink?.close();
        throw (pcRes as PromiseRejectedResult).reason;
    }
    const desktop = pageLink ? withPageLink(pc, pageLink, log) : pc;
    if (!ears) {
        pageLink?.close();
        desktop.close();
        console.log(`\nTALK could not start: ${String((earsRes as PromiseRejectedResult).reason?.message || (earsRes as PromiseRejectedResult).reason)}`);
        return 2;
    }
    try {
        // No screenshots are saved in talk mode: his screen and voice are streamed, not kept.
        // A longer list than a queued job gets (in a browser the first 30-odd entries are its own tabs and toolbar, which crowded the page's buttons out), but less time: in a conversation a late answer costs more.
        const run = newHomeRun(desktop, createGeminiEyes(geminiKey), "", log, () => desktop.foreground(), () => desktop.elements(120, 800), siteRoutes);
        run.session.safetyNote = HOME_PC_TALK_NOTE;
        // What he said in the last minute: only so she may close or use a window he names. Memory only, never written.
        let heard: Array<{ at: number; text: string }> = [];
        const recentWords = () => {
            heard = heard.filter((h) => Date.now() - h.at < 60_000);
            return heard.map((h) => h.text).join(" ");
        };
        run.session.guard = async (call) => {
            const a = call.args || {};
            const px = call.name === "drag_and_drop" ? [a.start_x, a.start_y] : [a.x, a.y];
            const hasPoint = ["click", "double_click", "right_click", "middle_click", "drag_and_drop"].includes(call.name) && px[0] != null && px[1] != null;
            // Mouse actions inspect their actual target at the press. Only keyboard input needs a binding to the focused text box.
            const lookOnly = hasPoint || ["scroll", "move", "open_url", "open_app", "wait", "take_screenshot"].includes(call.name)
                || (call.name === "use_control" && String(a.action || "click").toLowerCase() !== "set_text");
            const [front, at] = await Promise.all([
                desktop.foreground(lookOnly).catch(() => ""),
                hasPoint ? desktop.windowAt(Number(px[0]), Number(px[1])).catch(() => "") : Promise.resolve(""),
            ]);
            const refused = talkRefusal(call, front, at, recentWords(), latestWish(heard));
            if (refused) run.onLog?.(`guard: ${logDetail() ? refused.slice(0, 140) : `refused ${call.name} in this window`}`);
            return refused;
        };
        const elevenKey = String(process.env.ELEVENLABS_API_KEY || "").trim();
        const elevenVoice = String(process.env.ELEVENLABS_VOICE_ID || "").trim();
        const voice =
            elevenKey && elevenVoice && process.env.HOME_TALK_VOICE !== "builtin"
                ? createTaryVoice({ apiKey: elevenKey, voiceId: elevenVoice, play: (pcm) => ears.play(pcm), log, model: process.env.HOME_TALK_VOICE_MODEL || undefined })
                : undefined;
        log(voice ? "voice: her ElevenLabs voice" : "voice: stand-in (no ElevenLabs key and voice id set); it introduces itself as Tary's assistant");
        log(`talk session ${id} on ${desktop.width}x${desktop.height}. Escape twice, or say "that's all", ends it.`);
        const out = await runTalkSession(run.session, createGeminiLive(geminiKey), ears, {
            useControls: useControlsEnabled(),
            // Opened by "Hey Tary": if nobody then speaks to her, she closes instead of watching on.
            firstWordMs: Number(process.env.HOME_TALK_FIRST_WORD_S || 0) * 1000 || undefined,
            stopped: () => desktop.stopped(),
            resume: () => desktop.resume(),
            describeCall,
            log: (line) => run.onLog?.(line),
            openUrl: (url) => desktop.openUrl(url),
            front: () => desktop.foreground(true),
            mouseBusy: () => desktop.mouseBusy(),
            onHeard: (text) => heard.push({ at: Date.now(), text }),
            voice,
            rememberRoute: (tip) => siteRoutes.remember(run.page?.() || "", tip),
        });
        console.log(`\nTALK ended (${out.reason}, ${out.steps} steps): ${out.text}`);
        return out.reason === "error" || out.reason === "link_closed" ? 2 : 0;
    } finally {
        ears.close();
        pageLink?.close();
        desktop.close();
    }
}

async function main() {
    if (process.argv.includes("--doctor")) {
        const report = runDoctor({ packageRoot });
        console.log(formatDoctor(report));
        process.exit(report.ok ? 0 : 1);
    }
    if (!geminiKey) throw new Error("GEMINI_API_KEY is missing");
    if (process.argv.includes("--talk")) {
        const code = await talk();
        setTimeout(() => process.exit(code), 1200);
        return;
    }
    const i = process.argv.indexOf("--goal");
    if (i > 0) {
        const goal = process.argv.slice(i + 1).join(" ").trim();
        if (!goal) throw new Error("say what to do after --goal");
        const id = `local-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
        const { result } = await doJob(id, goal, null, false, () => undefined);
        console.log(`\nRESULT ${result.status} (${result.steps} steps): ${result.text}\nrecord: ${runDir(id)}`);
        process.exit(result.status === "done" ? 0 : 2);
    }
    if (process.argv.includes("--listen")) {
        startWakeWord(geminiKey, (line) => console.log(`[hands] ${line}`), { ...process.env, HOME_HANDS_WAKE_WORD: "1" });
        return;
    }
    console.log('Use --talk, --listen, --doctor, or --goal "what to do".');
    process.exit(1);
}

main().catch((err) => {
    console.error(`[hands] ${String(err?.message || err)}`);
    process.exit(1);
});
