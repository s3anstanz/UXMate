# Audit an iPhone app

UXMate can explore and record workflows in a native iPhone app running in the simulator. You need a Mac with Xcode and an iOS simulator runtime. Ask your assistant to "Use UXMate to set up iOS testing for this app." It runs `uxmate setup-ios` to check your Mac and create a dedicated simulator, so your own simulators are left alone. The pinned Appium tools are then installed once, with `npm ci` in the skill's `ios-tools` folder.

For safety, iOS exploration only taps controls you have reviewed as read-only, and every recorded action needs your approval first. Point it at a test build that cannot reach production data. The details are in [the iOS guide](../skills/uxmate/references/ios.md), and [Tidy](../sample-ios/README.md) is a small sample app to try it on.

Real devices, iPads and Android are not supported yet. iPhone support has been tested with the Tidy sample on iPhone 16.
