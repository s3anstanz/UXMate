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
  assert.deepEqual(await driver.check({ name: 'Calendar', role: 'tab' }), { passed: true });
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
    settle: async () => {},
    check: async () => ({ passed: false, saw: 'It was not on the screen' }),
    close: async () => events.push('close'),
  });
  await assert.rejects(walk(dir, 'w', { open }), /approve-actions/);
  const result = await walk(dir, 'w', { open, approveActions: true });
  assert.deepEqual(events, ['start', 'Login', 'click', 'close']);
  assert.equal(result.phone, undefined);
  assert.deepEqual(result.steps[1].checked, [{ passed: false, saw: 'It was not on the screen' }]);
  assert.match(result.steps[2].error, /Not reached: an earlier check failed/);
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

test('a simulator that takes too long says so in plain words', async (t) => {
  const server = createServer(() => {});
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const request = transport('http://127.0.0.1:' + server.address().port);
  await assert.rejects(request('/source', undefined, 'GET', 50), /^Error: The simulator took longer than .* seconds to answer\. This Mac may be busy/);
  await assert.rejects(transport('http://127.0.0.1:1')('/source'), /fetch failed/);
});

/** A list and a task that always opens with its old title, as in an app that loses an edit. */
function losesEdits() {
  const at = (type, y, more) => ({ type, rect: { x: 10, y, width: 200, height: 40 }, isVisible: '1', ...more });
  let open = false;
  return {
    close: async () => {},
    source: async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, isVisible: '1',
      children: open
        ? [at('StaticText', 100, { rawIdentifier: 'detail.title', label: 'Pick up coffee' }), at('Switch', 200, { rawIdentifier: 'remind', label: 'Remind me', value: '1' })]
        : [at('Button', 100, { rawIdentifier: 'task.1', label: 'Pick up coffee' })] }),
    mobile: async () => active,
    call: async (path) => {
      if (path === '/elements') return [{ [key]: 'task' }];
      if (path === '/screenshot') return PNG.toString('base64');
      if (path === '/se/log') return [];
      if (path.endsWith('/enabled')) return true;
      if (path.endsWith('/attribute/label')) return 'Pick up coffee';
      if (path.endsWith('/click')) open = true;
    },
  };
}
const patience = 1200;

test('a failed check keeps the picture and what the screen said, and stops the path', async () => {
  const dir = tempProject(undefined, config);
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [
    step('open', [['reopen', 'next']], { action: { type: 'launch' } }),
    step('reopen', [['later', 'next']], { action: { type: 'click', accessibilityIdentifier: 'task.1' }, expect: { accessibilityIdentifier: 'detail.title', name: 'Coffee for the team' } }),
    step('later', [], { action: { type: 'click', accessibilityIdentifier: 'remind' } }),
  ] })] });
  const open = async (d, c, options) => iosDriver(losesEdits(), c, { ...options, patience });
  const { outcomes } = await walk(dir, 'w', { open, approveActions: true });
  const [, reopen, later] = readState(dir, 'workflows').workflows[0].steps;
  assert.deepEqual(readFileSync(join(dir, '.uxmate', reopen.screenshot)), PNG);
  assert.deepEqual(reopen.checked, [{ passed: false, saw: 'It said "Pick up coffee"' }]);
  assert.equal(reopen.missed, undefined);
  assert.equal(later.missed, 'Not reached, because an earlier check failed.');
  assert.deepEqual(outcomes.desktop, { total: 1, passed: 0, failed: [{ step: 'reopen', expect: '"Coffee for the team" shows', saw: 'It said "Pick up coffee"' }] });
});

test('a shared step that fails its check on a later path is reported, with the picture of the failure', async () => {
  const dir = tempProject(undefined, config);
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [
    step('open', [['one', 'first'], ['two', 'second']], { action: { type: 'launch' }, expect: { name: 'Tasks' } }),
    step('one', [], { action: add }),
    step('two', [], { action: add }),
  ] })] });
  let path = 0;
  const failure = Buffer.from('the failure');
  const open = async () => {
    const second = ++path === 2;
    return {
      start: async () => {}, close: async () => {}, settle: async () => {}, act: async () => ({ ms: 4 }),
      logs: () => ({}), location: () => 'screen://home', tree: async () => [], size: async () => ({ width: 390, height: 840 }),
      screenshot: async file => writeFileSync(file, second ? failure : PNG),
      check: async () => second ? { passed: false, saw: 'It was not on the screen' } : { passed: true },
    };
  };
  const { outcomes } = await walk(dir, 'w', { open, approveActions: true });
  const [shared, one, two] = readState(dir, 'workflows').workflows[0].steps;
  assert.deepEqual(shared.checked, [{ passed: false, saw: 'It was not on the screen' }]);
  assert.deepEqual(readFileSync(join(dir, '.uxmate', shared.screenshot)), failure);
  assert.ok(one.screenshot);
  assert.equal(two.missed, 'Not reached, because an earlier check failed.');
  assert.deepEqual(outcomes.desktop, { total: 1, passed: 0, failed: [{ step: 'open', expect: '"Tasks" shows', saw: 'It was not on the screen' }] });
});

