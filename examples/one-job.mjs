// One job from your own program. This moves the real mouse: run it only when you mean to.
//   $env:GEMINI_API_KEY is needed. node examples/one-job.mjs "Open Notepad and type hello"
// In another project, import from "hands-by-tary" instead.
import { createGeminiEyes, createGeminiLive, newHomeRun, openPageLink, openWindowsDesktop, readPageLinkKey, runHomeJob, withPageLink } from "../dist/index.js";

const key = process.env.GEMINI_API_KEY;
const goal = process.argv.slice(2).join(" ");
if (!key || !goal) throw new Error("Set GEMINI_API_KEY and say what to do.");

process.env.HOME_HANDS_USE_CONTROLS ??= "1"; // numbered buttons, not only clicks by eye
const log = (line) => console.log(line);
const pc = await openWindowsDesktop({ log });
const pageKey = readPageLinkKey(); // the file named by HOME_HANDS_PAGE_LINK_KEY, if any
const link = pageKey ? await openPageLink(pageKey, log) : null;
const desktop = link ? withPageLink(pc, link, log) : pc;
try {
    const run = newHomeRun(desktop, createGeminiEyes(key), goal, log, () => desktop.foreground(), () => desktop.elements());
    const result = await runHomeJob(run, { maxSteps: 30, live: createGeminiLive(key) });
    console.log(result.status, result.text); // only "done" was confirmed on screen
} finally {
    link?.close();
    desktop.close();
}
