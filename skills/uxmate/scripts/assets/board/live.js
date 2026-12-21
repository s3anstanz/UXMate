// --- the page while the audit runs ---------------------------------------------------
// The server says where the audit is once a second. The board takes in new data only when something changed.
const QUIET = 2 * 60000, STUCK = 10 * 60000;
let lost = 0, taking = false, liveSig = '';
const stuck = () => !!B.live && !B.live.report && (lost > 15 || B.live.quiet > STUCK);
/** Whether light passes over the screens: only while the agent is busy with something this page cannot see. */
const sweeping = () => !!B.live && !still.matches && !stuck() && (B.live.stage === 2 || B.live.stage === 3);
const minutes = ms => plural(Math.floor(ms / 60000), 'minute');

/** Puts new data on the board. Screens that were there keep their place and move from it. */
async function take(data) {
  const old = B.shots ?? {}, had = { flows: WF.length, live: !!B.live }, next = data.shots ?? {};
  // A new picture under an old name replaces it only once it has loaded.
  await Promise.all(Object.keys(next).filter(src => pics.has(src) && old[src] !== next[src]).map(async src => {
    const was = pics.get(src); pics.delete(src); const ready = loadPic(src), now = pics.get(src); pics.set(src, was); await ready; pics.set(src, now);
  }));
  for (const k of Object.keys(B)) delete B[k];
  Object.assign(B, data);
  past.length = 0; // answers already sent cannot be undone
  readSizes(); readMap(); recall(); refresh();
  if (!hasPhone) device = 'desktop'; if (!PHONES.some(p => p.id === model)) model = PHONES[0]?.id; root.dataset.device = device;
  await Promise.all(sources().map(loadPic)); findUsual(); findChanges();
  const place = new Map(cards), scenes = new Map(islands.map(is => [is.id, is]));
  hush(); stop();
  if (B.live || at.done) { at.done = null; at.problem = ''; }
  // Workflows take over from screens when they first appear, and a review always starts from the whole board.
  if (WF.length && !had.flows || had.live !== !!B.live || at.wf && !byId.has(at.wf)) Object.assign(at, { mode: 'home', wf: null, key: null });
  if (!WF.length && at.mode === 'home' && pages.length) at.mode = 'map';
  if (at.mode === 'map' && !pages.length) at.mode = 'home';
  build();
  if (at.key && !cards.has(at.key)) { at.key = null; if (at.mode === 'step') at.mode = 'route'; }
  for (const is of islands) { const was = scenes.get(is.id); if (was) Object.assign(is, { on: was.on, show: was.show, near: was.near, ghost: was.ghost }); }
  for (const [k, c] of cards) { const was = place.get(k); if (was?.x !== undefined) Object.assign(c, { x: was.x, y: was.y, a: was.a, dim: was.dim }); }
  liveSig = ''; waitingRoom(); renderTop(); renderDock(); await enter({ ms: 700 }); tell();
}

async function pulse() {
  if (taking) return; taking = true;
  try {
    const r = await fetch(link('pulse')); if (!r.ok) throw 0;
    const { live, round } = await r.json(), changed = !live !== !B.live || (live ? live.version !== B.live.version : round !== B.round);
    lost = 0;
    if (changed && !race && !at.walking && !fingers.size) {
      const d = await fetch(link('data')); if (d.ok) await take(await d.json());
    } else if (live && B.live) { Object.assign(B.live, live, { version: B.live.version }); waitingRoom(); showLive(); }
  } catch { lost++; showLive(); }
  taking = false;
}
function follow() {
  if (!B.follow) return;
  setInterval(pulse, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pulse(); });
  waitingRoom();
}

/** Before the first screens arrive: the app as it opens, with empty frames where the rest will go. */
function waitingRoom() {
  const el = $('#wait'), on = !!B.live && !pages.length && !WF.length;
  el.hidden = !on; if (!on) return;
  if (!el.firstChild) el.append(...[0, 1, 2].map(i => h('div', { class: 'column' }, i === 1 ? h('div', { class: 'frame first' }) : [0, 1, 2].map(n => h('div', { class: 'frame', style: `--d:${(i ? 3 + n : n) * .3}s` })))));
  el.classList.toggle('still', stuck());
  const first = el.querySelector('.first');
  if (B.live.first && first.dataset.at !== String(B.live.first)) { first.dataset.at = B.live.first; first.classList.remove('in'); first.replaceChildren(); const img = h('img', { alt: `The first screen of ${B.project}`, onload: () => first.classList.add('in'), onerror: () => img.remove() }); img.src = `${link('first')}&at=${B.live.first}`; first.append(img); }
}

