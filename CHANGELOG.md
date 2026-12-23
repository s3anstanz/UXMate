# Changelog

What changed in each UXMate release. Install the latest release with `npx skills add s3anstanz/UXMate`, and update by asking your assistant to run `uxmate update`.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). While UXMate is on 0.x, a change that breaks an existing setup or saved `.uxmate/` files raises the minor number.

## Unreleased

### Added

- Ask every setup question for an iPhone audit in one message, and choose the iPhone model with `uxmate init --ios --device`.
- Sign in to an iPhone app once, by hand, on a simulator that UXMate opens from the live page. Every recording then starts signed in, with pictures, and the simulator is deleted when the audit ends.
- Check what a text field of an iPhone app holds, and match a label by its start with `*`.

### Changed

- The review ends on one **Finish review** button, and the board says which answer a workflow still needs.
- Screens of an iPhone app show in full, inside a phone, on the live page, the board and in the report.
- `uxmate setup-ios` now checks for Appium and can install it. It no longer creates a "UXMate iPhone" simulator, which audits never used. If you have one, you can delete it in Xcode.

### Fixed

- `uxmate init --ios` works on Macs that cannot simulate an iPhone 16.
- A fix request for an iPhone app now gives commands that work there.
- The report names the iPhone an audit used, instead of guessing it from the size of a picture.
- Requests copied from the report of an iPhone audit say how to rebuild and check the app.
- `uxmate finish` says where the finished report is.
- Stopping an iPhone run with Ctrl+C no longer leaves its simulator and Appium running.
- An iPhone audit waits for the app to get past its launch screen and loading spinners before it takes a picture.
- An iPhone screen without a heading is named after its largest text, not "Untitled screen".
- Exploring an iPhone app scrolls a list that has a sideways row of filters or cards above or inside it.
- Restarting the live page no longer ends the sign-in.
- Checks and taps work in React Native apps, which draw every text twice.
- A detail that loads late no longer stops the exploration of an iPhone app.
- Exploring an iPhone app follows a custom tab bar once, switches tabs without starting the app again, and lists what it skipped by reason.
- Workflows can pick an option from a dropdown.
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
