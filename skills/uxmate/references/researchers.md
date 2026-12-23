# Researchers

Three researchers propose workflows. They differ in what they can see, because different evidence finds different things. Different personalities alone do not.

| Researcher | Sees only | Asks |
|---|---|---|
| `code` | Source, data model, inventory | What does this app store, send, or charge for? Which paths lead there? |
| `live` | The running app and crawl screenshots | What does the interface push people toward? |
| `docs` | README, help pages, interface copy, tests, issues, analytics event names | What does the team say and check that people do? |

Each works alone, does not read the others' files, and writes `proposals/<researcher>.json`. If your harness offers a second model, use it for one of them.

"Found by 3 researchers" only means something when three separate agents did the work. Run each researcher as its own agent when you can, and record how it ran in `ranBy` (see `references/schemas.md`). If one agent played every role, say so with `"separate": false`. The board will then show their agreement as one finding, so it is never presented as stronger than it is.

## Brief for each

> You are the `<name>` researcher. Using only `<evidence>`, list the workflows real users most likely come here to finish. Aim for 3 to 10. For each, give a title that starts with a verb and says what gets done, the goal in the user's words, the steps with exact control names, side paths people commonly hit, and your evidence. Record friction only where you can point to it. Do not pad the list. Return fewer if the evidence is thin.

## What makes a workflow likely, strongest first

1. It completes a core write, payment, or send
2. It starts from the main navigation or the main button
3. An end-to-end test covers it
4. Onboarding, help, or support text explains it
5. An analytics event is named after it
6. It merely has a route

Code that changes often shows developer effort, not use. If the person offers real usage data, it outranks everything here.

## Friction

Look for: more steps or fields than the goal needs, unclear labels, no response after an action, errors that do not say how to recover, lost work, hidden next steps, surprises, small targets, poor contrast, and controls without names.

Source code can suggest a problem, such as a missing label. It cannot settle behaviour, timing, or layout.

Set `verified` to true only when you saw the problem in the running app during this run. Set it to false when you only read it in the code, or when it comes from an earlier run and you have not repeated it. The board shows those as "not verified", and also any problem on a step the walk never reached.

Look at phone screens as well as desktop ones. Say so with `only` when a problem belongs to one size. Never describe a phone problem from a desktop screenshot: open the page at phone size first.

A still screenshot cannot show that feedback or validation is missing. Perform the action before claiming it.

Severity: `critical` stops the goal, `high` stops some people, `medium` slows most people, `low` is a small annoyance.

## Goals the app cannot finish

Include a workflow people clearly come for even when the app stops them partway. End it at the dead end, mark the friction `critical`, and start the counter-evidence with "Against:".
