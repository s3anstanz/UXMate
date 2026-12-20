# Tidy simulator experiment

Tidy is a deliberately flawed, offline SwiftUI task app. The experiment drives only this sample on a new disposable iPhone 16. It does not use project credentials or an existing simulator. The public UXMate commands still use their existing drivers.

## Run on a Mac

Install Xcode with the iOS 27.3 simulator runtime. The experiment targets Apple silicon and uses Node 24.19.0. From the repository root run the following.

```sh
cd sample-ios
npm ci --prefix tools
./build.sh
node experiment.mjs
```

The first command inside the directory downloads the pinned Appium and XCUITest packages. They live under tools, separate from the web dependencies. The build uses the simulator SDK and ad hoc signing. The first run builds WebDriverAgent and can take several minutes. Run one experiment at a time.

Each run creates a simulator, starts a loopback Appium server, installs Tidy, then ends the session and deletes the simulator it created. The runner accepts no external app, device or server arguments. Keep the generated build directory local. The Appium diagnostic log can contain machine paths and temporary device identifiers.

## Inspect the results

The runner prints its output directory under `build/run-*`. Compare each saved screenshot with the corresponding reopened screenshot. A successful experiment means it reproduced the planted defect. See [BUGS.json](BUGS.json) for the complete answer key. The harness uses an explicit sample-only action sequence. It does not exercise autonomous discovery or the UXMate board.

Tidy starts with two tasks. Normal launches preserve edits to the task collection in simulator defaults. Launching with `--reset` replaces the collection with the seed. Launching with `--memory` ignores saved data and discards changes when the process exits.

The reduced tree in [fixtures/tasks.json](fixtures/tasks.json) comes from an actual simulator capture. It keeps the application, tab bar and button attributes used by the portable tests. Run those from the repository root with `node --test test/ios-sample.test.mjs`.

## Findings for the shared iOS driver

- The JSON source uses rawIdentifier for the native ID, label for the spoken label and string flags for visibility. The plus button has a null label even though name contains its ID and a nested image has a label.
- In two captures Calendar had the same button label but different names. See [the second capture](fixtures/tabs.json). Match tabs using the enclosing tab bar, role and label. The two Calendar Edit buttons have distinct IDs.
- A successful click response during sheet presentation left the screen unchanged. The sample probe waits through transitions and checks the destination. Replace its fixed delays with bounded stability checks in the general driver. Never repeat a mutation just because the expected screen did not appear.
- Starting a session on a cold simulator can miss device log capture. This runner waits for boot before connecting. Only publish aggregate log counts. Keep raw simulator logs local.
- The navigation-bar selector assumes exactly one button on this sample’s detail screen. A general driver needs an independently verified Back target.

## First measured run

On macOS 27.2.1 with Xcode 27.3, iOS 27.3, iPhone 16, Node 24.19.0, Appium 4.1.0 and XCUITest 13.11.1, all three persistent-mode replays reproduced the lost edit. Each created task survived relaunch. The reset removed it before the next replay. The app alert exposed Close, and the session returned device logs. Log counts are diagnostic and do not represent errors.

| Replay | Reset including launch | Full replay including reset |
| --- | ---: | ---: |
| 1 | 3.72 s | 40.09 s |
| 2 | 3.67 s | 35.50 s |
| 3 | 3.63 s | 35.47 s |

[Recorded results](fixtures/results.json) exclude server startup and simulator provisioning. The first replay also captures keyboard and sheet screenshots. Earlier attempts exposed tab-name drift and a missed tap during sheet presentation. Memory mode, device variants, system prompts and generalized exploration remain unverified.

## Verify the integrated walker

After installing the local tools, run `node sample-ios/walk.mjs` from the repository root. This rebuilds the offline sample and creates a temporary UXMate project under build. It uses the public init, confirm-backend and walk commands and checks the persisted screenshots and markers. The final expectation intentionally checks for the old title to demonstrate the planted loss. See [native workflow recording](../skills/uxmate/references/ios.md) for other projects.

## Verify autonomous discovery

Run `node sample-ios/explore.mjs` from the repository root after installing the locked tools. The offline fixture adds a long Settings list only when launched with `--explore`. The runner supplies the reviewed read-only controls, records the crawl and checks that two rows resolve to one task detail, that destructive and unlabeled actions stay blocked, and that About Tidy requires scrolling. It replays that discovered proposal in a separate simulator through the CLI. Generated projects stay under build.
