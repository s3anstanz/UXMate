import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { agreed, inProject } from './designing.mjs';
import { takenIdeas } from './ideas.mjs';
import { launchBrowser, PHONES, phonesFor } from './drivers/web.mjs';
import { alone } from './line.mjs';
import { loadMemory } from './memory.mjs';
import { compare, reopen, standOut } from './pictures.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';
import { normalise } from './shape.mjs';
import { readStyles } from './styles.mjs';
import { choicesOf, KINDS } from './tidy.mjs';

// Using a finished design system on the app's screens. The agent takes a picture of every screen, changes the code, and
// takes them again. The person looks at both and keeps the result, says what is off, or has it all put back.

const USE = 'design-use', FOLDER = 'shots/_design'; // no workflow id can begin with _
const save = (dir, use) => { if (use) writeState(dir, USE, use); else rmSync(join(stateDir(dir), `${USE}.json`), { force: true }); };
/** What is left of a request once its audit is over. Screens that were already changed stay changed, though nobody answered. */
const settled = use => ['done', 'back'].includes(use.state) ? use : use.screens?.some(s => s.after) ? { ...use, state: 'done' } : use.last ?? null;
/** The request about the design system that is in the project now. One about an earlier design system counts for nothing. */
function current(dir) {
  const use = hasState(dir, USE) ? readState(dir, USE) : null, of = use && inProject(dir)?.sentAt;
  return !use || use.of !== of ? null : use.run === loadMemory(dir).run ? use : settled(use);
}
const isOpen = use => ['waiting', 'working'].includes(use?.state);
/** Whether the agent is changing the screens, or will get to it. */
export const useWaits = dir => isOpen(current(dir));
/** Whether another design system has to wait, because the screens are being changed for this one or the person has not looked yet. */
export const useIsUnsettled = dir => { const use = current(dir); return isOpen(use) || use?.state === 'ready'; };
/** What the board shows. Nothing until the person asked for it. */
export function useData(dir) { try { return current(dir); } catch { return null; } }
/** A new audit starts, and nobody is working on what was sent before it. */
export const forgetUse = dir => { let use = null; try { use = current(dir); } catch {} save(dir, use && settled(use)); };

