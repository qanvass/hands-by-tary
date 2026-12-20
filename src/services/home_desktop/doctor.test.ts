import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatDoctor, runDoctor } from "./doctor.js";

function layout(opts: { built?: boolean; env?: string; paired?: boolean; chrome?: boolean } = {}) {
    const root = mkdtempSync(path.join(tmpdir(), "hands-doctor-"));
    mkdirSync(path.join(root, "scripts", "home_desktop"), { recursive: true });
    mkdirSync(path.join(root, "extension"), { recursive: true });
    writeFileSync(path.join(root, "scripts", "home_desktop", "home_hands.ps1"), "# helper\n");
    writeFileSync(path.join(root, "scripts", "home_desktop", "HomeHands.cs"), "// helper\n");
    writeFileSync(path.join(root, "extension", "manifest.json"), "{}\n");
    if (opts.built !== false) {
        mkdirSync(path.join(root, "dist"), { recursive: true });
        writeFileSync(path.join(root, "dist", "hands.js"), "// built\n");
    }
    if (opts.env !== undefined) writeFileSync(path.join(root, ".env"), opts.env);
    if (opts.paired) writeFileSync(path.join(root, "extension", "link-key.json"), JSON.stringify({ key: "a".repeat(64), port: 48918 }));
    const chrome = path.join(root, "chrome.exe");
    if (opts.chrome !== false) writeFileSync(chrome, "");
    return { root, chrome };
}

test("doctor says ready without printing the key, and does not start a job", () => {
    const secret = "secret-gemini-key-do-not-print";
    const { root, chrome } = layout({ env: `GEMINI_API_KEY=${secret}\n`, paired: true });
    try {
        const report = runDoctor({ packageRoot: root, env: {}, platform: "win32", nodeVersion: "22.11.0", chromePaths: [chrome] });
        const text = formatDoctor(report);
        assert.equal(report.ok, true);
        assert.match(text, /Ready/);
        assert.doesNotMatch(text, new RegExp(secret));
        assert.match(text, /wait for you to start them/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("doctor fails when the build or the key is missing, and only notes an unpaired Chrome", () => {
    const { root, chrome } = layout({ built: false, env: "GEMINI_API_KEY=\n", paired: false });
    try {
        const report = runDoctor({ packageRoot: root, env: {}, platform: "win32", nodeVersion: "22.0.0", chromePaths: [chrome] });
        const text = formatDoctor(report);
        assert.equal(report.ok, false);
        assert.match(text, /not built/);
        assert.match(text, /GEMINI_API_KEY is missing/);
        assert.match(text, /not paired yet/);
        assert.doesNotMatch(text, /link-key/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("doctor refuses a non-Windows machine and old Node", () => {
    const { root, chrome } = layout({ env: "GEMINI_API_KEY=present\n", paired: true });
    try {
        const report = runDoctor({ packageRoot: root, env: {}, platform: "linux", nodeVersion: "20.0.0", chromePaths: [chrome] });
        assert.equal(report.ok, false);
        assert.match(formatDoctor(report), /Windows 10 or 11/);
        assert.match(formatDoctor(report), /Node 22/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
