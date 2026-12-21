/**
 * The Windows side of her hands and ears: what is checked at the moment of a press, what stops a
 * step, how names and text cross between the programs. Nothing here presses a key, clicks, moves
 * the mouse or opens the microphone: the rules run against stand-ins.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HE_TOOK_IT } from "../cloud_computer/desktop.js";
import { byLine } from "./ears.js";
import { HE_IS_SPEAKING, handsErrorWords, openWindowsDesktop, typeInPieces, utf8Out, type HomeDesktop } from "./windows_desktop.js";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const onWindows = { skip: process.platform !== "win32" };
const ps = (command: string, env: Record<string, string> = {}) =>
    spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", command], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 90000 });

test("every rule at the moment of a press, a drag, typing and talking over her", onWindows, () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hands-"));
    try {
        // One program: both helpers and the stand-ins.
        const own = (f: string) => readFileSync(at(`../../../scripts/home_desktop/${f}`), "utf8");
        const usings = new Set<string>();
        const body = [own("HomeHands.cs"), own("HomeEars.cs"), readFileSync(at("./hands_windows.probe.cs"), "utf8")]
            .map((s) => s.replace(/^using [\w.]+;\r?$/gm, (u) => (usings.add(u.trim()), "")))
            .join("\n");
        const file = path.join(dir, "all.cs");
        writeFileSync(file, `${[...usings].join("\n")}\n${body}`);
        const out = ps(
            `$ErrorActionPreference='Stop'; Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition (Get-Content -Raw -Encoding UTF8 $env:ALL_CS); [HandsProbe]::Run(); 'DONE'`,
            { ALL_CS: file }
        );
        assert.equal(out.stdout.trim(), "DONE", out.stdout + out.stderr);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("a listed control that is really called something else now is not used", onWindows, () => {
    const out = ps(readFileSync(at("./hands_windows.probe.ps1"), "utf8"), { HANDS_CS: at("../../../scripts/home_desktop/HomeHands.cs") });
    assert.equal(out.stdout.trim().split(/\r?\n/).at(-1), "ALL OK", out.stdout + out.stderr);
});

const ODD = "Café Łódź 日本 😀";

test("an installed app keeps the accents, other alphabets and emoji in its name", onWindows, () => {
    const spelled = ODD.split("").map((c) => `[char]${c.charCodeAt(0)}`).join(",");
    assert.equal(ps(utf8Out(`-join (${spelled})`)).stdout, ODD);
});

test("the real helper reads and writes UTF-8, and refuses what was asked for before he spoke", onWindows, async (t) => {
    const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", at("../../../scripts/home_desktop/home_hands.ps1")], {
        windowsHide: true,
        env: { ...process.env, HOME_HANDS_NO_CURSOR: "1" },
    });
    const lines: any[] = [];
    const wake: Array<() => void> = [];
    const wakeAll = () => wake.splice(0).forEach((w) => w());
    let ended = false;
    proc.stdout.setEncoding("utf8").on(
        "data",
        byLine((l) => {
            lines.push(JSON.parse(l)); // a byte-order mark would already fail here
            wakeAll();
        })
    );
    proc.on("exit", () => {
        ended = true;
        wakeAll();
    });
    const next = async () => {
        while (!lines.length) {
            assert.equal(ended, false, "the helper stopped");
            await new Promise<void>((r) => wake.push(r));
        }
        return lines.shift();
    };
    const ask = (id: number, op: string) => JSON.stringify({ id, op }) + "\n";
    try {
        const first = await next();
        if (!first.ready && /interactive desktop/i.test(first.error)) return t.skip("no desktop here");
        assert.equal(first.ready, true, first.error);
        proc.stdin.write(ask(1, ODD));
        assert.equal((await next()).error, `unknown op '${ODD}'`);
        // "may_act" does nothing by itself: it only asks whether a step may run.
        proc.stdin.write(`{"op":"halt","on":true}\n${ask(2, "may_act")}`);
        const refused = await next();
        if (refused.error === "locked") return t.skip("the PC is locked, so the stop checks on the real helper were left out");
        assert.equal(refused.error, "he_spoke");
        proc.stdin.write(`{"op":"halt","on":false}\n${ask(3, "may_act")}`);
        const free = await next();
        assert.ok(free.ok || free.error === "owner_moved", JSON.stringify(free));
    } finally {
        proc.stdin.end();
        proc.kill();
    }
});

// ---- The TypeScript side, with a stand-in helper ----

/** A helper that answers each op with `answers[op]` (null = never answers). `sent` is every line it got. */
async function withHelper(answers: Record<string, object | null>, run: (d: HomeDesktop, sent: () => any[]) => Promise<void>) {
    const code = `const A=${JSON.stringify(answers)};let b="";process.stdout.write('{"ready":true,"width":2000,"height":1000}\\n');
process.stdin.setEncoding("utf8").on("data",d=>{b+=d;let n;while((n=b.indexOf("\\n"))>=0){const l=b.slice(0,n);b=b.slice(n+1);process.stderr.write(l+"\\n");const r=JSON.parse(l);
if(r.op==="quit")process.exit(0);if(r.op==="halt"||A[r.op]===null)continue;process.stdout.write(JSON.stringify({id:r.id,ok:true,...A[r.op]})+"\\n");}}).on("end",()=>process.exit(0));`;
    const seen: any[] = [];
    const desktop = await openWindowsDesktop({
        helper: () => {
            const proc = spawn(process.execPath, ["-e", code]);
            proc.stderr.setEncoding("utf8").on("data", byLine((l) => seen.push(JSON.parse(l))));
            return proc;
        },
    });
    try {
        await run(desktop, () => seen.filter((s) => s.op !== "reset"));
    } finally {
        desktop.close();
    }
}
const soon = () => new Promise((r) => setTimeout(r, 80));

