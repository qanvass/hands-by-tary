# Help build Hands by Tary

Thank you for helping. Small, focused changes are the easiest to say yes to.

## Before you start

- For anything bigger than a fix, open an issue first and say what you want to change and why.
- Found a way to make her press, type or read something she should not? See [SECURITY.md](SECURITY.md), and do not describe it in a public issue.

## Making a change

```powershell
npm install
npm run build
npm test
```

These are safe: they send no real mouse or keyboard input and need no key. The tests open a small window off the edge of your screen and start the helper that notices the mouse and keyboard. `npm run talk`, `npm run listen` and `--goal` jobs move your real mouse.

1. Make your change in a branch and add a test for it.
2. Run the build and tests.
3. Open a pull request. Say what changed, how you tested it, and whether you tried it live.

## Rules that stay

- The safety rules in `skills/hands-by-tary/SKILL.md` can get stronger, not weaker.
- No tracking, and no new place that screens, voice or typed words are sent.
- Never commit keys, `.env`, `link-key.json`, or screenshots and logs of a real screen.
- Only add code you wrote or have the right to share, and name its source and licence if it came from somewhere else.
- A new dependency needs a good reason.

## Where your work goes

By sending a change you agree to share that change under this project's licence, Apache 2.0. You keep the copyright to what you wrote. Like anyone, Secrettary may use the project under that licence, including in its own product. This gives nobody any rights to Secrettary itself, which is separate and is not part of this project.

Please follow the [code of conduct](CODE_OF_CONDUCT.md).
