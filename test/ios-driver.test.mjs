import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { controls, iosDriver, openIos } from '../skills/uxmate/scripts/lib/drivers/ios.mjs';
import { sessionApi, transport } from '../skills/uxmate/scripts/lib/drivers/appium.mjs';
import { bundleDigest } from '../skills/uxmate/scripts/lib/drivers/ios-build.mjs';
import { readState, writeState, workflowHash } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { tempDir, tempProject, flow, step, PNG } from './helpers.mjs';

const fixture = () =>
  JSON.parse(readFileSync(new URL('../sample-ios/fixtures/tasks.json', import.meta.url)));
const config = {
  platform: 'ios',
  ios: { bundleId: 'test.tidy', appPath: 'Tidy.app', device: 'iPhone 16', testBackendConfirmed: false },
};
const add = { type: 'click', accessibilityIdentifier: 'tasks.add' };
const active = { bundleId: config.ios.bundleId };
const key = 'element-6066-11e4-a52e-4f735466cecf';

test('native labels, tab roles, visibility and point frames come from the real source', () => {
  const tree = controls(fixture());
  const plus = tree.find((c) => c.accessibilityIdentifier === 'tasks.add');
  assert.equal(plus.name, '');
  assert.deepEqual(plus.frame, [341, 63, 28, 36]);
  assert.ok(tree.some((c) => c.role === 'tab' && c.name === 'Calendar'));
});

test('unconfirmed and boolean-only builds fail before Appium starts', async () => {
  for (const testBackendConfirmed of [true, false])
    await assert.rejects(
      openIos('.', { ios: { ...config.ios, testBackendConfirmed } }),
      /confirm-backend/,
    );
  const dir = tempDir();
  writeFileSync(join(dir, 'binary'), 'one');
  const digest = bundleDigest(dir);
  writeFileSync(join(dir, 'binary'), 'two');
  assert.notEqual(bundleDigest(dir), digest);
});

