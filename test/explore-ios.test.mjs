import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { readState, writeState, validate } from '../skills/uxmate/scripts/lib/state.mjs';
import { screenOf, skipReason } from '../skills/uxmate/scripts/lib/drivers/ios-screen.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { tempProject, PNG, flow } from './helpers.mjs';

const c = (role, name, accessibilityIdentifier = '', extra = {}) => ({
  role,
  name,
  accessibilityIdentifier,
  containers: [],
  enabled: true,
  selected: false,
  ...extra,
});
const title = (name) => c('heading', name, '', { type: 'NavigationBar' });
const tab = (name) => c('tab', name, '', { containers: ['TabBar'] });
const button = (name, id) => c('button', name, id);
const item = (name, id) => ({ ...button(name, id), containers: ['CollectionView', 'Cell'] });
const scroll = c('scroll', '', '', { type: 'CollectionView' });
const home = [
  title('Inbox'),
  tab('Settings'),
  item('Coffee', 'task.1'),
  item('Lunch', 'task.2'),
  button('', 'add'),
  c('switch', 'Updates'),
  c('textbox', 'Password'),
  button('Pay now', 'pay'),
  button('Continue', 'go'),
  button('Surprise', 'other'),
];
const settings = [title('Settings'), scroll, button('Delete all tasks', 'delete'), c('text', 'Local')];
const bottom = [title('Settings'), scroll, item('About', 'about')];
const navigation = ['task.1', 'task.2', 'delete', 'about', 'go', 'pay', 'add']
  .map((accessibilityIdentifier) => ({ accessibilityIdentifier }))
  .concat([{ role: 'tab', name: 'Settings' }]);
function setup(options = {}) {
  const dir = tempProject(undefined, {
    platform: 'ios',
    ios: {
      bundleId: 'offline',
      device: 'iPhone 16',
      appPath: 'Tidy.app',
      testBackendConfirmed: true,
      navigation,
      ...options,
    },
  });
  const config = readState(dir, 'config'),
    events = [];
  let tree = home;
  const driver = {
    start: async () => {
      tree = home;
      events.push('launch');
    },
    restart: async () => {
      tree = home;
      events.push('reset');
    },
    explore: async (a) => {
      const key = a.accessibilityIdentifier || a.name || a.type;
      events.push(key);
      if (key === 'Settings') tree = settings;
      else if (key === 'swipe') tree = bottom;
      else if (key === 'about') tree = [title('About')];
      else if (key.startsWith('task.'))
        tree = [title('Task'), c('text', a.name, 'detail.title'), button('Edit', 'edit')];
      else throw Error('Unexpected mutation');
    },
    settle: async () => {},
    tree: async () => tree,
    logs: () => ({}),
    location: () => screenOf(tree).url,
    size: () => ({ width: 390, height: 844 }),
    screenshot: async (file) => {
      writeFileSync(file, PNG);
      return true;
    },
    close: async () => events.push('close'),
  };
  driver.act = async (a) => {
    await driver.explore(a);
    return { ms: 10 };
  };
  const open = async () => driver;
  return {
    dir,
    driver,
    config,
    events,
    open,
    run: (opts = {}) => crawl(dir, config, { open, ...opts }),
  };
}

