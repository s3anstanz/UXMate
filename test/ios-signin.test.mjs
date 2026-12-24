import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { iosDriver } from '../skills/uxmate/scripts/lib/drivers/ios.mjs';
import { preparePhone, SIGN_IN_PHONE } from '../skills/uxmate/scripts/lib/drivers/simulator.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { awaitSignIn, serveLive, serving, showSignIn, takeOver } from '../skills/uxmate/scripts/lib/live.mjs';
import { confirmSignIn, forgetSession, signedInPhone, signInStatus } from '../skills/uxmate/scripts/lib/session.mjs';
import { serveSignIn } from '../skills/uxmate/scripts/lib/signin.mjs';
import { writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, PNG, step, tempProject } from './helpers.mjs';

const ios = { bundleId: 'test.tidy', appPath: 'Tidy.app', device: 'iPhone 17', testBackendConfirmed: true };
const project = (more = {}) => tempProject(undefined, { platform: 'ios', ios, ...more });
const until = async (what, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) { const v = await what(); if (v) return v; } assert.fail(`never happened: ${what}`); };
const build = { app: '/builds/Tidy.app', bundleId: 'test.tidy' };

/** A pretend simctl that keeps track of simulators. `shared` clones keep using the original's files until the app is installed again. */
function mac() {
  const phones = new Map(), ran = [];
  let n = 0;
  const id = () => `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  const type = { identifier: 'type.17', name: 'iPhone 17', productFamily: 'iPhone' };
  const runtime = { identifier: 'x.iOS-27-3', version: '27.3', isAvailable: true, supportedDeviceTypes: [type] };
  const sim = async (cmd, ...a) => {
    ran.push([cmd, ...a].join(' '));
    if (cmd === 'list' && a[1] === 'runtimes') return JSON.stringify({ runtimes: [runtime] });
    if (cmd === 'list') return JSON.stringify({ devices: { [runtime.identifier]: [...phones.values()] } });
    if (cmd === 'create') { const udid = id(); phones.set(udid, { udid, name: a[0], state: 'Shutdown', isAvailable: true, deviceTypeIdentifier: a[1], files: udid }); return udid; }
    const phone = phones.get(a[0]);
    if (!phone) throw Error(`No simulator ${a[0]} for ${cmd}`);
    if (cmd === 'clone') {
      if (phone.state === 'Booted') throw Error('Unable to clone device in current state: Booted');
      const udid = id(); phones.set(udid, { ...phone, udid, name: a[1] }); return udid;
    }
    if (cmd === 'bootstatus') phone.state = 'Booted';
    if (cmd === 'shutdown' && phone.state === 'Shutdown') throw Error('Unable to shutdown device in current state: Shutdown');
    if (cmd === 'shutdown') phone.state = 'Shutdown';
    if (cmd === 'delete') phones.delete(a[0]);
    if (cmd === 'install') phone.files = phone.udid;
    if (cmd === 'get_app_container') return `/Devices/${phone.files}/data/Containers/Data/Application/A`;
    if (cmd === 'io') writeFileSync(a[2], PNG);
    return '';
  };
  return { sim, phones, ran, names: () => [...phones.values()].map(p => p.name) };
}
/** Runs the sign-in process inside this one, on the pretend Mac. */
async function signingIn(t, dir, m, more = {}) {
  const ended = serveSignIn(dir, { phone: { sim: m.sim, show: async () => { m.shown = true; }, verify: () => build }, ...more });
  t.after(async () => { await forgetSession(dir); await ended; });
  await until(async () => m.shown && !(await signInStatus(dir)).checking);
  return { ended };
}

test('the person signs in once by hand, and the simulator is kept for this audit only', async t => {
  const dir = project(), m = mac(), { ended } = await signingIn(t, dir, m);
  assert.ok(m.shown);
  assert.deepEqual(m.names(), [SIGN_IN_PHONE]);
  assert.equal((await signInStatus(dir)).state, 'open');
  assert.equal(await signedInPhone(dir), undefined);
  await confirmSignIn(dir);
  await until(async () => (await signInStatus(dir)).state === 'done');
  const [phone] = m.phones.values();
  assert.equal(await signedInPhone(dir), phone.udid);
  assert.ok(!m.ran.some(r => r.startsWith('io ')), 'no picture, because iOS may be asking something over the app');
  assert.equal(phone.state, 'Shutdown', 'only a simulator that is off can be copied');
  assert.ok(m.ran.some(r => r.startsWith('install') && r.endsWith(build.app)));
  await forgetSession(dir);
  await ended;
  assert.equal(m.phones.size, 0);
  assert.ok(!existsSync(join(dir, '.uxmate', 'signin.json')));
});

test('a simulator that is closed or never signed in to is removed, and says why', async t => {
  const dir = project(), m = mac();
  await signingIn(t, dir, m);
  [...m.phones.values()][0].state = 'Shutdown';
  const { problem } = await until(async () => { const s = await signInStatus(dir); return s.state === 'idle' && s; });
  assert.match(problem, /closed before you were signed in/);
  assert.equal(m.phones.size, 0);

  const other = project(), n = mac();
  await signingIn(t, other, n, { wait: 200 });
  const late = await until(async () => { const s = await signInStatus(other); return s.state === 'idle' && s; });
  assert.match(late.problem, /Nobody finished signing in/);
  assert.equal(n.phones.size, 0);
});

test('closing the simulator right after signing in keeps the sign-in, once it is really off', async t => {
  const dir = project(), m = mac(), { sim } = m;
  let busy = false;
  m.sim = async (cmd, ...a) => {
    if (busy && cmd === 'list') { busy = false; throw Error('simctl did not answer'); }
    if (cmd !== 'shutdown') return sim(cmd, ...a);
    const phone = m.phones.get(a[0]); phone.state = 'Shutting Down'; busy = true; setTimeout(() => { phone.state = 'Shutdown'; }, 300);
    throw Error('Unable to shutdown device in current state: Shutting Down');
  };
  await signingIn(t, dir, m); await confirmSignIn(dir);
  await until(async () => (await signInStatus(dir)).state !== 'open');
  assert.deepEqual([(await signInStatus(dir)).state, [...m.phones.values()].map(p => p.state)], ['done', ['Shutdown']]);
});

test('a simulator that does not turn off says so, and is not kept', async t => {
  const dir = project(), m = mac(), { sim } = m;
  m.sim = async (cmd, ...a) => { if (cmd === 'shutdown') throw Error('It will not turn off'); return sim(cmd, ...a); };
  await signingIn(t, dir, m); await confirmSignIn(dir);
  assert.match((await until(async () => { const s = await signInStatus(dir); return s.state === 'idle' && s; })).problem, /will not turn off/);
  assert.equal(m.phones.size, 0);
});

test('a simulator left by a sign-in process that was stopped is removed', async () => {
  const dir = project(), m = mac(), phone = await m.sim('create', SIGN_IN_PHONE, 'type.17', 'x.iOS-27-3');
  writeState(dir, 'signin', { port: 9, token: 'gone', phone });
  await forgetSession(dir, m.sim);
  assert.equal(m.phones.size, 0);
  assert.ok(!existsSync(join(dir, '.uxmate', 'signin.json')));
});

test('signing in again removes the simulator of a sign-in process that was stopped', async t => {
  const dir = project(), m = mac(), left = await m.sim('create', SIGN_IN_PHONE, 'type.17', 'x.iOS-27-3');
  writeState(dir, 'signin', { port: 9, token: 'gone', phone: left });
  const { ended } = await signingIn(t, dir, m);
  assert.ok(!m.phones.has(left));
  assert.equal(m.phones.size, 1);
  await forgetSession(dir);
  await ended;
  assert.equal(m.phones.size, 0);
});

test('an audit works on a copy with its own files, and never on the signed-in simulator', async () => {
  const m = mac(), saved = await m.sim('create', SIGN_IN_PHONE, 'type.17', 'x.iOS-27-3');
  const copy = await preparePhone(build, ios, saved, m.sim);
  assert.notEqual(copy, saved);
  assert.equal(m.phones.get(copy).files, copy);
  assert.equal(m.phones.get(copy).state, 'Booted');
  assert.ok(!m.ran.some(r => r.startsWith('uninstall')));
  // Without its own files, the copy would change the original, so it is refused and removed.
  const stuck = async (cmd, ...a) => cmd === 'install' ? '' : m.sim(cmd, ...a);
  await assert.rejects(preparePhone(build, ios, saved, stuck), /own files/);
  assert.equal(m.phones.size, 2);
  await assert.rejects(preparePhone(build, { ...ios, device: 'iPhone 99' }, saved, m.sim), /iPhone 99/);
});

test('a signed-in app is never reset, and does not repeat the login steps', async () => {
  const ran = [];
  const api = { reinstall: async () => ran.push('reinstall'), mobile: async (name, args) => { ran.push(name + (args?.arguments?.join() ?? '')); return { bundleId: ios.bundleId }; },
    source: async () => ({ type: 'Application', rect: { x: 0, y: 0, width: 390, height: 844 }, children: [{ type: 'Button', label: 'Add', isVisible: '1', rect: { x: 0, y: 0, width: 40, height: 40 } }] }) };
  for (const signedIn of [true, false]) {
    ran.length = 0;
    const reinstall = iosDriver(api, { ios: { ...ios, resetStrategy: 'reinstall' } }, { signedIn });
    await reinstall.restart();
    assert.equal(ran.includes('reinstall'), !signedIn);
    const fixture = iosDriver(api, { ios: { ...ios, resetStrategy: 'fixture', fixtureArguments: ['--reset'] } }, { signedIn });
    ran.length = 0; await fixture.start();
    assert.equal(ran.some(r => r.includes('--reset')), !signedIn);
    assert.equal(fixture.signedIn, signedIn);
  }
});

test('a walk uses the sign-in, unless the workflow starts signed out', async () => {
  const dir = project({ login: [{ type: 'click', name: 'Log in' }] });
  writeState(dir, 'workflows', { workflows: [flow('in', { steps: [step('open', [], { action: { type: 'launch' } })] }), flow('out', { skipLogin: true, steps: [step('open', [], { action: { type: 'launch' } })] })] });
  const asked = [], acts = [];
  const open = async (d, c, { signedOut }) => { asked.push(!!signedOut); return { signedIn: !signedOut, start: async () => {}, close: async () => {}, settle: async () => {}, act: async a => { acts.push(a.name); return { ms: 1 }; }, logs: () => ({}), location: () => 'screen://a/b', tree: async () => [], size: async () => ({ width: 390, height: 844 }), screenshot: async f => writeFileSync(f, PNG) }; };
  await walk(dir, 'in', { open, approveActions: true });
  await walk(dir, 'out', { open, approveActions: true });
  assert.deepEqual(asked, [false, true]);
  assert.deepEqual(acts, []);
});

test('the live page opens the simulator and asks the person to say when they are in', async t => {
  const dir = project(), m = mac(), ended = serveLive(dir);
  t.after(async () => { await takeOver(dir); await ended; });
  const browser = await launchBrowser(dir); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const { port, token } = await until(() => serving(dir));
  await page.goto(`http://127.0.0.1:${port}/?t=${token}`);
  await until(async () => (await serving(dir))?.live.signIn?.state === 'none');
  assert.equal(await page.locator('.gate').count(), 0, 'an app that needs no sign-in is not asked about it');
  await showSignIn(dir);
  await assert.rejects(awaitSignIn(dir, () => {}, 600), /live page/);
  const go = page.getByRole('button', { name: 'Open the simulator' });
  await go.waitFor();
  assert.equal(await page.getByLabel('Sign-in page').count(), 0, 'an iPhone app has no address');
  // The page starts the process itself. Have the pretend Mac in its place already, as the person would find it.
  await signingIn(t, dir, m);
  const done = page.getByRole('button', { name: 'I’m signed in' });
  await done.waitFor();
  assert.match(await page.locator('.gate').innerText(), /UXMate sign-in/);
  await assert.rejects(awaitSignIn(dir, () => {}, 600), /--done/);
  await done.click();
  await page.getByText('You’re in').waitFor(); await page.getByText('The simulator closed on purpose.').first().waitFor();
  await page.locator('#wait .caption').getByText('You’re signed in, and the simulator closed on purpose.').waitFor({ timeout: 10000 });
  assert.equal((await signInStatus(dir)).state, 'done');
  assert.ok(!existsSync(join(dir, '.uxmate', 'live-first.png')));
});

