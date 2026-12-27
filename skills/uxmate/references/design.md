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
5. If the person asked for another name, use that one, and save it in `.uxmate/design-names.json` (see `references/schemas.md`). The board shows it from then on.
6. Do "Draw ideas for a better look" below.
7. Run `uxmate design --done`, then `uxmate review` for what is next. Tell the person which files you added or changed. No screen uses the names yet. The board shows them your ideas and asks about that next.

## Draw ideas for a better look

A design system makes the screens consistent, not better looking. So suggest two to five changes to the look and feel, and show each one on the running app. The person takes the ones they like when they say yes to using the design system. No code changes here.

1. **Look at every picture in `.uxmate/shots/`**, on a desktop and a phone, as someone who sees the app for the first time. Look for what is loudest and should not be, colors that compete, words that are cut off, things too crowded or too far apart, headings that do not stand out, and space that is wasted.
2. **Keep it their app.** Keep the brand color, the font and the character. Change what gets in the way. An idea that would fit any app, such as "more modern", is not one.
3. **Write `.uxmate/design-ideas.json`** in the format in `references/schemas.md`. Each idea is one change that stands by itself, since the person may take only that one. `title` says what they get, such as "A calendar you can read". `why` says what is wrong now in one sentence, with something they can see or count, such as "6 of 8 names are cut off". `css` is only for the picture: it goes on top of the app's own styles, so use the app's own selectors and names. Words, order and steps stay as they are. Those are for the workflows.
4. **Run `uxmate design --ideas`**, with the app running. It draws each idea on every screen and says how many change. It refuses one that changes nothing on its own screen, or that makes a button or label hard to read.
5. **Look at the pictures it names**, on both sizes. There is one for every screen an idea changes, and the person sees only the one under `screen`. Check that all words are easy to read, also those outside of buttons, and that nothing broke on a screen you did not think of. Fix the CSS and run it again. Drop an idea that is not clearly better.

If the app looks good as it is, or no idea is left, write `{ "ideas": [] }` and run `uxmate design --ideas` too, so the board shows none. Never fill up the list.

## Use it on the screens

`uxmate review` returns `"status": "design-use"` when the person wants the design system on their screens. `ask` says which of these it is:

- **`use`**: change the screens, as below.
- **`fix`**: they looked at the pictures from before and after. `off` has what they wrote about each screen. Fix that and keep the rest.
- **`undo`**: they want their screens as they were. Undo what you changed here, and nothing else. The names stay, with the values they had before. Where `DESIGN.md` took over something from the ideas, put that back too.

To change the screens:

1. **Run `uxmate design --before` first**, while the app still runs the old code. It takes a picture of every screen the crawl opened. It also lists old values that are on none of them, such as those of a dialog, so you can find these in the code.
2. **Use the names that change nothing.** Replace each value in the project's own code with the name that has the same value. Look at all of it, also dark corners such as narrow screens, hover and error messages. Leave out library files, what comes with the content, and one-off measurements such as the width of a sidebar.
3. **Build what is under `ideas`**, if there is any. The person saw each one drawn with its `css` on its `screen`. Build the same look in the project's own code: change the value of a name where the idea changes it everywhere, and the component where it does not. Never paste the CSS in as one block on top. Bring `DESIGN.md` up to date with the new values. Where an idea and a value under `change` disagree, the idea wins.
4. **Replace the values under `change`**, one kind at a time: colors, text, corners, then spacing. Look at what each place is for before you change it. The same value can do two jobs, and the empty part of a progress bar is not a calendar day because both are pale purple. Spacing moves everything after it, so look at a phone too.
5. **Run `uxmate design --after`**, with the app running the new code. It takes the pictures again and lists old values that are still on those screens. It does not check dialogs, hover or other phone sizes, so search the code for these. Change what is left too, or say why something stays with `--note "..."`. The person reads that note, so keep it to one plain sentence.
6. **Look at the pictures yourself**, in the newest two folders in `.uxmate/shots/_design/`. Fix words that wrap badly, things that no longer line up and anything too pale to see, then run `uxmate design --after` again.
7. Bring the end of `DESIGN.md` up to date: what still uses old values. Then run `uxmate review`. The person sees each screen before and after, and keeps it, says what is off, or has it put back.
