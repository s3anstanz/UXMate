import { existsSync, mkdirSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadMemory } from './memory.mjs';
import { hasState, listState, readState, stateDir, writeState } from './state.mjs';

// The line: workflows the person sent from the board. The agent takes them one at a time, and each goes back to the
// person when it is done. The board stays open meanwhile, so more can join.

/** The line of the current run. One left by an earlier run counts for nothing. */
export function loadLine(dir) {
  const { run } = loadMemory(dir), line = hasState(dir, 'line') ? readState(dir, 'line') : null;
  return line?.run === run ? line : { run, open: false, items: [] };
}

/** The board's server and the agent's commands both change the line, so each waits for the other. */
function change(dir, fn) {
  const lock = join(stateDir(dir), 'line.lock');
  for (const end = Date.now() + 5000; ;) {
    try { mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // Whoever held it this long was stopped halfway.
      let age = 0; try { age = Date.now() - statSync(lock).mtimeMs; } catch {}
      if (age > 4000 || Date.now() > end) { try { rmdirSync(lock); } catch {} }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { const line = loadLine(dir), out = fn(line); writeState(dir, 'line', line); return out; } finally { try { rmdirSync(lock); } catch {} }
}

export const openLine = dir => { if (!loadLine(dir).open) change(dir, line => { line.open = true; delete line.finished; }); };
/** The person has nothing more to send. */
export const closeLine = dir => change(dir, line => {
  if (line.items.some(i => i.state !== 'done')) throw new Error('Your agent is still working on what you sent.');
  line.open = false; line.finished = true;
});

/** Whether the person said they are finished, and nobody has told the agent yet. */
export const heardFinished = dir => !!loadLine(dir).finished && change(dir, line => { const was = !!line.finished; delete line.finished; return was; });

/** Whether the agent has a workflow now, or will get to it. */
export const isSent = (line, id) => line.items.some(i => i.id === id && i.state !== 'done');

/** Puts workflows at the end of the line. One that was here before starts over. */
export const joinLine = (dir, items) => change(dir, line => {
  for (const item of items) {
    if (isSent(line, item.id)) throw new Error('That one was already sent.');
    const last = { ...line.items.find(i => i.id === item.id) }; delete last.before;
    line.items = [...line.items.filter(i => i.id !== item.id), { ...item, sentAt: new Date().toISOString(), state: 'waiting', ...(last.id ? { before: last } : {}) }];
  }
});

/** Takes a workflow out of the line again, as long as the agent has not started it. What came of an earlier round shows again. */
export const takeBack = (dir, id) => change(dir, line => {
  const item = line.items.find(i => i.id === id && i.state === 'waiting');
  if (!item) throw new Error('Your agent has already started on this one.');
  line.items = line.items.flatMap(i => i !== item ? [i] : item.before ? [item.before] : []); return item;
});

/** Takes out a workflow that is no longer in the audit, so it does not hold up the rest. */
const dropItem = (dir, id) => change(dir, line => { line.items = line.items.filter(i => i.id !== id); });

/** The workflow to work on now: one that was started and never finished, or else the first in line. */
export const takeNext = dir => change(dir, line => {
  const item = line.items.find(i => i.state === 'working') ?? line.items.find(i => i.state === 'waiting');
  if (!item) return null;
  item.state = 'working';
  return { ...item, waiting: line.items.filter(i => i.state === 'waiting').length };
});

const labelsOf = w => w.steps.map(s => s.label);
/** Whether a workflow still has the steps the person said yes to. Building the better way changes them, as agreed. */
export const sameSteps = (item, w) => item.decision?.proposal === 'accept' || JSON.stringify(item.steps) === JSON.stringify(labelsOf(w));
export { labelsOf };
/** Whether a workflow has a problem the person did not already skip. */
const isNew = (item, w) => w.steps.some(s => s.friction.some(f => !item.skipped.includes(f.problem)));
/** Whether the person has to look at a finished workflow again. Work on another one may have changed it since. */
export const comesBack = (item, w) => item.state === 'done' && (item.back || !w || JSON.stringify(item.steps) !== JSON.stringify(labelsOf(w)) || isNew(item, w));

/** Moves what testers recorded on a workflow so far out of the way. Its checks stay listed, so without new results the report calls it untested. */
export function setAside(dir, { id, sentAt }) {
  const jobs = hasState(dir, 'assignments') ? readState(dir, 'assignments').assignments : [], old = new Set(jobs.filter(a => a.workflowId === id).map(a => a.id)), root = stateDir(dir);
  for (const folder of ['results', 'findings']) for (const x of listState(dir, folder)) if (old.has(x.assignmentId)) {
    const name = `${folder === 'results' ? x.assignmentId : x.id}.json`, to = join(root, 'earlier', sentAt.replace(/\D/g, ''), folder);
    mkdirSync(to, { recursive: true }); if (existsSync(join(root, folder, name))) renameSync(join(root, folder, name), join(to, name));
  }
}

/** Takes everything testing found on a workflow out of this audit, along with its checks. */
export function forget(dir, id) {
  const item = loadLine(dir).items.find(i => i.id === id) ?? { id, sentAt: new Date().toISOString() };
  setAside(dir, item);
  if (hasState(dir, 'assignments')) {
    const all = readState(dir, 'assignments'), rest = all.assignments.filter(a => a.workflowId !== id);
    if (!rest.length) rmSync(join(stateDir(dir), 'assignments.json')); else if (rest.length < all.assignments.length) writeState(dir, 'assignments', { ...all, assignments: rest });
  }
  dropItem(dir, id);
}

/** Whether a workflow still has the steps that were tested. */
const asTested = (item, w) => JSON.stringify(item.steps) === JSON.stringify(labelsOf(w));
/** Work on one workflow can change the steps of another. What testing found there is about steps that are gone, so it no longer counts. */
export function dropOutdated(dir) {
  const { workflows } = readState(dir, 'workflows'), old = [];
  for (const item of loadLine(dir).items.filter(i => i.state === 'done' && i.assigned)) {
    const w = workflows.find(w => w.id === item.id);
    if (!w) forget(dir, item.id); else if (!asTested(item, w)) { setAside(dir, item); old.push(item.id); }
  }
  if (old.length) change(dir, line => { for (const i of line.items) if (old.includes(i.id)) Object.assign(i, { assigned: false, back: true }); });
}
/** A finished workflow as the person has to see it: whether they look at it again, and whether it is tested as it is now. */
export const doneNow = (item, w) => ({ ...item, back: !!comesBack(item, w), assigned: !!item.assigned && !!w && asTested(item, w) });

/** Gives a workflow back to the person, with what became of each fix they asked for. */
export function finishItem(dir, id, note = '') {
  const item = loadLine(dir).items.find(i => i.id === id && i.state === 'working');
  if (!item) throw new Error(`"${id}" is not the workflow being worked on. Run "uxmate review" to take the next one.`);
  const w = readState(dir, 'workflows').workflows.find(w => w.id === id);
  if (!w) throw new Error(`No workflow "${id}"`);
  const has = (s, problem) => s.friction.some(f => f.problem === problem);
  // The same words can describe a problem on two steps. Only a step that is gone passes its problem on to the others.
  const still = f => { const s = w.steps.find(s => s.id === f.stepId); return s ? has(s, f.problem) : w.steps.some(s => has(s, f.problem)); };
  const left = [...new Set(item.fixes.filter(still).map(f => f.problem))], fixed = [...new Set(item.fixes.filter(f => !still(f)).map(f => f.problem))].filter(p => !left.includes(p));
  if (left.length && !note.trim()) throw new Error(`Still listed as a problem: ${left.join('; ')}. If it is fixed, walk the workflow again and remove it from workflows.json. If not, say why with --note "...".`);
  const testable = item.test && sameSteps(item, w);
  if (testable) {
    const jobs = hasState(dir, 'assignments') ? readState(dir, 'assignments').assignments.filter(a => a.workflowId === id) : [], done = new Set(listState(dir, 'results').map(r => r.assignmentId));
    const open = jobs.filter(j => !done.has(j.id));
    if (!item.assigned) throw new Error(`Test it first: run "uxmate assign ${id}".`);
    if (open.length) throw new Error(`No result yet for ${open.map(j => j.id).join(', ')}. Use "blocked" for one that cannot be tested.`);
  }
  // Results from other steps, or from before the fixes, say nothing about the workflow as it is now.
  if (!testable) setAside(dir, item);
  // The person looks again at anything new: a better way they asked for, steps they changed, or a problem they did not already skip.
  const back = !testable || item.decision?.proposal === 'retry' || left.length > 0 || isNew(item, w);
  dropOutdated(dir);
  return change(dir, line => { const mine = line.items.find(i => i.id === id); Object.assign(mine, { state: 'done', assigned: testable, ...(testable ? { steps: labelsOf(w) } : {}), fixed, left, back, ...(note.trim() ? { note: note.trim() } : {}) }); return mine; });
}

/** Notes that the checks of a workflow were handed out. */
export const markAssigned = (dir, id) => change(dir, line => { const item = line.items.find(i => i.id === id && i.state === 'working'); if (item) item.assigned = true; });
