// The board: where you are, what you decide, and the panels around the stage.

// --- places to be ------------------------------------------------------------
let tour = 0, later = 0;
/** Stops playback. It also closes the page over the stage, unless a dialog only opens on top of it. */
function hush(keep) { tour++; clearTimeout(later); later = 0; Object.assign(at, { walking: false, paused: false, hurt: null, pointer: null, ring: 1 }); if (!keep) closePage(); }
function settle(opts) { following = onAction(); renderTop(); renderDock(); const p = enter(opts); tell(); return p; }
function goHome() { if (B.live && !WF.length && pages.length) return goMap(); giveBack(); hush(); Object.assign(at, { mode: 'home', wf: null, key: null }); return settle(); }
function goMap() { giveBack(); hush(); Object.assign(at, { mode: 'map', wf: null, key: null }); return settle(); }
function goPage(k) { hush(); Object.assign(at, { mode: 'map', wf: null, key: k }); return settle(); }
function goRoute(id, opts) { hush(); Object.assign(at, { mode: 'route', wf: id, key: null }); return settle(opts); }
function goStep(k, note = 0) { hush(); const c = cards.get(k); Object.assign(at, { mode: 'step', wf: c.wf, key: k, note }); return settle(); }
/** Opens one problem. From further out, it goes to its screen first. */
function openNote(c, i) {
  if (at.walking || focus() !== c) return goStep(c.key, i);
  if (at.note === i) return;
  at.note = i; at.ring = calm() ? 1 : 0; renderPanel(); wake(); say(`${c.step.friction[i].problem}. ${c.step.friction[i].why}`);
}
// Runs fn from 0 to 1 over ms of playing time. Pausing stops the clock. False means something else took over.
function span(me, ms, fn) {
  return new Promise(done => {
    let p = 0, last = performance.now();
    const go = t => {
      if (me !== tour) return done(false);
      if (!at.paused) p += clamp(t - last, 0, 80); last = t;
      const u = clamp(p / ms, 0, 1); if (fn && !at.paused) { fn(u); wake(); }
      u < 1 ? requestAnimationFrame(go) : done(true);
    };
    requestAnimationFrame(go);
  });
}
const glideTo = (me, to, ms, flat) => { const from = { ...cam }, path = flat ? { f: u => ({ x: lerp(from.x, to.x, u), y: lerp(from.y, to.y, u), s: lerp(from.s, to.s, u) }) } : arc(from, to); return span(me, ms, u => Object.assign(cam, path.f(smooth(u)))); };
// Playback: go screen to screen, stop where it hurts, and press the real control. Then pull back to judge it whole.
async function play(id) {
  if (still.matches) return at.wf === id ? stepBy(1) : goRoute(id);
  hush(); stop(); const me = tour, is = island(id), path = mainCards(is), k = 1 / clamp(path.length / 7, 1, 2.2);
  Object.assign(at, { mode: 'step', wf: id, key: path[0].key, note: 0, walking: true, ring: 0 });
  renderTop(); renderDock(); tell(); enter({ ms: 950 }); stop();
  for (const [i, c] of path.entries()) {
    Object.assign(at, { key: c.key, note: 0, ring: 0, hurt: null, pointer: null }); renderTrail(); if (lastOpen) renderPanel();
    if (!await glideTo(me, stepView(c), i ? 520 * k : 950, i > 0)) return;
    if (c.step.friction.length) {
      const words = c.step.friction.slice(0, 1).reduce((n, x) => n + `${x.problem} ${x.why}`.split(/\s+/).length, 0);
      at.hurt = c.key; renderPanel();
      if (!await span(me, 480, u => { at.ring = 1 - (1 - u) ** 3; })) return;
      if (!await span(me, 700 + words * 62)) return;
    } else if (!await span(me, 260 * k)) return;
    const next = path[i + 1], label = next && c.step.next.find(n => n.to === next.step.id)?.label, b = next?.step.action?.box;
    if (b) {
      const to = { x: c.x + (b[0] + b[2] / 2) * c.w, y: c.y + (b[1] + b[3] * .55) * c.h }, from = { x: lerp(to.x, c.x + c.w * .86, .75), y: lerp(to.y, c.y + c.h * .92, .75) };
      if (!await span(me, 520 * k, u => { const e = smooth(u); at.pointer = { x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), o: clamp(u * 4, 0, 1), say: label }; })) return;
      if (!await span(me, 420, u => { at.pointer = { ...to, o: 1, tap: u, say: label }; })) return;
    } else if (next && !await span(me, 420 * k)) return;
  }
  if (!await span(me, 350)) return;
  goRoute(id, { ms: 1000 });
}
function pause() { at.paused = !at.paused; renderTrail(); say(at.paused ? 'Paused' : 'Playing'); }
const visit = id => { giveBack(); return goRoute(id); };
function skipWalk() { if (at.walking) { goRoute(at.wf); return true; } }
function stepBy(d) {
  const is = now(); if (!is) return;
  const cur = cards.get(at.key), lane = cur ? is.cards.filter(c => c.kind === cur.kind && c.live) : mainCards(is), i = cur ? lane.indexOf(cur) + d : d > 0 ? 0 : lane.length - 1;
  lane[i] ? goStep(lane[i].key) : goRoute(is.id);
}
// Up and down move between the main path, side paths, and the proposed flow.
function laneBy(d) {
  const is = now(); if (!is) return;
  const rows = ['now', 'side', 'prop'].map(k => is.cards.filter(c => c.kind === k && c.live)).filter(r => r.length), cur = cards.get(at.key);
  const r = rows[cur ? rows.findIndex(r => r.includes(cur)) + d : d > 0 ? 1 : 0]; if (r) goStep(r[0].key);
}
const hop = d => { if (!WF.length) return; const i = WF.findIndex(w => w.id === at.wf); visit(WF[(i + d + WF.length) % WF.length].id); };
const goMapOr = () => pages.length ? goMap() : goHome();
const up = () => page ? goHome() : at.mode === 'step' ? showAll() : at.mode === 'map' && at.key ? goMap() : goHome();

