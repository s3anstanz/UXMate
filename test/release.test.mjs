import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../skills/uxmate/scripts/lib/version.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const notes = version => spawnSync('bash', ['.github/scripts/release-notes.sh', version], { cwd: root, encoding: 'utf8' });

test('the skill reports the version in package.json', () => {
  assert.equal(VERSION, pkg.version);
  const cli = fileURLToPath(new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url));
  assert.equal(execFileSync(process.execPath, [cli, 'version'], { encoding: 'utf8' }).trim(), pkg.version);
  assert.equal(execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8' }).trim(), pkg.version);
});

test('the version is a semantic version', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
});

test('the changelog has release notes for the current version', () => {
  const r = notes(pkg.version);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.trim().length > 0);
  assert.doesNotMatch(r.stdout, /^## /m, 'the notes stop at the next version');
  assert.match(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), /^## Unreleased$/m);
});

test('a version without release notes cannot be released', () => {
  const r = notes('999.0.0');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /no notes/);
});
