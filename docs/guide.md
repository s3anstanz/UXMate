# Using UXMate

How to set up an audit, review the board, read the report and follow up on a bug. To install UXMate, see the [README](../README.md).

- [Install options](#install-options)
- [Before the audit starts](#before-the-audit-starts)
- [Sign in](#sign-in)
- [Watch it work](#watch-it-work)
- [Review workflows and send feedback](#review-workflows-and-send-feedback)
- [Make a design system](#make-a-design-system)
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

If your app needs signing in, the live page has a **Sign in with Chrome** button. To test a dev or staging copy instead of the one your assistant set up, type its address in the bar above that button. UXMate asks whether to test that copy or only sign in there. You can switch until the first screens are in. After that, ask your assistant to start a new audit.

Press the button and sign in the way you normally do, whether that is a password, a code, a magic link or single sign-on. The window closes by itself and the audit carries on. UXMate never sees your password and never saves the sign-in: it stays in memory and is gone when the audit ends. A test account is best, because walks create records in the account you use. Some providers, Google among them, may refuse to sign in inside an automated browser; use another way in if that happens.

For an agent running where nobody can sign in, set a test account's `UXMATE_EMAIL` and `UXMATE_PASSWORD` as environment variables there.

## Watch it work

When you run it on your own computer, a page opens in your browser at the start. It shows what the agent is doing, which of the six steps it is at and, when that can be worked out, how long is left in that step. Your screens and workflows land on it one by one as they are reached. The same tab becomes the board you review, then shows the tests as they run and turns into the report at the end. Closing it does not stop the audit, and `uxmate live` opens it again. `uxmate auto` skips the page and sends you the report.

Three independent reviewers work out the key workflows from different evidence: the code, the live app, and the docs and tests. A judge merges their answers and keeps any disagreements visible. Each reviewer records whether it ran as a separate agent. When one agent played every role, the board says so and counts their agreement as one finding.

The skill uses no tools specific to one assistant, and a test checks that it stays that way. Assistants that can start subagents run the three reviewers and the testers in parallel. Others do them one at a time, and the board says so.

## Review workflows and send feedback

The bar at the bottom always says what is next and has one main button. Press it, or Enter, to move on. Your answers are saved as you go, in this browser and in `.uxmate/review-draft.json`, so you can close the page and run `uxmate review` again later.

1. **Open a workflow.** It shows what people do today, screen by screen, and the list beside it holds everything to decide.
2. **Choose what to fix.** Every problem starts as **Fix it**. Choose **Skip** to leave one alone. Select a problem to see it on its screen, add a note, or read **What your agent gets**. **Show code** opens the lines that cause it, when your agent found them, and says if that is confirmed or only likely. Where your agent suggests a better way, choose **Use it**, **Keep today's** or **Try another**.
3. **Say if it is right, and send it.** If this is how people do it, choose **Send now**: your agent starts on this workflow while you look at the next one. Or choose **Save, send later** and send everything together at the end. Choose **Not quite** to correct the steps, leave the workflow out, or ask for an easier way. A workflow whose steps you change is recorded again and comes back to you.
4. **See what became of it.** Your agent takes one workflow at a time: it makes the fixes, records the workflow again and tests it. When it is done, the workflow comes back with what was fixed and what was not, and why. Bugs that testing found join its problems. Ideas that could make it better have their own list, and **See the ideas** shows all of them on one page. If something is left, you can send it again.
5. **Finish.** When nothing is left to decide, **Finish the review** has your agent write the report. Workflows you never sent stay untouched. You can finish early from the board too.

**Sending is the go-ahead to change your code**, only for the problems marked **Fix it** and the better ways you chose. Your agent does not ask again in chat. **Take it back** works until your agent starts on that workflow.

Add a note to a workflow, a step or a problem at any time, and press **Save** or **Confirm**. A green check shows it is saved to that place.

The two pictures at the top switch between desktop and phone. The phone opens a list of the phones you can choose, such as iPhone 18 Pro or iPhone SE, and says how many screens are too wide for each. On a phone, every screen sits inside the one you choose. The time, address and bars around a web page are drawn, not captured. A problem that only happens on a phone opens at that size by itself.

What you send waits in line in `.uxmate/line.json` until your agent takes it with `uxmate review`. Each problem to fix becomes one request in `.uxmate/fixes.md`, and better ways you chose go to `.uxmate/ux-backlog.md`. Everything you send is recorded in `.uxmate/review-feedback.md` and archived under `.uxmate/runs/<run>/` at finish. **Copy instead** copies the same text to paste into a chat. Check it for private data before sharing.

Press ? on the board for every keyboard shortcut.

## Make a design system

If your web app has no design system and its styles have drifted, the board offers to make one when nothing is left to review. **No thanks** hides the offer for good in that project. You can always start from **More**, **Design system** on the board, or skip the audit and ask for `/uxmate design`.

1. **Ask for it.** Your agent names the colors, text styles, corners, shadows and components it saw.
2. **Look at it.** The page shows them the way they look in your app. Where there are near copies, such as 14px and 14.5px text, choose **Tidy up** or **Keep all**. Answer your agent's questions if it has any.
3. **Press Yes, create it.** Your agent adds the names and values to your project in the format it already uses, such as CSS variables or a Tailwind theme, and describes them in `DESIGN.md`. None of your screens change yet.
4. **Choose ideas for a better look**, if you want your screens to use it. Your agent draws a few on your own screens, each before and after, and says what is wrong now. Nothing in your app has changed yet. Press **Take it** on the ones you like, or on none.
5. **Press Use it.** Your agent changes the code, and the board shows each screen before and after, the biggest changes first. Select a picture to see it large and switch between the two. If something looks off, press **Something’s off** and say what. Then press **Yes, keep them**, send your notes, or choose **Put it all back**.

You need a browser on the computer your agent runs on, because you say yes on the board. If you stop after step 3, the names are there for new work, and the board still offers steps 4 and 5 later under **More**, **Design system**. The ideas stay until a new audit explores your app again. Hover, focus and dark mode are not read, and dialogs are not in the before and after pictures. `uxmate auto` never makes one. Commit your work before step 5, so you can always go back yourself.

## Read your results

Open `.uxmate/report.html` after running `uxmate report`. It always opens on **Workflows**, the whole board: every workflow, screen and problem, on desktop and phones. **Findings** holds the test results, bugs and ideas apart, and you can switch back at any time. In Findings, start with incomplete checks, then filter findings by type or device. Select a finding to inspect the steps, expected and observed behavior, and screenshot evidence. Keyboard users can tab through the findings and dismiss dialogs with Escape.

Use **Copy fix request** to prepare a prompt for your assistant. **Recheck issue** prepares instructions for a saved bug. Neither action runs code. After `uxmate finish`, open the numbered report under `.uxmate/runs/` for the saved issue IDs. The Markdown report is still available.

Click a screenshot to open it at window size, then zoom in if you need to. Phone screenshots appear in a phone of the right shape, with the model and screen size.

The HTML works offline and contains every screenshot, so it can be large. It also holds the short pieces of code that **Show code** opens. Review sensitive content before sharing a report or pasting a draft.

## Follow up on one bug

After an audit, ask “Give me a fix request for issue-1.” UXMate uses the saved steps, expected behavior, observations and a local reference to the original finding. You can ask your coding assistant to implement the change separately.

Then ask “Recheck issue-1.” After workflow approval, UXMate assigns just that check. The tester repeats the steps and records what happened. Both reports label the run as partial, and the last full audit stays available for comparison.

A walk tells you which actions completed, which browser errors occurred, and whether each step showed the outcome it was expected to, such as a confirmation message or the new record on the list. Steps can also wait for something slow to finish. Outcomes nobody wrote a check for stay unchecked, and the walk says so.

## What it saves in your project

Everything it records goes in `.uxmate/` inside your project, so the next run, or a teammate, can pick up where the last one stopped. Setting up adds two lines to your `.gitignore`: `.uxmate/*` keeps screenshots and results out of git, and `!.uxmate/memory.json` shares past decisions and known issues with your team.

Run it again after a release and it remembers your decisions and known issues, shows before and after, and checks whether the improvements you accepted were actually built.
