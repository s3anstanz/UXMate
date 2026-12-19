import { hasState, readState, workflowHash, writeState } from './state.mjs';
import { loadMemory } from './memory.mjs';
import { isTested, LENSES } from './review.mjs';

/** Hands out test work, but only for the exact workflows a person approved. */
export function assign(dir) {
  const { workflows } = readState(dir, 'workflows');
  if (!hasState(dir, 'approval')) throw new Error('These workflows have not been approved yet. Run "uxmate review".');
  const approval = readState(dir, 'approval');
  if (approval.status !== 'approved') throw new Error('The reviewer asked for changes. Address them, then run "uxmate review" again.');
  if (approval.hash !== workflowHash(workflows)) throw new Error('The workflows changed since they were approved. Run "uxmate review" again.');
  const tested = workflows.filter(w => isTested(approval.decisions[w.id]));
  const memory = loadMemory(dir);
  const assignments = [
    ...tested.flatMap(w => LENSES.map(lens => ({ id: `${w.id}--${lens}`, workflowId: w.id, lens }))),
    ...memory.issues.filter(i => i.kind === 'bug' && i.status === 'open' && tested.some(w => w.id === i.workflowId))
      .map(i => ({ id: `${i.id}--recheck`, workflowId: i.workflowId, lens: 'recheck', issueId: i.id })),
    // Nobody can have built an improvement in the run that accepted it.
    ...memory.improvements.filter(i => i.acceptedRun < memory.run).map(i => ({ id: `${i.workflowId}--verify`, workflowId: i.workflowId, lens: 'verify' })),
  ];
  writeState(dir, 'assignments', { assignments });
  return assignments;
}
