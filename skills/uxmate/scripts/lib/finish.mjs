import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { designWaits } from './designing.mjs';
import { useWaits } from './using.mjs';
import { loadLine } from './line.mjs';
import { loadMemory, skipsOf } from './memory.mjs';
import { clearOldRecordings } from './recordings.mjs';
import { report } from './report.mjs';
import { hasState, listPending, listState, readState, stateDir, writeState } from './state.mjs';

const ARCHIVED = ['findings', 'results', 'assignments.json', 'approval.json', 'review-feedback.md', 'review-draft.json', 'line.json', 'earlier', 'looks.json', 'report.md', 'report.html'];

/**
 * Completes a finish that was interrupted. Memory is saved in one step, and only then is anything moved.
 * So once memory has gone on to the next run, only the moving is left, which is safe to repeat.
 */
export function completeFinish(dir) {
  if (!hasState(dir, 'finishing')) return null;
  const { run, untested, partial } = readState(dir, 'finishing');
  const root = stateDir(dir), archive = join(root, 'runs', String(run)), baseline = join(root, 'baseline');
  const saved = loadMemory(dir).run > run;
  if (saved) {
    mkdirSync(archive, { recursive: true });
    try { clearOldRecordings(dir); } catch {} // before the pictures are copied, and never a reason to stop
    if (!partial) {
      rmSync(baseline, { recursive: true, force: true });
      writeState(dir, 'baseline/workflows', readState(dir, 'workflows'));
      if (existsSync(join(root, 'shots'))) cpSync(join(root, 'shots'), join(baseline, 'shots'), { recursive: true });
    }
    for (const f of ARCHIVED) if (existsSync(join(root, f))) renameSync(join(root, f), join(archive, f));
    // Memory points at a finding by its place among the findings. One that was recorded again stays apart, and a second try finds only what is left.
    const pending = join(root, 'pending'), findings = join(archive, 'findings');
    if (existsSync(pending)) {
      mkdirSync(findings, { recursive: true });
      for (const f of readdirSync(pending)) if (!existsSync(join(findings, f))) renameSync(join(pending, f), join(findings, f));
      if (readdirSync(pending).length) renameSync(pending, join(archive, 'pending')); else rmdirSync(pending);
    }
  }
  rmSync(join(root, 'finishing.json'));
  return saved ? { run, untested } : null;
}

/**
 * Keeps the screens of a run nobody finished, so the next one still has something to compare with. A run already handed
 * to testers is left for "uxmate finish". Workflows it did not record keep what an earlier run saved for them.
 */
export function keepUnfinished(dir) {
  completeFinish(dir);
  if (!hasState(dir, 'workflows') || hasState(dir, 'assignments')) return 0;
  const root = stateDir(dir), last = join(root, 'runs', String(loadMemory(dir).run - 1));
  // Nothing was recorded since the last run was saved. After a recheck of one bug, that keeps the screens of the last full audit.
  if (existsSync(last) && statSync(join(root, 'workflows.json')).mtimeMs <= statSync(last).mtimeMs) return 0;
  const old = hasState(dir, 'baseline/workflows') ? readState(dir, 'baseline/workflows').workflows : [];
  const known = new Map(old.map(w => [w.id, JSON.stringify(w)]));
  const pictures = w => w.steps.flatMap(s => [s, s.phone, ...Object.values(s.otherPhones ?? {})]).map(p => p?.screenshot).filter(p => p && existsSync(join(root, p)));
  // A new walk reuses the names of its pictures, so what is in them is compared too.
  const saved = p => { const old = join(root, 'baseline', p); return existsSync(old) && readFileSync(old).equals(readFileSync(join(root, p))); };
  const kept = readState(dir, 'workflows').workflows.filter(w => pictures(w).length && !(known.get(w.id) === JSON.stringify(w) && pictures(w).every(saved)));
  if (!kept.length) return 0;
  for (const { id } of kept) {
    const to = join(root, 'baseline', 'shots', id);
    rmSync(to, { recursive: true, force: true });
    if (existsSync(join(root, 'shots', id))) cpSync(join(root, 'shots', id), to, { recursive: true });
  }
  writeState(dir, 'baseline/workflows', { workflows: [...old.filter(w => !kept.some(k => k.id === w.id)), ...kept] });
  return kept.length;
}

/** Closes a run: learns from it, archives it, and keeps its screens to compare with next time. */
export function finish(dir) {
  const completed = completeFinish(dir);
  if (completed) return completed;
  if (!hasState(dir, 'assignments')) throw new Error('There is nothing to finish. Approve workflows and run "uxmate assign" first.');
  const open = loadLine(dir).items.filter(i => i.state !== 'done').map(i => i.id);
  if (open.length) throw new Error(`The person sent ${open.join(', ')}, and that is not done yet. Run "uxmate review" to take the next one.`);
  if (designWaits(dir)) throw new Error('The person said yes to the design system, and that is not done yet. Run "uxmate review" to get it, or "uxmate design --done" once it is written.');
  if (useWaits(dir)) throw new Error('The person wants the design system on their screens, and that is not done yet. Run "uxmate review" to get it.');
  const issueIds = new Map();
  const r = report(dir, { issueIds }), memory = loadMemory(dir), { run } = memory;
  const { assignments } = readState(dir, 'assignments');
  const workflowOf = f => assignments.find(a => a.id === f.assignmentId)?.workflowId ?? 'unknown';
  const seen = [...listState(dir, 'findings'), ...listPending(dir)];
  for (const i of memory.issues) {
    // Testers may word a known bug in another way. Skipping it under one name skips it under both.
    const names = [i.title, ...seen.filter(f => f.issueId === i.id).map(f => f.title)], skips = skipsOf(memory, i.workflowId);
    if (names.length > 1 && skips.some(s => names.includes(s.problem))) memory.skips = { ...memory.skips, [i.workflowId]: [...skips, ...names.filter((n, at) => names.indexOf(n) === at && !skips.some(s => s.problem === n)).map(problem => ({ stepId: 'found', problem }))] };
    if (r.known.some(k => k.id === i.id)) Object.assign(i, { status: 'open', lastRun: run });
    else if (r.fixed.some(k => k.id === i.id)) i.status = 'fixed';
  }
  for (const f of [...r.bugs, ...r.ux]) {
    memory.issues.push({ id: issueIds.get(f), kind: f.kind, title: f.title, workflowId: workflowOf(f), severity: f.severity, findingId: f.id, ...(f.device ? { device: f.device } : {}), steps: f.steps, expected: f.expected, actual: f.actual, status: 'open', firstRun: run, lastRun: run });
  }
  for (const i of r.improvements) memory.improvements.find(x => x.workflowId === i.workflowId).status = i.status;
  // What was fixed in which run stays true, whatever a later audit finds.
  for (const [id, all] of Map.groupBy(r.repaired, x => x.workflowId)) if (memory.verdicts[id]) memory.verdicts[id].fixed = { run, problems: [...new Set(all.map(x => x.problem))] };

  writeState(dir, 'finishing', { run, untested: r.untested.length, partial: !!r.partial });
  writeState(dir, 'memory', { ...memory, run: run + 1 });
  return completeFinish(dir);
}