test('checks can say that something is gone, or that a switch is on or off', async () => {
  const driver = iosDriver(losesEdits(), config, { approveActions: true, patience });
  await driver.start();
  await driver.act({ type: 'click', accessibilityIdentifier: 'task.1' });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'task.1', absent: true }), { passed: true });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'detail.title', absent: true }), { passed: false, saw: 'It was still on the screen', name: 'Pick up coffee' });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'remind', on: true }), { passed: true, name: 'Remind me' });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'remind', on: false }), { passed: false, saw: 'It was on', name: 'Remind me' });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'missing' }), { passed: false, saw: 'It was not on the screen' });
});

test('an empty screen cannot prove that something is gone', async () => {
  const api = losesEdits();
  api.source = async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [] });
  const driver = iosDriver(api, config, { patience });
  await assert.rejects(driver.check({ name: 'Saving', absent: true }), /empty/);
});

test('what a screen said is left out once a secret was typed', async () => {
  const root = fixture();
  root.children.push({ type: 'TextField', label: 'Email', rawIdentifier: 'email', rect: { x: 10, y: 300, width: 200, height: 40 }, isVisible: '1' });
  process.env.UXMATE_TEST_EMAIL = 'someone@example.test';
  const api = { source: async () => root, mobile: async () => active, call: async (path) =>
    path === '/elements' ? [{ [key]: 'email' }] : path.endsWith('/enabled') ? true : path.endsWith('/attribute/label') ? 'Email' : path.endsWith('/attribute/value') ? 'someone@example.test' : null };
  const driver = iosDriver(api, config, { approveActions: true, patience });
  await driver.act({ type: 'fill', accessibilityIdentifier: 'email', value: '$UXMATE_TEST_EMAIL' });
  root.children.at(-1).label = 'Signed in as someone@example.test';
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'email', name: 'Welcome' }), { passed: false, saw: 'It said something else' });
});

test('a web walk refuses a check for a switch, which it could not make', async () => {
  const dir = tempProject();
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [step('one', [], { expect: { name: 'Remind me', on: true } })] })] });
  await assert.rejects(walk(dir, 'w'), /iOS project/);
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [step('one', [], { expect: { name: 'Title', value: 'Buy milk' } })] })] });
  await assert.rejects(walk(dir, 'w'), /iOS project/);
});

/** An app that shows each of these screens for a number of looks, then stays on the last. */
function opensSlowly(...screens) {
  const at = (type, label, more) => ({ type, label, rect: { x: 10, y: 100, width: 200, height: 40 }, isVisible: '1', ...more });
  const parts = { logo: at('Image', 'SplashScreenLogo'), spinner: at('ActivityIndicator', 'In progress'), hidden: at('ActivityIndicator', '', { isVisible: '0' }), heading: at('StaticText', 'Work'), row: at('Button', 'Fence check') };
  let looks = 0;
  return {
    close: async () => {}, mobile: async () => active, call: async path => path === '/screenshot' ? PNG.toString('base64') : [],
    source: async () => {
      const n = looks++; let until = 0;
      const now = screens.find(([, times]) => n < (until += times)) ?? screens.at(-1);
      return { type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, isVisible: '1', children: now[0].map(p => parts[p]) };
    },
  };
}

test('a launch screen or a loading spinner is not taken for the app', async () => {
  const driver = iosDriver(opensSlowly([['logo'], 4], [['heading', 'spinner'], 4], [['heading', 'row', 'hidden'], 1]), config, { patience: 8000 });
  await driver.start();
  assert.ok((await driver.tree()).some(c => c.name === 'Fence check'));
});

test('a spinner that never ends is waited for once, not at every look', async () => {
  const driver = iosDriver(opensSlowly([['heading', 'spinner'], 1]), config, { patience });
  await driver.start();
  const again = Date.now();
  await driver.settle();
  assert.ok(Date.now() - again < 1000);
  assert.ok((await driver.tree()).some(c => c.name === 'Work'));
});

