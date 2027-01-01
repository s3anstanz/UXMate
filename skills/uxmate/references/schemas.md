# State files

Everything is in `.uxmate/`. Run `uxmate validate <name>` after writing a file. Ids use letters, numbers, `-`, and `_`. Keep a workflow's id the same from run to run, so its history follows it.

## config.json

```json
{ "platform": "web", "baseUrl": "http://localhost:3000", "allowedHosts": [], "allowDestructive": false,
  "maxPages": 100, "maxPerRoute": 3, "maxWorkflows": 20,
  "login": [
    { "type": "goto", "url": "/login" },
    { "type": "fill", "role": "textbox", "name": "Email", "value": "$UXMATE_EMAIL" },
    { "type": "fill", "role": "textbox", "name": "Password", "value": "$UXMATE_PASSWORD" },
    { "type": "click", "role": "button", "name": "Sign in" } ] }
```

`signInUrl` is where Chrome opens for the person to sign in. `uxmate init --sign-in` and `uxmate login --url` set it. `chosen` appears when the person picked another copy of the app on the live page, and `baseUrl` is then that copy. `uxmate` writes and clears it, so leave it alone. Leave `login` out when a person can sign in. It is for runs with nobody at the computer: steps that sign in to a test account before exploring and before each walk. They are skipped when the person has signed in. Write secrets as `$NAME`, read from environment variables and never saved. If the sign-in page is on another host, that host must be in `allowedHosts`. `allowCleanup` is optional: `true` lets a workflow's `cleanup` delete the records that walk created, and nothing else. Add `"phone": false` when the app is not meant for phones. Otherwise every page and step is recorded on a desktop and in phone-size windows: by default `"phones": ["iphone-18-pro", "iphone-18-pro-max", "iphone-se"]`. The first is the main phone, whose pictures researchers judge; the board can switch to any of them. Other choices are `iphone-air` and `iphone-17e`. Name fewer phones to make walks faster.

Never put a user name or password in `baseUrl` or `signInUrl`: addresses are saved and shown in the report, so they are refused there. If the browser itself asks for a sign-in before the app opens, add `"basicAuth": { "username": "$APP_USER", "password": "$APP_PASSWORD" }` and set those environment variables. The password must be a `$NAME`.

`offLimits` lists paths to leave alone, such as `["/admin"]`. Crawls and walks refuse them and everything under them. An entry can also be a query: `"?team="` refuses any address with `team` in it, and `"/people?team=south"` refuses only that one. Use one for links that switch workspace. It covers pages, not requests an allowed page makes. `mustShow` names what is on screen only in the right account or workspace, such as `{ "role": "button", "name": "North clinic" }`. Name the control that switches workspace if there is one, so that an app with the workspace in its address is checked too. Web only. Crawls and walks stop when it is missing at the start, or when a page or step makes it go away. A page that never shows it is fine: the app's first page then decides, at desktop size. On phones it is checked only at the start and end of a crawl or of each path in a walk, and when something fails. Leave it out when the app has one workspace, or when switching workspace is what you are recording.

`setup` holds what was settled before the audit began, and `uxmate init` clears it:

```json
"setup": { "focus": "Reports and forms", "limits": "Do not email anyone", "assumed": ["Tested on localhost:3000, because no address was given."] }
```

`assumed` is for points nobody was asked about. The report lists them.

## inventory.json

```json
{ "items": [ { "id": "task-detail", "kind": "route", "name": "Task detail", "path": "/tasks/:id", "source": "src/routes.ts:14" } ] }
```

`kind` is `route`, `screen`, `component`, `form`, `role`, or `state`. Give every route a `path`.

For a web app, add `"designSystem": { "has": "none" }` beside `items`, or `"some"` or `"full"` with its file as `source`. See `references/map.md`.

## proposals/<researcher>.json

```json
{ "persona": "code", "ranBy": { "agent": "subagent-code", "separate": true }, "workflows": [ ] }
```

`ranBy` says who did the research. `agent` names that agent or session. Set `separate` to true only when it ran as its own agent that never saw another researcher's work or reasoning. If one agent played several roles, give each file the same `agent` and set `separate` to false. The board then counts their agreement as one finding, not several.

Workflows use the format below. Leave out `foundBy` and use an empty `dissent` list. The judge fills in both.

## workflows.json

