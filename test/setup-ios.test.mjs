import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkIos, fixNext } from '../skills/uxmate/scripts/lib/setup-ios.mjs';

const RUNTIME = { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-3', platform: 'iOS', version: '27.3', isAvailable: true,
  supportedDeviceTypes: [{ identifier: 'type.iPhone-16', name: 'iPhone 16', productFamily: 'iPhone' }, { identifier: 'type.iPhone-17', name: 'iPhone 17', productFamily: 'iPhone' }, { identifier: 'type.iPad', name: 'iPad', productFamily: 'iPad' }] };
const OLD = { ...RUNTIME, identifier: 'ios-9', version: '9.0' };

/** A pretend Mac. Fixes change it, so the whole journey can be tested. */
function mac(state = {}) {
  const m = { platform: 'darwin', xcode: true, selected: true, firstLaunch: true, runtimes: [OLD, RUNTIME], device: true, booted: true, freeGb: 100, ran: [], ...state };
  const ok = out => ({ code: 0, out }), no = { code: 1, out: '' };
  m.run = async (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    if (line === 'ls /Applications') return ok(m.xcode ? 'Safari.app\nXcode.app' : 'Safari.app');
    if (line === 'xcode-select -p') return ok(m.selected ? '/Applications/Xcode.app/Contents/Developer' : '/Library/Developer/CommandLineTools');
    if (line === 'xcodebuild -checkFirstLaunchStatus') return m.firstLaunch ? ok('') : no;
    if (line === 'df -k /') return ok(`Filesystem 1024-blocks Used Available\n/dev/disk1 1 1 ${m.freeGb * 1048576} 1%`);
    if (line === 'xcrun simctl list -j runtimes') return ok(JSON.stringify({ runtimes: m.runtimes }));
    if (line === 'xcrun simctl list -j devices') return ok(JSON.stringify({ devices: { [RUNTIME.identifier]: [{ name: 'My iPhone', udid: 'MINE', state: 'Booted', isAvailable: true }, ...(m.device ? [{ name: 'UXMate iPhone', udid: 'U1', state: m.booted ? 'Booted' : 'Shutdown', isAvailable: true }] : [])] } }));
    m.ran.push(line);
    if (line.startsWith('xcodebuild -downloadPlatform')) m.runtimes = [RUNTIME];
    if (line.startsWith('xcrun simctl create')) { m.device = true; m.booted = false; }
    if (line.startsWith('xcrun simctl bootstatus')) m.booted = true;
    return ok('');
  };
  return m;
}
const next = async state => { const m = mac(state); const r = await checkIos(m.run, m.platform); return { ...r, fix: r.checks.find(c => !c.ok)?.fix, id: r.checks.find(c => !c.ok)?.id, offered: r.checks.filter(c => c.fix).length }; };

test('each missing piece gives one right next step', async () => {
  for (const [state, id, needs, says] of [
    [{ platform: 'linux' }, 'mac', 'person', /Mac/],
    [{ xcode: false, selected: false, firstLaunch: false, runtimes: [], device: false }, 'xcode', 'person', /App Store/],
    [{ selected: false, firstLaunch: false }, 'selected', 'person', /sudo xcode-select/],
    [{ firstLaunch: false }, 'first-launch', 'person', /license/],
    [{ runtimes: [], device: false }, 'runtime', 'approval', /GB/],
    [{ runtimes: [{ ...RUNTIME, isAvailable: false }], device: false }, 'runtime', 'approval', /GB/],
    [{ device: false }, 'device', 'nothing', /iPhone 17/],
    [{ booted: false }, 'booted', 'nothing', /Start/],
  ]) {
    const r = await next(state);
    assert.deepEqual([r.ready, r.id, r.fix.needs, r.offered], [false, id, needs, 1]);
    assert.match(r.fix.explain, says, id);
  }
});

test('a ready Mac needs nothing', async () => {
  const r = await next({});
  assert.equal(r.ready, true);
  assert.equal(r.udid, 'U1');
});

test('too little disk space is raised before a download', async () => {
  const r = await next({ runtimes: [], device: false, freeGb: 6 });
  assert.equal(r.fix.needs, 'person');
  assert.match(r.fix.explain, /6 GB free/);
});

test('fixing never runs password, license, or unapproved download steps', async () => {
  for (const state of [{ selected: false }, { firstLaunch: false }, { runtimes: [], device: false }]) {
    const m = mac(state);
    const r = await fixNext(m.run, m.platform, {});
    assert.equal(r.ready, false);
    assert.deepEqual(m.ran, []);
  }
});

test('once approved, it goes from no runtime to a booted simulator, leaving other simulators alone', async () => {
  const m = mac({ runtimes: [], device: false });
  const r = await fixNext(m.run, m.platform, { yes: true });
  assert.equal(r.ready, true);
  assert.deepEqual(m.ran, ['xcodebuild -downloadPlatform iOS', `xcrun simctl create UXMate iPhone type.iPhone-17 ${RUNTIME.identifier}`, 'xcrun simctl bootstatus U1 -b']);
});

test('a fix that fails stops and shows why', async () => {
  const m = mac({ device: false }), run = m.run;
  m.run = async (c, a) => a[1] === 'create' ? { code: 1, out: 'Unable to create a device' } : run(c, a);
  await assert.rejects(fixNext(m.run, 'darwin', {}), /Unable to create a device/);
});
