import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { openWeb } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { shapeOf } from '../skills/uxmate/scripts/lib/shape.mjs';
import { closeColors, describeStyles, inventory, readStyles, saveStyles } from '../skills/uxmate/scripts/lib/styles.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, step, tempProject } from './helpers.mjs';

const HOME = `<!doctype html><title>Home</title><meta name="viewport" content="width=device-width">
<style>body{margin:0;background:#f4f6f2;color:#17211d;font:15px Inter,sans-serif}
.btn{background:oklch(0.5 0.1 160);color:#fff;border:1px solid #1f6b52;border-radius:11px;padding:11px 18px;font-weight:600}
.chip{background:#fdebd9;color:#a4541a;border-radius:99px;padding:4px 11px;font-size:12.5px}.chip.ok{background:#dff0e6}
.face{background:var(--c);width:30px;height:30px;border-radius:50%}.gone{display:none;background:#ff0000}.push{display:flex}.push b{margin-top:auto;margin-left:auto}
.card{width:300px;height:100px;border:1px solid #e4e8e4;border-radius:18px;padding:22px}dialog{background:#123456}
@media(max-width:500px){h1{font-size:27px}}@media(min-width:501px){h1{font-size:33px}}</style>
<h1>Private name Ada</h1><button class="btn">Save</button> <span class="chip">Late</span> <span class="chip ok">Paid</span>
<div class="face" style="--c:#7657c9">A</div><div class="card"><p>Text</p></div><div class="gone">x</div><input value="secret words" style="border:1px solid #cfd7d1">
<svg width="20" height="20"><rect width="20" height="20" style="background:#00ff00"/></svg>
<button onclick="document.querySelector('dialog').showModal()">Open</button><dialog>Hello</dialog><a href="/item/1">One</a> <a href="/item/2">Two</a>`;
const ITEM = '<!doctype html><title>Item</title><style>body{background:#f4f6f2;font:15px Inter}h2{font-size:20px}</style><h2>Item</h2><h2>Again</h2>';

async function site(t) {
  const app = createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(q.url === '/' ? HOME : ITEM));
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  return `http://127.0.0.1:${app.address().port}`;
}
const values = list => list.map(v => v.value);

