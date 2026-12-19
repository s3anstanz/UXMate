#!/usr/bin/env node
// Copies the skill to where coding agents look for it.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const source = fileURLToPath(new URL('./skills/uxmate', import.meta.url));
const { values } = parseArgs({ options: { project: { type: 'string' }, user: { type: 'boolean' }, force: { type: 'boolean' } } });

const files = dir => readdirSync(dir, { withFileTypes: true }).filter(f => f.name !== 'node_modules' && f.name !== 'package.json' && f.name !== 'package-lock.json')
  .flatMap(f => f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]);
const contents = dir => files(dir).sort().map(f => `${relative(dir, f)}\n${readFileSync(f, 'utf8')}`).join('\0');

try {
  if (Boolean(values.project) === Boolean(values.user)) throw new Error('Usage: node install.mjs --project <folder>   or   node install.mjs --user\nAdd --force to replace a different copy.');
  const base = values.user ? homedir() : resolve(values.project);
  if (!existsSync(base) || !statSync(base).isDirectory()) throw new Error(`${base} is not a folder`);
  const targets = ['.agents', '.claude'].map(f => join(base, f, 'skills', 'uxmate'));
  const different = targets.filter(t => existsSync(t) && contents(t) !== contents(source));
  if (different.length && !values.force) throw new Error(`A different copy is already here:\n  ${different.join('\n  ')}\nUse --force to replace it.`);
  for (const t of targets) {
    for (const part of ['SKILL.md', 'references', join('scripts', 'lib'), join('scripts', 'assets')]) rmSync(join(t, part), { recursive: true, force: true });
    cpSync(source, t, { recursive: true, filter: f => !f.includes('node_modules') });
    console.log(`Installed ${t}`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
