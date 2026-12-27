// Ideas for a better look, each drawn on one of the app's screens. The person takes the ones they like, together with using the design system there.

/** The ideas on the page. New ones can be here already while their pictures load, and an answer is about the ones that show. */
let drawnLooks = null;
const LOOKS_KEY = () => `uxmate-${B.project}-${B.run}-looks`;
let takenLooks = null;
/** Which ideas the person took. A choice is about the pictures it was made on, so new ones start over. */
function taken(at = (drawnLooks ?? B.looks)?.at) {
  try { takenLooks = JSON.parse(localStorage.getItem(LOOKS_KEY())) ?? takenLooks; } catch {}
  return takenLooks?.at === at ? takenLooks.ids : [];
}
const keepLooks = (at, ids) => { takenLooks = { at, ids }; try { localStorage.setItem(LOOKS_KEY(), JSON.stringify(takenLooks)); } catch {} };
addEventListener('storage', e => { if (page === 'design' && e.key === LOOKS_KEY()) { renderPage(); renderDock(); } });
/** Whether there are ideas to choose from, or some went along with what was sent. Once the screens use the design system, or another one is being made, the choice is over. */
const looksOpen = () => !!B.looks && B.design?.sent?.state === 'done' && B.use?.state !== 'done' && !B.styles?.wanted && (!usePending() || sentLooks().length > 0);
/** The ideas that went along with what was sent. */
const sentLooks = () => B.use?.ideas ?? [];

function looksPage() {
  drawnLooks = B.looks;
  const { ideas, at: round, screens } = drawnLooks, locked = usePending(), mine = locked ? sentLooks().map(i => i.id) : taken(round), sizes = Object.keys(SIZES).filter(z => ideas.some(i => i.before[z]));
  const size = sizes.includes(lookSize) ? lookSize : narrow() && sizes.includes('phone') ? 'phone' : 'desktop';
  const pick = (id, on) => { at.problem = ''; const now = taken(round).filter(x => x !== id); keepLooks(round, on ? [...now, id] : now); renderPage(); renderDock(); };
  const reach = i => i.screens === screens && screens > 1 ? 'Changes every screen.' : i.screens ? `Changes ${plural(i.screens, 'screen')}.` : 'Changes phones only.';
  const draw = i => {
    const on = mine.includes(i.id), same = !i.changed[size];
    return h('section', {}, h('div', { class: 'screen-name' }, h('h3', {}, i.title), locked ? h('small', {}, on ? 'You took it' : 'Skipped') : seg(`What to do with: ${i.title}`, `idea-${i.id}`, [['Take it', on, () => pick(i.id, true), true], ['Skip', !on, () => pick(i.id, false)]])),
      h('p', { class: 'its-why' }, i.why, ' ', h('small', {}, reach(i))),
      !i.before[size] ? h('p', { class: 'mine' }, `This screen could not be pictured on a ${size}.`) : same ? h('p', { class: 'mine' }, `This one looks the same on a ${size}.`) : h('div', { class: `pair ${size}` }, pictureOf(i, 'before', size), pictureOf(i, 'after', size)));
  };
  return h('div', { class: 'sheet-of screens' }, h('h2', {}, 'Ideas for a better look'), h('p', {}, locked ? 'Your agent builds the ones you took.' : 'Drawn on your own screens. No code changes until you say yes.'), B.use?.state === 'back' ? agentSays(B.use.note) : null,
    sizes.length > 1 ? seg('Screen size', 'look-size', sizes.map(z => [SIZES[z], z === size, () => { lookSize = z; renderPage(); }])) : null, ideas.map(draw));
}