test('crawl queues reviewed routes, merges detail rows and replays a discovered scroll workflow', async () => {
  const { run, dir, open, events } = setup();
  writeState(dir, 'workflows', { workflows: [flow('mine')] });
  const result = await run();
  assert.deepEqual(
    result.pages.map((p) => p.title),
    ['Inbox', 'Settings', 'About', 'Task'],
  );
  assert.equal(result.pages.find((p) => p.title === 'Task').alternatePaths.length, 1);
  assert.equal(result.pages[1].scrolls.length, 1);
  assert.equal(result.limitHit, false);
  assert.equal(result.actions, events.length - 1);
  assert.equal(events.at(-1), 'close');
  assert.ok(
    events.every((e) =>
      ['launch', 'reset', 'Settings', 'task.1', 'task.2', 'swipe', 'about', 'close'].includes(e),
    ),
  );
  assert.ok(
    result.skipped.some((s) => s.control?.name === 'Delete all tasks' && /Risky/.test(s.reason)),
  );
  assert.ok(result.skipped.some((s) => /Unlabeled/.test(s.reason)));
  assert.ok(result.skipped.some((s) => /repeated content/.test(s.reason)));
  assert.equal(readState(dir, 'workflows').workflows[0].id, 'mine');
  const proposals = readState(dir, 'proposals/ios');
  const about = proposals.workflows.find((w) => w.title === 'Open About');
  assert.deepEqual(
    about.steps.map((s) => s.action.type),
    ['launch', 'click', 'swipe', 'click'],
  );
  assert.equal(about.steps[2].action.container, 'CollectionView');
  writeState(dir, 'workflows', { workflows: [about] });
  const replay = await walk(dir, about.id, { open, approveActions: true });
  assert.ok(replay.steps.every((s) => s.ok));
});

test('budgets include resets and replays, prune depth and preserve partial output', async () => {
  for (const [limit, options] of [
    ['maxPages', {}],
    ['maxDepth', { maxDepth: 1 }],
    ['maxActions', { maxActions: 3 }],
    ['maxDurationSeconds', { maxDurationSeconds: 1 }],
  ]) {
    const x = setup(options);
    if (limit === 'maxPages') x.config.maxPages = 1;
    let clock = 0;
    const result = await x.run({ now: () => (clock += 100) });
    assert.ok(result.limits.includes(limit), limit);
    assert.ok(result.remaining > 0);
    assert.equal(x.events.at(-1), 'close');
    if (limit === 'maxActions') assert.equal(result.actions, 3);
    assert.ok(readState(x.dir, 'exploration').limitHit);
  }
});

test('replay drift stops taps and preserves explicit marks and screenshot omissions', async () => {
  const x = setup();
  writeState(x.dir, 'exploration', {
    pages: [],
    skipped: [],
    limitHit: false,
    marks: [{ itemId: 'known', status: 'blocked', reason: 'login' }],
  });
  x.driver.restart = async () => {};
  x.driver.screenshot = async () => false;
  const result = await x.run();
  assert.ok(!x.events.includes('task.1'));
  assert.ok(result.skipped.some((s) => /fixture changed/.test(s.reason)));
  assert.equal(result.pages[0].screenshot, undefined);
  assert.equal(result.marks[0].itemId, 'known');
});

test('URL seeds, unapproved login and unsupported nested scrolling fail closed', async () => {
  const x = setup();
  await assert.rejects(x.run({ seeds: ['https://example.com'] }), /URL seeds/);
  x.config.login = [{ type: 'fill', name: 'Password', value: '$PASSWORD' }];
  await assert.rejects(x.run(), /approve-actions/);
  assert.deepEqual(x.events, []);
  x.config.login = [];
  x.driver.tree = async () => [title('List'), scroll, { ...scroll, containers: ['CollectionView'] }];
  assert.match((await x.run()).skipped[0].reason, /nested/);
  assert.equal(existsSync(join(x.dir, '.uxmate/workflows.json')), false);
});

test('unknown, external, risky, ambiguous and disabled controls stay blocked', async () => {
  const controls = [
    button('Delete', 'ok'),
    button('Read', 'deleteItem'),
    button('Open Safari', 'test'),
    button('', 'unlabeled'),
    c('switch', 'OK'),
    c('link', 'Docs'),
    { ...button('OK', 'id'), enabled: false },
  ];
  for (const control of controls) assert.ok(skipReason(control, [{ name: control.name }]));
  const x = setup({ navigation: [{ name: 'Show' }] });
  x.driver.tree = async () => [title('Tasks'), button('Show', ''), button('Show', '')];
  assert.ok((await x.run()).skipped.every((s) => s.reason.includes('Ambiguous')));
  assert.deepEqual(x.events, ['launch', 'close']);
});