```json
{ "workflows": [ {
  "id": "create-task", "title": "Create a task", "persona": "New user", "goal": "Write down something to do",
  "score": 9, "confidence": "high", "foundBy": ["code", "live", "docs"],
  "evidence": ["Main button on the first screen", "Writes a task (src/tasks.ts:40)"], "dissent": [],
  "steps": [
    { "id": "list", "label": "Open the task list", "action": { "type": "goto", "url": "/tasks" },
      "friction": [], "next": [ { "to": "title", "label": "clicks New task" } ] },
    { "id": "title", "label": "Start a new task", "action": { "type": "click", "role": "link", "name": "New task" },
      "expect": [ { "role": "heading", "name": "New task" }, { "url": "/tasks/new" } ],
      "friction": [ { "problem": "The field has no label", "why": "Nothing says what to type", "severity": "high",
        "evidence": "The textbox has no name", "verified": true, "at": { "role": "textbox", "name": "" } } ],
      "next": [] } ] } ] }
```

- `action` is what the user does to *arrive* at the step: `goto`, `click`, `fill`, `press`, `swipe`, or `wait`. Use the exact visible name of the control.
- `wait` holds until something appears, for up to 15 seconds: `{ "type": "wait", "role": "text", "name": "Import finished" }`, or `{ "type": "wait", "url": "/tasks/" }` for an address. Use it for slow saves, uploads, and anything that finishes later. It also works in `login` and `phoneFirst`.
- `expect` is optional on a step: the outcomes it should show once its action is done, each allowed 5 seconds to appear. `{ "name": "Task saved" }` is words anywhere on the page, `{ "role": "heading", "name": "Buy milk" }` is a heading or control, `{ "url": "/tasks/" }` means the address starts with that, and `"absent": true` means it must be gone. On iOS, `"on": true` or `false` checks a switch, `"value"` checks what a text field holds, and a `name` that ends in `*` matches the start of a label. Give every workflow at least one, on the step that finishes the goal, so the walk shows whether it worked and not only that the clicks happened. The walk waits for data a click asks for, but not for a page that updates on a timer, so add an `expect` there too. Words behind an open dialog do not count as showing.
- `next` lists the ways onward, with the usual one first. Others become side paths.
- `score` runs from 0 to 10 for importance. `confidence` is the strength of the evidence, not how sure you feel.
- `at` is optional. It names the control with the problem, so the pin lands on it. It can also be a `heading`, an `alert`, a `dialog`, or plain words: `{ "role": "text", "name": "3 open tasks" }`. In an iPhone app, an `accessibilityIdentifier` can take the place of the name, as in `action`. When something is missing, point at the closest thing on screen, or leave it out.
- `only` is optional on friction: `"phone"` or `"desktop"`, when the other size does not have the problem. The board then shows it on the screen it happens on.
- `code` is optional on friction, and on a finding: the lines that cause the problem, such as `{ "file": "src/deals.ts", "snippet": "value: parseInt(form.value),", "why": "parseInt stops at the comma, so 12,500 becomes 12.", "sure": true }`. `file` is a path in the project. `snippet` is whole lines, copied exactly, 12 or fewer, and must not hold a secret. The board looks it up in the file and works out the line number. If the same lines are there more than once, add the `line` they start on. `why` is one plain sentence. Set `sure` to true only when you saw that these lines cause it, for example by following the value that went wrong. The board then says "Confirmed", and otherwise "Likely".
- `phoneFirst` is optional on a step: a list of actions a phone needs before `action`, such as `[{ "type": "click", "role": "button", "name": "Menu" }]`.
- When a step fails, `uxmate walk` names a picture of what was on screen. Look at it before you change the step.
- For a key press, use `{ "type": "press", "value": "Enter" }`. For a control with no name, use its role and `"name": ""`.
- For `fill`, `name` is the field's label and `value` is what to type. For a dropdown, add `"role": "combobox"` and give the option's visible words as `value`. `$NAME` values are read from the environment in workflows too.
- `{unique}` in a `value`, `name` or `url` becomes a tag that is new for every walk, screen and path, such as `uxm3fa9c1d`. Use it in anything a walk creates, such as `"Buy milk {unique}"`, so desktop and phone records, and later walks, do not share names. A later step can click it by the same name.
- `cleanup` is optional on a workflow: actions run after each path, in the same session, to remove what it created. They must open the record by clicking its `{unique}` name before any delete, and only a click can delete, such as `[{ "type": "goto", "url": "/tasks" }, { "type": "click", "role": "link", "name": "Buy milk {unique}" }, { "type": "click", "role": "link", "name": "Delete task" }]`. A delete there needs `allowCleanup` in `config.json`. Cleanup is skipped for a path that typed nothing with `{unique}`.
- If you only have the words on a page and not the kind of control, use your best guess and say so in `evidence`. The walk will show whether it was right.
- Never write `screenshot`, `url`, `ms`, `fields`, `required`, `missed`, `checked`, `phone`, `otherPhones`, or any `box` or `phoneBox`. The walk fills them in.

## A proposal, inside a workflow

