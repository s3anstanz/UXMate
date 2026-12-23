# Working in your harness

The files you produce are the same everywhere. Only the way you share out the work differs.

**If you can start subagents,** run the three researchers at the same time, then testers in batches of three to five. Give each one its brief, the paths it needs, and the one file it should write. Subagents may not be able to start their own, so keep it one level deep. Testers change the app's data, so do not let two work on the same record. If the app cannot cope with parallel use, run them one at a time.

**If you cannot,** do each role in turn and finish its file before starting the next. Do not reread earlier researchers' files until the judge stage. Record each researcher with `"separate": false` in `ranBy`, because you saw your own earlier answers. The board then counts their agreement as one finding. For `ux` and `reproduction` work, use a fresh session if you can. If you cannot, leave `reproduction` out of the finding, and say so in the `--note` of `uxmate done`. The person then sees that only one tester saw it.

**If you have no browser tool,** `uxmate crawl` and `uxmate walk` drive one for you.

**If nobody is there to respond,** such as in a scheduled run, never wait at the board. Workflows whose earlier verdicts still apply keep them. List the rest as needing review, and stop before testing anything unapproved. If the person asked for `uxmate auto`, follow "Auto" in `SKILL.md` instead.

**The live page** runs in the background after `uxmate live` returns. If your sandbox ends background programs, the page stops and the audit goes on without it. Run `uxmate live` again to bring it back. The person's sign-in is held by another background program, so it can be lost the same way. They then sign in once more.

**Permissions.** The scripts need to start a browser, open the app's address, and write to `.uxmate/`. Ask for those and nothing broader. If your sandbox blocks a browser from starting or from reaching the app's local address, ask the person to allow that one command rather than turning the sandbox off.

If `uxmate doctor` says Playwright is missing, show the person its install command and ask before running it.
