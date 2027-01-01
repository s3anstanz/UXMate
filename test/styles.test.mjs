import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { PAGE_STYLES } from '../skills/uxmate/scripts/lib/drivers/page-styles.mjs';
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

/** Gives each its own padding, because things that look the same are listed once. */
const tellApart = page => page.evaluate(() => { for (const [i, el] of [...document.querySelectorAll('a,button')].entries()) el.style.paddingTop = `${i + 1}px`; });
/** The components and values on a page made of `body`, with the first `focus` in use. */
async function seenOn(t, css, body) {
  const driver = await openWeb(tempProject(), { baseUrl: 'http://127.0.0.1' });
  t.after(() => driver.close());
  await driver.page.setContent(`<style>${css}</style>${body}`);
  return Object.assign(async focus => {
    if (focus) await driver.page.locator(focus).first().focus();
    const { values: seen, components } = await driver.styles();
    return { of: kind => seen.filter(v => v.kind === kind).map(v => v.value), part: code => components.filter(c => c.code === code) };
  }, { page: driver.page });
}

test('a focus ring is not a style, and a shadow that is always there still is', async t => {
  const look = await seenOn(t, `a,input{border:1px solid #ccd0d4;padding:8px}.solid{background:#0a5bd3;border-color:#0a5bd3}.raised{box-shadow:0 1px 2px #00000033}
    a:focus,input:focus{box-shadow:0 0 0 3px #268fff}.line:focus{border-color:#80bdff}input:focus{border-color:#80bdff}.raised:focus{box-shadow:0 0 0 3px #268fff,0 1px 2px #00000033}
    .always{box-shadow:inset 0 0 0 1px #cccccc}
    dialog{border:1px solid #abc123;border-radius:9px;box-shadow:0 8px 30px #00000055;width:200px;height:100px}`,
  '<a class="solid" href="#">1</a><a class="solid" href="#">2</a><a class="line" href="#">3</a><a class="line" href="#">4</a><button class="raised">5</button><button class="raised">6</button><input><button class="always">8</button><button class="always">9</button><dialog tabindex="-1" open><p>7</p></dialog>');
  const solid = await look('.solid'); assert.deepEqual(solid.part('a.solid').map(c => c.n), [2], 'both look the same'); assert.ok(!solid.of('shadow').some(v => v.includes('3px')));
  const line = await look('.line'); assert.ok(!line.of('line').includes('#80bdff')); assert.deepEqual(line.part('a.line').map(c => [c.look.line, c.n]), [['#ccd0d4', 1]]);
  assert.deepEqual((await look('.raised')).part('button.raised').map(c => [c.look.shadow, c.n]), [['rgba(0, 0, 0, 0.2) 0px 1px 2px 0px', 1]], 'its line may have changed, so only the other one counts');
  assert.ok(!(await look('input')).of('line').includes('#80bdff'));
  assert.deepEqual((await look('.always')).part('button.always').map(c => c.n), [2], 'a line that is always there is no ring');
  const dialog = await look('dialog'); assert.ok(dialog.of('line').includes('#abc123')); assert.match(dialog.part('dialog')[0].look.shadow, /8px 30px/);
});

test('a card that is one link is a card, and a button with an icon and a word is a button', async t => {
  const look = await seenOn(t, 'a{display:block;width:240px;height:100px;border:1px solid #ccd0d4;border-radius:9px;position:relative}.row{display:flex;align-items:center}.tab{width:94px;height:64px}svg{display:block;width:24px;height:24px}.aside{display:flex}',
    `<a class="card" href="#"><h3>Kitchen</h3><p>1 of 2</p></a><a class="wrapped" href="#"><div><h3>Kitchen</h3><p>1 of 2</p></div></a>
    <a class="badged" href="#"><h3>Kitchen</h3><p>1 of 2</p><b style="position:absolute;top:0;right:0">New</b><i hidden>x</i></a>
    <a class="aside" href="#"><img alt="" width="80" height="80"><div><h3>Lamp</h3><p>In stock</p></div></a><a class="photo" href="#"><img alt="" width="80" height="60"><h3>Lamp</h3></a><a class="new" href="#"><span>Inbox</span><b style="position:absolute;bottom:0;right:0">New</b></a><a class="text" href="#">Terms<p>and</p><p>more</p></a><a class="home" href="#"><div>🏠</div><div>Home</div></a>
    <a class="row" href="#"><i hidden>x</i><b>+</b><span>Save</span></a><a class="tab" href="#"><svg></svg><span>Home</span></a>`);
  await tellApart(look.page); const { part } = await look();
  assert.deepEqual(['card', 'wrapped', 'badged', 'aside', 'photo', 'row', 'tab', 'home', 'new', 'text'].map(c => part(`a.${c}`)[0].kind), ['card', 'card', 'card', 'card', 'card', 'button', 'button', 'button', 'button', 'button']);
});

