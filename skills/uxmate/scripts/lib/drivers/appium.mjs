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
    let response, value;
    try {
      response = await fetch(address + path, {
        method,
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      ({ value } = await response.json());
    } catch (e) {
      if (e.name !== 'TimeoutError') throw e;
      throw Error(
        `The simulator took longer than ${Math.round(timeout / 1000)} seconds to answer. This Mac may be busy. Close other simulators and apps, then try again`,
        { cause: e },
      );
    }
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

let stopping = false, halt;
const halted = new Promise((_, fail) => { halt = fail; });
halted.catch(() => {});

/** simctl for a run that can be canceled. A command that makes or removes a simulator always ends, so none is lost track of. */
const cancelable = (...args) => {
  const removing = ['shutdown', 'delete'].includes(args[0]);
  if (stopping && !removing) return halted;
  const running = simctl(...args);
  return removing || ['create', 'clone'].includes(args[0]) ? running : Promise.race([running, halted]);
};
/** Once a run is canceled, whatever it was waiting for never comes back, so it cannot report a failure that only the cancel caused. */
async function unlessStopped(work) {
  try { return await work; } finally { if (stopping) await new Promise(() => {}); }
}

// Each path owns a simulator: a new one, or a copy of the one the person signed in on.
export async function startSession(build, ios, recheck, signedIn) {
  const tools = toolsFolder(), executable = appium();
  await unlessStopped();
  if (!hasTools()) throw Error('Appium is not installed. Run "uxmate setup-ios" to see how to add it');
  const address = 'http://127.0.0.1:' + (await port());
  const request = transport(address);
  const ask = (...args) => unlessStopped(request(...args));
  let server, id, udid, preparing, closing;
  // Someone who cancels a run must not be left with a simulator and Appium that nothing uses any more.
  const stop = async (signal) => {
    if (stopping) return console.error('Still removing the temporary simulator. This ends by itself.');
    stopping = true;
    console.error('Stopping. The temporary simulator is removed first, which can take a moment.');
    halt(Error('The run was stopped'));
    udid ??= await preparing?.catch(() => undefined);
    await close().catch(() => console.error(`The temporary simulator could not be removed. Run "xcrun simctl delete ${udid}".`));
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  const signals = ['SIGINT', 'SIGTERM'];
  const close = () => (closing ??= shutDown());
  async function shutDown() {
    if (id) await request('/session/' + id, undefined, 'DELETE', 30000).catch(() => {});
    server?.kill();
    try {
      if (udid) await removePhone(udid);
    } finally {
      // While a canceled run ends, another Ctrl+C must not end it sooner.
      if (!stopping) for (const signal of signals) process.off(signal, stop);
    }
  }
  try {
    for (const signal of signals) process.on(signal, stop);
    preparing = preparePhone(build, ios, signedIn, cancelable);
    udid = await unlessStopped(preparing);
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
      if ((await ask('/status', undefined, 'GET', 1500).catch(() => null))?.ready) break;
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
    id = (await ask('/session', { capabilities: { alwaysMatch: caps } }, 'POST', 420000)).sessionId;
    return {
      ...sessionApi(ask, id),
      close,
      async reinstall() {
        recheck();
        await unlessStopped(cancelable('uninstall', udid, build.bundleId));
        await unlessStopped(cancelable('install', udid, build.app));
      },
    };
  } catch (error) {
    await unlessStopped();
    await close();
    throw error;
  }
}
