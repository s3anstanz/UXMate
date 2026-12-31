import { statSync } from 'node:fs';
import { join } from 'node:path';
import { loadMemory } from './memory.mjs';
import { hasState, readState, stateDir } from './state.mjs';

export const changedAt = path => { try { return statSync(path).mtimeMs; } catch { return 0; } };

/** When this audit began: at the last "uxmate init", or when the previous run was saved. */
export function auditStart(dir) {
  const saved = join(stateDir(dir), 'runs', String(loadMemory(dir).run - 1));
  return Math.max(hasState(dir, 'live') ? readState(dir, 'live').since : 0, changedAt(saved));
}
/** Whether nothing was recorded since the last run was saved, so its report is still the latest one. */
export const justSaved = dir => { const saved = join(stateDir(dir), 'runs', String(loadMemory(dir).run - 1)); return changedAt(saved) > 0 && changedAt(saved) >= changedAt(join(stateDir(dir), 'workflows.json')); };
/** Whether a state file was written during this audit, not left behind by an earlier one. */
export const isFresh = (dir, name) => hasState(dir, name) && changedAt(join(stateDir(dir), `${name}.json`)) >= auditStart(dir);
/** What was marked by hand during this audit. A mark from an earlier one proves nothing about the app as it is now. */
export const currentMarks = dir => isFresh(dir, 'exploration') ? readState(dir, 'exploration').marks : [];