test('a check waits for a loading spinner to end before it judges the screen', async () => {
  const driver = iosDriver(opensSlowly([['heading', 'spinner'], 4], [['heading', 'row', 'hidden'], 1]), config, { patience: 8000 });
  assert.deepEqual(await driver.check({ name: 'Fence check', absent: true }), { passed: false, saw: 'It was still on the screen' });
});

test('a check on a spinner that never ends still gives an answer, and waits for it only once', async () => {
  for (const first of [{ name: 'Work' }, { name: 'Fence check' }]) {
    const driver = iosDriver(opensSlowly([['heading', 'spinner'], 1]), config, { patience });
    const answer = await driver.check(first);
    assert.equal(answer.passed, first.name === 'Work');
    const again = Date.now();
    assert.deepEqual(await driver.check({ name: 'Work' }), { passed: true });
    await driver.settle();
    assert.ok(Date.now() - again < 1000);
  }
});

test('an app that never gets past its launch screen says so', async () => {
  await assert.rejects(iosDriver(opensSlowly([['logo'], 1]), config, { patience }).start(), /launch screen/);
});

test('a picture is taken again when the screen changes under it', async () => {
  let shots = 0;
  const label = (text) => ({ type: 'StaticText', label: text, rect: { x: 10, y: 100, width: 200, height: 40 }, isVisible: '1' });
  const api = { ...losesEdits(), source: async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [label(shots ? '3 forms' : '0 forms')] }),
    call: async (path) => path === '/screenshot' ? (shots++, PNG.toString('base64')) : [] };
  const driver = iosDriver(api, config, { patience });
  await driver.start();
  const file = join(tempDir(), 'shot.png');
  assert.equal(await driver.screenshot(file), true);
  assert.equal(shots, 2);
  assert.equal((await driver.tree())[0].name, '3 forms');
});

/** A screen the way React Native draws it: every text inside an identical text, and cards that read as one long label. */
function reactNative(field = 'Buy milk') {
  const at = (type, y, label, more) => ({ type, label, rect: { x: 10, y, width: 200, height: 40 }, isVisible: '1', ...more });
  return { type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [
    { type: 'NavigationBar', label: '', rawIdentifier: 'RNSScreen', rect: { x: 0, y: 40, width: 393, height: 50 }, isVisible: '1' },
    at('StaticText', 100, 'Site visit', { rawIdentifier: 'heading', children: [at('StaticText', 100, 'Site visit')] }),
    at('Button', 200, 'Fence check, 1 of 5 forms started'), at('Button', 250, 'Roof check, 0 of 2 forms started'),
    at('TextField', 300, 'Title', { value: field }),
  ] };
}

test('a text drawn inside an identical text counts once', () => {
  const texts = controls(reactNative()).filter((c) => c.type === 'StaticText');
  assert.deepEqual(texts.map((c) => [c.name, c.accessibilityIdentifier]), [['Site visit', 'heading']]);
});

test('checks can match the start of a label and what a text field holds', async () => {
  const driver = iosDriver({ source: async () => reactNative(), mobile: async () => active, call: async () => [] }, config, { patience });
  assert.equal((await driver.check({ name: 'Fence check*' })).passed, true);
  assert.equal((await driver.check({ name: 'Site visit' })).passed, true);
  assert.deepEqual(await driver.check({ name: '*' }), { passed: false, saw: 'It was not on the screen' });
  assert.deepEqual(await driver.check({ role: 'textbox', name: 'Title', value: 'Buy milk' }), { passed: true });
  assert.deepEqual(await driver.check({ role: 'textbox', name: 'Title', value: 'Buy oat milk' }), { passed: false, saw: 'It held "Buy milk"' });
});

test('a check that only names a control in the code keeps what it says on the screen', async () => {
  const driver = iosDriver(losesEdits(), config, { approveActions: true });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'task.1' }), { passed: true, name: 'Pick up coffee' });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'task.1', name: 'Pick up coffee' }), { passed: true });
  assert.deepEqual(await driver.check({ accessibilityIdentifier: 'gone', absent: true }), { passed: true });
});