/** Shows the whole board at the other size, staying on the same workflow and screen. `borrow` is for one problem only, so the choice is not kept. */
async function setDevice(d, m = model, borrow = false) {
  if (!borrow) lent = null;
  if (!hasPhone || d === device && m === model || dialog.open) return;
  hush(); stop(); glide = null; device = d; model = m; root.dataset.device = d; if (!borrow) try { localStorage.setItem('uxmate-device', d); localStorage.setItem('uxmate-phone', m); } catch {}
  root.dataset.busy = ''; refresh(); await Promise.all(sources().map(loadPic)); if (device !== d || model !== m) return; delete root.dataset.busy;
  findUsual(); findChanges(); at.note = 0; build(); if (at.key && !cards.has(at.key)) { at.key = null; if (at.mode === 'step') at.mode = 'route'; }
  settle({ ms: 0 });
  // The new pictures take the old ones' place at once. Nothing flies in.
  for (const is of islands) { const here = is === scene(); is.on = is.show = here ? 1 : 0; is.near = here && focus() ? 1 : 0; for (const c of is.cards) { c.a = (here ? c.live : c.kind === 'now') ? 1 : 0; c.dim = here && focus() && focus() !== c ? 1 : 0; } }
  wake(); say(d === 'phone' ? `${PHONES.length > 1 ? phoneNow().name : 'Phone'} screens` : 'Desktop screens');
}
/** Steps to the next phone size, from the main phone through the rest and round again. */
const nextPhone = () => { if (PHONES.length < 2) return setDevice('phone'); setDevice('phone', device === 'phone' ? PHONES[(PHONES.findIndex(p => p.id === model) + 1) % PHONES.length].id : model); };


