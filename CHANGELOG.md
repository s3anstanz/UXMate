# Changelog

What changed in each UXMate release. Install the latest release with `npx skills add s3anstanz/UXMate`, and update by asking your assistant to run `uxmate update`.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). While UXMate is on 0.x, a change that breaks an existing setup or saved `.uxmate/` files raises the minor number.

## 0.5.0 (2026-12-31)

Repeat audits that remember what is still broken, and a live page that says how far the audit is.

### Added

- See how far an audit is. The live page names each stage, ticks the finished ones, and says how long is left when that can be worked out.
- Test another copy of your app by typing its address in the sign-in card, such as your staging site.
- See the bugs that earlier audits left open on a new audit's board, so you can have them fixed or skip them right away.
- Audit an app behind the browser's own sign-in prompt, with the new `basicAuth` setting.
- Skip problems from chat with `uxmate decide --skip`.

### Changed

- A user name or password in an address is refused, so it cannot end up in the report you share. Use `basicAuth` instead.

### Fixed

- The board asks again about a workflow you approved before when it stops working.
- Problems you skip in the offline report stay skipped after you paste your review, and fixes made after it are counted.
- A finished report no longer shows answers from an earlier review.
- A bug that two testers report is shown and counted once.
- A problem that several workflows share on one screen counts once in the report too, and the worst bug comes first.
- Buttons far down or to the side on pages much wider than the phone can be tapped, and so can links that wrap over two lines there.
- The time shown for a step is no longer too short on slow computers, or for pages that load data for more than 3 seconds.
- "Show code" stays right while your agent edits files.
- The board shows the newest state of an improvement, and memory says what was fixed in a workflow you called bad UX.
- Wrong addresses, mistyped options, failed sign-ins, misnamed result files and a damaged `memory.json` get a message that says what to do.

## 0.4.0 (2026-12-26)

A design system for apps that have none, made from your own screens, and a review that remembers what you decided.

### Added

- Get a design system from your audit. If your web app has none and its styles have drifted, the board offers to make one from the colors, text sizes and components it saw. You choose what to tidy up, and your agent writes the names into your project without changing a screen. Ask for `/uxmate design` to get one without an audit.
- Get ideas for a better look with it. Each one is drawn on your own screens, before and after, and you take or skip it before any code changes.
- Use your design system on all your screens with one yes. You see every screen before and after, and can keep it, say what is off, or have it all put back.
- `uxmate design` lists the colors, text styles, spacing and components that an audit saw in a web app.
- The report says what was done with your design system.

### Fixed

- Sign-in no longer loops on apps that show a login form on their first page.
- A workflow whose latest recording fails is no longer called done.
- Problems you skipped stay skipped in later reviews, also after something else in that workflow was fixed.
- An improvement that was not checked is no longer called "not built".
- The marker of a problem with a wide heading sits at its words.
- The warning about fixed test data shows only when nothing tells the records apart.
- Pressing Ctrl+C twice during an iPhone audit no longer leaves its temporary simulator behind.

## 0.3.1 (2026-12-23)

Clearer iPhone audits, and a board that keeps a problem in sight until it is fixed.

### Fixed

- Signing in on an iPhone simulator ends clearly. The page says that the simulator closed on purpose, and no longer shows a frozen picture of your app.
- SwiftUI screens are named after their own title, not a section heading.
- The board keeps a problem in its list while your agent fixes it, instead of saying that no problems are left.
- A problem that several workflows share counts once in the number at the start of a review.
- What your agent does next for an iPhone app includes rebuilding it, and a simulator that is too slow gives a clear message.
- A problem in an iPhone app can be placed by its accessibility identifier alone.
- A better way with as many steps as today no longer says "3 steps instead of 3".

## 0.3.0 (2026-12-23)

A simpler review: answer one question at a time, send work to your agent whenever you are ready, and see what testing found right where it belongs.

### Added

- Send a workflow to your agent as soon as you have checked it, or save several and send them together. The board stays open while the agent works.
- What testing found comes back to its workflow, where you can choose what to fix. It stays open until a test shows it is gone. Ideas have a list and a page of their own.
- Open **Show code** on a problem to see the file, the lines and why they cause it.

### Changed

- The review board asks one question at a time, lists every problem beside the screens, and can be sent after checking only some workflows.
- The first page shows each workflow as one picture, its name and one line, with the ones that need you first.
- The report lists what was fixed during the review and what is still open. The board, the report and the guide use the same words for problems and ideas.
- A web audit at phone size shows every screen inside a real phone. Two pictures switch between desktop and phone, and the phone opens a menu of sizes.
- The board describes what each step checked in plain words, without names from the code.
- The README walks through a web and an iPhone audit, and explains how to authorize fixes.

