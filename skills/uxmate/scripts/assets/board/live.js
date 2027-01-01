// --- the page while the audit runs ---------------------------------------------------
// The server says where the audit is once a second. The board takes in new data only when something changed.
/** New screens wait this long after a scroll, click or key, so the board never moves under someone's hand. */
const SETTLE = 1200;
const STUCK = 10 * 60000;
/** Nothing new can be shown or sent while this file cannot be read. */
const DAMAGED = 'The file with what earlier audits found, .uxmate/memory.json, is damaged. Ask your agent to repair it.';
let following = true, fresh = null, lost = 0, damaged = false, taking = false, liveSig = '', lastInput = -1e9;
/** What is wrong right now. A damaged file comes first, because it is behind the other problems and lasts until it is repaired. */
const trouble = () => damaged && !B.live ? `${DAMAGED} Your answers are kept on this page.` : at.problem || at.draftProblem;
const stuck = () => !!B.live && !B.live.report && !B.live.over && (lost > 15 || B.live.quiet > STUCK);
/** Whether light passes over the screens: only while the agent is busy with something this page cannot see. */
const sweeping = () => !!B.live && !still.matches && !stuck() && (B.live.stage === 2 || B.live.stage === 3);
const minutes = ms => plural(Math.floor(ms / 60000), 'minute');

// --- following along: the view stays on the newest thing until the person moves it ---
/** The newest screen, or the workflow being recorded, while the agent is still adding to them. */
const newest = () => !B.live || stuck() || B.live.report ? null : at.mode === 'map' && B.live.stage === 1 ? fresh ?? `map/${pages.at(-1)?.id}` : at.mode === 'home' && B.live.stage === 3 ? fresh : null;
/** Whether this is the place where things are happening: screens at first, then the workflows. */
const onAction = () => !!B.live && !at.key && at.mode === (WF.length ? 'home' : 'map');
const tracking = () => following && onAction();
/** The camera on the newest thing. The view then keeps to the edges of what there is. */
function aim() {
  const c = cards.get(newest() ?? (at.mode === 'home' && B.live.stage === 5 ? fresh : null)), place = at.mode === 'home' ? home : scene()?.at; if (!c || !place) return null;
  const r = room(), b = at.mode === 'home' ? c.is.tray : { x: c.rx, y: c.ry, w: c.w, h: c.h }; if (!b) return null;
  return { x: b.x + b.w / 2 - (r.x + r.w / 2 - W / 2) / place.s, y: b.y + b.h / 2 - (r.y + r.h / 2 - H / 2) / place.s };
}
/** After a scroll: moving away stops the following, and moving back to the newest thing starts it again. */
function strayed(to) {
  if (!onAction()) return;
  const v = rest(here(), aim()), on = Math.hypot(v.x - to.x, v.y - to.y) * to.s < 40;
  if (on !== following) { following = on; renderDock(); }
}
/** Whether the board on screen was last drawn from an audit still running. The pulse can hear of the end well before that. */
let running = false;
/** The end of the audit: this tab becomes the report. Someone who is looking at something else gets a button instead. */
async function turnToReport() {
  if (!following || at.mode !== 'home') return;
  const ready = await fetch(link('report')).then(r => r.ok, () => false); if (!ready) return;
  if (!still.matches) await document.body.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, easing: 'ease-in', fill: 'forwards' }).finished;
  location.href = `${link('report')}#findings`;
}