test('the words of a button can be inside something, and a button with only an icon has none', async t => {
  const look = await seenOn(t, 'button{background:#0a5bd3;color:#fff;border:0;padding:0;font-size:15px}.tick{width:24px;height:24px;border-radius:50%}.badge{background:#c0392b;color:#ffeeee;font-size:10px}.pill{width:300px;height:48px;border-radius:24px}',
    '<button class="bell"><svg width="20" height="20"></svg><span class="badge">3</span></button><button class="inbox"><span class="badge">3</span><span>Inbox</span></button><button class="font"><span style="font-family:Material Icons">close</span></button><button class="glyph"><span aria-hidden="true">menu</span></button><x-b></x-b><button class="deep"><span><b>Save</b></span></button><button class="icon"><svg width="20" height="20"><text>x</text></svg><span hidden>Close</span></button><button class="tick">✓</button><button class="pill">Continue</button>');
  await tellApart(look.page); await look.page.evaluate(() => { const x = document.querySelector('x-b'); x.textContent = 'Send'; x.attachShadow({ mode: 'open' }).innerHTML = '<button class="slotted"><span><slot></slot></span></button>'; });
  const { part } = await look(), words = code => part(`button.${code}`)[0].look;
  assert.deepEqual([words('deep').text, words('deep').size, words('deep').weight], ['#ffffff', '15px', '700']);
  assert.deepEqual(['icon', 'tick', 'bell', 'font', 'glyph', 'pill', 'slotted'].map(c => Boolean(words(c).text)), [false, false, false, false, false, true, true]);
  assert.equal(words('inbox').size, '15px', 'not the size of its badge');
  // Many apps hide the page from screen readers while a dialog is open.
  await look.page.evaluate(() => document.body.setAttribute('aria-hidden', 'true'));
  assert.ok((await look()).part('button.pill')[0].look.text);
});

test('things that look the same on one screen are one component, and every way they are written is kept', async t => {
  const look = await seenOn(t, 'button{background:#0a5bd3;color:#fff;border:0;padding:8px;font-size:15px}', '<button class="save">Save</button><button class="cancel">Cancel</button><button class="save">Save</button>');
  const dir = tempProject(), { page } = look, driver = { styles: () => page.evaluate(PAGE_STYLES) };
  // Read twice, as when a phone and a desktop show the same thing. The screen still counts once.
  saveStyles(dir, 'crawl', [await readStyles(driver, 'http://x.test/', 'desktop'), await readStyles(driver, 'http://x.test/', 'phone')]);
  const { components } = inventory(dir);
  assert.deepEqual(components.map(c => [c.codes, c.uses, c.screens]), [[['button.cancel', 'button.save'], 3, 1]]);
  assert.match(describeStyles(inventory(dir)), /button <button.cancel> or <button.save>, 3 uses on 1 screen/);
});

test('a component with a class for every element is listed in a few words', () => {
  const dir = tempProject(), codes = Array.from({ length: 6 }, (_, i) => `a.x${i}`), save = n => saveStyles(dir, 'crawl', [{ screen: '/', on: 'desktop', values: [], components: codes.slice(0, n).map(code => ({ kind: 'button', code, look: { fill: '#111111' }, n: 1 })) }]);
  save(6); assert.match(describeStyles(inventory(dir)), /button <a\.x0> or <a\.x1> or <a\.x2> \(and 3 more that look the same\), 6 uses/); assert.equal(inventory(dir).components[0].codes.length, 6, 'each one is still known');
  save(5); assert.match(describeStyles(inventory(dir)), /<a\.x4>, 5 uses/);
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
  assert.deepEqual(closeColors(['#ffffff', '#fffaf6', '#fffbf8']), [['#fffaf6', '#fffbf8']], 'a color that fits two joins the nearer one');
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
  assert.match(run(dir).stdout, /Read the styles of 1 kind of screen\.[^]*Background colors: 2[^]*fill: #cfd7d1, #d3dad4/);
  assert.match(run(tempProject(undefined, { platform: 'ios' })).stderr, /only be read from web apps/);
});
