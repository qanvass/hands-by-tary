# Libraries this project uses

These are not included in this repository. `npm install` downloads them, each with its own licence file in `node_modules`.

| Library | What for | Licence |
|---|---|---|
| `@google/genai` | Talking to Google Gemini | Apache-2.0 |
| `ws` | The local link to the Chrome extension | MIT |
| `typescript` | Building | Apache-2.0 |
| `tsx` | Running the tests | MIT |
| `@types/node`, `@types/ws` | Building | MIT |

The libraries these bring with them use the MIT, Apache-2.0 and BSD-3-Clause licences. `package-lock.json` lists every one and its version.

Anyone who ships a built copy with `node_modules` inside must include those licence files too.

Google Gemini and ElevenLabs are separate services with their own terms and prices. This project is not made or endorsed by Google, ElevenLabs or Microsoft.
