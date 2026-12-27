// What tidying up a design system does. This is worked out here and nowhere else: the page shows it, and the agent is sent it.
// The board gets a copy of the whole file, so nothing here can use the project folder.

/** The lists of a design system, each with what one of its styles is called. Colors are split by the first job they do. */
export const KINDS = [
  { id: 'fill', list: 'colors', one: 'background color' }, { id: 'line', list: 'colors', one: 'line color' }, { id: 'text', list: 'colors', one: 'text color' },
  { id: 'size', list: 'sizes', one: 'text size' }, { id: 'weight', list: 'weights', one: 'text weight' }, { id: 'font', list: 'fonts', one: 'font' },
  { id: 'corner', list: 'corners', one: 'corner' }, { id: 'space', list: 'spaces', one: 'spacing' }, { id: 'shadow', list: 'shadows', one: 'shadow' },
];
const isKind = (kind, style) => kind.list !== 'colors' || style.jobs[0] === kind.id;
const mergedIn = s => [...new Set(s.merge ?? [])].filter(v => v !== s.value);

/** One choice for each kind of style that has something to merge: how many there are, how many would do, and what becomes what. */
export const choicesOf = design => KINDS.flatMap(kind => {
  const all = design[kind.list].filter(s => isKind(kind, s)), moves = all.filter(s => mergedIn(s).length).map(s => ({ name: s.name, to: s.value, from: mergedIn(s) }));
  return moves.length ? [{ id: kind.id, one: kind.one, now: all.reduce((n, s) => n + 1 + mergedIn(s).length, 0), then: all.length, moves }] : [];
});

/** The design system with the names the person asked for instead, each by its list and id. */
export const renamed = (design, names = []) => names.reduce((d, { list, id, name }) => ({ ...d, [list]: d[list].map(s => s.id === id ? { ...s, name } : s) }), design);

/** What the agent has a question about, each with a key of its own: two styles can raise the same question, and an answer is only about the question it was given to. */
export const asked = design => [...new Set(KINDS.map(k => k.list)), 'components'].flatMap(list => design[list].filter(s => s.ask).map(s => ({ key: `${list}/${s.id}/${s.ask}`, name: s.name, ask: s.ask })));

/**
 * The design system with the choices made. Kinds in `keep` are not tidied up, so every value stays, with a number after its name.
 * `jobs` holds what each color was seen doing, since a color that stays takes on no job of the others.
 */
export function tidied(design, keep = [], jobs = {}) {
  const out = { ...design };
  for (const list of new Set(KINDS.map(k => k.list))) {
    const ids = new Set(design[list].map(s => s.id)), names = new Set(design[list].map(s => s.name));
    out[list] = design[list].flatMap(s => {
      if (!KINDS.some(k => k.list === list && isKind(k, s) && keep.includes(k.id))) return [s];
      const plain = { ...s }; delete plain.merge; delete plain.ask;
      let n = 1;
      const next = () => { do n++; while (ids.has(`${s.id}-${n}`) || names.has(`${s.name} ${n}`)); ids.add(`${s.id}-${n}`); return { id: `${s.id}-${n}`, name: `${s.name} ${n}` }; };
      const own = value => { const did = s.jobs?.filter(j => jobs[value]?.includes(j)); return { ...plain, value, ...(did?.length ? { jobs: did } : {}) }; };
      return [{ ...own(s.value), ...(s.ask ? { ask: s.ask } : {}) }, ...mergedIn(s).map(value => ({ ...own(value), ...next() }))];
    });
  }
  return out;
}
