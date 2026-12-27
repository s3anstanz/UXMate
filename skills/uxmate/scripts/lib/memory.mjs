import { hasState, readState, stepsHash, workflowHash, writeState } from './state.mjs';

/** What the tool remembers between runs: verdicts, known issues, and accepted improvements. */
export const loadMemory = dir => hasState(dir, 'memory') ? readState(dir, 'memory') : { run: 1, verdicts: {}, issues: [], improvements: [] };

/** The problems the person last chose to leave in a workflow. Only a choice of theirs changes this list, so it outlives their verdict. Older memories have it only there. */
export const skipsOf = (memory, id) => memory.skips?.[id] ?? memory.verdicts[id]?.skipped ?? [];
export const keepSkips = (dir, lists) => { const memory = loadMemory(dir); writeState(dir, 'memory', { ...memory, skips: { ...memory.skips, ...lists } }); };

/** Earlier decisions that still apply, because the workflow has not changed since. */
export function carriedDecisions(dir) {
  const { verdicts } = loadMemory(dir);
  return Object.fromEntries(readState(dir, 'workflows').workflows
    .filter(w => verdicts[w.id]?.hash === workflowHash([w]))
    .map(w => {
      const { verdict, comment, testCurrent, proposal, accurate, on, skipped } = verdicts[w.id];
      return [w.id, { verdict, comment, testCurrent, ...(accurate !== undefined ? { accurate } : {}), ...(on ? { on } : {}), ...(proposal ? { proposal } : {}), ...(skipped ? { skipped } : {}) }];
    }));
}

/** Workflows whose steps a person called accurate and that still have those steps. */
export function markedAccurate(dir, workflows) {
  const { accurate = {} } = loadMemory(dir);
  return workflows.filter(w => accurate[w.id] === stepsHash(w)).map(w => w.id);
}

/** `accurate` says which workflows have accurate steps, for ones with no verdict yet too. */
export function remember(dir, workflows, decisions, accurate = {}) {
  const memory = loadMemory(dir);
  for (const w of workflows) {
    const d = decisions[w.id], marked = accurate[w.id] ?? (d && d.accurate !== false && d.verdict !== 'not_real');
    if (marked) memory.accurate = { ...memory.accurate, [w.id]: stepsHash(w) };
    else if (marked === false && memory.accurate) delete memory.accurate[w.id];
  }
  for (const w of workflows) {
    const d = decisions[w.id], hash = workflowHash([w]), past = memory.verdicts[w.id];
    if (!d) continue;
    // A decision made in chat says nothing about single problems, so what was skipped stays skipped.
    const skipped = d.skipped ?? skipsOf(memory, w.id), unchanged = past && past.hash === hash && past.verdict === d.verdict && past.proposal === d.proposal;
    memory.verdicts[w.id] = { title: w.title, verdict: d.verdict, ...(d.accurate !== undefined ? { accurate: d.accurate } : {}), ...(d.on ? { on: d.on } : {}), comment: d.comment, testCurrent: d.testCurrent, ...(d.proposal ? { proposal: d.proposal } : {}), ...(skipped.length ? { skipped } : {}), hash, run: unchanged ? past.run : memory.run };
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
  const recorded = improvement.checks.flatMap(text => result.checks?.find(c => c.text === text) ?? []);
  // Tests that recorded none of the checks say nothing about it.
  if (improvement.checks.length && !recorded.length) return improvement.status;
  const passed = recorded.filter(c => c.passed).length;
  if (passed === improvement.checks.length) return 'built';
  if (['built', 'regressed'].includes(improvement.status)) return passed < recorded.length ? 'regressed' : improvement.status; // a check nobody recorded did not fail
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
  // Changed steps alone do not show that a better way was built. Its own checks do, now or in a later audit.
  const isDealtWith = ([id, v]) => !!v.fixed && (v.proposal !== 'accept' || m.improvements.some(i => i.workflowId === id && i.status === 'built'));
  const bad = verdicts.filter(([, v]) => v.verdict === 'bad_ux'), line = ([id, v]) => `${v.title} (${id})${said(v)}`;
  const said = v => v.comment ? `. They said: "${v.comment}"` : '';
  return [
    `This is run ${m.run}.\n`,
    section('Rejected as not real (do not propose these again):', verdicts.filter(([, v]) => v.verdict === 'not_real').map(([id, v]) => `${v.title} (${id})${said(v)}`)),
    section('Called bad UX:', bad.filter(x => !isDealtWith(x)).map(line)),
    section('Called bad UX before, and what they chose to fix or build is done:', bad.filter(isDealtWith).map(line)),
    section('Seemed right:', verdicts.filter(([, v]) => v.verdict === 'right').map(([id, v]) => `${v.title} (${id})${said(v)}`)),
    section('Problems they chose to leave (use the same words if one is still there, so it stays skipped):', [...new Set([...Object.keys(m.skips ?? {}), ...Object.keys(m.verdicts)])].flatMap(id => skipsOf(m, id).map(p => `${p.problem} (${id})`))),
    section('Accepted improvements:', m.improvements.map(i => `${i.title} (${i.workflowId}), ${i.status.replace('_', ' ')}. Checks: ${i.checks.join('; ')}`)),
    section('Known issues (use the id as issueId if you find one again):', m.issues.map(i => `${i.id}, ${i.status}: ${i.title} (${i.workflowId})${i.reason ? `. ${i.reason}` : ''}`)),
  ].filter(Boolean).join('\n');
}