// --- testing: what each workflow's checks have shown so far --------------------------
const testsOn = id => !B.live || B.live.stage === 5 ? B.testing?.[id] : null;
const OUTCOME = { passed: 'Passed', issues: 'Found problems', blocked: 'Could not finish' };
const PROOF = { confirmed: 'Confirmed bug', checking: 'Possible bug, waiting for a second tester', unconfirmed: 'Not confirmed', ux: 'Idea' };
/** How far testing is on one workflow, and what it found. */
function testLine({ checks, found }) {
  const n = state => found.filter(f => f.state === state).length, bugs = n('confirmed'), maybe = n('checking'), ux = n('ux');
  const words = [bugs && plural(bugs, 'bug'), maybe && plural(maybe, 'possible bug'), ux && plural(ux, 'idea')].filter(Boolean).join(', ');
  const over = checks.filter(c => c.outcome), stopped = over.filter(c => c.outcome === 'blocked').length;
  return [over.length < checks.length && `${over.length} of ${plural(checks.length, 'check')} done`, words, stopped && `${stopped} could not finish`].filter(Boolean).join(', ') || (over.every(c => c.outcome === 'passed') ? 'All checks passed' : 'Nothing confirmed');
}
/** Everything testing has shown so far, for one workflow or for all of them. */
function openFound(only) {
  const list = WF.filter(w => testsOn(w.id) && (!only || w.id === only));
  show('Testing so far', 'sheet', list.map(w => { const { checks, found } = testsOn(w.id); return h('section', {}, h('h3', {}, w.title),
    h('ul', { class: 'lenses' }, checks.map(c => h('li', { class: c.outcome }, h('span', {}, c.name), h('span', { class: 'soft' }, OUTCOME[c.outcome] ?? 'Not finished yet')))),
    found.map(f => h('div', { class: 'finding' }, h('p', { class: f.state === 'confirmed' ? 'rt' : 'soft' }, `${PROOF[f.state]}, ${f.severity} severity${f.known ? ', known from an earlier run' : ''}`), h('h4', {}, f.title), h('p', {}, `Expected: ${dot(f.expected)}`), h('p', {}, `Actual: ${dot(f.actual)}`)))); }));
}

const canFollow = () => !B.live.report && !stuck() && !wantsSignIn() && !tracking();
function followAgain() { following = true; WF.length ? goHome() : goMap(); }

/** Puts new data on the board, if it is still the newest once its pictures are here. Screens that were there keep their place and move from it. */
async function take(data, isCurrent) {
  const open = byId.get(at.wf), stage = open && !B.live ? stageOf(open) : '';
  const before = B.testing, old = B.shots ?? {}, had = { flows: WF.length, live: !!B.live, pages: pages.length, mode: at.mode }, next = data.shots ?? {};
  // A new picture under an old name replaces it only once it has loaded.
  await Promise.all(Object.keys(next).filter(src => pics.has(src) && old[src] !== next[src]).map(async src => {
    const was = pics.get(src); pics.delete(src); const ready = loadPic(src), now = pics.get(src); pics.set(src, was); await ready; pics.set(src, now);
  }));
  if (!isCurrent()) return;
  for (const k of Object.keys(B)) delete B[k];
  Object.assign(B, data);
  readSizes(); readMap(); recall(); refresh();
  // An answer from another review, or on a version that is gone or was sent, cannot be undone here.
  past = had.live || B.live ? [] : past.filter(p => byId.has(p.id) && !shut(byId.get(p.id)) && p.hash === versionOf(p.id));
  if (!hasPhone) device = 'desktop'; else if (phoneOnly()) device = 'phone'; if (!PHONES.some(p => p.id === model)) model = PHONES[0]?.id; root.dataset.device = device;
  await Promise.all(sources().map(loadPic)); findUsual(); findChanges();
  const place = new Map(cards), scenes = new Map(islands.map(is => [is.id, is]));
  if (B.live) closePage();
  hush(true); stop(); at.problem = '';
  // Workflows take over from screens when they first appear, and a review always starts from the whole board.
  if (had.live !== !!B.live) following = true;
  if (WF.length && !had.flows && (following || !had.pages) || had.live !== !!B.live || at.wf && !byId.has(at.wf)) Object.assign(at, { mode: 'home', wf: null, key: null });
  if (!WF.length && !B.designOnly && at.mode === 'home' && pages.length) at.mode = 'map';
  if (at.mode === 'map' && !pages.length) at.mode = 'home';
  build();
  if (at.key && !cards.has(at.key)) { at.key = null; if (at.mode === 'step') at.mode = 'route'; }
  for (const is of islands) { const was = scenes.get(is.id); if (was) Object.assign(is, { on: was.on, show: was.show, near: was.near, ghost: was.ghost, seen: was.seen }); }
  for (const [k, c] of cards) { const was = place.get(k); if (was?.x !== undefined) Object.assign(c, { x: was.x, y: was.y, a: was.a, dim: was.dim }); }
  const shot = c => c.node ? pageShot(c.node) : c.step?.screenshot, isNew = c => c.kind === 'page' ? !place.has(c.key) : c.kind === 'now' && shot(c) && (!place.has(c.key) || !shot(place.get(c.key)));
  // The order screens were reached in, not the order they are laid out in.
  fresh = (B.live?.stage === 1 ? pages.map(n => cards.get(`map/${n.id}`)) : [...cards.values()]).findLast(isNew)?.key ?? fresh;
  // While testing, the workflow with the newest result lights up for a moment.
  if (before && B.testing) for (const is of islands) if (JSON.stringify(before[is.id]) !== JSON.stringify(B.testing[is.id])) { is.lit = 1; fresh = mainCards(is)[0]?.key ?? fresh; }
  if (B.live && had.pages && !still.matches) for (const c of island('map')?.web ?? []) if (!place.has(c.key)) c.tie = 0;
  if (had.live && onlyDesign()) page = 'design';
  liveSig = ''; waitingRoom(); signInCard(); if (page) renderPage(); renderTop(); renderDock();
  // The first screens fade in where they belong. After that the view stays where the person left it.
  const settled = enter({ ms: 700, keep: at.mode === had.mode && (!stage || stage === stageOf(byId.get(at.wf) ?? open)) });
  if (!had.flows && !had.pages) { stop(); Object.assign(cam, view()); }
  // Words only make way for screens that move, so a board where nothing moved does not flicker.
  for (const is of islands) if (scenes.has(is.id) && !is.cards.some(c => c.move)) { is.show = scenes.get(is.id).show; is.until = 0; }
  await settled; tell();
  if (!B.live || !B.live.report) running = true; else if (running) { running = false; turnToReport(); }
}

