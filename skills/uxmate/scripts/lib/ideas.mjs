import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inProject } from './designing.mjs';
import { hasState, readState, stateDir } from './state.mjs';

// Ideas for a better look, as the board shows them. drawing.mjs makes their pictures.

export const DRAWN = 'design-drawn';
/** The ideas for the design system that is in the project now, with their pictures. Nothing once the app was explored again after them, since it can look different now. */
export function ideasData(dir) {
  try {
    const drawn = hasState(dir, DRAWN) ? readState(dir, DRAWN) : null;
    return drawn?.ideas.length && statSync(join(stateDir(dir), 'styles', 'crawl.json')).mtime < new Date(drawn.at) && drawn.of === inProject(dir)?.sentAt && drawn.ideas.every(i => existsSync(join(stateDir(dir), i.before.desktop))) ? drawn : null;
  } catch { return null; }
}
/** The ideas the person took, as the agent gets them. `at` says which pictures they were looking at. */
export function takenIdeas(dir, ids = [], at) {
  if (!ids.length) return [];
  const drawn = ideasData(dir), taken = drawn?.ideas.filter(i => ids.includes(i.id)) ?? [];
  if (drawn?.at !== at || taken.length !== ids.length) throw new Error('Your agent changed the ideas in the meantime. Look at them again first.');
  return taken.map(({ id, title, why, url, css }) => ({ id, title, why, screen: url, css }));
}