### Fixed

- A workflow you checked stays checked after you send feedback, until its steps change.
- A finished report no longer offers "Finish review" or "Add a workflow".
- A new audit no longer counts screens that only an earlier audit marked or reached.
- Canceling an iPhone run always removes its temporary simulator, even when Ctrl+C is pressed twice, and no longer ends with a misleading Appium error.
- UXMate can replace the text of an iPhone field that holds only spaces, and says what a field holds when it does not take new text.
- UXMate clears out old iPhone recordings, and keeps any that a finding or a saved run points to.

## 0.2.0 (2026-12-22)

Audit native iPhone apps from start to finish, and update UXMate from inside your assistant.

If you are on 0.1.0, run `npx skills update uxmate` once to get this release. After that, ask your assistant to run `uxmate update`.

### Added

- Sign in to an iPhone app once, by hand, on a simulator that UXMate opens from the live page. Every recording then starts signed in, with pictures, and the simulator is deleted when the audit ends.
- Ask every setup question for an iPhone audit in one message, and choose the iPhone model with `uxmate init --ios --device`.
- Update UXMate with `uxmate update`. It finds the right install and keeps the browser and iPhone tools you added.
- Workflows can pick an option from a dropdown.
- iPhone walks can check that something is gone, or that a switch is on or off.
- Check what a text field of an iPhone app holds, and match a label by its start with `*`.
- UXMate can stop an audit that lands in, or moves to, the wrong account or workspace: name what must show in `mustShow`.

### Changed

- The review ends on one **Finish review** button, and the board says which answer a workflow still needs.
- Screens of an iPhone app show in full, inside a phone, on the live page, the board and in the report.
- `uxmate setup-ios` now checks for Appium and can install it. It no longer creates a "UXMate iPhone" simulator, which audits never used. If you have one, you can delete it in Xcode.
- Short exploring walks stay off the live page and the board, UXMate points out workflow names that read like ids or notes, and the live page no longer says it is getting workflows ready while it is still exploring.
- The README is shorter, and the full manual is in `docs/`.

### Fixed

- UXMate waits for data to load after each click, so screenshots no longer catch loading placeholders and steps no longer act on the wrong record.
- An iPhone check waits for a loading screen to finish before it decides whether the step worked.
- The board marks a problem as not verified unless it was seen in the running app during this audit.
- An audit that nobody reviewed is kept, so the next one can still show what changed.
- An iPhone audit waits for the app to get past its launch screen and loading spinners before it takes a picture.
- An iPhone screen without a heading is named after its largest text, not "Untitled screen".
- Exploring an iPhone app scrolls a list that has a sideways row of filters or cards above or inside it.
- Exploring an iPhone app follows a custom tab bar once, switches tabs without starting the app again, and lists what it skipped by reason.
- A detail that loads late no longer stops the exploration of an iPhone app.
- Checks and taps work in React Native apps, which draw every text twice.
- Restarting the live page no longer ends the sign-in.
- The report names the iPhone an audit used, instead of guessing it from the size of a picture.
- Requests copied from the report of an iPhone audit say how to rebuild and check the app.
- Stopping an iPhone run with Ctrl+C no longer leaves its simulator and Appium running.
- `uxmate finish` says where the finished report is.
- A failed check in an iPhone walk keeps the step's screenshot and what the screen said.
- `uxmate init --ios` works on Macs that cannot simulate an iPhone 16.
- A fix request for an iPhone app now gives commands that work there.
- Two testers who find the same problem no longer replace each other's finding, and the report lists a check whose finding is missing.
- The board no longer shows "Improvement not checked yet" in the same run you accepted the improvement.

## 0.1.0 (2026-12-22)

The first numbered release of UXMate, a UX audit and QA skill for coding agents.

### Added

- Map a web app from its code and the running product, record its key workflows step by step on desktop and phone sizes, and show them on a board where you judge each one.
- Send simulated users and QA testers through only the workflows you approve. A bug counts once a second tester reproduces it.
- Write an interactive, offline report with evidence, fix requests and single-bug rechecks.
- Run a whole audit from one request with `uxmate auto`, and follow it on a live page that shows screens, workflows, tests and findings as they happen.
- Sign in to the audited app from the live page, without UXMate seeing or saving your password.
- Ask every setup question in one message before an audit starts.
- Explore and record workflows in native iPhone apps on a dedicated simulator.
- Install in Cursor, Codex and Claude Code with `npx skills add s3anstanz/UXMate`.
- Print the installed version with `uxmate version`.
