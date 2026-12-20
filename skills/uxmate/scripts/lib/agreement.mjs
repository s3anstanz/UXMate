import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir } from './state.mjs';

/** Who ran each researcher, read from proposals/<researcher>.json. A file that does not say is left out. */
export function researcherRuns(dir) {
  const folder = join(stateDir(dir), 'proposals'), runs = {};
  if (!existsSync(folder)) return runs;
  for (const f of readdirSync(folder).filter(f => f.endsWith('.json'))) {
    try {
      const { ranBy } = JSON.parse(readFileSync(join(folder, f), 'utf8'));
      if (typeof ranBy?.agent === 'string' && typeof ranBy.separate === 'boolean') runs[f.slice(0, -5)] = ranBy;
    } catch { /* an unreadable proposal says nothing about who ran it */ }
  }
  return runs;
}

/**
 * How much "found by N researchers" is worth. Researchers that ran as separate agents count once each.
 * All the others, including any whose run was not recorded, count once between them, because one
 * agent playing several roles has already seen its own earlier answers.
 */
export function agreement(foundBy = [], runs = {}) {
  const groups = new Set(foundBy.map(r => runs[r]?.separate ? `agent:${runs[r].agent}` : 'shared'));
  const shared = foundBy.filter(r => !runs[r]?.separate);
  return { researchers: foundBy.length, independent: groups.size, shared, unrecorded: foundBy.filter(r => !runs[r]) };
}

/** One sentence for a person, saying who found a workflow and how much their agreement counts. */
export function agreementNote({ researchers, independent, shared, unrecorded }, names) {
  if (!researchers) return '';
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  if (researchers === 1) return `Found by the ${list} researcher.`;
  if (independent === researchers) return `Found by the ${list} researchers, each run as a separate agent.`;
  const why = unrecorded.length === shared.length ? 'it was not recorded that they ran separately'
    : shared.length === researchers ? 'one agent did all of this research' : `${shared.length} of them were not run as separate agents`;
  return `Found by the ${list} researchers, but ${why}, so this counts as ${independent} independent finding${independent === 1 ? '' : 's'}, not ${researchers}.`;
}
