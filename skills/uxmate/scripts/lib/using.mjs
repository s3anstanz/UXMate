import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { agreed, inProject } from './designing.mjs';
import { launchBrowser, phonesFor } from './drivers/web.mjs';
import { alone } from './line.mjs';
import { loadMemory } from './memory.mjs';
import { differ, reopen } from './pictures.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';
import { readStyles } from './styles.mjs';
import { choicesOf } from './tidy.mjs';

// Using a finished design system on the app's screens. The agent takes a picture of every screen, changes the code, and
// takes them again. The person looks at both and keeps the result, says what is off, or has it all put back.

const USE = 'design-use', FOLDER = 'shots/design';
const save = (dir, use) => { if (use) writeState(dir, USE, use); else rmSync(join(stateDir(dir), `${USE}.json`), { force: true }); };
/** What is left of a request once its audit is over. Screens that were already changed stay changed, though nobody answered. */
const settled = use => ['done', 'back'].includes(use.state) ? use : use.screens?.some(s => s.after) ? { ...use, state: 'done' } : null;
/** The request about the design system that is in the project now. One about an earlier design system counts for nothing. */
function current(dir) {
  const use = hasState(dir, USE) ? readState(dir, USE) : null, of = use && inProject(dir)?.sentAt;
  return !use || use.of !== of ? null : use.run === loadMemory(dir).run ? use : settled(use);
}
const isOpen = use => ['waiting', 'working'].includes(use?.state);
/** Whether the agent is changing the screens, or will get to it. */
export const useWaits = dir => isOpen(current(dir));
/** What the board shows. Nothing until the person asked for it. */
export function useData(dir) { try { return current(dir); } catch { return null; } }
/** A new audit starts, and nobody is working on what was sent before it. */
export const forgetUse = dir => { let use = null; try { use = current(dir); } catch {} save(dir, use && settled(use)); };

/** The person wants the design system on their screens. `of` says which one they were looking at. */
export const useDesign = (dir, { of }) => alone(dir, () => {
  const last = current(dir);
  if (isOpen(last) || last?.state === 'ready') throw new Error('This was already sent to your agent.');
  if (!of || inProject(dir)?.sentAt !== of) throw new Error('Your design system changed in the meantime. Look at it again first.');
  save(dir, { run: loadMemory(dir).run, of, sentAt: new Date().toISOString(), ask: 'use', state: 'waiting', notes: {} });
});
/** What the person says about the pictures: they are fine, something is off on some screens, or it all goes back. `sentAt` says which round they looked at. */
export const answerUse = (dir, { ask, notes = {}, sentAt }) => alone(dir, () => {
  const use = current(dir);
  if (use?.state !== 'ready' || use.sentAt !== sentAt) throw new Error('Your screens changed in the meantime. These are the new pictures.');
  if (ask === 'keep') return save(dir, { ...use, state: 'done' });
  if (!['fix', 'undo'].includes(ask)) throw new Error('Say if it stays, has to be fixed, or goes back.');
  const said = Object.fromEntries(use.screens.flatMap(({ url }) => notes[url]?.trim() ? [[url, notes[url].trim()]] : []));
  if (ask === 'fix' && !Object.keys(said).length) throw new Error('Say what is off first.');
  save(dir, { ...use, ask, notes: ask === 'fix' ? said : {}, state: 'waiting', sentAt: new Date().toISOString() });
});
/** Takes the last request back, while the agent has not started on it. Gives back the notes, to change them. */
export const withdrawUse = (dir, { sentAt }) => alone(dir, () => {
  const use = current(dir); if (!isOpen(use) || use.sentAt !== sentAt) return {};
  if (use.state !== 'waiting') throw new Error('Your agent has already started on it.');
  save(dir, use.screens ? { ...use, state: 'ready' } : null); return { back: true, notes: use.notes };
});

/** Every value that has to go, with the one that takes its place. */
const movesOf = design => choicesOf(design).flatMap(({ id, one, moves }) => moves.flatMap(m => m.from.map(from => ({ kind: id, what: one, from, to: m.to, name: m.name }))));
/** Hands the agent what the person asked for, again and again until it is done. */
export const takeUse = dir => alone(dir, () => {
  const use = current(dir); if (!isOpen(use)) return null;
  if (use.state === 'waiting') save(dir, { ...use, state: 'working' });
  const { design, answers, notes } = agreed(inProject(dir)), last = 'Then run "uxmate design --after". It takes the pictures again and says what was missed. "uxmate review" is next.';
  const todo = {
    use: ['Run "uxmate design --before" before you change any code. It takes a picture of every screen, and those cannot be taken later.', 'Read references/design.md and do "Use it on the screens": use the names everywhere in the code, and replace every value under "change".', last],
    fix: ['The person looked at the pictures from before and after. "off" is what they wrote about each screen. Fix that and keep the rest.', last],
    undo: ['The person wants their screens as they were. Undo what you changed for "Use it on the screens", and nothing else. The names and DESIGN.md stay.', last],
  };
  return { status: 'design-use', ask: use.ask, design, answers, notes, ...(use.ask === 'use' ? { change: movesOf(design) } : {}), ...(use.ask === 'fix' ? { off: Object.entries(use.notes).map(([screen, note]) => ({ screen, note })) } : {}), todo: todo[use.ask] };
});

