// --- the stage: trays, screens, and their text ---------------------------------------
// A scene is laid out around its real text, at the scale it opens at. Zooming out shrinks text
// and screens together, so whatever was clear of its neighbours stays clear.
const cam = { x: 0, y: 0, s: .1 };
const stage = $('#stage'), layer = $('#labels'), gauge = $('#gauge'), cv = $('#canvas'), ctx = cv.getContext('2d');
let W = 0, H = 0, TOP = 70, DOCK = 150, dpr = 1;
let islands = [], cards = new Map(), labels = [], C = {}, CELL = { w: 1024, h: 700 };
let home = { s: .1, box: { x: 0, y: 0, w: 4000, h: 2600 }, titles: new Map() };

const island = id => islands.find(i => i.id === id);
const now = () => at.wf ? island(at.wf) : null;
const scene = () => at.mode === 'map' ? island('map') : now();
const mainCards = is => is.cards.filter(c => c.kind === 'now');
const narrow = () => W <= 760;
/** The one screen being looked at closely, if any. */
const focus = () => (at.mode === 'step' || at.mode === 'map') && cards.get(at.key) || null;
/** The part of the window that no bar covers. */
function room() {
  const side = narrow() ? 16 : 32, gap = narrow() ? 14 : 20;
  // The list to decide sits beside the screens, or under them on a narrow window.
  const wide = panelWide() ? panelWide() + 4 : 0, under = at.wf && sheetTall ? sheetTall + 10 : 0;
  return { x: side, y: TOP + gap, w: W - side * 2 - wide, h: Math.max(110, H - TOP - DOCK - gap * 2 - under) };
}

// How tall a piece of text is at a given width. A hidden twin is measured, once per width.
const twins = new WeakMap();
function tall(el, width, cls = el.className) {
  let t = twins.get(el);
  if (!t) { t = { el: el.cloneNode(true), at: new Map() }; t.el.removeAttribute('style'); gauge.append(t.el); twins.set(el, t); }
  const w = Math.round(width), key = `${w} ${cls}`;
  if (!t.at.has(key)) { t.el.className = cls; t.el.style.width = `${w}px`; t.at.set(key, Math.ceil(t.el.getBoundingClientRect().height)); }
  return t.at.get(key);
}
const forget = el => { twins.get(el)?.el.remove(); twins.delete(el); };

// --- what there is to show ------------------------------------------------------------
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const shape = a => a >= 1 ? { w: 1024, h: 1024 / a } : { w: 900 * a, h: 900 };

function flowIsland(w) {
  const is = { id: w.id, w, cards: [], groups: [], on: 0, ghost: 0, show: 0, near: 0, until: 0 };
  const add = (step, kind, n) => {
    const c = { key: `${w.id}/${kind === 'prop' ? 'p' : 'n'}/${step.id}`, wf: w.id, is, step, kind, n, ...shape(aspectOf(step.screenshot)), worst: Layout.worst(step), a: 0, dim: 0, ors: [] };
    is.cards.push(c); return c;
  };
  const { lanes, edges } = Layout.lanesOf(w.steps), number = new Map(), used = {};
  let count = 0;
  lanes.forEach((lane, i) => {
    // A side path from step 2 is 2a, 2b, and so on, so it never looks like the next step.
    const from = number.get(lane.from), base = parseInt(from);
    const made = lane.items.map(step => {
      const n = from ? `${base}${LETTERS[(used[base] = (used[base] ?? -1) + 1) % 26]}` : `${++count}`;
      number.set(step.id, n); return add(step, i ? 'side' : 'now', n);
    });
    is.groups.push({ kind: i ? 'side' : 'now', cards: made, title: i ? from ? `From step ${from}: ${lane.label || 'another way'}` : 'Another way in' : null });
  });
  const order = is.cards.map(c => c.step.id);
  for (const e of edges) {
    if (e.main) is.cards.find(c => c.step.id === e.from).then = e.label;
    if (e.main || lanes.some((l, i) => i && l.from === e.from && l.items[0]?.id === e.to)) continue;
    is.cards.find(c => c.step.id === e.from)?.ors.push(`Or ${e.label || 'goes'}, ${order.indexOf(e.to) <= order.indexOf(e.from) ? 'back' : 'on'} to step ${number.get(e.to)}`);
  }
  const found = foundNow(w); if (found.length) is.groups.push({ kind: 'found', cards: found.map(s => add(s, 'found', '')) });
  if (w.proposal) { let n = 0; is.groups.push({ kind: 'prop', cards: Layout.lanesOf(w.proposal.steps).lanes.flatMap(l => l.items).map(s => add(s, 'prop', `${++n}`)) }); }
  is.main = lanes[0]?.items.length ?? 0; is.sides = lanes.length - 1; is.propMain = is.cards.filter(c => c.kind === 'prop').length;
  return is;
}
function pageIsland() {
  const is = { id: 'map', cards: [], groups: [], on: 0, ghost: 0, show: 0, near: 0, until: 0 }, title = new Map(pages.map(n => [n.id, pageTitle(n)]));
  // The first screen, then everything a link leads to. A screen nothing leads to, and that leads nowhere, goes in rows below.
  const first = pages.find(n => !n.parent && !n.unlinked), leads = new Set(pages.map(n => n.parent)), alone = n => n !== first && !n.parent && !leads.has(n.id);
  const order = [...pages].sort((a, b) => alone(a) - alone(b) || (b === first) - (a === first) || a.depth - b.depth);
  const from = n => n === first ? 'First screen' : n.parent ? `From ${title.get(n.parent)}` : 'No link to it was found', none = n => pageShot(n) ? '' : `No ${device === 'phone' ? 'phone ' : ''}screenshot`;
  is.cards = order.map(n => { const size = shape(aspectOf(pageShot(n))); return { key: `map/${n.id}`, is, node: n, kind: 'page', big: 1, size, ...size, name: `${title.get(n.id)}${n.count > 1 ? ` (${n.count} alike)` : ''}`, sub: none(n), told: [from(n), none(n)].filter(Boolean).join('. '), a: 0, dim: 0, tie: 1 }; });
  is.web = is.cards.filter(c => !alone(c.node)); const index = new Map(is.web.map((c, i) => [c.node.id, i]));
  for (const c of is.web) c.parent = index.get(c.node.parent) ?? null;
  const loose = is.cards.filter(c => alone(c.node));
  if (loose.length) is.groups.push({ kind: 'loose', cards: loose, title: `No link found: ${loose.length}` });
  if (gapsIn().length) {
    const gaps = gapsIn().map(u => ({ key: `gap/${u.id}`, is, kind: 'gap', name: u.name, sub: u.reason.replace(/^(Not checked yet):.*/, '$1'), w: 0, h: 0, a: 0, dim: 0 }));
    is.cards = [...is.cards, ...gaps]; is.groups.push({ kind: 'gap', cards: gaps, title: `Not reached: ${gaps.length}`, flat: true });
  }
  return is;
}
function build() {
  islands = WF.map(flowIsland);
  const real = islands.flatMap(is => is.cards.filter(c => c.kind !== 'prop')), most = (list, k, or) => Math.max(...list.map(c => c[k]), 0) || or;
  CELL = { w: most(real, 'w', 1024), h: most(real, 'h', 700) };
  islands.forEach(is => is.cards.forEach(c => { if (c.kind === 'prop') Object.assign(c, CELL); }));
  if (pages.length) { const map = pageIsland(); map.cell = { w: most(map.cards, 'w', 1024), h: most(map.cards, 'h', 700) }; islands.push(map); }
  cards = new Map(islands.flatMap(is => is.cards.map(c => [c.key, c])));
  makeLabels(); layHome(); islands.forEach(is => moveCards(is, 0));
}

