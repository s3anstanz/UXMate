// Check that a sign-in made once by hand is still there on every path, with pictures, and is deleted afterwards.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('.', import.meta.url)), app = 'org.uxmate.sample.tidy';
execFileSync(join(root, 'build.sh'), { stdio: 'inherit' });
const dir = mkdtempSync(join(root, 'build/signin-'));
const run = (...args) => {
  const r = spawnSync(process.execPath, [join(root, '../skills/uxmate/scripts/uxmate.mjs'), ...args, '--dir', dir], { encoding: 'utf8' });
  console.log(`uxmate ${args.join(' ')}\n${r.stdout}${r.stderr}`);
  return r;
};
const file = (name) => join(dir, '.uxmate', name + '.json');
const read = (name) => JSON.parse(readFileSync(file(name)));
const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2));
const simulators = () => execFileSync('xcrun', ['simctl', 'list', 'devices'], { encoding: 'utf8' });

run('init', '--ios', '--app', join(root, 'build/Tidy.app'), '--bundle', app);
const config = read('config');
config.ios.resetStrategy = 'fixture';
config.ios.fixtureArguments = ['--sign-in'];
write('config', config);
assert.equal(run('confirm-backend').status, 0);

const target = (accessibilityIdentifier) => ({ accessibilityIdentifier });
const flow = (id, more) => ({ id, title: id, persona: 'Planner', goal: id, score: 5, confidence: 'high', evidence: [], dissent: [], ...more });
write('workflows', { workflows: [
  flow('inside', { steps: [
    { id: 'open', label: 'Open', action: { type: 'launch' }, expect: target('task.1'), friction: [], next: [{ to: 'first', label: 'First' }, { to: 'second', label: 'Second' }] },
    { id: 'first', label: 'First task', action: { type: 'click', ...target('task.1') }, expect: target('detail.title'), friction: [], next: [] },
    { id: 'second', label: 'Second task', action: { type: 'click', ...target('task.2') }, expect: target('detail.title'), friction: [], next: [] },
  ] }),
  flow('outside', { skipLogin: true, steps: [{ id: 'open', label: 'Open', action: { type: 'launch' }, expect: target('signin.password'), friction: [], next: [] }] }),
] });

try {
  // It waits 90 seconds for the person, then says how to go on.
  const waiting = run('login');
  assert.equal(waiting.status, 1);
  assert.match(waiting.stderr, /login --done/);
  const { phone } = read('signin');
  // Stands in for the person: writes what Tidy saves when they press Sign in.
  execFileSync('xcrun', ['simctl', 'terminate', phone, app]);
  execFileSync('xcrun', ['simctl', 'spawn', phone, 'defaults', 'write', join(execFileSync('xcrun', ['simctl', 'get_app_container', phone, app, 'data'], { encoding: 'utf8' }).trim(), 'Library/Preferences', app), 'signedIn', '-bool', 'YES']);
  await sleep(2000);
  assert.equal(run('login', '--done').status, 0);
  for (const id of ['inside', 'outside']) assert.equal(run('walk', id, '--approve-actions').status, 0, id);
  const [inside, outside] = read('workflows').workflows;
  for (const step of inside.steps) assert.ok(statSync(join(dir, '.uxmate', step.screenshot)).size > 1000, step.id);
  assert.ok(outside.steps[0].checked.every((c) => c.passed));
  assert.ok(simulators().includes(phone));
  run('init', '--ios', '--app', join(root, 'build/Tidy.app'), '--bundle', app); // a new audit forgets the sign-in
  for (let n = 0; n < 60 && simulators().includes(phone); n++) await sleep(1000);
  assert.ok(!simulators().includes(phone));
  console.log('Verified that one sign-in serves every path with pictures, that a workflow can start signed out, and that the simulator is deleted');
} finally {
  // Whatever failed, leave no signed-in simulator behind.
  run('init', '--ios', '--app', join(root, 'build/Tidy.app'), '--bundle', app);
}
