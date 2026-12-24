# Recording a native iPhone workflow

UXMate explores read-only paths and records reviewed workflows on a simulator. Physical devices, iPads and Android are not supported. Use disposable data and a backend that cannot reach production. Appium cannot enforce a network allowlist.

## Before you start

1. Run `uxmate memory` and `uxmate setup-ios`. The second checks this Mac and names the next thing that is missing. Xcode, the Mac password and Apple's license are the person's to deal with. Downloads need their yes, then `uxmate setup-ios --fix --yes` does them. It creates no simulator: each path gets a temporary one, and the person's own are left alone.
2. **Ask everything once.** Look through the project for a few minutes: its scheme and bundle identifier, which server a Debug build talks to, whether it needs signing in, and its main screens. Then send one chat message with these six points, each filled in with your best guess, so the person can just say "looks good".

   > Before I start, here is what I plan to do. Say "looks good", or tell me what to change.
   > 1. **Build:** the Tidy scheme, built for the simulator in Debug. Or give me the path of a simulator build.
   > 2. **Data:** that build talks to your staging server, not to live data.
   > 3. **Sign-in:** needed. You sign in yourself, once, on a simulator I open. A test account is best.
   > 4. **iPhone:** iPhone 17. Or name another model.
   > 5. **Focus:** the whole app. Or name an area, such as settings.
   > 6. **Limits:** while exploring I only tap controls that open screens. Before recording I show you every action first. Is anything off limits?

   - For the iPhone, offer the model `uxmate setup-ios` named.
   - Leave out every point the person already covered, and add what `uxmate setup-ios` says must be downloaded.
   - Say where the build's data goes only if you found it in the code. If you did not, ask plainly. Never go on without an answer to this point, and never on live data.
   - Take silence on any other point as yes to your guess.
3. Build the app, unless they gave you a build. For example:

   ```sh
   xcodebuild -scheme Tidy -sdk iphonesimulator -configuration Debug -derivedDataPath build build
   ```

   A Debug build of an Expo or React Native app only runs beside its development server. Build those in Release, and set the server it talks to when you build. A Release build may use live data by default, so check.

4. Set up the audit from the app project. Leave out `--device` for the iPhone that `uxmate setup-ios` named.

   ```sh
   uxmate init --ios --app build/Build/Products/Debug-iphonesimulator/Tidy.app --bundle org.uxmate.sample.tidy --device "iPhone 16"
   ```

   Record the rest in `config.json`: an area in `setup.focus`, and anything off limits in `setup.limits`. `offLimits` takes web paths only, so nothing enforces a limit here but you.
5. Check that the path, bundle identifier and version it prints are the build you agreed on. Then run `uxmate confirm-backend`, which records the person's answer about the data. It does not check network traffic. Every new build needs it again.
6. Run `uxmate live`, so the person can watch. The browser setup and the window sizes are for web audits, so skip them.
7. If the app needs signing in, follow "Sign in" below before you explore.

## Sign in

The person signs in once, by hand, on a simulator made for it. Every path then works on a copy, so nothing a walk does can sign them out.

1. Run `uxmate login`, and tell the person in chat what it prints. On the live page they press **Open the simulator**, sign in on the simulator named "UXMate sign-in", answer anything iOS asks, such as "Save Password?", and press **I'm signed in**. The app stays open on that simulator until then. After that the simulator restarts for a picture of the app and closes, on purpose. The live page then shows only that picture. If the simulators are not in view, they are in the Simulator app, or in Device Hub in newer versions of Xcode.
2. `uxmate login` waits up to 90 seconds. If it says they have not signed in yet, do other work and run it again. If they tell you in chat that they are in, run `uxmate login --done`.
3. Nothing can tell from outside whether they really are in. Look at the picture on the live page, and at the first one of the next crawl or walk. If it shows the sign-in screen, ask them to press **Switch account** on the live page and sign in again. Do the same if the app signs them out later.

