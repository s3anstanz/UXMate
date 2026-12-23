// The board: where you are, what you decide, and the panels around the stage.

// --- places to be ------------------------------------------------------------
let tour = 0, later = 0;
function hush() { tour++; clearTimeout(later); later = 0; Object.assign(at, { walking: false, paused: false, hurt: null, pointer: null, ring: 1 }); closeRace(); }
function settle(opts) { following = onAction(); renderTop(); renderDock(); const p = enter(opts); tell(); return p; }
function goHome() { if (B.live && !WF.length && pages.length) return goMap(); hush(); Object.assign(at, { mode: 'home', wf: null, key: null }); return settle(); }
function goMap() { hush(); Object.assign(at, { mode: 'map', wf: null, key: null }); return settle(); }
function goPage(k) { hush(); Object.assign(at, { mode: 'map', wf: null, key: k }); return settle(); }
function goRoute(id, opts) { hush(); Object.assign(at, { mode: 'route', wf: id, key: null }); walked.add(id); return settle(opts); }
function goStep(k, note = 0) { hush(); const c = cards.get(k); Object.assign(at, { mode: 'step', wf: c.wf, key: k, note }); c.mark?.(note); walked.add(c.wf); return settle(); }
/** Opens one comment. From further out, it goes to its screen first. */
function openNote(c, i) {
  if (at.walking || focus() !== c) return goStep(c.key, i);
  if (at.note === i) return;
  at.note = i; at.ring = calm() ? 1 : 0; c.mark(i); wake(); say(`${c.step.friction[i].problem}. ${c.step.friction[i].why}`);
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
  Object.assign(at, { mode: 'step', wf: id, key: path[0].key, note: 0, walking: true, ring: 0 }); walked.add(id);
  renderTop(); renderDock(); tell(); enter({ ms: 950 }); stop();
  for (const [i, c] of path.entries()) {
    Object.assign(at, { key: c.key, note: 0, ring: 0, hurt: null, pointer: null }); c.mark?.(0); mark();
    if (!await glideTo(me, stepView(c), i ? 520 * k : 950, i > 0)) return;
    if (c.step.friction.length) {
      const words = c.step.friction.slice(0, 1).reduce((n, x) => n + `${x.problem} ${x.why}`.split(/\s+/).length, 0);
      at.hurt = c.key;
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
function pause() { at.paused = !at.paused; renderDock(); say(at.paused ? 'Paused' : 'Playing'); }
let autoplay = true; try { autoplay = localStorage.getItem('uxmate-autoplay') !== 'off'; } catch {}
const visit = id => walked.has(id) || !autoplay || byId.get(id).added ? goRoute(id) : play(id);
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
const up = () => at.mode === 'step' ? goRoute(at.wf) : at.mode === 'map' && at.key ? goMap() : goHome();

/** Shows the whole board at the other size, staying on the same workflow and screen. */
async function setDevice(d, m = model) {
  if (!hasPhone || d === device && m === model || at.done || dialog.open) return;
  const racedKind = racing; hush(); stop(); glide = null; device = d; model = m; root.dataset.device = d; try { localStorage.setItem('uxmate-device', d); localStorage.setItem('uxmate-phone', m); } catch {}
  refresh(); await Promise.all(sources().map(loadPic)); if (device !== d || model !== m) return;
  findUsual(); findChanges(); crowd = null; at.note = 0; build(); if (at.key && !cards.has(at.key)) { at.key = null; if (at.mode === 'step') at.mode = 'route'; }
  settle({ ms: 0 });
  // The new pictures take the old ones' place at once. Nothing flies in.
  for (const is of islands) { const here = is === scene(); is.on = is.show = here ? 1 : 0; is.near = here && focus() ? 1 : 0; for (const c of is.cards) { c.a = (here ? c.live : c.kind === 'now') ? 1 : 0; c.dim = here && focus() && focus() !== c ? 1 : 0; } }
  wake(); if (racedKind) openRace(racedKind); say(d === 'phone' ? `${PHONES.length > 1 ? phoneNow().name : 'Phone'} screens` : 'Desktop screens');
}
/** Steps to the next phone size, from the main phone through the rest and round again. */
const nextPhone = () => { if (PHONES.length < 2) return setDevice('phone'); setDevice('phone', device === 'phone' ? PHONES[(PHONES.findIndex(p => p.id === model) + 1) % PHONES.length].id : model); };

// --- the race: two versions side by side --------------------------------------------
let race = null, racing = null;
const raced = new Set();
function closeRace() { if (!race) return; race.close(); race = racing = null; $('#stage').classList.remove('racing'); }
const mainSteps = steps => Layout.lanesOf(steps).lanes[0]?.items ?? [];
function openRace(kind, id = at.wf) {
  const w = byId.get(id), c = changes.get(id); if (!w || (kind === 'since' ? !c : !w.proposal)) return;
  hush(); stop(); Object.assign(at, { mode: 'route', wf: id, key: null }); raced.add(id); renderTop(); renderDock();
  const since = kind === 'since', listed = k => w.steps.filter(s => c.steps[s.id] === k);
  const notes = since ? [h('p', {}, dot(c.text)), h('ul', {}, [...c.gone.map(s => `Removed: ${s.label}`), ...Object.entries(CHANGE).flatMap(([k, t]) => listed(k).map(s => `${t}: ${s.label}`))].map(t => h('li', {}, t)))]
    : [h('p', {}, w.proposal.rationale), w.proposal.tradeoffs.length ? h('p', { class: 'soft' }, `Trade-offs: ${dot(w.proposal.tradeoffs.join('. '))}`) : null];
  const lanes = since ? [{ name: 'Last run', steps: mainSteps(c.old) }, { name: 'This run', steps: mainSteps(w.steps) }] : [{ name: 'Now', steps: mainSteps(w.steps) }, { name: 'Proposed', steps: mainSteps(w.proposal.steps), sketch: true }];
  racing = kind; $('#stage').classList.add('racing'); enter({ ms: 0 }); wake();
  race = createRace({ h, host: $('#race'), lanes, title: `${w.title}, race: ${lanes.map(l => l.name).join(' against ')}`, notes, shotUrl: src => pics.get(src)?.drawn ? pics.get(src).mips[0].toDataURL() : link(src), aspect: aspectOf(w.steps.find(s => s.screenshot)?.screenshot), still: still.matches, onclose: () => goRoute(id) });
  renderDock(); say(`${lanes.map(l => `${l.name}: ${plural(l.steps.length, 'step')}`).join('. ')}.`);
}

// --- judging -----------------------------------------------------------------
let toast = null, toastT = 0;
function note(text, undo) { toast = { text, undo }; clearTimeout(toastT); toastT = setTimeout(() => { toast = null; renderFloat(); }, 9000); renderFloat(); }
function change(id, next) { past.push({ id, confirmed: accurate(id), was: D[id] ? { ...D[id] } : undefined }); D[id] = { comment: X.comments[id] ?? '', testCurrent: false, ...D[id], ...next }; save(); wake(); }
function judge(v, id = at.wf) {
  if (!id || shut() || byId.get(id).added) return;
  if (at.walking) { hush(); stop(); at.mode = 'route'; at.key = null; }
  change(id, { verdict: v, accurate: v !== 'not_real' && accurate(id), proposal: undefined, ...(hasPhone ? { on: device } : {}) });
  if (v === 'not_real') { X.accurate[id] = false; save(); }
  if (v === 'bad_ux') { toast = null; renderFloat(); say('Bad UX. What should happen next?'); if (dialog.open) return; return byId.get(id).proposal && !raced.has(id) && !still.matches ? openRace('proposal', id) : goRoute(id); }
  note(`${byId.get(id).title}: ${v === 'not_real' ? 'not a real workflow' : SAID[v]}`, true);
  renderTop(); renderDock(); refit();
}
function choose(p, id = at.wf) {
  if (!id || shut() || D[id]?.verdict !== 'bad_ux' || (p === 'accept' && !byId.get(id).proposal)) return;
  change(id, { proposal: p });
  note(`${byId.get(id).title}: ${p === 'accept' ? 'proposed flow goes to your backlog' : p === 'retry' ? 'asking for a better flow' : 'keeping the current flow'}`, true);
  renderTop(); renderDock(); refit();
}
function onward() { const t = todo(at.wf); stage.focus({ preventScroll: true }); t ? visit(t.id) : goHome(); }
function undo() {
  const last = past.pop(); if (!last || shut()) return;
  X.accurate[last.id] = last.confirmed;
  last.was ? D[last.id] = last.was : delete D[last.id];
  save(); toast = null; renderFloat(); dialog.open ? openList() : goRoute(last.id); say(`Undone. ${byId.get(last.id).title} is back as it was.`);
}
const openCall = () => WF.find(w => !settled(D[w.id]));
const runs = () => WF.reduce((n, w) => n + checks(w), 0);
const touched = () => WF.some(w => comment(w.id) || accurate(w.id)) || X.fixes.length || Object.keys(D).length || Object.keys(X.edits).length || X.added.length;
let sending = false;
async function finish(kind) {
  if (COPY || saving || sending || shut()) return;
  if (kind === 'approve' && (openCall() || !WF.length)) { const t = todo(null) ?? openCall(); dialog.close(); return t && visit(t.id); }
  if (kind === 'feedback' && !touched()) { say('Add feedback first.'); return; }
  sending = true; at.problem = '';
  try {
    const decisions = Object.fromEntries(Object.entries(D).filter(([id]) => !byId.get(id)?.added).map(([id,d]) => [id, { ...d, comment: comment(id) }]));
    const r = await fetch(link('submit'), { method: 'POST', body: JSON.stringify({ action: kind, base: B.base, run: B.run, notes: reviewText(), decisions, accurate: Object.fromEntries(B.workflows.map(w => [w.id, accurate(w.id)])), edits: X.edits, fixes: X.fixes.map(x => ({ ...x, comment: comment(x.workflowId) })), added: X.added.map(({ title, goal, steps }) => ({ title, goal, steps })) }) });
    if (!r.ok) at.problem = await r.text();
  } catch { at.problem = 'The board has stopped running. Ask your agent to run “uxmate review” again. Your answers are still on this page.'; }
  sending = false;
  if (at.problem) { dialog.close(); renderDock(); return; }
  try { localStorage.removeItem(store); } catch {}
  hush(); toast = null; renderFloat(); dialog.close(); at.done = kind; at.since = performance.now();
  Object.assign(at, { mode: 'home', wf: null, key: null }); settle({ ms: 1000 }); stage.focus({ preventScroll: true });
}

// --- chrome ------------------------------------------------------------------
const say = t => { $('#say').textContent = t; };
function tell() {
  const is = now(), c = cards.get(at.key);
  say(at.done ? '' : at.mode === 'home' ? `All workflows. ${plural(WF.length, 'workflow')}.` : at.mode === 'map' ? 'All screens.' : at.mode === 'step' && c ? describe(c) : `${is.w.title}. ${plural(is.main, 'step')}, ${plural(troubles(is.w), 'rough spot')}.`);
}
const describe = c => `${c.kind === 'prop' ? 'Proposed step' : c.kind === 'side' ? 'Side path, step' : 'Step'} ${c.n}: ${c.step.label}.${c.step.friction.map(f => ` Rough spot: ${dot(f.problem)} ${dot(f.why)}`).join('')}${c.step.missed ? ` ${c.step.missed}` : ''}${(c.step.checked ?? []).some(x => !x.passed) ? ' An expected outcome was not seen.' : ''}${c.step.wireframe ? ` Sketch titled ${c.step.wireframe.title}, showing ${c.step.wireframe.elements.map(e => e.label).join(', ')}.` : ''}`;
const bar = w => h('span', { class: 'bar', 'aria-hidden': 'true' }, Layout.lanesOf(w.steps).lanes[0].items.map(s => h('i', { class: Layout.worst(s) })));
function renderTop() {
  const group = (cls, ...kids) => h('div', { class: `glass ${cls}` }, kids), w = byId.get(at.wf), v = D[at.wf]?.verdict;
  const whole = h('button', { 'aria-current': String(at.mode === 'home'), onclick: goHome }, narrow() ? null : icon('home'), 'All workflows');
  const there = hasPhone ? onlyThere(w ? [w] : WF) : 0, size = (d, label) => h('button', { class: 'size', 'aria-pressed': String(device === d), 'aria-label': d === 'phone' && there ? `Phone, ${plural(there, 'problem')} only there` : label, title: `${label} screens`, onclick: () => setDevice(d) }, icon(d), W >= 920 || narrow() && W >= 590 ? h('span', {}, label) : null, d === 'phone' && there ? h('b', { class: 'more-there' }, there) : null);
  // Once there is more than one phone, the pressed Phone button becomes a menu of phones. Each name says how many of its screens are too wide for it.
  // The name shrinks with the window: "iPhone 18 Pro · 2 too wide", then "iPhone 18 Pro ⚠", "18 Pro ⚠", and "Pro" on the narrowest.
  const wideHere = p => (w ? [w] : WF).reduce((n, x) => n + x.all.filter(s => onPhone(s, p.id)?.wide).length, 0);
  const named = p => { const n = wideHere(p); if (W >= 1280) return `${p.name}${n ? ` · ${plural(n, 'too wide')}` : ''}`; if (W < 480) return p.name.replace(/^iPhone (\d+e?$)?(\d+ )?/, (m, only) => only ?? '');
    return `${W >= 920 && !narrow() || narrow() && W >= 590 ? p.name : p.name.replace(/^iPhone /, '')}${n ? ' ⚠' : ''}`; };
  const models = () => h('span', { class: 'size picked' }, icon('phone'), h('select', { class: 'model', 'aria-label': 'Phone', title: 'Which phone (S)', onchange: e => { e.target.blur(); setDevice('phone', e.target.value); } },
    PHONES.map(p => h('option', { value: p.id, selected: p.id === model, 'aria-label': `${p.name}${wideHere(p) ? `, ${plural(wideHere(p), 'screen')} too wide` : ''}` }, named(p)))));
  // With space for it, every phone is a button of its own, so the sizes can be seen without opening anything.
  const each = () => PHONES.map(p => { const n = wideHere(p), told = `${p.name}${n ? `, ${plural(n, 'screen')} too wide` : ''}`; return h('button', { class: 'size', 'data-phone': p.id, 'aria-pressed': String(p.id === model), 'aria-label': told, title: told, onclick: () => setDevice('phone', p.id) }, h('i', { class: 'handset', style: `--w:${p.width / 32}px;--h:${(p.screen ?? p.height) / 48}px` }), h('span', {}, p.name.replace(/^iPhone /, '')), n ? h('span', { 'aria-hidden': 'true' }, '⚠') : null); });
  const sizes = hasPhone ? h('div', { class: 'sizes', role: 'group', 'aria-label': 'Screen size' }, size('desktop', 'Desktop'), device === 'phone' && PHONES.length > 1 ? W >= 1240 && PHONES.length < 4 ? each() : models() : size('phone', 'Phone')) : null;
  const rest = [pages.length ? h('button', { 'aria-current': String(at.mode === 'map'), onclick: goMap }, 'All screens') : null, h('button', { id: 'list', onclick: openList }, 'List'), narrow() ? null : h('button', { id: 'keys', onclick: openKeys }, 'Keys'),
    hasPhone && W < 480 ? null : h('button', { class: 'round', 'aria-label': 'Switch between light and dark', title: 'Light or dark', onclick: flip }, icon('theme'))];
  // One name at a time, always whole. The menu has the rest.
  const pick = w && !narrow() ? h('nav', { class: 'glass pick', 'aria-label': 'Workflows' }, h('button', { class: 'round', 'aria-label': 'Previous workflow', title: 'Previous workflow', onclick: () => hop(-1) }, icon('prev')),
    h('button', { id: 'which', class: `v-${v ?? ''}`, 'aria-haspopup': 'true', 'aria-label': `${w.title}, ${WF.indexOf(w) + 1} of ${WF.length}. Choose a workflow`, onclick: openMenu }, v ? icon(v) : null, h('span', { class: 't' }, w.title), h('small', {}, `${WF.indexOf(w) + 1} of ${WF.length}`), icon('down')),
    h('button', { class: 'round', 'aria-label': 'Next workflow', title: 'Next workflow', onclick: () => hop(1) }, icon('next'))) : null;
  $('#top').replaceChildren(...(narrow() ? [group('', whole, sizes, rest)] : [sizes ? h('div', { class: 'left' }, group('', whole), group('', sizes)) : group('', whole), pick, group('', rest)].filter(Boolean)));
  // Short of room, the bar gives up the least useful thing first. The panel always shows the name in full.
  const which = $('#which'), name = $('#which .t'), count = $('#which small'), cut = () => which.scrollWidth > which.clientWidth || name.isConnected && name.scrollWidth > name.clientWidth;
  if (which && cut()) { count.remove(); if (cut()) $('#keys')?.remove(); if (cut()) { name.replaceWith(count); if (cut()) count.remove(); } }
}
function openMenu() {
  const from = $('#which').getBoundingClientRect(), menu = h('div', { class: 'menu', popover: 'auto', role: 'group', 'aria-label': 'Choose a workflow' }, WF.map(w => { const v = D[w.id]?.verdict; return h('button', { class: `v-${v ?? ''}`, 'aria-current': String(w.id === at.wf), 'aria-label': `${w.title}, ${v ? SAID[v] : 'needs your call'}`, onclick: () => { menu.hidePopover(); visit(w.id); } }, h('span', {}, w.title), bar(w), v ? icon(v) : h('i', {})); }));
  if (!menu.showPopover) return openList();
  menu.addEventListener('toggle', e => { if (e.newState === 'closed') menu.remove(); });
  menu.addEventListener('keydown', e => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const all = [...menu.children]; all[(all.indexOf(document.activeElement) + d + all.length) % all.length].focus(); });
  document.body.append(menu); menu.showPopover(); menu.style.top = `${from.bottom + 10}px`; menu.style.left = `${clamp(from.left + from.width / 2 - menu.offsetWidth / 2, 12, W - menu.offsetWidth - 12)}px`;
  menu.querySelector('[aria-current=true]')?.focus();
}
function askFor(w) {
  const d = D[w.id]; if (d?.verdict !== 'bad_ux') return null;
  const opt = (v, t, k) => h('button', { class: 'opt', 'aria-pressed': String(d.proposal === v), onclick: () => choose(v, w.id) }, t, key(k));
  return h('div', { class: 'ask', role: 'group', 'aria-label': 'What should happen next' },
    h('p', { class: 'kicker' }, w.proposal ? 'The proposed flow?' : 'What next?'),
    h('div', { class: 'opts' }, w.proposal ? [opt('accept', 'Use it', 'U'), opt('retry', 'Try another', 'T'), opt('keep_current', 'Keep current', 'K')] : [opt('retry', 'Ask for a better flow', 'T'), opt('keep_current', 'Keep it and test it', 'K')]));
}
const also = w => w.proposal && D[w.id]?.proposal !== 'keep_current' && D[w.id]?.verdict === 'bad_ux' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: D[w.id].testCurrent, onchange: e => { D[w.id].testCurrent = e.target.checked; save(); clearTimeout(later); renderDock(); } }), 'Also test the current one') : null;
function progress(inList) {
  const left = WF.filter(w => !judged(D[w.id]));
  // Once nothing is left to review, the big button is the way to finish, and a second one beside it would only raise questions.
  const ending = B.over ? true : inList ? false : at.wf ? judged(D[at.wf]) && !todo(at.wf) : at.mode === 'home' && WF.length && !left.length;
  return h('div', { class: 'side' },
    at.problem ? h('p', { class: 'problem', role: 'alert' }, at.problem) :
      h('p', { class: 'count' }, `${WF.length-left.length} of ${WF.length} reviewed`, h('span', { class: 'meter', 'aria-hidden': 'true' }, h('span', { style: `width:${WF.length ? (WF.length - left.length) / WF.length * 100 : 0}%` }))),
    h('div', { class: 'acts' }, COPY ? copyButton() : h('button', { class: 'btn', onclick: () => persist() }, 'Save review'),
      ending ? null : h('button', { class: 'btn', 'aria-label': X.fixes.length ? `Finish review, ${plural(X.fixes.length, 'fix', 'fixes')}` : null, onclick: () => reviewScope() }, 'Finish review', X.fixes.length ? h('b', { class: 'fix-count', 'aria-hidden': 'true' }, X.fixes.length) : null)));
}
const space = () => { if (race) return race.toggle(); if (at.walking) return pause(); if (at.wf) play(at.wf); };
// What happened to this workflow before now.
function before(w) {
  const was = B.previous?.[w.id], c = changes.get(w.id);
  const text = B.settledBefore?.includes(w.id) ? 'You settled this before, and nothing has changed.' : [was && `You said “${was.comment || SAID[was.verdict]}” last time.`, c && dot(c.text)].filter(Boolean).join(' ');
  return text ? h('p', { class: 'past' }, text) : null;
}
function tools(w, inWhy) {
  const b = (text, k, act) => h('button', { class: 'walk', onclick: () => { if (dialog.open) dialog.close(); act(); } }, text, key(k));
  return [inWhy ? null : b('Why', 'I', () => openWhy(w)), shut() ? null : b('Edit', 'E', () => openEdit(w)), w.proposal ? b('Race', 'R', () => openRace('proposal', w.id)) : null, changes.has(w.id) ? b('Since last run', 'B', () => openRace('since', w.id)) : null];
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
function renderDock() {
  renderRail();
  const el = $('#dock'), w = byId.get(at.wf); let kids;
  el.className = B.live ? 'live' : w ? 'judging' : '';
  if (at.done) {
    const n = runs(), q = WF.filter(x => tested(D[x.id])).length, back = WF.filter(x => D[x.id]?.proposal === 'accept').length;
    kids = [h('div', {}, h('h1', { class: 'won' }, at.done === 'approve' ? (n ? 'Testing approved' : 'Review finalized') : 'Feedback sent')),
      h('p', { style: 'font-size:17px' }, at.done === 'approve' ? `${n ? `${plural(n, 'test run')} on ${plural(q, 'workflow')} can start now.` : 'No current flows to test.'}${back ? ` ${plural(back, 'proposed flow')} went to your backlog.` : ''}` : 'Feedback returned to the waiting agent. See .uxmate/review-feedback.md. No tests approved.'),
      h('div', { class: 'side' }, copyButton(), h('p', {}, 'You can close this tab.'))];
  } else if (B.live && !w) {
    kids = [h('div', {}, h('h1', {}, B.live.report ? 'The audit is finished' : B.project), h('p', { class: 'goal' }, B.live.note ?? WHILE[B.live.stage])), liveNow(), liveWhen()];
  } else if (w) {
    const is = now(), d = D[w.id], cur = cards.get(at.key), lane = is.cards.filter(c => c.kind === (cur?.kind ?? 'now')), nxt = todo(w.id);
    // A phone-only problem is a fact about the workflow, so it sits with the workflow's tools, not among the answers.
    const phone = !w.added && phoneSteps(w).length ? h('button', { class: 'walk phone-alert', onclick: () => inspectPhone(w) }, 'View phone issue') : null;
    kids = [h('div', {}, h('p', { class: 'kicker' }, `How people do this in ${B.project}${device === 'phone' ? ' on a phone' : ''}`), h('h2', { class: w.title.length > 44 ? 'long' : null }, w.title), narrow() ? null : h('p', { class: 'goal' }, w.goal), before(w),
      h('div', { class: 'stepper' }, h('button', { 'aria-label': 'Previous step', title: 'Previous step, left arrow', onclick: () => stepBy(-1) }, icon('prev')),
        h('span', { class: 'bar' }, lane.map(c => h('button', { class: c.worst, 'data-key': c.key, 'aria-label': describe(c), 'aria-current': String(c.key === at.key), onclick: () => goStep(c.key) }))),
        h('button', { 'aria-label': 'Next step', title: 'Next step, right arrow', onclick: () => stepBy(1) }, icon('next')),
        h('button', { class: 'walk', onclick: () => space() }, icon(at.walking && !at.paused ? 'pause' : 'play'), at.walking ? at.paused ? 'Resume' : 'Pause' : 'Play', key('Space'))), narrow() ? null : h('div', { class: 'tools' }, tools(w), phone)),
    B.live ? liveNow() : h('div', { class: 'decide' }, w.added ? h('p', { class: 'mine' }, 'You added this one, so it goes straight to testing. Your agent takes the screenshots after you send.') : [choices(w.id), narrow() ? phone : null], askFor(w), oneMore(w), h('div', { class: 'more' }, w.added ? null : commentField(w.id), also(w), narrow() && d?.verdict !== 'bad_ux' ? h('button', { class: 'btn', onclick: () => openWhy(w) }, 'More') : null, judged(d) && (nxt || !B.over) ? h('button', { class: 'btn go', onclick: nxt ? onward : () => reviewScope() }, nxt ? 'Next' : 'Finish review', key('↵')) : null)), B.live ? liveWhen() : progress()];
  } else if (at.mode === 'map') {
    const c = cover, total = c.reached.length + c.blocked.length + c.unreached.length;
    kids = [h('div', {}, h('h2', {}, 'All screens'), h('p', { class: 'goal' }, `${c.reached.length} of ${total} parts found in the code were reached.${B.limitHit ? ' Exploring stopped at a limit.' : ''}`)),
      h('div', {}, h('p', { style: 'font-size:14px;margin-bottom:8px' }, 'Trace a workflow'), WF.length > 5 ? h('select', { 'aria-label': 'Trace a workflow', onchange: e => { at.lit = e.target.value || null; wake(); } }, h('option', { value: '' }, 'None'), WF.map(x => h('option', { value: x.id, selected: at.lit === x.id }, x.title)))
        : h('div', { class: 'opts' }, WF.map(x => h('button', { class: 'opt', 'aria-pressed': String(at.lit === x.id), onclick: () => { at.lit = at.lit === x.id ? null : x.id; renderDock(); wake(); } }, x.title)))), progress()];
  } else {
    const t = todo(null) ?? (WF.length ? null : undefined), n = WF.reduce((a, x) => a + troubles(x), 0);
    const big = t === undefined ? h('button', { class: 'btn go big', onclick: openAdd }, 'Add a workflow', key('↵')) : t ? h('button', { class: 'btn go big', onclick: () => visit(t.id) }, `Review ${WF.some(x => judged(D[x.id])) ? 'next' : 'first'}: ${t.title}`, key('↵')) : B.over ? null : h('button', { class: 'btn go big', onclick: () => reviewScope() }, 'Finish review', key('↵'));
    kids = [h('div', {}, h('h1', {}, B.project), h('p', { class: 'goal' }, `How people use ${B.project}${device === 'phone' ? ' on a phone' : ''}: ${plural(WF.length, 'workflow')}, ${plural(n, 'rough spot')}.`), t === undefined || B.over ? null : h('button', { class: 'walk add', onclick: openAdd }, 'Add a workflow', key('A'))),
      h('div', {}, big), progress()];
  }
  el.getAnimations?.().forEach(a => a.cancel());
  el.replaceChildren(...kids.filter(Boolean));
  const was = DOCK, tallNow = sizeDock(), place = `${at.mode === 'step' ? 'route' : at.mode}${at.wf}${at.done}`;
  if (place !== lastScene && lastScene && !still.matches) { if (Math.abs(was - DOCK) > 2) el.animate([{ height: `${tallNow + was - DOCK}px` }, { height: `${tallNow}px` }], { duration: 280, easing: 'cubic-bezier(.32,.72,0,1)' }); for (const k of el.children) k.animate([{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)' }); }
  lastScene = place;
}
function sizeDock() { const el = $('#dock'), tallNow = el.offsetHeight; DOCK = tallNow + (H - el.getBoundingClientRect().bottom || 0); root.style.setProperty('--dock', `${DOCK}px`); bend(); return tallNow; }
const mark = () => document.querySelectorAll('.stepper .bar button').forEach(b => b.setAttribute('aria-current', String(b.dataset.key === at.key)));
const refit = () => { if (!at.walking) enter({ ms: 360, keep: true }); };
function renderFloat() { $('#float').replaceChildren(...(toast ? [h('div', { class: 'toast' }, toast.text, toast.undo ? h('button', { onclick: undo }, 'Undo', key('Z')) : null)] : [])); }

// --- dialogs: the same work without the map ----------------------------------------
const dialog = $('#dialog');
function show(title, cls, ...body) {
  dialog.className = cls; dialog.setAttribute('aria-label', title);
  const y = dialog.open ? dialog.scrollTop : 0;
  dialog.replaceChildren(h('div', { class: 'dh' }, h('h2', {}, title), h('button', { class: 'btn', onclick: () => dialog.close() }, 'Close', key('Esc'))), h('div', { class: 'db' }, body));
  if (!dialog.open) { hush(); dialog.showModal(); } dialog.scrollTop = y;
}
dialog.addEventListener('close', () => { if (reshape) relayout(); renderTop(); renderDock(); enter({ keep: true }); });
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
function openEdit(w) {
  if (shut()) return;
  const mine = X.added.find(a => a.id === w.id), e = mine ? { title: mine.title, goal: mine.goal ?? '', steps: mine.steps.map(label => ({ label })) } : { title: w.title, goal: w.goal, steps: w.steps.map(({ id, label }) => ({ id, label })) };
  const keep = () => { if (!mine) { X.accurate[w.id] = false; if (D[w.id]) D[w.id].accurate = false; } if (mine) Object.assign(mine, { title: e.title.trim() || mine.title, goal: e.goal, steps: e.steps.map(s => s.label) }); else X.edits[w.id] = e; save(); };
  const list = h('ol', { class: 'rows' });
  const rows = () => list.replaceChildren(...e.steps.map((s, i) => h('li', {}, h('input', { 'aria-label': `Step ${i + 1}`, value: s.label, oninput: x => { s.label = x.target.value; keep(); } }),
    h('button', { class: 'btn', 'aria-label': `Remove step ${i + 1}`, disabled: e.steps.length === 1, onclick: () => { e.steps.splice(i, 1); keep(); rows(); (list.children[i] ?? list.lastChild).querySelector('input').focus(); } }, 'Remove'))));
  rows();
  show('Edit workflow', 'sheet', h('label', { class: 'field' }, 'Workflow name', h('input', { value: e.title, oninput: x => { e.title = x.target.value; keep(); } })),
    h('label', { class: 'field' }, 'What the user wants', h('input', { value: e.goal, oninput: x => { e.goal = x.target.value; keep(); } })), h('h4', {}, 'Steps'), list,
    h('div', { class: 'opts' }, h('button', { class: 'btn', onclick: () => { e.steps.push({ label: '' }); rows(); list.lastChild.querySelector('input').focus(); } }, 'Add a step'), h('button', { class: 'btn go', onclick: () => dialog.close() }, 'Done'),
      mine ? h('button', { class: 'btn', onclick: () => { X.added = X.added.filter(a => a !== mine); delete D[w.id]; save(); at.wf = null; at.mode = 'home'; dialog.close(); } }, 'Remove workflow') : null), h('p', { class: 'soft' }, 'New screenshots are taken after you send feedback.'));
  reshape = true;
}
function openAdd() {
  if (shut() || B.over) return;
  const title = h('input', { required: true, autocomplete: 'off' }), steps = h('textarea', { rows: 5, required: true });
  show('Add a workflow', '', h('form', { onsubmit: e => {
    e.preventDefault(); if (!title.value.trim() || !steps.value.trim()) return;
    const id = `added-${Date.now()}`; X.added.push({ id, title: title.value.trim(), steps: steps.value.split('\n').map(s => s.trim()).filter(Boolean) }); save(); reshape = true; Object.assign(at, { mode: 'route', wf: id, key: null }); dialog.close();
  } }, h('label', { class: 'field' }, 'What is the user trying to do?', title), h('label', { class: 'field' }, 'Steps, one per line', steps), h('button', { class: 'btn go' }, 'Add workflow')));
}
// Edits can change how much room a workflow needs, so the map is laid out again.
let reshape = false;
function relayout() { reshape = false; refresh(); if (at.wf && !byId.has(at.wf)) Object.assign(at, { mode: 'home', wf: null }); if (at.mode === 'step') at.mode = 'route'; at.key = null; build(); }
function openList() {
  const li = s => h('li', {}, s.label, s.next.length > 1 ? h('span', { class: 'soft' }, ` (${s.next.map(n => n.label).join(', or ')})`) : null, s.friction.map(f => h('div', { class: 'rt' }, `${{ phone: 'On a phone: ', desktop: 'On a desktop: ' }[f.only] ?? ''}${dot(f.problem)} `, h('span', { style: 'font-weight:500' }, dot(f.why)))));
  const focus = document.activeElement?.closest?.('[data-wf]'), was = focus && [focus.dataset.wf, [...focus.querySelectorAll('button,input')].indexOf(document.activeElement)];
  show('Every workflow', 'sheet', WF.map(w => h('section', { 'data-wf': w.id }, h('h3', {}, w.title), h('p', { class: 'soft' }, `${dot(w.persona)} ${dot(w.goal)}`),
    h('h4', {}, 'Now'), h('ol', {}, w.all.map(li)),
    w.proposal ? [h('h4', {}, 'Proposed'), h('ol', {}, w.proposal.steps.map(li)), h('p', {}, w.proposal.rationale), w.proposal.tradeoffs.length ? h('p', { class: 'soft' }, `Trade-offs: ${dot(w.proposal.tradeoffs.join('. '))}`) : null] : null,
    before(w), built(w), shut() ? null : w.added ? h('p', { class: 'soft' }, 'Added by you.') : [choices(w.id), askFor(w), oneMore(w), h('div', { class: 'more' }, commentField(w.id), also(w))])), !pages.length ? null : h('section', {}, h('h3', {}, 'All screens'), h('ul', { style: 'padding-left:20px' }, pages.map(n => h('li', {}, pageTitle(n)))), gapsIn().length ? [h('h4', {}, 'Not reached'), h('ul', { style: 'padding-left:20px' }, gapsIn().map(u => h('li', {}, `${dot(u.name)} ${dot(u.reason)}`)))] : null, cover.undocumented.length ? [h('h4', {}, 'In the app but not found in the code'), h('ul', { style: 'padding-left:20px' }, cover.undocumented.map(u => h('li', {}, u)))] : null), shut() ? null : h('div', { style: 'padding-top:20px' }, progress(true)));
  if (was) [...dialog.querySelector(`[data-wf="${CSS.escape(was[0])}"]`).querySelectorAll('button,input')][was[1]]?.focus({ preventScroll: true });
}
const _judge = judge, _choose = choose;
// Wraps the two answers so the list of workflows, when it is open, shows them at once.
// eslint-disable-next-line no-func-assign
judge = function (v, id) { _judge(v, id); if (dialog.open) openList(); };
// eslint-disable-next-line no-func-assign
choose = function (p, id) { _choose(p, id); if (dialog.open) openList(); };
function built(w) {
  const i = improvement(w.id); if (!i) return null;
  return [h('h4', {}, BUILT[i.status]), h('ul', { style: 'padding-left:20px' }, i.checks.map(c => h('li', {}, c)))];
}
function openWhy(w) {
  const slow = Math.max(0, ...w.steps.map(s => s.ms ?? 0)), list = items => h('ul', { style: 'padding-left:20px' }, items.map(e => h('li', {}, e)));
  show(w.title, '', h('p', { style: 'margin:14px 0 0;max-width:52ch' }, `${dot(w.persona)} ${dot(w.goal)}`), before(w), narrow() ? h('div', { class: 'opts', style: 'margin-top:14px' }, tools(w, true)) : null,
    h('h4', {}, 'Why it’s here'), h('p', {}, `${B.agreement?.[w.id] ? `${B.agreement[w.id].note} ` : w.foundBy?.length ? `Found by ${w.foundBy.join(', ')}. ` : ''}${{ high: 'The evidence is strong', medium: 'There is some evidence', low: 'The evidence is thin' }[w.confidence]}.`), list(w.evidence),
    w.dissent.length ? [h('h4', {}, 'Where the researchers disagreed'), list(w.dissent)] : null, slow > 1000 ? h('p', {}, `The slowest step took ${(slow / 1000).toFixed(1)} seconds.`) : null, built(w));
}
function openKeys() {
  const rows = [['1 2 3', 'Feels good, Flag friction, Exclude'], ['V', 'Confirm accurate steps'], ['U T K', 'Use the proposed flow, try another, keep current'], ['F', 'Add the open problem to fixes'], ['C', 'Comment'], ['Z', 'Undo'], ['↵', 'Do the next thing'], ['← →', 'Step along the route'], ['↑ ↓', 'Main path, side paths, proposed flow'], ['Space', 'Play or pause'], ['R', 'Race the current flow against the proposed one'], ['B', 'Race this run against the last one'], ['E', 'Edit this workflow'], ...(B.over ? [] : [['A', 'Add a workflow']]), ['I', 'Why it’s here'], ['N P', 'Next or previous workflow'], ['Esc', 'Back out one level'], ['H', 'All workflows'], ['M', 'All screens'], ...(hasPhone ? [['D', 'Desktop or phone screens']] : []), ...(PHONES.length > 1 ? [['S', 'Next phone size']] : []), ['L', 'Everything as a list'], ['+ −', 'Zoom']];
  show('Keys', '', h('div', { class: 'keys' }, rows.map(([k, t]) => [h('div', {}, k.split(' ').map(key)), h('span', {}, t)])), h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: keysOn, onchange: e => { keysOn = e.target.checked; } }), 'Single-key shortcuts on'), h('label', { class: 'check', style: 'margin-top:12px' }, h('input', { type: 'checkbox', checked: autoplay, onchange: e => { autoplay = e.target.checked; try { localStorage.setItem('uxmate-autoplay', autoplay ? 'on' : 'off'); } catch {} } }), 'Play each workflow the first time I open it'));
}

addEventListener('keydown', e => {
  if (e.key === 'Tab') { tabbed = true; return; }
  if (dialog.open || document.querySelector('.menu') || e.metaKey && e.key !== 'z' || e.ctrlKey && e.key !== 'z' || e.altKey || e.target.matches?.('input,textarea,select')) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, onControl = e.target.closest?.('button,a,input');
  if (at.done) { if (k === 'Escape' || k === 'h') goHome(); return; }
  if (k === 'Escape') { e.preventDefault(); return void (race ? goRoute(at.wf) : skipWalk() || up()); }
  if (race && (k === 'ArrowRight' || k === 'ArrowLeft')) { e.preventDefault(); return race.step(k === 'ArrowRight' ? 1 : -1); }
  const arrows = { ArrowRight: () => at.mode === 'home' ? WF.length && visit((todo(null) ?? WF[0]).id) : stepBy(1), ArrowLeft: () => stepBy(-1), ArrowDown: () => laneBy(1), ArrowUp: () => laneBy(-1) };
  if (arrows[k]) { e.preventDefault(); return arrows[k](); }
  if ((k === 'Enter' || k === ' ') && onControl) return;
  if (k === 'Enter') { e.preventDefault(); if (e.repeat) return; if (at.mode === 'home') return $('.btn.big')?.click(); if (at.wf) return judged(D[at.wf]) ? (todo(at.wf) ? onward() : reviewScope()) : skipWalk() || stepBy(1); return goHome(); }
  if (k === ' ') { e.preventDefault(); space(); return; }
  if (!keysOn && !(e.metaKey || e.ctrlKey)) return;
  const map = { v: () => at.wf && markAccurate(at.wf), 1: () => judge('right'), 2: () => judge('bad_ux'), 3: () => judge('not_real'), u: () => choose('accept'), t: () => choose('retry'), k: () => choose('keep_current'), z: undo, f: toggleOpenFix, c: () => $('#dock .note input')?.focus(), h: goHome, 0: goHome, m: goMapOr, a: openAdd, e: () => at.wf && openEdit(byId.get(at.wf)), r: () => at.wf && openRace('proposal'), b: () => at.wf && openRace('since'), l: openList, d: () => setDevice(device === 'phone' ? 'desktop' : 'phone'), s: nextPhone, '?': openKeys, i: () => at.wf && openWhy(byId.get(at.wf)), n: () => hop(1), p: () => hop(at.wf ? -1 : 0), '+': () => { nudge(1.4); }, '=': () => { nudge(1.4); }, '-': () => { nudge(1 / 1.4); } };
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
  theme(picked ?? (dark.matches ? 'dark' : 'light')); measure(); renderTop(); measure();
  await Promise.all(sources().map(loadPic)); findUsual(); findChanges(); document.title = `${B.project}: workflows`;
  if (B.live && !WF.length && pages.length) at.mode = 'map';
  renderDock(); build(); stage.classList.toggle('home', at.mode === 'home'); if (at.mode === 'map') { renderTop(); arrange(scene()); moveCards(scene(), 0); } Object.assign(cam, view());
  if (!still.matches) { const v = view(); cam.s = v.s * .94; fly(v, 800); }
  requestAnimationFrame(tick); root.dataset.ready = '1'; tell(); follow();
})();
