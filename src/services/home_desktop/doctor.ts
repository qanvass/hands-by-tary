/**
 * A setup check that never starts talk, listen or a job, and never prints a key.
 * Missing Chrome pairing is a warning: she can still work the desktop by sight and Windows controls.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readPageLinkKey } from "./page_link.js";

export type DoctorLine = { level: "ok" | "warn" | "fail"; text: string };

export type DoctorReport = { ok: boolean; lines: DoctorLine[] };

const chromeCandidates = (env: NodeJS.ProcessEnv): string[] =>
    [
        env.PROGRAMFILES && path.join(env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
        env["PROGRAMFILES(X86)"] && path.join(env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe"),
        env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
    ].filter((p): p is string => Boolean(p));

function keyPresent(packageRoot: string, env: NodeJS.ProcessEnv): boolean {
    if (String(env.GEMINI_API_KEY || "").trim()) return true;
    const file = path.join(packageRoot, ".env");
    if (!existsSync(file)) return false;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*GEMINI_API_KEY\s*=\s*(.*)\s*$/);
        if (m && m[1].replace(/^["']|["']$/g, "").trim()) return true;
    }
    return false;
}

export function runDoctor(opts: {
    packageRoot: string;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    nodeVersion?: string;
    chromePaths?: string[];
}): DoctorReport {
    const env = opts.env ?? process.env;
    const platform = opts.platform ?? process.platform;
    const nodeVersion = opts.nodeVersion ?? process.versions.node;
    const root = opts.packageRoot;
    const lines: DoctorLine[] = [];
    const add = (level: DoctorLine["level"], text: string) => lines.push({ level, text });

    if (platform === "win32") add("ok", "This is Windows.");
    else add("fail", "Hands by Tary runs on Windows 10 or 11.");

    const major = Number(String(nodeVersion).split(".")[0]);
    if (major >= 22) add("ok", `Node ${nodeVersion} is new enough.`);
    else add("fail", `Node 22 or newer is needed. This is Node ${nodeVersion}.`);

    if (existsSync(path.join(root, "dist", "hands.js"))) add("ok", "The package is built.");
    else add("fail", "The package is not built. Run npm run build.");

    const helper = path.join(root, "scripts", "home_desktop", "home_hands.ps1");
    const native = path.join(root, "scripts", "home_desktop", "HomeHands.cs");
    if (existsSync(helper) && existsSync(native)) add("ok", "The Windows helper is in place.");
    else add("fail", "scripts/home_desktop is missing the Windows helper.");

    if (existsSync(path.join(root, ".env"))) add("ok", "A .env file is here.");
    else add("fail", "No .env file. Copy .env.example to .env and put your Gemini key in it.");

    if (keyPresent(root, env)) add("ok", "A Gemini key is set. The key itself is not shown.");
    else add("fail", "GEMINI_API_KEY is missing. Put it in .env yourself.");

    if (existsSync(path.join(root, "extension", "manifest.json"))) add("ok", "The Chrome extension folder is here.");
    else add("fail", "The Chrome extension folder is missing.");

    const pairFile = path.join(root, "extension", "link-key.json");
    if (readPageLinkKey(pairFile)) add("ok", "The Chrome extension is paired.");
    else add("warn", "Chrome is not paired yet. Run npm run pair, then load the extension. Desktop work still runs without it.");

    const chrome = (opts.chromePaths ?? chromeCandidates(env)).some((p) => existsSync(p));
    if (chrome) add("ok", "Google Chrome is installed.");
    else add("warn", "Google Chrome was not found in the usual folders. Desktop apps still work.");

    return { ok: lines.every((line) => line.level !== "fail"), lines };
}

export function formatDoctor(report: DoctorReport): string {
    const mark = { ok: "ok", warn: "note", fail: "need" } as const;
    const body = report.lines.map((line) => `[${mark[line.level]}] ${line.text}`).join("\n");
    return `${body}\n${report.ok ? "Ready. Talk, listen and jobs still wait for you to start them." : "Not ready yet. Fix the lines marked need."}`;
}
