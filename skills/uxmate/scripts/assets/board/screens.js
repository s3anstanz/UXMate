// The app's screens before and after they use the design system. The person keeps them, says what is off, or has it all put back.

/** Which size the pictures are of. A small window starts with the phone, whose pictures fit beside each other there. */
let lookSize = null;
const SIZES = { desktop: 'Desktop', phone: 'Phone' };
/** Notes that are not sent yet, by screen. They stay until they are sent, also when the agent takes new pictures while someone writes. */
let jotted = {};
const jotKey = () => `uxmate-${B.project}-${B.run}-screens`;
const jots = () => { try { jotted = JSON.parse(localStorage.getItem(jotKey())) ?? jotted; } catch {} return jotted; };
const keepJots = notes => { jotted = notes; try { localStorage.setItem(jotKey(), JSON.stringify(notes)); } catch {} };
addEventListener('storage', e => { if (page === 'design' && e.key === jotKey()) { renderPage(); renderDock(); } });
const jottedNow = () => seenUse().screens.filter(s => jots()[s.url]?.trim()).length;

/** Whether this comes before anything else about the design system: the screens are changing, or wait to be looked at. */
const usePending = () => ['waiting', 'working', 'ready'].includes(B.use?.state);
/** The pictures on the page. New ones can be here already while others load, and an answer is about the ones that show. */
let drawnUse = null;
const seenUse = () => hasLooks() && drawnUse || B.use;
/** Whether there are pictures from after to look at, now or while the agent works on what they said about them. */
const hasLooks = () => usePending() && !!B.use.screens?.some(s => s.after);
const looksReady = () => B.use?.state === 'ready';
/** How much of a screen changed in a way that most others did not. */
const own = (s, size) => s.own?.[size] ?? s.changed?.[size] ?? 0;
/** Which screens show at which size: one that changed, one that is gone, and one with a note, so no note is ever out of sight. */
function looksOf({ screens, fixed = {} }, notes) {
  const sizes = Object.keys(SIZES).filter(z => screens.some(s => s.before[z])), gone = (s, z) => !s.after?.[z], moved = z => screens.some(s => s.before[z] && (gone(s, z) || s.changed[z])), noted = screens.filter(s => notes[s.url] !== undefined || fixed[s.url]);
  // It starts where every note shows and something changed, so new pictures never take a note away from who is writing it.
  const first = [...sizes].sort((a, b) => narrow() ? (b === 'phone') - (a === 'phone') : 0), holds = first.filter(z => noted.every(s => s.before[z])), size = sizes.includes(lookSize) ? lookSize : holds.find(moved) ?? holds[0] ?? first.find(moved) ?? first[0], all = screens.filter(s => s.before[size]);
  return { sizes, size, all, changed: moved(size), away: noted.some(s => !s.before[size]), other: sizes.find(z => z !== size && moved(z)), shown: all.filter(s => gone(s, size) || s.changed[size] || noted.includes(s)).sort((a, b) => gone(b, size) - gone(a, size) || !!fixed[b.url] - !!fixed[a.url] || own(b, size) - own(a, size) || (b.changed?.[size] ?? 0) - (a.changed?.[size] ?? 0)) };
}
/** One screen large, with both pictures in the same place, so even a small change shows when they switch. */
function lookCloser(s, size, now) {
  const name = nameOfScreen(s), other = now === 'before' ? 'after' : 'before', turnTo = to => lookCloser(s, size, to);
  show(name, 'closer', s[other]?.[size] ? seg('Which picture', 'closer', [['Before', now === 'before', () => turnTo('before')], ['After', now === 'after', () => turnTo('after')]]) : null,
    h('button', { class: 'whole', 'data-k': 'closer', 'aria-label': s[other]?.[size] ? `${name}, ${now}. Show ${other}` : `${name}, ${now}. Close`, onclick: () => s[other]?.[size] ? turnTo(other) : dialog.close() }, h('img', { src: link(s[now][size]), alt: '' })));
  dialog.querySelector(`[data-k="closer:${now === 'before' ? 'Before' : 'After'}"]`)?.focus({ preventScroll: true });
}
const pathOfScreen = s => { const u = new URL(s.url); return `${u.pathname}${u.search}${/^#!?\//.test(u.hash) ? u.hash : ''}`; };
/** Whether another screen has the same title. Many apps give every page one, and then only the address tells them apart. An idea has a title of its own. */
const sharesTitle = s => !s.id && [...seenUse()?.screens ?? [], ...pages].some(o => o.url !== s.url && pageTitle(o) === pageTitle(s));
const nameOfScreen = s => !pageTitle(s) || sharesTitle(s) ? pathOfScreen(s) : pageTitle(s);
/** One picture of a screen, or of an idea drawn on it. New pictures take the room of the ones they replace, so the page stays where it is while they load. */
function pictureOf(s, now, size) {
  const k = `look:${s.id ?? s.url}:${now}`, was = document.querySelector(`[data-k="${CSS.escape(k)}"] img`), src = s[now]?.[size], img = src && h('img', { src: link(src), alt: '', loading: 'lazy' });
  if (img) img.style.aspectRatio = was?.naturalWidth ? `auto ${was.naturalWidth} / ${was.naturalHeight}` : was?.style.aspectRatio || 'auto 8 / 5';
  return h('figure', {}, h('figcaption', {}, now === 'before' ? 'Before' : 'After'), img ? h('button', { class: 'whole', 'data-k': k, 'aria-label': `Look closer at ${nameOfScreen(s)}, ${now}`, onclick: () => lookCloser(s, size, now) }, img) : h('p', { class: 'mine' }, 'This screen is not there any more.'));
}
const agentSays = note => note ? h('p', {}, `Your agent says: “${note}”`) : null;
function screensPage() {
  drawnUse = B.use;
  const { screens, state, note, notes: sent, missing = [], fixed = {} } = B.use, asked = state !== 'ready', notes = asked ? sent : jots();
  const { sizes, size, all, changed, away, other, shown } = looksOf(B.use, notes), lost = [...missing.filter(u => !screens.some(s => s.url === u)), ...screens.filter(s => !s.before[size])], same = all.length - shown.length;
  const jot = (s, text) => { const next = { ...jots() }; if (text === null) delete next[s.url]; else next[s.url] = text; keepJots(next); };
  const draw = s => {
    const open = notes[s.url] !== undefined, name = nameOfScreen(s);
    return h('section', {}, h('div', { class: 'screen-name' }, h('h3', {}, name, sharesTitle(s) && pageTitle(s) ? [' ', h('small', {}, pageTitle(s))] : null),
      asked ? null : h('button', { class: 'btn small', 'data-k': `off:${s.url}`, 'aria-expanded': String(open), 'aria-label': `${open ? 'It is fine' : 'Something’s off'}: ${name}`, onclick: () => { jot(s, open ? null : ''); at.problem = ''; renderPage(); renderDock(); if (!open) document.querySelector(`[data-k="${CSS.escape(`jot:${s.url}`)}"]`)?.focus(); } }, open ? 'It’s fine' : 'Something’s off')),
    fixed[s.url] ? h('p', { class: 'its-why' }, `You wrote: “${fixed[s.url]}”`) : null,
    h('div', { class: `pair ${size}` }, pictureOf(s, 'before', size), pictureOf(s, 'after', size)),
    open ? asked ? h('p', { class: 'mine' }, `Your note: ${notes[s.url]}`) : h('label', { class: 'field' }, 'What’s off?', h('textarea', { rows: 2, 'data-k': `jot:${s.url}`, 'aria-label': `What’s off? ${name}`, value: notes[s.url], disabled: sending, oninput: e => { jot(s, e.target.value); renderDock(); } })) : null);
  };
  const paths = list => list.map(x => pathOfScreen(typeof x === 'string' ? { url: x } : x)).join(', ');
  const nothing = other ? `Nothing changed on a ${size}. Look at ${SIZES[other]}.` : lost.length ? 'These screens look the same as before.' : 'Every screen looks the same as before.';
  return h('div', { class: 'sheet-of screens' }, h('h2', {}, 'Before and after'),
    h('p', {}, [changed ? `${shown.some(s => fixed[s.url]) ? 'The ones you wrote about come first, then the biggest changes' : 'The biggest changes come first'}${shown.some(s => own(s, size) < s.changed?.[size]) ? ', not counting what changed on most screens' : ''}.` : nothing, changed && same ? `${plural(same, 'other screen')} ${same === 1 ? 'looks' : 'look'} the same.` : '', lost.length ? `Not pictured: ${paths(lost)}.` : '', away ? `You wrote a note under ${SIZES[sizes.find(z => z !== size)]}.` : ''].filter(Boolean).join(' ')),
    agentSays(note),
    sizes.length > 1 ? seg('Screen size', 'look-size', sizes.map(z => [SIZES[z], z === size, () => { lookSize = z; renderPage(); }])) : null, shown.map(draw));
}

