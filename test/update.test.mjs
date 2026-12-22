import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../skills/uxmate/scripts/lib/version.mjs';
import { tempDir } from './helpers.mjs';

const source = fileURLToPath(new URL('../skills/uxmate', import.meta.url));

// Stands in for npx and npm, so the tests need no network. Like the real installer, an update replaces the whole folder.
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2), name = path.basename(process.argv[1]), { SKILL, RESULT, NPM_FAILS } = process.env;
fs.appendFileSync(process.env.LOG, JSON.stringify({ name, args, cwd: process.cwd() }) + '\\n');
if (name === 'npm') process.exit(NPM_FAILS ? 1 : 0);
const result = JSON.parse(RESULT);
if (result[0]?.status === 'updated') {
  for (const d of ['scripts/node_modules', 'ios-tools/node_modules']) fs.rmSync(path.join(SKILL, d), { recursive: true, force: true });
  fs.writeFileSync(path.join(SKILL, 'scripts/lib/version.mjs'), "export const VERSION = '9.9.9';\\n");
}
console.error('Checking 1 skill(s)');
console.log(JSON.stringify(result));
process.exit(result[0]?.status === 'failed' ? 1 : 0);
`;

const install = ({ lock, at = '.agents/skills/uxmate', global = false } = {}) => {
  const root = realpathSync(tempDir()), home = global ? root : tempDir(), bin = tempDir(), skill = join(root, at), log = join(bin, 'log');
  cpSync(source, skill, { recursive: true, filter: f => !f.includes('node_modules') });
  for (const name of ['npx', 'npm']) writeFileSync(join(bin, name), FAKE, { mode: 0o755 });
  writeFileSync(log, '');
  if (lock) writeFileSync(join(root, 'skills-lock.json'), JSON.stringify({ version: 2, skills: { uxmate: lock } }));
  const update = (result, env = {}) => {
    const r = spawnSync(process.execPath, [join(skill, 'scripts/uxmate.mjs'), 'update'], {
      cwd: tempDir(), encoding: 'utf8',
      env: { ...process.env, XDG_STATE_HOME: '', CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', HOME: home, USERPROFILE: home, PATH: `${bin}${delimiter}${process.env.PATH}`, SKILL: skill, LOG: log, RESULT: JSON.stringify(result), ...env },
    });
    return { ...r, calls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) };
  };
  return { root, home, skill, update };
};
const project = { source: 's3anstanz/UXMate' };
const status = (s, more) => [{ name: 'uxmate', status: s, ...more }];

test('update moves a project install to the newest release, from any folder', () => {
  const { root, update } = install({ lock: project });
  const r = update(status('updated'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`Updated UXMate from ${VERSION} to 9\\.9\\.9`));
  assert.deepEqual(r.calls, [{ name: 'npx', args: ['--yes', 'skills@1', 'update', 'uxmate', '--project', '--yes', '--json'], cwd: root }]);
});

test('update refuses an untracked project copy instead of updating the global install', () => {
  const r = install().update(status('up_to_date'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /does not know this copy/);
  assert.deepEqual(r.calls, []);
});

test('update refuses an untracked copy in a project inside a hidden folder of the home', () => {
  const r = install({ global: true, at: '.work/app/.claude/skills/uxmate' }).update(status('up_to_date'));
  assert.equal(r.status, 1);
  assert.deepEqual(r.calls, []);
});

test('update knows a global install in a moved Claude Code folder', () => {
  const { root, update } = install({ at: 'moved/skills/uxmate' });
  const r = update(status('up_to_date'), { CLAUDE_CONFIG_DIR: join(root, 'moved') });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls[0].args.includes('--global'));
});

test('update changes the global install when this copy is part of it', () => {
  const r = install({ global: true, at: '.codeium/windsurf/skills/uxmate' }).update(status('up_to_date'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`already up to date: ${VERSION}`));
  assert.ok(r.calls[0].args.includes('--global'));
});

test('update puts back the browser and iPhone tools that the installer removes', () => {
  const { skill, update } = install({ lock: project });
  mkdirSync(join(skill, 'scripts/node_modules/playwright'), { recursive: true });
  mkdirSync(join(skill, 'ios-tools/node_modules/appium'), { recursive: true });
  const r = update(status('updated'));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(skill, 'scripts/node_modules')));
  assert.deepEqual(r.calls.slice(1), [
    { name: 'npm', args: ['install', '--prefix', '.', 'playwright'], cwd: join(skill, 'scripts') },
    { name: 'npm', args: ['ci'], cwd: join(skill, 'ios-tools') },
  ]);
});

test('update says how to finish when a tool cannot be put back', () => {
  const { skill, update } = install({ lock: project });
  mkdirSync(join(skill, 'scripts/node_modules/playwright'), { recursive: true });
  const r = update(status('updated'), { NPM_FAILS: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Updated UXMate/);
  assert.match(r.stderr, /npm install --prefix ".*scripts" playwright/);
});

test('update explains a pinned version instead of calling it the newest', () => {
  const r = install({ lock: { ...project, ref: 'v0.1.0' } }).update(status('up_to_date'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /pinned to v0\.1\.0/);
  assert.match(r.stdout, /npx skills add s3anstanz\/UXMate/);
});

test('update explains a pinned global install too', () => {
  const { home, update } = install({ global: true });
  writeFileSync(join(home, '.agents/.skill-lock.json'), JSON.stringify({ skills: { uxmate: { ref: 'v0.1.0' } } }));
  const r = update(status('up_to_date'));
  assert.match(r.stdout, /pinned to v0\.1\.0/);
  assert.match(r.stdout, /npx skills add s3anstanz\/UXMate --global/);
});

test('update reports why it failed', () => {
  const r = install({ lock: project }).update(status('failed', { error: 'No network' }));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Could not update UXMate.*No network/);
});

test('update says how to reinstall a copy the installer does not know', () => {
  const r = install({ global: true }).update([]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /npx skills add s3anstanz\/UXMate/);
});

test('update leaves a source checkout alone', () => {
  const { root, update } = install({ at: 'skills/uxmate' });
  writeFileSync(join(root, 'package.json'), '{"name":"uxmate"}');
  const r = update(status('updated'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /git pull/);
  assert.deepEqual(r.calls, []);
});
