// Finds anything on the board that covers, crosses, or cuts off something else.
// Runs inside the page, so it sees exactly what a person would see.
export function collisions() {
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
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLOP && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLOP;
  const onScreen = r => r.right > 0 && r.left < W && r.bottom > 0 && r.top < H;
  const find = css => [...document.querySelectorAll(css)].filter(shown);

  const texts = find('.cap, .snag, .act, .rule, .or, .then, .branch, .why, .lead p, .foot > b, .foot > small, .diff, .head b, .head .meta, .said, .place .line')
    .filter(e => !e.closest('#race')).map(el => ({ el, r: words(el) })).filter(t => onScreen(t.r));
  const screens = find('.hit').map(el => ({ el, r: rect(el) })).filter(t => onScreen(t.r) && t.r.width > 4);
  const pins = find('.pin').map(el => ({ el, r: rect(el) })).filter(t => onScreen(t.r));
  const notes = find('.notes').map(el => ({ el, r: rect(el) }));
  const bars = [...find('#top > *'), ...find('#dock')].map(el => ({ el, r: rect(el) }));

  for (const t of texts) for (const s of screens) if (hit(t.r, s.r)) out.push(`${name(t.el)} covers the screen ${s.el.getAttribute('aria-label')?.slice(0, 40)}`);
  // Nothing found must mean nothing wrong, not nothing drawn.
  if (!document.querySelector('.race') && (!screens.length || !texts.length)) out.push('nothing is on the stage');
  texts.forEach((a, i) => texts.slice(i + 1).forEach(b => { if (!a.el.contains(b.el) && !b.el.contains(a.el) && hit(a.r, b.r)) out.push(`${name(a.el)} overlaps ${name(b.el)}`); }));
  screens.forEach((a, i) => screens.slice(i + 1).forEach(b => { if (hit(a.r, b.r)) out.push(`two screens overlap: ${a.el.getAttribute('aria-label')?.slice(0, 40)} and ${b.el.getAttribute('aria-label')?.slice(0, 40)}`); }));
  pins.forEach((a, i) => pins.slice(i + 1).forEach(b => { if (Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y) < a.r.width * .8) out.push(`two pins overlap: ${a.el.textContent} and ${b.el.textContent}`); }));
  for (const p of pins) for (const t of texts) if (hit(p.r, t.r)) out.push(`a pin covers ${name(t.el)}`);
  for (const n of notes) {
    for (const t of texts) if (hit(n.r, t.r)) out.push(`the comments cover ${name(t.el)}`);
    for (const b of bars) if (hit(n.r, b.r)) out.push('the comments run under a bar');
    for (const s of screens) if (hit(n.r, s.r)) out.push(`the comments cover the screen ${s.el.getAttribute('aria-label')?.slice(0, 40)}`);
    if (n.r.left < 0 || n.r.right > W) out.push('the comments run off the side');
  }
  // Cut off: past the window's sides, under the top bar, or shortened with dots.
  for (const t of texts) if (t.r.left < -SLOP || t.r.right > W + SLOP) out.push(`${name(t.el)} runs off the side`);
  for (const b of bars.slice(0, -1)) for (const t of [...texts, ...screens]) if (hit(b.r, t.r)) out.push(`the top bar covers ${t.el.getAttribute('aria-label')?.slice(0, 40) ?? name(t.el)}`);
  for (const el of find('#top button, #top .t, .cap .t, .snag, .head b, .branch, #dock h1, #dock h2, #dock .goal')) if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) out.push(`${name(el)} is cut short`);
  for (const strip of find('#top nav')) { const s = rect(strip); for (const el of strip.querySelectorAll('button')) { const r = rect(el); if (r.right > s.right + 1 || r.left < s.left - 1) out.push(`${name(el)} is cut off in the top bar`); } }
  for (const b of find('#top button')) { const r = rect(b); if (r.left < 0 || r.right > W) out.push(`${name(b)} runs off the window in the top bar`); }
  // The panel's own text must not collide either.
  const own = find('#dock p, #dock h1, #dock h2, #dock button, #dock label, #dock b').filter(e => !e.querySelector('p,h1,h2,button,label,b')).map(el => ({ el, r: rect(el) }));
  own.forEach((a, i) => own.slice(i + 1).forEach(b => { if (hit(a.r, b.r)) out.push(`in the panel, ${name(a.el)} overlaps ${name(b.el)}`); }));
  const d = find('#dock')[0]; if (d) { const r = rect(d); for (const o of own) if (o.r.right > r.right + 1 || o.r.left < r.left - 1 || o.r.bottom > r.bottom + 1) out.push(`${name(o.el)} spills out of the panel`); }
  return [...new Set(out)];
}