- Never type the person's password, ask for it, or read it from a file.
- Give a workflow about signing in `"skipLogin": true`. It then starts on a new simulator, signed out.
- A signed-in app is only restarted between paths of a crawl, never reinstalled, because that would sign it out. The fixture arguments are used once, before the person signs in.
- The simulator is deleted by `uxmate finish`, by the next `uxmate init`, and after 30 minutes without use when no live page is open.
- If nobody is at this Mac, use `login` steps with a test account whose `$NAME` variables are already set (see `schemas.md`). No pictures are taken after such a value is typed. If they are not set, audit what works signed out, and say in the report what sign-in kept you from.

The pinned Appium is installed in the skill's `ios-tools` folder, so installing the skill again removes it. `uxmate setup-ios --fix --yes` puts it back. To use another trusted copy, set `UXMATE_IOS_TOOLS` to its absolute path. The combination that has been tested is Xcode 27.3, iOS 27.3, iPhone 16 or 17, and Node 24.19.0.

## What changes in each stage

| Stage | On an iPhone app |
|---|---|
| 1. Map | The same. Name a screen by its view or title, since it has no address. |
| 2. Explore | Follow "Discover read-only workflows" below, not `explore.md`. |
| 3. Define | The same researchers and judge. Start from the paths you picked in `proposals/ios.json`. Record with `uxmate walk <id> --approve-actions` (see "Record"). There is one recording, so leave out `phoneFirst` and `only`. |
| 4. Judge | The same board. |
| 5. Unleash | The same assignments. Testers follow "On an iPhone app" in `testers.md`. |

After a fix, build the app again, run `uxmate confirm-backend`, and walk the workflow once more.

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

- Prefer a stable accessibilityIdentifier. A name matches the spoken label. Both must agree when both are given. A role or ancestor container can constrain the match. An ambiguous live match stops the path. End a name with `*` when only its start stays the same, as in `"Fence check*"` for a card that reads "Fence check, 1 of 5 forms started".
- Use launch, click, fill, back, swipe up or down, and press Enter or Return. Back requires the system BackButton inside a navigation bar. Unsupported actions fail without a fallback tap.
- Include an expectation for the starting screen and every navigation or submission. Without one the walker checks visual tree stability only. An expected control proves its presence, not business success.
- A check with both an identifier and a `name` tests the exact words. Add `"absent": true` for something that must be gone, or `"on": true` or `false` for a switch. For what a text field holds, name the field and add its `value`, as in `{"role":"textbox", "name":"Title", "value":"Buy milk"}`. Each check has 15 seconds to come true. An `expect` can be a list.
- To check that a change was saved, make the trip explicit: save, go back, open the same record again and expect the new words there. Add a `launch` step and open it once more to check that it survives a restart. The words shown right after saving prove nothing.
- A failed check keeps the picture and what the screen said, then ends that path, because going on from the wrong screen could tap something nobody reviewed. A screen that could not be read is reported as a step that could not be performed, never as a failed or passed check.
- `login` steps follow the initial launch, unless the person signed in by hand. Set skipLogin on a sign-in workflow. A later launch restarts the app without resetting the fixture or repeating login.
- Use environment references such as `$TEST_PASSWORD` for credentials. Secure fields require these references. The driver suppresses screenshots of secure fields and all later captures after an environment value is typed. Other screen content can still contain personal information. Use synthetic fixtures only.
- The device field is an iPhone model name. Each path gets a new simulator, removed after the path. Reinstall uses Appium fullReset. Relaunch still begins each path with a new simulator. Fixture passes the project's reviewed fixtureArguments at first launch, e.g. `["--reset"]` for Tidy. No mode resets a remote database automatically.

## Record

Review every action, including login and any fixture arguments, before running `uxmate walk <id> --approve-actions`. The flag applies to this invocation. Risky labels and identifiers remain blocked even with allowDestructive. Unexpected foreground changes stop the path. System permission prompts are not automatically answered.

Recordings use the primary workflow fields with one PNG per captured step, normalized action boxes and opaque screen addresses. Check missed steps and captureOmitted before sharing evidence. Native network failures are not observable. Device logs are best effort. The driver does not store raw system logs.

Every walk and crawl keeps its pictures in a folder of its own, named `ios-` and the time it began. Starting an audit and `uxmate finish` delete the ones that are over an hour old and that no file in `.uxmate` names, so give the full path of any picture you want to keep.
