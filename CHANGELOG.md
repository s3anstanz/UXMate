# Changelog

What changed in each UXMate release. Install the latest release with `npx skills add s3anstanz/UXMate`, and update by asking your assistant to run `uxmate update`.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). While UXMate is on 0.x, a change that breaks an existing setup or saved `.uxmate/` files raises the minor number.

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
