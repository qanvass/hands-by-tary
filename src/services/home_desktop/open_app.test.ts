import test from "node:test";
import assert from "node:assert/strict";
import { nearStartApps, pickStartApp, type StartApp } from "./windows_desktop.js";
import { START_ALREADY_OPEN, talkRefusal, typingRefusal } from "./agent.js";
import { TALK_RULES, talkToolDeclarations } from "../cloud_computer/talk_session.js";

const apps: StartApp[] = [
    { name: "Calculator", id: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App" },
    { name: "Steam", id: "Valve.Steam" },
    { name: "Uninstall Steam", id: "Valve.Steam.Uninstall" },
    { name: "Steam Help", id: "Valve.Steam.Help" },
    { name: "Spotify", id: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" },
    { name: "Settings", id: "windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel" },
    { name: "Microsoft Edge", id: "MSEdge" },
    { name: "Google Chrome", id: "Chrome" },
    { name: "Discord", id: "com.squirrel.Discord.Discord" },
    { name: "Notepad", id: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" },
    { name: "Notepad++", id: "notepad++" },
];

test("open_app finds the app he means by the name he says", () => {
    assert.equal(pickStartApp(apps, "Calculator")?.name, "Calculator");
    assert.equal(pickStartApp(apps, "calculator")?.name, "Calculator");
    assert.equal(pickStartApp(apps, "the Steam app")?.name, "Steam");
    assert.equal(pickStartApp(apps, "steam")?.id, "Valve.Steam");
    assert.equal(pickStartApp(apps, "Edge")?.name, "Microsoft Edge");
    assert.equal(pickStartApp(apps, "chrome")?.name, "Google Chrome");
    assert.equal(pickStartApp(apps, "notepad")?.name, "Notepad");
    assert.equal(pickStartApp(apps, "Open Spotify please")?.name, "Spotify");
});

test("open_app never picks an uninstaller or a help file, and says no to what is not installed", () => {
    // At most the app itself opens: never the uninstaller or the help file.
    assert.equal(pickStartApp(apps, "uninstall steam")?.id ?? "Valve.Steam", "Valve.Steam");
    assert.equal(pickStartApp(apps, "steam help")?.id ?? "Valve.Steam", "Valve.Steam");
    assert.ok(apps.filter((a) => /Uninstall|Help/.test(a.name)).every((bad) => ["Uninstall Steam", "Steam Help", "uninstall", "help"].every((said) => pickStartApp(apps, said)?.id !== bad.id)));
    assert.equal(pickStartApp(apps, "Photoshop"), null);
    // Never the middle of a word (seen on his PC: "Photoshop" -> Photos, "Stem" -> System Information).
    const more = [...apps, { name: "Photos", id: "Photos" }, { name: "System Information", id: "msinfo" }];
    assert.equal(pickStartApp(more, "Photoshop"), null);
    assert.equal(pickStartApp(more, "Stem"), null);
    assert.equal(pickStartApp(more, "photos")?.name, "Photos");
    assert.equal(pickStartApp(apps, ""), null);
    assert.equal(pickStartApp(apps, "   "), null);
    assert.ok(nearStartApps(apps, "Stem").includes("Steam"));
    assert.ok(!nearStartApps(apps, "steam").includes("Uninstall Steam"));
});

test("a second Windows key press while Start is open is refused, the first is not", () => {
    const win = { name: "press_key", args: { key: "win" } };
    assert.equal(typingRefusal("WindowsTerminal|Talking to Tary's hands", win), null);
    assert.equal(typingRefusal("SearchHost|Search", win), START_ALREADY_OPEN);
    // Gemini calls the Windows key Super_L too.
    assert.equal(typingRefusal("StartMenuExperienceHost|Start", { name: "hotkey", args: { keys: ["Super_L"] } }), START_ALREADY_OPEN);
    assert.equal(talkRefusal(win, "SearchHost|Search", "", ""), START_ALREADY_OPEN);
    // Typing the app's name into Start is still fine.
    assert.equal(typingRefusal("SearchHost|Search", { name: "type", args: { text: "Steam", press_enter: true } }), null);
});

test("open_app is a talk tool too, and her talk rules keep her in English", () => {
    assert.ok((talkToolDeclarations(false, true, false, true) as any[]).some((t) => t.name === "open_app"));
    assert.ok(!(talkToolDeclarations(false, true, false, false) as any[]).some((t) => t.name === "open_app"));
    assert.match(TALK_RULES, /Always speak English/);
    assert.match(TALK_RULES, /call open_app/);
});