async function pulse() {
  if (taking) return; taking = true;
  try {
    const r = await fetch(link('pulse')); if (!r.ok) throw 0;
    const { live, round, damaged: broken = false } = await r.json(), changed = !broken && (!live !== !B.live || (live ? live.version !== B.live.version : round !== B.round));
    if (lost > 5 && !B.live) { at.problem = ''; renderDock(); }
    lost = 0;
    if (broken !== damaged) { damaged = broken; if (B.live) showLive(); else { at.problem = ''; renderDock(); } }
    // The agent is back, so a draft that could not be saved gets another try, and its warning goes.
    if (at.draftProblem === GONE) keepDraft();
    if (changed && !returning && !at.walking && !fingers.size && !dialog.open && performance.now() - lastInput > SETTLE) {
      await refetch();
    } else if (live && B.live) { Object.assign(B.live, live, { version: B.live.version }); waitingRoom(); showLive(); }
  } catch { lost++; showLive(); if (lost === 6 && !B.live) { at.problem = GONE; renderDock(); } }
  taking = false;
}
function follow() {
  if (!B.follow) return;
  running = !B.live?.report;
  setInterval(pulse, 1000);
  for (const type of ['wheel', 'pointerdown', 'keydown']) addEventListener(type, () => { lastInput = performance.now(); }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pulse(); });
  waitingRoom(); signInCard();
}

