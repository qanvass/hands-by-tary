---
name: hands-by-tary
description: Install, run, embed, change or debug Hands by Tary, the package that lets an AI assistant see a Windows PC's screen and work its mouse, keyboard, apps and Chrome pages by voice or typed job. Use when the user wants Tary's hands in their project, asks for computer use or desktop control on Windows, or is working in this package's src, scripts/home_desktop or extension folders.
---

# Hands by Tary

Hands that work a real Windows PC. The user talks or gives a typed job; Gemini watches the screen and calls tools; this package moves the mouse, types, opens apps and presses web page buttons, with Tary's hand as the pointer.

## Before you run anything

It drives the user's real screen, mouse and keyboard.

1. Ask before starting `--talk`, `--listen` or `--goal`, and name the job. Building, `npm test`, `npm run doctor`, and the Start menu installer are safe: they send no real mouse or keyboard input. The tests open a small window off the edge of the screen and start the helper that notices the mouse and keyboard.
2. In talk mode the screen and microphone stream to Google Gemini. A typed job sends screen pictures there. Say so the first time.
3. Never ask for a key in chat, print one, or commit `.env` or `extension/link-key.json`. The user fills in `.env` themselves.
4. Never loosen a safety rule to make a job pass. See "Safety rules to keep".

Stop her at any time: Escape twice (the surest), or a clear move of the mouse. Saying "stop" works too, but has to be heard first. The whole desktop, on every monitor, is what she sees.

## Install

Needs Windows 10 or 11, Node 22 or newer, and a Gemini API key. Run in the package folder:

```powershell
npm install
npm run build
npm test
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Then the user puts `GEMINI_API_KEY` in `.env`. `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` are optional (her spoken voice).

Chrome pages (optional, makes web pages faster and surer): run `npm run pair`, then the user opens `chrome://extensions`, turns on Developer mode, chooses Load unpacked and picks the `extension` folder. After pairing again or editing the extension, reload it there.

## Run

| Want | Command |
|---|---|
| Check setup (safe; does not start her hands) | `npm run doctor` |
| Talk to her | `npm run talk` |
| One typed job | `node dist/hands.js --goal "Open Notepad and type hello"` |
| Wait for "Hey Tary" | `npm run listen` |
| Start menu shortcuts for this user | `npm run install-start-menu` |
| Remove those shortcuts | `npm run remove-start-menu` |

`npm run doctor` and the Start menu installer are safe: they send no mouse or keyboard input. Ask before `--talk`, `--listen` or `--goal`. A signed installer is not shipped: that needs a code-signing certificate this project does not have.

A typed job exits 0 only when its result is `done`. Logs: `%LOCALAPPDATA%\HandsByTary\runs\<id>\log.txt`, with numbered pictures and `result.json` for typed jobs. The pictures, `result.json`, the detailed log and `site_routes.json` can hold private things: read them locally and never upload them or paste a log anywhere public.

## Use it from another program

Windows and Node only; it cannot run in a browser or on a server. Build the package, then install it into the project by path:

```powershell
npm install "C:\path\to\Hands by Tary"
```

`examples/one-job.mjs` is the working pattern. The parts, all from `hands-by-tary`:

- `openWindowsDesktop({ log })`: the screen, mouse and keyboard. Always `close()` it in a `finally`.
- `openPageLink` + `withPageLink(desktop, link, log)`: adds Chrome pages.
- `newHomeRun(...)` then `runHomeJob(run, { maxSteps, live })`: one job. Pass `foreground`, or the guard against typing into the wrong window is off.
- Result `status`: `done`, `incomplete`, `needs_owner`, `error`. Only `done` was confirmed on screen. On `needs_owner`, tell the user what is waiting and let them do that step; do not rerun the job to get past it.

Run one job at a time: there is one mouse.

## Where things are

| Path | What |
|---|---|
| `src/hands.ts` | Commands, keys, talk, job setup and the setup check |
| `src/services/home_desktop/doctor.ts` | Setup check that never prints a key |
| `scripts/home_desktop/install_start_menu.ps1` | Per-user Start menu shortcuts; does not start a talk |
| `src/services/cloud_computer/talk_session.ts` | Talk mode loop and her talk rules |
| `src/services/cloud_computer/live_loop.ts`, `loop.ts` | Typed jobs: live stream, and one picture per step |
| `src/services/cloud_computer/policy.ts` | Which steps stop for the user |
| `src/services/cloud_computer/keys.ts`, `spoken.ts` | What a key name means; whether the user has asked |
| `src/services/home_desktop/agent.ts` | Her instructions and the window guards |
| `src/services/home_desktop/windows_desktop.ts` | Node side of the Windows helper |
| `src/services/home_desktop/page_link.ts` | Local link to the Chrome extension |
| `scripts/home_desktop/HomeHands.cs` | Real mouse, keyboard, pictures, Windows controls, her hand pointer |
| `extension/` | Reads and presses the page in front; `lib/never-act.json` lists sites she leaves to the user |

To add a tool: declare it in `liveToolDeclarations` (`live_loop.ts`), carry it out in `desktop.ts` or `windows_desktop.ts`, cover it in `policy.ts` and the guards in `agent.ts`, and add a test.

## Safety rules to keep

- Sending, paying, buying, deleting, uninstalling and signing in stop for the user. Passwords and card numbers are never typed.
- No typing into chat apps, code editors or terminals. No closing windows the user did not name.
- Browser Allow/Block questions belong to the user.
- With the extension on, banking, payment, password and account-security sites on the list are not pressed or typed in, by the page, Windows controls, mouse or keys. Pictures of the desktop can still show them.
- When the check of a button or field fails, it is not pressed. A check that works but finds no name is different: that step may run, and the README says so. Do not describe these rules as a guarantee.
- After a stop, a takeover, or a dropped link, nothing runs until the user asks again. Check once more right before each step (`act`'s `dropped`).
- `done` needs a fresh picture that was really delivered.
- Read key names only through `keys.ts`, so the rules and the hands agree.
- Never log typed text. The request, names and addresses only with `HOME_HANDS_LOG_DETAIL=1`.
- A button covered by something else is refused.
- The page link listens on 127.0.0.1 only and both sides prove the key.

If a rule blocks a job, report which rule and stop.

## When something is wrong

| Sign | Look at |
|---|---|
| `GEMINI_API_KEY is missing` | `.env` in the package folder; `npm run doctor` says what else is missing without showing the key |
| `home_hands.ps1 not found` | `scripts/` must sit beside `dist/` |
| `owner_moved` | The mouse was moved; that is the takeover rule working |
| `locked` | The PC is locked or showing a Windows security prompt |
| Web pages worked by eye only | Extension not loaded, not paired, or Chrome not in front; port 48918 already in use |
| She has the wrong button | The job's `log.txt`, then its last pictures |

Settings (environment): `HOME_HANDS_MAX_STEPS` (30; a live job may use twice that), `HOME_HANDS_LIVE=0` (one picture per step instead of a live stream), `HOME_HANDS_LIVE_MODEL`, `CLOUD_COMPUTER_MODEL`, `HOME_HANDS_PAGE_LINK_KEY` (another key file), `HOME_HANDS_USE_CONTROLS=0`, `HOME_HANDS_LOG_DETAIL=1` (names and addresses in logs), `HOME_TALK_VOICE=builtin`.

After any change: `npm run build && npm test`. Then, with the user's yes, one small live job. Say it works only when the result is `done` and the last picture shows it.
