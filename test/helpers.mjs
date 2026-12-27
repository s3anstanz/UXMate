import { loadLine } from '../skills/uxmate/scripts/lib/line.mjs';
import { pathOf } from '../skills/uxmate/scripts/lib/standing.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initProject } from '../skills/uxmate/scripts/lib/state.mjs';
import { saveStyles } from '../skills/uxmate/scripts/lib/styles.mjs';

export const tempDir = () => mkdtempSync(join(tmpdir(), 'uxmate-'));
export function tempProject(url = 'http://localhost:3000', extra = {}) {
  // The board shows the folder's name, so a random one would change how its text wraps.
  const dir = join(tempDir(), 'Sample project');
  mkdirSync(dir);
  initProject(dir, { baseUrl: url, ...extra });
  return dir;
}

import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';

// A real one-pixel PNG, so image loading can be checked.
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const step = (id, next = [], more = {}) => ({ id, label: `Step ${id}`, friction: [], next: next.map(([to, label]) => ({ to, label })), ...more });
export const flow = (id, more = {}) => ({ id, title: `Flow ${id}`, persona: 'New user', goal: 'Get it done', score: 5, confidence: 'high', evidence: ['In the main menu'], dissent: [],
  steps: [step('one', [['two', 'taps Next']]), step('two')], ...more });
export const proposal = { rationale: 'One page is enough', tradeoffs: ['Longer form'], steps: [step('short', [], { wireframe: { title: 'New task', elements: [{ type: 'input', label: 'Title' }, { type: 'button', label: 'Create' }] } })] };
/** A crawl that saw a few styles, and the design system an agent made of them. `long` gives everything names that are hard to fit. */
export function designFor(dir, long) {
  const name = s => long ? `${s} mit Benachrichtigungseinstellungen for every page of the whole workspace` : s;
  const seen = { fill: ['#1f6b52', '#ffffff', '#f4f6f2', '#f7f9f6'], text: ['#17211d', '#c9d1cc'], line: ['#e4e8e4', '#eef1ed'], size: ['64px', '15px', '14.5px', '14px'], weight: ['600'], font: ['Inter'], corner: ['8px', 'round'], space: ['12px'], shadow: ['0px 8px 40px 0px #00000040'] };
  const parts = [{ kind: 'button', code: 'a.btn', look: { fill: '#1f6b52', text: '#ffffff', size: '15px', weight: '600', corner: 'round', padding: '10px 18px' } }, { kind: 'button', code: 'a.ghost', look: { text: '#ffffff', size: '15px' } }, { kind: 'field', code: 'input', look: { line: '#e4e8e4', corner: '8px' } }, { kind: 'label', code: 'i.tag', look: { fill: '#f4f6f2', text: '#17211d', size: '64px' } }, { kind: 'card', code: 'div.card', look: { fill: '#ffffff', shadow: '0px 8px 40px 0px #00000040' } }];
  saveStyles(dir, 'crawl', [{ screen: '/', on: 'desktop', values: Object.entries(seen).flatMap(([kind, all]) => all.map(value => ({ kind, value, n: 1 }))), components: parts.map(c => ({ ...c, n: 1 })) }]);
  const style = (id, value, merge = [], more = {}) => ({ id, name: name(id), value, merge, ...more });
  const design = { colors: [style('brand', '#1f6b52', [], { jobs: ['fill'] }), style('card', '#ffffff', [], { jobs: ['fill'] }), style('ground', '#f4f6f2', ['#f7f9f6'], { jobs: ['fill'] }), style('words', '#17211d', [], { jobs: ['text'], ask: name('Is this the main text?') }), style('quiet', '#c9d1cc', [], { jobs: ['text'], ask: name('Is this the main text?') }), style('divider', '#e4e8e4', ['#eef1ed'], { jobs: ['line'] })],
    sizes: [style('big', '64px'), style('body', '15px', ['14.5px', '14px'])], weights: [style('strong', '600')], fonts: [style('main', 'Inter')], corners: [style('box', '8px'), style('pill', 'round')], spaces: [style('gap', '12px')], shadows: [style('raised', seen.shadow[0])],
    components: parts.map(({ kind, code }) => ({ id: code.replace('.', '-'), name: name(code), kind, seen: [code] })) };
  writeState(dir, 'design', design); return design;
}
/** A review where the person has nothing left to decide about the workflows. */
export const allDone = dir => writeState(dir, 'line', { ...loadLine(dir), items: readState(dir, 'workflows').workflows.map(w => ({ id: w.id, sentAt: new Date().toISOString(), state: 'done', test: false, steps: pathOf(w), decision: { verdict: 'right', comment: '', testCurrent: true }, notes: '', fixes: [], skipped: [], back: false, assigned: true })) });
/** An app with no design system, where every screen seems to have picked its own text sizes and corners. */
export function driftedIn(dir, has = 'none') {
  const px = (kind, from, n) => Array.from({ length: n }, (_, i) => ({ kind, value: `${from + i}px`, n: 2 }));
  saveStyles(dir, 'crawl', ['/', '/a', '/b'].map(screen => ({ screen, on: 'desktop', values: [...px('size', 12, 10), ...px('corner', 4, 7), { kind: 'fill', value: '#1f6b52', n: 3 }], components: [] })));
  writeState(dir, 'inventory', { items: [], designSystem: { has } });
}
export function projectWith(workflows) {
  const dir = tempProject();
  mkdirSync(join(dir, '.uxmate', 'shots', 'x'), { recursive: true });
  for (const f of ['one', 'two', 'three']) writeFileSync(join(dir, '.uxmate', 'shots', 'x', `${f}.png`), PNG);
  writeState(dir, 'workflows', { workflows });
  return dir;
}