```json
"proposal": { "rationale": "Only the title is required, so it fits on one page.",
  "tradeoffs": ["There is no review page"],
  "checks": ["Creating a task takes one page", "A message confirms the save"],
  "steps": [ { "id": "form", "label": "Fill in one short form", "friction": [], "next": [],
    "wireframe": { "title": "New task", "elements": [
      { "type": "input", "label": "Title" }, { "type": "button", "label": "Create task", "changed": true } ] } } ] }
```

Element types are `heading`, `text`, `input`, `button`, `list`, `image`, `nav`, and `message`.

## findings/<id>.json

```json
{ "id": "create-task--edge--blank-title", "assignmentId": "create-task--edge", "kind": "bug", "title": "A title of only spaces is accepted",
  "severity": "medium", "steps": ["Open /tasks/new", "Type three spaces", "Finish the form"],
  "expected": "A message asking for a title", "actual": "A blank task appears", "evidence": ["shots/findings/create-task--edge--blank-title.png"],
  "foundBy": "tester-3", "reproduction": { "by": "checker-1", "reproduced": true, "notes": "A blank row appeared after submitting three spaces" } }
```

`id` is the assignment id, `--`, and a short name, so no two testers write the same file. `kind` is `bug` or `ux`. Include `device` as `Desktop`, `Phone`, or `Both` when observed. Otherwise leave it out. Add `issueId` when it matches a known issue in `uxmate memory`. Leave `reproduction` out until a different tester has tried. `sameAs` holds the id of another finding on the same workflow that is the same bug or idea in other words, so the two count once. Findings with the same title or the same `issueId` count once by themselves.

## results/<assignment id>.json

```json
{ "assignmentId": "create-task--happy", "by": "tester-1", "outcome": "passed", "notes": "" }
```

`outcome` is `passed`, `issues`, or `blocked`. Every assignment needs one, even when it has findings. A passed `recheck` needs an observation in `notes` to close the issue. For a `verify` assignment add `"checks": [ { "text": "<copied exactly>", "passed": true, "evidence": "<what you saw>" } ]`.

## design.json

A design system for a web app that has none, made from what `uxmate design` lists. Every value must be one it lists, written the same way.

```json
{ "colors": [ { "id": "brand", "name": "Brand", "value": "#1f6b52", "jobs": ["fill", "text"], "use": "The main button and links" },
    { "id": "divider", "name": "Divider", "value": "#e4e8e4", "jobs": ["line"], "merge": ["#eef1ed"], "ask": "Are the lighter lines in tables meant to be different?" } ],
  "sizes": [ { "id": "body", "name": "Body", "value": "15px", "merge": ["14.5px"] } ],
  "weights": [], "fonts": [], "corners": [], "spaces": [], "shadows": [],
  "components": [ { "id": "main-button", "name": "Main button", "kind": "button", "seen": ["a.btn.primary"], "file": "src/Button.jsx" } ],
  "left": [ { "kind": "fill", "value": "#e8e2f6", "why": "The color of one person's avatar" } ] }
```

- Name a style by its job, such as "Divider", never by its look, such as "Light gray".
- A color's `jobs` are `text`, `fill` for backgrounds, and `line`. `merge` lists the values that would become this one. Only merge values that do the same job and that nobody would miss.
- `kind` is `button`, `field`, `label` or `card`, and `seen` holds what `uxmate design` shows between `<` and `>`. Components that look different can share the same one, such as two plain `button`s.
- `left` holds what is not part of the design system, with the reason. Its `kind` is `text`, `fill`, `line`, `size`, `weight`, `font`, `corner`, `space` or `shadow`, or a component's kind with what is between `<` and `>` as `value`.
- When you are not sure what something is for, say so with a question in `ask`. A wrong name does more harm than a missing one.
- `references/design.md` says when to make one, and what happens once the person said yes.
- `uxmate validate design` refuses values that were never on screen and styles with two names. It also lists what has no name yet, and words that are hard to read on their background.

## design-names.json

Only when you wrote a name into the project that is not the one on the board, such as one the person asked for. Save it before `uxmate design --done`.

```json
{ "names": [ { "list": "colors", "id": "red", "name": "Danger" } ] }
```

- `list` and `id` are those in the design system that `uxmate review` gave you.

## design-ideas.json

Two to five ideas for a better look, drawn on the running app with `uxmate design --ideas`. See `references/design.md`.

```json
{ "ideas": [ { "id": "calmer-background", "title": "A calmer background", "why": "The peach behind every screen is as strong as the orange buttons.",
    "screen": "/tasks", "css": ":root { --color-page: #faf7f5 } .card { box-shadow: 0 6px 20px rgba(43, 27, 61, .05) }" } ] }
```

- `screen` is a screen the crawl opened, and the one that shows the idea best.
- `css` only draws the picture. It goes on top of the app's own styles and is never written into the project.
