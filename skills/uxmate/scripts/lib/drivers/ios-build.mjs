import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readState, writeState } from '../state.mjs';

export function bundleDigest(root) {
  const hash = createHash('sha256');
  function visit(path) {
    for (const entry of readdirSync(join(root, path), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) {
        const bytes = readFileSync(join(root, file));
        hash.update(JSON.stringify([file, bytes.length])).update(bytes);
      } else throw Error('Unsupported link or special file in simulator build');
    }
  }
  visit('');
  return hash.digest('hex');
}

export function inspectBuild(dir, ios) {
  if (process.platform !== 'darwin') throw Error('Simulator builds require macOS and Xcode');
  const app = realpathSync(resolve(dir, ios.appPath));
  const info = JSON.parse(
    execFileSync('plutil', ['-convert', 'json', '-o', '-', join(app, 'Info.plist')], {
      encoding: 'utf8',
    }),
  );
  if (!app.endsWith('.app') || !info.CFBundleSupportedPlatforms?.includes('iPhoneSimulator'))
    throw Error(
      'Build a simulator .app with xcodebuild -sdk iphonesimulator -configuration Debug build',
    );
  if (info.CFBundleIdentifier !== ios.bundleId) throw Error('Bundle identifier does not match the app');
  return {
    app,
    bundleId: ios.bundleId,
    version: info.CFBundleVersion,
    launchSettings: JSON.stringify([ios.resetStrategy, ios.fixtureArguments]),
    digest: bundleDigest(app),
  };
}

export function confirmBackend(dir) {
  const config = readState(dir, 'config');
  if (config.platform !== 'ios') throw Error('Initialize an iOS project first');
  const ios = config.ios;
  ios.confirmation = { ...inspectBuild(dir, ios), confirmedAt: new Date().toISOString() };
  ios.testBackendConfirmed = true;
  writeState(dir, 'config', config);
}

export function verifiedBuild(dir, ios) {
  if (!ios?.testBackendConfirmed || !ios.confirmation?.confirmedAt)
    throw Error('Confirm a test backend or offline build with uxmate confirm-backend first');
  const build = inspectBuild(dir, ios);
  if (Object.entries(build).some(([k, v]) => ios.confirmation[k] !== v))
    throw Error('iOS build changed. Verify its test backend and run uxmate confirm-backend again');
  return build;
}
