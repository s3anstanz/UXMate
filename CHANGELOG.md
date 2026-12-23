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
- UXMate can stop an audit that lands in, or moves to, the wrong account or workspace: name what must show in `mustShow`.

### Changed

- `uxmate setup-ios` now checks for Appium and can install it. It no longer creates a "UXMate iPhone" simulator, which audits never used. If you have one, you can delete it in Xcode.
- The README is shorter, and the full manual is in `docs/`.

### Fixed

- UXMate waits for data to load after each click, so screenshots no longer catch loading placeholders and steps no longer act on the wrong record.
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