test('a crawl reads how the screens look', async t => {
  const dir = tempProject(await site(t), { phones: ['iphone-se'] });
  await crawl(dir, readState(dir, 'config'));
  const x = inventory(dir), fill = values(x.colors.fill);

  await t.test('reads the page background and colors written in newer ways', () => {
    assert.ok(fill.includes('#f4f6f2'));
    const button = x.components.find(c => c.kind === 'button' && c.code === 'button.btn');
    assert.match(button.look.fill, /^#[0-9a-f]{6}$/);
    assert.equal(button.look.corner, '11px');
    assert.equal(button.look.padding, '11px 18px');
  });
  await t.test('leaves out what nobody can see, and what is drawn inside a picture', () => {
    for (const c of ['#ff0000', '#00ff00', '#123456']) assert.ok(!fill.includes(c), c);
  });
  await t.test('says which colors come with the content', () => {
    assert.equal(x.colors.fill.find(c => c.value === '#7657c9').content, true);
    assert.equal(x.colors.fill.find(c => c.value === '#fdebd9').content, undefined);
  });
  await t.test('counts a circle and a pill as the same kind of corner', () => {
    assert.ok(values(x.corners).includes('round'));
    assert.ok(!values(x.corners).some(c => /99|50/.test(c)));
  });
  await t.test('does not take leftover room for spacing somebody chose', () => assert.ok(x.spaces.every(s => parseFloat(s.value) < 60), values(x.spaces).join()));
  await t.test('finds labels, cards and fields', () => {
    for (const kind of ['label', 'card', 'field']) assert.ok(x.components.some(c => c.kind === kind), kind);
  });
  await t.test('counts pages that differ only by a record once', () => {
    assert.equal(x.screens, 2);
    assert.deepEqual(x.sizes.find(s => s.value === '20px'), { kind: 'size', value: '20px', uses: 2, screens: 1 });
  });
  await t.test('tells a phone size from a desktop size', () => {
    assert.equal(x.sizes.find(s => s.value === '27px').only, 'phone');
    assert.equal(x.sizes.find(s => s.value === '33px').only, 'desktop');
    assert.match(describeStyles(x), /27px, 1 use on 1 screen, only on phone/);
  });
  await t.test('keeps no words from the app', () => assert.doesNotMatch(readFileSync(join(dir, '.uxmate', 'styles', 'crawl.json'), 'utf8'), /Ada|secret|Late|Hello/));
});

test('a walk reads what a crawl cannot reach, and walking one size keeps the other', async t => {
  const dir = tempProject(await site(t), { phones: ['iphone-se'] });
  writeState(dir, 'workflows', { workflows: [flow('open-it', { steps: [step('home', [['dialog', 'opens it']], { action: { type: 'goto', url: '/' } }), step('dialog', [], { action: { type: 'click', role: 'button', name: 'Open' } })] })] });
  await walk(dir, 'open-it');
  assert.ok(values(inventory(dir).colors.fill).includes('#123456'));
  await walk(dir, 'open-it', { screens: ['desktop'] });
  const { screens } = readState(dir, 'styles/walk-open-it');
  assert.deepEqual(screens.map(s => s.on).sort(), ['desktop', 'desktop', 'phone', 'phone']);
});

const reading = (url, fills, more = {}) => ({ screen: shapeOf(`http://x.test${url}`), on: 'desktop', values: fills.map(value => ({ kind: 'fill', value, n: 1 })), components: [], ...more });

test('a crawl starts over, so looks that were since changed do not linger', () => {
  const dir = tempProject();
  saveStyles(dir, 'walk-old', [reading('/', ['#111111'])]);
  saveStyles(dir, 'crawl', [reading('/', ['#222222']), { ...reading('/', ['#333333']), on: 'phone' }]);
  assert.deepEqual(values(inventory(dir).colors.fill), ['#222222', '#333333']);
  saveStyles(dir, 'crawl', [reading('/', ['#444444'])]);
  assert.deepEqual(values(inventory(dir).colors.fill), ['#444444'], 'the phone was left out this time');
});

test('the same screen counts once however its address is written, and only what was compared is "only" on one size', async () => {
  const dir = tempProject(), fill = value => ({ styles: async () => ({ values: [{ kind: 'fill', value, n: 1 }], components: [] }) });
  const read = (url, value, on = 'desktop') => readStyles(fill(value), `http://x.test${url}`, on);
  saveStyles(dir, 'crawl', [await read('/a', '#111111'), await read('/a', '#222222', 'phone')]);
  saveStyles(dir, 'walk-x', [await read('/a/#pricing', '#111111'), await read('/a/', '#333333')], ['desktop']);
  // The phone reached the page but not the dialog on it, which has the same address.
  saveStyles(dir, 'walk-y', [await read('/b', '#444444'), await read('/b', '#555555'), await read('/b', '#444444', 'phone')]);
  const x = inventory(dir), only = Object.fromEntries(x.colors.fill.map(c => [c.value, c.only]));
  assert.equal(x.screens, 2);
  assert.deepEqual(only, { '#111111': 'desktop', '#222222': 'phone', '#333333': undefined, '#444444': undefined, '#555555': undefined });
});

test('a walk that reaches nothing drops what it read before', () => {
  const dir = tempProject();
  saveStyles(dir, 'walk-x', [reading('/', ['#111111']), { ...reading('/', ['#222222']), on: 'phone' }]);
  saveStyles(dir, 'walk-x', [], ['desktop']);
  assert.deepEqual(values(inventory(dir).colors.fill), ['#222222']);
  saveStyles(dir, 'walk-x', []);
  assert.equal(inventory(dir).screens, 0);
});

test('a damaged styles file does not cost a walk its results', async t => {
  const dir = tempProject(await site(t), { phones: [] });
  writeState(dir, 'workflows', { workflows: [flow('home', { steps: [step('home', [], { action: { type: 'goto', url: '/' } })] })] });
  mkdirSync(join(dir, '.uxmate', 'styles'), { recursive: true });
  writeFileSync(join(dir, '.uxmate', 'styles', 'walk-home.json'), '{');
  await walk(dir, 'home');
  assert.ok(readState(dir, 'workflows').workflows[0].steps[0].screenshot);
  assert.ok(inventory(dir).screens);
});

test('reads tricky pages the way a person sees them', async () => {
  const driver = await openWeb(tempProject(), { baseUrl: 'http://127.0.0.1' });
  try {
    await driver.page.setContent(`<style>body{margin:0}.none{box-shadow:0 0 #0000,0 0 #0000}.soft{box-shadow:0 0 #0000,0 2px 8px rgb(0 0 0 / 20%)}</style>
      <a class="none" href="#">Plain link</a><div class="none" style="width:200px;height:100px"><p>Plain</p></div><button class="soft">Raised</button>
      <button style="border-radius:8px;border-width:1px;background-color:#1f6b52" class="own">A</button><div style="--progress:40%;width:99px"><p style="background:#abcdef">B</p></div>
      <style>.own-var{background:var(--c)}.bar{background:#0a7d55}.faint{background:color-mix(in oklab, #3b82f6 5%, transparent)}</style><div class="bar" style="--progress:40%;border-radius:4px">C</div>
      <div class="faint">D</div><div style="display:grid;gap:5%;width:300px;padding:10%"><i>E</i></div><dialog>H</dialog><p style="--c:tomato;" class="own-var">I</p><form><input name="children"><p style="font-size:31px">F</p></form><b style="font-size:0">G</b>`);
    await driver.page.evaluate(() => document.querySelector('dialog').showModal());
    const { values: seen, components } = await driver.styles();
    const of = kind => seen.filter(v => v.kind === kind);
    assert.equal(of('shadow').length, 1);
    assert.match(of('shadow')[0].value, /^rgba\(0, 0, 0, 0\.2\) 0px 2px 8px/);
    assert.ok(!components.some(c => c.kind === 'card' || c.code === 'a.none'), 'an invisible shadow makes nothing a card or a button');
    const bar = of('fill').find(v => v.value === '#0a7d55');
    assert.ok(bar && !bar.inline, 'a corner or a progress value set on the element says nothing about its color');
    assert.equal(of('fill').find(v => v.value === '#1f6b52').inline, 1);
    assert.ok(of('fill').some(v => v.value === '#3b82f60d'), of('fill').map(v => v.value).join());
    assert.equal(of('fill').find(v => v.value === '#ff6347').inline, 1);
    assert.ok(of('space').every(v => parseFloat(v.value) <= 31), `a share of the width and the room around a dialog are not sizes: ${of('space').map(v => v.value)}`);
    assert.ok(!of('space').some(v => v.value === '5px'));
    assert.ok(!of('size').some(v => v.value === '0px'), 'words hidden by a size of nothing are not a text size');
    assert.ok(of('size').some(v => v.value === '31px'), 'a field named "children" does not hide the form');
  } finally { await driver.close(); }
});

test('a screen that cannot be read is counted, unless another reading worked', async () => {
  const dir = tempProject(), broken = { styles: async () => { throw new Error('gone'); } };
  const lost = url => readStyles(broken, `http://x.test${url}`, 'desktop');
  saveStyles(dir, 'crawl', [reading('/', ['#222222']), await lost('/'), await lost('/lost')]);
  const x = inventory(dir);
  assert.deepEqual([x.screens, x.unread], [1, 1]);
  assert.match(describeStyles(x), /1 screen could not be read/);
});

test('only colors nobody could tell apart are called close', () => {
  assert.deepEqual(closeColors(['#cfd7d1', '#d3dad4', '#e4e8e4']), [['#cfd7d1', '#d3dad4']]);
  // Pale status colors look alike to a computer, and mean different things to people.
  assert.deepEqual(closeColors(['#fdebd9', '#e3edfb', '#dff0e6', '#f0e8fc', '#eceff0']), []);
  const dir = tempProject();
  mkdirSync(join(dir, '.uxmate', 'styles'), { recursive: true });
  writeFileSync(join(dir, '.uxmate', 'styles', 'crawl.json'), JSON.stringify({ from: 'crawl', screens: [{ ...reading('/', ['#cfd7d1']), values: [{ kind: 'fill', value: '#cfd7d1', n: 1 }, { kind: 'line', value: '#d3dad4', n: 1 }] }] }));
  assert.deepEqual(inventory(dir).close, [], 'the same shade doing two jobs is not a duplicate');
});

test('uxmate design lists the styles, and says what to do when there are none', () => {
  const cli = join(import.meta.dirname, '..', 'skills', 'uxmate', 'scripts', 'uxmate.mjs'), run = dir => spawnSync(process.execPath, [cli, 'design'], { cwd: dir, encoding: 'utf8' });
  const dir = tempProject();
  assert.match(run(dir).stderr, /Run "uxmate crawl" first/);
  saveStyles(dir, 'crawl', [reading('/', ['#cfd7d1', '#d3dad4'])]);
  assert.match(run(dir).stdout, /Read the styles of 1 screen\.[^]*Background colors: 2[^]*fill: #cfd7d1, #d3dad4/);
  assert.match(run(tempProject(undefined, { platform: 'ios' })).stderr, /only be read from web apps/);
});
