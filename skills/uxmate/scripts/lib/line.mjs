import { existsSync, mkdirSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isFresh } from './audit.mjs';
import { loadMemory } from './memory.mjs';
import { asOfNow, asSkip, isOnBoard, failing, isNew, listed, isAbout, pathOf, samePath, wasSkipped } from './standing.mjs';
import { areTwins, once, openBugs, proofOf, stateOf, testing } from './testing.mjs';
import { hasState, listPending, listState, readState, stateDir, workflowHash, writeState } from './state.mjs';

// The line: workflows the person sent from the board. The agent takes them one at a time, and each goes back to the
// person when it is done. The board stays open meanwhile, so more can join.

/** The line of the current run. One left by an earlier run counts for nothing. */
export function loadLine(dir) {
  const { run } = loadMemory(dir), line = hasState(dir, 'line') ? readState(dir, 'line') : null;
  return line?.run === run ? line : { run, open: false, items: [] };
}

/** The board's server and the agent's commands both change the line and what is sent with it, so each waits for the other. */
export function alone(dir, act) {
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
  try { return act(); } finally { try { rmdirSync(lock); } catch {} }
}
/** Changes the line. It is written only when something changed, because the board draws itself again when this file does. */
const change = (dir, fn) => alone(dir, () => { const line = loadLine(dir), was = JSON.stringify(line), out = fn(line); if (JSON.stringify(line) !== was) writeState(dir, 'line', line); return out; });

/** Makes this a review of nothing but a design system. One that ended before this starts again. */
export const onlyDesign = dir => change(dir, line => { if (line.told) { delete line.finished; delete line.told; } line.designOnly = true; });
/** Whether this review is, or was, one of only a design system. An audit that has its own workflows is not. */
export const wasDesignOnly = dir => !!loadLine(dir).designOnly && !isFresh(dir, 'workflows');
/** Whether it still is one. It ends once the agent knows the person is finished. */
export const isDesignOnly = dir => wasDesignOnly(dir) && !loadLine(dir).told;
/** The workflows this review is about. */
export const workflowsNow = dir => isDesignOnly(dir) ? [] : readState(dir, 'workflows').workflows;

/** Opens the line for the person. One they finished stays closed until the agent was told, or it would wait for them forever. */
export const openLine = dir => { if (!loadLine(dir).open && !isFinished(dir)) change(dir, line => { if (line.finished && !line.told) return; if (line.told) delete line.designOnly; line.open = true; delete line.finished; delete line.told; }); };
/** The person has nothing more to send. */
export const closeLine = dir => change(dir, line => {
  if (line.items.some(i => i.state !== 'done')) throw new Error('Your agent is still working on what you sent.');
  line.open = false; line.finished = true;
});

/** Whether the person said they are finished, and the agent was not told yet. */
export const isFinished = dir => { const line = loadLine(dir); return !!line.finished && !line.told; };
/** The agent was told. Until this is noted it hears it again, so a command that was cut off loses nothing. */
export const toldFinished = dir => { if (isFinished(dir)) change(dir, line => { line.told = true; }); };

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

/** The finding that a problem on the board is about. A better report of the same bug may stand for it by now. */
export const findingOf = (p, found = []) => found.find(f => p.stepId === `found-${f.id}`) ?? found.find(f => f.ids?.some(id => p.stepId === `found-${id}`));
/** Problems the board sent, with the name each has in memory and what other testers called it. `found` is what testing found in that workflow. */
export const withNames = (problems, found = []) => problems.filter(Boolean).map(p => { const f = findingOf(p, found), also = f && [f.title, ...f.also ?? []].filter(t => t !== p.problem); return asSkip({ stepId: p.stepId, problem: p.problem, was: f?.was, also: also?.length ? also : undefined }); });

