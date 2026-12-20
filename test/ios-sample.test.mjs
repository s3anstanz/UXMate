import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { controls } from '../sample-ios/probe.mjs';

const snapshot = JSON.parse(readFileSync(new URL('../sample-ios/fixtures/tasks.json', import.meta.url)));

test('Tidy keeps Appium identifiers separate from spoken labels', () => {
  const items = controls(snapshot);
  const add = items.find((c) => c.identifier === 'tasks.add');
  assert.equal(add.name, 'tasks.add');
  assert.equal(add.label, null);
  assert.equal(add.visible, true);
  assert.equal(items.find((c) => c.identifier === 'task.1').label, 'Pick up coffee');
});

test('Tidy decodes nested tab buttons and string visibility flags', () => {
  const items = controls(snapshot);
  assert.ok(items.some((c) => c.type === 'TabBar'));
  assert.ok(items.some((c) => c.type === 'Button' && c.label === 'Calendar'));
  assert.equal(controls({ isVisible: '0' })[0].visible, false);
});

test('two simulator snapshots expose Calendar under different names but the same label', () => {
  const tabs = JSON.parse(readFileSync(new URL('../sample-ios/fixtures/tabs.json', import.meta.url)));
  for (const tree of [controls(snapshot), tabs]) {
    const calendar = tree.filter((c) => c.type === 'Button' && c.label === 'Calendar' && c.visible);
    assert.equal(calendar.length, 1);
  }
  assert.notEqual(
    tabs.find((c) => c.label === 'Calendar').name,
    controls(snapshot).find((c) => c.label === 'Calendar').name,
  );
});