// --- where things go ------------------------------------------------------------------
/** The workflows in the order a person needs them. The first group has large pictures, and the rest are small rows. */
const BUNCH = [['To check', 'check'], ['Ready to send', 'ready'], ['With your agent', 'working', 'waiting'], ['Finished', 'done', 'out']];
function bunches() {
  const flows = islands.filter(i => i.w);
  if (B.live || B.over) return flows.length ? [{ title: '', list: flows }] : [];
  return BUNCH.map(([title, ...stages]) => ({ title: COPY && title === 'Ready to send' ? 'Checked' : title, list: stages.flatMap(s => flows.filter(is => stageOf(is.w) === s)) })).filter(b => b.list.length).map((b, i) => ({ ...b, small: i > 0 }));
}
/** The one picture that stands for a workflow: the step being recorded now, or the worst problem, or else where it ends. */
function coverOf(is) {
  const main = mainCards(is), shot = main.filter(c => c.step.screenshot), bad = Math.max(0, ...shot.map(c => RANK4[c.worst] ?? 0));
  return (bad && !recordingNow() ? shot.findLast(c => RANK4[c.worst] === bad) : shot.at(-1)) ?? main[0];
}
const RANK4 = { low: 1, medium: 2, high: 3, critical: 4 }, recordingNow = () => !!B.live && B.live.stage < 4;
/** How a cover sits in its tile: a page fills the width, and a phone stands in the middle with room around it. */
function coverSize(w) {
  if (!handheld()) return { w, h: Math.min(w / (CELL.w / CELL.h), w * .62) };
  const h = clamp(room().h * .34, 120, 210), k = Math.min(h * CELL.w / CELL.h, w - 24); return { w: k, h: k / (CELL.w / CELL.h), pad: 12 };
}
function layHome() {
  const all = bunches(), slim = narrow(); if (!all.length) return;
  islands.forEach(is => is.fill?.());
  const gap = slim ? 12 : 18, p = Layout.wall(all.map(b => ({ small: b.small, head: b.title ? w => tall(titleOf(b), w) + 10 : null, items: b.list.map(is => w => tall(is.head, w)) })), room(),
    { gap, apart: slim ? 22 : 30, most: slim ? 340 : 330, least: slim ? 130 : 170, cozy: slim ? 150 : 210, thumb: handheld() ? 44 : 64, low: 44, pic: w => { const c = coverSize(w); return c.h + (c.pad ?? 0) * 2; } });
  const s = p.k / CELL.w;
  home = { s, fits: p.fits, box: { x: 0, y: 0, w: p.w / s, h: p.h / s }, titles: new Map(all.map((b, i) => [b.title, { x: 0, y: p.groups[i].y / s, w: p.w }])) };
  all.forEach((b, gi) => b.list.forEach((is, i) => {
    const t = p.groups[gi].tiles[i]; is.tray = { x: t.x / s, y: t.y / s, w: t.w / s, h: t.h / s, px: t }; is.small = b.small;
    is.pic.style.cssText = `width:${t.pic.w}px;height:${t.pic.h}px`; is.place.classList.toggle('small', !!b.small);
    // Closed, every screen waits behind the picture, and comes out from there.
    const c0 = { x: (t.x + t.pic.w / 2) / s, y: (t.y + t.pic.h / 2) / s }; for (const c of mainCards(is)) { c.hx = c0.x - c.w / 2; c.hy = c0.y - c.h / 2; }
  }));
  // The Tab key and a screen reader follow the same order as the eye.
  const order = all.flatMap(b => [...(b.title ? [titles.get(b.title)] : []), ...b.list.map(is => is.place)]), had = document.activeElement;
  if (order.some((el, i) => i && !(order[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))) { layer.prepend(...order); if (order.includes(had)) had.focus({ preventScroll: true }); }
}
const titles = new Map();
/** The words above a group on the first page, with how many there are. */
function titleOf({ title, list }) {
  const el = titles.get(title), n = String(list.length); if (el.lastChild.textContent !== n) { el.lastChild.textContent = n; forget(el); } return el;
}
function arrange(is) {
  if (is.web) return arrangeMap(is);
  const slim = narrow(), cell = is.cell ?? CELL, both = !!is.w?.proposal, cls = 'foot', groups = is.groups;
  const p = Layout.story(groups.map(g => ({
    n: g.cards.length, join: g.kind === 'side', wide: g.kind !== 'side', flat: g.flat,
    head: g.head ? w => tall(g.head, w) + (slim ? 8 : 12) : null, foot: (i, w) => tall(g.cards[i].foot, w, g.cards[i].step ? cls : g.cards[i].foot.className),
  })), room(), { aspect: cell.w / cell.h, gap: slim ? 24 : 40, row: slim ? 26 : 34, most: 460, least: slim ? 84 : 100, cozy: (slim ? 150 : 200) * (is.w && !both ? 1 : .7) });
  const s = p.k / cell.w, anchor = is.tray ?? home.box, x0 = anchor.x + anchor.w / 2 - p.w / 2 / s, y0 = anchor.y + anchor.h / 2 - p.h / 2 / s, out = slim ? 9 : 15;
  is.cards.forEach(c => { c.live = false; });
  is.at = { s, k: p.k, cls, fits: p.fits, box: { x: x0, y: y0, w: p.w / s, h: p.h / s }, arrows: [], panes: [], heads: new Map(p.heads.map(hd => [groups[hd.g], { x: x0 + hd.x / s, y: y0 + hd.y / s, w: hd.w }])) };
  groups.forEach((g, gi) => {
    const fs = p.frames[gi];
    g.cards.forEach((c, i) => {
      const f = fs[i]; c.live = true;
      if (g.flat) Object.assign(c, { w: cell.w, h: 0 });
      c.rx = x0 + f.x / s + (cell.w - c.w) / 2; c.ry = y0 + (f.y + f.h) / s - c.h;
      if (is.w && i && g.kind !== 'found' && fs[i - 1].row === f.row) is.at.arrows.push([g.cards[i - 1], c]);
    });
    if (g.kind !== 'side') return;
    const top = p.heads.find(hd => hd.g === gi), l = Math.min(...fs.map(f => f.x)), r = Math.max(...fs.map(f => f.x)) + p.k, b = Math.max(...fs.map(f => f.y + f.h + f.foot));
    is.at.panes.push({ x: x0 + (l - out) / s, y: y0 + (top.y - 10) / s, w: (r - l + out * 2) / s, h: (b - top.y + 10 + out) / s });
  });
}
/** The map: screens joined by the first link that led to each. */
function arrangeMap(is) {
  // The first screen is bigger than the rest, where there is space for that.
  const slim = narrow(), cell = is.cell, lead = slim ? 1 : 1.8, first = is.web[0];
  if (first && first.parent === null) Object.assign(first, { big: lead, w: first.size.w * lead, h: first.size.h * lead });
  const p = Layout.web(is.web.map(c => ({ parent: c.parent, foot: w => tall(c.foot, w) })), is.groups.map(g => ({ n: g.cards.length, wide: true, flat: g.flat, head: w => tall(g.head, w) + (slim ? 8 : 12), foot: (i, w) => tall(g.cards[i].foot, w) })), room(),
    { aspect: cell.w / cell.h, lead, gap: slim ? 20 : 32, gutter: slim ? 34 : 72, far: 190, row: slim ? 18 : 22, most: 560, least: slim ? 84 : 100, cozy: slim ? 104 : 124 });
  const s = p.k / cell.w, { x: x0, y: y0 } = home.box;
  const put = (c, f, w) => { c.live = true; c.rx = x0 + (f.x + w / 2) / s - c.w / 2; c.ry = y0 + (f.y + f.h) / s - c.h; };
  is.at = { s, k: p.k, fits: p.fits, box: { x: x0, y: y0, w: p.w / s, h: p.h / s }, arrows: [], panes: [], heads: new Map(p.heads.map(hd => [is.groups[hd.g], { x: x0 + hd.x / s, y: y0 + hd.y / s, w: hd.w }])) };
  is.web.forEach((c, i) => put(c, p.tree[i], p.tree[i].w));
  is.groups.forEach((g, gi) => g.cards.forEach((c, i) => { if (g.flat) Object.assign(c, { w: cell.w, h: 0 }); put(c, p.frames[gi][i], p.k); }));
}
/** Sends every screen to its place: in its tray, or in the open scene. */
function moveCards(is, ms) {
  const open = scene() === is, t0 = performance.now();
  // The tray travels with its screens. `seen` is where it is drawn, and `tray` is where it belongs.
  if (is.tray) { const { x, y, w, h } = is.tray; is.slide = ms && is.seen && trayLight() > .3 ? { from: is.seen, t0, ms } : null; if (!is.slide) is.seen = { x, y, w, h }; }
  is.until = t0 + ms; is.show = ms ? Math.min(is.show, .4) : is.show;
  for (const c of is.cards) {
    const to = open ? c.live && [c.rx, c.ry] : c.kind === 'now' && [c.hx, c.hy]; if (!to) continue;
    if (!ms || c.x === undefined || c.a < .03) { [c.x, c.y] = to; c.move = null; }
    else if (c.x !== to[0] || c.y !== to[1]) c.move = { from: [c.x, c.y], to, t0, ms };
  }
  wake();
}

// --- camera ---------------------------------------------------------------------------
const sx = x => (x - cam.x) * cam.s + W / 2, sy = y => (y - cam.y) * cam.s + H / 2;
/** Where the camera rests on a scene: centred if it all fits, otherwise anywhere from its top to its end. */
function rest({ s, box: b }, from) {
  const r = room(), axis = (lo, size, start, len, win) => { const a = lo - (start - win / 2) / s, z = lo + size - (start + len - win / 2) / s; return size * s <= len + 1 ? [(a + z) / 2, (a + z) / 2] : [a, z]; };
  const [x0, x1] = axis(b.x, b.w, r.x, r.w, W), [y0, y1] = axis(b.y, b.h, r.y, r.h, H);
  return { s, x: from ? clamp(from.x, x0, x1) : x0, y: from ? clamp(from.y, y0, y1) : y0 };
}
/** Room for the line above a screen that says which step it is. */
const TRAIL = 46;
/** One screen, as large as it can be with its caption below and the way to the next step above.
 *  On a narrow window the caption gets the full width, because a phone screen is too thin to wrap words under. */
function stepView(c) {
  const r = room(), slim = narrow(), head = c.step ? TRAIL : 0, body = c.h + rim(c) * 2; let s = 1, text = 44;
  for (let i = 0; i < 4; i++) { s = Math.min(r.w / c.w, Math.max(48, r.h - head - text) / body, 1 / (c.big ?? 1)); text = tall(c.foot, slim ? r.w : c.w * s, c.step ? 'foot big' : c.foot.className); }
  const left = r.x + (r.w - c.w * s) / 2, top = r.y + head + Math.max(0, r.h - head - body * s - text) / 2 + rim(c) * s;
  return { s, x: c.rx + (W / 2 - left) / s, y: c.ry + (H / 2 - top) / s, text };
}
function view(from = tracking() ? aim() : null) {
  const c = focus(); if (c) return stepView(c);
  return rest(at.mode === 'home' ? home : scene().at, from);
}
let flight = null, dirty = true;
const wake = () => { dirty = true; };
// The smooth zoom-and-pan path of van Wijk and Nuij: pull back, cross, descend.
function arc(a, b, rho = 1.15) {
  const w0 = W / a.s, w1 = W / b.s, dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, r2 = rho * rho;
  if (d2 < 1) { const S = Math.log(w1 / w0) / rho; return { S: Math.abs(S), f: u => ({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), s: W / (w0 * Math.exp(rho * u * S)) }) }; }
  const d1 = Math.sqrt(d2), b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d2) / (2 * w0 * r2 * d1), b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d2) / (2 * w1 * r2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1), S = (r1 - r0) / rho;
  return { S, f: u => { const s = u * S, c = Math.cosh(r0), k = w0 / (r2 * d1) * (c * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + k * dx, y: a.y + k * dy, s: W / (w0 * c / Math.cosh(rho * s + r0)) }; } };
}
const calm = () => still.matches || document.hidden;
function stop() { if (flight) { const f = flight; flight = null; f.done(false); } }
const flightTime = to => clamp(arc(cam, to).S * 420, 320, 1100);
function fly(to, ms = flightTime(to)) {
  stop();
  const path = arc({ ...cam }, to);
  if (calm() || path.S < .004) { Object.assign(cam, { s: to.s, x: to.x, y: to.y }); wake(); return Promise.resolve(true); }
  return new Promise(done => { flight = { path, t0: performance.now(), ms, done }; wake(); });
}
/** The camera that keeps the view where it is, although the board around it has changed. */
function held() {
  if (at.mode === 'home') { // scrolled as far as it was, so at the top it stays at the top
    const r = room(), stay = (v, start, win) => v + (start - win / 2) * (1 / cam.s - 1 / home.s);
    return { x: stay(cam.x, r.x, W), y: stay(cam.y, r.y, H) };
  }
  // On the map, the screen in the middle of the view stays there.
  const is = scene(); if (!is?.web || at.key) return cam;
  const off = c => Math.hypot(c.x + c.w / 2 - cam.x, c.y + c.h / 2 - cam.y), c = is.web.filter(c => c.x !== undefined).reduce((a, b) => !a || off(b) < off(a) ? b : a, null), k = cam.s / is.at.s;
  return c ? { x: c.rx + (cam.x - c.x) * k, y: c.ry + (cam.y - c.y) * k } : cam;
}
/** Lays out the current scene for the room there is now, then moves the screens and the camera together. */
function enter({ ms, keep } = {}) {
  if (at.mode === 'home') layHome(); else arrange(scene());
  const to = view(keep && !tracking() ? held() : undefined), time = calm() ? 0 : ms ?? flightTime(to);
  islands.forEach(is => { if (is.w || scene() === is) moveCards(is, time); });
  stage.classList.toggle('home', at.mode === 'home');
  return fly(to, time);
}

