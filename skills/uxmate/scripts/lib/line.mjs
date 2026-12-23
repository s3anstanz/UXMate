import { existsSync, mkdirSync, renameSync, rmdirSync, statSync } from 'node:fs';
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
    line.items = [...line.items.filter(i => i.id !== item.id), { ...item, sentAt: new Date().toISOString(), state: 'waiting' }];
  }
});

/** Takes a workflow out of the line again, as long as the agent has not started it. */
export const takeBack = (dir, id) => change(dir, line => {
  const item = line.items.find(i => i.id === id && i.state === 'waiting');
  if (!item) throw new Error('Your agent has already started on this one.');
  line.items = line.items.filter(i => i !== item); return item;
});

/** Takes out a workflow that is no longer in the audit, so it does not hold up the rest. */
export const dropItem = (dir, id) => change(dir, line => { line.items = line.items.filter(i => i.id !== id); });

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

/** Moves what testers recorded on a workflow so far out of the way. Its checks stay listed, so without new results the report calls it untested. */
export function setAside(dir, { id, sentAt }) {
  const jobs = hasState(dir, 'assignments') ? readState(dir, 'assignments').assignments : [], old = new Set(jobs.filter(a => a.workflowId === id).map(a => a.id)), root = stateDir(dir);
  for (const folder of ['results', 'findings']) for (const x of listState(dir, folder)) if (old.has(x.assignmentId)) {
    const name = `${folder === 'results' ? x.assignmentId : x.id}.json`, to = join(root, 'earlier', sentAt.replace(/\D/g, ''), folder);
    mkdirSync(to, { recursive: true }); if (existsSync(join(root, folder, name))) renameSync(join(root, folder, name), join(to, name));
  }
}

/** Gives a workflow back to the person, with what became of each fix they asked for. */
export function finishItem(dir, id, note = '') {
  const item = loadLine(dir).items.find(i => i.id === id && i.state === 'working');
  if (!item) throw new Error(`"${id}" is not the workflow being worked on. Run "uxmate review" to take the next one.`);
  const w = readState(dir, 'workflows').workflows.find(w => w.id === id);
  if (!w) throw new Error(`No workflow "${id}"`);
  const problems = new Set(w.steps.flatMap(s => s.friction.map(f => f.problem))), left = item.fixes.map(f => f.problem).filter(p => problems.has(p));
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
  const fixed = item.fixes.map(f => f.problem).filter(p => !problems.has(p));
  // The person looks again at anything new: a better way they asked for, steps they changed, or a problem they did not already skip.
  const back = !testable || item.decision?.proposal === 'retry' || [...problems].some(p => !item.skipped.includes(p));
  return change(dir, line => { const mine = line.items.find(i => i.id === id); Object.assign(mine, { state: 'done', assigned: testable, fixed, left, back, ...(note.trim() ? { note: note.trim() } : {}) }); return mine; });
}

/** Notes that the checks of a workflow were handed out. */
export const markAssigned = (dir, id) => change(dir, line => { const item = line.items.find(i => i.id === id && i.state === 'working'); if (item) item.assigned = true; });