test('screen identity distinguishes errors and selected tabs but ignores changing row text', () => {
  const base = [title('Inbox'), item('A', 'row.1')];
  assert.equal(screenOf(base).url, screenOf([title('Inbox'), item('B', 'row.2')]).url);
  assert.notEqual(screenOf(base).url, screenOf([...base, c('text', 'Error loading')]).url);
  assert.notEqual(screenOf(base).url, screenOf([title('Inbox')]).url);
  assert.notEqual(screenOf([tab('Home')]).url, screenOf([{ ...tab('Home'), selected: true }]).url);
  assert.ok(
    validate('config', { ...setup().config, ios: { ...setup().config.ios, maxDepth: 0 } }).length,
  );
});

test('inventory needs a unique explicit address, and title-only associations remain unverified', async () => {
  const x = setup();
  const path = screenOf(home).url;
  const item = (id, name, url) => ({
    id,
    name,
    kind: 'screen',
    source: 'View.swift',
    ...(url ? { path: url } : {}),
  });
  writeState(x.dir, 'inventory', { items: [item('inbox', 'Inbox', path), item('prefs', 'Settings')] });
  const result = await x.run();
  assert.equal(result.pages[0].association.status, 'verified');
  assert.equal(result.pages[1].association.status, 'unverified');
  const { coverage } = await import('../skills/uxmate/scripts/lib/coverage.mjs');
  const ambiguous = { items: [item('a', 'Inbox', path), item('b', 'Inbox', path)] };
  assert.equal(coverage(ambiguous, result).reached.length, 0);
});

test('a login value echoed by the app cannot enter exploration state', async (t) => {
  const x = setup();
  process.env.UXMATE_SAMPLE_SECRET = 'sample-secret-123';
  t.after(() => delete process.env.UXMATE_SAMPLE_SECRET);
  x.config.login = [{ type: 'fill', name: 'Password', value: '$UXMATE_SAMPLE_SECRET' }];
  x.driver.act = async () => {};
  x.driver.tree = async () => [c('text', 'Hello ' + process.env.UXMATE_SAMPLE_SECRET)];
  await assert.rejects(x.run({ approveActions: true }), /Capture suppressed/);
  assert.equal(x.events.at(-1), 'close');
  assert.equal(existsSync(join(x.dir, '.uxmate/exploration.json')), false);
});

test('failed foreground transitions are recorded and the next candidate starts at home', async () => {
  const x = setup();
  const act = x.driver.explore;
  x.driver.explore = async (action) => {
    if (action.name === 'Settings') throw Error('iOS left the target app');
    await act(action);
  };
  const result = await x.run();
  assert.ok(result.skipped.some((s) => /left the target/.test(s.reason)));
  assert.deepEqual(x.events.slice(0, 3), ['launch', 'reset', 'task.1']);
  assert.ok(result.pages.some((p) => p.title === 'Task'));
});

test('driver checks live controls again and scrolls only the resolved list', async () => {
  const { iosDriver } = await import('../skills/uxmate/scripts/lib/drivers/ios.mjs');
  const rect = { x: 0, y: 0, width: 390, height: 844 };
  const list = { type: 'CollectionView', rect, isVisible: '1', rawIdentifier: 'items' };
  const dangerous = {
    type: 'Button',
    label: 'Delete account',
    rect,
    isVisible: '1',
    rawIdentifier: 'detail',
  };
  const root = { type: 'Application', rect, children: [list, dangerous] };
  const calls = [];
  const api = {
    mobile: async (name, params) => {
      if (name === 'activeAppInfo') return { bundleId: 'offline' };
      calls.push([name, params]);
    },
    source: async () => root,
    call: async (path, body) => {
      assert.equal(path, '/elements');
      assert.match(body.value, /items/);
      return [{ 'element-6066-11e4-a52e-4f735466cecf': 'list-id' }];
    },
  };
  const driver = iosDriver(api, {
    ios: { bundleId: 'offline', navigation: [{ accessibilityIdentifier: 'detail' }] },
  });
  await assert.rejects(driver.explore({ type: 'click', accessibilityIdentifier: 'detail' }), /risky/);
  await assert.rejects(driver.explore({ type: 'fill', value: 'foo' }), /Unsupported/);
  await driver.explore({ type: 'swipe', value: 'up', container: 'items' });
  assert.deepEqual(calls, [['scroll', { elementId: 'list-id', direction: 'down', distance: 0.65 }]]);
});