// --- labels: real text, placed over the canvas ------------------------------------------
const differs = c => c.kind === 'now' || c.kind === 'side' ? CHANGE[changes.get(c.wf)?.steps[c.step.id]] : null;
const trayLight = () => clamp(1 - islands.reduce((n, i) => n + i.on, 0), 0, 1);
const traced = c => !at.lit || !c.node || (B.paths[at.lit] ?? []).includes(c.node.id) ? 1 : .22;
function makeLabels() {
  labels = []; layer.replaceChildren(); gauge.replaceChildren(); wake();
  const add = (el, spot) => { layer.append(el); labels.push({ el, spot, on: null }); return el; };
  titles.clear();
  for (const [title] of [...BUNCH, ['Checked']]) {
    const el = h('div', { class: 'rule bunch' }, h('h2', {}, title), h('small', {}, '')); titles.set(title, el);
    add(el, () => { const t = home.titles.get(title), o = trayLight(); return !t || o < .02 ? null : { x: sx(t.x), y: sy(t.y), k: cam.s / home.s, w: t.w, o }; });
  }
  for (const is of islands) {
    if (is.w) addTray(is, add);
    for (const g of is.groups) addHead(is, g, add);
    for (const c of is.cards) addCard(is, c, add);
  }
}
function addTray(is, add) {
  const w = is.w; is.head = h('div', { class: 'head' });
  is.pic = h('span', { class: 'pic', 'aria-hidden': 'true' }); const el = is.place = h('button', { class: 'place', onclick: () => visit(is.id) }, is.pic, is.head);
  is.fill = () => {
    const i = improvement(is.id), n = troubles(w), stage = B.live ? 'check' : stageOf(w), out = stage === 'out', done = stage === 'ready' || stage === 'done', fixes = stage === 'ready' && !B.over ? chosen(w).length : 0, broken = failingSteps({ steps: w.all }).length > 0, bad = broken || !!B.reopened?.[w.id];
    const said = stage === 'working' ? doingNow(w) : stage === 'waiting' ? 'In line' : out ? 'Left out' : stage === 'done' ? ideasIn(w) ? `Done, ${plural(ideasIn(w), 'idea')}` : 'Done' : w.added ? `Added by you, ready to ${COPY ? 'copy' : 'send'}` : reworded(w) ? `You changed the steps, ready to ${COPY ? 'copy' : 'send'}` : done ? B.settledBefore?.includes(is.id) && !X.ok[is.id] ? 'Checked last time' : `${B.over ? 'Checked' : COPY ? 'Ready to copy' : 'Ready to send'}${fixes ? `, ${plural(fixes, 'fix', 'fixes')}` : ''}` : lineOf(w)?.back ? n ? `Back from your agent, ${plural(n, 'problem')} left` : restepped(w) ? 'Back from your agent with new steps' : 'Back from your agent' : n ? plural(n, 'problem') : broken ? 'A step did not work' : B.reopened?.[w.id] ? 'A bug may still be there' : 'No problems found';
    const tests = B.live ? testsOn(w.id) : null, to = w.all.filter(s => s.screenshot || s.missed || s.phone || s.captureOmitted).length;
    const built = i && i.status !== 'accepted' ? `, ${BUILT[i.status].toLowerCase()}` : '', line = tests ? testLine(tests) : B.live && !to ? 'Not recorded yet' : B.live?.stage === 3 && to < w.all.length ? `${to} of ${plural(w.all.length, 'step')} recorded` : recordingNow() && !n ? 'Recorded' : `${said}${built}`;
    const sev = stage === 'check' && !tests && n ? Layout.worst({ friction: [...w.all, ...w.found.filter(s => s.found === 'bug')].flatMap(s => s.friction) }) : stage === 'check' && !tests && bad ? 'high' : tests?.found.some(f => f.state === 'confirmed') ? 'high' : null;
    const sig = `${line}${done}${sev}`; if (is.sig === sig) return; is.sig = sig;
    is.head.replaceChildren(h('b', {}, w.title), h('span', { class: done && !out ? 'said ok' : 'meta' }, done && !out ? icon('right') : sev ? h('i', { class: `sev ${sev}`, 'aria-hidden': 'true' }) : null, h('span', {}, line)));
    el.setAttribute('aria-label', `${w.title}. ${line}.`); forget(is.head);
  };
  is.fill();
  add(el, () => { const o = trayLight() * (1 - is.on); if (o < .02 || !is.tray) return null; el.tabIndex = at.mode === 'home' ? 0 : -1; return { x: sx(is.seen.x), y: sy(is.seen.y), k: is.seen.w * cam.s / is.tray.px.w, w: is.tray.px.w, h: is.seen.h * is.tray.px.w / is.seen.w, o }; });
}
function addHead(is, g, add) {
  const p = is.w?.proposal, title = (text, ...more) => h('div', { class: 'rule' }, h('h2', {}, text), more);
  const el = g.kind === 'side' ? h('div', { class: 'branch', 'aria-hidden': 'true' }, g.title) : g.kind === 'gap' || g.kind === 'loose' ? h('div', { class: 'rule' }, g.title)
    : g.kind === 'now' && is.main ? title('What people do today', h('small', {}, plural(is.main, 'step')), is.main > 1 ? h('button', { class: 'text', onclick: () => play(is.id) }, icon('play'), 'Play') : null)
    : g.kind === 'found' ? title('What testing found', h('small', {}, `${g.cards.length}`))
    : g.kind === 'prop' ? h('div', { class: 'lead' }, title('A better way your agent suggests', shorter(is) ? h('small', {}, shorter(is)) : null), h('p', {}, p.rationale), p.tradeoffs.length ? h('p', { class: 't' }, `Trade-offs: ${dot(p.tradeoffs.join('. '))}`) : null) : null;
  if (!el) return;
  g.head = add(el, () => { const hd = is.at?.heads.get(g), o = is.on * is.show * (1 - is.near); return !hd || o < .02 ? null : { x: sx(hd.x), y: sy(hd.y), k: Math.min(1, cam.s / is.at.s), w: hd.w, o }; });
}
function addCard(is, c, add) {
  const alive = () => is.on * c.a * (1 - c.dim), near = () => focus() === c;
  if (c.kind !== 'gap') {
    const press = () => c.node ? at.key === c.key ? goMap() : goPage(c.key) : at.walking || at.key !== c.key ? goStep(c.key) : goRoute(c.wf);
    const hit = h('button', { class: 'hit', tabindex: -1, 'data-step': c.step && c.kind !== 'prop' ? c.step.id : null, 'data-board': c.kind === 'prop' ? 'proposed' : null, 'aria-label': c.node ? `Screen: ${dot(c.name)} ${c.told}` : describe(c), onclick: press, onfocus: () => { if (tabbed && c.step && at.key !== c.key) goStep(c.key); } });
    add(hit, () => {
      if (alive() < .5) { hit.tabIndex = -1; return is.on > .5 && c.a > .5 && c.live ? { x: 0, y: 0, w: 1, h: 1, o: 0, gone: true } : null; } hit.tabIndex = 0; return { x: sx(c.x), y: sy(c.y), w: c.w * cam.s, h: c.h * cam.s }; });
  }
  const then = c.kind === 'prop' ? c.step.next[0]?.label : c.then;
  c.foot = c.step ? h('div', { class: 'foot', 'aria-hidden': 'true' }, h('div', { class: 'cap' }, c.n ? h('span', { class: 'num' }, c.n) : null, h('span', { class: 't' }, c.step.label)), then ? h('div', { class: 'then' }, `Then ${then}`) : null, differs(c) ? h('div', { class: 'diff' }, differs(c)) : null,
    phoneFacts(c.step).map(t => h('div', { class: 'or wide' }, t)), checkFacts(c.step).map(([t, unmet]) => h('div', { class: unmet ? 'or wide fact' : 'or fact' }, t)),
    c.ors.map(t => h('div', { class: 'or' }, t)))
    : h('div', { class: `foot ${c.kind}`, 'aria-hidden': c.kind === 'page' ? 'true' : null }, h('b', {}, c.name), c.sub ? h('small', {}, c.sub) : null);
  add(c.foot, () => {
    const o = alive() * is.show * traced(c); if (o < .02 || !is.at) return null;
    const big = near(), v = big ? stepView(c) : is.at, cls = !c.step ? c.foot.className : big ? 'foot big' : is.at.cls; if (c.foot.className !== cls) c.foot.className = cls;
    const k = Math.min(1, cam.s / v.s), wide = big && narrow() ? room().w : 0;
    return { x: wide ? sx(c.x + c.w / 2) - wide * k / 2 : sx(big ? c.x : c.x - ((is.cell ?? CELL).w * (c.big ?? 1) - c.w) / 2), y: sy(c.y + c.h + rim(c)), k, w: wide || (big ? c.w * v.s : is.at.k * (c.big ?? 1)), o };
  });
  if (c.step && c.kind !== 'prop' && !pics.get(c.step.screenshot)?.mips.length) {
    const why = c.step.missed ?? 'No screenshot yet', brief = why.split('. ')[0], el = h('div', { class: 'blank', 'aria-hidden': 'true' }, brief);
    add(el, () => { const o = alive() * is.show, full = near() ? why : brief; if (o < .02) return null; if (el.textContent !== full) el.textContent = full; return { x: sx(c.x), y: sy(c.y), w: c.w * cam.s, h: c.h * cam.s, o }; });
  }
  if (c.step?.friction.length) addPins(is, c, add, alive, near);
}
const ROLE = { textbox: 'text field', searchbox: 'search field', combobox: 'dropdown', listbox: 'list', menuitem: 'menu item', tabpanel: 'tab', gridcell: 'cell', columnheader: 'column heading', img: 'picture', image: 'picture', alertdialog: 'dialog', text: '', generic: '' };
/** The words in a name made for code: "task.saveButton" is "task save button". */
const wordsIn = id => id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ').toLowerCase();
/** What a check looked for, as a person would say it: its words on the screen, or else what its name in the code says. */
function thing({ role, name, accessibilityIdentifier: id }, shown) {
  const kind = ROLE[role] ?? role ?? '', label = (name ?? shown)?.replaceAll('{unique}', '…').replace(/\*$/, '…');
  if (label) return `${kind ? `the ${kind} ` : ''}"${label}"`;
  const words = wordsIn(id ?? '');
  return `the ${[words, words.endsWith(kind) ? '' : kind].filter(Boolean).join(' ')}`;
}
/** An expected outcome in plain words. expectation() in walk.mjs says the same to an agent, with the names in the code. */
const expectation = ({ url, absent, on, value, ...what }, shown) => url !== undefined ? `the address ${absent ? 'no longer starts' : 'starts'} with ${url}` : `${thing(what, shown)} ${value !== undefined ? `holds "${value.replaceAll('{unique}', '…')}"` : absent ? 'is gone' : on === undefined ? 'shows' : on ? 'is on' : 'is off'}`;
/** What the walk checked after this step, with any outcome it did not see first. */
const checkFacts = s => s.wireframe || !s.checked ? [] : [].concat(s.expect ?? []).map((e, i) => [s.checked[i]?.passed ? `Checked: ${expectation(e, s.checked[i].name)}` : `Check failed: ${expectation(e, s.checked[i]?.name)}.${s.checked[i]?.saw ? ` ${s.checked[i].saw}` : ''}`, !s.checked[i]?.passed]).sort((a, b) => b[1] - a[1]);
/** What the phone showed that the picture alone may not make plain. */
const phoneFacts = s => device !== 'phone' || s.wireframe ? [] : [s.wide && `The page is ${s.wide} px wide, and this ${PHONES.length > 1 ? phoneNow().name : 'phone'} screen is ${phoneNow().width} px`, s.phoneFirst?.length && `Extra on a phone: ${s.phoneFirst.map(a => a.name || a.value || a.type).join(', then ')}`].filter(Boolean);
/** Every problem has a dot on the screen, which opens it in the list. */
function addPins(is, c, add, alive, near) {
  c.step.friction.forEach((f, i) => {
    const pin = h('button', { class: `pin ${f.severity}`, 'data-pin': c.step.id, tabindex: -1, 'aria-label': `Problem: ${f.problem}`, title: f.problem, onclick: () => openNote(c, i) });
    add(pin, () => {
      const o = alive();
      if (o < .02 || c.x === undefined || near() && at.walking && at.ring < .5) return null;
      const open = near() && at.note === i; pin.classList.toggle('open', open); pin.setAttribute('aria-expanded', String(open)); pin.tabIndex = 0;
      return { ...pinSpots(c, 22)[i], o };
    });
  });
}
/** Pins sit on the control they are about. Ones that would touch move apart. */
function pinSpots(c, size) {
  const x0 = sx(c.x), y0 = sy(c.y), w = c.w * cam.s, ht = c.h * cam.s, r = size / 2, put = [];
  c.step.friction.forEach(f => {
    const b = f.box, [u, v] = b ? b.length > 2 ? [b[0] + b[2], b[1]] : b : [.95, .06];
    const left = x0 + r, right = Math.max(left, x0 + w - r), top = y0 + r, low = Math.max(top, y0 + ht - r);
    let x = clamp(x0 + u * w, left, right), y = clamp(y0 + v * ht, top, low);
    const free = (a, b) => !put.some(p => Math.hypot(p.x - a, p.y - b) < size + 3);
    if (!free(x, y)) {
      // The nearest free spot: along the same line if there is one, otherwise above or below it.
      let best = null, far = Infinity;
      for (let dy = 0; dy <= low - top; dy += 4) for (const b of dy ? [y - dy, y + dy] : [y]) {
        if (b < top || b > low || dy * 2 >= far) continue;
        for (let a = left; a <= right; a += 3) { const d = Math.abs(a - x) + dy * 2 + (a > x ? 1 : 0); if (d < far && free(a, b)) { far = d; best = [a, b]; } }
      }
      if (best) [x, y] = best; else while (!free(x, y) && x < x0 + w + size * 9) x += 3;
    }
    put.push({ x, y });
  });
  return put;
}

