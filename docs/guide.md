# Using UXMate

How to set up an audit, review the board, read the report and follow up on a bug. To install UXMate, see the [README](../README.md).

- [Install options](#install-options)
- [Before the audit starts](#before-the-audit-starts)
- [Sign in](#sign-in)
- [Watch it work](#watch-it-work)
- [Review workflows and send feedback](#review-workflows-and-send-feedback)
- [Read your results](#read-your-results)
- [Follow up on one bug](#follow-up-on-one-bug)
- [What it saves in your project](#what-it-saves-in-your-project)

## Install options

The installer asks which assistants you use. To install for the common ones without being asked:

```bash
npx skills add s3anstanz/UXMate -a cursor -a codex -a claude-code -y
```

This puts the skill in `.agents/skills/uxmate/`, which Cursor and Codex both read, and links it into `.claude/skills/` for Claude Code. Install it in the project rather than globally (`-g`): not every assistant reads skills from your home folder.

If your assistant isn't one of these but reads `SKILL.md` skills, install with `npx skills add s3anstanz/UXMate -a '*'`. If it doesn't read them, say "Read .agents/skills/uxmate/SKILL.md and follow it to audit this app."

Codex shows its model only the names of skills, so name UXMate when you ask. A general request such as "check my UX" may not bring it up.

The assistant runs UXMate's scripts in a terminal. Let it start a browser and open your app's local address. If your assistant runs commands in a sandbox, allow those commands when it asks rather than switching the sandbox off.

## Before the audit starts

Before it starts, the assistant asks everything it needs in one message: which address to test, where you sign in, desktop or phone, the whole app or one area, and what is off limits. Its best guesses from your code are already filled in, so you can answer "looks good". Say any of it in your first request and it will not ask, for example `/uxmate audit the reports pages on localhost:3000, desktop only`.

Records a walk creates get their own names, and can be removed afterwards if you allow it.

## Sign in

If your app needs signing in, the live page has a **Sign in with Chrome** button. Press it and sign in the way you normally do, whether that is a password, a code, a magic link or single sign-on. The window closes by itself and the audit carries on. UXMate never sees your password and never saves the sign-in: it stays in memory and is gone when the audit ends. A test account is best, because walks create records in the account you use. Some providers, Google among them, may refuse to sign in inside an automated browser; use another way in if that happens.

For an agent running where nobody can sign in, set a test account's `UXMATE_EMAIL` and `UXMATE_PASSWORD` as environment variables there.

## Watch it work

When you run it on your own computer, a page opens in your browser at the start. It shows what the agent is doing, and your screens and workflows land on it one by one as they are reached. The same tab becomes the board you review, then shows the tests as they run and turns into the report at the end. Closing it does not stop the audit, and `uxmate live` opens it again. `uxmate auto` skips the page and sends you the report.

Three independent reviewers work out the key workflows from different evidence: the code, the live app, and the docs and tests. A judge merges their answers and keeps any disagreements visible. Each reviewer records whether it ran as a separate agent. When one agent played every role, the board says so and counts their agreement as one finding.

The skill uses no tools specific to one assistant, and a test checks that it stays that way. Assistants that can start subagents run the three reviewers and the testers in parallel. Others do them one at a time, and the board says so.

## Review workflows and send feedback

Start with **Overview** or **All screens**. Open a workflow to confirm its steps, correct them or exclude it. Rate the experience separately. Switch between **Desktop** and **Phone** to see the same workflow at each size. On a phone, every screen sits inside the phone you choose, such as iPhone 18 Pro or iPhone SE, and a warning sign marks the phones a page is too wide for. The time, address and bars around a web page are drawn, not captured. **View phone issue** takes you to the affected step. You can leave a comment without rating anything.

- **Save comment** stores your comment in the project. **Edit comment** lets you revise it. **Save review** saves the whole board to `.uxmate/review-draft.json`. Run `uxmate review` again to resume the same run and workflow version.
- Every flagged problem has **Add to fixes** (key F) and **Agent notes**. Add to fixes keeps the problem for your agent: sending or approving the review writes one fix request per problem to `.uxmate/fixes.md`. Agent notes shows that request, so you can copy it to any agent right away.
- Open **Finish review** to check decisions and test counts. **Send feedback to agent** returns all workflows and comments, including text still in the editor, to the process waiting on `uxmate review`. Ask the agent to group requests by workflow, propose changes and reopen the board. Review rounds are recorded in `.uxmate/review-feedback.md` and archived under `.uxmate/runs/<run>/` at finish.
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

## What it saves in your project

Everything it records goes in `.uxmate/` inside your project, so the next run, or a teammate, can pick up where the last one stopped. Setting up adds two lines to your `.gitignore`: `.uxmate/*` keeps screenshots and results out of git, and `!.uxmate/memory.json` shares past decisions and known issues with your team.

Run it again after a release and it remembers your decisions and known issues, shows before and after, and checks whether the improvements you accepted were actually built.
