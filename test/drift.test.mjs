import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeDrift, drift } from '../skills/uxmate/scripts/lib/drift.mjs';
import { tempDir } from './helpers.mjs';

const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (dir, n) => { writeFileSync(join(dir, 'f.txt'), String(n)); git(dir, 'add', '.'); git(dir, 'commit', '-qm', `c${n}`); };

function repos() {
  const remote = tempDir(), local = join(tempDir(), 'app');
  git(remote, 'init', '-q');
  commit(remote, 1);
  git(remote, 'tag', 'v1');
  git(tempDir(), 'clone', '-q', remote, local);
  for (const n of [2, 3, 4]) commit(remote, n);
  git(remote, 'tag', 'v2');
  return { remote, local };
}

test('says how far a checkout is behind its remote, after fetching', () => {
  const { local } = repos();
  const d = drift(local);
  assert.deepEqual(d.vsUpstream, { ahead: 0, behind: 3 });
  assert.ok(d.differs);
  const text = describeDrift(d).join('\n');
  assert.match(text, /3 commits behind origin\/main/);
  assert.match(text, /--deployed/);
  assert.match(text, /Tell the person before mapping/);
});

test('compares with the deployed commit, tag or branch', () => {
  const { local } = repos();
  git(local, 'pull', '-q');
  const same = drift(local, { deployed: 'v2' });
  assert.equal(same.differs, false);
  assert.match(describeDrift(same).join('\n'), /Matches the deployed version v2/);
  const old = drift(local, { deployed: 'v1' });
  assert.deepEqual([old.deployed.ahead, old.differs], [3, true]);
  assert.match(describeDrift(old).join('\n'), /3 commits not deployed/);
  assert.match(describeDrift(drift(local, { deployed: 'nope' })).join('\n'), /"nope" was not found/);
});

test('notes uncommitted changes, and a folder that is not a git checkout', () => {
  const { local } = repos();
  writeFileSync(join(local, 'f.txt'), 'edited');
  assert.match(describeDrift(drift(local, { fetch: false })).join('\n'), /1 file has changes that are not committed/);
  assert.match(describeDrift(drift(tempDir())).join('\n'), /not a git checkout/);
});