/** Before the first screens arrive: the app as it opens, with empty frames where the rest will go. */
function waitingRoom() {
  const el = $('#wait'), on = !!B.live && !pages.length && !WF.length;
  el.hidden = !on; if (!on) return;
  if (!el.firstChild) el.append(...[0, 1, 2].map(i => h('div', { class: 'column' }, i === 1 ? h('div', { class: 'frame first' }) : [0, 1, 2].map(n => h('div', { class: 'frame', style: `--d:${(i ? 3 + n : n) * .3}s` })))));
  el.classList.toggle('still', stuck());
  caption(el);
  const first = el.querySelector('.first');
  if (!B.live.first && first.dataset.at) { delete first.dataset.at; first.classList.remove('in'); first.replaceChildren(); }
  if (B.live.first && first.dataset.at !== String(B.live.first)) { first.dataset.at = B.live.first; first.classList.remove('in'); first.replaceChildren(); const img = h('img', { alt: `The first screen of ${B.project}`, onload: () => { if (B.ios) { first.style.setProperty('--shape', img.naturalWidth / img.naturalHeight); first.classList.toggle('island', hasIsland(img.naturalWidth)); first.classList.toggle('square', img.naturalWidth > img.naturalHeight / 2); } first.classList.add('in'); }, onerror: () => img.remove() }); img.src = `${link('first')}&at=${B.live.first}`; first.append(img); }
}

/** Says that the app on the page is only a picture, or after signing in on a simulator, that it closed on purpose. */
function caption(el) {
  const s = B.live.signIn, text = s?.phone && s.state === 'done' ? 'You’re signed in, and the simulator closed on purpose. Your screens show here as the audit reaches them.' : B.live.first ? 'This is only a picture of your app, so nothing on it can be pressed.' : '';
  const p = el.querySelector('.caption') ?? el.children[1].appendChild(h('p', { class: 'caption' }));
  if (p.textContent !== text) p.textContent = text;
}

const WHILE = ['Your first screen shows while the code is read.', 'Screens land here as they are reached.', 'Three researchers each look at different evidence.', 'Every step is performed in the app and photographed.', 'The board opens for review again when this is done.', 'A bug counts once a second tester repeats it.', 'The report holds this board and everything that was found.'];
/** Resolves to what went wrong, in words, and to the question the server has about an address. */
const tellServer = async (path, body) => {
  let said = '', ask = null;
  try { const r = await fetch(link(path), { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) }); if (r.ok) ask = (await r.json()).ask ?? null; else said = await r.text(); } catch { said = 'The live page did not answer.'; }
  pulse(); return { said, ask };
};
const KEY = 'M15.5 3a5.5 5.5 0 0 0-5.3 7L3 17.2V21h3.8v-2.4h2.4v-2.4h2.3l1.6-1.6A5.5 5.5 0 1 0 15.5 3Zm1.6 5.6a1.6 1.6 0 1 1 0-3.2 1.6 1.6 0 0 1 0 3.2Z';
const TICK = 'M9.6 17.6 4.4 12.4l1.9-1.9 3.3 3.3 8.1-8.1 1.9 1.9z';
let gate = null, askedIn = false, welcome = false, was = '';
/**
 * Signing in, the one place it happens: the app behind frosted glass, in a browser window of its own. The button opens
 * Chrome at the address in the bar. Once the person is in, the glass clears and their app is there.
 */
