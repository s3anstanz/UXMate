import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSampleApp } from '../sample-app/server.mjs';
import { beginAudit, progress } from '../skills/uxmate/scripts/lib/live.mjs';
import { nameProblems } from '../skills/uxmate/scripts/lib/names.mjs';
import { boardData } from '../skills/uxmate/scripts/lib/review.mjs';
import { hasState, readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, step, tempProject } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url));
const named = (...titles) => titles.map((title, i) => flow(`w${i}`, { title }));

test('names a user would say are left alone', () => {
  assert.deepEqual(nameProblems(named('Create a task', 'Check in', 'Find out what we owe and why', 'Bring back a deleted task', 'Comment on a task', 'Publish a page', 'Test a webhook', 'Sign in')), []);
});

test('notes to yourself, ids, parts of the app and nouns are caught, with what to work from', () => {
  for (const title of ['Exploring: user-menu', 'Test: filters', 'user-menu', 'Task creation flow', 'Users page', 'Creation of a task']) assert.equal(nameProblems(named(title)).length, 1, title);
  assert.equal(nameProblems([flow('search', { title: 'search' })]).length, 1);
  assert.match(nameProblems(named('Exploring: user-menu'))[0], /The steps end with "Step two" and the goal is "Get it done"/);
  assert.match(nameProblems(named('Add a task', 'add a task'))[0], /also the name of w0/);
  assert.match(nameProblems(named('Add a task and then give it a date and an owner'))[0], /is long/);
});

test('validate lists names to fix, and says nothing when they are fine', () => {
  const dir = tempProject(), run = () => execFileSync(process.execPath, [CLI, 'validate', 'workflows', '--dir', dir], { encoding: 'utf8' });
  writeState(dir, 'workflows', { workflows: named('Exploring: user-menu') });
  assert.match(run(), /name to fix: "Exploring: user-menu"/);
  writeState(dir, 'workflows', { workflows: named('Add a task') });
  assert.doesNotMatch(run(), /name to fix/);
});

test('looking around takes pictures but never reaches the live page or the workflows', async t => {
  const app = await startSampleApp(0); t.after(() => app.close());
  const dir = tempProject(app.url, { phone: false });
  await beginAudit(dir);
  writeState(dir, 'looks', { workflows: [flow('peek', { title: 'Exploring: settings', steps: [step('a', [], { action: { type: 'goto', url: '/settings' } })] })] });
  const out = await new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, 'look', 'peek', '--dir', dir]); let text = '';
    child.stdout.on('data', d => { text += d; }); child.stderr.on('data', d => { text += d; });
    child.on('error', fail); child.on('exit', () => done(text));
  });
  assert.match(out, /1 of 1 actions completed/); assert.doesNotMatch(out, /Name to fix|uxmate review/);
  const { screenshot } = readState(dir, 'looks').workflows[0].steps[0];
  assert.equal(screenshot, 'shots/_looks/peek/a.png'); assert.ok(existsSync(join(dir, '.uxmate', screenshot)));
  assert.ok(!hasState(dir, 'workflows'));
  assert.equal(progress(dir).doing, 'Reading the code');
  // The board counts what it reached, like "uxmate coverage" does. A new audit starts without it.
  writeState(dir, 'inventory', { items: [{ id: 'settings', kind: 'route', name: 'Settings', path: '/settings', source: 'a:1' }] });
  writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  assert.deepEqual(boardData(dir, progress(dir)).coverage.reached.map(i => i.id), ['settings']);
  await beginAudit(dir);
  assert.ok(!hasState(dir, 'looks'));
});
