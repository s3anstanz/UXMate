import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkIos, choosePhone, fixNext } from '../skills/uxmate/scripts/lib/setup-ios.mjs';

const RUNTIME = { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-3', platform: 'iOS', version: '27.3', isAvailable: true,
  supportedDeviceTypes: [{ identifier: 'type.iPhone-16', name: 'iPhone 16', productFamily: 'iPhone' }, { identifier: 'type.iPhone-17', name: 'iPhone 17', productFamily: 'iPhone' }, { identifier: 'type.iPad', name: 'iPad', productFamily: 'iPad' }] };
const OLD = { ...RUNTIME, identifier: 'ios-9', version: '9.0' };

/** A pretend Mac. Fixes change it, so the whole journey can be tested. */
function mac(state = {}) {
  const m = { platform: 'darwin', xcode: true, selected: true, firstLaunch: true, runtimes: [OLD, RUNTIME], tools: true, freeGb: 100, ran: [], ...state };
  const ok = out => ({ code: 0, out }), no = { code: 1, out: '' };
  m.run = async (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    if (line === 'ls /Applications') return ok(m.xcode ? 'Safari.app\nXcode.app' : 'Safari.app');
    if (line === 'xcode-select -p') return ok(m.selected ? '/Applications/Xcode.app/Contents/Developer' : '/Library/Developer/CommandLineTools');
    if (line === 'xcodebuild -checkFirstLaunchStatus') return m.firstLaunch ? ok('') : no;
    if (line === 'df -k /') return ok(`Filesystem 1024-blocks Used Available\n/dev/disk1 1 1 ${m.freeGb * 1048576} 1%`);
    if (line === 'xcrun simctl list -j runtimes') return ok(JSON.stringify({ runtimes: m.runtimes }));
    m.ran.push(line);
    if (line.startsWith('xcodebuild -downloadPlatform')) m.runtimes = [RUNTIME];
    if (line.startsWith('npm ci')) m.tools = true;
    return ok('');
  };
  m.hasTools = () => m.tools;
  return m;
}
const next = async state => { const m = mac(state); const r = await checkIos(m.run, m.platform, m.hasTools); return { ...r, fix: r.checks.find(c => !c.ok)?.fix, id: r.checks.find(c => !c.ok)?.id, offered: r.checks.filter(c => c.fix).length }; };

test('each missing piece gives one right next step', async () => {
  for (const [state, id, needs, says] of [
    [{ platform: 'linux' }, 'mac', 'person', /Mac/],
    [{ xcode: false, selected: false, firstLaunch: false, runtimes: [] }, 'xcode', 'person', /App Store/],
    [{ selected: false, firstLaunch: false }, 'selected', 'person', /sudo xcode-select/],
    [{ firstLaunch: false }, 'first-launch', 'person', /license/],
    [{ runtimes: [] }, 'runtime', 'approval', /GB/],
    [{ runtimes: [{ ...RUNTIME, isAvailable: false }] }, 'runtime', 'approval', /GB/],
    [{ runtimes: [{ ...RUNTIME, supportedDeviceTypes: [] }] }, 'phone', 'person', /Components/],
    [{ tools: false }, 'tools', 'approval', /150 MB.*ios-tools/],
  ]) {
    const r = await next(state);
    assert.deepEqual([r.ready, r.id, r.fix.needs, r.offered], [false, id, needs, 1]);
    assert.match(r.fix.explain, says, id);
  }
});

test('a ready Mac needs nothing', async () => {
  const r = await next({});
  assert.equal(r.ready, true);
  assert.equal(r.phone, 'iPhone 17');
});

test('too little disk space is raised before a download', async () => {
  const r = await next({ runtimes: [], freeGb: 6 });
  assert.equal(r.fix.needs, 'person');
  assert.match(r.fix.explain, /6 GB free/);
});

test('fixing never runs password, license, or unapproved download steps', async () => {
  for (const state of [{ selected: false }, { firstLaunch: false }, { runtimes: [] }, { tools: false }]) {
    const m = mac(state);
    const r = await fixNext(m.run, m.platform, { hasTools: m.hasTools });
    assert.equal(r.ready, false);
    assert.deepEqual(m.ran, []);
  }
});

test('once approved, it installs what is missing and creates no simulator', async () => {
  const m = mac({ runtimes: [], tools: false });
  const r = await fixNext(m.run, m.platform, { yes: true, hasTools: m.hasTools });
  assert.equal(r.ready, true);
  assert.deepEqual(m.ran.map(line => line.replace(/ \S+ios-tools$/, ' ios-tools')), ['xcodebuild -downloadPlatform iOS', 'npm ci --prefix ios-tools']);
});

test('a fix that fails stops and shows why', async () => {
  const m = mac({ tools: false }), run = m.run;
  m.run = async (c, a) => c === 'npm' ? { code: 1, out: 'network unreachable' } : run(c, a);
  await assert.rejects(fixNext(m.run, 'darwin', { yes: true, hasTools: m.hasTools }), /network unreachable/);
});

test('an audit uses the newest plain iPhone, or the one that was asked for if this Mac has it', async () => {
  const older = { ...OLD, supportedDeviceTypes: [{ identifier: 'type.iPhone-8', name: 'iPhone 8', productFamily: 'iPhone' }] };
  const { run } = mac({ runtimes: [older, RUNTIME] });
  assert.equal(await choosePhone(undefined, run), 'iPhone 17');
  assert.equal(await choosePhone('iPhone 16', run), 'iPhone 16');
  assert.equal(await choosePhone('iPhone 8', run), 'iPhone 8');
  await assert.rejects(choosePhone('iPhone 99', run), /iPhone 99.*iPhone 8, iPhone 16, iPhone 17/);
  await assert.rejects(choosePhone('iPad', run), /iPad/);
  await assert.rejects(choosePhone(undefined, mac({ runtimes: [] }).run), /uxmate setup-ios/);
});
