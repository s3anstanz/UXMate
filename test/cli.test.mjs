import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { startSampleApp } from '../sample-app/server.mjs';
import { flow, projectWith, proposal, tempDir } from './helpers.mjs';

const CLI = new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url).pathname.replace(/%20/g, ' ');
const run = (dir, ...args) => new Promise(r => execFile(process.execPath, [CLI, ...args], { cwd: dir }, (e, out, err) => r({ code: e?.code ?? 0, out, err })));

test('init, crawl, mark and coverage work from the command line', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempDir();
  assert.equal((await run(dir, 'init', '--url', app.url)).code, 0);
  const c = await run(dir, 'crawl', '--seed', '/admin');
  assert.equal(c.code, 0, c.err);
  assert.match(c.out, /pages/);
  assert.equal(c.out.split('\n').filter(line => line.includes('textContent')).length, 1);
  assert.match(c.out, /calendar.*calendar[?]month=.*textContent/);
  writeState(dir, 'inventory', { items: [{ id: 'admin', kind: 'route', name: 'Admin', path: '/admin', source: 's' }, { id: 'beta', kind: 'component', name: 'Beta', source: 's' }] });
  assert.equal((await run(dir, 'mark', 'beta', 'blocked')).code, 1);
  assert.equal((await run(dir, 'mark', 'nope', 'reached')).code, 1);
  assert.equal((await run(dir, 'mark', 'beta', 'blocked', '--reason', 'Flag is off')).code, 0);
  assert.match((await run(dir, 'coverage')).out, /1 reached, 1 blocked, 0 unreached/);
});

test('an app that is down exits with an error', async () => {
  const dir = tempDir();
  await run(dir, 'init', '--url', 'http://127.0.0.1:9');
  const r = await run(dir, 'crawl');
  assert.equal(r.code, 1);
  assert.match(r.err, /Could not reach/);
});

test('decisions can be made in chat, and assign stays locked until approve', async () => {
  const dir = projectWith([flow('a'), flow('b', { proposal })]);
  assert.equal((await run(dir, 'assign')).code, 1);
  assert.equal((await run(dir, 'decide', 'a', 'right')).code, 0);
  assert.match((await run(dir, 'approve')).err, /Flow b/);
  assert.equal((await run(dir, 'decide', 'b', 'bad_ux', '--comment', 'Slow', '--proposal', 'accept')).code, 0);
  assert.equal(readState(dir, 'approval').decisions.a.verdict, 'right');
  assert.equal((await run(dir, 'approve')).code, 0);
  assert.match((await run(dir, 'assign')).out, /5 assignments/);
});

test('bad state and unknown commands fail clearly', async () => {
  const dir = projectWith([flow('a')]);
  writeFileSync(join(dir, '.uxmate', 'inventory.json'), '{"items":[{}]}');
  const v = await run(dir, 'validate', 'inventory');
  assert.equal(v.code, 1);
  assert.match(v.err, /source is missing/);
  assert.match((await run(dir, 'dance')).err, /Unknown command/);
  assert.match((await run(dir, 'help')).out, /uxmate review/);
});

test('walk separates action completion from calendar errors and outcome verification', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempDir();
  await run(dir, 'init', '--url', app.url);
  writeState(dir, 'workflows', { workflows: [flow('calendar', { steps: [
    { id: 'open', label: 'Calendar', action: { type: 'goto', url: '/calendar' }, friction: [], next: [] },
  ] })] });
  const r = await run(dir, 'walk', 'calendar', '--only', 'desktop');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /1 of 1 actions completed.*1 error.*outcome unchecked/);
  assert.match(r.out, /textContent/);
});