test('a row that scrolls sideways does not stop the list under it, or around it, from being scrolled', async () => {
  const { iosDriver } = await import('../skills/uxmate/scripts/lib/drivers/ios.mjs');
  const at = (type, y, height, children = []) => ({ type, label: '', rect: { x: 0, y, width: 390, height }, isVisible: '1', children });
  const chips = at('ScrollView', 100, 50), text = { ...at('StaticText', 300, 20), label: 'Work' }, rects = { chips: chips.rect, list: { x: 0, y: 150, width: 390, height: 650 } };
  for (const children of [[chips, at('ScrollView', 150, 650, [text])], [at('ScrollView', 150, 650, [chips, text])]]) {
    const calls = [], api = {
      mobile: async (name, params) => name === 'activeAppInfo' ? { bundleId: 'offline' } : void calls.push(params),
      source: async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 390, height: 844 }, children }),
      call: async path => path === '/elements' ? ['chips', 'list'].map(id => ({ 'element-6066-11e4-a52e-4f735466cecf': id })) : rects[path.split('/')[2]],
    };
    const driver = iosDriver(api, { ios: { bundleId: 'offline' } });
    await driver.explore({ type: 'swipe', value: 'up', container: 'ScrollView' });
    assert.equal(calls[0].elementId, 'list');
    const { run, driver: fake } = setup({ navigation: [] }), tree = await driver.tree();
    fake.tree = async () => tree; fake.explore = async () => {};
    assert.deepEqual((await run()).skipped.map(s => s.reason).filter(r => /scroll/i.test(r)), ['End of scroll or repeated content']);
  }
});

test('a changed destination stops a proposed walk before further taps', async () => {
  const x = setup();
  await x.run();
  const about = readState(x.dir, 'proposals/ios').workflows.find((w) => w.title === 'Open About');
  about.steps[1].expectedScreen = 'screen://wrong';
  writeState(x.dir, 'workflows', { workflows: [about] });
  x.events.length = 0;
  const result = await walk(x.dir, about.id, { open: x.open, approveActions: true });
  assert.match(result.steps[1].error, /Unexpected native screen/);
  assert.deepEqual(x.events, ['launch', 'Settings', 'close']);
});

