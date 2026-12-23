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
const confirmed = { evidence: ['Screen displayed y'], reproduction: { by: 'qa-2', reproduced: true, notes: 'Saw y after reopening' } };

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
    finding('self', { ...confirmed, reproduction: { ...confirmed.reproduction, by: 'qa-1' } }), finding('nope', { reproduction: { by: 'qa-2', reproduced: false, notes: '' } }), finding('raw'),
    finding('ux', { kind: 'ux', assignmentId: 'a--ux', title: '<b>Got lost</b>' }),
  ]) writeState(dir, `findings/${f.id}`, f);
  for (const assignmentId of ['a--happy', 'a--ux']) {
    writeState(dir, `results/${assignmentId}`, { assignmentId, by: 'qa-1', outcome: 'issues', notes: '' });
  }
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

test('confirmation needs evidence and a separate tester observation', () => {
  const dir = projectWith([flow('a')]);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  for (const f of [
    finding('empty', { ...confirmed, evidence: [] }),
    finding('blank', { ...confirmed, evidence: ['  '] }),
    finding('silent', { ...confirmed, reproduction: { ...confirmed.reproduction, notes: ' ' } }),
  ]) writeState(dir, `findings/${f.id}`, f);
  const r = report(dir);
  assert.equal(r.bugs.length, 0);
  assert.equal(r.unconfirmed.length, 3);
  for (const ext of ['md', 'html']) {
    const text = readFileSync(join(dir, '.uxmate', 'report.' + ext), 'utf8');
    assert.match(text, /Missing finding evidence/);
    assert.match(text, /Missing reproduction notes/);
  }
});

test('findings cannot hide blocked or missing results', () => {
  const dir = projectWith([flow('a')]);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  writeState(dir, 'findings/partial', finding('partial', confirmed));
  assert.equal(report(dir).untested.length, 5);
  writeState(dir, 'results/a--happy', { assignmentId: 'a--happy', by: 'qa-1', outcome: 'blocked', notes: 'Stopped at checkout' });
  const r = report(dir);
  assert.equal(r.bugs.length, 1);
  assert.equal(r.untested.length, 5);
  for (const ext of ['md', 'html']) {
    assert.match(readFileSync(join(dir, '.uxmate', 'report.' + ext), 'utf8'), /Stopped at checkout/);
  }
});

test('a check that reported issues but left no finding is listed, because another tester may have replaced its file', () => {
  const dir = projectWith([flow('a')]);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  for (const lens of ['ux', 'happy']) writeState(dir, `results/a--${lens}`, { assignmentId: `a--${lens}`, by: `qa-${lens}`, outcome: 'issues', notes: '' });
  // Both testers called their finding "focus", so the second file replaced the first.
  writeState(dir, 'findings/focus', finding('focus', { kind: 'ux', assignmentId: 'a--ux' }));
  writeState(dir, 'findings/focus', finding('focus', confirmed));
  const lost = report(dir).untested.find(a => a.lens === 'ux');
  assert.match(lost.reason, /finding.*missing/i);
  assert.ok(!report(dir).untested.some(a => a.lens === 'happy'));
  writeState(dir, 'findings/a--ux--focus', finding('a--ux--focus', { kind: 'ux', assignmentId: 'a--ux' }));
  assert.ok(!report(dir).untested.some(a => a.lens === 'ux'));
});