/** The person is fine with how a workflow came back. What is left counts as skipped from now on. */
export function settle(dir, id, skipped, seen) {
  const all = change(dir, line => {
    const item = line.items.find(i => i.id === id && i.state === 'done' && i.assigned);
    if (!item) throw new Error('Your agent is not finished with this one yet.');
    const w = readState(dir, 'workflows').workflows.find(w => w.id === id);
    if (!w || !samePath(item, w)) throw new Error('Its steps changed after it was tested. Reload the page to see them.');
    if (seen.sentAt !== item.sentAt || seen.hash !== workflowHash([w])) throw new Error(`“${w.title}” changed while you were looking at it. This is the new version.`);
    // Another way they asked for, or a better one that was not built, ends here: they are fine with the workflow as it is.
    const dropped = isUnbuilt(item, w), over = item.decision?.proposal === 'retry' || dropped, as = over ? { proposal: 'keep_current', testCurrent: false } : {};
    Object.assign(item, { back: false, failed: failing(w), skipped: [...item.skipped, ...withNames(skipped, testing(dir)[id]?.found).filter(p => !wasSkipped(item, p, w))], ...(over ? { decision: { ...item.decision, ...as } } : {}) }); return { skipped: item.skipped, as, dropped };
  });
  // The next audit starts from what the memory holds.
  const memory = loadMemory(dir), { skipped: skips, as, dropped } = all;
  if (memory.verdicts[id]) Object.assign(memory.verdicts[id], as, { skipped: skips });
  memory.skips = { ...memory.skips, [id]: skips };
  if (dropped) memory.improvements = memory.improvements.filter(i => i.workflowId !== id || i.acceptedRun !== memory.run);
  writeState(dir, 'memory', memory);
}

/** Takes out a workflow that is no longer in the audit, so it does not hold up the rest. */
const dropItem = (dir, id) => change(dir, line => { line.items = line.items.filter(i => i.id !== id); });

/** The workflow to work on now: one that was started and never finished, or else the first in line. */
export const takeNext = dir => change(dir, line => {
  const item = line.items.find(i => i.state === 'working') ?? line.items.find(i => i.state === 'waiting');
  if (!item) return null;
  item.state = 'working';
  return { ...item, waiting: line.items.filter(i => i.state === 'waiting').length };
});

/** Whether the better way the person chose is still only proposed. */
const isUnbuilt = (item, w) => item.decision?.proposal === 'accept' && !!w.proposal;
/** Whether the agent may test a workflow. Building the better way changes the steps, as agreed, until the checks for them are handed out. */
export const sameSteps = (item, w) => !item.assigned && item.decision?.proposal === 'accept' && !w.proposal || samePath(item, w);

/**
 * Makes room for a new round of testing on a workflow. Its checks stay listed, so without new results the report calls it untested.
 * What testers found stays open in "pending" until a test settles it, so a check that is blocked never makes a finding disappear.
 * Tells how many of each it moved.
 */
export function setAside(dir, { id, sentAt }) {
  const old = checksOf(dir, id), earlier = join('earlier', sentAt.replace(/\D/g, '')), of = folder => listState(dir, folder).filter(x => old.has(x.assignmentId)), results = of('results'), findings = of('findings');
  for (const x of results) move(dir, 'results', x.assignmentId, join(earlier, 'results'));
  for (const x of findings) move(dir, 'findings', x.id, 'pending');
  return { results: results.length, findings: findings.length };
}
const checksOf = (dir, id) => new Set((hasState(dir, 'assignments') ? readState(dir, 'assignments').assignments : []).filter(a => a.workflowId === id).map(a => a.id));
function move(dir, from, name, to) {
  const root = stateDir(dir), file = join(root, from, `${name}.json`);
  mkdirSync(join(root, to), { recursive: true }); if (existsSync(file)) renameSync(file, join(root, to, `${name}.json`));
}
/** Findings of earlier rounds that a test has settled, or that no longer matter, are only kept to look up. */
function putAway(dir, { id, sentAt }, settled = () => true) {
  const old = checksOf(dir, id), over = listState(dir, 'pending').filter(f => old.has(f.assignmentId) && settled(f)), all = [...listState(dir, 'findings'), ...listPending(dir).map(f => ({ ...f, again: true }))].filter(f => old.has(f.assignmentId)), groups = over.length ? once(dir, all, () => id) : [];
  // The reports that stay learn the names of the ones that go, and the known bug they are. Otherwise the next round takes one bug for two again.
  // One that could be either of two known bugs learns nothing, because that would be a guess.
  if (over.length) for (const { again, ...f } of all.filter(f => !f.again || !over.some(o => o.id === f.id))) {
    const same = groups.filter(k => k.ids.includes(f.id)); if (new Set(all.filter(x => x.issueId && areTwins(x, f)).map(x => x.issueId)).size > 1) continue;
    const issueId = f.issueId ?? same.find(k => k.issueId)?.issueId, also = same.flatMap(k => [k.title, ...k.also ?? []]).filter((t, i, all) => t !== f.title && all.indexOf(t) === i);
    if (also.length || issueId !== f.issueId) writeState(dir, `${again ? 'pending' : 'findings'}/${f.id}`, { ...f, ...(issueId ? { issueId } : {}), ...(also.length ? { also } : {}) });
  }
  for (const f of over) move(dir, 'pending', f.id, join('earlier', sentAt.replace(/\D/g, ''), 'findings'));
}

