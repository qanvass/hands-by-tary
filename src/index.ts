/** What another program can use. See examples/one-job.mjs and skills/hands-by-tary/SKILL.md. */
export { openWindowsDesktop } from "./services/home_desktop/windows_desktop.js";
export { newHomeRun, runHomeJob, typingRefusal, talkRefusal, describeCall, HOME_PC_SAFETY_NOTE, type HomeRun } from "./services/home_desktop/agent.js";
export type { HomeDesktopResult } from "./services/home_desktop/jobs.js";
export { openPageLink, readPageLinkKey, withPageLink } from "./services/home_desktop/page_link.js";
export { openSiteRoutes } from "./services/home_desktop/site_routes.js";
export { createGeminiEyes } from "./services/cloud_computer/gemini_eyes.js";
export { createGeminiLive } from "./services/cloud_computer/gemini_live.js";
export { safetyOf } from "./services/cloud_computer/policy.js";
export type { CloudDesktop, ComputerCall, ComputerEyes } from "./services/cloud_computer/desktop.js";
