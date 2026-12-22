import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const sim = (...args) =>
  execFileSync('xcrun', ['simctl', ...args], {
    encoding: 'utf8',
    timeout: 180000,
    maxBuffer: 16e6,
  }).trim();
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

// Each path owns a fresh simulator. Never select a device by its display name.
export async function startSession(build, ios, recheck) {
  const tools = toolsFolder(), executable = appium();
  if (!hasTools()) throw Error('Appium is not installed. Run "uxmate setup-ios" to see how to add it');
  const runtimes = JSON.parse(sim('list', '-j', 'runtimes'))
    .runtimes.filter((r) => r.isAvailable && r.identifier.includes('.iOS-'))
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  const runtime = runtimes.find((r) =>
    r.supportedDeviceTypes?.some((t) => t.name === ios.device && t.productFamily === 'iPhone'),
  );
  if (!runtime) throw Error('No installed simulator runtime supports ' + ios.device);
  const type = runtime.supportedDeviceTypes.find((t) => t.name === ios.device);
  const address = 'http://127.0.0.1:' + (await port());
  const request = transport(address);
  let server, id, udid;
  async function close() {
    if (id) await request('/session/' + id, undefined, 'DELETE', 30000).catch(() => {});
    server?.kill();
    if (udid) {
      try {
        sim('shutdown', udid);
      } catch {
        /* may still be powered off */
      }
      sim('delete', udid);
      udid = undefined;
    }
  }
  try {
    const created = sim('create', 'UXMate Walk', type.identifier, runtime.identifier);
    if (!/^[a-f0-9-]{36}$/i.test(created)) throw Error('Invalid simulator identifier');
    udid = created;
    const devices = JSON.parse(sim('list', '-j', 'devices')).devices[runtime.identifier];
    if (
      !devices?.some(
        (d) => d.udid === udid && d.isAvailable && d.deviceTypeIdentifier === type.identifier,
      )
    )
      throw Error('Could not verify the new simulator');
    sim('bootstatus', udid, '-b');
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
      'appium:app': build.app,
      'appium:bundleId': build.bundleId,
      'appium:autoLaunch': false,
      'appium:fullReset': ios.resetStrategy === 'reinstall',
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
      reinstall() {
        recheck();
        sim('uninstall', udid, build.bundleId);
        sim('install', udid, build.app);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
