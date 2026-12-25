import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { checkDesign, contrast } from './design.mjs';
import { alone } from './line.mjs';
import { loadMemory } from './memory.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';
import { inventory } from './styles.mjs';
import { asked, choicesOf, tidied } from './tidy.mjs';

// The design system on the board: what the page shows, what the person answers, and what the agent is sent.

const ANSWER = 'design-answer';
const hashOf = design => createHash('sha256').update(JSON.stringify(design)).digest('hex').slice(0, 16);
/** What the person said yes to. A yes that an earlier audit left behind counts for nothing, but a design system it finished is still there. */
const answered = dir => { const a = hasState(dir, ANSWER) ? readState(dir, ANSWER) : null; return a?.state === 'done' || a?.run === loadMemory(dir).run ? a : a?.before ?? null; };
/** The last one that was written into the project. A yes to a later one keeps it, in case that is taken back. */
const finished = answer => (answer?.state === 'done' ? answer : answer?.before) ?? null;
const restore = (dir, answer) => { if (answer) writeState(dir, ANSWER, answer); else rmSync(join(stateDir(dir), `${ANSWER}.json`), { force: true }); };
/** Whether the agent has it, or will get to it. */
const isOpen = answer => !!answer && answer.state !== 'done';
export const designWaits = dir => isOpen(answered(dir));

/** A color, see-through or not, over a solid one. */
const over = (hex, back) => { const at = (c, i) => parseInt(c.slice(i, i + 2), 16), a = hex.length === 9 ? at(hex, 7) / 255 : 1; return `#${[1, 3, 5].map(i => Math.round(at(hex, i) * a + at(back, i) * (1 - a)).toString(16).padStart(2, '0')).join('')}`; };
/** Whether it would not show on white, because it was made for something dark behind it. Without words, its background and line have to show. */
const isPale = ({ text, fill = '#ffffff00', line }) => {
  if (fill.length !== 9) return false;
  const back = over(fill, '#ffffff'), faint = c => contrast(over(c, back), back) < (text ? 2 : 1.05);
  return text ? faint(text) : contrast(back, '#ffffff') < 1.05 && (!line || line.length === 9 && faint(line));
};
/** The proposed design system as the page shows it, or nothing when there is none that matches what is on screen. */
function proposed(dir) {
  // The agent may be halfway through writing it.
  let design, found; try { design = readState(dir, 'design'); found = inventory(dir); if (checkDesign(design, found).wrong.length) return null; } catch { return null; }
  const jobs = {}; for (const [job, all] of Object.entries(found.colors)) for (const { value } of all) (jobs[value] ??= []).push(job);
  const shown = { jobs, screens: found.screens, unread: found.unread, design: { ...design, components: design.components.map(c => {
    const same = found.components.filter(f => f.kind === c.kind && f.codes.some(code => c.seen.includes(code)));
    return { ...c, looks: same.slice(0, 4).map(f => ({ ...f.look, pale: isPale(f.look) })), screens: new Set(same.flatMap(f => f.where)).size };
  }) } };
  // A yes is for all that was on the page. What was written stays the same design system when a new crawl sees other screens.
  return { hash: hashOf(shown), made: hashOf(design), ...shown };
}
/** What the page shows. What the person said yes to stays there as they saw it, until there is another proposal after it. */
export function designData(dir) {
  if (!hasState(dir, 'design') && !hasState(dir, ANSWER)) return null;
  let answer = null; try { answer = answered(dir); } catch { /* halfway through being written */ }
  // Answers typed on the board are about the proposal after this one. Once another is finished, every tab starts fresh.
  const now = isOpen(answer) ? null : proposed(dir), after = finished(answer)?.sentAt ?? '';
  if (!answer || now && now.made !== answer.shown.made) return now && { ...now, after };
  const { state, keep, answers, note, sentAt } = answer; return { ...answer.shown, after, sent: { state, keep, answers, note, sentAt } };
}

/** Records the person's go-ahead, for the agent to pick up. */
export const acceptDesign = (dir, { hash, keep = [], answers = {}, note = '' }) => alone(dir, () => {
  const { sent, ...shown } = designData(dir) ?? {}, before = finished(answered(dir));
  if (sent) throw new Error('This design system was already sent to your agent.');
  if (!hash || shown.hash !== hash) throw new Error('Your agent changed the design system in the meantime. Look at it again, then press Yes.');
  delete shown.after;
  const kinds = choicesOf(shown.design).map(c => c.id);
  writeState(dir, ANSWER, { run: loadMemory(dir).run, shown, keep: keep.filter(k => kinds.includes(k)), answers, note, sentAt: new Date().toISOString(), state: 'waiting', ...(before ? { before } : {}) });
});
/** A new audit starts, and nobody is working on what was sent before it. */
export const forgetYes = dir => { let a = null; try { a = readState(dir, ANSWER); } catch {} if (a?.state !== 'done') restore(dir, a?.before); };
/** Takes the go-ahead back, while the agent has not started. `sentAt` says which one, since another tab may have sent a new one. Tells whether there was anything to take back. */
export const withdrawDesign = (dir, { sentAt }) => alone(dir, () => {
  const answer = answered(dir); if (!answer) return false;
  if (answer.state !== 'waiting') throw new Error('Your agent has already started on it.');
  if (answer.sentAt !== sentAt) throw new Error('It was sent again in the meantime. This is the new one.');
  restore(dir, answer.before); return true;
});
/** Hands the agent exactly what the person said yes to, or nothing. It is handed out again until the agent says it is done. */
export const takeDesign = dir => alone(dir, () => {
  const answer = answered(dir); if (!isOpen(answer)) return null;
  if (answer.state === 'waiting') writeState(dir, ANSWER, { ...answer, state: 'working' });
  const { shown, keep, answers, note } = answer, out = tidied(shown.design, keep, shown.jobs);
  return { status: 'design', design: { ...out, components: out.components.map(c => { const plain = { ...c }; delete plain.looks; delete plain.screens; return plain; }) },
    answers: asked(shown.design).flatMap(({ key, name, ask }) => answers[key]?.trim() ? [{ about: name, question: ask, answer: answers[key].trim() }] : []), notes: note,
    todo: ['Write this design system into the project, in the format its styles already use. Add the names and values, and change no screen.', 'Values under "merge" are listed so you know what they become later. Do not replace them yet.', '"answers" and "notes" are what the person wrote. Use them to get the names and uses right. Leave .uxmate/design.json as it is, or the person is asked again.', 'Then run "uxmate design --done", and "uxmate review" for what is next.'] };
});
/** The agent has written the design system into the project. */
export const finishDesign = dir => alone(dir, () => {
  const answer = answered(dir);
  if (answer?.state !== 'working') throw new Error('There is no design system to finish. "uxmate review" hands you one once the person says yes to it.');
  const done = { ...answer, state: 'done' }; delete done.before; writeState(dir, ANSWER, done);
});
