import { closeColors, LISTS } from './styles.mjs';

const WORDS = { text: 'text color', fill: 'background color', line: 'line color', size: 'text size', weight: 'text weight', font: 'font', corner: 'corner', space: 'spacing', shadow: 'shadow' };

/** Every named style in a design system, with each job it does. A color can do several, such as a brand color on buttons and links. */
const named = design => [
  ...design.colors.map(c => ({ ...c, kinds: [...new Set(c.jobs)] })),
  ...Object.entries(LISTS).flatMap(([kind, name]) => design[name].map(s => ({ ...s, kinds: [kind] }))),
];

/**
 * Compares a design system the agent named with what was really on screen.
 * "wrong" must be fixed before anyone sees it: something was made up, or one style has two names.
 * "doubts" may be fine, and are worth a second look.
 */
export function checkDesign(design, found) {
  const wrong = [], doubts = [], taken = new Map();
  const seen = Object.fromEntries(Object.keys(WORDS).map(kind => [kind, found.colors[kind] ?? found[LISTS[kind]]]));
  const onScreen = (kind, value) => seen[kind].some(v => v.value === value);
  const take = (kind, value, by) => {
    const key = `${kind} ${value}`;
    if (taken.has(key)) wrong.push(`the ${WORDS[kind]} ${value} is in both ${taken.get(key)} and ${by}`);
    taken.set(key, by);
  };

  for (const { name, value, merge = [], kinds } of named(design)) {
    for (const v of new Set([value, ...merge])) {
      const does = kinds.filter(kind => onScreen(kind, v));
      if (!does.length) wrong.push(`"${name}" uses ${v}, which was never seen as a ${kinds.map(k => WORDS[k]).join(' or ')}`);
      for (const kind of does) take(kind, v, `"${name}"`);
    }
    const used = kinds.filter(kind => [value, ...merge].some(v => onScreen(kind, v)));
    if (used.length) for (const kind of kinds) if (!used.includes(kind)) wrong.push(`"${name}" is never used as a ${WORDS[kind]}`);
    for (const kind of used) if (!onScreen(kind, value)) doubts.push(`"${name}" would make ${value} a ${WORDS[kind]}, which only the values it merges were`);
    // Pale labels look alike and mean different things, such as "late" and "paid".
    for (const kind of kinds.filter(k => k === 'fill' || k === 'text')) {
      const labels = [...new Set(found.components.filter(c => c.kind === 'label').map(c => c.look[kind]))].filter(v => v === value || merge.includes(v));
      if (labels.length > 1 && closeColors(labels)[0]?.length !== labels.length) doubts.push(`"${name}" joins ${labels.join(' and ')}, which are on different labels and may mean different things`);
    }
  }
  for (const { kind, value } of design.left ?? []) if (WORDS[kind]) {
    if (onScreen(kind, value)) take(kind, value, '"left"'); else wrong.push(`"left" names the ${WORDS[kind]} ${value}, which was never seen`);
  }

  const parts = new Map(), leftParts = (design.left ?? []).filter(l => !WORDS[l.kind]).map(l => ({ name: 'left', kind: l.kind, seen: [l.value] }));
  for (const c of [...design.components, ...leftParts]) for (const code of new Set(c.seen)) {
    if (!found.components.some(f => f.kind === c.kind && f.codes.includes(code))) wrong.push(`"${c.name}" points to the ${c.kind} <${code}>, which was never seen`);
    const key = `${c.kind} ${code}`;
    parts.set(key, [...parts.get(key) ?? [], c.name]);
  }
  for (const [key, names] of parts) {
    // Two buttons can share a tag and classes and still look different, such as a main and a delete button.
    const [kind, code] = [key.slice(0, key.indexOf(' ')), key.slice(key.indexOf(' ') + 1)];
    const looks = found.components.filter(f => f.kind === kind && f.codes.includes(code)), box = l => `${l.fill} ${l.line}`;
    // One with only an icon has no text color, and is not another set of colors.
    const worded = looks.filter(f => f.look.text), sets = new Set([...worded.map(f => `${box(f.look)} ${f.look.text}`), ...looks.filter(f => !f.look.text && !worded.some(w => box(w.look) === box(f.look))).map(f => box(f.look))]).size;
    if (names.length > Math.max(looks.length, 1)) wrong.push(`the ${kind} <${code}> is in both ${names.map(n => `"${n}"`).join(' and ')}`);
    if (names.length < sets) doubts.push(`the ${kind} <${code}> comes in ${sets} sets of colors, and only ${names.map(n => `"${n}"`).join(' and ')} covers it`);
  }
  for (const list of [design.colors, ...Object.values(LISTS).map(k => design[k]), design.components]) {
    for (const n of new Set(list.map(x => x.name).filter((x, i, all) => all.indexOf(x) !== i))) doubts.push(`the name "${n}" is used twice`);
  }

  for (const kind of Object.keys(WORDS)) {
    const missing = seen[kind].filter(v => !v.content && !taken.has(`${kind} ${v.value}`)).map(v => v.value);
    if (missing.length) doubts.push(`no name yet for the ${WORDS[kind]}${missing.length > 1 ? 's' : ''} ${missing.join(kind === 'shadow' ? '; ' : ', ')}. Name, merge or leave out each one`);
  }
  const loose = [...new Set(found.components.filter(c => !c.codes.some(code => parts.has(`${c.kind} ${code}`))).map(c => `${c.kind} <${c.code}>`))];
  if (loose.length) doubts.push(`no name yet for ${loose.join(', ')}`);
  return { wrong, doubts };
}

const light = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
/** The WCAG contrast of two solid colors, from 1 to 21. */
export function contrast(a, b) {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** Components whose words are hard to read on their own background, by the WCAG AA limits. See-through colors cannot be judged. */
export function hardToRead(found) {
  const all = found.components.filter(c => c.look.text?.length === 7 && c.look.fill?.length === 7).flatMap(({ kind, code, look }) => {
    const size = parseFloat(look.size), needs = size >= 24 || size >= 18.66 && Number(look.weight) >= 700 ? 3 : 4.5;
    // Rounded down, so that a miss never reads as a pass.
    const has = Math.floor(contrast(look.text, look.fill) * 100) / 100;
    return has < needs ? [{ kind, code, text: look.text, fill: look.fill, has, needs }] : [];
  });
  // The same colors with another padding are one problem.
  return [...new Map(all.map(h => [JSON.stringify(h), h])).values()];
}

/** What there is too much of, such as "17 text sizes". Two kinds of it, on more than a couple of screens, mean the styles have drifted. */
export function drift(found) {
  // Values seen only once, or that come with the content, are shown in the count but are no sign of drift.
  const often = list => list.filter(v => !v.content && v.uses > 1).length;
  const over = [['sizes', 8, 'text sizes'], ['weights', 5, 'text weights'], ['corners', 5, 'kinds of corner']].filter(([list, fine]) => often(found[list]) > fine).map(([list, , name]) => `${found[list].length} ${name}`);
  if (found.close.length > 1) over.push(`${found.close.length} groups of nearly the same color`);
  return found.screens > 2 && over.length > 1 ? over : [];
}
