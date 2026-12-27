// The design system page: what the app uses, what could be tidied up, and one question.

/** The last one there was. It stays on the page while the agent writes a new one. */
let lastDesign = null;
// Answers that are not sent yet have a place of their own, so saving a workflow in another tab cannot replace them.
// "after" is the finished design system they follow, since answers never carry over to the next one.
let typed = null;
const tidyKey = () => `uxmate-${B.project}-${B.run}-design`;
function draftAfter(after) {
  try { typed = JSON.parse(localStorage.getItem(tidyKey())) ?? typed; } catch {}
  if (typed?.after !== after) typed = { after, keep: [], answers: {}, note: '' };
  return typed;
}
const keepTidy = t => { typed = t; try { localStorage.setItem(tidyKey(), JSON.stringify(t)); } catch {} };
/** What the person chose on the design system on the page, or what was sent. */
const tidy = (d = lastDesign) => d.sent ?? draftAfter(d.after);
/** Changes an answer. The page can still show the one before while the pictures of new data load, so this goes by the page. */
const adjust = change => { if (lastDesign.sent) return; const mine = tidy(); change(mine); keepTidy(mine); };
// Another tab with the same page open changed something.
addEventListener('storage', e => { if (page === 'design' && e.key === tidyKey()) { renderPage(); renderDock(); } });
function openDesign() { giveBack(); hush(); Object.assign(at, { mode: 'home', wf: null, key: null }); page = 'design'; renderPage(); settle({ ms: 0 }); $('#page').scrollTop = 0; }
/** An element drawn in the app's own style. Each value was read from a screen, and is set as a style, never as HTML. */
function styled(tag, cls, style, ...kids) { const el = h(tag, { class: cls }, kids); Object.assign(el.style, style); return el; }
/** The styles are counted once for pages that share a layout, so this is fewer than the number of screens elsewhere. */
const kinds = n => `${plural(n, 'kind')} of screen`;
const roundness = v => v === 'round' ? '999px' : v;
const fontOf = () => { const f = lastDesign.design.fonts[0]?.value; return f ? `${JSON.stringify(f)}, system-ui, sans-serif` : ''; };