const hand = h('div', { class: 'hand', 'aria-hidden': 'true' }, h('span', { class: 'say' })), tapping = h('div', { class: 'ripple', 'data-tap': true });
function placeHand() {
  const p = at.pointer; if (!p) { hand.remove(); tapping.remove(); return; }
  if (!hand.isConnected) stage.append(hand);
  hand.style.transform = `translate(${sx(p.x)}px,${sy(p.y)}px) scale(${p.tap !== undefined && p.tap < .35 ? .86 : 1})`; hand.style.opacity = p.o; if (hand.firstChild.textContent !== (p.say ?? '')) hand.firstChild.textContent = p.say ?? '';
  hand.classList.toggle('left', sx(p.x) > W - 250);
  if (p.tap === undefined) return tapping.remove();
  if (!tapping.isConnected) stage.append(tapping);
  tapping.style.left = `${sx(p.x)}px`; tapping.style.top = `${sy(p.y)}px`; tapping.style.scale = .3 + p.tap; tapping.style.opacity = 1 - p.tap * .8;
}
function placeLabels() {
  placeHand();
  for (const l of labels) {
    const p = l.spot(), see = !!p && (p.gone || p.x < W + 60 && p.y < H + 60 && p.x + (p.w ?? 400) * (p.k ?? 1) > -60 && p.y + (p.h ?? 600) > -60), st = l.el.style;
    if (see !== l.on) { l.on = see; st.display = see ? '' : 'none'; }
    if (!see) continue;
    st.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)${(p.k ?? 1) !== 1 ? ` scale(${p.k.toFixed(4)})` : ''}`;
    if (p.w !== undefined && Math.abs(p.w - (l.w ?? -9)) > .3) { st.width = `${p.w}px`; l.w = p.w; }
    if (p.h !== undefined && Math.abs(p.h - (l.h ?? -9)) > .3) { st.height = `${p.h}px`; l.h = p.h; }
    const o = (p.o ?? 1).toFixed(2); if (o !== l.o) { st.opacity = l.o = o; }
    st.pointerEvents = p.gone ? 'none' : '';
  }
}

// --- drawing --------------------------------------------------------------------------
const INK = ['card', 'pane', 'edge', 'wire', 'accent', 'sketch', 'sketch-ink', 'sketch-line', 'sketch-fill', 'new', 'empty', 'shade', 'low', 'medium', 'high', 'critical', 'flag'];
function palette() { const s = getComputedStyle(root); for (const k of INK) C[k] = s.getPropertyValue(`--${k}`).trim(); sprites.clear(); wake(); }
const inView = (r, m = 700) => sx(r.x + r.w + m) > 0 && sx(r.x - m) < W && sy(r.y + r.h + m) > 0 && sy(r.y - m) < H;
const path = (r, rad) => { ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, rad); };
// A soft shape is blurred once, then reused, so shadows and glows cost almost nothing while moving.
const sprites = new Map();
function soft(c, blur, color, grow = 0, dy = 0) {
  grow += rim(c);
  const key = `${c.w | 0},${c.h | 0},${blur},${color},${grow}`, r = handheld() ? roundOf(c.w, c.h) : 30, q = 8, m = blur * 2 + grow;
  if (!sprites.has(key)) {
    const s = document.createElement('canvas'), g = s.getContext('2d'); s.width = Math.ceil((c.w + m * 2) / q); s.height = Math.ceil((c.h + m * 2) / q);
    g.shadowColor = color; g.shadowBlur = blur * 2 / q; g.shadowOffsetX = 4000; g.fillStyle = '#000'; g.beginPath(); g.roundRect((m - grow) / q - 4000, (m - grow) / q, (c.w + grow * 2) / q, (c.h + grow * 2) / q, (r + grow) / q); g.fill();
    sprites.set(key, s);
  }
  ctx.drawImage(sprites.get(key), c.x - m, c.y - m + dy, c.w + m * 2, c.h + m * 2);
}
function picture(src, c) {
  const p = pics.get(src); if (!p?.mips.length) { path(c, handheld() ? roundOf(c.w, c.h) : 24); ctx.fillStyle = C.empty; ctx.fill(); return; }
  const need = c.w * cam.s * dpr; let m = p.mips[0]; for (const q of p.mips) if (q.width >= need) m = q;
  ctx.drawImage(m, c.x, c.y, c.w, c.h);
}
/** The phone around a screen, and the Dynamic Island, which simulator pictures leave out. */
function phoneAround(c, src) {
  const b = rim(c), r = roundOf(c.w, c.h), out = { x: c.x - b, y: c.y - b, w: c.w + b * 2, h: c.h + b * 2 }, u = c.w / 402;
  ctx.fillStyle = '#1c1c1e'; path(out, r + b); ctx.roundRect(c.x, c.y, c.w, c.h, r); ctx.fill('evenodd');
  if (hasIsland(pics.get(src)?.w)) { ctx.fillStyle = '#000'; path({ x: c.x + 138 * u, y: c.y + 14 * u, w: 126 * u, h: 37 * u }, 18.5 * u); ctx.fill(); }
  path(out, r + b);
}
function sketch(c) {
  const f = c.step.wireframe, pad = c.w * .07, u = c.w / 1024;
  path(c, handheld() ? roundOf(c.w, c.h) : 24); ctx.fillStyle = C.sketch; ctx.fill(); ctx.strokeStyle = C['sketch-line']; ctx.lineWidth = Math.max(3, 1 / cam.s); ctx.stroke();
  ctx.textBaseline = 'middle'; const font = (n, w) => `${w} ${n * Math.max(u, .6)}px -apple-system, "SF Pro Display", "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = C['sketch-ink']; ctx.font = font(52, 650); ctx.fillText(f?.title ?? c.step.label, c.x + pad, c.y + 92 * Math.max(u, .6), c.w - pad * 2 - 160 * u);
  ctx.font = font(34, 500); ctx.textAlign = 'right'; ctx.fillText('Sketch', c.x + c.w - pad, c.y + 92 * Math.max(u, .6), 130 * Math.max(u, .6)); ctx.textAlign = 'left';
  const els = f?.elements ?? [], step = Math.min(150, (c.h - 190) / Math.max(1, els.length)); ctx.font = font(38, 500);
  els.forEach((e, i) => {
    const r = { x: c.x + pad, y: c.y + 165 + i * step, w: c.w - pad * 2, h: step - 30 }, mid = r.y + r.h / 2;
    if (e.type === 'button') { r.w = Math.min(r.w, ctx.measureText(e.label).width + 96); path(r, r.h / 2); ctx.fillStyle = e.changed ? C.new : C['sketch-ink']; ctx.fill(); ctx.fillStyle = C.sketch; ctx.fillText(e.label, r.x + 48, mid, r.w - 96); }
    else if (e.type === 'list') { ctx.fillStyle = C['sketch-ink']; ctx.fillText(e.label, r.x, mid, r.w); ctx.fillStyle = C['sketch-line']; ctx.fillRect(r.x, r.y + r.h + 12, r.w, 3); }
    else { path(r, 22); ctx.fillStyle = C['sketch-fill']; ctx.fill(); if (e.changed) { ctx.strokeStyle = C.new; ctx.lineWidth = 5; ctx.stroke(); } ctx.fillStyle = C['sketch-ink']; ctx.fillText(e.label, r.x + 34, mid, r.w - 60); }
  });
}
// How far the warm light spreads, and how strong it is, by severity.
const GLOW = { low: [40, 4, .55], medium: [44, 8, .6], high: [50, 12, .75], critical: [58, 18, .95] };
function drawIsland(is, base) {
  if (base < .01) return;
  const shade = is.ghost * .62, list = is.cards.filter(c => c.kind !== 'gap' && c.x !== undefined && inView(c, 300)).map(c => [c, base * c.a * (1 - c.dim) * (1 - shade) * traced(c)]).filter(([, a]) => a > .01), text = is.on * is.show * (1 - is.near);
  if (text > .01 && is.at) {
    ctx.globalAlpha = text; ctx.fillStyle = C.pane; for (const p of is.at.panes) { path(p, 20 / is.at.s); ctx.fill(); }
    ctx.strokeStyle = C.wire; ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = 1.8 / is.at.s;
    for (const [a, b] of is.at.arrows) {
      const px = 1 / is.at.s, x0 = a.x + a.w + rim(a) + 10 * px, x1 = b.x - rim(b) - 10 * px, y = a.y + a.h / 2, r = 5 * px; ctx.globalAlpha = text * Math.min(a.a, b.a);
      ctx.beginPath(); if (x1 - x0 > 12 * px) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); } ctx.moveTo(x1 - r, y - r); ctx.lineTo(x1, y); ctx.lineTo(x1 - r, y + r); ctx.stroke();
    }
  }
  if (is.web && is.at) ties(is, base * (1 - is.near));
  for (const [c, a] of list) { const g = c.kind !== 'prop' && GLOW[c.worst]; if (g) { ctx.globalAlpha = a * g[2] * clamp(1.15 - cam.s * .9, .4, 1); soft(c, g[0], C[c.worst], g[1]); } }
  for (const [c, a] of list) {
    ctx.globalAlpha = a; soft(c, 22, C.shade, 0, 14);
    if (c.kind === 'prop') { sketch(c); if (handheld()) phoneAround(c); continue; }
    const src = c.node ? pageShot(c.node) : c.step.screenshot; picture(src, c); path(c, roundOf(c.w, c.h));
    if (sweeping() && (c.node || !pics.get(c.step.screenshot)?.mips.length)) sweep(c);
    if (handheld()) phoneAround(c, src);
    const hot = c.key === newest(); ctx.strokeStyle = hot ? C.accent : c.worst ? C[c.worst] : C.edge; ctx.lineWidth = (hot ? 3 : c.worst ? 2 : 1) / cam.s; ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
/** Arrows from each screen to the ones it led to. A new one draws itself in, from the screen that was already there. */
function ties(is, base) {
  const px = 1 / is.at.s, r = 5 * px, side = c => (is.cell.w * (c.big ?? 1) - c.w) / 2;
  ctx.strokeStyle = C.wire; ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = 2 * px;
  for (const b of is.web) {
    const a = is.web[b.parent], alpha = a ? base * Math.min(a.a, traced(a), traced(b)) * (b.tie < 1 ? 1 : b.a) : 0; if (alpha < .01 || !b.tie || a.x === undefined || b.x === undefined) continue;
    // Turns happen only between the columns, so an arrow never crosses a screen or its words.
    const x0 = a.x + a.w + rim(a) + 8 * px, y0 = a.y + a.h / 2, x1 = b.x - rim(b) - 9 * px, y1 = b.y + b.h / 2, g0 = x0 + side(a), g1 = x1 - side(b), m = (g0 + g1) / 2, len = Math.hypot(x1 - x0, y1 - y0) * 1.3 + 1;
    ctx.globalAlpha = alpha; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(g0, y0);
    // Side by side, each arrow curves its own way. In a map too long for the window they share one line down, or they would run into a thick bundle.
    if (is.at.fits) ctx.bezierCurveTo(m, y0, m, y1, g1, y1); else { const turn = Math.min(12 * px, Math.abs(y1 - y0) / 2, (g1 - g0) / 2); ctx.arcTo(m, y0, m, y1, turn); ctx.arcTo(m, y1, x1, y1, turn); }
    ctx.lineTo(x1, y1);
    if (b.tie < 1) ctx.setLineDash([len * smooth(b.tie), len * 2]); ctx.stroke(); ctx.setLineDash([]);
    if (b.tie > .85) { ctx.beginPath(); ctx.moveTo(x1 - r, y1 - r); ctx.lineTo(x1, y1); ctx.lineTo(x1 - r, y1 + r); ctx.stroke(); }
  }
}
/** Slow light over a screen while the agent works on something the page cannot see. The path to fill is already set. */
function sweep(c) {
  const u = (performance.now() / 3600 - (c.x + c.y * .4) / 9000) % 1, x = c.x + ((u + 1) % 1 * 2.4 - .7) * c.w, g = ctx.createLinearGradient(x - c.w * .3, c.y, x + c.w * .3, c.y + c.h * .25);
  for (const [at, k] of [[0, 0], [.5, 1], [1, 0]]) g.addColorStop(at, `rgba(255,255,255,${k * (root.dataset.theme === 'dark' ? .16 : .55)})`);
  ctx.fillStyle = g; ctx.fill();
}
function drawTray(is, a) {
  if (a < .01 || !is.seen || !inView(is.seen)) return;
  const { tray, seen, small } = is, u = seen.w / tray.w / home.s, r = (small ? 14 : 20) * u, pw = tray.px.pic.w * u, ph = tray.px.pic.h * u;
  path(seen, r); ctx.globalAlpha = a; ctx.fillStyle = C.card; ctx.fill();
  drawCover(is, a, { x: seen.x, y: seen.y, w: pw, h: small ? seen.h : ph }, r, u); path(seen, r);
  ctx.globalAlpha = a; ctx.strokeStyle = C.edge; ctx.lineWidth = 1 / cam.s; ctx.stroke();
  const lit = cards.get(newest())?.is === is ? 1 : is.lit;
  if (lit > 0) { ctx.globalAlpha = a * Math.min(1, lit * 2); ctx.strokeStyle = C.accent; ctx.lineWidth = 3 / cam.s; ctx.stroke(); } ctx.globalAlpha = 1;
}
/** The picture on a tile, cut to the tile's own corners. A page shows its top. */
function drawCover(is, a, box, r, u) {
  const c = coverOf(is); if (!c) return;
  const src = c.step.screenshot, ratio = c.w / c.h, has = !!pics.get(src)?.mips.length;
  ctx.save(); path(is.seen, r); ctx.clip(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
  ctx.globalAlpha = a * (1 - is.ghost * .5);
  if (!handheld()) {
    ctx.fillStyle = C.empty; ctx.fillRect(box.x, box.y, box.w, box.h);
    const k = Math.max(box.w / c.w, box.h / c.h), at = { x: box.x, y: box.y, w: c.w * k, h: c.w * k / ratio };
    if (has) picture(src, at); if (sweeping() && !has) { ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); sweep(at); }
  } else {
    // Beside the words there is only room for the top of a phone's page.
    const { w } = is.small ? { w: 0 } : coverSize(is.tray.px.w), k = is.small ? box.w : w * u * (c.w / CELL.w), h = k / ratio, at = { x: box.x + (box.w - k) / 2, y: is.small ? box.y : box.y + (box.h - h) / 2, w: k, h };
    ctx.save(); if (!is.small) { path(at, roundOf(at.w, at.h)); ctx.clip(); } picture(src, at); ctx.restore(); if (!is.small) phoneAround(at, src);
  }
  ctx.restore();
}
// The rest of the screen dims, and a clean outline draws itself around the control the open comment is about.
function spotlight(c, u) {
  const rad = roundOf(c.w, c.h), p = 10, b = c.step.friction[at.note]?.box, size = b?.length > 2 ? b : b && [b[0] - .1, b[1] - .05, .2, .1];
  ctx.save(); path(c, rad); ctx.clip();
  const m = size ? { x: c.x + size[0] * c.w - p, y: c.y + size[1] * c.h - p, w: size[2] * c.w + p * 2, h: size[3] * c.h + p * 2 } : { x: c.x + 3, y: c.y + 3, w: c.w - 6, h: c.h - 6 }, r = Math.min(size ? 16 : rad, m.w / 2, m.h / 2);
  if (size) { ctx.beginPath(); ctx.rect(c.x, c.y, c.w, c.h); ctx.roundRect(m.x, m.y, m.w, m.h, r); ctx.fillStyle = `rgba(0,0,0,${.2 * u})`; ctx.fill('evenodd'); }
  const len = 2 * (m.w + m.h) - 8 * r + 2 * Math.PI * r; path(m, r); ctx.lineCap = 'round'; if (u < 1) ctx.setLineDash([len * u, len]); ctx.strokeStyle = C.flag; ctx.lineWidth = 3 / cam.s; ctx.stroke(); ctx.setLineDash([]); ctx.restore();
}
function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, W, H); // the page's own background shows through
  ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * (W / 2 - cam.x * cam.s), dpr * (H / 2 - cam.y * cam.s)); ctx.imageSmoothingQuality = 'high';
  const light = trayLight();
  for (const is of islands) if (is.w) drawTray(is, light * (1 - is.on));
  for (const is of [...islands].sort((a, b) => a.on - b.on)) drawIsland(is, is.w ? 1 : is.on);
  const c = focus(); if (c?.step?.friction.length && c.kind !== 'prop' && at.ring > 0 && c.dim < .5) spotlight(c, at.ring);
}
const smooth = u => u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
let prev = 0;
function tick(t) {
  requestAnimationFrame(tick);
  const dt = Math.min(50, Math.max(0, t - prev)); prev = t;
  if (flight) { const f = flight, u = clamp((t - f.t0) / f.ms, 0, 1); Object.assign(cam, f.path.f(smooth(u))); dirty = true; if (u >= 1) { flight = null; f.done(true); } }
  if (glide) { cam.x -= glide.x * dt / cam.s; cam.y -= glide.y * dt / cam.s; const k = Math.pow(.994, dt); glide.x *= k; glide.y *= k; leash(); dirty = true; if (Math.hypot(glide.x, glide.y) < .02) { glide = null; landed(); } }
  const ease = calm() ? 1 : 1 - Math.pow(.991, dt), near = (o, k, v) => { if (o[k] === v) return; o[k] = Math.abs(v - o[k]) < .01 ? v : o[k] + (v - o[k]) * ease; dirty = true; };
  const open = scene(), close = focus();
  for (const is of islands) {
    const here = is === open;
    near(is, 'on', here ? 1 : 0); near(is, 'ghost', is.w && stageOf(is.w) === 'out' ? 1 : 0); near(is, 'near', here && close ? 1 : 0);
    if (t >= is.until - 140 || calm()) near(is, 'show', here ? 1 : 0);
    if (is.lit > 0) { is.lit = calm() ? 0 : Math.max(0, is.lit - dt / 3000); dirty = true; }
    if (is.slide) { const { from, t0, ms } = is.slide, u = clamp((t - t0) / ms, 0, 1), e = smooth(u); is.seen = Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, lerp(from[k], is.tray[k], e)])); if (u >= 1) is.slide = null; dirty = true; }
    for (const c of is.cards) {
      if (c.move) { const u = clamp((t - c.move.t0) / c.move.ms, 0, 1), e = smooth(u); c.x = lerp(c.move.from[0], c.move.to[0], e); c.y = lerp(c.move.from[1], c.move.to[1], e); if (u >= 1) c.move = null; dirty = true; }
      if (c.tie < 1 && here && !c.move) { c.tie = calm() ? 1 : Math.min(1, c.tie + dt / 600); dirty = true; }
      near(c, 'a', here && c.live ? 1 : 0); near(c, 'dim', here && close && close !== c ? 1 : 0);
    }
  }
  if (!at.walking && at.ring < 1) near(at, 'ring', 1);
  if (sweeping()) dirty = true;
  if (!dirty) return; dirty = false;
  placeLabels(); draw();
}

