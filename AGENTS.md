# Hands by Tary: notes for coding agents

If you were asked to review this project, start with `review/CODEX_START_HERE.md` when that file exists.

Otherwise read `skills/hands-by-tary/SKILL.md` before running, embedding or changing this package. It has the install steps, commands, API, file map and the safety rules that must stay.

The short version:

- It drives the user's real screen. Ask before `--talk`, `--listen` or `--goal`.
- `npm run build` and `npm test` are always safe.
- Never print or commit keys, `.env` or `extension/link-key.json`.
- Never weaken a safety rule to make something pass.

`.agents/skills` and `.claude/skills` hold copies of the same skill. Change the one in `skills/` and copy it over both.
