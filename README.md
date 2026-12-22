# UXMate

**Find out how people actually get things done in your app, and where it lets them down.**

Every app has a handful of journeys that matter: signing up, adding the first thing, finding it again, changing a setting. Most teams never see those journeys laid out end to end. They find the rough spots one support ticket at a time.

UXMate walks through your web app, or your iPhone app in the simulator, the way a person would. It works out the real user workflows, captures every step as a screenshot, and marks where the experience breaks down: a button that does nothing, a form that loses what you typed, a table that runs off a phone screen, two screens that do the same thing differently. Then it puts all of it on one board so you can see your product the way your users do.

![The UXMate board: eight workflows from a sample task app, with rough spots marked, and the same app on a phone](docs/images/board.png)

## Why it matters

- **You see the whole journey, not one screen.** Each workflow is shown as the actual sequence of screens someone moves through, so friction between steps is as visible as a bug on one page.
- **Inconsistencies jump out.** When eight workflows sit side by side, it is obvious when one form saves differently, one list sorts differently, or one screen ignores the rest of the design.
- **Phone problems show up on the phone.** Switch between **Desktop** and **Phone** to see the same workflows at each size. Problems that only happen on a small screen are marked there.
- **You stay the judge.** For every workflow, you decide: **Seems right**, **Bad UX**, or **Not a real workflow**. Choose Bad UX and you get a better flow to compare with the current one.
- **Only real problems get reported.** After you approve the workflows, simulated users and QA testers work through them. A bug only counts once a second tester has reproduced it.

![A settings screen at phone size, where the table runs off the screen, with the explanation beside it](docs/images/phone.png)

Run it again after a release and it remembers your decisions and known issues, shows before and after, and checks whether the improvements you accepted were actually built.

## How it works

When you run it on your own computer, a page opens in your browser at the start. It shows what the agent is doing, and your screens and workflows land on it one by one as they are reached. The same tab becomes the board you review, then shows the tests as they run and turns into the report at the end. Closing it does not stop the audit, and `uxmate live` opens it again. `uxmate auto` skips the page and sends you the report.

1. **Map.** It reads your code and lists every screen, form, role and state.
2. **Explore.** It opens the running app and records everything it can reach. Anything it could not reach is listed with the reason.
3. **Define.** Three independent reviewers work out the key workflows from different evidence: the code, the live app, and the docs and tests. A judge merges their answers and keeps any disagreements visible. Each reviewer records whether it ran as a separate agent. When one agent played every role, the board says so and counts their agreement as one finding.
4. **You decide.** The board opens in your browser. Click any marker to see what is wrong and the evidence for it, then give each workflow your verdict.
5. **Test.** Only what you approved is tested. Findings come back as a report you can act on.

## Review workflows and send feedback

Start with **Overview** or **All screens**. Open a workflow to confirm its steps, correct them or exclude it. Rate the experience separately. **View phone issue** takes you to the affected step. You can leave a comment without rating anything.

- **Save comment** stores your comment in the project. **Edit comment** lets you revise it. **Save review** saves the whole board to `.uxmate/review-draft.json`. Run `uxmate review` again to resume the same run and workflow version.
- Every flagged problem has **Add to fixes** (key F) and **Agent notes**. Add to fixes keeps the problem for your agent: sending or approving the review writes one fix request per problem to `.uxmate/fixes.md`. Agent notes shows that request, so you can copy it to any agent right away.
- Open **Review scope** to check decisions and test counts. **Send feedback to agent** returns all workflows and comments, including text still in the editor, to the process waiting on `uxmate review`. Ask the agent to group requests by workflow, propose changes and reopen the board. Review rounds are recorded in `.uxmate/review-feedback.md` and archived under `.uxmate/runs/<run>/` at finish.
- **Copy for chat** copies the same summary for you to paste into another chat. Check for private data before sharing. Copying leaves the board open.
- **Approve and run** authorizes the displayed checks. If every decision is settled and the count is zero, choose **Finalize without testing** to complete the review. Saving, copying and sending feedback never start tests. Accepted proposals go to `.uxmate/ux-backlog.md`. Ask your coding agent separately to implement any changes.

## Read your results

Open `.uxmate/report.html` after running `uxmate report`. It always opens on **Workflows**, the whole board: every journey, screen and rough spot, on desktop and phones. **Findings** holds the test results, and you can switch back at any time. In Findings, start with incomplete checks, then filter findings by type or device. Select a finding to inspect the steps, expected and observed behavior, and screenshot evidence. Keyboard users can tab through the findings and dismiss dialogs with Escape.

