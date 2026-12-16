import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MAX_TIPS_PER_SITE, openSiteRoutes, pageIn, siteOf } from "./site_routes.js";

const fresh = () => path.join(mkdtempSync(path.join(tmpdir(), "routes-")), "site_routes.json");

test("a page address becomes its site, whatever shape the address bar gives it", () => {
    assert.equal(siteOf("https://www.example.com/video/huddle"), "example.com");
    assert.equal(siteOf("example.com/video"), "example.com");
    assert.equal(siteOf("WWW.Xbox.com"), "xbox.com");
    for (const not of ["", "cowboys score", "chrome://settings", "localhost", "about:blank"]) assert.equal(siteOf(not), "", not);
    assert.equal(pageIn('window: Home\npage: xbox.com/en-US\n[0] button "Back" at 1,1'), "xbox.com/en-US");
    assert.equal(pageIn('window: Calculator\n[0] button "One" at 1,1'), "");
});

test("a route she saves on a site comes back the next time she is on that site, and only there", () => {
    const file = fresh();
    const routes = openSiteRoutes(file);
    assert.equal(routes.notesFor("https://www.example.com/"), "");
    assert.equal(routes.remember("https://www.example.com/video", "The video's mute button is not in the controls list; press M."), "saved for example.com");
    const later = openSiteRoutes(file); // a new session
    assert.match(later.notesFor("example.com/schedule"), /known about example\.com[\s\S]*press M\./);
    assert.equal(later.notesFor("https://www.xbox.com"), "");
    assert.match(later.notesFor("https://www.youtube.com/watch?v=1"), /K play\/pause/, "built-in routes need no learning");
    assert.match(later.notesFor("https://music.youtube.com/"), /K play\/pause/);
});

test("tips are about buttons and keys: secrets, noise and unknown sites are refused, and the list stays short", () => {
    const file = fresh();
    const routes = openSiteRoutes(file);
    assert.match(routes.remember("xbox.com", "The password is hunter2"), /^not saved/);
    assert.match(routes.remember("xbox.com", "Account 4111 1111 1111 1111 works"), /^not saved/);
    assert.match(routes.remember("xbox.com", "ok"), /^not saved/);
    assert.match(routes.remember("", "Sign in is top right."), /^not saved/);
    for (let i = 0; i < MAX_TIPS_PER_SITE + 3; i++) routes.remember("xbox.com", `Route number ${"abcdefghijklmn"[i]} works well here.`);
    routes.remember("xbox.com", "Route number n works well here."); // the same tip again is not kept twice
    const kept = JSON.parse(readFileSync(file, "utf8"))["xbox.com"].tips;
    assert.equal(kept.length, MAX_TIPS_PER_SITE);
    assert.equal(kept.filter((t: any) => /number n /.test(t.text)).length, 1);
});