function buildGate() {
  const el = {}, svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.append(path); el.path = path;
  el.field = h('input', { id: 'where', type: 'text', inputmode: 'url', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', oninput: () => { if (el.asking) { el.asking = null; signInCard(); } } });
  el.behind = h('div', { class: 'behind' }); el.badge = h('div', { class: 'badge', 'aria-hidden': 'true' }, svg);
  el.title = h('h2', {}); el.text = h('p', { role: 'status' }); el.oops = h('p', { class: 'oops', role: 'alert' });
  el.go = h('button', { class: 'btn go big', type: 'submit' }); el.other = h('button', { class: 'quiet', type: 'button', onclick: () => el.instead() });
  /** Sends an answer from the card. Two presses never send two, and a question that comes back stays until it is answered. */
  el.send = async (path, body) => {
    if (el.go.disabled) return; el.go.disabled = el.other.disabled = true;
    const { said, ask } = await tellServer(path, body);
    if (ask && el.field.value === body.url) el.asking = { ...ask, path, url: body.url }; else if (!said && !ask) { el.asking = null; if (path !== 'signedin' || B.live?.signIn?.phone) askedIn = false; }
    signInCard(); el.oops.textContent = said || el.oops.textContent;
    if (ask) await new Promise(r => setTimeout(r, 600)); // the second press of a double click must not answer a question nobody has read
    el.go.disabled = el.other.disabled = false;
  };
  const open = e => {
    e.preventDefault(); if (el.go.hidden) return; const s = B.live.signIn, q = el.asking;
    if (q) el.send(q.path, { url: q.url, use: q.canMove ? 'test' : 'signin' }); else if (s.phone && s.state === 'open') el.send('signedin'); else el.send('signin', { url: el.field.value });
  };
  el.box = h('form', { class: 'gate', onsubmit: open }, h('div', { class: 'bar' }, h('i', { 'aria-hidden': 'true' }), h('i', { 'aria-hidden': 'true' }), h('i', { 'aria-hidden': 'true' }), B.live.signIn.phone ? h('span', { class: 'phone-name' }, B.live.signIn.phone) : h('label', { for: 'where' }, h('span', {}, 'Address'), el.field)),
    h('div', { class: 'view' }, el.behind, h('div', { class: 'ask-in' }, el.badge, el.title, el.text, el.oops, el.go, el.other, h('p', { class: 'small' }, B.live.signIn.phone ? 'UXMate never sees your password, and deletes this simulator when the audit ends.' : 'UXMate never sees your password, and forgets the sign-in when this audit ends.'))));
  $('#signin').append(el.box);
  return el;
}
/** Puts the app's latest picture behind the glass, fading from the one before. */
function putBehind(el) {
  const at = String(B.live.first || ''); if ((el.behind.dataset.at ?? '') === at) return;
  el.behind.dataset.at = at; if (!at) return el.behind.replaceChildren(); // it was of another copy of the app
  const img = h('img', { alt: '', onload: () => { img.classList.add('in'); setTimeout(() => { while (el.behind.firstChild !== img) el.behind.firstChild.remove(); }, still.matches ? 0 : 700); }, onerror: () => img.remove() });
  img.src = `${link('first')}&at=${at}`; el.behind.append(img);
}
function signInCard() {
  const s = B.live?.signIn, room = $('#signin');
  if (s?.state === 'done' && ['needed', 'open'].includes(was) && !welcome) { welcome = true; setTimeout(() => { welcome = false; signInCard(); showLive(); }, s.phone ? 5000 : 2400); }
  was = s?.state ?? '';
  const on = !!B.live && (wantsSignIn() || welcome); document.body.classList.toggle('signing', on); room.hidden = !on;
  if (!on) { if (gate) { gate.box.remove(); gate = null; } return; }
  const fresh = !gate; gate ??= buildGate(); putBehind(gate);
  const mode = welcome ? 'in' : s.state === 'open' ? s.checking === 'starting' ? 'starting' : s.checking ? 'checking' : 'open' : gate.asking ? 'choose' : 'ask', q = gate.asking, sig = [mode, s.problem, s.url, s.canMove, askedIn, q?.site, q?.canMove].join();
  if (gate.sig === sig) return; gate.sig = sig;
  const { box, field, path, title, text, oops, go, other } = gate, busy = !['ask', 'choose'].includes(mode);
  if (busy) gate.asking = null;
  box.dataset.mode = mode; path.setAttribute('d', mode === 'in' ? TICK : KEY);
  if (fresh || busy || !q && gate.url !== s.url) field.value = gate.url = s.url ?? ''; field.readOnly = busy;
  title.textContent = { choose: q?.canMove ? `Test ${q.site}?` : `This audit is of ${q?.app}`, ask: `Sign in to ${B.project}`, starting: 'Starting the simulator', open: s.phone ? 'Over to the simulator' : 'Over to Chrome', checking: 'Almost there', in: 'You\u2019re in' }[mode];
  text.textContent = { choose: q?.canMove ? `The audit then uses that copy of your app instead of ${q.app}, and may add test records there.` : `It already has screens from there. To test ${q?.site}, ask your agent to start a new audit.`,
    ask: s.canMove ? 'Do it once, the way you always do. To test a dev or staging copy instead, type its address above.' : 'Do it once, the way you always do. The audit then sees your app as you see it.', starting: 'Your app opens on it in a minute or so.', open: s.phone ? `Sign in on the one named “${s.phone}”. Answer anything iOS asks, such as “Save Password?”, then come back here.` : 'Finish in the window that just opened. It closes by itself.', checking: s.phone ? 'Saving the sign-in. The simulator closes by itself.' : 'Checking that your app lets UXMate in.', in: s?.phone ? 'The simulator closed on purpose. The audit carries on with copies of it, and you can follow it here.' : 'The audit carries on from here.' }[mode];
  oops.textContent = ['in', 'choose'].includes(mode) ? '' : s.problem;
  const inPhone = mode === 'open' && s.phone;
  go.textContent = q ? q.canMove ? 'Yes, test this copy' : 'Only sign in there' : inPhone ? 'I\u2019m signed in' : s.phone ? s.problem ? 'Try again' : 'Open the simulator' : s.problem ? 'Try again in Chrome' : 'Sign in with Chrome'; go.hidden = busy && !inPhone;
  other.hidden = ['in', 'checking', 'starting'].includes(mode) || !!inPhone;
  other.textContent = q ? !q.canMove ? 'Go back' : q.path === 'skip' ? 'No, keep the current one' : 'No, I only sign in there' : busy ? 'I\u2019m in, but the window is still open' : askedIn ? 'Not now' : 'Continue without signing in';
  const { send } = gate;
  gate.instead = () => {
    if (q && !q.canMove) { gate.asking = null; field.value = s.url ?? ''; return signInCard(); }
    if (q) return q.path === 'skip' ? send('skip') : send('signin', { url: q.url, use: 'signin' });
    if (busy) return send('signedin');
    if (askedIn) { askedIn = false; signInCard(); return showLive(); }
    send('skip', s.phone ? undefined : { url: field.value });
  };
}
const wantsSignIn = () => lost <= 15 && !B.live.report && (['needed', 'open'].includes(B.live.signIn?.state) || askedIn && !!B.live.signIn);
/** For an app that opens on a public page, or after changing your mind. */
const canSignIn = () => !wantsSignIn() && !stuck() && !B.live.report && B.live.stage < 4 && ['none', 'skipped', 'done'].includes(B.live.signIn?.state);

const canSee = () => at.wf ? !!testsOn(at.wf) : B.live.stage === 5 && !!B.testing && WF.some(w => testsOn(w.id));
const spell = ms => ms < 60000 ? `${Math.floor(ms / 1000)} sec` : `${Math.floor(ms / 60000)} min`;
const activity = ms => ms < 5000 ? 'Last activity just now.' : `Last activity ${ms < 60000 ? plural(Math.floor(ms / 1000), 'second') : minutes(ms)} ago.`;
/** How long is left in this step when that can be worked out, and how long it has taken so far when not. */
function timing({ left, spent }) {
  if (left !== null) return [left < 60000 ? 'Less than a minute left' : `About ${plural(Math.round(left / 60000), 'minute')} left`, 'in this step'];
  return spent === null ? ['', ''] : [`${spell(spent)} so far`, 'on this step'];
}
/** How far the bar was last drawn, so it moves on from there when the panel is drawn again. */
let filled = null;
const share = part => `${Math.max(3, part * 100)}%`;
/** The stages by name: a tick on each that is done, and the current one filled as far as it is. When that is not known, it moves while the agent works. */
function track(busy) {
  const { stage, stages, part } = B.live;
  return [h('ol', { class: 'track', 'aria-label': 'Stages' }, stages.map((name, i) => h('li', { class: i < stage ? 'over' : i === stage ? 'here' : null, 'aria-current': i === stage ? 'step' : null },
    h('i', { 'aria-hidden': 'true' }, i !== stage ? null : part !== null ? h('b', { style: `width:${share(filled?.stage === stage ? filled.part : part)}` }) : busy ? h('b', { class: 'busy', style: `animation-delay:-${Math.round(performance.now() % 3800)}ms` }) : null), h('span', {}, i < stage ? icon('right') : null, name, i < stage ? h('span', { class: 'sr' }, ' (done)') : null)))),
  h('p', { class: 'nth', 'aria-hidden': 'true' }, `Step ${stage + 1} of ${stages.length}: ${stages[stage]}`)];
}
/** The bar while the audit runs: what the agent is doing, and whether the person has to do anything. */
function liveBar() {
  const { stage, doing, researchers, quiet, report, note, signIn, over } = B.live, gone = lost > 15, s = stuck(), asks = wantsSignIn(), busy = !gone && !damaged && !asks && !s && !over;
  if (report) return turn(true, 'The audit is finished', 'The report has this board and everything that was found.', h('button', { class: 'btn go', 'data-k': 'go', onclick: () => { location.href = `${link('report')}#findings`; } }, 'Open the report'));
  const title = gone ? 'The live page has stopped' : damaged ? 'A saved file is damaged' : asks ? 'Waiting for you to sign in' : s ? `Nothing new for ${minutes(quiet)}` : doing;
  const ready = researchers?.filter(r => r.done).length, sub = gone ? 'The audit carries on. Ask your agent to run “uxmate live” to bring this page back.' : damaged ? DAMAGED : asks ? 'The audit goes on once you are in.' : s ? 'The agent may have stopped, so check on it. Everything so far is saved.'
    : [note ?? (B.ios && !stage ? 'Your screens show here once the code is read.' : WHILE[stage]), ready && `${ready} of ${researchers.length} ${ready === 1 ? 'is' : 'are'} done.`].filter(Boolean).join(' ');
  const bar = turn(gone || damaged || asks || s || over, title, sub, canSee() ? h('button', { class: 'btn', 'data-k': 'found', onclick: () => openFound(at.wf) }, 'Results') : null, canFollow() ? h('button', { class: 'btn', 'data-k': 'follow', title: 'Keep the newest screens in view', onclick: followAgain }, 'Follow') : null,
    canSignIn() ? h('button', { class: 'btn quiet', 'data-k': 'signin', onclick: () => { askedIn = true; showLive(); } }, signIn.state === 'done' ? 'Switch account' : 'Sign in') : null);
  if (busy) { bar[1].querySelector('p')?.append(' ', h('span', { class: 'ago' }, activity(quiet))); bar[0].classList.add('busy'); bar[0].prepend(h('i', { class: 'beat', 'aria-hidden': 'true' })); }
  if (busy && timing(B.live)[0]) bar.splice(2, 0, h('div', { class: 'when' }, timing(B.live).map((t, i) => h(i ? 'span' : 'strong', {}, t))));
  return over ? bar : [...track(busy), ...bar];
}
let dockTall = 0;
/** Times and the filled part change all the time, so they change in place. */
function retime() {
  const dock = $('#dock'), put = (q, text) => { const el = dock.querySelector(q); if (el && el.textContent !== text) el.textContent = text; }, [time, of] = timing(B.live), fill = dock.querySelector('.track .here b:not(.busy)');
  put('.ago', activity(B.live.quiet)); put('.when strong', time); put('.when span', of);
  filled = B.live.part === null ? null : { stage: B.live.stage, part: B.live.part };
  if (fill && filled) { fill.getBoundingClientRect(); fill.style.width = share(filled.part); }
  // Longer words can take another line, and everything else keeps clear of the bar.
  if (dock.offsetHeight !== dockTall) { dockTall = dock.offsetHeight; sizeDock(); }
}
/** Draws the panel again only when its words change, so it never takes the focus away. */
function showLive() {
  signInCard();
  if (!B.live) return;
  const now = h('div', {}, liveBar()); now.querySelectorAll('.ago, .when').forEach(el => el.remove());
  const sig = [now.textContent, B.live.stage, B.live.part === null, timing(B.live)[0] === ''].join();
  if (sig === liveSig) return retime(); const said = liveSig && B.live.doing; liveSig = sig;
  renderDock(); retime(); if (said) say(said); wake();
}
