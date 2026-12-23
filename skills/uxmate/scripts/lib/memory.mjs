import { statSync } from 'node:fs';
import { join } from 'node:path';
import { hasState, readState, stateDir, workflowHash, writeState } from './state.mjs';

/** What the tool remembers between runs: verdicts, known issues, and accepted improvements. */
export const loadMemory = dir => hasState(dir, 'memory') ? readState(dir, 'memory') : { run: 1, verdicts: {}, issues: [], improvements: [] };

const changedAt = path => { try { return statSync(path).mtimeMs; } catch { return 0; } };

/** When this audit began: at the last "uxmate init", or when the previous run was saved. */
export function auditStart(dir) {
  const saved = join(stateDir(dir), 'runs', String(loadMemory(dir).run - 1));
  return Math.max(hasState(dir, 'live') ? readState(dir, 'live').since : 0, changedAt(saved));
}
/** Whether a state file was written during this audit, not left behind by an earlier one. */
export const isFresh = (dir, name) => hasState(dir, name) && changedAt(join(stateDir(dir), `${name}.json`)) >= auditStart(dir);
/** What was marked by hand during this audit. A mark from an earlier one proves nothing about the app as it is now. */
export const currentMarks = dir => isFresh(dir, 'exploration') ? readState(dir, 'exploration').marks : [];

/** Earlier decisions that still apply, because the workflow has not changed since. */
export function carriedDecisions(dir) {
  const { verdicts } = loadMemory(dir);
  return Object.fromEntries(readState(dir, 'workflows').workflows
    .filter(w => verdicts[w.id]?.hash === workflowHash([w]))
    .map(w => {
      const { verdict, comment, testCurrent, proposal, accurate, on } = verdicts[w.id];
      return [w.id, { verdict, comment, testCurrent, ...(accurate !== undefined ? { accurate } : {}), ...(on ? { on } : {}), ...(proposal ? { proposal } : {}) }];
    }));
}

export function remember(dir, workflows, decisions) {
  const memory = loadMemory(dir);
  for (const w of workflows) {
    const d = decisions[w.id], hash = workflowHash([w]), past = memory.verdicts[w.id];
    if (!d) continue;
    const unchanged = past && past.hash === hash && past.verdict === d.verdict && past.proposal === d.proposal;
    memory.verdicts[w.id] = { title: w.title, verdict: d.verdict, ...(d.accurate !== undefined ? { accurate: d.accurate } : {}), ...(d.on ? { on: d.on } : {}), comment: d.comment, testCurrent: d.testCurrent, ...(d.proposal ? { proposal: d.proposal } : {}), hash, run: unchanged ? past.run : memory.run };
    const at = memory.improvements.findIndex(i => i.workflowId === w.id);
    const same = at >= 0 && memory.improvements[at].hash === hash;
    if (d.proposal === 'accept') {
      if (same) continue;
      const checks = w.proposal.checks?.length ? w.proposal.checks : [`The flow follows the proposed steps: ${w.proposal.steps.map(s => s.label).join(', ')}`];
      if (at >= 0) memory.improvements.splice(at, 1);
      memory.improvements.push({ workflowId: w.id, title: w.title, comment: d.comment, rationale: w.proposal.rationale, checks, hash, acceptedRun: memory.run, status: 'accepted' });
    } else if (same) memory.improvements.splice(at, 1); // The person changed their mind.
  }
  writeState(dir, 'memory', memory);
}

export function improvementStatus(improvement, result) {
  const passed = improvement.checks.filter(text => result.checks?.some(c => c.text === text && c.passed)).length;
  if (passed === improvement.checks.length) return 'built';
  if (['built', 'regressed'].includes(improvement.status)) return 'regressed';
  return passed ? 'partly_built' : 'not_built';
}

export function ignoreIssue(dir, issueId, reason) {
  const memory = loadMemory(dir);
  const issue = memory.issues.find(i => i.id === issueId);
  if (!issue) throw new Error(`No known issue "${issueId}". Run "uxmate memory" to see them.`);
  Object.assign(issue, { status: 'ignored', reason });
  writeState(dir, 'memory', memory);
}

/** A plain summary for agents to read before they propose or test anything. */
export function describeMemory(dir) {
  const m = loadMemory(dir), verdicts = Object.entries(m.verdicts);
  const section = (title, lines) => lines.length ? `${title}\n${lines.map(l => `- ${l}`).join('\n')}\n` : '';
  const said = v => v.comment ? `. They said: "${v.comment}"` : '';
  return [
    `This is run ${m.run}.\n`,
    section('Rejected as not real (do not propose these again):', verdicts.filter(([, v]) => v.verdict === 'not_real').map(([id, v]) => `${v.title} (${id})${said(v)}`)),
    section('Called bad UX:', verdicts.filter(([, v]) => v.verdict === 'bad_ux').map(([id, v]) => `${v.title} (${id})${said(v)}`)),
    section('Seemed right:', verdicts.filter(([, v]) => v.verdict === 'right').map(([id, v]) => `${v.title} (${id})${said(v)}`)),
    section('Accepted improvements:', m.improvements.map(i => `${i.title} (${i.workflowId}), ${i.status.replace('_', ' ')}. Checks: ${i.checks.join('; ')}`)),
    section('Known issues (use the id as issueId if you find one again):', m.issues.map(i => `${i.id}, ${i.status}: ${i.title} (${i.workflowId})${i.reason ? `. ${i.reason}` : ''}`)),
  ].filter(Boolean).join('\n');
}