const useIt = () => { keepJots({}); const seen = looksOpen() ? drawnLooks ?? B.looks : null; return tellDesign('design-use', { of: B.design?.sent?.sentAt, ...(seen ? { ideas: taken(seen.at), drawn: seen.at } : {}) }); };
const answerLooks = ask => tellDesign('design-look', { ask, sentAt: seenUse().sentAt, ...(ask === 'fix' ? { notes: jots() } : {}) }, () => { if (ask !== 'undo') keepJots({}); });
/** Takes the last request back. Notes that were sent are there to change again. */
const takeUseBack = () => tellDesign('design-use-back', { sentAt: seenUse().sentAt }, r => { if (!r.back) return; keepJots({ ...jots(), ...r.notes }); if (r.ideas?.length) keepLooks(r.drawn, r.ideas); });
/** What the bar says about using the design system on the screens. `home` is where people see it among everything else. */
function useTurn(home, leave) {
  const { state, ask } = B.use ?? {}, undo = ask === 'undo', where = home ? plain('Take a look', openDesign) : null;
  if (state === 'waiting') return turn(false, 'Sent. It is in line', undo ? 'Your agent puts your screens back as they were.' : 'Your agent changes your screens, then shows you each one before and after.', home ? where : plain('Take it back', takeUseBack), WF.length && !home ? leave : null);
  if (state === 'working') return turn(false, undo ? 'Your agent is putting your screens back' : 'Your agent is changing your screens', undo ? 'They will look as they did before.' : 'You see each one before and after. Nothing for you to do now.', WF.length && !home ? leave : null);
  if (state === 'ready' && home) return turn(true, 'Your screens are ready to look at', 'See each one before and after, and say if it stays.', go('Take a look', openDesign));
  if (state === 'ready') { const n = jottedNow(); return turn(true, 'Do your screens still look right?', n ? 'Your agent fixes what you wrote and shows you again.' : 'If one looks off, say what is wrong with it.', plain('Put it all back', () => answerLooks('undo')), go(sending ? 'Sending' : n ? `Send ${plural(n, 'note')}` : 'Yes, keep them', () => answerLooks(n ? 'fix' : 'keep'))); }
  if (state === 'done') return turn(true, 'Your screens use your design system', 'New screens can use the same names.', home || narrow() ? null : againButton(), leave);
  const later = WF.length && !home ? plain('Not now', goHome) : plain('Finish the review', finishReview), again = home || narrow() ? null : againButton(), was = state !== 'back' ? '' : B.use.note ? 'Your agent put your screens back. ' : 'Your screens look as they did before. ';
  if (!looksOpen()) return turn(true, 'Use it on your screens?', `${was}Your agent changes your screens, and you see them before and after.`, again, later, go(sending ? 'Sending' : 'Yes, use it', () => { openDesign(); useIt(); }));
  const all = plural(B.looks.ideas.length, 'idea'), n = taken().length;
  if (home) return turn(true, `Your agent has ${all} for a better look`, `${was}Take the ones you like. They go on your screens with your design system.`, later, go('Take a look', openDesign));
  return turn(true, 'Which ideas do you like?', `${was}Your agent puts them on your screens with your design system.`, again, later, go(sending ? 'Sending' : n ? `Use it with ${plural(n, 'idea')}` : 'Use it without ideas', useIt));
}
/** Asks for another design system. The bar has no room for it in a small window, so it is on the page there. */
const againButton = () => WF.length ? plain(sending ? 'Asking' : 'Make it again', () => tellDesign('design-ask')) : null;