test("while he speaks no step reaches Windows, and looking still does", async () => {
    await withHelper({}, async (d, sent) => {
        d.halt!();
        assert.equal(d.halted(), true);
        const steps = [
            () => d.click(1, 1),
            () => d.move(1, 1),
            () => d.press(["enter"]),
            () => d.scroll(1, 1, "down", 100),
            () => d.drag(1, 1, 2, 2),
            () => d.mouseUp(1, 1),
            () => d.useControl!(0, "click", "", "x"),
            () => d.openUrl("https://example.com"),
        ];
        for (const step of steps) await assert.rejects(step(), new RegExp(HE_IS_SPEAKING));
        await d.foreground();
        d.halt!(true); // said once is enough
        d.halt!(false);
        await d.click(3, 4);
        await soon();
        assert.deepEqual(sent().map((s) => s.op + (s.on ?? "")), ["halttrue", "foreground", "haltfalse", "click"]);
    });
});

test("a mouse that cannot be read counts as his, and nothing is opened when a step may not run", async () => {
    await withHelper({ mouse_busy: { ok: false, error: "x" }, may_act: { ok: false, error: "owner_stopped" } }, async (d) => {
        assert.equal(await d.mouseBusy(), true);
        await assert.rejects(d.openUrl("https://example.com"), /Escape twice/);
    });
    // He speaks while the answer is on its way, and a stop that cannot be read counts as a stop.
    await withHelper({ stopped: { ok: false, error: "x" } }, async (d) => {
        const opening = d.openUrl("https://example.com");
        d.halt!(true);
        await assert.rejects(opening, new RegExp(HE_IS_SPEAKING));
        assert.equal(await d.stopped(), true);
    });
});

test("a box that has to be clicked gets its text in pieces, so he can break in", async () => {
    await withHelper({ use: { did: "click_and_type" } }, async (d, sent) => {
        assert.equal(await d.useControl!(2, "set_text", "x".repeat(40), "Notes"), "clicked and typed");
        await soon();
        assert.deepEqual(
            sent().filter((s) => s.op === "type").map((s) => [s.text.length, s.more]),
            [[16, false], [16, true], [8, true]]
        );
    });
});

test("keys go out as plain names, no key or an unknown one is refused, and the screen's edge stays on it", async () => {
    await withHelper({}, async (d, sent) => {
        await d.press(["Control_L + Return"]);
        await assert.rejects(d.press([]), /no key/);
        await assert.rejects(d.press(["banana"]), /not a key/);
        await d.elementAt!(1000, 1000);
        await soon();
        assert.deepEqual(sent().find((s) => s.op === "press").keys, ["control", "enter"]);
        const asked = sent().find((s) => s.op === "element_at");
        assert.deepEqual([asked.x, asked.y], [1999, 999]);
    });
});

test("a helper that cannot start, or dies, says so instead of hanging", async () => {
    await assert.rejects(openWindowsDesktop({ helper: () => spawn("no-such-program-here") }), /could not start/);
    const says = (code: string) => (): ChildProcessWithoutNullStreams => spawn(process.execPath, ["-e", code]);
    await assert.rejects(openWindowsDesktop({ helper: says(`console.log('{"ready":false,"error":"no Escape stop"}')`) }), /no Escape stop/);
    const d = await openWindowsDesktop({ helper: says(`console.log('{"ready":true,"width":10,"height":10}');setTimeout(()=>process.exit(3),50)`) });
    await assert.rejects(d.click(1, 1), /hands process/);
    await assert.rejects(d.click(1, 1), /hands process/);
    d.close();
});

test("his mouse or keyboard before Enter never reads as 'type it all again'", async () => {
    for (const code of ["owner_moved", "owner_moved_typing", "owner_typing"]) {
        let said = "";
        const enter = async () => {
            throw new Error(handsErrorWords(code));
        };
        await typeInPieces("hello", true, async () => undefined, enter, () => false).catch((e) => (said = e.message));
        assert.match(said, /before I pressed Enter/);
        assert.match(said, HE_TOOK_IT);
        assert.doesNotMatch(said, /^You moved the mouse, /);
    }
    assert.doesNotMatch(handsErrorWords("owner_moved_partway"), /^You moved the mouse, /);
    assert.match(handsErrorWords("owner_moved_partway"), HE_TOOK_IT);
});

test("words from the ears are read line by line", () => {
    const got: string[] = [];
    const read = byLine((l) => got.push(l));
    for (const piece of ["rea", "dy\r\nbar", "ge\nbarge\n", "half"]) read(piece);
    assert.deepEqual(got, ["ready", "barge", "barge"]);
});

test("elevated window error wording and overlay annotate/clear_annotations protocol", async () => {
    assert.match(handsErrorWords("elevated_window"), /Administrator/i);
    assert.match(handsErrorWords("owner_physical_input"), HE_TOOK_IT);
    assert.doesNotMatch(handsErrorWords("owner_physical_input"), /^You moved the mouse, /);
    assert.match(handsErrorWords("fresh_picture_required"), /fresh picture/i);
    await withHelper({}, async (d, sent) => {
        await d.annotate!({ kind: "notice", x: 500, y: 100, text: "Checking...", color: "#38bdf8", durationMs: 2500 });
        await d.clearAnnotations!();
        await soon();
        const ann = sent().find((s) => s.op === "annotate");
        assert.equal(ann.kind, "notice");
        assert.equal(ann.text, "Checking...");
        assert.equal(ann.durationMs, 2500);
        assert.ok(sent().some((s) => s.op === "clear_annotations"));
    });
});
