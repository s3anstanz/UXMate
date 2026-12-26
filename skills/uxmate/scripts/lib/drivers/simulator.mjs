import { execFile, spawn } from 'node:child_process';

/**
 * Runs one simctl command. It must not block, because the sign-in process answers other commands meanwhile.
 * Ctrl+C reaches every program a terminal started, so each command gets a group of its own. Otherwise a second
 * Ctrl+C would stop the command that is removing a simulator. While a command starts, it is not in its group yet.
 * A Ctrl+C at that moment stops it before it did anything, so it runs once more.
 */
export const simctl = (...args) => run(args).catch(e => { if (e.signal !== 'SIGINT') throw e; return run(args); });
const run = args => new Promise((done, fail) => {
  const child = spawn('xcrun', ['simctl', ...args], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 });
  let out = '', said = '';
  child.stdout.setEncoding('utf8').on('data', text => { out += text; });
  child.stderr.setEncoding('utf8').on('data', text => { said += text; });
  child.once('error', fail);
  child.once('close', (code, signal) => code === 0 ? done(out.trim()) : fail(Object.assign(Error(`Command failed: xcrun simctl ${args.join(' ')}\n${said}`), { signal })));
});

/** The simulator the person signs in on. They pick it out by this name. */
export const SIGN_IN_PHONE = 'UXMate sign-in';

async function modelFor(ios, sim) {
  const runtimes = JSON.parse(await sim('list', '-j', 'runtimes'))
    .runtimes.filter(r => r.isAvailable && r.identifier.includes('.iOS-'))
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  for (const runtime of runtimes) {
    const type = runtime.supportedDeviceTypes?.find(t => t.name === ios.device && t.productFamily === 'iPhone');
    if (type) return { type, runtime };
  }
  throw Error('No installed simulator runtime supports ' + ios.device);
}

/** Turns a simulator off and deletes it. */
export async function removePhone(udid, sim = simctl) {
  await sim('shutdown', udid).catch(() => {}); // it may be off already
  await sim('delete', udid);
}

const stateNow = async (udid, sim) => Object.values(JSON.parse(await sim('list', '-j', 'devices')).devices).flat().find(d => d.udid === udid)?.state;
export const isBooted = async (udid, sim = simctl) => await stateNow(udid, sim) === 'Booted';

/** Turns a simulator off, and waits until it really is. The person may be closing it by hand, which is just as good. */
export async function turnOff(udid, sim = simctl, wait = 30000) {
  const problem = await sim('shutdown', udid).then(() => null, e => e);
  for (const end = Date.now() + wait; ; await new Promise(r => setTimeout(r, 250))) {
    const state = await stateNow(udid, sim).catch(() => 'unknown'); // a busy Mac may not answer once
    if (state === 'Shutdown') return;
    if (problem && !['Shutting Down', 'unknown'].includes(state) || Date.now() > end) throw problem ?? Error('The simulator did not turn off');
  }
}

/** Creates and starts a simulator. Never select one by its display name, because it could be the person's own. */
async function startPhone(ios, sim, make) {
  const { type, runtime } = await modelFor(ios, sim);
  const udid = await make(type, runtime);
  if (!/^[a-f0-9-]{36}$/i.test(udid)) throw Error('Invalid simulator identifier');
  try {
    const devices = JSON.parse(await sim('list', '-j', 'devices')).devices[runtime.identifier];
    if (!devices?.some(d => d.udid === udid && d.isAvailable && d.deviceTypeIdentifier === type.identifier)) throw Error('Could not verify the new simulator');
    await sim('bootstatus', udid, '-b');
    return udid;
  } catch (e) {
    await removePhone(udid, sim).catch(() => {});
    throw e;
  }
}

export const newPhone = (name, ios, sim = simctl) => startPhone(ios, sim, (type, runtime) => sim('create', name, type.identifier, runtime.identifier));

/**
 * A simulator for one path: a new one, or a copy of the one the person signed in on. A copied app goes on using the
 * original's files until it is installed again over the top, so a walk could sign the original out.
 */
export async function preparePhone(build, ios, signedIn, sim = simctl) {
  if (!signedIn) return newPhone('UXMate Walk', ios, sim);
  const udid = await startPhone(ios, sim, () => sim('clone', signedIn, 'UXMate Walk'));
  try {
    await sim('install', udid, build.app);
    if (!(await sim('get_app_container', udid, build.bundleId, 'data')).includes(udid)) throw Error('The copied simulator does not have its own files, so it was not used');
    return udid;
  } catch (e) {
    await removePhone(udid, sim).catch(() => {});
    throw e;
  }
}

/** Brings the simulators into view. Newer versions of Xcode show them in Device Hub, which cannot be told which one to show. */
export const showPhone = udid => new Promise(done => {
  execFile('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', udid], e => e ? execFile('open', ['-a', 'DeviceHub'], () => done()) : done());
});
