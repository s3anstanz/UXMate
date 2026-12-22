import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../skills/uxmate/scripts/assets/board/layout.js', import.meta.url), 'utf8');
const Layout = new Function(`${source}; return Layout;`)();

// A repeatable stream of random numbers, so a failure can be run again.
function dice(seed) { let s = seed; return (a, b) => { s = (s * 1103515245 + 12345) % 2147483648; return a + Math.floor(s / 2147483648 * (b - a + 1)); }; }
// Text that wraps: narrower columns make it taller, like real text.
const wraps = chars => w => Math.ceil(chars * 7 / Math.max(1, w)) * 18 + 10;
const apart = (a, b) => a.x + a.w <= b.x + .01 || b.x + b.w <= a.x + .01 || a.y + a.h <= b.y + .01 || b.y + b.h <= a.y + .01;
const options = { aspect: 1024 / 700, gap: 40, row: 30, most: 480, least: 110, cozy: 190 };

function randomStory(roll) {
  const main = { n: roll(1, 14) }, groups = [main, ...Array.from({ length: roll(0, 3) }, () => ({ n: roll(1, 4), join: true, title: roll(10, 90) }))];
  return groups.map(g => { const texts = Array.from({ length: g.n }, () => wraps(roll(8, 220))); return { n: g.n, join: g.join, head: g.title ? wraps(g.title) : null, foot: (i, w) => texts[i](w) }; });
}

test('screens, their text, and headings never touch, whatever the content and the window', () => {
  const roll = dice(7);
  for (let run = 0; run < 1500; run++) {
    const room = { w: roll(300, 2400), h: roll(240, 1200) }, o = { ...options, aspect: run % 3 ? 1024 / 700 : 390 / 844, gap: roll(20, 40) };
    const groups = randomStory(roll), p = Layout.story(groups, room, o);
    const boxes = [...p.frames.flatMap((fs, g) => fs.map((f, i) => ({ x: f.x, y: f.y, w: p.k, h: f.h + groups[g].foot(i, p.k) }))), ...p.heads];
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => assert.ok(apart(a, b), `run ${run}: ${JSON.stringify([a, b, room])}`)));
    assert.ok(boxes.every(b => b.x >= 0 && b.y >= 0 && b.x + b.w <= room.w + .01), `run ${run}: inside the width`);
    assert.equal(p.fits, p.h <= room.h, `run ${run}: says whether it fits`);
    assert.deepEqual(p.frames.map(f => f.length), groups.map(g => g.n));
  }
});

test('screens are as big as the room allows, and never too small to read', () => {
  const text = { foot: () => 60 };
  const four = Layout.story([{ n: 4, ...text }], { w: 980, h: 620 }, options);
  assert.ok(four.k >= 320 && four.c === 2, `four screens make two rows of two: ${four.k} wide, ${four.c} across`);
  const twelve = Layout.story([{ n: 12, ...text }], { w: 535, h: 500 }, { ...options, gap: 24, cozy: 150 });
  assert.ok(!twelve.fits && twelve.k >= 150, 'a long route scrolls instead of shrinking away');
});

test('a side path shares the last row when there is space, and starts a new one when there is not', () => {
  const g = (n, join) => ({ n, join, foot: () => 40, head: join ? () => 20 : null });
  const shared = Layout.place([g(4), g(2, true)], 3, 200, options).frames;
  assert.equal(shared[1][0].row, shared[0][3].row);
  assert.equal(shared[0][3].y, shared[1][0].y, 'both sit on the same line');
  const own = Layout.place([g(5), g(2, true)], 3, 200, options).frames;
  assert.equal(own[1][0].row, own[0][4].row + 1);
});