// --- chrome ------------------------------------------------------------------
const say = t => { $('#say').textContent = t; };
function tell() {
  const is = now(), c = cards.get(at.key);
  say(page ? '' : at.mode === 'home' ? `All workflows. ${plural(WF.length, 'workflow')}.` : at.mode === 'map' ? 'All screens.' : at.mode === 'step' && c ? describe(c) : `${is.w.title}. ${plural(is.main, 'step')}, ${plural(troubles(is.w) + brokenIn(inWork(is.w)), 'problem')}.`);
}
const describe = c => c.kind === 'found' ? `Found by testing: ${dot(c.step.label)} ${dot(c.step.friction[0].why)}` : `${c.kind === 'prop' ? 'Proposed step' : c.kind === 'side' ? 'Side path, step' : 'Step'} ${c.n}: ${c.step.label}.${c.step.friction.map(f => ` Problem: ${dot(f.problem)} ${dot(f.why)}`).join('')}${c.step.missed ? ` ${c.step.missed}` : ''}${(c.step.checked ?? []).some(x => !x.passed) ? ' An expected outcome was not seen.' : ''}${c.step.wireframe ? ` Sketch titled ${c.step.wireframe.title}, showing ${c.step.wireframe.elements.map(e => e.label).join(', ')}.` : ''}`;
/** A small menu beside the button that opens it. */
function pop(from, label, items) {
  const menu = h('div', { class: 'menu', popover: 'auto', role: 'group', 'aria-label': label }, items.filter(Boolean).map(({ text, sub, on, act }) => h('button', { 'aria-current': on === undefined ? null : String(on), onclick: () => { menu.hidePopover(); act(); } }, h('span', {}, text, sub ? h('small', {}, sub) : null), on ? icon('right') : null)));
  menu.addEventListener('toggle', e => { if (e.newState === 'closed') { menu.remove(); from.setAttribute('aria-expanded', 'false'); if (!document.activeElement || document.activeElement === document.body) from.focus(); } });
  menu.addEventListener('keydown', e => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const all = [...menu.children]; all[(all.indexOf(document.activeElement) + d + all.length) % all.length].focus(); });
  const a = from.getBoundingClientRect(); document.body.append(menu); menu.showPopover(); from.setAttribute('aria-expanded', 'true');
  menu.style.top = `${a.top > H / 2 ? Math.max(12, a.top - menu.offsetHeight - 10) : a.bottom + 10}px`; menu.style.left = `${clamp(a.left + a.width / 2 - menu.offsetWidth / 2, 12, W - menu.offsetWidth - 12)}px`;
  (menu.querySelector('[aria-current=true]') ?? menu.firstChild).focus();
}
const opener = (cls, label, k, act, ...kids) => h('button', { class: cls, 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': label, 'data-k': k, onclick: e => act(e.currentTarget) }, kids);
function renderTop() {
  const group = (cls, ...kids) => h('div', { class: `glass ${cls}` }, kids), w = byId.get(at.wf), list = w ? [w] : WF;
  const main = w || page ? group('', h('button', { 'data-k': 'back', onclick: goHome }, icon('prev'), B.designOnly ? 'Back' : 'All workflows'))
    : group('', h('button', { 'data-k': 'home', 'aria-current': String(at.mode === 'home'), onclick: goHome }, 'Workflows'), pages.length ? h('button', { 'data-k': 'map', 'aria-current': String(at.mode === 'map'), onclick: goMap }, 'All screens') : null);
  // Undo sits here, where it covers nothing, for as long as there is something to undo.
  const last = shut() ? null : past.at(-1), back = last ? h('div', { class: 'glass' }, h('button', { 'data-k': 'undo', class: 'undo', title: `Undo: ${last.what}`, 'aria-label': `Undo: ${last.what}`, onclick: undo }, icon('undo'), h('span', {}, 'Undo'))) : null;
  // Two pictures: a desktop, and a phone that opens the phones to choose from.
  const wide = p => list.reduce((n, x) => n + x.all.filter(s => onPhone(s, p.id)?.wide).length, 0), phone = device === 'phone';
  const choosePhone = b => pop(b, 'Phone size', PHONES.map(p => ({ text: p.name, sub: [`${p.width} × ${p.screen ?? p.height}`, wide(p) && `${plural(wide(p), 'screen')} too wide`].filter(Boolean).join(' · '), on: phone && p.id === model, act: () => setDevice('phone', p.id) })));
  const sizes = hasPhone && !page ? h('div', { class: 'glass sizes', role: 'group', 'aria-label': 'Screen size' }, h('button', { 'data-k': 'desktop', 'aria-pressed': String(!phone), 'aria-label': 'Desktop', title: 'Desktop', onclick: () => setDevice('desktop') }, icon('desktop')),
    PHONES.length > 1 ? h('button', { 'data-k': 'phone', class: 'some', 'aria-pressed': String(phone), 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': phone ? `Phone, ${phoneNow().name}` : 'Phone', title: phone ? phoneNow().name : 'Phone sizes', onclick: e => choosePhone(e.currentTarget) }, icon('phone'), icon('down'))
      : h('button', { 'data-k': 'phone', 'aria-pressed': String(phone), 'aria-label': 'Phone', title: 'Phone', onclick: () => setDevice('phone') }, icon('phone'))) : null;
  const more = group('', opener('', 'More', 'more', b => pop(b, 'More', [w ? { text: 'Why this workflow is here', sub: 'Where your agent found it', act: () => openWhy(w) } : shut() || B.designOnly ? null : { text: 'Add a workflow', sub: 'One your agent missed', act: openAdd }, WF.some(ideasIn) && !shut() && { text: 'Ideas from testing', sub: 'Not broken, but could be better', act: openIdeas }, (B.design || B.styles) && !shut() && { text: 'Design system', sub: 'Colors, text and components in your app', act: openDesign }, { text: 'Read as a list', sub: 'Every workflow as text', act: openList }, { text: 'Keyboard shortcuts', act: openKeys }, { text: root.dataset.theme === 'dark' ? 'Light colors' : 'Dark colors', act: flip }]), 'More'));
  // Where you are, and how far along. With many workflows, the number says it better than a row of dashes.
  const i = WF.indexOf(w), place = h('div', { class: 'place-name' }, h('h1', { class: w && w.title.length > 40 ? 'long' : null }, w ? w.title : B.project), w ? h('div', { class: 'dashes' }, WF.length > 1 && WF.length <= 12 ? WF.map(x => h('button', { 'data-k': `go:${x.id}`, class: !B.live && stageOf(x) !== 'check' ? 'ok' : null, 'aria-current': String(x === w), 'aria-label': `${x.title}${!B.live && stageOf(x) !== 'check' ? ', checked' : ''}`, title: x.title, onclick: () => visit(x.id) }, h('i', {}))) : null, h('span', {}, `${i + 1} of ${WF.length}`)) : null, w ? before(w) : null);
  swap($('#top'), h('div', { class: 'start' }, main, back), place, h('div', { class: 'end' }, sizes, more));
  TOP = $('#top').offsetHeight || 64; root.style.setProperty('--top', `${TOP}px`);
}
/** Above one screen: which step it is, the way to the others, and playback. */
function renderTrail() {
  const el = $('#trail'), c = at.mode === 'step' && !page ? cards.get(at.key) : null, is = now(); el.hidden = !c; if (!c) return;
  const name = c.kind === 'found' ? 'What the tester saw' : c.kind === 'prop' ? `New step ${c.n} of ${is.propMain}` : c.kind === 'side' ? `Step ${c.n}` : `Step ${c.n} of ${is.main}`, b = (label, ic, act) => h('button', { class: 'round', 'data-k': label, 'aria-label': label, title: label, onclick: act }, icon(ic));
  const right = panelWide(); el.style.left = `${narrow() ? 10 : 26}px`; el.style.right = `${right ? right + 30 : narrow() ? 12 : 28}px`; el.style.top = `${room().y - 4}px`;
  swap(el, ...(at.walking ? [h('b', {}, name), b(at.paused ? 'Resume' : 'Pause', at.paused ? 'play' : 'pause', pause), h('button', { class: 'text', 'data-k': 'all', onclick: () => goRoute(at.wf) }, 'Stop')]
    : [b('Previous step', 'prev', () => stepBy(-1)), h('b', {}, name), b('Next step', 'next', () => stepBy(1)), h('button', { class: 'text', 'data-k': 'all', onclick: showAll }, 'Show all steps')]));
}
const space = () => { if (page) return; if (at.walking) return pause(); if (at.wf) play(at.wf); };
/** What happened to this workflow before now. */
function before(w) {
  const was = B.previous?.[w.id], c = changes.get(w.id);
  const text = B.settledBefore?.includes(w.id) && !X.ok[w.id] ? 'You checked this before, and nothing has changed.' : B.reopened?.[w.id] && !X.ok[w.id] ? `You checked this before, but ${brokenNow(w)}.` : [was?.comment && `You said “${was.comment}” last time.`, c && dot(c.text)].filter(Boolean).join(' ');
  return text ? h('p', { class: 'past' }, text) : null;
}
// Real glass bends what is behind its rim. Chromium can do this; other browsers show plain frosted glass.
const canBend = !!navigator.userAgentData && CSS.supports('backdrop-filter', 'url(#a)');
const bent = new Map();
function lens(el, id) {
  const w = el.offsetWidth, ht = el.offsetHeight, sig = `${w}x${ht}`; if (!w || bent.get(id)?.sig === sig) return;
  const rad = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, ht / 2), rim = Math.min(22, ht / 2), c = document.createElement('canvas'); c.width = w; c.height = ht;
  const g = c.getContext('2d'), im = g.createImageData(w, ht);
  for (let y = 0; y < ht; y++) for (let x = 0; x < w; x++) {
    const px = x + .5 - w / 2, py = y + .5 - ht / 2, qx = Math.abs(px) - w / 2 + rad, qy = Math.abs(py) - ht / 2 + rad, ox = Math.max(qx, 0), oy = Math.max(qy, 0), l = Math.hypot(ox, oy);
    const deep = rad - l - Math.min(Math.max(qx, qy), 0), k = clamp(1 - deep / rim, 0, 1) ** 2.2; let nx = 0, ny = 0;
    if (l) { nx = ox / l; ny = oy / l; } else if (qx > qy) nx = 1; else ny = 1;
    const i = (y * w + x) * 4; im.data[i] = 128 - Math.sign(px) * nx * k * 127; im.data[i + 1] = 128 - Math.sign(py) * ny * k * 127; im.data[i + 2] = 128; im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  const ns = 'http://www.w3.org/2000/svg', mk = (t, a) => { const e = document.createElementNS(ns, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const f = mk('filter', { id: `lens-${id}`, x: 0, y: 0, width: w, height: ht, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  f.append(mk('feImage', { href: c.toDataURL(), x: 0, y: 0, width: w, height: ht, result: 'm', preserveAspectRatio: 'none' }), mk('feDisplacementMap', { in: 'SourceGraphic', in2: 'm', scale: 56, xChannelSelector: 'R', yChannelSelector: 'G' }));
  bent.get(id)?.f.remove(); $('#lenses').append(f); bent.set(id, { sig, f });
}
function bend() { if (!canBend) return; [...document.querySelectorAll('#top .glass, #dock')].forEach((el, i) => { const id = el.id || `top${i}`; lens(el, id); el.style.backdropFilter = `blur(7px) url(#lens-${id}) blur(7px) saturate(1.7)`; }); }
let lastScene = '';
const lower = t => /^\p{Lu}[\p{Ll}\s]/u.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
/** What happens to steps that are new or changed. A copy of the board is a file, so nothing comes back to it. */
const returns = what => COPY ? `After you paste the review, your agent records ${what} and asks you to check ${what.split(' ')[0]}.` : `Once you send it, your agent records ${what} and brings it back to you.`;
/** One question or one fact, and what to do about it. `mine` says whose turn it is. */
const turn = (mine, title, sub, ...acts) => [h('span', { class: `turn${mine ? '' : ' agent'}` }, mine ? 'Your turn' : 'Agent working'),
  h('div', { class: 'q' }, h('h2', {}, title), trouble() ? h('p', { class: 'problem-said', role: 'alert' }, trouble()) : sub ? h('p', {}, sub) : null), h('div', { class: 'acts' }, acts)];
const go = (text, act, more) => h('button', { class: 'btn go', 'data-k': 'go', onclick: act }, text, more);
const plain = (text, act) => h('button', { class: 'btn quiet', 'data-k': text, onclick: act }, text);
/** What the agent does with a workflow once it is checked, in words. */
function plan(w) {
  const fixes = chosen(w), n = fixes.length, way = wayOf(w), will = [n && `fix ${plural(n, fixes.some(isIdea) ? 'thing' : 'problem')}`, way === 'accept' && 'build the better way', way === 'retry' && `suggest ${w.proposal ? 'another' : 'a better'} way`, 'test it'].filter(Boolean);
  return will.length > 1 ? `${will.slice(0, -1).join(', ')} and ${will.at(-1)}` : will[0];
}
function notQuite(b, w) {
  pop(b, 'What is not right', [{ text: 'The steps are wrong', sub: 'Rename, remove or add a step', act: () => openEdit(w) }, { text: 'People don’t do this', sub: 'Leave this workflow out', act: () => leaveOut(w.id) },
    w.proposal ? null : wayOf(w) === 'retry' ? { text: 'Keep it the way it is', sub: 'Stop asking for a better way', act: () => choose('keep_current', w.id) } : { text: 'It should be easier', sub: 'Ask your agent to suggest a better way', act: () => choose('retry', w.id) },
    { text: 'Something else', sub: 'Write it in “Anything else?”', act: writeNote }]);
}
/** Puts the cursor in the note for the open problem, the step in view, or the whole workflow. */
function writeNote() { if (!at.wf || shut(byId.get(at.wf))) return; if (at.walking) goRoute(at.wf); const saved = $('#panel .open .kept') ?? $('#panel .kept'); if (saved) saved.click(); $('#panel textarea')?.focus(); }
/** What the agent is doing with the workflow it has now. */
function doingNow(w) {
  const i = lineOf(w), tests = i?.assigned && testsOn(w.id), n = i?.fixes.length;
  return tests ? `Testing, ${tests.checks.filter(c => c.outcome).length} of ${plural(tests.checks.length, 'check')} done` : !i?.test ? 'Recording it' : n ? `Fixing ${plural(n, 'problem')}` : i.decision?.proposal === 'accept' ? 'Building the better way' : 'Getting ready to test';
}
/** The way on from a workflow that needs nothing now. */
function nextUp(w) {
  const t = todo(w.id), ready = (COPY ? toCopy() : inStage('ready')).length;
  return t ? go('Next', onward, icon('next')) : ready ? go(COPY ? 'See what to copy' : 'See what you are sending', openSend) : go('All workflows', goHome);
}
const line = (text, act, k = text) => h('button', { class: 'btn', 'data-k': k, disabled: sending, onclick: act }, text);
function question(w) {
  if (B.over) return turnOver(w);
  const stage = stageOf(w), on = nextUp(w), now = COPY ? null : line('Send now', () => sendNow(w.id)), ahead = WF.find(x => stageOf(x) === 'working');
  if (stage === 'working') return turn(false, 'Sent. Your agent is on this one now', `${dot(doingNow(w))} The results come back here, so you can carry on.`, on);
  if (stage === 'waiting') return turn(false, 'Sent. It is in line', `${ahead ? `Your agent finishes “${ahead.title}” first. ` : ''}You can carry on.`, COPY ? null : plain('Take it back', () => takeItBack(w.id)), on);
  if (stage === 'out') return turn(true, 'Left out', 'Your agent will not test or fix this workflow.', plain('Put it back', () => putBack(w.id)), on);
  if (stage === 'done') return turn(true, 'Done', ideasIn(w) ? `Nothing is broken. ${ideasIn(w) === 1 ? 'One idea is' : `${ideasIn(w)} ideas are`} in the list, if you want more.` : 'Your agent is finished with this one, and nothing is left for you to decide.', on);
  if (w.added) return turn(true, 'You added this one', returns('it'), plain('Edit', () => openEdit(w)), now, on);
  if (reworded(w)) return turn(true, 'You changed the steps', returns('them again'), plain('Edit again', () => openEdit(w)), now, on);
  const no = opener('btn quiet', 'Not quite', 'not', b => notQuite(b, w), 'Not quite');
  if (stage === 'ready') return turn(true, COPY ? 'You said yes to this one' : 'Saved, not sent yet', `${COPY ? 'Your agent' : 'When you send it, your agent'} will ${plan(w)}.`, no, now, on);
  const item = lineOf(w), back = item?.back && !w.added;
  if (back && item.assigned && !asks(w) && !COPY) return turn(true, `Is “${w.title}” done?`, 'To send it again, choose Fix it or write a note.', no, go('Yes, done', () => settleIt(w.id), icon('next')));
  const ask = restepped(w) ? [`Are the new steps of “${w.title}” right?`, `If yes, your agent will ${plan(w)}.`] : back ? [`What next for “${w.title}”?`, `If you send it again, your agent will ${plan(w)}.`] : [`Is this how people ${lower(w.title).replace(/[\s.?!]+$/, '')}?`, `If yes, your agent will ${plan(w)}.`];
  return COPY ? turn(true, ...ask, no, go('Yes, next', () => confirm(w.id), icon('next'))) : turn(true, ...ask, no, line('Save, send later', () => confirm(w.id)), go(sending ? 'Sending' : 'Send now', () => sendNow(w.id)));
}
/** The board inside a finished report: nothing is left to decide on it. */
const turnOver = w => [h('div', { class: 'q' }, h('h2', {}, w && !B.tested.includes(w.id) ? 'This one was not tested' : 'This review is finished'), h('p', {}, w && !B.tested.includes(w.id) ? stageOf(w) === 'out' ? 'It was left out of this audit.' : 'Nobody approved it in this review. The next audit asks about it again.' : 'What testing found is under Findings.')), h('div', { class: 'acts' }, copyButton('Copy review', () => copyText(WF.filter(reviewed)), 'btn quiet'))];
const readyToSee = () => looksReady() ? 'Your screens are ready to look at, under More, Design system.' : designReady() ? 'Your design system is ready to look at, under More.' : '';
function homeBar() {
  if (B.over) return turnOver();
  if (!WF.length && !designTurn()) return turn(true, 'No workflows yet', 'Tell your agent about one that people use.', go('Add a workflow', openAdd));
  const open = inStage('check'), ready = (COPY ? toCopy() : inStage('ready')).length, busy = inStage('working')[0] ?? inStage('waiting')[0], next = open[0], ideas = WF.reduce((n, w) => n + ideasIn(w), 0), see = ideas ? plain(`See ${ideas === 1 ? 'the idea' : `the ${ideas} ideas`}`, openIdeas) : null, add = see ?? (narrow() ? null : plain('Add a workflow', openAdd));
  const start = next && (() => visit(next.id)), all = COPY ? 'See what to copy' : ready === 1 ? 'Send it' : `Send all ${ready}`;
  if (ready) return turn(true, `${plural(ready, 'workflow')} ready to ${COPY ? 'copy' : 'send'}`, `${open.length ? `${open.length} more to look at. ` : ''}${busy ? `Your agent takes ${ready === 1 ? 'it' : 'them'} after “${busy.title}”.` : 'Your agent takes them one at a time.'}`, next ? line(all, openSend, 'all') : add, next ? go(`Next: ${next.title}`, start) : go(all, openSend));
  if (next) return turn(true, busy ? `${open.length} for you, while your agent works on “${busy.title}”` : open.length < WF.length || B.line?.length ? `${open.length} of ${WF.length} left for you` : `Check ${plural(WF.length, 'workflow')}. Your agent found ${plural(troublesIn(WF), 'problem')}`,
    readyToSee() || (busy ? 'Carry on. Each one comes back here when it is finished.' : COPY ? 'For each one, say if it looks right and choose what to fix.' : 'Send each one as you go, or save them and send everything together.'), busy || COPY || !inStage('done').length ? add : [narrow() ? null : see, plain('Finish here', finishReview)], go(open.length < WF.length || B.line?.length ? `Next: ${next.title}` : `Start with ${next.title}`, start));
  if (busy) return turn(false, `Your agent is working on “${busy.title}”`, `${dot(stageOf(busy) === 'working' ? doingNow(busy) : 'It is next in line')} ${readyToSee() || 'Nothing for you to do now. The results come back here.'}`, add);
  if (COPY) return turn(true, 'Nothing left to decide', 'Every workflow here was already sent to your agent.', add);
  return designTurn() ?? turn(true, 'Nothing left to decide', 'Your agent writes the report once you finish.', add, go('Finish the review', finishReview));
}
function sendBar() {
  const n = (COPY ? toCopy() : inStage('ready')).length, busy = inStage('working')[0];
  if (!n) return turn(true, 'Nothing to send yet', COPY ? 'Check at least one workflow first.' : 'Save at least one workflow first.', go('Back to workflows', goHome));
  if (COPY) return turn(true, 'Ready to copy', 'Paste it into the chat with your agent.', copyButton('Copy for your agent', () => copyText(), 'btn go'));
  return turn(true, sending ? 'Sending' : 'Ready to send', busy ? `Your agent finishes “${busy.title}” first.` : 'Your agent starts right away.', copyButton('Copy instead', () => copyText(), 'btn quiet'), go(n === 1 ? 'Send it' : `Send all ${n}`, sendAll));
}
function ideasBar() {
  const n = WF.filter(ideasIn).reduce((a, w) => a + problemsOf(w).filter(p => isIdea(p) && wanted(p)).length, 0);
  return turn(true, n ? `${plural(n, 'idea')} chosen` : 'No ideas chosen yet', n ? 'Your agent builds what you chose when you send the workflow.' : 'Choose Fix it on the ones you want.', go('Back to workflows', goHome));
}
function renderDock() {
  const el = $('#dock'), w = byId.get(at.wf); let kids;
  if (B.live) kids = liveBar();
  else if (page) kids = page === 'ideas' ? ideasBar() : page === 'design' ? designBar() : sendBar();
  else if (w) kids = question(w);
  else if (at.mode === 'map') {
    const c = cover, total = c.reached.length + c.blocked.length + c.unreached.length;
    kids = [h('div', { class: 'q' }, h('h2', {}, 'All screens'), h('p', {}, [total ? `${c.reached.length} of ${total} parts found in the code were reached.` : `${plural(pages.length, 'screen')} found.`, B.limitHit && 'Exploring stopped at a limit.'].filter(Boolean).join(' '))),
      WF.length ? h('div', { class: 'acts' }, h('label', { class: 'trace' }, 'Trace a workflow', h('select', { 'data-k': 'trace', onchange: e => { at.lit = e.target.value || null; wake(); } }, h('option', { value: '' }, 'None'), WF.map(x => h('option', { value: x.id, selected: at.lit === x.id }, x.title))))) : null];
  } else kids = homeBar();
  el.getAnimations?.().forEach(a => a.cancel());
  swap(el, ...kids);
  const was = DOCK, tallNow = sizeDock(), place = `${at.mode === 'step' ? 'route' : at.mode}${at.wf}`;
  if (place !== lastScene && lastScene && !still.matches) { if (Math.abs(was - DOCK) > 2) el.animate([{ height: `${tallNow + was - DOCK}px` }, { height: `${tallNow}px` }], { duration: 280, easing: 'cubic-bezier(.32,.72,0,1)' }); for (const k of el.children) k.animate([{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)' }); }
  lastScene = place; renderPanel(); renderTrail();
}
function sizeDock() { const el = $('#dock'), tallNow = el.offsetHeight; DOCK = tallNow + (H - el.getBoundingClientRect().bottom || 0); root.style.setProperty('--dock', `${DOCK}px`); bend(); return tallNow; }
const refit = () => { if (!at.walking) enter({ ms: 360, keep: true }); };

// --- dialogs: the same work without the map ----------------------------------------
const dialog = $('#dialog');
function show(title, cls, ...body) {
  dialog.className = cls; dialog.setAttribute('aria-label', title);
  const y = dialog.open ? dialog.scrollTop : 0;
  dialog.replaceChildren(h('div', { class: 'dh' }, h('h2', {}, title), h('button', { class: 'btn', onclick: () => dialog.close() }, 'Close', key('Esc'))), h('div', { class: 'db' }, body));
  if (!dialog.open) { hush(true); dialog.showModal(); } dialog.scrollTop = y;
}
dialog.addEventListener('close', () => { if (reshape) relayout(); if (page) renderPage(); renderTop(); renderDock(); enter({ keep: true }); });
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
function openEdit(w) {
  if (shut(w)) return;
  const mine = X.added.find(a => a.id === w.id), e = mine ? { title: mine.title, goal: mine.goal ?? '', steps: mine.steps.map(label => ({ label })) } : { title: w.title, goal: w.goal, steps: w.all.map(({ id, label }) => ({ id, label })) };
  let noted = false;
  const keep = () => { if (!mine && !noted) { noted = true; mark(w.id, 'changed'); } if (mine) Object.assign(mine, { title: e.title.trim() || mine.title, goal: e.goal, steps: e.steps.map(s => s.label) }); else { X.edits[w.id] = e; if (reworded(w)) { decide(w.id); delete X.ok[w.id]; } } save(); };
  const list = h('ol', { class: 'rows' });
  const rows = () => list.replaceChildren(...e.steps.map((s, i) => h('li', {}, h('input', { 'aria-label': `Step ${i + 1}`, value: s.label, oninput: x => { s.label = x.target.value; keep(); } }),
    h('button', { class: 'btn', 'aria-label': `Remove step ${i + 1}`, disabled: e.steps.length === 1, onclick: () => { e.steps.splice(i, 1); keep(); rows(); (list.children[i] ?? list.lastChild).querySelector('input').focus(); } }, 'Remove'))));
  rows();
  show('Edit workflow', 'sheet', h('label', { class: 'field' }, 'Workflow name', h('input', { value: e.title, oninput: x => { e.title = x.target.value; keep(); } })),
    h('label', { class: 'field' }, 'What the user wants', h('input', { value: e.goal, oninput: x => { e.goal = x.target.value; keep(); } })), h('h4', {}, 'Steps'), list,
    h('div', { class: 'opts' }, h('button', { class: 'btn', onclick: () => { e.steps.push({ label: '' }); rows(); list.lastChild.querySelector('input').focus(); } }, 'Add a step'), h('button', { class: 'btn go', onclick: () => dialog.close() }, 'Done'),
      mine ? h('button', { class: 'btn', onclick: () => { X.added = X.added.filter(a => a !== mine); save(); at.wf = null; at.mode = 'home'; dialog.close(); } }, 'Remove workflow') : X.edits[w.id] ? h('button', { class: 'btn', onclick: () => { delete X.edits[w.id]; save(); dialog.close(); } }, 'Undo my changes') : null), h('p', { class: 'soft' }, `If you change the steps, your agent records them again after you ${COPY ? 'paste the review' : 'send'}.`));
  reshape = true;
}
function openAdd() {
  if (shut()) return;
  const title = h('input', { required: true, autocomplete: 'off' }), steps = h('textarea', { rows: 5, required: true });
  show('Add a workflow', '', h('form', { onsubmit: e => {
    e.preventDefault(); if (!title.value.trim() || !steps.value.trim()) return;
    const id = `added-${Date.now()}`; X.added.push({ id, title: title.value.trim(), steps: steps.value.split('\n').map(s => s.trim()).filter(Boolean) }); save(); reshape = true; closePage(); Object.assign(at, { mode: 'route', wf: id, key: null }); dialog.close();
  } }, h('label', { class: 'field' }, 'What is the user trying to do?', title), h('label', { class: 'field' }, 'Steps, one per line', steps), h('button', { class: 'btn go' }, 'Add workflow')));
}
// Edits can change how much room a workflow needs, so the map is laid out again.
let reshape = false;
function relayout() { reshape = false; refresh(); if (at.wf && !byId.has(at.wf)) Object.assign(at, { mode: 'home', wf: null }); if (at.mode === 'step') at.mode = 'route'; at.key = null; build(); }
/** Every workflow as text, with the same answers as the board. */
function openList() {
  const li = s => h('li', {}, s.label, s.next.length > 1 ? h('span', { class: 'soft' }, ` (${s.next.map(n => n.label).join(', or ')})`) : null);
  const item = p => h('li', { class: p.f.severity }, h('b', {}, p.f.problem), h('p', {}, dot(p.f.why)), h('p', { class: 'soft' }, [level(p.f), sizeOf(p.s, p.f), stepName(p.w, p.s)].filter(Boolean).join(' · ')), shut(p.w) ? null : fixOrSkip(p));
  const answer = w => w.added ? h('p', { class: 'soft' }, 'Added by you.') : stageOf(w) === 'out' ? h('div', { class: 'opts' }, h('p', { class: 'soft' }, 'Left out.'), h('button', { class: 'btn', 'data-k': `back:${w.id}`, onclick: () => putBack(w.id) }, 'Put it back'))
    : [betterRow(w), noteBox(w.id, `Anything else about “${w.title}”?`, `“${w.title}”`, 'Save'), reworded(w) ? h('p', { class: 'soft' }, 'You changed the steps, so your agent records them again.') : h('div', { class: 'opts' }, reviewed(w) ? h('p', { class: 'yes-said' }, icon('right'), stageOf(w) === 'done' ? 'Done' : 'Saved') : h('button', { class: 'btn go', 'data-k': `yes:${w.id}`, onclick: () => confirm(w.id) }, COPY ? 'Yes, this is right' : 'Save, send later'), h('button', { class: 'btn', 'data-k': `out:${w.id}`, onclick: () => leaveOut(w.id) }, 'People don’t do this'))];
  const was = dialog.open && document.activeElement?.dataset?.k;
  show('Every workflow', 'sheet all', WF.map(w => h('section', { 'data-wf': w.id }, h('h3', {}, w.title), h('p', { class: 'soft' }, `${dot(w.persona)} ${dot(w.goal)}`), before(w),
    h('h4', {}, 'What people do today'), h('ol', {}, w.all.map(li)), problemsOf(w).length + inWork(w).length ? [h('h4', {}, plural(problemsOf(w).length + inWork(w).length, 'problem')), h('ul', { class: 'found-list' }, problemsOf(w).map(item), inWork(w).map(f => h('li', { class: f.finding?.severity }, h('b', {}, f.problem), h('p', { class: 'soft' }, TO_FIX))))] : null,
    w.proposal ? [h('h4', {}, 'A better way your agent suggests'), h('ol', {}, w.proposal.steps.map(li)), h('p', {}, w.proposal.rationale), w.proposal.tradeoffs.length ? h('p', { class: 'soft' }, `Trade-offs: ${dot(w.proposal.tradeoffs.join('. '))}`) : null] : null,
    built(w), shut() ? null : h('div', { class: 'answers' }, sentOf(w) ? h('p', { class: 'soft' }, `Sent to your agent. ${dot(stageOf(w) === 'working' ? doingNow(w) : 'In line')}`) : answer(w)))),
    !pages.length ? null : h('section', {}, h('h3', {}, 'All screens'), h('ul', { style: 'padding-left:20px' }, pages.map(n => h('li', {}, pageTitle(n)))), gapsIn().length ? [h('h4', {}, 'Not reached'), h('ul', { style: 'padding-left:20px' }, gapsIn().map(u => h('li', {}, `${dot(u.name)} ${dot(u.reason)}`)))] : null, cover.undocumented.length ? [h('h4', {}, 'In the app but not found in the code'), h('ul', { style: 'padding-left:20px' }, cover.undocumented.map(u => h('li', {}, u)))] : null),
    shut() ? null : h('div', { class: 'opts', style: 'padding-top:20px' }, h('button', { class: 'btn go', 'data-k': 'send', onclick: () => { dialog.close(); openSend(); } }, 'See what you are sending')));
  if (was) dialog.querySelector(`[data-k="${CSS.escape(was)}"]`)?.focus({ preventScroll: true });
}
function built(w) {
  const i = improvement(w.id); if (!i) return null;
  return [h('h4', {}, BUILT[i.status]), h('ul', { style: 'padding-left:20px' }, i.checks.map(c => h('li', {}, c)))];
}
function openWhy(w) {
  const slow = Math.max(0, ...w.steps.map(s => s.ms ?? 0)), list = items => h('ul', { style: 'padding-left:20px' }, items.map(e => h('li', {}, e)));
  show(w.title, '', h('p', { style: 'margin:14px 0 0;max-width:52ch' }, `${dot(w.persona)} ${dot(w.goal)}`), before(w),
    h('h4', {}, 'Why it’s here'), h('p', {}, `${B.agreement?.[w.id] ? `${B.agreement[w.id].note} ` : w.foundBy?.length ? `Found by ${w.foundBy.join(', ')}. ` : ''}${{ high: 'The evidence is strong', medium: 'There is some evidence', low: 'The evidence is thin' }[w.confidence]}.`), list(w.evidence),
    w.dissent.length ? [h('h4', {}, 'Where the researchers disagreed'), list(w.dissent)] : null, slow > 1000 ? h('p', {}, `The slowest step took ${(slow / 1000).toFixed(1)} seconds.`) : null, built(w));
}
function openKeys() {
  const rows = [['↵', 'Press the main button'], ...(COPY ? [] : [['Y', 'Yes, save this workflow and send it later']]), ['F', 'Fix or skip the open problem'], ['C', 'Write a note'], ['X', 'Leave this workflow out'], ['E', 'Change the steps'], ['U K T', 'Better way: use it, keep today’s, try another'], ['Z', 'Undo'], ['← →', 'Step along the route'], ['↑ ↓', 'Main path, side paths, better way'], ['Space', 'Play or pause'], ...(shut() ? [] : [['A', 'Add a workflow']]), ['I', 'Why this workflow is here'], ['N P', 'Next or previous workflow'], ['Esc', 'Back out one level'], ['H', 'All workflows'], ['M', 'All screens'], ...(hasPhone ? [['D', 'Desktop or phone']] : []), ...(PHONES.length > 1 ? [['S', 'Next phone size']] : []), ['L', 'Read as a list'], ['+ −', 'Zoom']];
  show('Keyboard shortcuts', '', h('div', { class: 'keys' }, rows.map(([k, t]) => [h('div', {}, k.split(' ').map(key)), h('span', {}, t)])), h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: keysOn, onchange: e => { keysOn = e.target.checked; } }), 'Single-key shortcuts on'));
}
/** Switches the open problem between "Fix it" and "Skip". */
function flipOpen() { const spot = openOne(), p = spot && problemsOf(byId.get(at.wf)).find(p => p.spot === spot); if (p) pick(p, !wanted(p)); }

addEventListener('keydown', e => {
  if (e.key === 'Tab') { tabbed = true; return; }
  if (dialog.open || document.querySelector('.menu:popover-open') || e.metaKey && e.key !== 'z' || e.ctrlKey && e.key !== 'z' || e.altKey || e.target.matches?.('input,textarea,select')) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, onControl = e.target.closest?.('button,a,input');
  if (k === 'Escape') { e.preventDefault(); return void (skipWalk() || up()); }
  const arrows = { ArrowRight: () => at.mode === 'home' ? WF.length && visit((todo(null) ?? WF[0]).id) : stepBy(1), ArrowLeft: () => stepBy(-1), ArrowDown: () => laneBy(1), ArrowUp: () => laneBy(-1) };
  if (arrows[k] && !page) { e.preventDefault(); return arrows[k](); }
  if ((k === 'Enter' || k === ' ') && onControl) return;
  if (k === 'Enter') { e.preventDefault(); if (e.repeat) return; if (skipWalk()) return; return ($('#dock .btn.go') ?? $('#dock .btn.big'))?.click(); }
  if (k === ' ') { e.preventDefault(); space(); return; }
  if (!keysOn && !(e.metaKey || e.ctrlKey)) return;
  const map = { y: () => !COPY && stageOf(byId.get(at.wf) ?? {}) === 'check' && confirm(), x: () => leaveOut(), u: () => choose('accept'), t: () => choose('retry'), k: () => choose('keep_current'), z: undo, f: flipOpen, c: writeNote, h: goHome, 0: goHome, m: goMapOr, a: openAdd, e: () => at.wf && openEdit(byId.get(at.wf)), l: openList, d: () => setDevice(device === 'phone' ? 'desktop' : 'phone'), s: nextPhone, '?': openKeys, i: () => at.wf && openWhy(byId.get(at.wf)), n: () => hop(1), p: () => hop(at.wf ? -1 : 0), '+': () => { nudge(1.4); }, '=': () => { nudge(1.4); }, '-': () => { nudge(1 / 1.4); } };
  if (map[k]) { e.preventDefault(); map[k](); }
});
$('#skip').addEventListener('click', e => { e.preventDefault(); openList(); });
// --- start -------------------------------------------------------------------
const nudge = k => { grab(); zoomAt(W / 2, H / 2, k); landed(); };
const dark = matchMedia('(prefers-color-scheme: dark)'); let picked = null; try { picked = localStorage.getItem('uxmate-theme'); } catch {}
function theme(t) { root.dataset.theme = t; palette(); }
function flip() { picked = root.dataset.theme === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('uxmate-theme', picked); } catch {} theme(picked); }
dark.addEventListener('change', () => picked || theme(dark.matches ? 'dark' : 'light'));
(async () => {
  theme(picked ?? (dark.matches ? 'dark' : 'light')); measure(); renderTop();
  await Promise.all(sources().map(loadPic)); findUsual(); findChanges(); document.title = `${B.project}: workflows`;
  if (B.live && !WF.length && pages.length) at.mode = 'map';
  renderDock(); build(); stage.classList.toggle('home', at.mode === 'home'); if (at.mode === 'map') { renderTop(); arrange(scene()); moveCards(scene(), 0); } Object.assign(cam, view());
  if (!still.matches) { const v = view(); cam.s = v.s * .94; fly(v, 800); }
  if (onlyDesign()) openDesign();
  requestAnimationFrame(tick); root.dataset.ready = '1'; tell(); follow();
})();
