import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assign } from '../skills/uxmate/scripts/lib/assign.mjs';
import { report } from '../skills/uxmate/scripts/lib/report.mjs';
import { submit } from '../skills/uxmate/scripts/lib/review.mjs';
import { writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, proposal, projectWith } from './helpers.mjs';

const d = (verdict, more = {}) => ({ verdict, comment: '', testCurrent: false, ...more });
const finding = (id, more = {}) => ({ id, assignmentId: 'a--happy', kind: 'bug', title: `Title ${id}`, severity: 'low', steps: ['Open'], expected: 'x', actual: 'y', evidence: [], foundBy: 'qa-1', ...more });
const confirmed = { reproduction: { by: 'qa-2', reproduced: true, notes: '' } };

test('testing is locked until this exact version is approved', () => {
  const dir = projectWith([flow('a')]);
  assert.throws(() => assign(dir), /not been approved/);
  submit(dir, { action: 'feedback', decisions: { a: d('right') } });
  assert.throws(() => assign(dir), /asked for changes/);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assert.equal(assign(dir).length, 5);
  writeState(dir, 'workflows', { workflows: [flow('a', { goal: 'Different' })] });
  assert.throws(() => assign(dir), /changed since/);
});

test('only settled workflows are tested', () => {
  const dir = projectWith([flow('a'), flow('fake'), flow('held', { proposal }), flow('anyway', { proposal }), flow('keep', { proposal })]);
  submit(dir, { action: 'approve', decisions: { a: d('right'), fake: d('not_real'), held: d('bad_ux', { proposal: 'accept' }), anyway: d('bad_ux', { proposal: 'accept', testCurrent: true }), keep: d('bad_ux', { proposal: 'keep_current' }) } });
  const jobs = assign(dir);
  assert.deepEqual([...new Set(jobs.map(j => j.workflowId))], ['a', 'anyway', 'keep']);
  assert.deepEqual(jobs.filter(j => j.workflowId === 'a').map(j => j.lens), ['ux', 'happy', 'edge', 'accessibility', 'device']);
});

test('the report separates confirmed, unconfirmed, simulated, and untested', () => {
  const dir = projectWith([flow('a')]);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  for (const f of [
    finding('low', confirmed), finding('crit', { ...confirmed, severity: 'critical' }), finding('med', { ...confirmed, severity: 'medium' }),
    finding('self', { reproduction: { by: 'qa-1', reproduced: true, notes: '' } }), finding('nope', { reproduction: { by: 'qa-2', reproduced: false, notes: '' } }), finding('raw'),
    finding('ux', { kind: 'ux', assignmentId: 'a--ux', title: '<b>Got lost</b>' }),
  ]) writeState(dir, `findings/${f.id}`, f);
  writeState(dir, 'results/a--edge', { assignmentId: 'a--edge', by: 'qa-3', outcome: 'passed', notes: '' });
  const r = report(dir);
  assert.deepEqual(r.bugs.map(f => f.id), ['crit', 'med', 'low']);
  assert.deepEqual(r.unconfirmed.map(f => f.id).sort(), ['nope', 'raw', 'self']);
  assert.deepEqual(r.ux.map(f => f.id), ['ux']);
  assert.deepEqual(r.untested.map(a => a.lens), ['accessibility', 'device']);
  const html = readFileSync(join(dir, '.uxmate', 'report.html'), 'utf8');
  const md = readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8');
  assert.ok(html.includes('Simulated user') && md.includes('Simulated user'));
  assert.ok(!html.includes('<b>Got lost</b>'));
});
