import { execFile } from 'node:child_process';
import { hasTools, toolsFolder } from './drivers/appium.mjs';

const DOWNLOAD_GB = 9; // The iOS 27.3 runtime takes about this much once installed.

export const runProgram = (command, args) => new Promise(done => {
  execFile(command, args, { maxBuffer: 64e6 }, (e, out, err) => done({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${out}${e ? err || e.message : ''}` }));
});

const parse = text => { try { return JSON.parse(text); } catch { return {}; } };
const byVersion = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/** The installed iOS versions, oldest first. */
const installedRuntimes = async run => (parse((await run('xcrun', ['simctl', 'list', '-j', 'runtimes'])).out).runtimes ?? [])
  .filter(r => r.isAvailable && r.identifier && (r.platform === 'iOS' || /iOS/.test(r.identifier))).sort((a, b) => byVersion(a.version, b.version));
const phonesOn = runtime => (runtime?.supportedDeviceTypes ?? []).filter(t => t.productFamily === 'iPhone').map(t => t.name).sort(byVersion);
/** The newest plain iPhone, such as "iPhone 17", on the newest iOS version. */
const newestPhone = runtimes => { const phones = phonesOn(runtimes.at(-1)); return phones.filter(n => /^iPhone \d+$/.test(n)).at(-1) ?? phones.at(-1); };

/** The iPhone model to audit on: the one asked for, if an installed iOS version has it, or the newest plain one. */
export async function choosePhone(wanted, run = runProgram) {
  const runtimes = await installedRuntimes(run), all = [...new Set(runtimes.flatMap(phonesOn))].sort(byVersion);
  if (!all.length) throw new Error('No iPhone simulator is installed. Run "uxmate setup-ios" to see what is missing.');
  if (wanted && !all.includes(wanted)) throw new Error(`This Mac cannot simulate "${wanted}". Choose one of: ${all.join(', ')}`);
  return wanted ?? newestPhone(runtimes);
}

/** Looks at each requirement in order and explains the first one that is missing. Changes nothing. */
export async function checkIos(run = runProgram, platform = process.platform, installed = hasTools) {
  const checks = [];
  const pass = (id, detail) => checks.push({ id, ok: true, detail });
  const stop = (id, detail, fix) => { checks.push({ id, ok: false, detail, fix }); return { ready: false, checks }; };

  if (platform !== 'darwin') return stop('mac', 'This is not a Mac', { needs: 'person', explain: 'iOS simulators only run on a Mac. Use a Mac for iOS, or audit the web app here.' });
  pass('mac', 'This is a Mac');

  const app = (await run('ls', ['/Applications'])).out.split('\n').filter(n => /^Xcode.*\.app$/.test(n)).sort()[0];
  const selected = (await run('xcode-select', ['-p'])).out.trim();
  const usable = /\.app\/Contents\/Developer\/?$/.test(selected);
  if (!app && !usable) return stop('xcode', 'Xcode is not installed', { needs: 'person', explain: 'Install Xcode from the App Store, then run this again. It is free, but needs your Apple sign-in and several GB of space: https://apps.apple.com/app/xcode/id497799835' });
  pass('xcode', 'Xcode is installed');

  if (!usable) {
    const command = `sudo xcode-select -s "/Applications/${app}"`;
    return stop('selected', 'Your Mac is using the smaller command-line tools, which have no simulator', { needs: 'person', command, explain: `Run this yourself, since it asks for your Mac password:\n  ${command}` });
  }
  pass('selected', `Using ${selected}`);

  if ((await run('xcodebuild', ['-checkFirstLaunchStatus'])).code !== 0) {
    const command = 'sudo xcodebuild -runFirstLaunch';
    return stop('first-launch', 'Xcode has not finished setting up', { needs: 'person', command, explain: `Run this yourself. It asks for your Mac password and accepts Apple's license for Xcode:\n  ${command}` });
  }
  pass('first-launch', 'Xcode is set up');

  const runtimes = await installedRuntimes(run);
  const runtime = runtimes.at(-1);
  if (!runtime) {
    const free = Math.floor(Number((await run('df', ['-k', '/'])).out.trim().split('\n').at(-1).split(/\s+/)[3]) / 1048576);
    if (free < DOWNLOAD_GB * 2) return stop('runtime', 'No iOS simulator software is installed', { needs: 'person', explain: `The iOS simulator needs about ${DOWNLOAD_GB} GB, plus room to unpack. You have ${free} GB free. Free up space, then run this again.` });
    return stop('runtime', 'No iOS simulator software is installed', { needs: 'approval', command: ['xcodebuild', '-downloadPlatform', 'iOS'], explain: `Download the iOS simulator from Apple. It takes about ${DOWNLOAD_GB} GB, and you have ${free} GB free.` });
  }
  pass('runtime', `iOS ${runtime.version} is installed`);

  const phone = newestPhone(runtimes);
  if (!phone) return stop('phone', 'No iPhone model works with this iOS version', { needs: 'person', explain: 'Open Xcode, then Settings, then Components, and reinstall the iOS simulator.' });
  pass('phone', `${phone} can be simulated`);

  if (!installed()) {
    const folder = toolsFolder();
    return stop('tools', 'Appium, which operates the simulator, is not installed', { needs: 'approval', command: ['npm', 'ci', '--prefix', folder], explain: `Install Appium with npm. It takes about 150 MB, all inside ${folder}` });
  }
  pass('tools', 'Appium is installed');
  return { ready: true, checks, phone };
}

/** Performs approved installs until everything is ready or a person is needed. */
export async function fixNext(run = runProgram, platform = process.platform, { yes = false, onStep = () => {}, hasTools: installed = hasTools } = {}) {
  for (const done = new Set(); ;) {
    const result = await checkIos(run, platform, installed);
    const step = result.checks.at(-1);
    if (result.ready || step.fix.needs === 'person' || !yes) return result;
    if (done.has(step.id)) throw new Error(`"${step.fix.explain}" finished, but did not work. ${step.detail}.`);
    done.add(step.id);
    onStep(step.fix.explain);
    const [command, ...args] = step.fix.command;
    const { code, out } = await run(command, args);
    if (code !== 0) throw new Error(`This step failed: ${step.fix.explain}\n${out.trim()}`);
  }
}
