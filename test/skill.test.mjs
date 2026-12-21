import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './helpers.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const skill = join(root, 'skills', 'uxmate');
const read = f => readFileSync(join(skill, f), 'utf8');
const refs = readdirSync(join(skill, 'references'));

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

test('a copy of the skill folder runs on its own, and says how to add Playwright', () => {
  const dir = tempDir(), copy = join(dir, 'skill');
  cpSync(skill, copy, { recursive: true, filter: f => !f.includes('node_modules') });
  const run = (...args) => spawnSync(process.execPath, [join(copy, 'scripts', 'uxmate.mjs'), ...args], { cwd: dir, encoding: 'utf8' });
  assert.match(run('help').stdout, /uxmate review/);
  assert.match(run('doctor').stderr, /npm install --prefix/);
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

test('no file still has merge conflict markers', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(f => /\.(md|mjs|js|json|css|html|sh|yml|swift)$/.test(f));
  assert.ok(files.length > 20);
  for (const f of files) assert.ok(!/^(<{7}|>{7})( |$)|^={7}$/m.test(readFileSync(join(root, f), 'utf8')), f);
});
