import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { preparePhone, removePhone, simctl } from './simulator.mjs';

/** The pinned Appium install that drives the simulator. */
export const toolsFolder = () =>
  resolve(process.env.UXMATE_IOS_TOOLS || fileURLToPath(new URL('../../../ios-tools', import.meta.url)));
const appium = () => join(toolsFolder(), 'node_modules/.bin/appium');
export const hasTools = () =>
  existsSync(appium()) && existsSync(join(toolsFolder(), 'node_modules/appium-xcuitest-driver'));

async function port() {
  const socket = createServer();
  await new Promise((done, reject) => socket.once('error', reject).listen(0, '127.0.0.1', done));
  const number = socket.address().port;
  await new Promise((done) => socket.close(done));
  return number;
}

export function transport(address) {
  return async function request(path, body, method = body ? 'POST' : 'GET', timeout = 35000) {
    const response = await fetch(address + path, {
      method,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const { value } = await response.json();
    // Driver errors can echo typed values and page content.
    if (!response.ok || value?.error)
      throw Error('Appium request failed (' + response.status + ') on ' + path.split('/').at(-1));
    return value;
  };
}

export function sessionApi(request, id) {
  const call = (path, body) => request('/session/' + id + path, body);
  const mobile = (name, args = {}) => call('/execute/sync', { script: 'mobile: ' + name, args: [args] });
  return {
    call,
    mobile,
    async source() {
      const tree = await mobile('source', {
        format: 'json',
        excludedAttributes:
          'customActions,traits,nativeFrame,frame,focused,accessible,nativeAccessibilityElement,placeholderValue,minValue,maxValue',
      });
      return typeof tree === 'string' ? JSON.parse(tree) : tree;
    },
  };
}

let stopping = false;

// Each path owns a simulator: a new one, or a copy of the one the person signed in on.
export async function startSession(build, ios, recheck, signedIn) {
  const tools = toolsFolder(), executable = appium();
  if (stopping) throw Error('The run was stopped');
  if (!hasTools()) throw Error('Appium is not installed. Run "uxmate setup-ios" to see how to add it');
  const address = 'http://127.0.0.1:' + (await port());
  const request = transport(address);
  let server, id, udid, preparing;
  // Someone who cancels a run must not be left with a simulator and Appium that nothing uses any more.
  const stop = async (signal) => {
    stopping = true; // so the run does not go on with a new simulator meanwhile
    udid ??= await preparing?.catch(() => undefined);
    await close().catch(() => {});
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  const signals = ['SIGINT', 'SIGTERM'];
  async function close() {
    if (id) await request('/session/' + id, undefined, 'DELETE', 30000).catch(() => {});
    server?.kill();
    try {
      if (udid) await removePhone(udid);
      udid = undefined;
    } finally {
      for (const signal of signals) process.off(signal, stop);
    }
  }
  try {
    for (const signal of signals) process.once(signal, stop);
    preparing = preparePhone(build, ios, signedIn);
    udid = await preparing;
    server = spawn(
      executable,
      ['--address', '127.0.0.1', '--port', new URL(address).port, '--log-level', 'error'],
      { cwd: tools, env: { ...process.env, APPIUM_HOME: tools }, stdio: 'ignore' },
    );
    let failed = false;
    server.once('error', () => {
      failed = true;
    });
    for (let n = 0; ; n++) {
      if (failed || server.exitCode !== null || n >= 60)
        throw Error('Local Appium server failed to start');
      if ((await request('/status', undefined, 'GET', 1500).catch(() => null))?.ready) break;
      await sleep(400);
    }
    recheck();
    const caps = {
      platformName: 'iOS',
      'appium:automationName': 'XCUITest',
      'appium:udid': udid,
      // A copy already has the app. Appium would clear a sign-in if it installed or reset it.
      ...(signedIn ? { 'appium:noReset': true } : { 'appium:app': build.app }),
      'appium:bundleId': build.bundleId,
      'appium:autoLaunch': false,
      'appium:fullReset': !signedIn && ios.resetStrategy === 'reinstall',
      'appium:wdaLocalPort': await port(),
      'appium:mjpegServerPort': await port(),
      'appium:derivedDataPath': join(tools, 'node_modules/.cache/WDA'),
      'appium:connectHardwareKeyboard': false,
      'appium:forceSimulatorSoftwareKeyboardPresence': true,
      'appium:wdaLaunchTimeout': 180000,
    };
    id = (await request('/session', { capabilities: { alwaysMatch: caps } }, 'POST', 420000)).sessionId;
    return {
      ...sessionApi(request, id),
      close,
      async reinstall() {
        recheck();
        await simctl('uninstall', udid, build.bundleId);
        await simctl('install', udid, build.app);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
