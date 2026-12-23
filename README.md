# UXMate

**Find out how people actually get things done in your app, and where it lets them down.**

UXMate walks through your web app, or your iPhone app in the simulator, the way a person would. It works out the real user workflows, captures every step as a screenshot, and marks where the experience breaks down: a button that does nothing, a form that loses what you typed, a table that runs off a phone screen. Then it puts everything on one board, so you can judge each workflow and choose what gets tested.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.webp">
  <img alt="The UXMate board for a sample sales app: eight workflows, each shown as its screens in order, with rough spots outlined and phone issues counted" src="docs/images/board-light.webp">
</picture>

## Get started

UXMate is an open [Agent Skill](https://agentskills.io). It runs inside the coding assistant you already use, so there is no separate account or API key. You need Node 22.20 or newer and Chrome.

Install it from your app's project folder:

```bash
npx skills add s3anstanz/UXMate
```

Then open the project in your assistant and ask:

| Assistant | What to type |
|---|---|
| Cursor | `/uxmate audit this app` |
| Claude Code | `/uxmate audit this app` |
| Codex | `$uxmate audit this app` |
| Anything else | "Use UXMate to audit this app." |

It asks what it needs in one message, with its best guesses filled in, so you can often just answer "looks good". If your app needs signing in, you do that yourself in a Chrome window, and UXMate never sees your password.

To go straight to a finished report without stopping for approval, use `/uxmate auto` (`$uxmate auto` in Codex). [What auto does](docs/auto.md).

## How it works

A page opens in your browser at the start and fills in as the audit runs.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-dark.gif">
  <img alt="The page during an audit, sped up: screens appear one by one and are joined by arrows, then eight workflows fill in with their steps" src="docs/images/live-light.gif">
</picture>

1. **Map.** It reads your code and lists every screen, form, role and state.
2. **Explore.** It opens the running app and records everything it can reach, and lists what it could not.
3. **Define.** Three reviewers work out the key workflows from different evidence, and any disagreements stay visible.
4. **You decide.** For each workflow, say whether this is how people do it, and choose which problems to fix. Where a better way is suggested, compare it with today's. Then send it all back.
5. **Test.** Simulated users and QA testers work through what you approved. A bug only counts once a second tester has reproduced it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/finding-dark.webp">
  <img alt="A workflow open on the board: a deal entered as $12,500 was saved as $12, and the explanation beside the screen offers to add it to fixes" src="docs/images/finding-light.webp">
</picture>

You get a report that works offline, with the evidence for each finding and a fix request you can hand to your assistant. Run UXMate again after a release and it remembers your decisions and shows before and after.

The [guide](docs/guide.md) covers the board, the report, signing in and rechecking a single bug.

## What it works with

| | Status |
|---|---|
| Web apps | Supported, on desktop and at phone size in Chrome. Phone size in Chrome is close to, but not the same as, Safari on a real iPhone. |
| iPhone apps | Early. Runs in the iPhone simulator on a Mac with Xcode. [Set it up](docs/iphone.md). |
| Android apps | Not supported yet. |
| Assistants | Cursor, Codex and Claude Code. Others should work if they read the open `SKILL.md` format and can run terminal commands. |
| Safari, Firefox, screen readers | The board has not been tested with these yet. |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-dark.webp">
  <img alt="The same board at phone size, with buttons for iPhone 18 Pro, 18 Pro Max and SE: on an iPhone 18 Pro, a contact list runs off the right of the screen, hiding email and phone number" src="docs/images/phone-light.webp">
</picture>

Your own assistant does the thinking, so the quality and cost depend on the model you use.

## Safety

- Only apps on your own computer are opened by default. You have to name any other test site.
- Pages you say are off limits are never opened by its crawls and walks.
- Risky actions such as Delete are refused unless you allow them.
- Nothing is tested until you approve it on the board, or ask for `auto`. If the workflows change after you approve, you are asked again.
- It proposes improvements but never changes your app.
- Your password is never seen or saved. The sign-in is kept in memory and wiped when the audit ends.

**Simulated users are not real users.** Treat their findings as leads. UXMate does not replace research with real people or a full accessibility audit. It helps you walk into that research already knowing where the rough spots are.

## Learn more

- [Guide](docs/guide.md): set up an audit, use the board and read the report
- [Update or pin a version](docs/versions.md), and [what changed in each release](CHANGELOG.md)
- [How it is designed](docs/design.md)
- [Contribute, or try the sample app](docs/CONTRIBUTING.md)

Found a bug, or did UXMate get something wrong about your app? [Open an issue](https://github.com/s3anstanz/UXMate/issues/new/choose). For a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
