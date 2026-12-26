<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/uxmate-dark.svg">
    <img src="docs/brand/uxmate.svg" width="264" alt="UXMate">
  </picture>
</p>

<p align="center"><strong>See where people get stuck in your app.</strong></p>

<p align="center">
  UXMate is an open-source UX testing skill for Claude Code, Codex and Cursor.<br>
  It maps your web or iPhone app screen by screen and flags problems along the way.<br>
  Choose what your agent should fix and see the test results on the same board.
</p>

<p align="center">
  <a href="https://github.com/s3anstanz/UXMate/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/s3anstanz/UXMate/actions/workflows/test.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6246ce"></a>
  <a href="#get-started"><img alt="Node.js 22.20 or newer" src="https://img.shields.io/badge/node-22.20%2B-6246ce"></a>
  <a href="https://agentskills.io"><img alt="Agent Skills" src="https://img.shields.io/badge/Agent_Skills-compatible-6246ce"></a>
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#audit-an-iphone-app">iPhone demo</a> ·
  <a href="docs/guide.md">Guide</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.webp">
  <img alt="The UXMate board for a sample sales app: eight workflows to check, each with one picture and how many problems it has, and one button to start" src="docs/images/board-light.webp">
</picture>

## Get started

UXMate runs inside your coding assistant. You don’t need a separate account or API key. For web apps, use Node.js 22.20 or newer and Chrome. For native iPhone apps, start with [simulator setup](docs/iphone.md).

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

You can also describe exactly what you want checked.

> Use UXMate to audit the reports pages on localhost:3000, desktop only. Skip billing.

If the app requires a login, choose **Sign in with Chrome** on the live page. Sign in as usual and the audit resumes. Use a test account because walks can create records. The [setup guide](docs/guide.md) covers other install options and unattended sign-in.

For an unattended web audit, use `/uxmate auto` or `$uxmate auto` in Codex. This [authorizes testing up front](docs/auto.md) and leaves your code unchanged.

## How it works

### Watch your app take shape

UXMate reads the code, explores the running app and compares what it finds with your docs and tests. Screens appear in your browser as it goes. The board groups them into journeys and shows what UXMate couldn’t reach. Reopen it with `uxmate live`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-dark.gif">
  <img alt="The page during an audit, sped up: screens appear one by one and are joined by arrows, then eight workflows fill in with their steps" src="docs/images/live-light.gif">
</picture>

### Where did the other $12,488 go?

A tester entered **$12,500** in this sample sales app. The deal appeared in the list for **$12**. Open the problem to compare the screens. When your agent can trace the cause, **Show code** points to the file and lines involved and tells you how certain the diagnosis is.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/finding-dark.webp">
  <img alt="A workflow open on the board: a deal entered as $12,500 was saved as $12, and the list beside the screen explains why, with Fix it chosen" src="docs/images/finding-light.webp">
</picture>

### Choose what your agent fixes

1. **Check the steps.** If the journey looks wrong, choose **Not quite** to correct it or suggest a different path.
2. **Review the problems.** Each starts on **Fix it**. Choose **Skip** for anything you want left alone. Preview the request under **What your agent gets**.
3. **Send one workflow or several.** **Send now** authorizes your agent to edit your app for the fixes you selected and run checks. **Save, send later** lets you keep reviewing first.

Keep the board open while your agent works. Results come back to the workflow they belong to. A bug stays open until its check passes. Ideas for improvements have their own list.

### Check the same workflow on a smaller screen

Switch to **Phone** to inspect the same workflow at different widths. Here the contact list extends past the right edge, hiding email addresses and phone numbers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-dark.webp">
  <img alt="The same board at phone size: on an iPhone 18 Pro, a contact list runs off the right of the screen, hiding email and phone number" src="docs/images/phone-light.webp">
</picture>

### Seventeen text sizes. Seven would do.

