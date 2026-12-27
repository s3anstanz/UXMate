import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { tempDir } from './helpers.mjs';

const UDID = '0A0A0A0A-1111-2222-3333-444444444444';
const appium = new URL('../skills/uxmate/scripts/lib/drivers/appium.mjs', import.meta.url).href;

/** Stand-ins for Xcode's simulator command and Appium, which write down what happens to them. */
function fakeTools() {
  const dir = tempDir(), log = join(dir, 'log'), type = { identifier: 'type', name: 'iPhone 17', productFamily: 'iPhone' };
  const script = (path, code) => { writeFileSync(path, `#!${process.execPath}\n${code}`); chmodSync(path, 0o755); };
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
  mkdirSync(join(dir, 'node_modules/appium-xcuitest-driver'));
  writeFileSync(join(dir, 'package.json'), '{"type":"commonjs"}');
  writeFileSync(log, '');
  const lists = {
    runtimes: { runtimes: [{ identifier: 'com.apple.iOS-27', version: '27.3', isAvailable: true, supportedDeviceTypes: [type] }] },
    devices: { devices: { 'com.apple.iOS-27': [{ udid: UDID, isAvailable: true, deviceTypeIdentifier: 'type' }] } },
  };
  script(join(dir, 'bin/xcrun'), `const [, command, ...args] = process.argv.slice(2), killed = ${JSON.stringify(join(dir, 'killed'))};
if (command === process.env.KILLED && !require('fs').existsSync(killed)) { require('fs').writeFileSync(killed, ''); process.kill(process.pid, 'SIGINT'); }
require('fs').appendFileSync(${JSON.stringify(log)}, command + ' ' + args.join(' ') + '\\n');
if (command === 'list') console.log(JSON.stringify(${JSON.stringify(lists)}[args.at(-1)]));
if (command === 'create') console.log('${UDID}');
if (command === process.env.SLOW) setTimeout(() => require('fs').appendFileSync(${JSON.stringify(log)}, command + ' ended\\n'), 1000);`);
  script(join(dir, 'node_modules/.bin/appium'), `require('fs').appendFileSync(${JSON.stringify(log)}, 'appium ' + process.pid + '\\n');
require('http').createServer((q, r) => {
  const answer = (code, value) => { r.statusCode = code; r.end(JSON.stringify({ value })); };
  if (q.url.endsWith('/slow')) return (global.waiting = answer);
  if (q.method === 'DELETE') global.waiting?.(404, { error: 'invalid session id' });
  answer(200, q.url === '/status' ? { ready: true } : { sessionId: 's' });
}).listen(process.argv[5], '127.0.0.1');`);
  return { dir, log: () => readFileSync(log, 'utf8') };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`an iPhone run stopped with ${signal} takes its simulator and Appium with it`, { skip: process.platform === 'win32' && 'iPhone audits need a Mac', timeout: 20000 }, async (t) => {
    const { dir, log } = fakeTools();
    const child = spawn(process.execPath, ['--input-type=module', '-e', `import { startSession } from ${JSON.stringify(appium)};
await startSession({ app: 'x.app', bundleId: 'x' }, { device: 'iPhone 17' }, () => {});
console.log('ready'); setInterval(() => {}, 1000);`], { env: { ...process.env, UXMATE_IOS_TOOLS: dir, PATH: join(dir, 'bin') + delimiter + process.env.PATH }, stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => child.kill('SIGKILL'));
    await new Promise((done) => child.stdout.once('data', done));
    const pid = Number(log().match(/appium (\d+)/)[1]);
    const ended = new Promise((done) => child.once('exit', (code) => done(code)));
    child.kill(signal);
    assert.equal(await ended, signal === 'SIGINT' ? 130 : 143);
    assert.ok(log().includes(`delete ${UDID}`), log());
    for (let n = 0; n < 20 && alive(pid); n++) await sleep(50);
    assert.equal(alive(pid), false);
  });
}

/** Starts a run in a group of its own, so a signal can reach all of its programs, as Ctrl+C in a terminal does. */
function startRun(t, { dir }, env, then = '') {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { startSession } from ${JSON.stringify(appium)};
try { const s = await startSession({ app: 'x.app', bundleId: 'x' }, { device: 'iPhone 17' }, () => {}); console.log('ready'); ${then} } catch (e) { console.log('FAILED ' + e.message); }
setInterval(() => {}, 1000);`], { detached: true, env: { ...process.env, ...env, UXMATE_IOS_TOOLS: dir, PATH: join(dir, 'bin') + delimiter + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] });
  const run = { said: '', ended: new Promise((done) => child.once('exit', (code) => done(code))), ctrlC: () => process.kill(-child.pid, 'SIGINT') };
  for (const out of [child.stdout, child.stderr]) out.setEncoding('utf8').on('data', (text) => { run.said += text; });
  t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ } });
  return run;
}
const until = async (what) => { for (let n = 0; n < 400; n++) { if (what()) return; await sleep(20); } assert.fail(`never happened: ${what}`); };
const onMac = { skip: process.platform === 'win32' && 'iPhone audits need a Mac', timeout: 20000 };

for (const slow of ['create', 'bootstatus', 'delete']) {
  test(`Ctrl+C pressed twice during a slow "${slow}" still removes the simulator`, onMac, async (t) => {
    const tools = fakeTools(), run = startRun(t, tools, { SLOW: slow });
    if (slow === 'delete') { await until(() => run.said.includes('ready')); run.ctrlC(); }
    await until(() => tools.log().includes(`${slow} `));
    if (slow !== 'delete') run.ctrlC();
    await until(() => run.said.includes('Stopping.'));
    run.ctrlC();
    assert.equal(await run.ended, 130);
    assert.ok(tools.log().includes(`delete ${UDID}`), tools.log());
    if (slow === 'delete') assert.match(tools.log(), /delete ended/);
    assert.match(run.said, /Still removing/);
    assert.doesNotMatch(run.said, /FAILED/);
  });
}

test('a second Ctrl+C that stops the removal as it starts does not leave the simulator behind', onMac, async (t) => {
  const tools = fakeTools(), run = startRun(t, tools, { KILLED: 'delete' });
  await until(() => run.said.includes('ready'));
  run.ctrlC();
  assert.equal(await run.ended, 130);
  assert.ok(tools.log().includes(`delete ${UDID}`), tools.log());
  assert.doesNotMatch(run.said, /could not be removed/);
});

test('a canceled run does not report the request that the cancel cut off', onMac, async (t) => {
  const tools = fakeTools(), run = startRun(t, tools, {}, "await s.call('/slow');");
  await until(() => run.said.includes('ready'));
  await sleep(200);
  run.ctrlC();
  assert.equal(await run.ended, 130);
  assert.match(run.said, /Stopping\. The temporary simulator is removed first/);
  assert.doesNotMatch(run.said, /FAILED|404/);
});
