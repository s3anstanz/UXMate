# UXMate

**See how people really use your app, decide what feels right, then test it.**

UXMate is a skill for AI coding agents. Point your agent at a web app. UXMate works out how people really use it, shows you each workflow in real screenshots, and lets you say "yeah, that seems right" or "ooof, that's bad UX". Nothing is tested until you approve.

![The workflow board: eight workflows from a sample task app, with rough spots marked](docs/images/board.png)

## What happens

1. **Map.** Your agent reads the code and lists every route, component, form, role and state.
2. **Explore.** A real browser opens the app and records what can be reached. Anything it could not reach is listed with a reason.
3. **Define.** Three AI researchers work from different evidence: the code, the live app, and the docs and tests. A judge merges their answers and keeps the disagreements visible.
4. **You decide.** The board opens in your browser. For each workflow, choose **Seems right**, **Bad UX** or **Not a real workflow**. If you choose Bad UX, you get a better flow to compare with the current one.
5. **Test.** Simulated users and QA agents test what you approved. A second agent has to reproduce a bug before it counts as confirmed.

Click any marker to see what is wrong and the evidence for it. Switch the board between **Desktop** and **Phone** to see the same workflows at each size. Problems that only happen on a phone are shown on the phone screen.

![A settings page at phone size, where the table is cut off, with the comment beside it](docs/images/phone.png)

Run it again later and it remembers your verdicts and known issues, shows before and after, and checks whether the improvements you accepted were built.

## Install

You need Node 20 or newer, and Chrome or Playwright's Chromium.

Paste this into your coding agent:

> Install the uxmate skill from https://github.com/s3anstanz/UXMate for every project on my computer.

Or do it yourself. First get the code:

```bash
git clone https://github.com/s3anstanz/UXMate.git && cd UXMate
```

Then install it for one project:

```bash
node install.mjs --project /path/to/your/app
```

Or for every project on your computer:

```bash
node install.mjs --user
```

This copies the skill to `.agents/skills` and `.claude/skills`. If Playwright is missing, the first run shows the command that installs it and your agent asks before running it.

## Use

Open your app's project in your coding agent and ask:

> Use UXMate to audit this app.

In Codex, say the name. Codex 0.179 shows its model only the names of skills, so a general request such as "check my UX" may not bring it up.

Your agent runs the commands for you. Everything it records goes in `.uxmate/` inside your project, so another agent can pick up where the last one stopped.

## What it works with

| | Status |
|---|---|
| Claude Code | Finds the skill. A full audit is in progress. |
| Codex CLI | Finds the skill. A full audit has not been run. |
| Cursor and others | Not tested. It should work in any agent that reads the open `SKILL.md` format and can run commands. |
| Chrome | The board and the browser driver are tested here. |
| Safari, Firefox, screen readers | The board has not been tested with these. |
| Web apps | Supported, on desktop and in a phone-size Chrome window. That is not the same as Safari on a real iPhone. |
| iOS apps | Not yet. `uxmate setup-ios` can check a Mac and set up a simulator, but auditing an iOS app is still being built. |

There is no separate API key. Your own agent does the thinking, so the quality and cost depend on the model you use.

## Safety

- Only apps on your own computer are opened by default. You have to name any other test site.
- Risky actions such as Delete are refused unless you allow them.
- Approval is checked in code. If the workflows change after you approve, you are asked again.
- It proposes improvements but does not change your app.
- Passwords come from environment variables and are not saved.

**Simulated users are not real users.** Their findings are labelled as simulated and are best treated as leads. This does not replace research with people or an accessibility audit.

## Try the sample app

It is a small task app with bugs and UX problems planted in it.

```bash
npm install
```

```bash
npm run sample
```

## Develop

```bash
npm install
```

```bash
npm test
```

The tests drive a real browser. They include a check that nothing on the board covers, crosses or cuts off anything else, at many window sizes and with deliberately awkward content. Any change to the board has to keep that at zero.

Changes go in through a pull request. The same tests run there on Linux and macOS, along with a check that a fresh install of the skill can open and explore an app.


- [How it is designed](docs/design.md)
- [The skill itself](skills/uxmate/SKILL.md)

## Getting help

Found a bug, or did UXMate get something wrong about your app? [Open an issue](https://github.com/s3anstanz/UXMate/issues/new/choose). For a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