/** Takes everything testing found on a workflow out of this audit, along with its checks. */
export function forget(dir, id) {
  const item = loadLine(dir).items.find(i => i.id === id) ?? { id, sentAt: new Date().toISOString() };
  setAside(dir, item); putAway(dir, item);
  if (hasState(dir, 'assignments')) {
    const all = readState(dir, 'assignments'), rest = all.assignments.filter(a => a.workflowId !== id);
    if (!rest.length) rmSync(join(stateDir(dir), 'assignments.json')); else if (rest.length < all.assignments.length) writeState(dir, 'assignments', { ...all, assignments: rest });
  }
  dropItem(dir, id);
}

/** Decisions made in chat take the place of what came of an earlier round. */
export function settleLine(dir, decisions) {
  for (const { id } of loadLine(dir).items) if (decisions[id]?.verdict === 'not_real') forget(dir, id); else if (decisions[id]) dropItem(dir, id);
}
/** Work on one workflow can change the steps of another. What testing found there is about steps that are gone, so it no longer counts. */
export function dropOutdated(dir) {
  if (!loadLine(dir).items.length) return;
  const { workflows } = readState(dir, 'workflows'), old = [];
  for (const item of loadLine(dir).items.filter(i => i.state === 'done' && i.assigned)) {
    const w = workflows.find(w => w.id === item.id);
    if (!w) forget(dir, item.id); else if (!samePath(item, w)) { setAside(dir, item); old.push(item.id); }
  }
  if (old.length) change(dir, line => { for (const i of line.items) if (old.includes(i.id)) Object.assign(i, { assigned: false, back: true }); });
}
/** Each workflow in the line, as it is now. One that is no longer in the audit is left out. */
export const lineNow = (dir, workflows) => loadLine(dir).items.flatMap(i => { const w = workflows.find(w => w.id === i.id); return w ? [asOfNow(i, w)] : []; });

/** What testing found so far, with the bugs earlier audits left open. While the agent has a workflow, only what this round finds shows. */
export function testedSoFar(dir) {
  const tests = testing(dir), line = loadLine(dir);
  for (const [id, bugs] of Object.entries(openBugs(dir, tests, (f, id) => isOnBoard(f, line.items.find(i => i.id === id))))) if (bugs.length) (tests[id] ??= { checks: [], found: [] }).found.push(...bugs);
  for (const [id, w] of Object.entries(tests)) if (isSent(line, id)) w.found = w.found.filter(f => !f.again);
  return tests;
}
const isBug = f => ['confirmed', 'checking'].includes(f.state), leaves = (item, f, w) => wasSkipped(item, { stepId: `found-${f.id}`, problem: f.title, was: f.was, also: f.also }, w), callsIt = (f, title) => [f.title, f.was, ...f.also ?? []].includes(title);
/** Bugs of earlier rounds that are still open, though the person did not ask for them this time. */
export const stillOpen = (dir, item, w) => (testing(dir)[item.id]?.found ?? []).filter(f => isBug(f) && !leaves(item, f, w) && !item.fixes.some(x => callsIt(f, x.problem)));