No design system yet? UXMate already saw every color, text size and button in your web app. When your review is done, it can turn them into one. You choose what to tidy up and what to keep. After you press **Yes, create it**, your agent writes the names into your project and none of your screens change. Want your screens to look better too? Pick from a few ideas drawn on your own screens, then see every one before and after. [How it works](docs/guide.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/design-dark.webp">
  <img alt="The design system page for the sample sales app: its colors and text sizes on the left, and near copies to tidy up on the right, with one button to create it" src="docs/images/design-light.webp">
</picture>

### Audit an iPhone app

In [Tidy](sample-ios/README.md), the sample native iPhone app, a tester changed “Pick up coffee” to “Buy tea.” The new title appeared after saving. When the tester reopened the task, the old title was back.

<p align="center">
  <img src="docs/images/sheet.png" width="26%" alt="Editing the title to Buy tea in the iPhone simulator">
  <img src="docs/images/saved-1.png" width="26%" alt="After saving, the task shows Buy tea">
  <img src="docs/images/reopened-1.png" width="26%" alt="After reopening, the task says Pick up coffee again">
</p>

Ask “Use UXMate to set up iOS testing for this app.” The assistant runs `uxmate setup-ios` to check Xcode and the simulator runtime. Use a test build isolated from production data. You review read-only controls before exploration and approve recorded actions. UXMate deletes its temporary simulators when the audit ends. [See the iPhone setup and sign-in steps](docs/iphone.md).

## Read your results

Open the offline report in `.uxmate/runs/<run>/report.html` to see what was fixed and what’s still open. Check screenshots and source snippets for sensitive information before sharing.

Ask your assistant to “Recheck issue-1” using the saved ID. UXMate can repeat just that check while keeping the last full audit for comparison. [Read the review and reporting guide](docs/guide.md).

### Compare releases

UXMate keeps decisions and known issues in `.uxmate/memory.json`. Setup excludes the rest of `.uxmate/` from Git so you can share that history without committing screenshots. Run another audit after a release to compare screens and check whether accepted improvements made it into the app.

## What it works with

| Platform or tool | Status |
|---|---|
| Web apps | Supported, on desktop and at phone size in Chrome. Phone size in Chrome is close to, but not the same as, Safari on a real iPhone. |
| iPhone apps | Early. Runs in the iPhone simulator on a Mac with Xcode. [Set it up](docs/iphone.md). |
| Android apps | Not supported yet. |
| Assistants | Cursor, Codex and Claude Code. Others should work if they read the open `SKILL.md` format and can run terminal commands. |
| Safari, Firefox, screen readers | The board has not been tested with these yet. |

Your own assistant does the thinking, so the quality and cost depend on the model you use.

## Safety

- Only apps on your own computer are opened by default. You have to name any other test site.
- Pages you say are off limits are never opened by its crawls and walks.
- Risky actions such as Delete are refused unless you allow them.
- Nothing is fixed or tested until you send it from the board, or ask for `auto`, which only tests. If a workflow's steps change after you send it, you are asked again.
- Your app's code changes only where you choose **Fix it** or a better way and send it. `auto` never changes it.
- Your password is never seen or saved. The sign-in is kept in memory and wiped when the audit ends.

**Simulated users are not real users.** Treat their findings as leads. UXMate does not replace research with real people or a full accessibility audit. It helps you walk into that research already knowing where the problems are.

## Try the sample app

The sample task app includes deliberate bugs and UX problems. From a checkout of this repository, run

```bash
npm install
npm run sample
```

Ask your assistant to audit the local address the sample prints.

## Develop

After installing dependencies, run `npm run lint` and `npm test`. The browser tests check the board for overlaps and clipped content across window sizes. Open pull requests against `dev`. See the [contributing guide](docs/CONTRIBUTING.md) and [commit and pull request rules](AGENTS.md).

## Learn more

- [Guide](docs/guide.md): set up an audit, use the board and read the report
- [Update or pin a version](docs/versions.md), and [what changed in each release](CHANGELOG.md)
- [How it is designed](docs/design.md)
- [UXMate skill instructions](skills/uxmate/SKILL.md)

## Getting help

Found a bug, or did UXMate get something wrong about your app? [Open an issue](https://github.com/s3anstanz/UXMate/issues/new/choose). For a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
