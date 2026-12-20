import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { probe, controls } from './probe.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const root = process.cwd();
const output = 'build/run-' + Date.now();
mkdirSync(output, { recursive: true });
console.log(output);
const bundleId = 'org.uxmate.sample.tidy';
const sim = (...args) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 120000 }).trim();
const save = (name, data) => writeFileSync(output + '/' + name + '.json', JSON.stringify(data, null, 2));
async function port() {
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const number = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return number;
}
const address = 'http://127.0.0.1:' + (await port());
let session, server, udid;
async function request(path, body, method = body ? 'POST' : 'GET', timeout = 35000) {
  const response = await fetch(address + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const { value } = await response.json();
  if (!response.ok) throw Error(value.message.slice(0, 900));
  return value;
}
const call = (path, body) => request('/session/' + session + path, body);
const mobile = (name, args = {}) => call('/execute/sync', { script: 'mobile: ' + name, args: [args] });
async function source() {
  const result = await mobile('source', { format: 'json' });
  return typeof result === 'string' ? JSON.parse(result) : result;
}
async function run() {
  udid = sim(
    'create',
    'UXMate Tidy experiment',
    'com.apple.CoreSimulator.SimDeviceType.iPhone-16',
    'com.apple.CoreSimulator.SimRuntime.iOS-27-3',
  );

  sim('bootstatus', udid, '-b');
  const log = openSync(output + '/appium.log', 'w', 0o600);
  server = spawn(
    'node_modules/.bin/appium',
    ['--address', '127.0.0.1', '--port', new URL(address).port],
    {
      cwd: root + '/tools',
      env: { ...process.env, APPIUM_HOME: root + '/tools' },
      stdio: ['ignore', log, log],
    },
  );
  server.on('error', (e) => console.error(e.message));
  for (let n = 0; n < 60; n++) {
    if (server.exitCode !== null) throw Error('Appium exited');
    if (await request('/status').catch(() => false)) break;
    await sleep(500);
  }

  console.log('Starting session');
  const caps = {
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:udid': udid,
    'appium:app': root + '/build/Tidy.app',
    'appium:bundleId': bundleId,
    'appium:autoLaunch': false,
    'appium:wdaLocalPort': await port(),
    'appium:mjpegServerPort': await port(),
    'appium:derivedDataPath': root + '/build/WDA',
    'appium:connectHardwareKeyboard': false,
    'appium:forceSimulatorSoftwareKeyboardPresence': true,
    'appium:wdaLaunchTimeout': 150000,
  };
  session = (await request('/session', { capabilities: { alwaysMatch: caps } }, 'POST', 420000))
    .sessionId;
  await mobile('launchApp', { bundleId, arguments: ['--reset'] });
  await sleep(1000);
  try {
    await probe({ call, mobile, source, save, output, bundleId });
  } catch (error) {
    const active = await mobile('activeAppInfo').catch(() => null);
    if (active?.bundleId === bundleId) {
      save('failure', controls(await source()));
      writeFileSync(output + '/failure.png', Buffer.from(await call('/screenshot'), 'base64'));
    }
    throw error;
  }
}
try {
  await run();
} finally {
  if (session)
    await request('/session/' + session, undefined, 'DELETE', 30000).catch((e) =>
      console.error(e.message),
    );
  server?.kill();
  if (udid) {
    try {
      sim('shutdown', udid);
    } finally {
      sim('delete', udid);
    }
  }
}