test('trays never touch, are equally wide, and hold all of their screens', () => {
  const roll = dice(11);
  for (let run = 0; run < 600; run++) {
    const items = Array.from({ length: roll(1, 20) }, () => ({ n: roll(1, 14), head: wraps(roll(4, 60)) }));
    const room = { w: roll(340, 2500), h: roll(300, 1200) }, o = { aspect: 1024 / 700, gap: 16, pad: 16, between: 10, most: 240, least: 40, cozy: 72, narrowest: 150 };
    const p = Layout.shelf(items, room, o);
    p.trays.forEach((a, i) => p.trays.slice(i + 1).forEach(b => assert.ok(apart(a, b), `run ${run}`)));
    p.trays.forEach((t, i) => {
      assert.equal(t.w, p.trays[0].w); assert.equal(t.frames.length, items[i].n);
      assert.ok(t.x >= 0 && t.x + t.w <= room.w + .01, `run ${run}: inside the width`);
      for (const f of t.frames) assert.ok(f.x >= t.x + o.pad - .01 && f.x + p.k <= t.x + t.w - o.pad + .01 && f.y >= t.y + items[i].head(t.w) - .01 && f.y + p.k / o.aspect <= t.y + t.h - o.pad + .01, `run ${run}`);
    });
    assert.equal(p.fits, p.h <= room.h);
  }
});

test('the first way onward is the main path, and every other way is a side path', () => {
  const s = (id, ...next) => ({ id, next: next.map(to => ({ to, label: `to ${to}` })) });
  const { lanes, edges } = Layout.lanesOf([s('a', 'b', 'x'), s('b', 'c'), s('c', 'a'), s('x', 'y'), s('y')]);
  assert.deepEqual(lanes.map(l => [l.from, l.items.map(i => i.id)]), [[null, ['a', 'b', 'c']], ['a', ['x', 'y']]]);
  assert.ok(edges.some(e => e.from === 'c' && e.to === 'a' && !e.main), 'a loop back is kept');
});

const mapping = { ...options, lead: 1.8, gap: 32, gutter: 72, far: 190, row: 22, most: 560, least: 100, cozy: 124 };

test('the map puts each screen in the column after the one that led to it, and nothing touches', () => {
  const roll = dice(23);
  for (let run = 0; run < 800; run++) {
    const nodes = Array.from({ length: roll(0, 40) }, (_, i) => ({ parent: !i || !roll(0, 12) ? null : roll(0, i - 1), foot: wraps(roll(4, 60)) }));
    const loose = Array.from({ length: roll(nodes.length ? 0 : 1, 2) }, () => ({ n: roll(1, 9), wide: true, head: wraps(20), foot: () => 40 }));
    const room = { w: roll(300, 2400), h: roll(240, 1200) }, o = { ...mapping, aspect: run % 3 ? 1024 / 700 : 390 / 844, lead: run % 2 ? 1.8 : 1 }, p = Layout.web(nodes, loose, room, o);
    const boxes = [...[...p.tree, ...p.frames.flat().map(f => ({ ...f, w: p.k }))].map(f => ({ x: f.x, y: f.y, w: f.w, h: f.h + f.foot })), ...p.heads];
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => assert.ok(apart(a, b), `run ${run}: ${JSON.stringify([a, b, room])}`)));
    assert.ok(boxes.every(b => b.x >= -.01 && b.y >= -.01 && b.x + b.w <= p.w + .01 && b.y + b.h <= p.h + .01), `run ${run}: inside the map`);
    assert.ok(p.w <= room.w + .01 || p.k === o.least, `run ${run}: wider than the window only when screens cannot shrink further`);
    nodes.forEach((n, i) => {
      if (n.parent === null) return;
      const a = p.tree[n.parent], b = p.tree[i], from = a.x + a.w, x = b.x;
      assert.ok(x - from >= o.gutter - .01, `run ${run}: space for the arrow`);
      assert.ok(boxes.every(c => c.x + c.w <= from + .01 || c.x >= x - .01 || c.y >= Math.max(a.y + a.h, b.y + b.h) || c.y + c.h <= Math.min(a.y, b.y)), `run ${run}: nothing stands between a screen and the one it led to`);
    });
  }
});

test('a small map centres the first screen beside the rest, and a long one opens on it', () => {
  const star = n => [{ parent: null, foot: () => 24 }, ...Array.from({ length: n }, () => ({ parent: 0, foot: () => 24 }))], mid = f => f.y + f.h / 2, room = { w: 1200, h: 650 };
  const small = Layout.web(star(3), [], room, mapping), long = Layout.web(star(30), [], room, mapping);
  assert.ok(small.fits && Math.abs(mid(small.tree[0]) - mid(small.tree[2])) < 1);
  assert.ok(!long.fits && Math.abs(mid(long.tree[0]) - mid(long.tree[1])) < 1 && long.tree[0].y < 1);
});