test('walk counts expected outcomes and fails when one is not seen', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempDir();
  await run(dir, 'init', '--url', app.url);
  writeState(dir, 'workflows', { workflows: [flow('tasks', { steps: [
    { id: 'open', label: 'Tasks', action: { type: 'goto', url: '/tasks' }, expect: [{ role: 'heading', name: 'Tasks' }, { name: 'Task saved' }], friction: [], next: [] },
  ] })] });
  const r = await run(dir, 'walk', 'tasks', '--only', 'desktop');
  assert.equal(r.code, 2);
  assert.match(r.out, /1 of 1 actions completed.*1 of 2 expected outcomes seen/);
  assert.match(r.out, /open expected "Task saved" shows\. The page was .*\/tasks/);
});

test('CLI hands off a saved issue and reports a single blocked recheck as partial', async () => {
  const dir = projectWith([flow('a')]);
  await run(dir, 'decide', 'a', 'right');
  await run(dir, 'approve');
  const memory = readState(dir, 'memory');
  memory.issues.push({ id: 'issue-1', kind: 'bug', title: 'Lost notes', workflowId: 'a', severity: 'high',
    steps: ['Save'], expected: 'New notes', actual: 'Old notes', status: 'open', firstRun: 1, lastRun: 1 });
  writeState(dir, 'memory', memory);
  assert.match((await run(dir, 'handoff', 'issue-1')).out, /Lost notes.*uxmate recheck issue-1/s);
  assert.match((await run(dir, 'recheck', 'issue-1')).out, /Assigned issue-1--recheck/);
  writeState(dir, 'results/issue-1--recheck', { assignmentId: 'issue-1--recheck', by: 'qa', outcome: 'blocked', notes: 'No fixture' });
  assert.match((await run(dir, 'report')).out, /Partial coverage/);
  for (const ext of ['html', 'md']) {
    assert.match(readFileSync(join(dir, '.uxmate', 'report.' + ext), 'utf8'), /Partial coverage: issue-1 only.*No fixture/s);
  }
  assert.equal((await run(dir, 'finish')).code, 0);
  assert.equal(readState(dir, 'memory').issues[0].status, 'open');
});

test('a first round tests the top workflows and records no verdicts', async () => {
  const dir = projectWith([1, 2, 3, 4, 5, 6, 7].map(n => flow(`f${n}`, { score: n })));
  assert.equal((await run(dir, 'decide', 'f7', 'not_real')).code, 0);
  // The person's requested changes still come first.
  assert.match((await run(dir, 'approve', '--first-round')).err, /asked for changes/);
  rmSync(join(dir, '.uxmate', 'approval.json'));
  assert.equal((await run(dir, 'approve', '--first-round')).code, 0);
  assert.match((await run(dir, 'assign')).out, /10 assignments/);
  const jobs = readState(dir, 'assignments').assignments;
  assert.deepEqual([...new Set(jobs.map(j => j.workflowId))], ['f6', 'f5', 'f4', 'f3', 'f2']);
  assert.deepEqual([...new Set(jobs.map(j => j.lens))], ['happy', 'edge']);
  assert.match((await run(dir, 'report')).out, /10 not tested/);
  const scope = /First round only: 5 of 7 workflows were picked for testing/;
  assert.match(readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8'), scope);
  assert.match(readFileSync(join(dir, '.uxmate', 'report.html'), 'utf8'), scope);
  assert.equal((await run(dir, 'finish')).code, 0);
  assert.deepEqual(Object.keys(readState(dir, 'memory').verdicts), ['f7']);
  assert.match((await run(dir, 'assign')).err, /not been approved/);
});

test('a first round is refused for iOS, after edits, and for a recheck', async () => {
  const ios = projectWith([flow('a')]);
  writeState(ios, 'config', { ...readState(ios, 'config'), platform: 'ios' });
  assert.match((await run(ios, 'approve', '--first-round')).err, /web apps only/);
  const dir = projectWith([flow('a')]);
  await run(dir, 'approve', '--first-round');
  assert.match((await run(dir, 'recheck', 'issue-1')).err, /person has reviewed/);
  writeState(dir, 'workflows', { workflows: [flow('a', { title: 'Changed' })] });
  assert.match((await run(dir, 'assign')).err, /changed since/);
});
