// Pure geometry for the board, in screen pixels.
// Sizes come from the real text, so nothing can land on top of anything else.
'use strict';
/* exported Layout */
const Layout = (() => {
  const RANK = { low: 1, medium: 2, high: 3, critical: 4 };
  const worst = step => step.friction.reduce((top, f) => (RANK[f.severity] ?? 2) > (RANK[top] ?? 0) ? f.severity : top, '');

  // The first way onward stays on the main path. Other ways become side paths.
  function lanesOf(steps) {
    const byId = new Map(steps.map(s => [s.id, s])), placed = new Set(), lanes = [], edges = [];
    const build = (id, from, label) => {
      const lane = { from, label, items: [] }, later = [];
      lanes.push(lane);
      while (id && byId.has(id) && !placed.has(id)) {
        const s = byId.get(id);
        placed.add(id);
        lane.items.push(s);
        let go = null;
        for (const n of s.next) {
          if (placed.has(n.to)) edges.push({ from: s.id, to: n.to, label: n.label });
          else if (!go) go = n; else later.push([n, s.id]);
        }
        if (go) edges.push({ from: s.id, to: go.to, label: go.label, main: true });
        id = go?.to;
      }
      for (const [n, parent] of later) {
        edges.push({ from: parent, to: n.to, label: n.label });
        if (!placed.has(n.to)) build(n.to, parent, n.label);
      }
    };
    const targets = new Set(steps.flatMap(s => s.next.map(n => n.to)));
    steps.filter((s, i) => i === 0 || !targets.has(s.id)).forEach(s => placed.has(s.id) || build(s.id, null, ''));
    return { lanes, edges };
  }

  const across = (n, k, gap) => n * k + Math.max(0, n - 1) * gap;

  /**
   * Puts groups of screens in rows of `c`, each `k` wide with its text underneath.
   * A group: n screens, foot(i, width) and head(width) give text heights, `join` lets it
   * finish the row above when it fits, `wide` lets its heading use the full width, `flat` has text only.
   */
  function place(groups, c, k, { aspect, gap, row }) {
    const rows = [], newRow = () => { rows.push({ items: [], heads: [] }); col = 0; };
    let col = c;
    groups.forEach((g, gi) => {
      if (!g.n) return;
      if (!(g.join && c - col >= g.n)) newRow();
      rows.at(-1).heads.push({ g: gi, col, w: across(g.wide ? c - col : Math.min(c - col, g.n), k, gap) });
      for (let i = 0; i < g.n; i++) { if (col === c) newRow(); rows.at(-1).items.push({ g: gi, i, col: col++ }); }
    });
    const frames = groups.map(() => []), heads = [];
    let y = 0, used = 0;
    rows.forEach((r, ri) => {
      const tops = r.heads.filter(h => groups[h.g].head).map(h => ({ ...h, h: groups[h.g].head(h.w) })), band = Math.max(0, ...tops.map(h => h.h));
      for (const h of tops) heads.push({ g: h.g, x: h.col * (k + gap), y: y + band - h.h, w: h.w, h: h.h });
      const tall = Math.max(...r.items.map(it => groups[it.g].flat ? 0 : k / aspect)), foot = Math.max(...r.items.map(it => groups[it.g].foot(it.i, k)));
      for (const it of r.items) frames[it.g].push({ x: it.col * (k + gap), y: y + band, h: tall, foot, row: ri });
      used = Math.max(used, r.items.at(-1).col + 1);
      y += band + tall + foot + row;
    });
    return { c, k, frames, heads, rows: rows.length, w: Math.max(across(used, k, gap), ...heads.map(h => h.x + h.w)), h: y - row };
  }

  /** The biggest screens that fit with all of their text. If that makes them too small, comfortable ones that scroll. */
  function story(groups, room, o) {
    const total = groups.reduce((n, g) => n + g.n, 0);
    // A tall phone screen must still fit in the window, so height limits the width too.
    const most = Math.max(o.least, Math.min(o.most, room.h * .8 * o.aspect)), cozy = Math.min(o.cozy, most);
    let best = null, roomy = null;
    for (let c = 1; c <= Math.min(total, 12); c++) {
      const widest = Math.floor(Math.min(most, (room.w - (c - 1) * o.gap) / c));
      if (widest < o.least) break;
      let p = place(groups, c, widest, o);
      if (widest >= Math.floor(cozy) && (!roomy || p.h < roomy.h)) roomy = p;
      if (p.h > room.h) {
        let lo = o.least, hi = widest;
        if (place(groups, c, lo, o).h > room.h) continue;
        while (hi - lo > 2) { const mid = (lo + hi) >> 1; if (place(groups, c, mid, o).h > room.h) hi = mid; else lo = mid; }
        p = place(groups, c, lo, o);
      }
      // Half-empty rows look unfinished, so they cost a little.
      p.score = p.k * (1 - .15 * (1 - total / (p.rows * c)));
      if (!best || p.score > best.score) best = p;
    }
    const pick = best && (best.k >= cozy * .85 || !roomy) ? best : roomy ?? place(groups, 1, Math.max(1, Math.floor(Math.min(most, room.w))), o);
    return { ...pick, fits: pick.h <= room.h };
  }

  /** Equal trays in rows, each with a heading and its screens. An item: n screens and head(width). */
  function shelf(items, room, o) {
    const longest = Math.max(1, ...items.map(i => i.n)), most = Math.max(o.least, Math.min(o.most, room.h * .45 * o.aspect)), cozy = Math.min(o.cozy, Math.floor(most));
    const lay = (C, c, k) => {
      const w = Math.max(across(c, k, o.between), Math.min(o.narrowest, room.w - 2 * o.pad)) + 2 * o.pad, trays = [], H = k / o.aspect;
      let y = 0;
      for (let i = 0; i < items.length; i += C) {
        const line = items.slice(i, i + C).map((it, j) => {
          const head = it.head(w), x = j * (w + o.gap), rows = Math.ceil(it.n / c);
          return { x, y, w, h: head + across(rows, H, o.between) + o.pad, frames: Array.from({ length: it.n }, (_, f) => ({ x: x + o.pad + f % c * (k + o.between), y: y + head + Math.floor(f / c) * (H + o.between) })) };
        });
        const h = Math.max(...line.map(t => t.h)); line.forEach(t => { t.h = h; trays.push(t); }); y += h + o.gap;
      }
      return { C, c, k, trays, w: across(Math.min(C, items.length), w, o.gap), h: y - o.gap };
    };
    let best = null, roomy = null;
    for (let C = 1; C <= Math.min(Math.max(1, items.length), 8); C++) {
      const inner = (room.w - (C - 1) * o.gap) / C - 2 * o.pad;
      if (C > 1 && inner < o.narrowest) break;
      for (let c = 1; c <= longest; c++) {
        const k = Math.floor(Math.min(most, (inner - (c - 1) * o.between) / c));
        if (k < o.least) break;
        const p = lay(C, c, k), area = p.w * p.h;
        if (p.h <= room.h && (!best || k > best.k || k === best.k && area < best.w * best.h)) best = p;
        if (k >= cozy && (!roomy || p.h < roomy.h)) roomy = p;
      }
    }
    const pick = best && (best.k >= cozy || !roomy) ? best : roomy ?? lay(1, 1, Math.max(1, Math.floor(Math.min(o.most, room.w - 2 * o.pad))));
    return { ...pick, fits: pick.h <= room.h };
  }

  /**
   * Screens in columns, each one link further from the first, which is `lead` times as wide.
   * A node: `parent` (an earlier index, or none), and foot(width) for its text height. `loose` groups go
   * in rows underneath. If it cannot all fit, screens stay `cozy` and the first sits at the top, where the view opens.
   */
  function web(nodes, loose, room, o) {
    const kids = nodes.map(() => []), col = [];
    nodes.forEach((n, i) => { col[i] = n.parent == null ? i ? 1 : 0 : col[n.parent] + 1; if (n.parent != null) kids[n.parent].push(i); });
    const deep = Math.max(0, ...col.map(c => c + 1)), size = c => c ? 1 : o.lead, span = deep ? o.lead + deep - 1 : 1, gutters = Math.max(0, deep - 1);
    const lay = (k, top) => {
      const gap = gutters ? Math.max(o.gutter, Math.min(o.far, (room.w - span * k) / gutters)) : 0, xs = Array.from({ length: deep }, (_, c) => c ? o.lead * k + gap + (c - 1) * (k + gap) : 0);
      const half = c => size(c) * k / o.aspect / 2, foot = nodes.map((n, i) => n.foot(size(col[i]) * k)), tall = i => half(col[i]) * 2 + foot[i] + o.row, mid = [], free = [];
      // Children first, then their parent beside the middle of them. Nothing goes above what its column already holds.
      const put = i => {
        const c = col[i], want = (free[c] ?? 0) + half(c), own = kids[i];
        mid[i] = want;
        if (own.length) {
          const start = want - (top ? half(c + 1) : (own.reduce((n, j) => n + tall(j), 0) - foot[own.at(-1)] - o.row) / 2);
          free[c + 1] = Math.max(free[c + 1] ?? start, start); own.forEach(put);
          mid[i] = Math.max(want, top ? mid[own[0]] : (mid[own[0]] + mid[own.at(-1)]) / 2);
        }
        free[c] = mid[i] - half(c) + tall(i);
      };
      nodes.forEach((n, i) => { if (n.parent == null) put(i); });
      const up = Math.min(0, ...nodes.map((_, i) => mid[i] - half(col[i])));
      const tree = nodes.map((_, i) => ({ x: xs[col[i]], y: mid[i] - half(col[i]) - up, w: size(col[i]) * k, h: half(col[i]) * 2, foot: foot[i] }));
      const wide = Math.max(0, ...tree.map(f => f.x + f.w)), end = Math.max(0, ...tree.map(f => f.y + f.h + f.foot)), some = loose.some(g => g.n);
      const rows = some ? place(loose, Math.max(1, Math.floor((room.w + o.gap) / (k + o.gap))), k, o) : { frames: loose.map(() => []), heads: [], w: 0, h: 0 };
      const w = Math.max(wide, rows.w), y = some && nodes.length ? end + o.row * 1.5 : end, inset = (w - wide) / 2, indent = (w - rows.w) / 2;
      tree.forEach(f => { f.x += inset; });
      for (const f of [...rows.frames.flat(), ...rows.heads]) { f.x += indent; f.y += y; }
      return { k, w, h: y + rows.h, tree, frames: rows.frames, heads: rows.heads };
    };
    const most = Math.max(o.least, Math.floor(Math.min(o.most / o.lead, room.h * .8 * o.aspect / o.lead, (room.w - gutters * o.gutter) / span)));
    const cozy = Math.min(most, Math.max(o.least, Math.floor(Math.min(o.cozy, room.h * .3 * o.aspect))));
    let p = lay(most);
    if (p.h > room.h) {
      p = lay(cozy);
      if (p.h > room.h) p = lay(cozy, true);
      else { let lo = cozy, hi = most; while (hi - lo > 2) { const m = (lo + hi) >> 1, q = lay(m); if (q.h > room.h) hi = m; else { lo = m; p = q; } } }
    }
    return { ...p, fits: p.h <= room.h && p.w <= room.w };
  }

  return { lanesOf, worst, place, story, shelf, web };
})();
