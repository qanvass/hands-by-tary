<p align="center">
  <img src="docs/banner.png" alt="Hands by Tary. Say it, and she nails it." width="100%">
</p>

<p align="center">
  <a href="https://github.com/qanvass/hands-by-tary/actions/workflows/test.yml"><img src="https://github.com/qanvass/hands-by-tary/actions/workflows/test.yml/badge.svg" alt="Build and test"></a>
</p>

<p align="center">
  <a href="#set-up"><b>Set up</b></a> &nbsp;·&nbsp;
  <a href="#stopping-her"><b>Stopping her</b></a> &nbsp;·&nbsp;
  <a href="#how-it-compares"><b>How it compares</b></a> &nbsp;·&nbsp;
  <a href="#your-privacy"><b>Your privacy</b></a> &nbsp;·&nbsp;
  <a href="#help-build-her"><b>Help build her</b></a>
</p>

# Hands by Tary

Tary's hands on your own Windows PC. Tell her what you want out loud, or type one job, and she works the mouse, keyboard, apps and web pages while you watch her hand move.

🎥 **Watch the live 4-task Windows 11 demo:** [Hands by Tary on YouTube](https://youtu.be/qBli-iLOPAs) · [20s Receipt Short](https://youtube.com/shorts/XL-7onbgmzU)

> [!NOTE]
> This is a **community preview** for Windows. Stay nearby while she works. You bring your own API key, and it stays on your PC.

## What she can do

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/icons/talk.svg" alt="" width="48"><br><b>Talks with you</b><br>Speak normally while she looks at the same screen. She changes course when you do.</td>
    <td width="33%" valign="top"><img src="docs/icons/mouse.svg" alt="" width="48"><br><b>Uses the mouse and keyboard</b><br>Clicks, types, scrolls, drags and uses shortcuts, with her own hand as the pointer.</td>
    <td width="33%" valign="top"><img src="docs/icons/apps.svg" alt="" width="48"><br><b>Opens apps and websites</b><br>Say the name. Wake her with "Hey Tary" if you like.</td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/icons/screen.svg" alt="" width="48"><br><b>Reads real buttons</b><br>Windows tells her what buttons and switches are there, so she works by more than sight.</td>
    <td valign="top"><img src="docs/icons/web.svg" alt="" width="48"><br><b>Works pages in Chrome</b><br>A small extension helps her find and press things on a web page.</td>
    <td valign="top"><img src="docs/icons/stop.svg" alt="" width="48"><br><b>Stops for you</b><br>Escape twice, your mouse, or "stop". Sending, paying and deleting are left to you.</td>
  </tr>
</table>

## Set up

You need Windows 10 or 11, [Node 22 or newer](https://nodejs.org), and your own Gemini API key. Gemini may charge for use.

```powershell
git clone https://github.com/qanvass/hands-by-tary.git
cd hands-by-tary
npm install
npm run build
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Make a key at [Google AI Studio](https://aistudio.google.com/apikey) and put it in the `.env` file. For her spoken voice, you can add your own ElevenLabs key and voice id too.

> [!IMPORTANT]
> Your keys are like passwords. `.env` is set to stay off GitHub: never paste a key into an issue, a chat or the code.

Then check the setup, without starting her hands:

```powershell
npm run doctor
```

To put her in the Start menu for this user (Talk to Tary, Wait for Hey Tary, Check setup):

```powershell
npm run install-start-menu
```

That does not start a talk. A signed Windows installer like a commercial app needs a code-signing certificate this project does not have yet, so setup stays these commands for now. To take the shortcuts away: `npm run remove-start-menu`.

Then:

```powershell
npm run talk
```

For web pages in Chrome, run `npm run pair`, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick the `extension` folder.

One typed job: `node dist/hands.js --goal "Open Notepad and type hello"`. Waiting for "Hey Tary": `npm run listen` (needs Windows' English speech recognizer).

## Stopping her

Press Escape twice. That is the surest way: it works even when the internet does not.

You can also move your mouse, say "stop", say "that's all", or close her window. After "stop", or after you take the mouse, she waits until you ask for something or say "go".

A few things to know:

- A tiny nudge of the mouse is ignored. Move it clearly.
- If your hand only brushed the mouse and it is still again, she may look once more and do that one step if nothing on the screen changed.
- "Stop" has to be heard and understood first, so it can take a moment, and a press that already happened stays.
- While she speaks, her own voice coming out of your speakers is filtered out. Talk at a normal volume to be let through; headphones help.

## What she leaves to you

Sending, paying, buying, deleting, signing in, passwords, card numbers, and the browser's Allow or Block questions. With the extension on, she does not press or type on the bank, payment, password and account-security sites on her list.

Before she clicks or presses Enter, she asks Windows what is really there, so a Delete button is left to you even if she took it for something else. If the check itself fails, she does not press. If it works but the spot has no name, she may. Typing stops if you press Escape twice, move the mouse, use the keyboard, or another window comes to the front; what is already typed stays. In talk mode, speaking over her drops the steps she had lined up.

These checks are not perfect, so stay nearby while she works, and do not use her where a wrong press would do real harm. What they cannot catch:

- A button that gives Windows no name, such as a plain icon, a game or a drawn picture.
- Button names in languages other than English.
- A web form or app that sends when you press Enter in an ordinary box with no hint in its name.
- Words on a web page, in a document, or played out loud that try to give her orders. She is told to ignore them, but a model can be fooled.
- A change in the last moment between her check and her press.
- Sites missing from her list. It is a list of well-known sites, not protection for your whole PC, and it works only in Chrome with the extension on. With several Chrome windows open she works only in the one in front, where the page can be checked.

## Your privacy

- While she works, pictures of **your whole desktop, on every monitor**, go to Google Gemini, whatever is showing: other windows, notifications, even a bank page. Close what you do not want seen. In talk mode your microphone goes there too.
- She is also sent the title of the window in front, the names of its buttons, and in Chrome the page's address (without the part after "?") and the titles of your open tabs.
- With an ElevenLabs key, the words she says go to ElevenLabs to be spoken.
- "Hey Tary" listens on your PC; only a second or two that sounds like her name is sent to Gemini to check. When it is her name, talk mode starts and pictures of your desktop and your microphone go to Gemini right away, before you ask for anything.
- Typed jobs save their pictures and result in `%LOCALAPPDATA%\HandsByTary\runs`, and stay there until you delete them. Talks save no pictures or sound.
- The normal log lists the kinds of steps, not your typed text. `result.json` holds your request and her own words about it, which can repeat private things. `HOME_HANDS_LOG_DETAIL=1` adds your request, names and addresses to the log, for tracking down a problem. Treat the whole folder as private.
- Short tips she writes about how a website works are kept in `site_routes.json` in the same place, and go back to Gemini when she is on that site again. Delete the file to forget them.
- The extension and her hands share a secret file, `extension\link-key.json`. A program running as you could read it, so do not copy or share it. To replace it, run `npm run pair` again and reload the extension; to switch the link off, delete the file and remove the extension.
- Nothing is sent to the makers of this project.

## How it compares

Hands by Tary is an open-source **Windows computer-use agent (CUA)** built for real-time voice control and desktop safety. Here is how it sits next to other desktop AI drivers and computer-use tools:

| Project | Live voice + barge-in | Windows UI Automation | Chrome DOM link | Owner safety stops | Setup & licence |
|---|---|---|---|---|---|
| **Hands by Tary** | Yes (talk while she works; speaking drops lined-up steps) | Built-in `.NET` UIA + parallel screen observe | Yes (local signed extension + never-act list) | Escape-twice kill switch, mouse takeover, work-window & pre-press button guard | Node 22 on Windows, BYO key, **Apache-2.0**, zero telemetry |
| **OpenAI Skydive / Operator** | Product-managed | Closed / hosted | Built-in browser | Vendor-managed | Closed source, subscription |
| **Cua Driver (`trycua/cua`)** | No (MCP / CLI driver) | Yes (cross-platform UIA / AX / AT-SPI) | Via accessibility / browser | Sandbox / VM focused | Open source (MCP + CLI) |
| **Windows-MCP** | No (MCP tool server) | Yes (Python + UIA) | No dedicated page guard | Prompt / host-dependent | Python 3.14+ (MIT) |
| **Claude Computer Use** | No (API loop) | Screenshot / tool-defined | External / custom | Developer-implemented | API + custom harness |

If you want a standalone, open-source **Windows desktop automation** and **voice-controlled AI agent** with hard-wired local stops and no Python stack or telemetry, Hands by Tary is built for that.

## Help build her

We want other coders to make her better. Good places to start:

- The safety limits listed above, starting with button names in other languages
- Steadier clicks on web pages that move or load slowly
- Faster simple requests, like "scroll down" or "go back"
- An on-screen Stop button
- Other languages, and instructions that do not call every user "he"
- Mac and Linux

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Using an AI coding tool? Open this folder in it and ask it to use the `hands-by-tary` skill, in `skills/hands-by-tary/SKILL.md`.

## Where her hands came from

Tary's hands were working inside Secrettary, in private use, before this project was public and before OpenAI launched Skydive on December 14, 2026. These dates come from Secrettary's private project records.

| Date | What was added |
|---|---|
| October 24, 2026 | Tary gets her own computer in the cloud to work on |
| November 16, 2026 | Her hands on an Android phone: read the screen, tap, type, scroll and open apps |
| November 29, 2026 | Her signature hand as the pointer, on the phone and the web |
| November 30, 2026 | Her hands on a Windows PC: mouse, keyboard and the real buttons in a window |
| December 14, 2026 | On the PC, a live view of the screen and talking with her while she works |
| December 16, 2026 | Hands by Tary is released for everyone |

Hands by Tary is independent. It is not made by, or connected with, OpenAI.

## From Secrettary

<img src="docs/tary.png" alt="Tary" width="140" align="right">

Hands by Tary comes from **Secrettary**, home of Tary, an AI personal and executive assistant for life and business. Her hands are one part of what she does. Secrettary is in beta, and these features are in her, not in this project.

**Open to approved accounts now**

- Live face-to-face video calls in the browser
- A phone line she answers
- Text and WhatsApp
- Email, calendar and reminders
- Documents and PDFs
- Research with sources
- Memory that follows you across calls, texts and the browser
- Chess, game and market coaching
- Approval cards before actions that matter, and separate accounts

**Early access**

- Android phone app and Wear OS watch app
- Meta Quest headset
- Camera watch
- Creative studio for pictures and short videos

**Private beta**

- Google TV, smart displays and speakers
- Chrome side panel
- Hands on your computer and phone
- Front door greeter
- Lights, heat and switches
- Tesla connection
- Meeting briefs
- Invoices and payment links
- Tary Works, a studio that builds apps and websites while you talk

## Licence

The code and documents are under the [Apache License 2.0](LICENSE). Use them, change them and build on them, including in products you sell. The names and Tary's pictures are not under that licence: see [PICTURES.md](PICTURES.md). Libraries are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Changes are in [CHANGELOG.md](CHANGELOG.md). To report a safety problem, see [SECURITY.md](SECURITY.md).