const working = dir => {
  const use = current(dir); if (use?.state === 'working') return use;
  throw new Error('The person has not asked for the design system on their screens. "uxmate review" says when they do.');
};
/** Takes a picture of each screen, on a desktop and on the main phone, in a folder of its own. */
async function photograph(dir, screens) {
  const config = readState(dir, 'config'), folder = `${FOLDER}/${Date.now()}`, shots = new Map(screens.map(s => [s.url, {}])), styles = [], missed = [];
  for (const [on, device] of [['desktop'], ...phonesFor(config).slice(0, 1).map(d => ['phone', d])]) {
    mkdirSync(join(stateDir(dir), folder, on), { recursive: true });
    await reopen(dir, config, device, screens, async (driver, { url }, n) => {
      const file = `${folder}/${on}/${String(n + 1).padStart(3, '0')}.png`; await driver.screenshot(join(stateDir(dir), file), { whole: true });
      shots.get(url)[on] = file; styles.push(await readStyles(driver, url, on));
    }, ({ url }, e) => missed.push({ url, on, why: e.message }));
  }
  return { folder, shots, styles, missed };
}
/** Deletes the pictures of earlier rounds, once the new ones are saved. */
const onlyKeep = (dir, screens) => {
  const used = new Set(screens.flatMap(s => [s.before, s.after].flatMap(x => Object.values(x ?? {}))).map(f => f.split('/')[2])), all = join(stateDir(dir), FOLDER);
  for (const f of readdirSync(all)) if (!used.has(f)) rmSync(join(all, basename(f)), { recursive: true, force: true });
};
const put = (dir, use, more) => alone(dir, () => { if (working(dir).sentAt !== use.sentAt) throw new Error('The person sent something else in the meantime. Run "uxmate review".'); save(dir, { ...use, ...more }); onlyKeep(dir, more.screens); });

/** Takes the pictures from before. They are taken once, because the code may be changed already when this runs again. */
export async function photographBefore(dir) {
  const use = working(dir); if (use.screens) return { screens: use.screens.length, again: true, missed: [] };
  const { pages } = readState(dir, 'exploration'), { shots, missed } = await photograph(dir, pages);
  const screens = pages.flatMap(({ url, title }) => Object.keys(shots.get(url)).length ? [{ url, title, before: shots.get(url) }] : []);
  if (!screens.length) throw new Error(`No screen could be opened: ${missed[0]?.why ?? 'none were found'}`);
  put(dir, use, { screens }); return { screens: screens.length, missed };
}

/** Values that had to go and are still on a screen. A value that another style has kept is fine. */
function leftOver(design, styles) {
  const colors = ['text', 'fill', 'line'], stays = new Set(design.colors.map(c => c.value)), found = [];
  for (const { kind, what, from, to, name } of movesOf(design)) {
    const color = colors.includes(kind); if (color && stays.has(from)) continue;
    const on = [...new Set(styles.filter(s => s.values.some(v => v.value === from && (color ? colors.includes(v.kind) : v.kind === kind) && v.n > (v.inline ?? 0))).map(s => s.screen.split('?')[0]))];
    if (on.length) found.push(`The ${what} ${from} is still on ${on.join(', ')}. It becomes ${to}, "${name}".`);
  }
  return found;
}
/**
 * Takes the pictures again and gives them to the person. What was missed stops it, unless `note` says why that is right.
 * The person sees that note.
 */
export async function photographAfter(dir, note = '') {
  const use = working(dir); if (!use.screens) throw new Error('There are no pictures from before. Undo your changes to the screens, run "uxmate design --before", and make them again.');
  const undo = use.ask === 'undo', { folder, shots, styles, missed } = await photograph(dir, use.screens), path = f => join(stateDir(dir), f);
  try {
    const browser = await launchBrowser(dir), page = await browser.newPage(), screens = [];
    try {
      for (const s of use.screens) {
        const after = shots.get(s.url), changed = {};
        for (const on of Object.keys(after)) if (s.before[on]) changed[on] = await differ(page, path(s.before[on]), path(after[on]));
        screens.push({ ...s, after, changed });
      }
    } finally { await browser.close(); }
    const different = screens.filter(s => Object.values(s.changed).some(Boolean));
    const wrong = [...missed.filter(m => use.screens.find(s => s.url === m.url).before[m.on]).map(m => `${m.url} opened before on ${m.on}, and not now: ${m.why}`),
      ...undo ? different.map(s => `${s.url} still looks different from before.`) : leftOver(agreed(inProject(dir)).design, styles)];
    if (wrong.length && !note.trim()) throw new Error(`${undo ? 'Not everything is back' : 'Not everything is done'}:\n- ${wrong.join('\n- ')}\nCheck that the app runs your new code, change these and run this again. If one is right as it is, say why with --note "...". The person sees that.`);
    put(dir, use, { screens, note: note.trim(), notes: {}, state: undo ? 'back' : 'ready' });
    return { screens: screens.length, different: different.length };
  } catch (e) { rmSync(path(folder), { recursive: true, force: true }); throw e; }
}
