/**
 * lib/never-act.json is the one never-act list. Page scripts cannot load JSON, so this writes
 * lib/never-act-list.js (the same data on globalThis.TaryNeverActList) from it.
 * Run: node scripts/build-never-act.mjs   (tests/package.test.mjs fails when the two differ)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);

export function neverActSource(list = JSON.parse(readFileSync(new URL("lib/never-act.json", root), "utf8"))) {
  return [
    "// GENERATED from lib/never-act.json by scripts/build-never-act.mjs. Do not edit by hand.",
    "(function (root) {",
    `  root.TaryNeverActList = ${JSON.stringify(list)};`,
    '})(typeof globalThis !== "undefined" ? globalThis : this);',
    "",
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL("lib/never-act-list.js", root), neverActSource());
  console.log("lib/never-act-list.js written");
}
