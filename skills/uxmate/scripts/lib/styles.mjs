import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { listState, readState, stateDir, writeState } from './state.mjs';
import { normalise, shapeOf } from './shape.mjs';

/** Reads how a screen looks. A screen that cannot be read is counted, and never stops the crawl or walk it is part of. */
export async function readStyles(driver, url, on, how) {
  if (!driver.styles) return undefined;
  const screen = shapeOf(normalise(url));
  try { return { screen, on, ...await driver.styles(how) }; } catch { return { screen, on, values: [], components: [], unread: true }; }
}

/**
 * Saves what one crawl or walk read. A crawl starts over, so looks that have since been changed do not linger.
 * A walk of only one size of screen keeps what was read on the other: `sizes` says which ones were tried. Trouble here never stops the crawl or walk.
 */
export function saveStyles(dir, from, screens, sizes = ['desktop', 'phone']) {
  const name = `styles/${from}`;
  const earlier = () => { try { return readState(dir, name).screens.filter(s => !sizes.includes(s.on)); } catch { return []; } };
  try {
    if (from === 'crawl') rmSync(join(stateDir(dir), 'styles'), { recursive: true, force: true });
    const all = [...earlier(), ...screens];
    if (all.length) writeState(dir, name, { from, screens: all }); else rmSync(join(stateDir(dir), `${name}.json`), { force: true });
  } catch { /* The crawl or walk is worth more than its styles. */ }
}

const lab = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
/** How different two colors look (OKLab). Pale status colors, such as a light blue and a light green, are only about 0.02 apart. */
const apart = (a, b) => Math.hypot(...lab(a).map((x, i) => x - lab(b)[i]));
const CLOSE = 0.012;

/** Groups of colors that nobody would tell apart. Every color in a group is close to every other, so a group never drifts, and a color that fits two joins the nearer one. */
export function closeColors(colors) {
  const groups = [];
  for (const c of colors.filter(c => c.length === 7)) {
    const [home] = groups.map(g => ({ g, far: Math.max(...g.map(x => apart(x, c))) })).filter(({ far }) => far <= CLOSE).sort((a, b) => a.far - b.far);
    if (home) home.g.push(c); else groups.push([c]);
  }
  return groups.filter(g => g.length > 1);
}

/** The kinds of style other than colors, each with the name of its list. */
export const LISTS = { size: 'sizes', weight: 'weights', font: 'fonts', corner: 'corners', space: 'spaces', shadow: 'shadows' };
const COLORS = ['text', 'fill', 'line'];

/**
 * Everything seen on the screens since the last crawl, most used first. The same screen is often read several times: on a phone,
 * in a walk, or with another record open. It counts once, as the reading that had the most.
 */
export function inventory(dir) {
  // A walk can stop early on one size, and a dialog shares its page's address. So "both" means read equally often on each.
  const times = (screens, s, on) => screens.filter(o => o.screen === s.screen && o.on === on && !o.unread).length;
  const readings = listState(dir, 'styles').flatMap(({ screens }) => screens.map(s => ({ ...s, both: times(screens, s, 'desktop') === times(screens, s, 'phone') })));
  // "Only on phones" is only worth saying when the same crawl or walk also read that screen on a desktop.
  const screens = new Set(), unread = new Set(), seen = new Map();
  const add = (key, item, { screen, on, both }) => {
    const { n, inline = 0, codes = [], ...what } = item, e = seen.get(key) ?? { ...what, on: new Map(), sizes: new Set(), codes: new Set(), both: false, inline: true };
    for (const code of codes) e.codes.add(code);
    e.sizes.add(on); e.both ||= both;
    e.on.set(screen, Math.max(e.on.get(screen) ?? 0, n));
    e.inline &&= inline === n;
    seen.set(key, e);
  };
  for (const s of readings) {
    const { screen } = s;
    if (s.unread) { unread.add(screen); continue; }
    screens.add(screen);
    for (const v of s.values) add(`${v.kind} ${v.value}`, v, s);
    // Things that look the same can be written differently in the code. They are one component, and each way is kept.
    const looks = new Map();
    for (const c of s.components) {
      const key = `${c.kind} ${JSON.stringify(c.look)}`, same = looks.get(key) ?? { ...c, n: 0, codes: [] };
      same.n += c.n; same.codes.push(c.code);
      looks.set(key, same);
    }
    for (const [key, c] of looks) add(key, c, s);
  }
  const all = [...seen.values()].map(({ on, sizes, codes, both, inline, ...what }) => ({ ...what, ...(codes.size ? { codes: [...codes].sort(), where: [...on.keys()] } : {}), uses: [...on.values()].reduce((a, b) => a + b, 0), screens: on.size, ...(both && sizes.size === 1 ? { only: [...sizes][0] } : {}), ...(inline ? { content: true } : {}) }))
    .sort((a, b) => b.uses - a.uses || b.screens - a.screens || (a.value ?? a.code).localeCompare(b.value ?? b.code));
  const of = kind => all.filter(v => v.kind === kind && !v.look);
  const colors = Object.fromEntries(COLORS.map(k => [k, of(k)]));
  return {
    screens: screens.size, unread: [...unread].filter(s => !screens.has(s)).length, colors,
    ...Object.fromEntries(Object.entries(LISTS).map(([kind, name]) => [name, of(kind)])),
    components: all.filter(v => v.look),
    // Only colors with the same job are compared. A color that comes with the content is left alone.
    close: COLORS.flatMap(job => closeColors(colors[job].filter(c => !c.content).map(c => c.value)).map(values => ({ job, values }))),
  };
}

const JOBS = { text: 'Text colors', fill: 'Background colors', line: 'Line colors' };
const NAMES = { fonts: 'Fonts', sizes: 'Text sizes', weights: 'Text weights', corners: 'Corners', spaces: 'Spacing', shadows: 'Shadows' };
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** How a component is written in the code. Where every element has a class of its own there can be hundreds, and any one of them names the component. */
const codesOf = ({ codes }) => { const few = codes.length > 5 ? codes.slice(0, 3) : codes; return `${few.map(code => `<${code}>`).join(' or ')}${codes.length > few.length ? ` (and ${codes.length - few.length} more that look the same)` : ''}`; };

/** The inventory as plain text. */
export function describeStyles(x) {
  const often = v => `${plural(v.uses, 'use')} on ${plural(v.screens, 'screen')}${v.only ? `, only on ${v.only}` : ''}`;
  const row = v => `  ${v.value}, ${often(v)}${v.content ? ' (set by the content, so probably not part of the design)' : ''}`;
  const block = (name, list) => list.length ? [`${name}: ${list.length}`, ...list.map(row)] : [];
  const look = l => Object.entries(l).map(([k, v]) => `${k} ${v}`).join(', ');
  return [
    `Read the styles of ${plural(x.screens, 'kind')} of screen. Pages that share a layout count as one.${x.unread ? ` ${plural(x.unread, 'screen')} could not be read.` : ''} Hover, focus, dark mode, icons and embedded pages were not checked.`,
    ...Object.entries(JOBS).flatMap(([job, name]) => block(name, x.colors[job])),
    ...Object.entries(NAMES).flatMap(([key, name]) => block(name, x[key])),
    ...(x.components.length ? [`Components: ${x.components.length}`, ...x.components.map(c => `  ${c.kind} ${codesOf(c)}, ${often(c)}: ${look(c.look)}`)] : []),
    ...(x.close.length ? ['Nearly the same color, doing the same job:', ...x.close.map(c => `  ${c.job}: ${c.values.join(', ')}`)] : []),
  ].join('\n');
}