const WHILE = ['Your first screen shows while the code is read.', 'Screens land here once the app has been explored.', 'Three researchers each look at different evidence.', 'Every step is performed in the app and photographed.', 'The board opens for review again when this is done.', 'A bug counts once a second tester repeats it.', 'The report holds this board and everything that was found.'];
const tellServer = async path => { try { await fetch(link(path), { method: 'POST' }); } catch {} pulse(); };
/** Asks the person to sign in to their app. Their agent never sees a password, and nothing is saved. */
function signInFirst() {
  const { state, problem } = B.live.signIn, open = state === 'open';
  return [h('p', {}, h('i', { class: 'beat', 'aria-hidden': 'true' }), h('span', {}, open ? 'Finish signing in, in the window that opened' : 'Sign in to your app to continue')),
    h('p', { class: 'hint' }, open ? 'It closes by itself once you are in.' : problem || 'A window opens for it. The sign-in is never saved, and is gone when this audit ends.'),
    h('div', { class: 'offer' }, open ? h('button', { class: 'btn', onclick: () => tellServer('signedin') }, 'I\u2019m in, but it is still open')
      : [h('button', { class: 'btn go', onclick: () => tellServer('signin') }, problem ? 'Try again' : 'Sign in'), h('button', { class: 'btn', onclick: () => tellServer('skip') }, 'Continue signed out')])];
}
const wantsSignIn = () => lost <= 15 && !B.live.report && ['needed', 'open'].includes(B.live.signIn?.state);
/** For an app that opens on a public page, or after changing your mind. */
const canSignIn = () => !stuck() && !B.live.report && B.live.stage < 4 && ['none', 'skipped', 'done'].includes(B.live.signIn?.state);

/** The middle of the panel while the audit runs: what is happening now, and how far along it is. */
function liveNow() {
  const { stage, stages, doing, researchers, quiet, report } = B.live, s = stuck();
  return h('div', { class: `doing${s && !wantsSignIn() ? ' stuck' : ''}` },
    wantsSignIn() ? signInFirst() : report ? h('button', { class: 'btn go big', onclick: () => { location.href = link('report'); } }, 'Open the report')
      : h('p', {}, h('i', { class: 'beat', 'aria-hidden': 'true' }), h('span', {}, lost > 15 ? 'The live page has stopped' : s ? `Nothing new for ${minutes(quiet)}` : doing)),
    researchers && !s && !wantsSignIn() ? h('div', { class: 'marks' }, researchers.map(r => h('span', { class: r.done ? 'ok' : null }, h('u', { 'aria-hidden': 'true' }, '✓'), r.name, h('span', { class: 'sr' }, r.done ? ' done' : ' working')))) : null,
    h('ol', { class: 'path', 'aria-label': 'Stages' }, stages.map((name, i) => h('li', { class: i < stage ? 'over' : i === stage ? 'here' : null, 'aria-current': i === stage ? 'step' : null }, name))));
}
const liveWhen = () => h('div', { class: 'side' }, h('p', { class: stuck() ? 'warn' : null }, lost > 15 ? 'The audit carries on. Ask your agent to run “uxmate live” to bring this page back.' : stuck() ? 'The agent may have stopped, so check on it. Everything so far is saved.' : B.live.report ? 'Everything is saved.' : B.live.quiet > QUIET ? `Last update ${minutes(B.live.quiet)} ago` : B.live.signIn?.state === 'done' ? 'You are signed in' : 'Updated just now'),
  canSignIn() ? h('div', {}, h('button', { class: 'btn', onclick: () => tellServer('signin') }, B.live.signIn.state === 'done' ? 'Switch account' : 'Sign in')) : null);
/** Draws the panel again only when its words change, so it never takes the focus away. */
function showLive() {
  if (!B.live) return;
  const sig = liveNow().textContent + liveWhen().textContent + JSON.stringify([B.live.researchers, B.live.stage]);
  if (sig === liveSig) return; const said = liveSig && B.live.doing; liveSig = sig;
  renderDock(); if (said) say(said); wake();
}
