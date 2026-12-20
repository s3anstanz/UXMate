import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFileSync } from 'node:fs';

export function controls(node) {
  const { name, label, type, rect, rawIdentifier: identifier } = node;
  const visible = node.isVisible === '1';
  return [{ name, label, type, visible, rect, identifier }, ...(node.children ?? []).flatMap(controls)];
}

export async function probe({ call, mobile, source, save, output, bundleId }) {
  const find = (value) => call('/elements', { using: '-ios predicate string', value });
  const byName = (name) =>
    ['Calendar', 'Settings'].includes(name)
      ? "type == 'XCUIElementTypeButton' AND label == '" + name + "' AND visible == 1"
      : "name == '" + name + "' AND visible == 1";
  async function element(name) {
    const start = Date.now();
    do {
      const matches =
        name === 'Back'
          ? await call('/elements', {
              using: '-ios class chain',
              value: '**/XCUIElementTypeNavigationBar/**/XCUIElementTypeButton',
            })
          : await find(byName(name));
      if (matches.length) {
        assert.equal(matches.length, 1, 'Ambiguous target: ' + name);
        return '/element/' + matches[0]['element-6066-11e4-a52e-4f735466cecf'];
      }
      await sleep(200);
    } while (Date.now() - start < 8000);
    throw Error('Missing target: ' + name);
  }
  async function tap(name) {
    const target = await element(name);
    // WDA exposes sheets before the presentation animation finishes.
    await sleep(650);
    await call(target + '/click', {});
    await sleep(550);
  }
  const label = async (name) => call((await element(name)) + '/attribute/label');
  async function fill(name, text) {
    const field = await element(name);
    await call(field + '/click', {});
    await sleep(550);
    await call(field + '/clear', {});
    await call(field + '/value', { text });
    assert.equal(await call(field + '/attribute/value'), text);
  }
  async function capture(name) {
    const active = await mobile('activeAppInfo');
    assert.equal(active.bundleId, bundleId);
    await sleep(400);
    const tree = controls(await source());
    save(name, tree);
    writeFileSync(output + '/' + name + '.png', Buffer.from(await call('/screenshot'), 'base64'));
    return tree;
  }
  async function launch(args) {
    await mobile('terminateApp', { bundleId });
    await mobile('launchApp', { bundleId, arguments: args });
    await element('task.1');
  }
  const report = { runs: [], logTypes: await call('/se/log/types') };
  const initial = await capture('tasks');
  const add = initial.find((c) => c.name === 'tasks.add');
  assert.ok(add && !add.label, 'Expected an unlabeled Add button');
  await tap('Calendar');
  await element('calendar.edit.1');
  const calendar = await capture('calendar');
  assert.equal(calendar.filter((c) => c.visible && c.type === 'Button' && c.label === 'Edit').length, 2);
  await tap('Settings');
  await element('tasks.delete');
  await capture('settings');
  await tap('sample.alert');
  report.alert = await mobile('alert', { action: 'getButtons' });
  assert.deepEqual(report.alert, ['Close']);
  await mobile('alert', { action: 'dismiss', buttonLabel: 'Close' });
  for (let i = 1; i <= 3; i++) {
    const start = Date.now();
    await launch(['--reset']);
    assert.equal((await find(byName('task.3'))).length, 0);
    const resetMs = Date.now() - start;
    await tap('tasks.add');
    await tap('create.0');
    await fill('create.title', 'Buy apples');
    if (i === 1) await capture('keyboard');
    await tap('create.1');
    await fill('create.notes', 'Six');
    await tap('create.2');
    await tap('create.3');
    await tap('create.4');
    await element('task.3');
    await launch([]);
    assert.match(await label('task.3'), /Buy apples/);
    await tap('task.1');
    const before = await label('detail.title');
    assert.equal(before, 'Pick up coffee');
    await tap('detail.edit');
    const expected = 'Buy tea';
    await fill('edit.title', expected);
    if (i === 1) await capture('sheet');
    await tap('edit.save');
    await sleep(500);
    const preview = await label('detail.title');
    assert.equal(preview, expected);
    await capture('saved-' + i);
    await tap('Back');
    await tap('task.1');
    const reopened = await label('detail.title');
    await capture('reopened-' + i);
    assert.equal(reopened, before);
    assert.notEqual(reopened, expected);
    report.runs.push({ resetMs, totalMs: Date.now() - start, before, expected, preview, reopened });
    save('results', report);
    console.log('Verified create and lost edit', i);
  }
  if (report.logTypes.includes('syslog')) {
    const logs = await call('/se/log', { type: 'syslog' }).catch(() => null);
    report.sampleLogCount = logs?.filter((entry) => entry.message.includes('Tidy')).length ?? null;
  }
  save('results', report);
}