test('a tap can name the start of a label', async () => {
  const taps = [], api = { source: async () => reactNative(), mobile: async () => active, call: async (path, body) => {
    if (path === '/elements') { assert.match(body.value, /Fence check, 1 of 5 forms started/); return [{ [key]: 'fence' }]; }
    if (path.endsWith('/attribute/label')) return 'Fence check, 1 of 5 forms started';
    if (path.endsWith('/enabled')) return true;
    taps.push(path);
  } };
  await iosDriver(api, config, { approveActions: true, patience }).act({ type: 'click', name: 'Fence check*' });
  assert.deepEqual(taps, ['/element/fence/click']);
});

test('a picture is never of another screen than the one that was checked', async () => {
  let shots = 0;
  const bar = (label) => ({ type: 'NavigationBar', label, rect: { x: 0, y: 40, width: 393, height: 50 }, isVisible: '1' });
  const api = { ...losesEdits(), source: async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [bar(shots ? 'Other' : 'Home')] }),
    call: async (path) => path === '/screenshot' ? (shots++, PNG.toString('base64')) : [] };
  const driver = iosDriver(api, config, { patience });
  await driver.start();
  const file = join(tempDir(), 'shot.png');
  await assert.rejects(driver.screenshot(file), /changed during capture/);
  assert.equal(existsSync(file), false);
});

test('a value that changes while its picture is taken is checked again', async () => {
  const dir = tempProject(undefined, config);
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [
    step('open', [], { action: { type: 'launch' }, expect: { role: 'textbox', name: 'Title', value: 'Saved edit' } }),
  ] })] });
  let shots = 0;
  const at = (type, y, more) => ({ type, rect: { x: 10, y, width: 200, height: 40 }, isVisible: '1', ...more });
  const api = { ...losesEdits(), source: async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [
    at('NavigationBar', 40, { label: 'Task' }), at('TextField', 100, { label: 'Title', value: shots ? 'Lost edit' : 'Saved edit' }),
  ] }), call: async (path) => path === '/screenshot' ? (shots++, PNG.toString('base64')) : [] };
  const open = async (d, c, options) => iosDriver(api, c, { ...options, patience });
  const { outcomes } = await walk(dir, 'w', { open, approveActions: true });
  assert.equal(shots, 2);
  assert.equal(outcomes.desktop.passed, 0);
  assert.equal(readState(dir, 'workflows').workflows[0].steps[0].checked[0].passed, false);
});

/** One text field that behaves as it does through WebDriverAgent, whose "clear" leaves a field of only spaces alone. */
function textField(held, { keeps = (text) => text } = {}) {
  const field = { held, typed: [] };
  return Object.assign(field, {
    source: async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, isVisible: '1',
      children: [{ type: 'TextField', label: 'Notes', value: field.held, rect: { x: 10, y: 100, width: 200, height: 40 }, isVisible: '1' }] }),
    mobile: async () => active,
    call: async (path, body) => {
      if (path === '/elements') return [{ [key]: 'notes' }];
      if (path.endsWith('/attribute/label')) return 'Notes';
      if (path.endsWith('/enabled')) return true;
      if (path.endsWith('/clear')) { if (field.held.trim()) field.held = ''; return null; }
      if (path.endsWith('/attribute/value')) return field.held || null;
      if (path.endsWith('/value')) {
        field.typed.push(body.text);
        for (const c of body.text) field.held = c === '\b' ? field.held.slice(0, -1) : field.held + c;
        field.held = keeps(field.held);
      }
      return null;
    },
  });
}
const fillNotes = (field, value) => iosDriver(field, config, { approveActions: true }).act({ type: 'fill', name: 'Notes', value });

test('filling a field replaces what it holds, even when that is only spaces', async () => {
  for (const held of ['', 'Old answer', '   ']) {
    const field = textField(held);
    await fillNotes(field, 'New');
    assert.equal(field.held, 'New', JSON.stringify(held));
  }
  const emptied = textField('   ');
  await fillNotes(emptied, '');
  assert.equal(emptied.held, '');
});

test('a field that does not take the text says what it holds, unless a secret was typed', async (t) => {
  await assert.rejects(fillNotes(textField('', { keeps: (text) => text.slice(0, 3) }), 'Coffee'), /did not accept the requested input\. It holds "Cof"/);
  process.env.UXMATE_TEST_SECRET = 'hunter2';
  t.after(() => delete process.env.UXMATE_TEST_SECRET);
  await assert.rejects(fillNotes(textField('', { keeps: (text) => text.slice(0, 3) }), '$UXMATE_TEST_SECRET'), (e) => !/hun/.test(e.message) && /did not accept/.test(e.message));
});
