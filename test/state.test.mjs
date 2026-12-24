import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initProject, readState, writeState, validate } from '../skills/uxmate/scripts/lib/state.mjs';
import { isAllowed, isRiskyLink } from '../skills/uxmate/scripts/lib/safety.mjs';
import { tempDir, tempProject } from './helpers.mjs';

test('init writes defaults and ignores everything but memory, once', () => {
  const dir = tempDir();
  writeFileSync(join(dir, '.gitignore'), 'node_modules');
  initProject(dir, { baseUrl: 'http://localhost:3000' });
  initProject(dir, { baseUrl: 'http://localhost:3000' });
  const c = readState(dir, 'config');
  assert.equal(c.platform, 'web');
  assert.equal(c.allowDestructive, false);
  assert.deepEqual([c.maxPages, c.maxPerRoute, c.maxWorkflows], [100, 3, 20]);
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules\n.uxmate/*\n!.uxmate/memory.json\n');
});

test('init keeps settings the user already changed', () => {
  const dir = tempProject();
  writeState(dir, 'config', { ...readState(dir, 'config'), maxPages: 7 });
  initProject(dir, { baseUrl: 'http://localhost:4000' });
  assert.equal(readState(dir, 'config').maxPages, 7);
  assert.equal(readState(dir, 'config').baseUrl, 'http://localhost:4000');
});

test('validation names the missing field and write refuses it', () => {
  const finding = { id: 'f1', assignmentId: 'a1', kind: 'bug', title: 't', severity: 'high', expected: 'x', actual: 'y', evidence: [], foundBy: 'qa-1' };
  assert.ok(validate('findings/f1', finding).some(p => p.includes('steps')));
  assert.throws(() => writeState(tempProject(), 'findings/f1', finding), /steps/);
});

test('workflow links must point at real steps', () => {
  const wf = { id: 'w', title: 't', persona: 'p', goal: 'g', score: 5, confidence: 'high', evidence: [], dissent: [],
    steps: [{ id: 's1', label: 'one', friction: [], next: [{ to: 'nope', label: 'go' }] }] };
  assert.ok(validate('workflows', { workflows: [wf] }).some(p => p.includes('nope')));
  assert.ok(validate('workflows', { workflows: [{ ...wf, id: '../x', steps: [] }] }).some(p => p.includes('id')));
});

test('an action that could not run is caught before the walk', () => {
  const problems = action => validate('workflows', { workflows: [{ id: 'w', title: 't', persona: 'p', goal: 'g', score: 5, confidence: 'high', evidence: [], dissent: [], steps: [{ id: 's1', label: 'one', action, friction: [], next: [] }] }] });
  assert.match(problems({ type: 'press', key: 'Enter' }).join(), /"press" needs a value/);
  assert.match(problems({ type: 'press', key: 'Enter' }).join(), /"key" is not used/);
  assert.match(problems({ type: 'fill', name: 'Title' }).join(), /"fill" needs a value/);
  assert.match(problems({ type: 'click' }).join(), /"click" needs a name/);
  for (const ok of [{ type: 'goto', url: '/' }, { type: 'press', value: 'Enter' }, { type: 'fill', role: 'textbox', name: '', value: '' }, { type: 'click', role: 'button', name: '' }, { type: 'swipe', value: 'down' }]) assert.deepEqual(problems(ok), [], JSON.stringify(ok));
});

test('state names cannot escape the state folder', () => {
  assert.throws(() => readState(tempProject(), '../config'), /Invalid state name/);
});

test('missing and malformed state give plain errors', () => {
  const dir = tempProject();
  assert.throws(() => readState(dir, 'workflows'), /workflows\.json does not exist/);
  writeFileSync(join(dir, '.uxmate', 'workflows.json'), '{oops');
  assert.throws(() => readState(dir, 'workflows'), /not valid JSON/);
});

test('only listed hosts are allowed', () => {
  const c = { allowedHosts: ['staging.acme.com'] };
  for (const u of ['http://localhost:3000', 'http://127.0.0.1/x', 'http://[::1]:80/', 'https://staging.acme.com/a']) assert.ok(isAllowed(u, c), u);
  for (const u of ['https://example.com', 'http://localhost.evil.com', 'http://localhost@evil.com', 'file:///etc/passwd', 'javascript:alert(1)', 'nonsense']) assert.ok(!isAllowed(u, c), u);
});

test('risky links are recognised without flagging ordinary ones', () => {
  for (const [u, t] of [['/logout', ''], ['/items/3/delete', ''], ['/x', 'Cancel subscription'], ['/x', 'Sign out'], ['/x', 'Pay now']]) assert.ok(isRiskyLink(u, t), u + t);
  for (const [u, t] of [['/settings', 'Settings'], ['/payments', 'Payments'], ['/x', 'Cancel'], ['/reset-password', 'Forgot password?'], ['/removed-items', 'History']]) assert.ok(!isRiskyLink(u, t), u + t);
});

test('a comment can belong to phones only, and nothing else', () => {
  const at = (more, f = {}) => ({ workflows: [{ id: 'w', title: 'W', persona: 'p', goal: 'g', score: 1, confidence: 'low', evidence: [], dissent: [], steps: [{ id: 's', label: 'S', next: [], friction: [{ problem: 'p', why: 'w', severity: 'low', ...f }], ...more }] }] });
  assert.deepEqual(validate('workflows', at({ phoneFirst: [{ type: 'click', name: 'Menu' }] }, { only: 'phone' })), []);
  assert.match(validate('workflows', at({}, { only: 'watch' })).join(), /only must be one of: phone, desktop/);
  assert.match(validate('workflows', at({ phoneFirst: [{ type: 'click' }] })).join(), /needs a name/);
  for (const place of [{ accessibilityIdentifier: 'tasks.add' }, { role: 'textbox', name: '' }]) assert.deepEqual(validate('workflows', at({}, { at: place })), []);
  assert.match(validate('workflows', at({}, { at: { role: 'button' } })).join(), /at needs a name or an accessibilityIdentifier/);
});

test('expected outcomes and waits name what to look for', () => {
  const at = (more, action) => validate('workflows', { workflows: [{ id: 'w', title: 't', persona: 'p', goal: 'g', score: 1, confidence: 'low', evidence: [], dissent: [],
    steps: [{ id: 's', label: 'l', friction: [], next: [], ...(action ? { action } : {}), ...more }] }] });
  assert.deepEqual(at({ expect: [{ name: 'Saved' }, { url: '/tasks/' }, { role: 'button', name: 'Delete', absent: true }] }), []);
  assert.match(at({ expect: [{ role: 'heading' }] }).join(), /needs a name or a url/);
  assert.match(at({ expect: [{ name: 'a', url: '/b' }] }).join(), /not both/);
  assert.match(at({ expect: [{ text: 'Saved' }] }).join(), /"text" is not used/);
  assert.deepEqual(at({ expect: { accessibilityIdentifier: 'detail.title', name: 'Pick up coffee' } }), [], 'one outcome on its own, as iOS steps give it');
  assert.match(at({ expect: { accessibilityIdentifier: 'x', url: '/y' } }).join(), /not both/);
  assert.deepEqual(at({}, { type: 'wait', name: 'Done' }), []);
  assert.match(at({}, { type: 'wait' }).join(), /"wait" needs a name or a url/);
});