// --- hands ----------------------------------------------------------------------------
// A gesture always ends on a tidy view: every workflow, one workflow, or one screen.
const fingers = new Map(); let moved = false, glide = null, vel = { x: 0, y: 0 }, lastT = 0, quiet = 0, tabbed = false;
const here = () => at.mode === 'home' ? home : scene().at;
function leash() { const r = rest({ s: cam.s, box: here().box }, cam), m = 70 / cam.s; cam.x = clamp(cam.x, r.x - m, r.x + m); cam.y = clamp(cam.y, r.y - m, r.y + m); }
function zoomAt(px, py, k) {
  const s = clamp(cam.s * k, here().s * .6, 2), wx = (px - W / 2) / cam.s + cam.x, wy = (py - H / 2) / cam.s + cam.y;
  cam.s = s; cam.x = wx - (px - W / 2) / s; cam.y = wy - (py - H / 2) / s; leash(); wake();
}
function grab() { if (at.walking) { hush(); at.mode = 'step'; renderDock(); } stop(); glide = null; clearTimeout(quiet); }
function landed() {
  clearTimeout(quiet); quiet = setTimeout(() => {
    if (page || fingers.size) return;
    const r = room(), cx = cam.x + (r.x + r.w / 2 - W / 2) / cam.s, cy = cam.y + (r.y + r.h / 2 - H / 2) / cam.s, away = b => Math.hypot(Math.max(b.x - cx, 0, cx - b.x - b.w), Math.max(b.y - cy, 0, cy - b.y - b.h));
    const nearest = (list, of) => list.reduce((a, b) => !a || away(of(b)) < away(of(a)) ? b : a, null), c = focus(), zoom = cam.s / here().s;
    if (at.mode === 'home') { const is = zoom > 1.25 && nearest(islands.filter(i => i.tray), i => i.tray); if (is) return goRoute(is.id); strayed(rest(home, cam)); return fly(rest(home, cam), 260); }
    if (c) { const v = stepView(c), z = cam.s / v.s; if (z < .8) return c.node ? goMap() : goRoute(c.wf); if (z > 1.05) return; const o = nearest(c.is.cards.filter(o => o.live && o.kind !== 'gap'), o => o); return o.node ? goPage(o.key) : goStep(o.key); }
    if (zoom < .8) return goHome();
    if (zoom > 1.3) { const o = nearest(scene().cards.filter(o => o.live && o.kind !== 'gap'), o => o); return o.node ? goPage(o.key) : goStep(o.key); }
    strayed(rest(here(), cam)); fly(rest(here(), cam), 260);
  }, 140);
}
stage.addEventListener('pointerdown', e => { if (e.button > 1 || false) return; tabbed = false; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }); if (fingers.size === 1) moved = false; vel = { x: 0, y: 0 }; glide = null; lastT = e.timeStamp; });
addEventListener('pointermove', e => {
  const f = fingers.get(e.pointerId); if (!f) return;
  if (!moved && Math.hypot(e.clientX - f.x0, e.clientY - f.y0) < 6) return;
  if (!moved) { moved = true; grab(); stage.classList.add('drag'); }
  const before = [...fingers.values()].map(p => ({ ...p })), dx = e.clientX - f.x, dy = e.clientY - f.y; f.x = e.clientX; f.y = e.clientY;
  if (fingers.size === 1) { cam.x -= dx / cam.s; cam.y -= dy / cam.s; const dt = Math.max(1, e.timeStamp - lastT); vel = { x: lerp(vel.x, dx / dt, .5), y: lerp(vel.y, dy / dt, .5) }; lastT = e.timeStamp; leash(); wake(); }
  else if (fingers.size === 2) { const a = [...fingers.values()], d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y); cam.x -= dx / 2 / cam.s; cam.y -= dy / 2 / cam.s; zoomAt((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2, d(...a) / (d(...before) || 1)); }
});
const lift = e => {
  if (!fingers.delete(e.pointerId) || fingers.size) return; stage.classList.remove('drag'); if (!moved) return;
  const c = focus(), flick = Math.hypot(vel.x, vel.y);
  if (c && flick > .25) { const lane = c.is.cards.filter(o => o.kind === c.kind && o.live), v = Math.abs(vel.x) > Math.abs(vel.y) ? vel.x : vel.y, n = lane[lane.indexOf(c) + (v < 0 ? 1 : -1)] ?? c; return n.node ? goPage(n.key) : goStep(n.key); }
  if (!calm() && e.timeStamp - lastT < 60 && flick > .1) glide = vel; else landed();
};
addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
stage.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; return; } if ([stage, cv, layer].includes(e.target) && !skipWalk() && !at.done) up(); }, true);
stage.addEventListener('wheel', e => {
  e.preventDefault(); grab();
  const k = e.deltaMode === 1 ? 33 : 1;
  if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(-clamp(e.deltaY * k, -60, 60) * .011)); else { cam.x += e.deltaX * k / cam.s; cam.y += e.deltaY * k / cam.s; leash(); wake(); }
  landed();
}, { passive: false });
let pinch0 = 1;
stage.addEventListener('gesturestart', e => { e.preventDefault(); pinch0 = 1; grab(); }); stage.addEventListener('gesturechange', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.scale / pinch0); pinch0 = e.scale; landed(); });

// --- the window ------------------------------------------------------------------------
function measure() { W = innerWidth; H = innerHeight; dpr = Math.min(2, devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; wake(); }
let sizing = 0;
// Laid out again for every new size, so dragging the window gives the same result as opening it that way.
addEventListener('resize', () => { sizing ||= requestAnimationFrame(() => {
  sizing = 0; const was = narrow(); measure(); stop(); glide = null;
  if (at.walking) { hush(); at.mode = 'route'; at.key = null; renderDock(); }
  // Drawing the panel again would steal the cursor from someone who is typing.
  renderTop(); if (document.activeElement?.matches('#panel textarea')) { sizeDock(); sizePanel(); } else { renderDock(); if (was !== narrow()) renderDock(); }
  if (page && was !== narrow()) renderPage(); // some of it is there only in a small window
  layHome(); const open = scene(); if (open) arrange(open); islands.forEach(is => moveCards(is, 0)); Object.assign(cam, view());
}); });
