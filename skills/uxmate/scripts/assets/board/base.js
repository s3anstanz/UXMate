// The board's data, small helpers, and pictures. Shared helpers (editSteps, isTested, isSettled) come from the server.
const $ = s => document.querySelector(s), root = document.documentElement;
const token = new URLSearchParams(location.search).get('t');
// Inside a report there is no server: the data and pictures come with the page.
const COPY = JSON.parse($('#copy')?.textContent ?? 'null');
const link = path => COPY ? COPY.shots[path] ?? 'data:,' : `/${path.split('/').map(encodeURIComponent).join('/')}?t=${encodeURIComponent(token)}`;
const B = COPY?.data ?? await fetch(link('data')).then(async r => r.ok ? r.json() : Promise.reject(new Error(await r.text()))).catch(e => {
  $('#stage').append(Object.assign(document.createElement('p'), { className: 'broken', textContent: `The board could not load. ${e.message}` }));
  throw e;
});
const still = matchMedia('(prefers-reduced-motion: reduce)');
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dot = s => /[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`;

// Everything from the audited app goes in as text, never as HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
const ICON = {
  right: 'M4 12.5l5.2 5.2L20 6.5', bad_ux: 'M12 3.5L22 20.5H2L12 3.5M12 10v4.5M12 17.4v.1', not_real: 'M12 3a9 9 0 0 1 4.5 1.2M20 8a9 9 0 0 1 .7 5.5M18 18.600a9 9 0 0 1-5 2.300M8 20a9 9 0 0 1-4-4M3.200 11a9 9 0 0 1 2.800-5.600M9.500 9.500l5 5M14.500 9.500l-5 5',
  desktop: 'M3 5h18v11H3zM9 20h6M12 16v4', phone: 'M8 3h8a1.500 1.500 0 0 1 1.500 1.500v15a1.500 1.500 0 0 1-1.500 1.500H8a1.500 1.500 0 0 1-1.500-1.500v-15A1.500 1.500 0 0 1 8 3M11 18h2',
  home: 'M3 8V4h5M21 8V4h-5M3 16v4h5M21 16v4h-5M9 10h6v4H9z', theme: 'M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18', down: 'M6 9.500l6 6 6-6', prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', play: 'M7 4.500l12 7.500-12 7.500z', pause: 'M8 5v14M16 5v14', undo: 'M8 4L3.500 8.500 8 13M4 8.500h10a5.500 5.500 0 0 1 0 11H8',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('class', 'i'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[name]); s.append(p); return s;
}
const key = k => h('kbd', { 'aria-hidden': 'true' }, k);

// --- state ----------------------------------------------------------------
// What the person has done so far: kept in this browser until it is sent.
let store, drafts;
const X = {};
/** The version of a workflow that an answer is about, and the round. Sending it from any browser ends the answers from before. */
const versionOf = id => [B.hashes?.[id], B.line?.find(i => i.id === id)?.sentAt].join();
/** When the answers were given. A save that arrives late then does not count as newer than what came after it. */
let savedAt;
/** Picks up the answers for the version of the workflows on screen. */
const noTidy = () => ({ keep: [], answers: {}, note: '' });
function recall() {
  store = `uxmate-${B.project}-${B.run}`;
  savedAt = B.draft?.savedAt;
  Object.assign(X, { decisions: {}, edits: {}, added: [], drafts: {}, accurate: {}, comments: {}, picks: {}, ways: {}, ok: {}, open: {}, hashes: {}, tidy: noTidy(), ...B.draft?.state });
  // While the audit is still running, only what was already decided shows. Answers come at the review.
  // The copy in this browser wins only while it is newer than the one in the project folder, which another browser may have saved.
  if (!B.live) try { const { savedAt: when = '', ...mine } = JSON.parse(localStorage.getItem(store)) ?? {}; if (!B.draft || when >= B.draft.savedAt) { Object.assign(X, mine); savedAt = when || savedAt; } } catch {}
  // An answer holds only for the version it was given on. Notes stay, as long as what they are about is still there.
  for (const id of new Set([...Object.keys(X.decisions), ...Object.keys(X.edits), ...Object.keys(X.ok), ...Object.keys(X.open), ...Object.keys(X.hashes)])) if (!X.added.some(a => a.id === id) && X.hashes[id] !== versionOf(id)) dropAnswers(id, true);
  // One that was added here may have been sent from another browser.
  X.added = X.added.filter(a => !B.line?.some(i => (i.added ?? i.before?.added)?.id === a.id));
  drafts = X.drafts;
}
/** Records the answer to a workflow, or takes it away. */
function decide(id, answer) { if (answer) { X.decisions[id] = answer; delete X.open[id]; } else { delete X.decisions[id]; X.open[id] = true; } }
/** Drops the answers on a workflow. `keep` leaves the notes that still have a place. */
function dropAnswers(id, keep) {
  for (const all of [X.decisions, X.edits, X.ways, X.ok, X.open, X.hashes]) delete all[id];
  const w = keep && B.workflows.find(w => w.id === id), there = spot => { const [, sid, ...rest] = spot.split('/'), s = w && [...w.steps, ...(B.testing?.[id]?.found ?? []).map(foundStep)].find(s => s.id === sid); return !!w && (!sid || !!s && (!rest.length || s.friction.some(f => f.problem === rest.join('/')))); };
  for (const all of [X.picks, X.comments, X.drafts]) for (const spot of Object.keys(all)) if ((spot === id || spot.startsWith(`${id}/`)) && (all === X.picks || !there(spot))) delete all[spot];
}
recall();
const save = () => { X.hashes = Object.fromEntries(Object.keys(B.hashes ?? {}).map(id => [id, versionOf(id)])); savedAt = new Date().toISOString(); try { localStorage.setItem(store, JSON.stringify({ ...X, savedAt })); } catch {} saveSoon(); };
// Desktop or phone: which size of screen the whole board is showing. On a phone, "model" says which phone.
let hasPhone, PHONES;
/** Which sizes of screen there are pictures for. */
const readSizes = () => {
  root.toggleAttribute('data-ios', !!B.ios);
  hasPhone = B.workflows.some(w => w.steps.some(s => s.phone)) || !!B.map?.nodes.some(n => n.phone);
  // The main phone always; other phones only once a walk or crawl has recorded them.
  PHONES = (B.phones?.length ? B.phones : [B.phone]).filter((p, i) => !i || B.workflows.some(w => w.steps.some(s => tookAny(s, p.id))) || !!B.map?.nodes.some(n => tookAny(n, p.id)));
};
const tookAny = (s, id) => s.phone?.device === id || !!s.otherPhones?.[id];
readSizes();
let device = 'desktop', model = PHONES[0]?.id;
// With no desktop pictures of any workflow, the desktop view would be blank.
const phoneOnly = () => B.workflows.some(w => w.steps.some(s => s.phone?.screenshot)) && !B.workflows.some(w => w.steps.some(s => s.screenshot));
try { if (phoneOnly()) device = 'phone'; if (hasPhone && localStorage.getItem('uxmate-device') === 'phone') device = 'phone'; const m = localStorage.getItem('uxmate-phone'); if (PHONES.some(p => p.id === m)) model = m; } catch {}
root.dataset.device = device;
const phoneNow = () => PHONES.find(p => p.id === model) ?? B.phone;
/** Whether the screens on show belong inside a phone: an iPhone app, or a web app at phone size. */
const handheld = () => !!B.ios || device === 'phone';
/** A phone as it is drawn, in points: "tall" with its whole face, "chin" for the space above and below the screen of one with a Home button, and "top" from the screen's edge down to the page. The status bar and the browser's bars take the rest of the screen, mostly below. */
function handset(p = phoneNow()) { const screen = p.screen ?? p.height, chin = p.screen < 700 ? 100 : 0; return { screen, chin, tall: screen + chin * 2, top: Math.max(0, screen - p.height) * .35 }; }
/** A place on a page, as a place on the phone around it. */
function onHandset(box) { if (!box || B.ios) return box; const { tall, chin, top } = handset(), page = phoneNow().height / tall, [x, y, ...size] = box; return [x, (chin + top) / tall + y * page, ...size.map((n, i) => i ? n * page : n)]; }
/** What one phone recorded for a step or page. "phone" names the phone that took it; older runs did not, so theirs was the main phone. */
const onPhone = (s, id = model) => (s.phone?.device ?? PHONES[0]?.id) === id ? s.phone : s.otherPhones?.[id];
/** The phones a step's page runs off the side of. */
const tooWideOn = s => PHONES.filter(p => onPhone(s, p.id)?.wide);
/** A step as it looks at the current size. Problems that only the other size has are left out. */
function seen(s) {
  if (!hasPhone) return s;
  const friction = s.friction.filter(f => !f.only || f.only === device); if (device === 'desktop') return { ...s, friction };
  const p = onPhone(s), main = !!p && p === s.phone, box = (f, i) => main ? f.phoneBox : p?.boxes?.[i] ?? undefined;
  return { ...s, screenshot: p?.screenshot, url: p?.url, ms: p?.ms, missed: p ? p.missed : `No ${PHONES.length > 1 ? phoneNow().name : 'phone'} screenshot yet`, wide: p?.wide, checked: p?.checked, friction: friction.map(f => ({ ...f, box: onHandset(box(f, s.friction.indexOf(f))) })), ...(s.action ? { action: { ...s.action, box: onHandset(main ? s.action.phoneBox : p?.actionBox) } } : {}) };
}
const lineOf = w => B.line?.find(i => i.id === w.id);
/** The workflow's place with the agent, while the agent has it or will get to it. */
const sentOf = w => { const i = lineOf(w); return i && i.state !== 'done' ? i : null; };
const WORST = ['critical', 'high', 'medium', 'low'];
/** What testers confirmed or suggest on a workflow, as steps with one problem each. While the agent tests it again, the old ones are out of date. */
function foundIn(w) {
  if (B.live || sentOf(w)?.assigned) return [];
  // A bug that only one tester saw counts once the workflow is back, because then no other agent could repeat it.
  const back = lineOf(w)?.state === 'done';
  return (B.testing?.[w.id]?.found ?? []).filter(f => ['confirmed', 'ux', back && 'checking'].includes(f.state)).sort((a, b) => (a.state === 'ux') - (b.state === 'ux') || WORST.indexOf(a.severity) - WORST.indexOf(b.severity)).map(foundStep).map(s => hasPhone && s.found && !s.phone ? { ...s, friction: s.friction.map(f => ({ ...f, only: 'desktop' })) } : s);
}
/** The found ones that show at the current size. A picture from a phone shows on any phone. */
const foundNow = w => w.found.filter(s => !hasPhone || (device === 'phone') === !!s.phone).map(s => s.phone ? { ...s, ...s.phone } : s);
const WF = [], byId = new Map();
function refresh() {
  const edited = w => { const e = X.edits[w.id]; return e ? { ...w, title: e.title?.trim() || w.title, goal: e.goal?.trim() || w.goal, steps: e.steps ? editSteps(w.steps, e.steps.filter(s => s.label.trim())) : w.steps } : w; };
  const added = X.added.map(a => ({ id: a.id, title: a.title, goal: a.goal || a.title, persona: 'Added by you', score: -1, confidence: 'high', evidence: ['You added this'], dissent: [], added: true, steps: editSteps([], a.steps.filter(s => s.trim()).map(label => ({ label }))) }));
  const sized = w => ({ ...w, all: w.steps, steps: w.steps.map(seen), found: foundIn(w) });
  WF.splice(0, Infinity, ...B.workflows.map(edited).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)), ...added);
  WF.forEach((w, i) => { WF[i] = sized(w); });
  byId.clear(); WF.forEach(w => byId.set(w.id, w));
}
refresh();
/** Nothing can be decided once the review is sent, in a finished report, or while the audit is still running. */
const shut = w => !!(B.live || B.over || w && sentOf(w));
const at = { mode: 'home', wf: null, key: null, note: 0, walking: false, paused: false, ring: 1, hurt: null, pointer: null, lit: null, problem: '', draftProblem: '' };
let past = [];
/** Whether the person changed the steps, so the agent has to record them again. A new name alone changes nothing. */
const reworded = w => { const e = X.edits[w.id]?.steps, was = B.workflows.find(x => x.id === w.id)?.steps; return !!e && !!was && JSON.stringify(e.filter(s => s.label.trim()).map(s => [s.id, s.label])) !== JSON.stringify(was.map(s => [s.id, s.label])); };
/**
 * Where a workflow is: to "check", "ready" to send, "waiting" in line, "working" now, "done", or left "out". Also the decision
 * that counts and which problems to fix. The rules are in standing.mjs. This hands them what the person did here.
 */
const standOf = w => standing({ ...w, steps: w.all }, {
  item: lineOf(w), earlier: B.decisions?.[w.id], mine: w.added ? { verdict: 'right', comment: '', testCurrent: false } : X.decisions[w.id], ok: X.ok[w.id], open: X.open[w.id],
  problems: problemsOf(w).map(asProblem), redo: reworded(w), edited: !!X.edits[w.id], way: X.ways[w.id], pick: p => X.picks[`${w.id}/${p.stepId}/${p.problem}`],
});
const said = id => { const w = byId.get(id); return w && standOf(w).decision; };
const stageOf = w => standOf(w).stage;
/** Whether nothing more is needed from the person about a workflow. */
const reviewed = w => stageOf(w) !== 'check';
const inStage = (...names) => WF.filter(w => names.includes(stageOf(w)));
const todo = from => { const i = WF.findIndex(w => w.id === from); return WF.slice(i + 1).concat(WF.slice(0, i + 1)).find(w => w.id !== from && stageOf(w) === 'check') ?? null; };
/** How many different problems these workflows have. Workflows that use the same screen list the same one, and it counts once. */
const troublesIn = list => {
  const most = new Map();
  for (const w of list) {
    const mine = new Map();
    // Without a screen, only the workflow itself says where a problem is.
    for (const s of [...w.all, ...w.found.filter(s => s.found === 'bug')]) for (const { problem } of s.friction) { const k = JSON.stringify([B.screens?.[w.id]?.[s.id] ?? `${w.id}/${s.id}`, problem]); mine.set(k, (mine.get(k) ?? 0) + 1); }
    for (const [k, n] of mine) most.set(k, Math.max(n, most.get(k) ?? 0));
  }
  return [...most.values()].reduce((a, n) => a + n, 0);
};
/** How many problems a workflow has. Ideas are counted on their own. */
const troubles = w => troublesIn([w]);
/** How many steps the better way saves, or nothing when it is as long as today's. */
const shorter = is => is.propMain === is.main ? '' : `${plural(is.propMain, 'step')} instead of ${is.main}`;
const ideasIn = w => stageOf(w) === 'out' ? 0 : w.found.filter(s => s.found === 'idea').length;
let keysOn = true;

let pages, cover, tail;
function readMap() {
  pages = B.map?.nodes ?? []; cover = { reached: [], blocked: [], unreached: [], undocumented: [], ...B.coverage };
  const ends = pages.map(n => /( [·|–—-] [^·|–—]+)$/.exec(n.title)?.[1]).filter(Boolean);
  tail = ends.length > 1 && new Set(ends).size === 1 ? ends[0] : '';
}
readMap();
const gapsIn = () => [...cover.blocked, ...cover.unreached];
const pageTitle = n => tail && n.title.endsWith(tail) ? n.title.slice(0, -tail.length) : n.title;
const pageShot = n => device === 'phone' ? onPhone(n)?.screenshot : n.screenshot;

// --- pictures, with smaller copies so far views stay sharp and cheap --------
const pics = new Map(), ROUND = .022;
/** How round a picture's corners are. A tall iPhone screen has the corners of the phone itself. */
const roundOf = (w, ht, held = handheld()) => held && w < ht / 2 ? w * .137 : Math.max(w, ht) * ROUND;
/** How thick the phone around a screen is. */
const rim = c => handheld() ? c.w * .032 : 0;
/** Whether a picture this wide, in pixels, comes from an iPhone with a Dynamic Island. */
const hasIsland = w => [1179, 1206, 1260, 1290, 1320].includes(w);
function rounded(img, w, ht, held) { const c = document.createElement('canvas'); c.width = w; c.height = ht; const g = c.getContext('2d'); g.beginPath(); g.roundRect(0, 0, w, ht, roundOf(w, ht, held)); g.clip(); g.drawImage(img, 0, 0); return c; }
/** A web page's picture on the whole screen of the phone that took it: the status bar above, and the browser's address below. */
function onScreen(img, w, ht, p) {
  if (B.ios || !p) return img;
  const u = w / p.width, body = handset(p), chin = body.chin * u, last = chin + body.screen * u; if (body.screen * u <= ht) return img;
  const c = document.createElement('canvas'), g = c.getContext('2d'), top = Math.round(chin + body.top * u), end = top + ht; c.width = w; c.height = Math.round(body.tall * u);
  // The bars take the color of the page's edge, as they do in Safari.
  const edge = y => { g.drawImage(img, 0, y, w, 1, 0, 0, 1, 1); const [r, gr, b] = g.getImageData(0, 0, 1, 1).data; return { fill: `rgb(${r},${gr},${b})`, dark: r * .3 + gr * .6 + b * .1 < 128 }; };
  const above = edge(0), below = edge(ht - 1), ink = e => e.dark ? '#fff' : '#111', island = p.screen > 850, mid = island ? 32 * u : (chin + top) / 2;
  g.fillStyle = above.fill; g.fillRect(0, chin, w, top - chin); g.fillStyle = below.fill; g.fillRect(0, end, w, last - end); g.drawImage(img, 0, top, w, ht);
  g.textBaseline = 'middle'; g.textAlign = 'center'; g.font = `600 ${16 * u}px -apple-system, "SF Pro Text", Inter, system-ui, sans-serif`; g.fillStyle = ink(above); g.fillText('9:41', island ? 60 * u : w / 2, mid);
  g.lineWidth = 1.2 * u; g.strokeStyle = ink(above); const bx = w - (island ? 72 : 40) * u; g.beginPath(); g.roundRect(bx, mid - 6 * u, 24 * u, 12 * u, 3.5 * u); g.stroke(); g.beginPath(); g.roundRect(bx + 2 * u, mid - 4 * u, 20 * u, 8 * u, 2 * u); g.fill();
  if (island) { g.fillStyle = '#000'; g.beginPath(); g.roundRect(w / 2 - 63 * u, 14 * u, 126 * u, 37 * u, 18.5 * u); g.fill(); }
  g.fillStyle = below.dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.07)'; g.beginPath(); g.roundRect(20 * u, end + 14 * u, w - 40 * u, 44 * u, 22 * u); g.fill();
  g.fillStyle = ink(below); g.font = `500 ${15 * u}px -apple-system, "SF Pro Text", Inter, system-ui, sans-serif`; g.fillText(site(), w / 2, end + 36 * u, w - 80 * u);
  if (island) { g.beginPath(); g.roundRect(w / 2 - 67 * u, last - 13 * u, 134 * u, 5 * u, 2.5 * u); g.fill(); }
  if (chin) { g.fillStyle = '#1c1c1e'; g.fillRect(0, 0, w, chin); g.fillRect(0, last, w, chin); g.strokeStyle = '#5c5c61'; g.lineWidth = 3 * u; g.beginPath(); g.arc(w / 2, last + chin / 2, 31 * u, 0, 7); g.stroke(); g.beginPath(); g.moveTo(w / 2 - 28 * u, chin / 2); g.lineTo(w / 2 + 28 * u, chin / 2); g.lineCap = 'round'; g.lineWidth = 5 * u; g.stroke(); }
  return c;
}
/** The address of the app, as a phone's browser shows it. */
const site = () => { try { return new URL(B.workflows.flatMap(w => w.steps).find(s => s.url)?.url ?? pages[0].url).host; } catch { return ''; } };
/** The phone that took a picture, if one did. It can finish loading while another size is on show. */
function takenOn(src) {
  const all = [...B.workflows.flatMap(w => w.steps), ...pages, ...Object.values(B.compare ?? {}).flatMap(c => c.steps)];
  return PHONES.find(p => all.some(s => onPhone(s, p.id)?.screenshot === src));
}
function loadPic(src) {
  if (!src || pics.has(src)) return pics.get(src)?.ready;
  const img = new Image(), phone = takenOn(src), p = { w: 1024, h: 700, mips: [] };
  pics.set(src, p);
  return p.ready = new Promise(done => {
    img.onload = () => {
      const whole = onScreen(img, img.naturalWidth, img.naturalHeight, phone);
      p.w = whole.naturalWidth ?? whole.width; p.h = whole.naturalHeight ?? whole.height; p.drawn = whole !== img; p.mips = [rounded(whole, p.w, p.h, !!B.ios || !!phone)];
      let last = p.mips[0], w = p.w, ht = p.h;
      while (w > 90) { w = Math.round(w / 2); ht = Math.round(ht / 2); const c = document.createElement('canvas'); c.width = w; c.height = ht; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(last, 0, 0, w, ht); p.mips.push(c); last = c; }
      done();
    };
    img.onerror = done; img.src = link(src);
  });
}
// A step with no screenshot takes the shape of the others.
let usual = 1024 / 700;
function findUsual() { const srcs = [...WF.flatMap(w => w.steps.map(s => s.screenshot)), ...pages.map(pageShot)], p = srcs.map(s => pics.get(s)).find(p => p?.mips.length); usual = p ? p.w / p.h : device === 'phone' ? phoneNow().width / handset().tall : B.ios ? 402 / 874 : 1024 / 700; }
const sources = () => [...WF.flatMap(w => [...w.steps, ...foundNow(w)].map(s => s.screenshot)), ...pages.map(pageShot), ...Object.values(B.compare ?? {}).flatMap(c => c.steps.map(s => seen(s).screenshot))].filter(Boolean);
const aspectOf = src => { const p = pics.get(src); return p?.mips.length ? p.w / p.h : usual; };

// --- since the last run ------------------------------------------------------
const CHANGE = { added: 'New step', changed: 'Changed', moved: 'Moved', looks: 'Looks different' };
const changes = new Map();
const sample = src => { const p = pics.get(src); if (!p?.mips.length) return null; const c = document.createElement('canvas'); c.width = 64; c.height = 44; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(p.mips.at(-1), 0, 0, 64, 44); return g.getImageData(0, 0, 64, 44).data; };
function looksDifferent(a, b) {
  const x = sample(a), y = sample(b); if (!x || !y) return false;
  let n = 0; for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 60) n++;
  return n > x.length / 4 * .01;
}
function findChanges() {
  changes.clear();
  for (const w of B.workflows) {
    const c = B.compare?.[w.id]; if (!c) continue;
    const before = c.steps.map(seen), old = new Map(before.map(s => [s.id, s])), steps = {};
    for (const s of w.steps) { const k = c.now[s.id]; steps[s.id] = k !== 'same' ? k : looksDifferent(old.get(c.matches[s.id])?.screenshot, seen(s).screenshot) ? 'looks' : null; }
    const gone = before.filter(s => c.before[s.id]), n = k => Object.values(steps).filter(v => v === k).length;
    const words = [n('added') && `${plural(n('added'), 'step')} added`, gone.length && `${n('added') ? gone.length : plural(gone.length, 'step')} removed (${gone.slice(0, 2).map(s => s.label).join(', ')}${gone.length > 2 ? ' and more' : ''})`, n('changed') && `${n('changed')} changed`, n('moved') && `${n('moved')} moved`, n('looks') && `${n('looks')} ${n('looks') === 1 ? 'looks' : 'look'} different`].filter(Boolean);
    if (words.length) changes.set(w.id, { steps, gone, old: before, text: `Since the last run: ${words.join(', ')}` });
  }
}
const BUILT = { accepted: 'Improvement not checked yet', built: 'Improvement built', partly_built: 'Improvement partly built', not_built: 'Improvement not built yet', regressed: 'Improvement undone since' };
const improvement = id => B.improvements?.find(i => i.workflowId === id);
