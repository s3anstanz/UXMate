// Finds anything on the board that covers, crosses, or cuts off something else.
// Runs inside the page, so it sees exactly what a person would see.
export async function collisions() {
  // The board places its words in the next frame after it was built again, before anybody sees them. A look in between
  // finds everything in one corner. This waits until the frame is ready: a resize is reported after all its callbacks.
  await new Promise(done => requestAnimationFrame(() => { const seen = new ResizeObserver(() => { seen.disconnect(); done(); }); seen.observe(document.documentElement); }));
  const out = [], W = innerWidth, H = innerHeight, SLOP = 1.5;
  const shown = el => {
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < .06) return false;
    }
    return true;
  };
  const rect = el => el.getBoundingClientRect();
  // The words themselves, not the box around them.
  const words = el => {
    const r = document.createRange(); r.selectNodeContents(el);
    const all = [...r.getClientRects()].filter(b => b.width > 0 && b.height > 0);
    if (!all.length) return rect(el);
    const x = Math.min(...all.map(b => b.left)), y = Math.min(...all.map(b => b.top)), R = Math.max(...all.map(b => b.right)), B = Math.max(...all.map(b => b.bottom));
    return { left: x, top: y, right: R, bottom: B };
  };
  const name = el => `${el.className || el.tagName}: “${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 46)}”`;
  const label = el => (el.getAttribute('aria-label') ?? el.closest('.place')?.getAttribute('aria-label'))?.slice(0, 40);
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLOP && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLOP;
  const onScreen = r => r.right > 0 && r.left < W && r.bottom > 0 && r.top < H;
  const find = css => [...document.querySelectorAll(css)].filter(shown);

  const texts = find('#labels :is(.cap, .rule, .or, .then, .branch, .lead p, .foot > b, .foot > small, .diff, .head b, .head .meta, .said)')
    .map(el => ({ el, r: words(el) })).filter(t => onScreen(t.r));
  // On the first page, a screen is the picture on a workflow's tile.
  const screens = find('.hit, .place .pic').map(el => ({ el, r: rect(el) })).filter(t => onScreen(t.r) && t.r.width > 4);
  const pins = find('.pin').map(el => ({ el, r: rect(el) })).filter(t => onScreen(t.r));
  const paged = find('#page').length > 0, narrow = W <= 760, panel = find('#panel').map(el => ({ el, r: rect(el) }))[0], trail = find('#trail > *').map(el => ({ el, r: rect(el) }));
  const bars = [...find('#top .glass, #top h1, #top .dashes, #top .past'), ...find('#dock')].map(el => ({ el, r: rect(el) }));

  for (const t of texts) for (const s of screens) if (hit(t.r, s.r)) out.push(`${name(t.el)} covers the screen ${label(s.el)}`);
  // Nothing found must mean nothing wrong, not nothing drawn.
  if (!paged && (!screens.length || !texts.length)) out.push('nothing is on the stage');
  texts.forEach((a, i) => texts.slice(i + 1).forEach(b => { if (!a.el.contains(b.el) && !b.el.contains(a.el) && hit(a.r, b.r)) out.push(`${name(a.el)} overlaps ${name(b.el)}`); }));
  screens.forEach((a, i) => screens.slice(i + 1).forEach(b => { if (hit(a.r, b.r)) out.push(`two screens overlap: ${label(a.el)} and ${label(b.el)}`); }));
  pins.forEach((a, i) => pins.slice(i + 1).forEach(b => { if (Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y) < a.r.width * .8) out.push(`two pins overlap: ${a.el.title} and ${b.el.title}`); }));
  for (const p of pins) for (const t of texts) if (hit(p.r, t.r)) out.push(`a pin covers ${name(t.el)}`);
  // On a narrow window the route scrolls under the list, as it does under the bar. One screen on its own never does.
  if (panel) {
    if (!narrow || trail.length) { for (const t of texts) if (hit(panel.r, t.r)) out.push(`the list covers ${name(t.el)}`); for (const s of screens) if (hit(panel.r, s.r)) out.push(`the list covers the screen ${label(s.el)}`); }
    for (const b of bars) if (hit(panel.r, b.r)) out.push(`the list and ${name(b.el)} overlap`);
    if (panel.r.left < 0 || panel.r.right > W || panel.r.height < 60) out.push('the list does not fit');
    const own = find('#panel :is(h2, .lead-in, .what b, .what small, .why p, .seg, .seg button, .tick, .text, label, .box, .box textarea, .kept span, .fact p)').map(el => ({ el, r: rect(el) }));
    for (const o of own) if (o.r.right > panel.r.right - 4 || o.r.left < panel.r.left + 4 || o.el.scrollWidth > o.el.clientWidth + 1 && o.el.clientWidth && getComputedStyle(o.el).display !== 'inline') out.push(`${name(o.el)} is cut off in the list`);
    own.forEach((a, i) => own.slice(i + 1).forEach(b => { if (!a.el.contains(b.el) && !b.el.contains(a.el) && hit(a.r, b.r)) out.push(`in the list, ${name(a.el)} overlaps ${name(b.el)}`); }));
  }
  bars.forEach((a, i) => bars.slice(i + 1).forEach(b => { if (hit(a.r, b.r)) out.push(`${name(a.el)} and ${name(b.el)} overlap`); }));
  for (const t of trail) { for (const x of [...texts, ...screens, ...bars, ...(panel ? [panel] : [])]) if (hit(t.r, x.r)) out.push(`${name(t.el)} above the screen overlaps ${label(x.el) ?? name(x.el)}`); if (t.r.left < 0 || t.r.right > W) out.push(`${name(t.el)} above the screen runs off the side`); }
  for (const el of find('#page :is(h2, h3, p, li > span, .text, .system :is(b, small, label, .seg button, .look))')) { const r = rect(el); if (r.left < 0 || r.right > W || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') out.push(`${name(el)} is cut off on the page`); }
  // Cut off: past the window's sides, under the top bar, or shortened with dots.
  for (const t of texts) if (t.r.left < -SLOP || t.r.right > W + SLOP) out.push(`${name(t.el)} runs off the side`);
  for (const b of bars.slice(0, -1)) for (const t of [...texts, ...screens]) if (hit(b.r, t.r)) out.push(`the top bar covers ${label(t.el) ?? name(t.el)}`);
  for (const el of find('#top button, #top h1, .cap .t, .head b, .branch, #dock h1, #dock h2, #dock .goal, #dock .btn')) if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) out.push(`${name(el)} is cut short`);
  for (const b of find('#top button')) { const r = rect(b); if (r.left < 0 || r.right > W) out.push(`${name(b)} runs off the window in the top bar`); }
  // The bar's own text must not collide either.
  const own = find('#dock :is(p, h1, h2, button, label, b, .turn)').filter(e => !e.querySelector('p,h1,h2,button,label,b')).map(el => ({ el, r: rect(el) }));
  own.forEach((a, i) => own.slice(i + 1).forEach(b => { if (hit(a.r, b.r)) out.push(`in the bar, ${name(a.el)} overlaps ${name(b.el)}`); }));
  const d = find('#dock')[0]; if (d) { const r = rect(d); for (const o of own) if (o.r.right > r.right + 1 || o.r.left < r.left - 1 || o.r.bottom > r.bottom + 1) out.push(`${name(o.el)} spills out of the bar`); }
  return [...new Set(out)];
}
