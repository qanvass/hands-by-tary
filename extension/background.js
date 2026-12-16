import "./lib/never-act-list.js";
import "./lib/page-safety.js";
import { startPcLink } from "./lib/pc-link.js";

// Off until link-key.json is in this folder (npm run pair). It only ever talks to 127.0.0.1.
startPcLink(chrome, globalThis.TaryPageSafety);
