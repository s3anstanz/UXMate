import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
});

test('a version without release notes cannot be released', () => {
  const r = notes('999.0.0');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /no notes/);
});

test('commit rules refuse attribution, but allow the co-author lines GitHub adds when it squash-merges', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uxmate-commits-'));
  const git = (args, env = {}) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Someone', GIT_AUTHOR_EMAIL: 'someone@example.test', GIT_COMMITTER_NAME: 'Someone', GIT_COMMITTER_EMAIL: 'someone@example.test', ...env } }).trim();
  const check = (base, head) => spawnSync('bash', [join(root, '.github/scripts/check-commits.sh'), base, head], { cwd: dir, encoding: 'utf8', env: { ...process.env, PR_TITLE: '' } });
  git(['init', '-q']);
  git(['commit', '-q', '--allow-empty', '-m', 'Start']);
  const base = git(['rev-parse', 'HEAD']);
  git(['commit', '-q', '--allow-empty', '-m', 'Squashed (#1)\n\nCo-authored-by: Claude <noreply@anthropic.com>'], { GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com' });
  assert.equal(check(base, git(['rev-parse', 'HEAD'])).status, 0);
  const squashed = git(['rev-parse', 'HEAD']);
  git(['commit', '-q', '--allow-empty', '-m', 'Squashed (#2)\n\nClaude-Session: https://claude.ai/code/x'], { GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com' });
  assert.equal(check(squashed, git(['rev-parse', 'HEAD'])).status, 1);
  git(['reset', '-q', '--hard', squashed]);
  git(['commit', '-q', '--allow-empty', '-m', 'Mine\n\nCo-authored-by: Claude <noreply@anthropic.com>']);
  const result = check(base, git(['rev-parse', 'HEAD']));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /carries attribution/);
});