Use **Copy fix request** to prepare a prompt for your assistant. **Recheck issue** prepares instructions for a saved bug. Neither action runs code. After `uxmate finish`, open the numbered report under `.uxmate/runs/` for the saved issue IDs. The Markdown report is still available.

Click a screenshot to open it at window size, then zoom in if you need to. Phone screenshots appear in a phone of the right shape, with the model and screen size.

The HTML works offline and contains every screenshot, so it can be large. Review sensitive content before sharing a report or pasting a draft.

## Follow up on one bug

After an audit, ask “Give me a fix request for issue-1.” UXMate uses the saved steps, expected behavior, observations and a local reference to the original finding. You can ask your coding assistant to implement the change separately.

Then ask “Recheck issue-1.” After workflow approval, UXMate assigns just that check. The tester repeats the steps and records what happened. Both reports label the run as partial, and the last full audit stays available for comparison.

A walk tells you which actions completed, which browser errors occurred, and whether each step showed the outcome it was expected to, such as a confirmation message or the new record on the list. Steps can also wait for something slow to finish. Outcomes nobody wrote a check for stay unchecked, and the walk says so.

## Get started

UXMate is an open [Agent Skill](https://agentskills.io): a `SKILL.md` file with scripts beside it. It runs inside the coding assistant you already use, such as Cursor, Codex or Claude Code, so there is no separate account or API key. Install it from your app's project folder:

```bash
npx skills add s3anstanz/UXMate
```

The installer asks which assistants you use. To install for the common ones without being asked:

```bash
npx skills add s3anstanz/UXMate -a cursor -a codex -a claude-code -y
```

This puts the skill in `.agents/skills/uxmate/`, which Cursor and Codex both read, and links it into `.claude/skills/` for Claude Code. Install it in the project rather than globally (`-g`): not every assistant reads skills from your home folder.

You need Node 22.20 or newer and Chrome. Anything else is set up the first time you use it, and you are asked first.

Then open the project in your assistant and ask:

| Assistant | What to type |
|---|---|
| Cursor | `/uxmate audit this app`, or "Use UXMate to audit this app." in Agent chat |
| Codex | `$uxmate audit this app`. Codex shows its model only the names of skills, so name it. A general request such as "check my UX" may not bring it up. |
| Claude Code | `/uxmate audit this app`, or "Use UXMate to audit this app." |
| Anything else | If it reads `SKILL.md` skills, install with `npx skills add s3anstanz/UXMate -a '*'`. If not, say "Read .agents/skills/uxmate/SKILL.md and follow it to audit this app." |

The assistant runs UXMate's scripts in a terminal. Let it start a browser and open your app's local address. If your assistant runs commands in a sandbox, allow those commands when it asks rather than switching the sandbox off.

Everything it records goes in `.uxmate/` inside your project, so the next run, or a teammate, can pick up where the last one stopped. Setting up adds two lines to your `.gitignore`: `.uxmate/*` keeps screenshots and results out of git, and `!.uxmate/memory.json` shares past decisions and known issues with your team.

Before it starts, the assistant asks everything it needs in one message: which address to test, where you sign in, desktop or phone, the whole app or one area, and what is off limits. Its best guesses from your code are already filled in, so you can answer "looks good". Say any of it in your first request and it will not ask, for example `/uxmate audit the reports pages on localhost:3000, desktop only`.

If your app needs signing in, the live page has a **Sign in with Chrome** button. Press it and sign in the way you normally do, whether that is a password, a code, a magic link or single sign-on. The window closes by itself and the audit carries on. UXMate never sees your password and never saves the sign-in: it stays in memory and is gone when the audit ends. A test account is best, because walks create records in the account you use. Some providers, Google among them, may refuse to sign in inside an automated browser; use another way in if that happens.

For an agent running where nobody can sign in, set a test account's `UXMATE_EMAIL` and `UXMATE_PASSWORD` as environment variables there.

Records a walk creates get their own names, and can be removed afterwards if you allow it.

### Get the full report without approvals

Add `auto` to go all the way to the report without stopping for approval. Use it for an agent working alone, or when one agent hands the job to another.

| Where | What to send |
|---|---|
| Cursor, Claude Code | `/uxmate auto` |
| Codex | `$uxmate auto` |
| A bot in Slack or another chat | "Run uxmate auto on this app and send me the report file." |

Asking for `auto` gives permission to test. The agent maps the app, records the workflows, runs two checks on each of the five most important ones, and sends you one report file. It does not ask the setup questions. It uses what your request says and safe defaults for the rest, and the report lists what it assumed. If it needs you to sign in or install a browser, that happens once at the start.

The report always opens on the workflow board, with the findings beside it. Nothing is marked right or wrong for you: judge the workflows there, then use **Copy for chat** to send your review back to the agent. An agent working alone lists its bugs as unconfirmed, because a second agent has to reproduce them. This works for web apps only; iPhone apps still need your approval along the way.

### iPhone apps

UXMate can explore and record workflows in a native iPhone app running in the simulator. You need a Mac with Xcode and an iOS simulator runtime. Ask your assistant to "Use UXMate to set up iOS testing for this app." It runs `uxmate setup-ios` to check your Mac and create a dedicated simulator, so your own simulators are left alone. The pinned Appium tools are then installed once, with `npm ci` in the skill's `ios-tools` folder.

For safety, iOS exploration only taps controls you have reviewed as read-only, and every recorded action needs your approval first. Point it at a test build that cannot reach production data. The details are in [the iOS guide](skills/uxmate/references/ios.md), and [Tidy](sample-ios/README.md) is a small sample app to try it on.

### Update and choose a version

UXMate is released in numbered versions. The install command above always gets the latest release, and `npx skills update` moves you to the newest one. What changed in each release is in the [changelog](CHANGELOG.md) and on the [releases page](https://github.com/s3anstanz/UXMate/releases).

To stay on one version until you choose to move, add it to the install command:

```bash
npx skills add s3anstanz/UXMate#v0.1.0
```

To try changes that are not released yet, install from the `dev` branch. It is tested, but it can change at any time:

```bash
npx skills add s3anstanz/UXMate#dev
```

Ask your assistant to run `uxmate version` to see which version you have.

## What it works with

| | Status |
|---|---|
| Web apps | Supported, on desktop and at phone size in Chrome. Phone size in Chrome is close to, but not the same as, Safari on a real iPhone. |
| iPhone apps | Early. Explores reviewed screens and records workflows in the iPhone simulator on a Mac. Tested with the Tidy sample on iPhone 16. Real devices, iPads and Android are not supported yet. |
| Android apps | Not supported yet. |
| Cursor | Installs to `.agents/skills/`, which Cursor reads. Use `/uxmate`. |
| Codex | Installs to `.agents/skills/`. Use `$uxmate`. |
| Claude Code | Installs to `.claude/skills/`. Use `/uxmate`. |
| Other assistants | Should work in any assistant that reads the open `SKILL.md` format and can run terminal commands. |
| Safari, Firefox, screen readers | The board has not been tested with these yet. |

The skill uses no tools specific to one assistant, and a test checks that it stays that way. Assistants that can start subagents run the three reviewers and the testers in parallel. Others do them one at a time, and the board says so.

Your own assistant does the thinking, so the quality and cost depend on the model you use.

## Safety

- Only apps on your own computer are opened by default. You have to name any other test site.
- Pages you say are off limits are never opened by its crawls and walks.
- Risky actions such as Delete are refused unless you allow them.
- Nothing is tested until you approve it on the board, or ask for `auto`. Approval is checked in code. If the workflows change after you approve, you are asked again.
- It proposes improvements but never changes your app.
- Your password is never seen or saved. The sign-in it gives you is kept in memory and wiped when the audit ends.

**Simulated users are not real users.** Their findings are labelled as simulated and are best treated as leads. UXMate does not replace research with real people or a full accessibility audit. It helps you walk into that research already knowing where the rough spots are.

## Try the sample app

A small task app with bugs and UX problems planted in it, so you can see what UXMate finds.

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
npm run lint
npm test
```

Lint checks the board's scripts as the page joins them, so a name one piece uses but no piece defines is caught.

The tests drive a real browser. They include a check that nothing on the board covers, crosses or cuts off anything else, at many window sizes and with deliberately awkward content. Any change to the board has to keep that at zero.

Changes go in through a pull request against the `dev` branch, and reach users when a release moves them to `main` (see [how releases work](docs/releasing.md)). The same tests run there on Linux and macOS, along with a check that a fresh install can open and explore an app. Commit messages and pull request descriptions follow the format in [AGENTS.md](AGENTS.md).

- [How it is designed](docs/design.md)
- [The skill itself](skills/uxmate/SKILL.md)

## Getting help

Found a bug, or did UXMate get something wrong about your app? [Open an issue](https://github.com/s3anstanz/UXMate/issues/new/choose). For a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
