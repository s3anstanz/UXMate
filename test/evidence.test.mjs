import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evidenceProblems, isVerified } from '../skills/uxmate/scripts/lib/evidence.mjs';
import { writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, step, tempProject } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url));
const saying = (evidence, verified = true) => [flow('w', { steps: [step('one', [], { friction: [{ problem: 'No label', why: 'Nothing says what to type', severity: 'high', evidence, verified }] })] })];

test('a problem is verified only on a step this run tried', () => {
  const f = { verified: true };
  assert.ok(isVerified(f, { screenshot: 'shots/a/one.png' }));
  assert.ok(isVerified(f, { captureOmitted: 'Sensitive input' }));
  assert.ok(isVerified(f, { missed: 'Could not be performed. The button is covered' }), 'the failure was seen');
  for (const s of [{}, { missed: 'Not reached, because an earlier step was not performed.' }, { missed: 'No phone screenshot yet' }]) assert.ok(!isVerified(f, s));
  assert.ok(!isVerified({}, { screenshot: 'shots/a/one.png' }));
});

test('evidence that says nobody saw the problem in this run is pointed out', () => {
  for (const e of ['Only read in the code', 'From source code: no label', 'Seen in the previous run, not repeated', 'src/form.ts:40', 'Did not perform the save', '', undefined]) assert.equal(evidenceProblems(saying(e)).length, 1, e);
  for (const e of ['The textbox has no name', 'Pressed Save and nothing changed (src/form.ts:40)', 'The new address is not verified by the form']) assert.deepEqual(evidenceProblems(saying(e)), [], e);
  assert.deepEqual(evidenceProblems(saying('Only read in the code', false)), []);
});

test('validate asks the agent to check such a problem again', () => {
  const dir = tempProject(), run = () => execFileSync(process.execPath, [CLI, 'validate', 'workflows', '--dir', dir], { encoding: 'utf8' });
  writeState(dir, 'workflows', { workflows: saying('Only read in the code') });
  assert.match(run(), /check again: w, one: "No label" is marked verified, but its evidence says "Only read in the code"/);
  writeState(dir, 'workflows', { workflows: saying('Only read in the code', false) });
  assert.doesNotMatch(run(), /check again/);
});
