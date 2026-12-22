import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { assign } from './assign.mjs';
import { finish } from './finish.mjs';
import { loadMemory } from './memory.mjs';
import { approveFirstRound } from './review.mjs';
import { hasState, listState, readState, stateDir, workflowHash } from './state.mjs';

const AGAIN = 'Then run "uxmate auto" again.';

/**
 * Runs an audit to its report without stopping for approval. The scripts cannot do the thinking,
 * so each call does what it can and says what the agent must do next, until the report is ready.
 * It records no verdicts: the person judges the workflows on the board inside the report.
 */
export function auto(dir) {
  const todo = next => ({ done: false, next: `${next} ${AGAIN}` });
  if (!hasState(dir, 'config')) return todo('Start the app, then run "uxmate init --url <address>" and "uxmate doctor".');
  if (readState(dir, 'config').platform === 'ios') throw new Error('"uxmate auto" works for web apps only. An iOS audit needs approval for its actions.');
  if (!hasState(dir, 'inventory')) return todo('Stage 1: map the code and write inventory.json.');
  if (!hasState(dir, 'exploration')) return todo('Stage 2: run "uxmate crawl", explore what it missed, and check "uxmate coverage".');
  if (!hasState(dir, 'workflows') || !readState(dir, 'workflows').workflows.length) return todo('Stage 3: research the workflows and write workflows.json.');
  const { workflows } = readState(dir, 'workflows');
  if (!workflows.some(w => w.steps.some(s => s.screenshot || s.missed || s.phone))) return todo('Stage 3: run "uxmate walk --all" to record every workflow.');

  const approval = hasState(dir, 'approval') ? readState(dir, 'approval') : null;
  const current = approval?.status === 'approved' && approval.hash === workflowHash(workflows);
  if (!hasState(dir, 'assignments')) {
    const last = join(stateDir(dir), 'runs', String(loadMemory(dir).run - 1));
    // Nothing was walked since the last run was saved, so there is no new audit to test yet.
    if (existsSync(last) && statSync(last).mtimeMs >= statSync(join(stateDir(dir), 'workflows.json')).mtimeMs) {
      return { done: true, report: join(last, 'report.html'), next: 'To start a new audit, repeat stages 1 to 3 and run "uxmate walk --all" first.' };
    }
    if (!current) approveFirstRound(dir);
    assign(dir);
  } else {
    // Results only count for the workflows they were tested against, so check on every later call.
    const { target } = readState(dir, 'assignments');
    if (target) throw new Error(`A recheck of ${target} is in progress, which is not a full audit. Record its result and run "uxmate finish", then run "uxmate auto" again.`);
    if (approval && approval.status !== 'approved') throw new Error('The reviewer asked for changes. Address them, then run "uxmate review" again.');
    if (!current) throw new Error('The workflows changed after testing started, so earlier results no longer match them. Move assignments.json, results/ and findings/ out of .uxmate, then run "uxmate auto" again.');
  }
  const { assignments } = readState(dir, 'assignments');
  const results = new Set(listState(dir, 'results').map(r => r.assignmentId));
  const left = assignments.filter(a => !results.has(a.id));
  if (left.length) return todo(`Stage 5: test these ${left.length} assignments, write a result for each, and have a different tester reproduce every bug:\n${left.map(a => `  ${a.id}`).join('\n')}\n`);
  const { run } = finish(dir);
  return { done: true, report: join(stateDir(dir), 'runs', String(run), 'report.html'), next: '' };
}
