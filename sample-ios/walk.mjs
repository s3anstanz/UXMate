// Run the public CLI against only the offline Tidy sample, in a fresh test project.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('.', import.meta.url));
execFileSync(join(root, 'build.sh'), { stdio: 'inherit' });
const dir = mkdtempSync(join(root, 'build/walk-'));
console.log(dir);
const cli = (...args) =>
  execFileSync(
    process.execPath,
    [join(root, '../skills/uxmate/scripts/uxmate.mjs'), ...args, '--dir', dir],
    { stdio: 'inherit' },
  );
cli('setup-ios');
cli('init', '--ios', '--app', join(root, 'build/Tidy.app'), '--bundle', 'org.uxmate.sample.tidy');
const file = (name) => join(dir, '.uxmate', name + '.json');
const read = (name) => JSON.parse(readFileSync(file(name)));
const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2));
const config = read('config');
config.ios.resetStrategy = 'fixture';
config.ios.fixtureArguments = ['--reset'];
write('config', config);
cli('confirm-backend');

const target = (accessibilityIdentifier, name) => ({ accessibilityIdentifier, name });
const click = (id) => ({ type: 'click', ...target(id) });
const fill = (id, value) => ({ type: 'fill', value, ...target(id) });
const steps = [
  ['open', { type: 'launch' }, target('task.1', 'Pick up coffee')],
  ['add', click('tasks.add'), target('create.0')],
  ['next', click('create.0'), target('create.title')],
  ['title', fill('create.title', 'Pack lunch'), target('create.1')],
  ['notes', click('create.1'), target('create.notes')],
  ['enter', fill('create.notes', 'Sandwich'), target('create.2')],
  ['preview', click('create.2'), target('create.3')],
  ['confirm', click('create.3'), target('create.4')],
  ['save', click('create.4'), target('task.3', 'Pack lunch')],
  ['relaunch', { type: 'launch' }, target('task.3', 'Pack lunch')],
  ['detail', click('task.1'), target('detail.title', 'Pick up coffee')],
  ['edit', click('detail.edit'), target('edit.title')],
  ['change', fill('edit.title', 'Make tea'), target('edit.save')],
  ['saved', click('edit.save'), target('detail.title', 'Make tea')],
  ['back', { type: 'back' }, target('task.1')],
  ['reopened', click('task.1'), target('detail.title', 'Pick up coffee')],
].map(([id, action, expect], i, list) => ({
  id,
  label: id,
  action,
  expect,
  friction: [],
  next: list[i + 1] ? [{ to: list[i + 1][0], label: 'Continue' }] : [],
}));
write('workflows', {
  workflows: [
    {
      id: 'tidy',
      title: 'Create and edit a task',
      persona: 'Planner',
      goal: 'Reproduce the lost edit',
      score: 5,
      confidence: 'high',
      evidence: [],
      dissent: [],
      steps,
    },
  ],
});
cli('walk', 'tidy', '--approve-actions');
for (const step of read('workflows').workflows[0].steps) {
  assert.match(step.url, /^screen:\/\//);
  assert.equal(step.phone, undefined);
  assert.ok(statSync(join(dir, '.uxmate', step.screenshot)).size > 1000);
  if (step.action.type !== 'launch') assert.equal(step.action.box.length, 4);
}
console.log('Verified create, persisted task, lost edit, screenshots and action boxes');

// The same trip as a check: the title typed before saving must still be there after opening the task again.
const saves = [
  ['open', { type: 'launch' }, target('task.1', 'Pick up coffee')],
  ['detail', click('task.1'), target('detail.title', 'Pick up coffee')],
  ['edit', click('detail.edit'), target('edit.title')],
  ['change', fill('edit.title', 'Coffee for the team'), target('edit.save')],
  ['saved', click('edit.save'), [target('detail.title', 'Coffee for the team'), { ...target('edit.save'), absent: true }]],
  ['back', { type: 'back' }, target('task.1')],
  ['reopened', click('task.1'), target('detail.title', 'Coffee for the team')],
  ['relaunch', { type: 'launch' }, target('task.1', 'Coffee for the team')],
].map(([id, action, expect], i, list) => ({
  id, label: id, action, expect, friction: [], next: list[i + 1] ? [{ to: list[i + 1][0], label: 'Continue' }] : [],
}));
write('workflows', { workflows: [{ ...read('workflows').workflows[0], id: 'saves', title: 'Edit a task', goal: 'Rename a task', steps: saves }] });
assert.throws(() => cli('walk', 'saves', '--approve-actions'), 'the planted bug fails the walk');
const at = (id) => read('workflows').workflows[0].steps.find((s) => s.id === id);
assert.deepEqual(at('saved').checked, [{ passed: true }, { passed: true }]);
assert.deepEqual(at('reopened').checked, [{ passed: false, saw: 'It said "Pick up coffee"' }]);
assert.ok(statSync(join(dir, '.uxmate', at('reopened').screenshot)).size > 1000);
assert.match(at('relaunch').missed, /earlier check failed/);

execFileSync(join(root, 'build.sh'), ['--fixed'], { stdio: 'inherit' });
cli('confirm-backend');
cli('walk', 'saves', '--approve-actions');
for (const step of read('workflows').workflows[0].steps) assert.ok(step.checked.every((c) => c.passed), step.id);
console.log('Verified that the lost edit fails its check with evidence, and passes on the fixed build');

// A tester works in a copy, so extra steps never change the workflows the person approved.
const copy = mkdtempSync(join(tmpdir(), 'uxmate-tester-'));
mkdirSync(join(copy, '.uxmate'));
cpSync(file('config'), join(copy, '.uxmate/config.json'));
const { workflows: [approved] } = read('workflows');
const before = readFileSync(file('workflows'), 'utf8');
writeFileSync(join(copy, '.uxmate/workflows.json'), JSON.stringify({ workflows: [{ ...approved, id: 'try', steps: [{ ...steps[0], next: [] }] }] }));
execFileSync(process.execPath, [join(root, '../skills/uxmate/scripts/uxmate.mjs'), 'walk', 'try', '--approve-actions', '--dir', copy], { stdio: 'inherit' });
assert.equal(readFileSync(file('workflows'), 'utf8'), before);
rmSync(copy, { recursive: true });
console.log('Verified that a tester can walk extra steps in a copy');
