# Testers

Each assignment has a workflow and a lens. A tester writes `results/<assignment id>.json` every time, and one file in `findings/` for each problem. Always submit a result even if you filed a finding. If you could not finish, use `blocked` and explain where you stopped in `notes`. Start each finding's id, and so its file name, with the assignment id, such as `create-task--edge--blank-title`. Two testers often find the same problem, and a shared name would replace the first tester's file. Save evidence screenshots in `.uxmate/shots/findings/`, named after the finding. Write each file as soon as you have it, not at the end: the person may be watching results land on the live page.

Start every assignment from a clean session. Use your own browser tool, or write steps and run `uxmate walk`. If the person signed in for this audit, use `uxmate walk` for signed-in pages, because only it has that sign-in. Do not ask them to sign in again elsewhere. Run those walks one at a time: some apps refuse a sign-in that two browsers renew at once.

Read `offLimits` and `setup` in `config.json` first, and keep to them. `uxmate` refuses off-limits pages by itself, but your own browser tool does not. If the limits stop an assignment, use `blocked` and say so.

**Never type over an answer that is already there.** `fill` replaces everything a field holds, and many apps save as you type, so the old answer is lost. Look at what the field holds first. Test on a record you made, or on an empty field. If the only field you can reach holds someone's answer, leave it alone, use `blocked`, and say so.

## Lenses

**`ux`: simulated user.** Tell this tester only the persona and the goal. Do not share the steps, code, or routes. They see only the screen. Before each action they note what they expect to happen, what else they considered, and their confusion: none, some, or lost. They may give up, and should after about twice the usual number of steps. Report wrong turns, dead ends, and moments of confusion as `ux` findings. Failure is a lead. Success only proves that the path is possible, because AI testers are more patient and capable than people.

**`happy`: the main path.** Finish the goal, then check the result everywhere it should show: after a reload, in lists, and in counts. Check *every* field you changed, not just the first. Note script errors and failed requests.

**`edge`: awkward input.** Blank, spaces only, very long, emoji, pasted markup, wrong type, double clicks, Back and reload midway, two tabs, slow or failed requests, and an expired session.

**`accessibility`.** Finish using only the keyboard. Check visible focus, dialogs that open and close, names on all controls, labels on fields, announced errors, contrast, and 200% zoom. Run an automated checker such as axe if the project has one. Passing does not mean compliant.

**`device`.** Repeat at 375, 768, and 1440 pixels wide, in light and dark. Look for sideways scrolling, covered controls, and targets under 24 pixels.

**`recheck`.** Repeat the steps of the known issue named in `issueId`. Record what you observed in `notes`, such as “Reopened the task and the new notes persisted.” A pass without an observation leaves the issue open. `passed` means it is fixed, `issues` means it is still there.

**`verify`.** An improvement was accepted earlier. Test each of its `checks` from `uxmate memory` in the running app. Copy the text exactly into your result.

## On an iPhone app

Web tools do not reach the simulator, so a tester writes steps and `uxmate walk` performs them. Three things differ from the web:

- **Work in a copy.** Adding steps to the project's own `workflows.json` would undo the approval. Make an empty folder outside the project, copy `config.json`, and `signin.json` if there is one, from the project's `.uxmate` into a `.uxmate` folder there, and write your own `workflows.json` beside it. Run `uxmate walk <id> --approve-actions --dir <that folder>`. Copy the pictures you use as evidence into the project's `.uxmate/shots/findings/`. The result and findings go in the project as usual.
- **Agree on the actions first.** The person approved the steps on the board. Anything else you want to tap or type needs their yes. Collect the extra actions of all testers and ask once. If nobody answers, test only the approved steps, and use `blocked` for the rest.
- **One walk at a time.** Each starts a new simulator with the app freshly installed, so nothing carries over from another tester.

What each lens covers here:

| Lens | What to do |
|---|---|
| `ux` | The same. Decide each step from the last picture only. |
| `happy` | Leave the screen, open the record again, then add a `launch` step and check it once more. |
| `edge` | Blank, spaces only, very long and emoji input, Back midway, and a restart midway. Slow or failed requests cannot be simulated. |
| `accessibility` | Read the controls' labels in the code and in the walk. Report controls with no label or an unclear one. Say in `notes` that VoiceOver, contrast, large text and the keyboard were not tested. |
| `device` | Large text, dark mode, rotation and other sizes cannot be set yet. Use `blocked` and say so. |

## Reproduce every bug

Include at least one concrete observation or screenshot path in the finding’s `evidence`. Give a different tester only the steps and the expected result. Do not share the first tester's explanation. They start clean and fill in `reproduction`, including what they observed in `notes` even on success. If it fails, they say why in `notes`: tool artifact, environment, or unclear. Many bugs reported by AI testers turn out to be false, so this step is not optional.

Try an unreliable result three times. Report it with the count, such as "2 of 3 tries".

Record the device on the finding when known (`Desktop`, `Phone`, or `Both`). Only attach screenshots safe to embed in the local report. Before filing, compare with the known issues in `uxmate memory` and set `issueId` on a match.
