// The design system page: what the app uses, what could be tidied up, and one question.

/** The last one there was. It stays on the page while the agent writes a new one. */
let lastDesign = null;
/** What the person chose on it, or what was sent. */
const tidy = () => B.design?.sent ?? X.tidy;
function openDesign() { giveBack(); hush(); Object.assign(at, { mode: 'home', wf: null, key: null }); page = 'design'; renderPage(); settle({ ms: 0 }); $('#page').scrollTop = 0; }
/** An element drawn in the app's own style. Each value was read from a screen, and is set as a style, never as HTML. */
function styled(tag, cls, style, ...kids) { const el = h(tag, { class: cls }, kids); Object.assign(el.style, style); return el; }
const roundness = v => v === 'round' ? '999px' : v;
const fontOf = () => { const f = lastDesign.design.fonts[0]?.value; return f ? `${JSON.stringify(f)}, system-ui, sans-serif` : ''; };

/** A component in each of its looks. Words made for something dark behind them get a dark place of their own. */
function partSample(c) {
  const look = l => styled('span', `look ${c.kind}`, { background: l.fill ?? '', color: l.text ?? '', border: l.line ? `1px solid ${l.line}` : '', borderRadius: roundness(l.corner ?? ''), boxShadow: l.shadow ?? '', fontFamily: fontOf(), fontSize: l.size ? `min(${l.size}, 28px)` : '', fontWeight: l.weight ?? '', padding: c.kind === 'card' ? '' : l.padding ?? '' }, { button: 'Button', label: 'Label', field: 'Text' }[c.kind]);
  return h('div', { class: 'both', 'aria-hidden': 'true' }, [false, true].map(pale => { const all = c.looks.filter(l => l.pale === pale); return all.length ? h('div', { class: `looks${pale ? ' pale' : ''}` }, all.map(look)) : null; }));
}
function designPage() {
  lastDesign = B.design ?? lastDesign; if (!lastDesign) return null;
  const d = lastDesign, mine = tidy(), locked = !B.design || !!d.sent || sending, now = tidied(d.design, mine.keep, d.jobs), choices = choicesOf(d.design);
  const part = (title, list, cls, draw) => list.length ? h('section', {}, h('h3', {}, title, ' ', h('small', {}, String(list.length))), h('ul', { class: cls }, list.map(s => h('li', {}, draw(s))))) : null;
  const words = (s, value) => h('span', {}, h('b', {}, s.name), h('small', {}, value));
  const bySize = [...now.sizes].sort((a, b) => parseFloat(b.value) - parseFloat(a.value));
  // Components that share their code cannot be told apart on screen, so what was seen shows once, under all their names.
  const alike = c => JSON.stringify([c.kind, c.looks]), parts = now.components.filter((c, i, all) => all.findIndex(o => alike(o) === alike(c)) === i).map(c => ({ ...c, name: now.components.filter(o => alike(o) === alike(c)).map(o => o.name).join(', ') }));
  const asks = asked(d.design);
  // New data can come in between, so each change looks up the answers again.
  const write = (label, k, value, set) => h('label', { class: 'field' }, label, h('textarea', { rows: 2, 'data-k': k, value, disabled: locked, oninput: e => { set(e.target.value); save(); } }));
  const choose = (id, on) => { at.problem = ''; tidy().keep = tidy().keep.filter(k => k !== id).concat(on ? [id] : []); save(); renderPage(); renderDock(); };
  const choice = c => {
    const kept = mine.keep.includes(c.id);
    return h('section', {}, h('h3', {}, `${plural(c.now, c.one)}, ${c.then} would do`), h('ul', { class: 'moves' }, c.moves.map(m => h('li', {}, h('span', {}, `${m.from.join(', ')} ${m.from.length === 1 ? 'becomes' : 'become'} ${m.to} (${m.name})`), ['fill', 'line', 'text'].includes(c.id) ? h('span', { class: 'chips', 'aria-hidden': 'true' }, [...m.from, m.to].map(v => styled('i', '', { background: v }))) : null))),
      d.sent ? h('p', {}, kept ? 'You kept all of them.' : 'You chose to tidy up.') : locked ? null : seg(`${c.one}s`, `tidy-${c.id}`, [['Tidy up', !kept, () => choose(c.id, false), true], ['Keep all', kept, () => choose(c.id, true)]]));
  };
  return h('div', { class: 'system' },
    h('div', { class: 'sheet-of' }, h('h2', {}, `What ${B.project} looks like`), h('p', {}, `Found on ${plural(d.screens, 'screen')}.${d.unread ? ` ${plural(d.unread, 'screen')} could not be read.` : ''} Hover, focus and dark mode were not checked.`),
      part('Colors', now.colors, 'swatches', s => [styled('i', '', { background: s.value }), words(s, s.value)]),
      part('Text sizes', bySize, 'sizes', s => [styled('span', 'big', { fontFamily: fontOf(), fontSize: `min(${s.value}, 48px)` }, s.name), h('small', {}, s.value)]),
      part('Fonts', now.fonts, 'plain', s => words(s, s.value)), part('Text weights', now.weights, 'plain', s => words(s, s.value)),
      part('Corners', now.corners, 'swatches corners', s => [styled('i', '', { borderRadius: roundness(s.value) }), words(s, s.value)]),
      part('Spacing', now.spaces, 'plain', s => words(s, s.value)), part('Shadows', now.shadows, 'swatches', s => [styled('i', 'cast', { boxShadow: s.value }), words(s, '')]),
      part('Components', parts, 'parts', c => [partSample(c), words(c, plural(c.screens, 'screen'))])),
    h('div', { class: 'sheet-of tidy' }, h('h2', {}, choices.length ? `${plural(choices.length, 'thing')} to tidy up` : 'Nothing to tidy up'), choices.length ? h('p', {}, 'Each one is already set to what your agent suggests.') : null, choices.map(choice),
      h('section', {}, asks.map(s => write(`${s.name}: ${s.ask}`, `ask:${s.key}`, mine.answers[s.key] ?? '', v => { tidy().answers[s.key] = v; })), write('Anything else?', 'design-note', mine.note, v => { tidy().note = v; }))));
}
/** Says yes, or takes it back. What was sent is kept by the server, so a later proposal starts fresh, and taking it back gives every answer back. */
async function sendDesign(path) {
  if (sending || shut()) return;
  // New data can be here already while its pictures load. The answer is about what is still on the page.
  const { hash, sent } = lastDesign, mine = sent ?? X.tidy;
  sending = true; at.problem = ''; renderPage(); renderDock();
  const r = await fetch(link(path), { method: 'POST', body: JSON.stringify({ run: B.run, hash, ...mine }) }).catch(() => null);
  if (!await refused(r)) { const { keep, answers, note } = path === 'design' ? noTidy() : mine; X.tidy = { keep, answers, note }; save(); await refetch(); }
  // Drafts are not saved while something is sent, so it is saved again now.
  sending = false; save(); if (page) renderPage(); renderDock();
}
function designBar() {
  const back = go('Back to workflows', goHome), sent = B.design?.sent?.state;
  if (!B.design) return turn(false, 'This design system is out of date', 'It can be answered again once your agent has updated it.', back);
  if (sent === 'waiting') return turn(false, 'Sent. It is in line', 'Your agent writes it into the project. No screen changes yet.', plain('Take it back', () => sendDesign('design-back')), back);
  if (sent) return turn(sent === 'done', sent === 'done' ? 'Your design system is in the project' : 'Your agent is writing it into the project', 'No screen of your app changes.', back);
  const n = choicesOf(B.design.design).filter(c => !tidy().keep.includes(c.id)).length;
  return turn(true, `Does this look like ${B.project}?`, `Your agent writes it into the project${n ? `, with ${plural(n, 'thing')} tidied up` : ''}. No screen changes yet.`, go(sending ? 'Sending' : 'Yes, create it', () => sendDesign('design')));
}
