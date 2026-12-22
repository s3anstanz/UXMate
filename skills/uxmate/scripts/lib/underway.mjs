import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir } from './state.mjs';

/**
 * What a long command has done so far, so the live page can show it before the command saves its result.
 * Each running command has a file of its own in .uxmate/underway/, so commands that run side by side never
 * overwrite each other. The file is touched while the command runs. That shows it is alive even when it runs
 * in a sandbox whose process numbers mean nothing outside.
 */
const BEAT = 2000, SILENT = 15000;
const folderOf = dir => join(stateDir(dir), 'underway');

/** Starts reporting. Reports only feed the live page, so one that cannot be written never stops the command. */
export function reporter(dir, kind) {
  const folder = folderOf(dir), file = join(folder, `${kind}-${randomBytes(6).toString('hex')}.json`);
  const quietly = act => { try { act(); } catch {} };
  let n = 0, last = {};
  const save = data => quietly(() => {
    last = data;
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify({ kind, n: ++n, ...data }));
    renameSync(`${file}.tmp`, file);
  });
  for (const old of read(dir)) if (old.kind === kind && old.stopped) quietly(() => rmSync(join(folder, old.file), { force: true }));
  const beat = setInterval(() => quietly(() => utimesSync(file, new Date(), new Date())), BEAT);
  beat.unref();
  return {
    save,
    /** The result is saved, so the report is no longer needed. */
    end() { clearInterval(beat); quietly(() => rmSync(file, { force: true })); },
    /** The command failed. What it reached stays on the page until it is run again. */
    fail() { clearInterval(beat); if (n) save({ ...last, stopped: true }); },
  };
}

function read(dir) {
  let files = [];
  try { files = readdirSync(folderOf(dir)).filter(f => f.endsWith('.json')).sort(); } catch {}
  return files.flatMap(file => {
    try {
      const path = join(folderOf(dir), file), at = statSync(path).mtimeMs, data = JSON.parse(readFileSync(path, 'utf8'));
      return [{ ...data, file, at, stopped: data.stopped || Date.now() - at > SILENT }];
    } catch { return []; }
  });
}

/** The reports from this audit: the newest crawl, and every walk that is still running. */
export function underway(dir, since = 0) {
  const all = read(dir).filter(r => r.at >= since);
  return {
    crawl: all.filter(r => r.kind === 'crawl').sort((a, b) => a.stopped - b.stopped || b.at - a.at)[0] ?? null,
    walks: all.filter(r => r.kind === 'walk' && !r.stopped),
  };
}