/** The person wants the design system on their screens. `of` says which one they were looking at, and `ideas` which ideas they took. */
export const useDesign = (dir, { of, ideas, drawn }) => alone(dir, () => {
  const last = current(dir);
  if (isOpen(last) || last?.state === 'ready') throw new Error('This was already sent to your agent.');
  if (!of || inProject(dir)?.sentAt !== of) throw new Error('Your design system changed in the meantime. Look at it again first.');
  const taken = takenIdeas(dir, ideas, drawn);
  save(dir, { run: loadMemory(dir).run, of, ...(taken.length ? { ideas: taken, drawn } : {}), sentAt: new Date().toISOString(), ask: 'use', state: 'waiting', notes: {}, ...(last ? { last: { ...last, last: undefined } } : {}) });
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
/** Takes the last request back, while the agent has not started on it. Gives back the notes and the ideas that were taken, to change them. */
export const withdrawUse = (dir, { sentAt }) => alone(dir, () => {
  const use = current(dir); if (!isOpen(use) || use.sentAt !== sentAt) return {};
  if (use.state !== 'waiting') throw new Error('Your agent has already started on it.');
  save(dir, use.screens ? { ...use, ask: 'use', notes: {}, state: 'ready' } : use.last); return { back: true, notes: use.notes, ...!use.screens && use.ideas?.length ? { ideas: use.ideas.map(i => i.id), drawn: use.drawn } : {} };
});

/** Every value that has to go, with the one that takes its place. A color can go as a background and stay as text, so each job it was seen doing is one of its own. */
function movesOf({ shown, keep, names }) {
  const { design } = agreed({ shown, keep, names, answers: {}, note: '' });
  return choicesOf(design).flatMap(({ id, moves }) => moves.flatMap(m => m.from.flatMap(from => {
    const jobs = design.colors.find(c => c.name === m.name && c.value === m.to && c.merge?.includes(from))?.jobs, isColor = KINDS.find(k => k.id === id).list === 'colors';
    const kinds = isColor ? jobs.filter(j => shown.jobs[from]?.includes(j) ?? true) : [id];
    return kinds.map(kind => ({ kind, what: KINDS.find(k => k.id === kind).one, from, to: m.to, name: m.name }));
  })));
}
const seenIn = ({ kind, from }, styles) => [...new Set(styles.filter(s => s.values.some(v => v.kind === kind && v.value === from)).map(s => s.screen.split('?')[0]))];
/** Hands the agent what the person asked for, again and again until it is done. */
export const takeUse = dir => alone(dir, () => {
  const use = current(dir); if (!isOpen(use)) return null;
  if (use.state === 'waiting') save(dir, { ...use, state: 'working' });
  const { design, answers, notes } = agreed(inProject(dir)), last = 'Then run "uxmate design --after". It takes the pictures again and says what was missed. "uxmate review" is next.';
  const todo = {
    use: ['Run "uxmate design --before" before you change any code. It takes a picture of every screen, and those cannot be taken later.', 'Read references/design.md and do "Use it on the screens": use the names everywhere in the code, and replace every value under "change".', ...(use.ideas ? ['Build each idea under "ideas" too. Its CSS only drew the picture, so change the project\'s own code, and the values of the names where an idea gives them another one. DESIGN.md says so too.'] : []), last],
    fix: ['The person looked at the pictures from before and after. "off" is what they wrote about each screen. Fix that and keep the rest.', last],
    undo: ['The person wants their screens as they were. Undo what you changed for "Use it on the screens", and nothing else. The names stay, with the values they had before. Where DESIGN.md took over something from the ideas, put that back too.', last],
  };
  return { status: 'design-use', ask: use.ask, design, answers, notes, ...(use.ideas ? { ideas: use.ideas } : {}), ...(use.ask === 'use' ? { change: movesOf(inProject(dir)) } : {}), ...(use.ask === 'fix' ? { off: Object.entries(use.notes).map(([screen, note]) => ({ screen, note })) } : {}), todo: todo[use.ask] };
});

/** The request the agent is working on. It may take better pictures until the person has answered. */
const working = dir => {
  const use = current(dir); if (use?.state === 'working' || use?.state === 'ready') return use;
  throw new Error('There is nothing to change on the screens now. "uxmate review" says when the person asks for the design system there.');
};
/**
 * Takes a picture of each screen, on a desktop and on one phone, in a folder of its own. A page that leads somewhere else,
 * or that is not there any more, is not the screen that was asked for. Some servers answer 404 for a page that is fine, so
 * only one that did not do so before is gone.
 */
async function photograph(dir, screens, device) {
  const config = readState(dir, 'config'), folder = `${FOLDER}/${Date.now()}`, shots = new Map(screens.map(s => [s.url, {}])), answers = new Map(screens.map(s => [s.url, {}])), styles = [], missed = [];
  try {
    for (const [on, size] of [['desktop'], ...device ? [['phone', device]] : []]) {
      mkdirSync(join(stateDir(dir), folder, on), { recursive: true });
      const miss = (url, why, state) => missed.push({ url, on, why, state });
      await reopen(dir, config, size, screens, async (driver, { url, before, answers: was }, n) => {
        const landed = normalise(driver.location(), config.baseUrl), status = driver.status();
        if (status >= 500) return miss(url, `it answered with an error (${status})`, 'broken');
        if (status >= 400 && before && !was?.[on]) return miss(url, `it is not there any more (${status})`, 'gone');
        if (landed !== normalise(url, config.baseUrl)) return miss(url, `it leads to ${landed}`, 'gone');
        if (status >= 400) answers.get(url)[on] = status;
        const file = `${folder}/${on}/${String(n + 1).padStart(3, '0')}.png`; await driver.screenshot(join(stateDir(dir), file), { whole: true });
        shots.get(url)[on] = file; styles.push(await readStyles(driver, url, on));
      }, ({ url }, e) => miss(url, e.message, 'closed'));
    }
  } catch (e) { rmSync(join(stateDir(dir), folder), { recursive: true, force: true }); throw e; }
  return { folder, shots, answers, styles, missed };
}
/** Deletes the pictures of earlier rounds, once the new ones are saved. */
const onlyKeep = (dir, { screens, last }) => {
  const used = new Set([...screens, ...last?.screens ?? []].flatMap(s => [s.before, s.after].flatMap(x => Object.values(x ?? {}))).map(f => f.split('/')[2])), all = join(stateDir(dir), FOLDER);
  for (const f of readdirSync(all)) if (!used.has(f)) rmSync(join(all, basename(f)), { recursive: true, force: true });
};
const put = (dir, use, more) => alone(dir, () => { if (working(dir).sentAt !== use.sentAt) throw new Error('The person sent something else in the meantime. Run "uxmate review".'); const next = { ...use, ...more }; save(dir, next); onlyKeep(dir, next); });
const lost = m => `${m.url} on ${m.on === 'phone' ? 'a phone' : 'a desktop'}: ${m.why}`;

/**
 * Takes the pictures from before. They are taken once, because the code may be changed already when this runs again.
 * So a screen that does not open stops it, unless `note` says to go on without it. One that only shows an error never does.
 */
export async function photographBefore(dir, note = '') {
  const use = working(dir); if (use.screens) return { screens: use.screens.length, again: true };
  const pages = [...new Map(readState(dir, 'exploration').pages.map(p => [p.url, p])).values()], [device] = phonesFor(readState(dir, 'config')), { folder, shots, answers, styles, missed } = await photograph(dir, pages, device);
  const screens = pages.flatMap(({ url, title }) => Object.keys(shots.get(url)).length ? [{ url, title, before: shots.get(url), answers: answers.get(url) }] : []), closed = missed.filter(m => m.state !== 'broken');
  if (!screens.length || closed.length && !note.trim()) {
    rmSync(join(stateDir(dir), folder), { recursive: true, force: true });
    throw new Error(`These screens could not be pictured, and that cannot be done later:\n- ${missed.map(lost).join('\n- ')}\nRun this again once they open. To go on without them, say why with --note "...".`);
  }
  put(dir, use, { screens, ...(device ? { device: device.id } : {}), ...(missed.length ? { missing: [...new Set(missed.map(m => m.url))] } : {}) });
  // Values of a dialog, or of a step in a workflow, were seen there and nowhere else, so nothing checks them later.
  return { screens: screens.length, missed: missed.map(lost), elsewhere: movesOf(inProject(dir)).filter(m => !seenIn(m, styles).length).map(m => `${m.what} ${m.from}, which becomes ${m.to}`) };
}

/**
 * Takes the pictures again and gives them to the person. What was missed stops it, unless `note` says why that is right.
 * The person sees that note. No note excuses a screen that is broken.
 */
export async function photographAfter(dir, note = '') {
  const use = working(dir); if (!use.screens) throw new Error('There are no pictures from before. Undo your changes to the screens, run "uxmate design --before", and make them again.');
  const undo = use.ask === 'undo', path = f => join(stateDir(dir), f), { folder, shots, styles, missed } = await photograph(dir, use.screens, PHONES.find(p => p.id === use.device));
  try {
    const known = missed.filter(m => use.screens.find(s => s.url === m.url).before[m.on]), broken = known.filter(m => m.state !== 'gone');
    if (broken.length) throw new Error(`These screens opened before, and not now:\n- ${broken.map(lost).join('\n- ')}\nCheck that the app runs, and what your changes did to them.`);
    const browser = await launchBrowser(dir), page = await browser.newPage(), screens = [], ways = {};
    try {
      for (const s of use.screens) {
        const after = shots.get(s.url), changed = {};
        for (const on of Object.keys(s.before).filter(x => after[x])) { const d = await compare(page, path(s.before[on]), path(after[on])); changed[on] = d.changed; (ways[on] ??= []).push([s.url, d]); }
        screens.push({ ...s, after, changed, own: {} });
      }
      for (const [on, all] of Object.entries(ways)) for (const [url, own] of standOut(all)) screens.find(s => s.url === url).own[on] = own;
    } finally { await browser.close(); }
    const different = screens.filter(s => Object.values(s.changed).some(Boolean));
    const left = [...known.map(lost), ...undo ? different.map(s => `${s.url} still looks different from before.`)
      : [...styles.filter(s => s.unread).map(s => `The styles of ${s.screen.split('?')[0]} could not be read on ${s.on === 'phone' ? 'a phone' : 'a desktop'}, so look for old values there yourself.`),
        ...movesOf(inProject(dir)).flatMap(m => { const on = seenIn(m, styles); return on.length ? [`The ${m.what} ${m.from} is still on ${on.join(', ')}. It becomes ${m.to}, "${m.name}".`] : []; })]];
    const why = undo ? 'If something else changed them, such as another fix or new data, leave that alone and' : 'If one is right as it is,';
    if (left.length && !note.trim()) throw new Error(`${undo ? 'Not everything is back' : 'Not everything is done'}:\n- ${left.join('\n- ')}\nCheck that the app runs your new code, change these and run this again. ${why} say why with --note "...". The person sees that.`);
    // Pictures that replace others the person may be looking at are a round of their own.
    put(dir, use, { screens, note: note.trim(), notes: {}, fixed: undo ? undefined : use.state === 'working' && use.ask === 'fix' ? use.notes : use.fixed, state: undo ? 'back' : 'ready', sentAt: new Date().toISOString(), last: undefined });
    return { screens: screens.length, different: different.length, left };
  } catch (e) { rmSync(path(folder), { recursive: true, force: true }); throw e; }
}