test('real HTTP driver returns a normalized action box and never retries a tap', async (t) => {
  const calls = [];
  const server = createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const body = data && JSON.parse(data);
    const path = req.url.slice('/session/test'.length);
    calls.push(path);
    const values = {
      '/execute/sync': body.script === 'mobile: source' ? JSON.stringify(fixture()) : active,
      '/elements': [{ 'element-6066-11e4-a52e-4f735466cecf': 'plus' }],
      '/element/plus/attribute/label': null,
      '/element/plus/enabled': true,
      '/element/plus/click': null,
      '/screenshot': PNG.toString('base64'),
      '/se/log': [],
    };
    res.end(JSON.stringify({ value: values[path] }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const api = sessionApi(transport('http://127.0.0.1:' + server.address().port), 'test');
  const driver = iosDriver(api, config, { approveActions: true });
  await driver.start();
  const { box } = await driver.act(add);
  assert.deepEqual(box, [341 / 393, 63 / 852, 28 / 393, 36 / 852]);
  await driver.settle({ name: 'Calendar', role: 'tab' });
  const file = join(tempDir(), 'shot.png');
  await driver.screenshot(file);
  assert.deepEqual(readFileSync(file), PNG);
  assert.match(driver.location(), /^screen:\/\//);
  assert.equal(calls.filter((p) => p.endsWith('/click')).length, 1);
});

test('unreviewed, risky, ambiguous and out-of-app actions never tap', async () => {
  const root = fixture();
  const api = {
    source: async () => root,
    mobile: async () => active,
    call: async () => assert.fail('Unexpected action'),
  };
  await assert.rejects(iosDriver(api, config).act(add), /approve-actions/);
  const driver = iosDriver(api, config, { approveActions: true });
  root.children[0].label = 'Delete everything';
  await assert.rejects(driver.act(add), /risky/);
  root.children.push(root.children[0]);
  await assert.rejects(driver.act(add), /Ambiguous/);
  api.mobile = async () => ({ bundleId: 'other' });
  await assert.rejects(iosDriver(api, config, { approveActions: true }).act(add), /left the target/);
});

test('secure screens do not request or save screenshots', async () => {
  const root = fixture();
  root.children[0].type = 'SecureTextField';
  const driver = iosDriver(
    {
      source: async () => root,
      mobile: async () => active,
      call: async (path) => {
        assert.equal(path, '/se/log');
        return [];
      },
    },
    config,
  );
  await driver.start();
  const file = join(tempDir(), 'shot.png');
  assert.equal(await driver.screenshot(file), false);
  assert.equal(existsSync(file), false);
});

test('native walk launches once before login, clips off web passes and stops on missed destination', async () => {
  const dir = tempProject(undefined, { ...config, login: [{ type: 'click', name: 'Login' }] });
  const steps = [
    step('open', [['add', 'next']], { action: { type: 'launch' }, phoneFirst: [add] }),
    step('add', [['after', 'next']], { action: add, expect: { name: 'New task' } }),
    step('after'),
  ];
  const workflows = [flow('w', { steps })];
  writeState(dir, 'workflows', { workflows });
  const events = [];
  const open = async () => ({
    start: async () => events.push('start'),
    act: async (a) => {
      events.push(a.name ?? a.type);
      return { ms: 4 };
    },
    logs: () => ({}),
    location: () => 'screen://home',
    tree: async () => [],
    size: async () => ({ width: 390, height: 840 }),
    screenshot: async () => false,
    settle: async (locator) => {
      if (locator) throw Error('Wrong destination');
    },
    close: async () => events.push('close'),
  });
  await assert.rejects(walk(dir, 'w', { open }), /approve-actions/);
  const result = await walk(dir, 'w', { open, approveActions: true });
  assert.deepEqual(events, ['start', 'Login', 'click', 'close']);
  assert.equal(result.phone, undefined);
  assert.match(result.steps[1].error, /Wrong destination/);
  assert.match(result.steps[2].error, /Not reached/);
  const saved = readState(dir, 'workflows').workflows;
  assert.equal(saved[0].steps[0].captureOmitted, 'Sensitive input');
  assert.equal(workflowHash(saved), workflowHash(workflows));
});

test('different native screens stay distinct on the board and cannot match the web root', async () => {
  const { shapeOf } = await import('../skills/uxmate/scripts/lib/crawl.mjs');
  const { coverage } = await import('../skills/uxmate/scripts/lib/coverage.mjs');
  assert.notEqual(shapeOf('screen://tasks'), shapeOf('screen://edit'));
  const result = coverage(
    {
      items: [
        { id: 'home', path: '/' },
        { id: 'edit', path: 'screen://edit' },
      ],
    },
    { pages: [], marks: [], skipped: [] },
    ['screen://edit', 'screen://tasks'],
  );
  assert.deepEqual(
    result.reached.map((r) => r.id),
    ['edit'],
  );
  assert.deepEqual(result.undocumented, ['screen://tasks']);
});

test(
  'build confirmation is bound to contents and fixture arguments',
  { skip: process.platform !== 'darwin' },
  async () => {
    const { mkdirSync } = await import('node:fs');
    const { inspectBuild, confirmBackend, verifiedBuild } = await import(
      '../skills/uxmate/scripts/lib/drivers/ios-build.mjs'
    );
    const dir = tempProject(undefined, config);
    const app = join(dir, 'Tidy.app');
    mkdirSync(app);
    const plist = (platform) =>
      writeFileSync(
        join(app, 'Info.plist'),
        JSON.stringify({ CFBundleIdentifier: 'test.tidy', CFBundleSupportedPlatforms: [platform] }),
      );
    plist('iPhoneOS');
    assert.throws(() => inspectBuild(dir, config.ios), /simulator/);
    plist('iPhoneSimulator');
    assert.throws(() => inspectBuild(dir, { ...config.ios, bundleId: 'no' }), /Bundle identifier/);
    confirmBackend(dir);
    const { ios } = readState(dir, 'config');
    assert.equal(verifiedBuild(dir, ios).bundleId, 'test.tidy');
    assert.throws(() => verifiedBuild(dir, { ...ios, fixtureArguments: ['--reset'] }), /build changed/);
    writeFileSync(join(app, 'payload'), 'new');
    assert.throws(() => verifiedBuild(dir, ios), /build changed/);
  },
);

test('a web walk rejects native-only actions before opening the browser', async () => {
  const dir = tempProject();
  writeState(dir, 'workflows', {
    workflows: [flow('w', { steps: [step('open', [], { action: { type: 'back' } })] })],
  });
  await assert.rejects(walk(dir, 'w'), /iOS project/);
});

test('camelCase identifiers on unlabeled controls are checked for risky words', async () => {
  const root = fixture();
  root.children[0].rawIdentifier = 'deleteAccount';
  const api = {
    source: async () => root,
    mobile: async () => active,
    call: async () => assert.fail('Unexpected action'),
  };
  const driver = iosDriver(api, config, { approveActions: true });
  await assert.rejects(
    driver.act({ type: 'click', accessibilityIdentifier: 'deleteAccount' }),
    /risky/,
  );
});

test('a container locator picks the live element at the chosen frame', async () => {
  const root = fixture();
  const open = (id, y) => ({
    type: 'Other',
    rawIdentifier: id,
    rect: { x: 0, y, width: 393, height: 50 },
    isVisible: '1',
    children: [
      { type: 'Button', label: 'Open', rect: { x: 300, y: y + 5, width: 60, height: 40 }, isVisible: '1' },
    ],
  });
  root.children.push(open('toolbar', 400), open('footer', 500));
  const clicked = [];
  const api = {
    source: async () => root,
    mobile: async () => active,
    call: async (path) => {
      if (path === '/elements') return [{ [key]: 'one' }, { [key]: 'two' }];
      if (path.endsWith('/rect'))
        return { x: 300, y: path.includes('one') ? 405 : 505, width: 60, height: 40 };
      if (path.endsWith('/attribute/label')) return 'Open';
      if (path.endsWith('/enabled')) return true;
      if (path.endsWith('/click')) return void clicked.push(path);
      assert.fail('Unexpected call ' + path);
    },
  };
  const driver = iosDriver(api, config, { approveActions: true });
  await driver.act({ type: 'click', name: 'Open', container: 'footer' });
  assert.deepEqual(clicked, ['/element/two/click']);
});
