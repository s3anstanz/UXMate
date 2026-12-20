// Run the public CLI against only the offline Tidy sample, in a fresh test project.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('.', import.meta.url));
execFileSync(join(root, 'build.sh'), { stdio: 'inherit' });
const dir = mkdtempSync(join(root, 'build/explore-'));
console.log(dir);
const cli = (...args) =>
  execFileSync(
    process.execPath,
    [join(root, '../skills/uxmate/scripts/uxmate.mjs'), ...args, '--dir', dir],
    { stdio: 'inherit' },
  );
cli('init', '--ios', '--app', join(root, 'build/Tidy.app'), '--bundle', 'org.uxmate.sample.tidy');
const file = (name) => join(dir, '.uxmate', name + '.json');
const read = (name) => JSON.parse(readFileSync(file(name)));
const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2));
const config = read('config');
config.ios.resetStrategy = 'fixture';
config.ios.fixtureArguments = ['--reset', '--explore'];
config.ios.navigation = [
  { role: 'tab', name: 'Calendar' },
  { role: 'tab', name: 'Settings' },
  { accessibilityIdentifier: 'task.1' },
  { accessibilityIdentifier: 'task.2' },
  { accessibilityIdentifier: 'settings.about' },
];
write('config', config);
cli('confirm-backend');
cli('crawl');
const { pages, skipped, limitHit } = read('exploration');
assert.equal(limitHit, false);
assert.deepEqual(pages.map((p) => p.title).sort(), [
  'About Tidy',
  'Calendar',
  'Settings',
  'Task',
  'Tasks',
]);
assert.equal(pages.find((p) => p.title === 'Task').alternatePaths.length, 1);
assert.ok(
  skipped.some((s) => s.control?.accessibilityIdentifier === 'tasks.delete' && /Risky/.test(s.reason)),
);
assert.ok(
  skipped.some((s) => s.control?.accessibilityIdentifier === 'tasks.add' && /Unlabeled/.test(s.reason)),
);
const { workflows } = read('proposals/ios');
const about = workflows.find((w) => w.title === 'Open About Tidy');
assert.ok(about.steps.some((s) => s.action.type === 'swipe'));
assert.ok(
  workflows.every((w) =>
    w.steps.every((s) => !['tasks.delete', 'tasks.add'].includes(s.action.accessibilityIdentifier)),
  ),
);
write('workflows', { workflows: [about] });
cli('walk', about.id, '--approve-actions');
for (const step of read('workflows').workflows[0].steps) {
  assert.equal(step.url, step.expectedScreen);
  assert.ok(statSync(join(dir, '.uxmate', step.screenshot)).size > 1000);
}
console.log('Verified five screens, deduplication, safe skips and offscreen proposal replay');
