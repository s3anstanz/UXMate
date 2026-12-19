import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './helpers.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const skill = join(root, 'skills', 'uxmate');
const read = f => readFileSync(join(skill, f), 'utf8');
const refs = readdirSync(join(skill, 'references'));
const install = (args, env = {}) => spawnSync(process.execPath, [join(root, 'install.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

test('frontmatter follows the open format', () => {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(read('SKILL.md'))[1];
  const fields = Object.fromEntries(front.split('\n').map(l => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
  assert.deepEqual(Object.keys(fields), ['name', 'description']);
  assert.equal(fields.name, 'uxmate');
  assert.ok(fields.description.length > 80 && fields.description.length <= 1024);
  assert.ok(read('SKILL.md').split('\n').length < 200);
});

test('every reference and command in the instructions exists, and every reference is used', () => {
  const help = execFileSync(process.execPath, [join(skill, 'scripts', 'uxmate.mjs'), 'help'], { encoding: 'utf8' });
  const known = new Set([...help.matchAll(/^ {2}uxmate ([a-z-]+)/gm)].map(m => m[1]).concat('help'));
  for (const f of ['SKILL.md', ...refs.map(r => `references/${r}`)]) {
    for (const [, c] of read(f).matchAll(/\buxmate ([a-z][a-z-]+)/g)) assert.ok(known.has(c), `${f} mentions uxmate ${c}`);
    for (const [, r] of read(f).matchAll(/references\/([\w-]+\.md)/g)) assert.ok(refs.includes(r), `${f} mentions ${r}`);
  }
  for (const r of refs) assert.ok(read('SKILL.md').includes(`references/${r}`), `${r} is never used`);
});

test('instructions do not depend on one vendor\'s tools', () => {
  for (const f of ['SKILL.md', ...refs.map(r => `references/${r}`)]) assert.ok(!/mcp__|TodoWrite|AskUserQuestion|subagent_type/.test(read(f)), f);
});

test('installs for a project, is safe to repeat, and will not overwrite local changes', () => {
  const dir = tempDir();
  assert.equal(install(['--project', dir]).status, 0);
  for (const f of ['.agents', '.claude']) assert.ok(existsSync(join(dir, f, 'skills', 'uxmate', 'scripts', 'uxmate.mjs')));
  assert.equal(install(['--project', dir]).status, 0);
  const file = join(dir, '.agents', 'skills', 'uxmate', 'SKILL.md');
  appendFileSync(file, 'my note');
  const refused = install(['--project', dir]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--force/);
  assert.ok(read('SKILL.md') !== readFileSync(file, 'utf8'));
  assert.equal(install(['--project', dir, '--force']).status, 0);
  assert.equal(readFileSync(file, 'utf8'), read('SKILL.md'));
});

test('installs for a user, and the installed copy runs', () => {
  const home = tempDir();
  assert.equal(install(['--user'], { HOME: home }).status, 0);
  const uxmate = join(home, '.claude', 'skills', 'uxmate', 'scripts', 'uxmate.mjs');
  assert.match(execFileSync(process.execPath, [uxmate, 'help'], { encoding: 'utf8' }), /uxmate review/);
  assert.equal(install([]).status, 1);
  assert.equal(install(['--project', join(home, 'nope')]).status, 1);
  mkdirSync(join(home, 'empty'));
  const doctor = spawnSync(process.execPath, [uxmate, 'doctor'], { cwd: join(home, 'empty'), encoding: 'utf8' });
  assert.match(doctor.stderr, /npm install --prefix/);
});

test('the README only mentions commands and files that exist', () => {
  const text = readFileSync(join(root, 'README.md'), 'utf8');
  const help = execFileSync(process.execPath, [join(skill, 'scripts', 'uxmate.mjs'), 'help'], { encoding: 'utf8' });
  const known = new Set([...help.matchAll(/^ {2}uxmate ([a-z-]+)/gm)].map(m => m[1]));
  for (const [, c] of text.matchAll(/`uxmate ([a-z][a-z-]+)/g)) assert.ok(known.has(c), `uxmate ${c}`);
  const links = [...text.matchAll(/\]\((?!https?:|#)([^)]+)\)/g)].map(m => m[1]);
  assert.ok(links.length > 2);
  for (const l of links) assert.ok(existsSync(join(root, l)), l);
});
