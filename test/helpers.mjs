import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initProject } from '../skills/uxmate/scripts/lib/state.mjs';

export const tempDir = () => mkdtempSync(join(tmpdir(), 'uxmate-'));
export function tempProject(url = 'http://localhost:3000', extra = {}) {
  // The board shows the folder's name, so a random one would change how its text wraps.
  const dir = join(tempDir(), 'Sample project');
  mkdirSync(dir);
  initProject(dir, { baseUrl: url, ...extra });
  return dir;
}

import { writeState } from '../skills/uxmate/scripts/lib/state.mjs';

// A real one-pixel PNG, so image loading can be checked.
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const step = (id, next = [], more = {}) => ({ id, label: `Step ${id}`, friction: [], next: next.map(([to, label]) => ({ to, label })), ...more });
export const flow = (id, more = {}) => ({ id, title: `Flow ${id}`, persona: 'New user', goal: 'Get it done', score: 5, confidence: 'high', evidence: ['In the main menu'], dissent: [],
  steps: [step('one', [['two', 'taps Next']]), step('two')], ...more });
export const proposal = { rationale: 'One page is enough', tradeoffs: ['Longer form'], steps: [step('short', [], { wireframe: { title: 'New task', elements: [{ type: 'input', label: 'Title' }, { type: 'button', label: 'Create' }] } })] };
export function projectWith(workflows) {
  const dir = tempProject();
  mkdirSync(join(dir, '.uxmate', 'shots', 'x'), { recursive: true });
  for (const f of ['one', 'two', 'three']) writeFileSync(join(dir, '.uxmate', 'shots', 'x', `${f}.png`), PNG);
  writeState(dir, 'workflows', { workflows });
  return dir;
}