test('a screen without a heading is named after its largest text near the top, which does not change what screen it is', () => {
  const at = (name, y, h) => c('text', name, '', { frame: [10, y, 100, h] });
  const work = [at('9 forms', 60, 14), at('Work', 90, 34), at('A very big number', 700, 60)];
  assert.equal(screenOf(work).title, 'Work');
  assert.equal(screenOf(work).url, screenOf(work.map(x => ({ ...x, frame: undefined }))).url);
  assert.equal(screenOf([c('image', 'Logo')]).title, 'Untitled screen');
  const bar = c('heading', '', 'RNSScreen', { type: 'NavigationBar' });
  assert.equal(screenOf([bar, ...work]).title, 'Work');
  assert.equal(screenOf([bar]).title, 'RNSScreen');
  const native = c('heading', '', 'Tasks', { type: 'NavigationBar' });
  const inBar = (name, more) => c('heading', name, '', { type: 'StaticText', containers: ['NavigationBar'], ...more });
  const back = c('button', 'Settings', 'BackButton', { containers: ['NavigationBar'] });
  assert.equal(screenOf([native, back, inBar('Tasks'), at('Today', 160, 41)]).title, 'Tasks', 'SwiftUI shows the title as text in the bar');
  assert.equal(screenOf([native, inBar('3 left'), inBar('Tasks')]).title, 'Tasks', 'not other text in the bar');
  assert.equal(screenOf([c('heading', '', 'Submission', { type: 'NavigationBar' }), back, inBar('Sent form'), at('Today', 160, 41)]).title, 'Sent form');
  assert.equal(screenOf([native, back, at('Today', 160, 41), c('tab', 'Tasks')]).title, 'Tasks', 'the identifier holds the title once it scrolled away');
  assert.equal(screenOf([bar, back, ...work]).title, 'Work', 'a button in the bar is not the title');
  const inside = c('heading', 'Settings', '', { type: 'StaticText', containers: ['NavigationBar', 'Button', 'BackButton'] });
  assert.equal(screenOf([bar, back, inside, ...work]).title, 'Work', 'nor are the words inside that button');
  const long = c('text', 'This form has been submitted and can no longer be edited.', '', { frame: [41, 215, 320, 40] });
  assert.equal(screenOf([bar, c('text', 'All Fields', '', { frame: [24, 134, 354, 28] }), long, at('Low', 900, 20)]).title, 'All Fields', 'a note on two lines is not larger than a title on one');
  assert.equal(screenOf([native, at('Today', 160, 40), at('Tasks', 100, 34)]).url, screenOf([native, at('Tomorrow', 160, 40), at('Tasks', 100, 34)]).url);
});

test('scrolling a screen without a heading does not make it another screen', async () => {
  const { driver, run } = setup({ navigation: [] });
  const at = (name, id) => c('text', name, id, { frame: [10, 60, 100, 20] });
  let down = false;
  Object.assign(driver, { start: async () => { down = false; }, restart: async () => { down = false; }, explore: async () => { down = true; }, tree: async () => [scroll, down ? at('Overdue', 'overdue') : at('Work', 'work')] });
  const result = await run();
  assert.deepEqual(result.skipped.filter(s => /changed the destination/.test(s.reason)), []);
  assert.equal(result.pages[0].scrolls.length, 1);
});

test('details that load late are not taken for another screen', async () => {
  const x = setup({ navigation: [{ accessibilityIdentifier: 'task.1' }] }), first = x.driver.tree;
  // The count comes in while the first picture is taken, and again a moment after every restart.
  let looks = 0, taken = false;
  const restart = x.driver.restart; x.driver.restart = async () => { looks = 0; await restart(); };
  x.driver.settle = async () => { looks++; };
  x.driver.screenshot = async (file) => { taken = true; writeFileSync(file, PNG); return true; };
  x.driver.tree = async () => { const tree = await first(); return tree === home ? [...home, c('text', taken && looks !== 0 || taken && !x.events.includes('reset') ? '3 forms' : '0 forms', 'count')] : tree; };
  const result = await x.run();
  assert.ok(result.pages[0].controls.some((c) => c.name === '3 forms'));
  assert.equal(result.failedPaths, 0);
  assert.ok(result.pages.some((p) => p.title === 'Task'));
});

test('a custom tab bar is followed once, not again from every screen', async () => {
  const at = (name, y, containers = []) => ({ ...button(name, ''), containers, frame: [10, y, 80, 40] }), bar = [at('Work', 800), at('Map', 800), at('Me', 800)];
  const x = setup({ navigation: ['Work', 'Map', 'Me', 'Open'].map((name) => ({ name })) });
  let on = 'Work', restarts = 0; const tapped = [];
  Object.assign(x.driver, { start: async () => { on = 'Work'; }, restart: async () => { on = 'Work'; restarts++; }, explore: async (a) => { tapped.push(a.name); on = a.name === 'Open' ? `${on} detail` : a.name; },
    tree: async () => [title(on), ...(/detail/.test(on) ? [] : [at('Open', 200, ['ScrollView'])]), ...bar] });
  const result = await x.run();
  assert.deepEqual(result.pages.map((p) => p.title).sort(), ['Map', 'Map detail', 'Me', 'Me detail', 'Work', 'Work detail']);
  assert.ok(result.actions < 20, `${result.actions} actions`);
  assert.ok(restarts <= 3, `the app was restarted ${restarts} times`);
  assert.ok(result.skipped.some((s) => /Followed from another screen/.test(s.reason)));
});

