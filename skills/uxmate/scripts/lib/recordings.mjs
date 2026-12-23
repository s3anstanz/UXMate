import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { stateDir } from './state.mjs';

const HOUR = 3600000;

/**
 * Deletes iPhone recordings nothing uses any more. Each walk and crawl of an iPhone app has a folder of its own,
 * "ios-" and the time it began, so they pile up. One that any note, finding or saved run still names is kept, and so is
 * one from the last hour, because a walk writes its pictures before anything names them. If a file cannot be read,
 * nothing is deleted.
 */
export function clearOldRecordings(dir, now = Date.now()) {
  const root = stateDir(dir), shots = join(root, 'shots');
  if (!existsSync(shots)) return 0;
  const old = readdirSync(shots, { recursive: true, withFileTypes: true })
    .filter(e => e.isDirectory() && /^ios-\d+$/.test(e.name) && Number(e.name.slice(4)) < now - HOUR);
  if (!old.length) return 0;
  const named = new Set(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && /\.(json|md|txt)$/.test(e.name) && !(e.parentPath + sep).startsWith(shots + sep))
    .flatMap(e => readFileSync(join(e.parentPath, e.name), 'utf8').match(/\bios-\d+/g) ?? []));
  const unused = old.filter(e => !named.has(e.name));
  for (const e of unused) rmSync(join(e.parentPath, e.name), { recursive: true, force: true });
  return unused.length;
}
