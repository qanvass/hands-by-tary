/** The extension's own files agree with each other. */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import "../lib/never-act-list.js";
import "../lib/page-safety.js";
import { neverActSource } from "../scripts/build-never-act.mjs";
import { PAGE_FILES } from "../lib/pc-link.js";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const manifest = JSON.parse(read("manifest.json"));

test("the never-act list the page scripts use is the one in never-act.json", () => {
  assert.equal(read("lib/never-act-list.js"), neverActSource(), "run node scripts/build-never-act.mjs");
  const list = JSON.parse(read("lib/never-act.json"));
  assert.deepEqual(globalThis.TaryNeverActList, list);
  for (const d of [...list.domains, ...list.groups.flatMap((g) => g.names.flatMap((n) => g.tlds.map((t) => `${n}.${t}`)))]) {
    assert.equal(globalThis.TaryPageSafety.isDeniedUrl(`https://www.${d}/`), true, d);
  }
});

test("the manifest names only files that are here, and web pages only", () => {
  const [page] = manifest.content_scripts;
  assert.deepEqual(page.js, PAGE_FILES);
  for (const f of [...page.js, manifest.background.service_worker, ...Object.values(manifest.icons)]) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  const web = ["http://*/*", "https://*/*"];
  assert.deepEqual(manifest.host_permissions, web);
  // Access to web pages already covers a tab's address and title, so "tabs" is not asked for.
  assert.deepEqual(manifest.permissions, ["scripting", "alarms"]);
  assert.deepEqual(page.matches, web);
  assert.deepEqual(manifest.web_accessible_resources[0].matches, web);
});

test("Start menu scripts stay in the package and do not start a talk by themselves", () => {
  const root = new URL("../../scripts/home_desktop/", import.meta.url);
  for (const f of ["install_start_menu.ps1", "remove_start_menu.ps1", "check_setup.ps1", "talk_to_tary.ps1", "listen_to_tary.ps1"]) {
    assert.ok(existsSync(new URL(f, root)), f);
  }
  const install = readFileSync(new URL("install_start_menu.ps1", root), "utf8");
  assert.match(install, /Does not start talk, listen or a job/);
  assert.match(install, /Talk to Tary/);
  assert.match(install, /Check Hands by Tary setup/);
  assert.doesNotMatch(install, /--talk|--listen|--goal/);
  const check = readFileSync(new URL("check_setup.ps1", root), "utf8");
  assert.match(check, /--doctor/);
  assert.doesNotMatch(check, /--talk|--listen|--goal/);
});