test('the live page shows an iPhone screen in full inside a phone, and a web page as before', async t => {
  const browser = await launchBrowser(project()); t.after(() => browser.close());
  const phone = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3 }), shot = await phone.screenshot();
  for (const [dir, ios] of [[project(), true], [tempProject('http://127.0.0.1:9'), false]]) {
    const ended = serveLive(dir); t.after(async () => { await takeOver(dir); await ended; });
    writeFileSync(join(dir, '.uxmate', 'live-first.png'), shot);
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' }), { port, token } = await until(() => serving(dir));
    await page.goto(`http://127.0.0.1:${port}/?t=${token}`);
    if (!ios) { await page.locator('.frame.first').waitFor({ state: 'attached' }); assert.equal(await page.locator('html[data-ios]').count(), 0); continue; }
    await page.locator('.frame.first.in.island').waitFor(); await page.getByText('This is only a picture of your app, so nothing on it can be pressed.').waitFor();
    const frame = await page.locator('.frame.first').boundingBox(), caption = await page.locator('#wait .caption').boundingBox(), dock = await page.locator('#dock').boundingBox();
    assert.ok(caption.y >= frame.y + frame.height && caption.y + caption.height <= dock.y, 'the words sit under the phone, clear of the bar');
    const { width, height } = await page.locator('.frame.first img').boundingBox();
    assert.ok(Math.abs(width / height - 402 / 874) < .01, `${width} by ${height} cuts the screen off`);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('#wait .frame')].filter(f => f.offsetParent).every(f => f.offsetHeight > f.offsetWidth * 1.8)), 'the empty places are phones too');
  }
});