/** Whether a button holds only an icon. It is drawn without a word, and with a dot when it has no shape of its own. */
const iconOnly = (c, l) => c.kind === 'button' && !l.text;
/** A component in each of its looks. Words made for something dark behind them get a dark place of their own. */
function partSample(c) {
  const look = l => styled('span', `look ${c.kind}${iconOnly(c, l) ? ` icon${l.fill || l.line || l.shadow ? '' : ' plain'}` : ''}`, { background: l.fill ?? '', color: l.text ?? '', border: l.line ? `1px solid ${l.line}` : '', borderRadius: roundness(l.corner ?? ''), boxShadow: l.shadow ?? '', fontFamily: fontOf(), fontSize: l.size ? `min(${l.size}, 28px)` : '', fontWeight: l.weight ?? '', padding: c.kind === 'card' ? '' : l.padding ?? '' }, iconOnly(c, l) ? null : { button: 'Button', label: 'Label', field: 'Text' }[c.kind]);
  return h('div', { class: 'both', 'aria-hidden': 'true' }, [false, true].map(pale => { const all = c.looks.filter(l => l.pale === pale); return all.length ? h('div', { class: `looks${pale ? ' pale' : ''}` }, all.map(look)) : null; }));
}
/** A review of nothing but the design system starts on its page. */
const onlyDesign = () => !B.live && !WF.length && !!B.design && !shut();
/** Tells the server, and shows what came of it. `then` gets its answer first. */
async function tellDesign(path, body, then) {
  if (sending || shut()) return; sending = true; at.problem = ''; if (page) renderPage(); renderDock();
  const r = await fetch(link(path), { method: 'POST', body: JSON.stringify({ run: B.run, ...body }) }).catch(() => null);
  if (!await refused(r)) { then?.(await r.json()); await refetch(); }
  sending = false; if (page) renderPage(); renderDock();
}
const noDesign = () => tellDesign('design-no', {}, () => say('No design system. It stays under More.'));
/** Whether every workflow is decided and finished. */
const nothingOpen = () => !['check', 'ready', 'working', 'waiting'].some(s => inStage(s).length);
/** Whether the person asked for one in this review, and it is there. One they passed over before stays under More. */
const designReady = () => !!B.design && !B.design.sent && !B.styles?.wanted && (!!B.styles?.asked || !WF.length);
/** What the bar asks about the design system once no workflow needs anything. Nothing for most apps. */
function designTurn() {
  const s = B.styles, sent = B.design?.sent?.state, finish = plain('Finish the review', finishReview);
  if (usePending()) return useTurn(true);
  if (s?.wanted) return turn(false, 'Your agent is putting your design system together', 'It comes back here. Nothing for you to do now.', plain('Finish without it', finishReview));
  if (sent === 'waiting' || sent === 'working') return turn(false, 'Your agent is writing your design system into the project', 'No screen of your app changes.', finish);
  if (designReady()) return turn(true, 'Your design system is ready to look at', 'Nothing is written into the project before you say yes.', finish, go('Take a look', openDesign));
  // In a later audit it stays under More.
  if (sent === 'done' && (B.design.sent.now && B.use?.state !== 'done' || !WF.length)) return useTurn(true, go('Finish the review', finishReview));
  if (s?.offer) return turn(true, 'Want a design system?', `${B.project} doesn’t have one, and its styles have drifted: ${s.drift.slice(0, 2).join(' and ')}.`, plain('No thanks', noDesign), go('Take a look', openDesign));
  return null;
}
/** The page before there is a design system: what it would be made from. */
function noDesignYet() {
  const s = B.styles; if (!s) return null;
  const names = { sizes: 'text size', weights: 'text weight', fonts: 'font', corners: 'corner' };
  return h('div', { class: 'sheet-of system-of' }, h('h2', {}, 'Design system'), h('p', {}, 'One name for each color, text style and component, so every screen uses the same ones. Your agent can make one from what it saw.'),
    h('section', {}, h('h3', {}, 'Colors used most'), h('ul', { class: 'swatches' }, s.colors.map(c => h('li', {}, styled('i', '', { background: c }), h('small', {}, c))))),
    h('section', {}, h('h3', {}, `Seen on ${kinds(s.screens)}`), h('ul', { class: 'plain' }, Object.entries(s.counts).map(([k, n]) => h('li', {}, h('span', {}, h('b', {}, String(n)), h('small', {}, plural(n, names[k]).replace(/^\S+ /, ''))))))));
}
/** Which of its three pages the design system is on: the screens before and after, the ideas, or what the app looks like. */
const designView = () => hasLooks() ? 'screens' : looksOpen() ? 'ideas' : 'system';
function designPage() {
  if (hasLooks()) return screensPage();
  if (looksOpen()) return [looksPage(), systemPage()];
  drawnLooks = null; return systemPage();
}
function systemPage() {
  lastDesign = B.design ?? lastDesign; if (!lastDesign) return noDesignYet();
  const d = lastDesign, mine = tidy(), locked = !B.design || !!d.sent || sending || usePending(), now = renamed(tidied(d.design, mine.keep, d.jobs), d.sent?.names), choices = choicesOf(renamed(d.design, d.sent?.names));
  // Once it is written, nothing is left to do here. The page says what was done, in the names only or on the screens too.
  const written = d.sent?.state === 'done', onScreens = written && B.use?.state === 'done', merged = choices.filter(c => !mine.keep.includes(c.id)).length;
  const part = (title, list, cls, draw) => list.length ? h('section', {}, h('h3', {}, title, ' ', h('small', {}, String(list.length))), h('ul', { class: cls }, list.map(s => h('li', {}, draw(s))))) : null;
  const words = (s, value) => h('span', {}, h('b', {}, s.name), h('small', {}, value));
  const bySize = [...now.sizes].sort((a, b) => parseFloat(b.value) - parseFloat(a.value));
  // Components that share their code cannot be told apart on screen, so what was seen shows once, under all their names.
  const alike = c => JSON.stringify([c.kind, c.looks]), parts = now.components.filter((c, i, all) => all.findIndex(o => alike(o) === alike(c)) === i).map(c => ({ ...c, name: now.components.filter(o => alike(o) === alike(c)).map(o => o.name).join(', ') }));
  const asks = asked(renamed(d.design, d.sent?.names));
  const write = (label, k, value, set) => h('label', { class: 'field' }, label, h('textarea', { rows: 2, 'data-k': k, value, disabled: locked, oninput: e => adjust(t => set(t, e.target.value)) }));
  const choose = (id, on) => { at.problem = ''; adjust(t => { t.keep = t.keep.filter(k => k !== id).concat(on ? [id] : []); }); renderPage(); renderDock(); };
  const choice = c => {
    const kept = mine.keep.includes(c.id);
    return h('section', {}, h('h3', {}, !written ? `${plural(c.now, c.one)}, ${c.then} would do` : kept ? plural(c.now, c.one) : `${plural(c.now, c.one)} became ${c.then}`), written && kept ? null : h('ul', { class: 'moves' }, c.moves.map(m => h('li', {}, h('span', {}, `${m.from.join(', ')} ${written ? 'became' : m.from.length === 1 ? 'becomes' : 'become'} ${m.to} (${m.name})`), ['fill', 'line', 'text'].includes(c.id) ? h('span', { class: 'chips', 'aria-hidden': 'true' }, [...m.from, m.to].map(v => styled('i', '', { background: v }))) : null))),
      d.sent ? kept || !written ? h('p', {}, kept ? 'You kept all of them.' : 'You chose to tidy up.') : null : locked ? null : seg(`${c.one}s`, `tidy-${c.id}`, [['Tidy up', !kept, () => choose(c.id, false), true], ['Keep all', kept, () => choose(c.id, true)]]));
  };
  return h('div', { class: 'system' },
    h('div', { class: 'sheet-of' }, h('h2', {}, `What ${B.project} looks like`), h('p', {}, `Found on ${kinds(d.screens)}. Pages that share a layout, such as two tasks, count as one.${d.unread ? ` ${plural(d.unread, 'screen')} could not be read.` : ''} Hover, focus and dark mode were not checked.`), B.use?.state === 'back' && !looksOpen() ? agentSays(B.use.note) : null, B.use?.state === 'done' && sentLooks().length ? h('p', {}, `Your screens also have the ideas you took: ${sentLooks().map(i => i.title).join(', ')}. DESIGN.md has their values.`) : null,
      part('Colors', now.colors, 'swatches', s => [styled('i', '', { background: s.value }), words(s, s.value)]),
      part('Text sizes', bySize, 'sizes', s => [styled('span', 'big', { fontFamily: fontOf(), fontSize: `min(${s.value}, 48px)` }, s.name), h('small', {}, s.value)]),
      part('Fonts', now.fonts, 'plain', s => words(s, s.value)), part('Text weights', now.weights, 'plain', s => words(s, s.value)),
      part('Corners', now.corners, 'swatches corners', s => [styled('i', '', { borderRadius: roundness(s.value) }), words(s, s.value)]),
      part('Spacing', now.spaces, 'plain', s => words(s, s.value)), part('Shadows', now.shadows, 'swatches', s => [styled('i', 'cast', { boxShadow: s.value }), words(s, '')]),
      part('Components', parts, 'parts', c => [partSample(c), words(c, kinds(c.screens))])),
    h('div', { class: 'sheet-of tidy' }, h('h2', {}, written ? merged ? `${plural(merged, 'thing')} tidied up` : 'Nothing was tidied up' : choices.length ? `${plural(choices.length, 'thing')} to tidy up` : 'Nothing to tidy up'),
      written ? merged && !onScreens ? h('p', {}, 'Only in the names so far. Your screens still have the old values.') : null : choices.length ? h('p', {}, 'Each one is already set to what your agent suggests.') : null, choices.map(choice),
      h('section', {}, asks.map(s => write(`${s.name}: ${s.ask}`, `ask:${s.key}`, mine.answers[s.key] ?? '', (t, v) => { t.answers[s.key] = v; })), write('Anything else?', 'design-note', mine.note, (t, v) => { t.note = v; })),
      narrow() && written && !usePending() && !B.styles?.wanted && WF.length ? h('section', {}, h('p', {}, 'Does your app look different now? Your agent can read it again.'), againButton()) : null));
}
/** Says yes, or takes it back. Taking it back gives every answer back, whichever tab it was sent from. */
async function sendDesign(path) {
  if (sending || shut()) return;
  // New data can be here already while its pictures load. The answer is about what is still on the page.
  const { hash, sent, after } = lastDesign, mine = tidy();
  // Only the tab that really took it back has the answers to put back. Another may have done so before, and changed them since.
  await tellDesign(path, { hash, ...mine }, r => { if (sent && r.back) { const { keep, answers, note } = mine; keepTidy({ after, keep, answers, note }); } });
}
function designBar() {
  // Without workflows there is nothing to go back to.
  const sent = B.design?.sent?.state, back = WF.length ? go('Back to workflows', goHome) : (sent === 'done' ? go : plain)('Finish the review', finishReview);
  if (usePending()) return useTurn(false, back);
  if (B.styles?.wanted) return turn(false, 'Your agent is putting your design system together', 'It shows here when it is ready. Nothing in your app changes.', back);
  if (!B.design && !lastDesign) return turn(true, `Should your agent make one for ${B.project}?`, 'You see it here first. Nothing is written before you say yes.', B.styles?.offer && nothingOpen() ? plain('Finish the review', finishReview) : plain('Back', goHome), go(sending ? 'Asking' : 'Yes, show me one', () => tellDesign('design-ask')));
  if (!B.design) return turn(true, 'This design system is out of date', 'Your app looks different now. Your agent can make it again.', WF.length ? plain('Back', goHome) : back, go(sending ? 'Asking' : 'Make it again', () => tellDesign('design-ask')));
  if (sent === 'waiting') return turn(false, 'Sent. It is in line', 'Your agent writes it into the project. No screen changes yet.', plain('Take it back', () => sendDesign('design-back')), back);
  if (sent === 'done') return useTurn(false, back);
  if (sent) return turn(false, 'Your agent is writing it into the project', 'No screen of your app changes.', back);
  const n = choicesOf(B.design.design).filter(c => !tidy(B.design).keep.includes(c.id)).length;
  return turn(true, `Does this look like ${B.project}?`, `Your agent writes it into the project${n ? `, with ${plural(n, 'thing')} tidied up` : ''}. No screen changes yet.`, go(sending ? 'Sending' : 'Yes, create it', () => sendDesign('design')));
}
