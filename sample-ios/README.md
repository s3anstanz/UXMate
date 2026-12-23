# Tidy, the iOS sample app

Tidy is a small offline SwiftUI task app with planted UX bugs. It gives the
iOS driver a known app to test against, as `sample-app/` does for the web
driver. [BUGS.json](BUGS.json) is the answer key.

Tidy starts with two tasks. Normal launches keep edits in simulator
defaults. `--reset` restores the seed tasks, `--memory` discards changes on
exit, and `--explore` adds a long Settings list for scroll discovery.

## Tests that run anywhere

[fixtures/tasks.json](fixtures/tasks.json) is a reduced accessibility tree
from a real simulator capture. `test/ios-driver.test.mjs` and
`test/explore-ios.test.mjs` use it, so the driver is tested in CI without a
Mac.

## End-to-end checks on a Mac

Install Xcode with an iOS simulator runtime, then from the repository root:

```sh
npm ci --prefix skills/uxmate/ios-tools
node sample-ios/walk.mjs
node sample-ios/explore.mjs
node sample-ios/signin.mjs
```

`walk.mjs` builds Tidy, creates a temporary UXMate project under `build`,
and runs the public `init`, `confirm-backend` and `walk` commands. Its last
check expects the old task title, which shows the planted lost edit. It then
checks that a saved title is still there after reopening the task: the check
must fail on the normal build, and pass on one made with `build.sh --fixed`.
Last, it walks a step in a copy of the project, the way a tester does.

`explore.mjs` runs `crawl` with reviewed read-only controls. It checks that
two rows lead to one task detail, that destructive and unlabeled controls
stay blocked, and that About Tidy needs a scroll. It then replays the
proposed About workflow on a fresh simulator.

`signin.mjs` starts Tidy with `--sign-in`, which shows a sign-in screen, and
stands in for the person who signs in. It checks that every path is signed
in and has pictures, that a workflow can still start signed out, and that
the signed-in simulator is deleted.

Each run creates and deletes its own simulator. The first run builds
WebDriverAgent and can take several minutes. See
[native workflow recording](../skills/uxmate/references/ios.md) for using
UXMate on other apps.

## Notes from the first simulator runs

- Appium's JSON source puts the native ID in rawIdentifier and the spoken
  label in label. The plus button has a null label.
- The Calendar tab kept its label but changed its name between captures, so
  tabs are matched by tab bar, role and label.
- A tap during sheet presentation can return success without changing the
  screen. The driver waits for a stable screen and never repeats a tap.