/** Gives a workflow back to the person, with what became of each fix they asked for. */
export function finishItem(dir, id, note = '') {
  const item = loadLine(dir).items.find(i => i.id === id && i.state === 'working');
  if (!item) throw new Error(`"${id}" is not the workflow being worked on. Run "uxmate review" to take the next one.`);
  const w = readState(dir, 'workflows').workflows.find(w => w.id === id);
  if (!w) throw new Error(`No workflow "${id}"`);
  // What the testers of this round confirmed counts like a problem on a step. An idea alone brings nothing back.
  const { found: all = [], checks = [] } = testing(dir)[id] ?? {}, found = item.assigned ? all.filter(f => !f.again) : [], old = all.filter(f => !found.includes(f)), of = state => found.filter(f => f.state === state).map(f => f.title);
  const once = of('checking'), seen = found.filter(f => f.state !== 'unconfirmed'), seenAs = (title, by) => seen.filter(f => callsIt(f, title) && (!by || (f.state === 'ux') === (by.state === 'ux'))), still = f => seenAs(f.problem).length > 0 || f.finding?.issueId && checks.some(c => c.issueId === f.finding.issueId && c.done && c.outcome === 'issues') || listed(w).some(p => isAbout(f, p, w));
  const testable = item.test && sameSteps(item, w);
  // Only the kinds of check that found something can show that it is gone, and for a known bug its own recheck. Until that check is really done, the finding stays open.
  const repeated = f => { const by = findingOf({ stepId: `found-${f.id}` }, old)?.checks ?? [f.check], own = checks.filter(c => c.issueId ? c.issueId === f.issueId : by.includes(c.name)); return testable && checks.length > 0 && (seenAs(f.title, f).some(x => proofOf(x.state) <= proofOf(f.state)) || (own.length ? own : f.issueId ? [{}] : checks).every(c => c.done)); };
  const asked = [...item.fixes.filter(f => !f.finding || repeated(f.finding)), ...old.filter(f => isBug(f) && !leaves(item, f, w) && repeated(f)).map(f => ({ problem: f.title, finding: f }))];
  const waiting = old.some(f => !repeated(f) && (isBug(f) && !leaves(item, f, w) || item.fixes.some(x => x.finding?.title === f.title))) || item.fixes.some(f => f.finding && !repeated(f.finding));
  const gone = asked.filter(f => !still(f)), left = [...new Set(asked.filter(still).map(f => f.problem))], fixed = [...new Set(gone.map(f => f.problem))].filter(p => !left.includes(p));
  if (once.length && !note.trim()) throw new Error(`Only one tester has seen: ${once.join('; ')}. Have another tester repeat it first, with notes and evidence, as references/testers.md says. If no other agent can, say so with --note "...". The person then sees that only one tester saw it.`);
  if (left.length && !note.trim()) throw new Error(`Still listed as a problem: ${left.join('; ')}. If it is fixed, walk the workflow again and remove it from workflows.json, or test it again and remove the finding. If not, say why with --note "...".`);
  if (isUnbuilt(item, w) && !note.trim()) throw new Error('The better way they chose is not built yet. Build it and remove the "proposal" from workflows.json. If you cannot, say why with --note "...".');
  // The testers' word is not enough when the pictures say otherwise. The app may still run the old code.
  const failed = failing(w);
  if (failed.length && !note.trim()) throw new Error(`The latest recording still fails: ${failed.join('; ')}. Check that the app runs the new code, then walk the workflow again. If it cannot be made to work, say why with --note "...".`);
  if (testable) {
    const jobs = hasState(dir, 'assignments') ? readState(dir, 'assignments').assignments.filter(a => a.workflowId === id) : [], done = new Set(listState(dir, 'results').map(r => r.assignmentId));
    const open = jobs.filter(j => !done.has(j.id));
    if (!item.assigned) throw new Error(`Test it first: run "uxmate assign ${id}".`);
    if (open.length) throw new Error(`No result yet for ${open.map(j => j.id).join(', ')}. Use "blocked" for one that cannot be tested.`);
  }
  // Results from other steps, or from before the fixes, say nothing about the workflow as it is now.
  if (!testable) setAside(dir, item); else putAway(dir, item, f => repeated(findingOf({ stepId: `found-${f.id}` }, old) ?? { ...f, state: stateOf(f) }));
  // The person looks again at anything new: a better way they asked for, steps they changed, a step that fails, or a problem they did not already skip.
  const back = !testable || failed.length > 0 || waiting || item.decision?.proposal === 'retry' || left.length > 0 || isUnbuilt(item, w) || isNew(item, w) || found.some(f => isBug(f) && !leaves(item, f, w));
  dropOutdated(dir);
  return change(dir, line => {
    const mine = line.items.find(i => i.id === id);
    // A finding gets a new id each time a tester records it, so its title is what tells it apart.
    line.repaired ??= [];
    for (const { stepId, problem, finding } of gone) { const r = { workflowId: id, stepId: finding ? 'found' : stepId, problem: finding?.was ?? problem }; if (!line.repaired.some(x => isDeepStrictEqual(x, r))) line.repaired.push(r); }
    Object.assign(mine, { state: 'done', assigned: testable, ...(testable ? { steps: pathOf(w) } : {}), fixed, left, failed, back, ...(note.trim() ? { note: note.trim() } : {}) });
    return mine;
  });
}

/** Notes that the checks of a workflow were handed out, and for which steps. */
export const markAssigned = (dir, w) => change(dir, line => { const item = line.items.find(i => i.id === w.id && i.state === 'working'); if (item) Object.assign(item, { assigned: true, steps: pathOf(w) }); });
