import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from './version.mjs';

const SKILL = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');
const REINSTALL = 'npx skills add s3anstanz/UXMate';

// Windows only starts npx and npm through a shell, so every argument here is a fixed word. Folders go in `cwd`.
const run = (command, args, cwd) => new Promise(done => {
  execFile(command, args, { cwd, maxBuffer: 64e6, shell: process.platform === 'win32' }, (e, out, err) => done({ ok: !e, out, err: err.trim() || e?.message }));
});
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };

/** Finds which install this copy belongs to: the project that holds it, or the person's global one. */
function findInstall() {
  if (readJson(join(SKILL, '../../package.json'))?.name === 'uxmate') throw new Error('This is a checkout of the UXMate source, not an installed copy. Update it with "git pull".');
  const root = join(SKILL, '../../..');
  const project = readJson(join(root, 'skills-lock.json'))?.skills?.uxmate;
  if (project) return { root, scope: '--project', ref: project.ref };
  const state = process.env.XDG_STATE_HOME;
  const lock = state ? join(state, 'skills/.skill-lock.json') : join(homedir(), '.agents/.skill-lock.json');
  return { root: homedir(), scope: '--global', ref: readJson(lock)?.skills?.uxmate?.ref };
}

/** Updates this copy to the newest release, and returns what to tell the person. */
export async function update(say) {
  const { root, scope, ref } = findInstall();
  // The installer replaces the whole folder, and these were added to it after the install.
  const tools = [
    { cwd: join(SKILL, 'scripts'), has: 'playwright', args: ['install', '--prefix', '.', 'playwright'], fix: `npm install --prefix "${join(SKILL, 'scripts')}" playwright` },
    { cwd: join(SKILL, 'ios-tools'), has: 'appium', args: ['ci'], fix: `npm ci --prefix "${join(SKILL, 'ios-tools')}"` },
  ].filter(t => existsSync(join(t.cwd, 'node_modules', t.has)));

  const { out, err } = await run('npx', ['--yes', 'skills@1', 'update', 'uxmate', scope, '--yes', '--json'], root);
  let results;
  try { results = JSON.parse(out); } catch { throw new Error(`Could not update UXMate. ${err || out.trim()}`); }
  const result = results.find(r => r.name === 'uxmate');
  if (!result) throw new Error(`The skills installer does not know this copy of UXMate, so it cannot update it. Install it again with "${REINSTALL}".`);

  if (result.status === 'up_to_date') {
    if (/^v\d/.test(ref ?? '')) return say(`UXMate is pinned to ${ref}, so it was not updated. To move to the newest release, run "${REINSTALL}".`);
    return say(`UXMate is already up to date: ${VERSION}`);
  }
  if (result.status !== 'updated') throw new Error(`Could not update UXMate. ${result.error ?? err ?? result.status}`);

  // This process still runs the old code, so read the new version from the file.
  const now = /VERSION = '([^']+)'/.exec(readFileSync(join(SKILL, 'scripts/lib/version.mjs'), 'utf8'))?.[1];
  say(now === VERSION ? `Updated UXMate to the latest changes. The version is still ${now}.` : `Updated UXMate from ${VERSION} to ${now}. What changed: https://github.com/s3anstanz/UXMate/blob/main/CHANGELOG.md`);
  say('Read SKILL.md again before the next audit, because its instructions may have changed.');
  const failed = [];
  for (const t of tools) if (!(await run('npm', t.args, t.cwd)).ok) failed.push(t.fix);
  if (failed.length) throw new Error(`The update removed tools that could not be installed again. Run:\n  ${failed.join('\n  ')}`);
}
