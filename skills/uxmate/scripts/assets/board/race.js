// Two versions of a workflow, played side by side at the same pace: one beat per step.
const BEAT = 1150;
const easeOut = u => 1 - (1 - u) ** 3;
const within = v => Math.max(0, Math.min(1, v));

function sketchScreen(h, step) {
  const f = step.wireframe;
  return h('div', { class: 'paper', 'data-wireframe': true }, h('b', {}, f?.title ?? step.label),
    (f?.elements ?? []).map(e => h('i', { class: `${e.type}${e.changed ? ' new' : ''}`, 'data-label': e.label }, e.label)), h('small', {}, 'Sketch'));
}

/** lanes: [{ name, steps, sketch }]. Steps are the main path only, in order. */
function createRace({ h, host, lanes, title, notes, shotUrl, aspect, still, onclose }) {
  const beats = Math.max(...lanes.map(l => l.steps.length));
  const views = lanes.map((lane, i) => {
    const count = h('strong', {}), label = h('b', {}), sub = h('span', {}), snag = h('em', { class: 'snag' }), dot = h('div', { class: 'cursor', 'aria-hidden': 'true' }), ring = h('div', { class: 'ripple', 'aria-hidden': 'true' });
    const frames = lane.steps.map(s => lane.sketch ? sketchScreen(h, s) : s.screenshot ? h('img', { src: shotUrl(s.screenshot), alt: '' }) : h('p', { class: 'blank' }, s.missed ?? 'No screenshot yet'));
    const screen = h('div', { class: `screen${lane.sketch ? ' drawn' : ''}` }, frames, ring, dot);
    const bar = h('div', { class: 'ticks', 'aria-hidden': 'true' }, lane.steps.map(s => h('i', { class: s.friction.length ? 'rough' : null })));
    const el = h('section', { class: 'lane', 'data-lane': i ? 'then' : 'now', 'aria-label': lane.name },
      h('header', {}, h('div', { class: 'count' }, count, h('small', {}, `of ${lane.steps.length}`)), h('div', {}, h('span', { class: 'who' }, lane.name), label, sub), snag), bar, h('div', { class: 'room' }, screen));
    return { lane, el, count, label, sub, snag, frames, screen, dot, ring, bar, shown: '' };
  });
  const again = h('button', { class: 'btn', onclick: () => play(0) }, 'Race again');
  const root = h('section', { class: 'race', 'aria-label': title, role: 'region' }, h('div', { class: 'lanes' }, views.map(v => v.el)),
    h('div', { class: 'racenotes' }, h('div', {}, notes), h('div', { class: 'opts' }, again, h('button', { class: 'btn', onclick: onclose }, 'Back to the workflow'))));
  host.replaceChildren(root);

  function fit() {
    for (const v of views) {
      const room = v.el.querySelector('.room').getBoundingClientRect(), w = Math.min(room.width, room.height * aspect);
      v.screen.style.width = `${w}px`; v.screen.style.height = `${w / aspect}px`; v.screen.classList.toggle('handset', aspect < .5); v.screen.style.setProperty('--u', `${w / aspect / 100}px`);
    }
  }
  // Where the control that leads to the next screen is, from 0 to 1.
  function target(v, i) {
    const next = v.lane.steps[i + 1];
    if (!next) return null;
    if (!v.lane.sketch) { const b = next.action?.box; return b ? [b[0] + b[2] / 2, b[1] + b[3] * .6] : null; }
    const label = (v.lane.steps[i].next.find(n => n.to === next.id)?.label ?? '').toLowerCase();
    const el = [...v.frames[i].querySelectorAll('[data-label]')].filter(e => label.includes(e.dataset.label.toLowerCase())).at(-1);
    if (!el) return null;
    const a = v.screen.getBoundingClientRect(), b = el.getBoundingClientRect();
    return [(b.x - a.x + b.width / 2) / a.width, (b.y - a.y + b.height * .6) / a.height];
  }
  let t = 0, last = 0, going = false, frame = 0;
  function paint() {
    for (const v of views) {
      const n = v.lane.steps.length, i = Math.min(n - 1, Math.floor(t / BEAT)), part = t / BEAT - i, done = t >= (n - 1) * BEAT + 250;
      const other = views.find(o => o !== v), gap = other ? other.lane.steps.length - Math.min(other.lane.steps.length, Math.floor(t / BEAT) + 1) : 0;
      const key = `${i}${done}${gap}`;
      if (key !== v.shown) {
        v.shown = key; v.count.textContent = i + 1; v.el.classList.toggle('done', done);
        v.frames.forEach((f, k) => f.classList.toggle('on', k === i));
        [...v.bar.children].forEach((b, k) => { b.classList.toggle('on', k <= i); });
        v.label.textContent = done ? `Finished in ${n} ${n === 1 ? 'step' : 'steps'}` : v.lane.steps[i].label;
        v.sub.textContent = done && gap > 0 ? `${other.lane.name} still has ${gap} to go` : done ? v.lane.steps[i].label : v.lane.steps[i].next.find(x => x.to === v.lane.steps[i + 1]?.id)?.label ?? '';
        const f = v.lane.steps[i].friction[0]; v.snag.replaceChildren(h('i', {}), h('span', {}, f?.problem ?? '')); v.snag.className = `snag ${f?.severity ?? ''}`; v.snag.hidden = !f;
        v.aim = target(v, i);
      }
      const q = v.aim && !done ? within((part - .3) / .45) : 0, e = easeOut(q), hit = v.aim && !done ? within((part - .76) / .22) : 0;
      v.dot.style.opacity = still ? 0 : within(q * 5);
      if (v.aim) { v.dot.style.left = `${(Math.min(.94, v.aim[0] + .28) * (1 - e) + v.aim[0] * e) * 100}%`; v.dot.style.top = `${(.94 * (1 - e) + v.aim[1] * e) * 100}%`; v.ring.style.left = `${v.aim[0] * 100}%`; v.ring.style.top = `${v.aim[1] * 100}%`; }
      v.ring.style.opacity = hit && !still ? 1 - hit : 0; v.ring.style.scale = .3 + hit;
    }
  }
  function tick(now) {
    if (!going) return;
    t = Math.min(beats * BEAT, t + Math.max(0, Math.min(60, now - last))); last = now; paint();
    if (t >= beats * BEAT) { going = false; return; }
    frame = requestAnimationFrame(tick);
  }
  function play(from = t) { cancelAnimationFrame(frame); t = from; going = true; last = performance.now(); frame = requestAnimationFrame(tick); }
  function pause() { going = false; cancelAnimationFrame(frame); }
  fit(); paint();
  if (still) { t = beats * BEAT; paint(); } else play(0);
  return {
    fit: () => { fit(); views.forEach(v => { v.shown = ''; }); paint(); },
    toggle: () => going ? pause() : play(t >= beats * BEAT ? 0 : t),
    step: d => { pause(); t = Math.max(0, Math.min(beats, Math.floor(t / BEAT) + d)) * BEAT; paint(); },
    close: () => { pause(); host.replaceChildren(); },
  };
}
