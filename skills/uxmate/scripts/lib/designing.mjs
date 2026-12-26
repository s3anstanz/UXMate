import { createHash } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { checkDesign, contrast, drift } from './design.mjs';
import { alone } from './line.mjs';
import { loadMemory } from './memory.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';
import { inventory } from './styles.mjs';
import { asked, choicesOf, renamed, tidied } from './tidy.mjs';

// The design system on the board: what the page shows, what the person answers, and what the agent is sent.

const ANSWER = 'design-answer', ASK = 'design-ask', NAMES = 'design-names';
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
const isPale = ({ text, fill = '#ffffff00', line, shadow }, kind) => {
  // A button with only an icon has nothing but its shape to show, also when that is solid white. Without any shape it is drawn as a dot, which shows anywhere.
  const icon = kind === 'button' && !text;
  if (icon ? shadow || !line && fill === '#ffffff00' : fill.length !== 9) return false;
  const back = over(fill, '#ffffff'), faint = c => contrast(over(c, back), back) < (text ? 2 : 1.05);
  return text ? faint(text) : contrast(back, '#ffffff') < 1.05 && (!line || (icon || line.length === 9) && faint(line));
};
/** The proposed design system as the page shows it, or nothing when there is none that matches what is on screen. */
function proposed(dir) {
  // The agent may be halfway through writing it.
  let design, found; try { design = readState(dir, 'design'); found = inventory(dir); if (checkDesign(design, found).wrong.length) return null; } catch { return null; }
  const jobs = {}; for (const [job, all] of Object.entries(found.colors)) for (const { value } of all) (jobs[value] ??= []).push(job);
  const shown = { jobs, screens: found.screens, unread: found.unread, design: { ...design, components: design.components.map(c => {
    const same = found.components.filter(f => f.kind === c.kind && f.codes.some(code => c.seen.includes(code)));
    // The same button with only an icon in it adds nothing beside the one with words.
    const boxOf = ({ look: l }) => [l.fill, l.line, l.corner, l.shadow, l.padding].join(), looks = same.filter(f => f.look.text || !same.some(o => o.look.text && boxOf(o) === boxOf(f)));
    return { ...c, looks: looks.slice(0, 4).map(f => ({ ...f.look, pale: isPale(f.look, f.kind) })), screens: new Set(same.flatMap(f => f.where)).size };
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
  const { state, keep, answers, note, sentAt, names } = answer; return { ...answer.shown, after, sent: { state, keep, answers, note, sentAt, ...(names ? { names } : {}), now: answer.run === loadMemory(dir).run } };
}

/** Whether the person asked for a design system in this audit. It holds until one is written, or they finished the review. */
const hasAsked = dir => hasState(dir, ASK) && readState(dir, ASK).run === loadMemory(dir).run;
const dropNames = dir => rmSync(join(stateDir(dir), `${NAMES}.json`), { force: true });
const dropAsk = dir => rmSync(join(stateDir(dir), `${ASK}.json`), { force: true });
/** The styles that were seen, for a page with no design system on it yet, and whether to offer one. Nothing for an app whose styles were not read. */
export function stylesData(dir) {
  try {
    if (readState(dir, 'config').platform === 'ios') return null;
    const found = inventory(dir); if (!found.screens) return null;
    const used = new Map(); for (const v of [...found.colors.fill, ...found.colors.text]) if (!v.content && v.value.length === 7) used.set(v.value, (used.get(v.value) ?? 0) + v.uses);
    // Only an app that surely has none gets the offer. The person can still ask for one.
    const none = hasState(dir, 'inventory') && readState(dir, 'inventory').designSystem?.has === 'none', much = drift(found);
    return { screens: found.screens, colors: [...used].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([value]) => value), counts: Object.fromEntries(['sizes', 'weights', 'fonts', 'corners'].map(k => [k, found[k].length])),
      drift: much, offer: none && !!much.length && !loadMemory(dir).noDesign && !hasAsked(dir) && !designData(dir), asked: hasAsked(dir), wanted: designWanted(dir) };
  } catch { return null; }
}
export const askDesign = dir => alone(dir, () => {
  if (!stylesData(dir)) throw new Error('No screen of this app was read yet, so there is nothing to make one from.');
  writeState(dir, ASK, { run: loadMemory(dir).run, askedAt: new Date().toISOString() });
});
/** No thanks. The project remembers it. */
export const declineDesign = dir => alone(dir, () => writeState(dir, 'memory', { ...loadMemory(dir), noDesign: true }));
/** The person finished the review. A proposal they did not wait for is not needed any more. */
export const stopAsking = dir => alone(dir, () => dropAsk(dir));
/** Whether the agent has to make a design system, or make it again because the app looks different now. */
export const designWanted = dir => {
  if (!hasAsked(dir)) return false; const d = designData(dir); if (d?.sent?.state !== 'done') return !d;
  // The one that is in the project is no answer to a later request, unless the agent came up with the same one again.
  return !proposed(dir) || statSync(join(stateDir(dir), 'design.json')).mtime < new Date(readState(dir, ASK).askedAt);
};
/** Tells the agent to propose one, until there is one that fits. */
const proposeStep = dir => {
  let wrong = []; try { if (hasState(dir, 'design')) wrong = checkDesign(readState(dir, 'design'), inventory(dir)).wrong; } catch (e) { wrong = [e.message]; }
  return { status: 'design-wanted', ...(wrong.length ? { wrong } : {}), todo: ['The person asked for a design system. Read references/design.md and do "Propose it": name what "uxmate design" lists in .uxmate/design.json, save it again even if nothing has to change, and check it with "uxmate validate design". Change nothing in the project.', 'Then run "uxmate review". The proposal shows on the board, and the person says if it is right.'] };
};

/** Records the person's go-ahead, for the agent to pick up. */
export const acceptDesign = (dir, { hash, keep = [], answers = {}, note = '' }) => alone(dir, () => {
  const { sent, ...shown } = designData(dir) ?? {}, before = finished(answered(dir));
  if (sent) throw new Error('This design system was already sent to your agent.');
  if (!hash || shown.hash !== hash) throw new Error('Your agent changed the design system in the meantime. Look at it again, then press Yes.');
  delete shown.after;
  const kinds = choicesOf(shown.design).map(c => c.id); dropNames(dir); // names left from an earlier one are not for this one
  writeState(dir, ANSWER, { run: loadMemory(dir).run, shown, keep: keep.filter(k => kinds.includes(k)), answers, note, sentAt: new Date().toISOString(), state: 'waiting', ...(before ? { before } : {}) });
});
/** A new audit starts, and nobody is working on what was sent before it. */
export const forgetYes = dir => { dropAsk(dir); let a = null; try { a = readState(dir, ANSWER); } catch {} if (a?.state !== 'done') restore(dir, a?.before); };
/** Takes the go-ahead back, while the agent has not started. `sentAt` says which one, since another tab may have sent a new one. Tells whether there was anything to take back. */
export const withdrawDesign = (dir, { sentAt }) => alone(dir, () => {
  const answer = answered(dir); if (!answer) return false;
  if (answer.state !== 'waiting') throw new Error('Your agent has already started on it.');
  if (answer.sentAt !== sentAt) throw new Error('It was sent again in the meantime. This is the new one.');
  restore(dir, answer.before); return true;
});
/** What the person said yes to, with their choices made and what they wrote. */
export function agreed({ shown, keep, answers, note, names }) {
  const out = renamed(tidied(shown.design, keep, shown.jobs), names);
  return { design: { ...out, components: out.components.map(c => { const plain = { ...c }; delete plain.looks; delete plain.screens; return plain; }) },
    answers: asked(renamed(shown.design, names)).flatMap(({ key, name, ask }) => answers[key]?.trim() ? [{ about: name, question: ask, answer: answers[key].trim() }] : []), notes: note };
}
/** The design system that is in the project now, or nothing. While a later one waits for an answer or is written, that one comes first. */
export const inProject = dir => { try { const a = answered(dir); return a?.state === 'done' ? a : null; } catch { return null; } };
/** The one the agent is writing now, or has written. */
export const writtenFor = dir => { const a = answered(dir); return a && a.state !== 'waiting' ? a : null; };
/** Hands the agent exactly what the person said yes to, or else that they want a proposal. Each is handed out again until it is done. */
export const takeDesign = dir => alone(dir, () => {
  const answer = answered(dir); if (!isOpen(answer)) return designWanted(dir) ? proposeStep(dir) : null;
  if (answer.state === 'waiting') writeState(dir, ANSWER, { ...answer, state: 'working' });
  return { status: 'design', ...agreed(answer),
    todo: ['Read references/design.md and do "Write it into the project": add the names and values in the format the project already uses, and change no screen.', 'Values under "merge" are listed so you know what they become if the person wants it on their screens. Do not replace them yet.', '"answers" and "notes" are what the person wrote. Use them to get the names and uses right. Leave .uxmate/design.json as it is, or the person is asked again. Where you gave something another name than under "design", save that in .uxmate/design-names.json, so the board shows it too.', 'Then do "Draw ideas for a better look" there. The person sees them before any screen changes.', 'Then run "uxmate design --done", and "uxmate review" for what is next.'] };
});
/** The agent has written the design system into the project. */
export const finishDesign = dir => alone(dir, () => {
  const answer = answered(dir);
  if (answer?.state !== 'working') throw new Error('There is no design system to finish. "uxmate review" hands you one once the person says yes to it.');
  const names = hasState(dir, NAMES) ? readState(dir, NAMES).names : [], { design } = agreed(answer), lost = names.filter(n => !design[n.list].some(s => s.id === n.id));
  if (lost.length) throw new Error(`design-names.json names something that is not in this design system: ${lost.map(n => `${n.list}/${n.id}`).join(', ')}. Use the list and id that "uxmate review" gave you.`);
  const done = { ...answer, state: 'done', ...(names.length ? { names } : {}) }; delete done.before; writeState(dir, ANSWER, done); dropAsk(dir); dropNames(dir);
});
