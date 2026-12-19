import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadMemory } from './memory.mjs';
import { report } from './report.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';

/** Closes a run: learns from it, archives it, and keeps its screens to compare with next time. */
export function finish(dir) {
  if (!hasState(dir, 'assignments')) throw new Error('There is nothing to finish. Approve workflows and run "uxmate assign" first.');
  const issueIds = new Map();
  const r = report(dir, { issueIds }), memory = loadMemory(dir), { run } = memory;
  const { assignments } = readState(dir, 'assignments');
  const workflowOf = f => assignments.find(a => a.id === f.assignmentId)?.workflowId ?? 'unknown';
  for (const i of memory.issues) {
    if (r.known.some(k => k.id === i.id)) Object.assign(i, { status: 'open', lastRun: run });
    else if (r.fixed.some(k => k.id === i.id)) i.status = 'fixed';
  }
  for (const f of [...r.bugs, ...r.ux]) {
    memory.issues.push({ id: issueIds.get(f), kind: f.kind, title: f.title, workflowId: workflowOf(f), severity: f.severity, findingId: f.id, ...(f.device ? { device: f.device } : {}), steps: f.steps, expected: f.expected, actual: f.actual, status: 'open', firstRun: run, lastRun: run });
  }
  for (const i of r.improvements) memory.improvements.find(x => x.workflowId === i.workflowId).status = i.status;

  const root = stateDir(dir), archive = join(root, 'runs', String(run)), baseline = join(root, 'baseline');
  mkdirSync(archive, { recursive: true });
  if (!r.partial) {
    rmSync(baseline, { recursive: true, force: true });
    writeState(dir, 'baseline/workflows', readState(dir, 'workflows'));
    if (existsSync(join(root, 'shots'))) cpSync(join(root, 'shots'), join(baseline, 'shots'), { recursive: true });
  }
  writeState(dir, 'memory', { ...memory, run: run + 1 });
  for (const f of ['findings', 'results', 'assignments.json', 'approval.json', 'review-feedback.md', 'review-draft.json', 'report.md', 'report.html']) {
    if (existsSync(join(root, f))) renameSync(join(root, f), join(archive, f));
  }
  return { run, untested: r.untested.length };
}
