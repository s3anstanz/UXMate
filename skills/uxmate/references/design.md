# Make a design system

A design system gives each color, text style, space and component one name, so every screen uses the same ones. You make it from what is on screen, the person says if it is right, and you write it into the project. Web apps only.

Never start one by yourself. Do it when the person asks for it, or when `uxmate review` returns `"status": "design-wanted"`. Never do it under auto.

## Only a design system, without an audit

When someone asks for `/uxmate design`, or for a design system and nothing else:

1. Look for one in the code first: a theme file, named values such as CSS variables, a component library. If the project already has one, say where it is and ask what they are missing. Do not make a second one. Two things are not one yet, so go on: a library with its own standard look, such as Bootstrap, and a few names that most screens do not use. Build on the names that are there.
2. Set up as in "Before you start a web audit" in `SKILL.md`, but ask only where the app runs, how to sign in and what is off limits.
3. Run `uxmate live`. If it says there is no live page, stop and tell the person: they have to see the design system and say yes in a browser on this computer. Otherwise run `uxmate crawl`. The styles are read only from screens the crawl opens, so add what links did not reach with `uxmate crawl --seed /path`. Leave out `uxmate coverage` and `uxmate mark`, and define no workflows.
4. Run `uxmate design --start`, do "Propose it" below, then run `uxmate review`. The board opens on the design system.
5. Do what `uxmate review` returns until it says `"status": "finished"`. There is no report to write and nothing to run `uxmate finish` on. Say what you wrote and where.

## Propose it

1. Run `uxmate design`. It lists every color, text size, corner, space and component with how often it was seen, and the colors nobody could tell apart. If it found nothing, run `uxmate crawl`.
2. Look at the screenshots in `.uxmate/shots/` and find where the values come from in the code. Names already used there beat new ones. If a name there has another value than the screens show, leave it alone and pick a new name.
3. Write `.uxmate/design.json` in the format in `references/schemas.md`.
   - Name what a style is for, such as "Late" or "Divider". Counts only say how common it is.
   - Merge two values only when they do the same job and look like an accident. Never merge two status colors, however close they look.
   - Leave out what comes with the content, such as avatars, charts and photos, and put it under `left` with the reason.
   - Keep it small. A value used once on one screen seldom needs a name.
   - Put at most three questions in `ask`, and only ones the code and the screens cannot answer.
4. Run `uxmate validate design`. Fix everything it refuses. Read what it doubts: name it, merge it, leave it out, or decide it is fine.
5. Run `uxmate review`. Nothing is written into the project before the person says yes there.

## Write it into the project

`uxmate review` returns `"status": "design"` with exactly what the person said yes to. Their choices are already in it.

1. **Use the format the project has.** Add one place for the names, not a second one beside it:
   | The project uses | Put the names in |
   |---|---|
   | Plain CSS, or CSS modules | Custom properties on `:root`, in the file that already has some, or else in the project's own stylesheet that loads first. Never in a library's file |
   | Tailwind 4 | `@theme` in the main stylesheet |
   | Tailwind 3 | `theme.extend` in the Tailwind config |
   | Sass or Less | Variables in the file the others already import |
   | A theme object, such as with styled-components, Emotion or MUI | That object |
2. **Change no screen.** Add names and values only. Do not replace values in components, delete styles, or override what the framework ships with: under Tailwind, a name that already exists changes every screen that uses it. Build or start the app and compare a few screens with their pictures in `.uxmate/shots/` to make sure.
3. **Write `DESIGN.md`** beside the README, or in the folder the project keeps its docs in. If there is one already, add to it. Give each name with its value and what it is for, then each component with its file and when to use it. End with what was merged and what still uses the old values, the questions nobody answered, and what was not checked: hover, focus, dark mode, and the screens that could not be read.
4. If the project has instructions for agents, such as `AGENTS.md` or `CLAUDE.md`, suggest one line that points to `DESIGN.md`. Add it only if the person agrees.
5. Run `uxmate design --done`, then `uxmate review` for what is next. Tell the person which files you added or changed. No screen uses the names yet. The board asks them about that next.

## Use it on the screens

`uxmate review` returns `"status": "design-use"` when the person wants the design system on their screens. `ask` says which of these it is:

- **`use`**: change the screens, as below.
- **`fix`**: they looked at the pictures from before and after. `off` has what they wrote about each screen. Fix that and keep the rest.
- **`undo`**: they want their screens as they were. Undo what you changed here, and nothing else. The names and `DESIGN.md` stay.

To change the screens:

1. **Run `uxmate design --before` first**, while the app still runs the old code. It takes a picture of every screen the crawl opened. It also lists old values that are on none of them, such as those of a dialog, so you can find these in the code.
2. **Use the names that change nothing.** Replace each value in the project's own code with the name that has the same value. Look at all of it, also dark corners such as narrow screens, hover and error messages. Leave out library files, what comes with the content, and one-off measurements such as the width of a sidebar.
3. **Replace the values under `change`**, one kind at a time: colors, text, corners, then spacing. Look at what each place is for before you change it. The same value can do two jobs, and the empty part of a progress bar is not a calendar day because both are pale purple. Spacing moves everything after it, so look at a phone too.
4. **Run `uxmate design --after`**, with the app running the new code. It takes the pictures again and lists old values that are still on those screens. It does not check dialogs, hover or other phone sizes, so search the code for these. Change what is left too, or say why something stays with `--note "..."`. The person reads that note, so keep it to one plain sentence.
5. **Look at the pictures yourself**, in the newest two folders in `.uxmate/shots/_design/`. Fix words that wrap badly, things that no longer line up and anything too pale to see, then run `uxmate design --after` again.
6. Bring the end of `DESIGN.md` up to date: what still uses old values. Then run `uxmate review`. The person sees each screen before and after, and keeps it, says what is off, or has it put back.
