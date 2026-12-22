# Audit an iPhone app

UXMate can explore and record workflows in a native iPhone app running in the simulator. You need a Mac with Xcode and an iOS simulator runtime. Ask your assistant to "Use UXMate to set up iOS testing for this app." It runs `uxmate setup-ios` to check your Mac, tells you the one thing to do next if something is missing, and asks before it downloads anything. Audits run on temporary simulators that are deleted afterwards, so your own are left alone.

Before it starts, it asks everything in one message: which build to test, where that build's data goes, sign-in, which iPhone, what to focus on and what is off limits.

For safety, iPhone exploration only taps controls you have reviewed as read-only, and every recorded action needs your approval first. Point it at a test build that cannot reach production data. The details are in [the iOS guide](../skills/uxmate/references/ios.md), and [Tidy](../sample-ios/README.md) is a small sample app to try it on.

If your app needs signing in, press **Open the simulator** on the live page, sign in on the simulator named "UXMate sign-in", and press **I'm signed in**. UXMate records on copies of that simulator, never sees your password, and deletes it when the audit ends.

Real devices, iPads and Android are not supported yet. iPhone support has been tested with the Tidy sample on iPhone 16 and iPhone 17.