test('a row of buttons at the top of a short screen is not taken for a tab bar', async () => {
  const row = (...names) => names.map((name, i) => ({ ...button(name, ''), frame: [10 + 90 * i, 100, 80, 40] }));
  const x = setup({ navigation: ['Alpha', 'Beta'].map((name) => ({ name })) });
  let on = 'Home';
  const reset = async () => { on = 'Home'; };
  Object.assign(x.driver, { start: reset, restart: reset, explore: async (a) => { on = a.name === 'Alpha' ? 'Alpha' : `Beta of ${on}`; },
    tree: async () => [title(on), ...(/Beta/.test(on) ? [] : row('Alpha', 'Beta', 'Gamma'))] });
  const { pages } = await x.run();
  assert.deepEqual(pages.find((p) => p.title === 'Beta of Home')?.path.map((h) => h.action.name), ['Beta']);
});

test('a button that shares its words and place with one on another screen is not taken for a tab', async () => {
  const at = (name, y) => ({ ...button(name, ''), frame: [10, y, 80, 40] });
  const x = setup({ navigation: ['Alpha', 'Beta'].map((name) => ({ name })) });
  let on = 'Home';
  Object.assign(x.driver, { start: async () => { on = 'Home'; }, restart: async () => { on = 'Home'; }, explore: async (a) => { on = a.name === 'Alpha' ? 'Alpha' : `Beta of ${on}`; },
    tree: async () => [title(on), ...(on === 'Home' ? [at('Alpha', 700), at('Beta', 800)] : on === 'Alpha' ? [at('Beta', 800)] : [])] });
  const { pages } = await x.run(), page = (name) => pages.find((p) => p.title === name);
  assert.deepEqual(page('Beta of Home').path.map((h) => h.action.name), ['Beta']);
  assert.deepEqual(page('Beta of Alpha').path.map((h) => h.action.name), ['Alpha', 'Beta']);
});

test('a row that finishes loading while a scrolled list is photographed is followed by its final name', async () => {
  const x = setup({ navigation: [{ name: 'Ready row' }] });
  let on = 'top', loaded = false;
  const reset = async () => { on = 'top'; };
  Object.assign(x.driver, { start: reset, restart: reset, explore: async (a) => { on = a.type === 'swipe' ? 'bottom' : a.name; },
    screenshot: async (file) => { if (on === 'bottom') loaded = true; writeFileSync(file, PNG); },
    tree: async () => on === 'Ready row' ? [title('Row')] : [title('List'), scroll, on === 'top' ? c('text', 'Intro') : item(loaded ? 'Ready row' : 'Loading row', '')] });
  const { pages, failedPaths } = await x.run();
  assert.equal(failedPaths, 0);
  assert.ok(pages[0].scrolls[0].controls.some((k) => k.name === 'Ready row'));
  assert.ok(pages.some((p) => p.title === 'Row'));
});

test('segments of a screen are not taken for the tabs of the app', async () => {
  const segment = (name) => c('tab', name, '', { containers: ['SegmentedControl'] });
  const x = setup({ navigation: ['Alpha', 'Beta'].map((name) => ({ name })) });
  let on = 'Home';
  const reset = async () => { on = 'Home'; };
  Object.assign(x.driver, { start: reset, restart: reset, explore: async (a) => { on = a.name === 'Alpha' ? 'Alpha' : `Beta of ${on}`; },
    tree: async () => [title(on), ...(on === 'Home' ? [segment('Alpha'), segment('Beta')] : on === 'Alpha' ? [segment('Beta')] : [])] });
  const { pages } = await x.run(), pathTo = (name) => pages.find((p) => p.title === name)?.path.map((h) => h.action.name);
  assert.deepEqual(pathTo('Beta of Home'), ['Beta']);
  assert.deepEqual(pathTo('Beta of Alpha'), ['Alpha', 'Beta']);
});

