# Recording a native iPhone workflow

UXMate explores read-only paths and records reviewed workflows on a simulator. Device variants and physical devices are outside this milestone. Use disposable data and a backend that cannot reach production. Appium cannot enforce a network allowlist.

## Setup

Use a Mac with Xcode, an installed iOS runtime and Node. The first tested combination used Xcode 27.3, iOS 27.3, iPhone 16 and Node 24.19.0. Install the locked Appium 4 and XCUITest 13 dependencies once from the UXMate checkout.

```sh
npm ci --prefix skills/uxmate/ios-tools
```

For a standalone skill install, run `npm ci` in the skill's `ios-tools` folder, or set `UXMATE_IOS_TOOLS` to the absolute path of another trusted install. Web audits never load it. Run these commands from the app project, using the UXMate script as usual.

```sh
uxmate init --ios --app build/Debug-iphonesimulator/Tidy.app --bundle org.uxmate.sample.tidy
```

Read the path, bundle ID, version and digest. Verify the build is offline or connected to a test environment. Only then run `uxmate confirm-backend`. A rebuilt app requires fresh confirmation. Confirmation records a local decision and does not verify network traffic.

## Discover read-only workflows

Inspect the app source with the owner. In the ios section of config.json, list only controls known to navigate without changing data. Each entry matches a label or identifier, optionally constrained by role and container. This example describes Tidy controls. The explorer decides their order and reconstructs paths.

```json
{
  "navigation": [
    {"role":"tab","name":"Calendar"},
    {"role":"tab","name":"Settings"},
    {"accessibilityIdentifier":"task.1"},
    {"accessibilityIdentifier":"task.2"},
    {"accessibilityIdentifier":"settings.about"}
  ],
  "maxActions": 200,
  "maxDepth": 8,
  "maxDurationSeconds": 600
}
```

Run `uxmate crawl`. With an empty navigation list the explorer only observes and scrolls. It never guesses a tap from a button role, enters form data during discovery or follows a URL seed. Review login separately before using `uxmate crawl --approve-actions` when login is configured. The flag authorizes configured login only. Destructive controls, uncertain effects, disabled or unlabeled controls, external links and dialogs remain blocked.

The explorer uses a disposable simulator and replays branches from a checked baseline. It samples up to two eligible rows per list view. It swipes upward within a uniquely identified vertical container until the visible content repeats. Nested or ambiguous scroll areas require manual review. A failed destination stops that path. State and screen fingerprints are heuristic. Check alternate paths and reviewIdentity flags for possible collisions.

The action budget counts launches, configured login, replay, swipes and taps. Time is checked between operations after simulator provisioning. The project maxPages setting bounds distinct screen states. maxDepth includes swipes. Check limits, remaining and skipped in `.uxmate/exploration.json` before assessing coverage. A title alone cannot establish inventory coverage. Map a verified inventory item to the exact observed screen URL or use `uxmate mark` with evidence.

Each crawl refreshes `.uxmate/proposals/ios.json` with up to maxWorkflows candidate paths. Preserve edits elsewhere. Review the paths, merge selected workflows into `.uxmate/workflows.json`, validate workflows and obtain approval before recording. Each generated step checks its expectedScreen after the action. Existing workflow and approval files are left untouched by discovery.

## Describe actions and destinations

Use the existing workflows schema. A step can include an expected visible control. For example, this step opens a task and waits until its title appears.

```json
{
  "id": "detail",
  "label": "Open the coffee task",
  "action": {"type":"click", "accessibilityIdentifier":"task.1"},
  "expect": {"accessibilityIdentifier":"detail.title", "name":"Pick up coffee"},
  "friction": [],
  "next": []
}
```

- Prefer a stable accessibilityIdentifier. A name matches the spoken label. Both must agree when both are given. A role or ancestor container can constrain the match. An ambiguous live match stops the path.
- Use launch, click, fill, back, swipe up or down, and press Enter or Return. Back requires the system BackButton inside a navigation bar. Unsupported actions fail without a fallback tap.
- Include an expectation for the starting screen and every navigation or submission. Without one the walker checks visual tree stability only. An expected control proves its presence, not business success.
- A check with both an identifier and a `name` tests the exact words. Add `"absent": true` for something that must be gone, or `"on": true` or `false` for a switch. Each check has 15 seconds to come true. An `expect` can be a list.
- To check that a change was saved, make the trip explicit: save, go back, open the same record again and expect the new words there. Add a `launch` step and open it once more to check that it survives a restart. The words shown right after saving prove nothing.
- A failed check keeps the picture and what the screen said, then ends that path, because going on from the wrong screen could tap something nobody reviewed. A screen that could not be read is reported as a step that could not be performed, never as a failed or passed check.
- Automatic login follows initial launch. Set skipLogin on a sign-in workflow. A later launch restarts the app without resetting the fixture or repeating login.
- Use environment references such as `$TEST_PASSWORD` for credentials. Secure fields require these references. The driver suppresses screenshots of secure fields and all later captures after an environment value is typed. Other screen content can still contain personal information. Use synthetic fixtures only.
- The device field is an iPhone model name. Each path gets a new simulator, removed after the path. Reinstall uses Appium fullReset. Relaunch still begins each path with a new simulator. Fixture passes the project's reviewed fixtureArguments at first launch, e.g. `["--reset"]` for Tidy. No mode resets a remote database automatically.

## Record

Review every action, including login and any fixture arguments, before running `uxmate walk <id> --approve-actions`. The flag applies to this invocation. Risky labels and identifiers remain blocked even with allowDestructive. Unexpected foreground changes stop the path. System permission prompts are not automatically answered.

Recordings use the primary workflow fields with one PNG per captured step, normalized action boxes and opaque screen addresses. Check missed steps and captureOmitted before sharing evidence. Native network failures are not observable. Device logs are best effort. The driver does not store raw system logs.
