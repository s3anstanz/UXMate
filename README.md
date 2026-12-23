# UXMate

**Find out how people actually get things done in your app, and where it lets them down.**

Every app has a handful of journeys that matter. Someone signs up, adds their first record, then comes back later to find it. A lot can go wrong between those screens.

UXMate walks through your web app or your iPhone app in the simulator. It captures each step as a screenshot and puts the workflows side by side on one board. You can see where people might get stuck, correct the steps and choose what to test.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.webp">
  <img alt="The UXMate board for a sample sales app: eight workflows, each shown as its screens in order, with rough spots outlined and phone issues counted" src="docs/images/board-light.webp">
</picture>

## Why it matters

- **Follow a task from start to finish.** A form can show a success message even when it saved the wrong amount. Open the next screen and compare what you entered with what came back.
- **Spot inconsistencies across workflows.** If one form saves automatically and another expects a click, you can see where someone might lose work.
- **Check the same task on a phone.** Switch between **Desktop** and **Phone** to see which fields or actions disappear on a smaller screen.
- **Separate accuracy from usability.** You can confirm that a workflow matches your app and still flag a step that feels awkward.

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

Your assistant asks about the app address, sign-in, devices, scope and anything off limits in one message. It fills in what it can infer from the project. You can also give it the details up front.

> Use UXMate to audit the reports pages on localhost:3000, desktop only. Skip billing.

If the app requires a login, choose **Sign in with Chrome** on the live page. Sign in as usual and the audit resumes. Use a test account because walks can create records. The [setup guide](docs/guide.md) covers other install options and unattended sign-in.

### Run a web audit without stopping for approval

Use `/uxmate auto` in Cursor or Claude Code, or `$uxmate auto` in Codex. This authorizes testing up front. UXMate runs two checks on each of the five highest-priority workflows and returns one offline report. The report lists the assumptions it made and leaves the workflow ratings to you. [See how auto selects checks](docs/auto.md).

## How it works

During an interactive audit, screens and workflows appear in a browser tab as UXMate reaches them. The same tab becomes your review board, shows tests as they run and turns into the report. Closing the tab leaves the audit running. Ask your assistant to run `uxmate live` to reopen it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-dark.gif">
  <img alt="The page during an audit, sped up: screens appear one by one and are joined by arrows, then eight workflows fill in with their steps" src="docs/images/live-light.gif">
</picture>

1. **Map.** Your assistant reads the code to identify screens, forms, roles and states.
2. **Explore.** UXMate opens the running app, captures what it can reach and lists anything it missed and why.
3. **Define workflows.** Reviewers compare evidence from the code, the live app, and the docs and tests. The board shows disagreements. If one agent handled all three reviews, its agreement counts once.
4. **Review.** For each workflow, say whether this is how people do it, and choose which problems to fix. Where a better way is suggested, compare it with today's steps. Send each workflow as you go, or save several and send them together.
5. **Fix and test.** Your assistant takes one workflow at a time, fixes what you chose, tests it and brings it back to the same page. A bug stays unconfirmed until a second tester reproduces it.

In the sample sales app below, the tester entered **$12,500** and the app saved **$12**. Checking that the Save button worked would have missed the bug.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/finding-dark.webp">
  <img alt="A workflow open on the board: a deal entered as $12,500 was saved as $12, and the explanation beside the screen offers to add it to fixes" src="docs/images/finding-light.webp">
</picture>

## Review workflows and send feedback

Start in **Workflows** or **All screens**. Open a workflow and the bar at the bottom asks one question: is this how people do it?

- **Fix it** or **Skip** sits on every problem in the list beside the screens, including the ones that only happen on a phone. Problems start as **Fix it**. Select one to see it on its screen, and **What your agent gets** to preview the request.
- **Send now** says the steps are right and hands the workflow to your assistant. **Save, send later** keeps it until you send several together. **Not quite** lets you correct the steps, leave the workflow out or ask for an easier way.
- **Tell your agent** takes a note on a problem, a step or the whole workflow. A green check shows it is saved. Everything saves by itself, so you can resume with `uxmate review` on the same run and workflow version.

You never have to check every workflow first. Carry on with the others while your assistant works. It takes one at a time, and each comes back to the board with what was fixed, what was not and why. You can take a workflow back until your assistant starts on it.

Sending a workflow is the go-ahead to change your app's code for what you chose on it, and nothing else. Requests go to `.uxmate/fixes.md` and accepted proposals to `.uxmate/ux-backlog.md`. Use **Copy instead** on the last page to take the review to another conversation. When you are done, choose **Finish the review** and your assistant writes the report.

## Read your results

After the audit finishes, open `.uxmate/runs/<run>/report.html` in the numbered folder for that run. The report works offline. If you run `uxmate report` manually, the file stays at `.uxmate/report.html` until `uxmate finish` moves it into the archive.

**Workflows** shows the board you reviewed. Switch to **Findings** and start with incomplete checks, then filter by device or issue type. Open a finding to compare the expected outcome with what happened, step by step. Click any screenshot to enlarge it.

A walk records actions, browser errors and the outcomes it checked. For example, if a test verified that a deal appeared in the list, whether it survived a reload may still be unchecked.

The HTML file includes the screenshots. Check them for sensitive data before sharing the report. A Markdown report is also available.

### Follow up on one bug

Use **Copy fix request** or ask your assistant “Give me a fix request for issue-1.” Use the saved ID from the numbered report under `.uxmate/runs/`. The request includes the steps, expected result and observations.

Once the fix is in place, ask “Recheck issue-1.” After approval, UXMate repeats just that check and marks the run as partial. Your last full audit stays available for comparison.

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

Switch to **Phone** to inspect the same workflow at different widths. Here the contact list extends past the right edge, hiding email addresses and phone numbers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-dark.webp">
  <img alt="The same board at phone size, with buttons for iPhone 18 Pro, 18 Pro Max and SE: on an iPhone 18 Pro, a contact list runs off the right of the screen, hiding email and phone number" src="docs/images/phone-light.webp">
</picture>

Your own assistant does the thinking, so the quality and cost depend on the model you use.

### Audit an iPhone app

Ask “Use UXMate to set up iOS testing for this app.” The assistant runs `uxmate setup-ios` to check Xcode and the simulator runtime. Use a test build isolated from production data. You review read-only controls before exploration and approve recorded actions. UXMate deletes its temporary simulators when the audit ends. [See the iPhone setup and sign-in steps](docs/iphone.md).

## Safety

- Only apps on your own computer are opened by default. You have to name any other test site.
- Pages you say are off limits are never opened by its crawls and walks.
- Risky actions such as Delete are refused unless you allow them.
- Nothing is fixed or tested until you send it from the board, or ask for `auto`, which only tests. If a workflow's steps change after you send it, you are asked again.
- Your app's code changes only where you choose **Fix it** or a better way and send it. `auto` never changes it.
- Your password is never seen or saved. The sign-in is kept in memory and wiped when the audit ends.

**Simulated users are not real users.** Treat their findings as leads. UXMate does not replace research with real people or a full accessibility audit. It helps you walk into that research already knowing where the rough spots are.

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