test('a starting screen that had not finished loading at first is replaced by the one later launches agree on', async () => {
  const x = setup({ navigation: ['Site A', 'Site B'].map((name) => ({ name })) });
  let on = 'Work', launches = 0;
  const reset = async () => { on = 'Work'; launches++; };
  Object.assign(x.driver, { start: reset, restart: reset, explore: async (a) => { on = a.name; },
    tree: async () => on === 'Work' ? [title('Work'), launches > 1 ? c('text', '3 forms', 'count') : c('text', 'Error loading', 'late'), item('Site A', ''), item('Site B', '')] : [title(on)] });
  const { pages, failedPaths } = await x.run();
  assert.equal(failedPaths, 0);
  assert.deepEqual(pages.map((p) => p.title).sort(), ['Site A', 'Site B', 'Work']);
  // The saved page is of that screen too, so it matches what a replay expects.
  assert.ok(pages[0].controls.some((k) => k.name === '3 forms'));
  assert.equal(pages[0].url, screenOf(await (reset(), x.driver.tree())).url);
});

test('a list whose details load later is still the same step on the way to its rows', async () => {
  const x = setup({ navigation: ['In progress', 'Site A', 'Site B'].map((name) => ({ name })) });
  let on = 'Work', visits = 0;
  const reset = async () => { on = 'Work'; };
  Object.assign(x.driver, { start: reset, restart: reset, explore: async (a) => { on = a.name; if (on === 'In progress') visits++; },
    tree: async () => on === 'Work' ? [title('Work'), button('In progress', '')]
      : on === 'In progress' ? [title(on), item('Site A', ''), item('Site B', ''), item(visits > 1 ? '3 forms' : 'Loading', '')] : [title(on)] });
  const { pages, failedPaths } = await x.run();
  assert.equal(failedPaths, 0);
  assert.deepEqual(pages.map((p) => p.title).sort(), ['In progress', 'Site A', 'Site B', 'Work']);
});

test('a problem is placed by the identifier of its control, and one that cannot be placed does not stop the walk', async () => {
  const x = setup(), frame = [39, 84.4, 78, 84.4];
  await x.run();
  const about = readState(x.dir, 'proposals/ios').workflows.find((w) => w.title === 'Open About');
  const problem = (accessibilityIdentifier) => ({ problem: `About ${accessibilityIdentifier}`, why: 'w', severity: 'low', at: { accessibilityIdentifier } });
  about.steps[0].friction = [problem('tasks.add'), problem('twice')];
  writeState(x.dir, 'workflows', { workflows: [about] });
  x.driver.where = async ({ accessibilityIdentifier }) => { if (accessibilityIdentifier === 'twice') throw Error('Ambiguous iOS target'); return frame; };
  const { steps } = await walk(x.dir, about.id, { open: x.open, approveActions: true });
  assert.deepEqual(steps.map((s) => s.error).filter(Boolean), []);
  assert.deepEqual(readState(x.dir, 'workflows').workflows[0].steps[0].friction.map((f) => f.box?.map((n) => +n.toFixed(2))), [[0.1, 0.1, 0.2, 0.1], undefined]);
});

test('a budget that runs out during the login steps is not reported as a failed sign-in', async () => {
  const { dir, config, driver } = setup({ maxActions: 2 });
  driver.act = async () => {};
  const login = [{ type: 'wait', name: 'Inbox' }, { type: 'wait', name: 'Inbox' }];
  const { limits } = await crawl(dir, { ...config, login }, { approveActions: true, open: async () => driver });
  assert.deepEqual(limits, ['maxActions']);
});
