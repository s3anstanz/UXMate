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
  script(join(dir, 'bin/xcrun'), `const [, command, ...args] = process.argv.slice(2);
require('fs').appendFileSync(${JSON.stringify(log)}, command + ' ' + args.join(' ') + '\\n');
if (command === 'list') console.log(JSON.stringify(${JSON.stringify(lists)}[args.at(-1)]));
if (command === 'create') console.log('${UDID}');`);
  script(join(dir, 'node_modules/.bin/appium'), `require('fs').appendFileSync(${JSON.stringify(log)}, 'appium ' + process.pid + '\\n');
require('http').createServer((q, r) => r.end(JSON.stringify({ value: q.url === '/status' ? { ready: true } : { sessionId: 's' } }))).listen(process.argv[5], '127.0.0.1');`);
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
