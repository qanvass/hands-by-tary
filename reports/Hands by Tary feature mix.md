# What to take from the other PC agents

Hands by Tary stays the base. It already drives this Windows PC: Gemini watches the screen, the package moves the real mouse and keyboard, Windows UI Automation names the buttons, and a Chrome extension works the page in the user's own Chrome. The useful mix is to keep that stack and borrow packaging and reliability from the others, not to replace Chrome with a CDP browser or to add PowerShell, Registry, or file-delete tools.

Craft Anything stayed in Clean room, so it could not open the downloaded installers. REA inspected the shipped Opensky binaries and ASAR. Freefall's MSI database was read without installing it. Nothing in this pass ran a desktop agent against the live screen.

## Keep from Hands by Tary

- Real mouse, keyboard, app launch, and her hand pointer
- Windows UI Automation numbered controls, including toggle state read-back after a flip
- Chrome extension on the user's real Chrome, with the never-act list
- Live voice, barge-in, Escape-twice, mouse takeover, and owner stops for send, pay, delete, and sign-in
- `done` only after a fresh picture

## What each strong project actually ships

| Project | What it is good at | What the shipped Windows bits showed |
|---|---|---|
| Opensky | Signed Windows setup, Start menu style desktop app, tray, local speech, post-click checks | `Opensky-0.9.6-win-x64-Setup.exe` hash matches the published SHA-256 and Authenticode is Valid, signer Monstar Lab Pte Ltd. The portable zip is a signed Electron app with `app.asar`, llama, whisper, and auto-update pointed at GitHub. ASAR modules include Windows controls, setup window, hotkey, updates, pointing, and labels. 0.9.6 notes say a checkbox or switch is rechecked after a click. |
| Freefall | Start menu launcher, MSI, doctor-like connection check | MSI is NotSigned. The Shortcut table names `Freefall` in `ProgramMenuFolder` and targets `[INSTALLFOLDER]freefall.cmd`. Files include `freefall.cmd`, `freefall-brain.cmd`, `freefall-windows.exe`, and embeddable Python. The Windows README says the Start menu entry is dry-run and `freefall-windows` refuses Drive mode. Administrative extract left empty folders, so the MSI tables were the reliable inventory. |
| Windows-MCP | Windows desktop driver: click, type, UIA snapshot, wait, app launch, DOM mode | Also ships PowerShell, FileSystem, Registry, and Process tools. Those would weaken Hands by Tary safety, so they stay out. |
| browser-use | Strong Chrome agent | Chrome only, through CDP, often a separate browser. Hands by Tary still needs Chrome, and it should keep the user's real Chrome extension. |
| Cua Driver | Cross-platform GUI driver | Useful as a driver idea. Hands by Tary already has its own Windows helper. |

## Add now

- `npm run doctor`: setup check that never prints a key and never starts talk, listen, or a job
- Per-user Start menu shortcuts: Talk to Tary, Wait for Hey Tary, Check setup
- README and skill notes for those commands

## Do not add

- browser-use CDP as the Chrome path
- Windows-MCP PowerShell, Registry, filesystem delete, or process kill
- Freefall dry-run as the Start menu action: Hands by Tary's Start menu should start the real talk the user asked for
- A signed installer until a code-signing certificate exists
- Closed-source Skydive, Claude, or ChatGPT code

## Later, if wanted

- Signed Setup.exe, after a certificate is bought
- Tray icon and auto-update, after signing
- Consent text before the first screen capture
- Recheck expand/collapse and radio state after a press, the way Opensky 0.9.6 rechecks a checkbox
- Instant "scroll down" / "go back" without a model round, if talk latency needs it
