// Things real apps do that the sample app does not: dialogs over pages with the same controls,
// styled checkboxes, drawers that slide in, and links to other sites that hold a key.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { launchBrowser, openWeb } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { startReview } from '../skills/uxmate/scripts/lib/review.mjs';
import { initProject, readState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walkSteps } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, projectWith, proposal, tempProject } from './helpers.mjs';

const CSS = `<style>.over{position:fixed;inset:0;background:#0006}.panel{position:fixed;right:0;top:0;width:420px;height:100%;background:#fff;padding:20px;box-sizing:border-box}
label.card{position:relative;display:block;width:300px;padding:14px}label.card input{position:absolute;right:14px;top:16px}label.card span{position:absolute;inset:0;z-index:1}</style>`;
const PAGES = {
  '/': '<h1>Home</h1><a href="https://pay.example.com/invoice/123?s=SECRET">Invoice</a>',
  '/dialog': `<h1>People</h1><label>Patient <input id=behind></label><button onclick="d.hidden=false">Create patient</button><p id=msg></p>
    <div id=d hidden><div class=over></div><div class=panel role=dialog aria-label="New patient"><h2>New patient</h2><label>Patient * <input id=front></label>
    <button onclick="d.hidden=true;msg.textContent='Patient created'">Create patient</button></div></div>`,
  '/long': `<h1>Form</h1><label>Billing address <input id=loose></label><div style="height:3000px"></div><label>Address <input id=exact></label>`,
  '/footer': `<h1>Form</h1><div style="position:fixed;inset:0;overflow:auto"><label>Billing city <input id=loose></label><div style="height:680px"></div><label>City <input id=exact></label><div style="height:400px"></div></div>
    <div style="position:fixed;left:0;right:0;bottom:0;height:160px;background:#eee"><button>Save</button></div>`,
  '/checkbox': `<h1>Roles</h1><label class=card><input type=checkbox onchange="msg.textContent=this.checked?'Clinician on':'off'"><b>Clinician</b><span></span></label><p id=msg></p>`,
  '/slide': `<h1>List</h1><button onclick="open_()">Open</button><div id=d hidden class=panel role=dialog><h2>Drawer</h2></div>
    <script>function open_(){d.hidden=false;const a=performance.now();(function f(n){const u=Math.min(1,(n-a)/600);d.style.transform='translateX('+420*(1-u)+'px)';u<1&&requestAnimationFrame(f)})(a)}</script>`,
};
let server, url;
before(async () => {
  server = createServer((q, r) => {
    r.setHeader('content-type', 'text/html'); r.end(CSS + (PAGES[new URL(q.url, 'http://x').pathname] ?? ''));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const go = to => ({ type: 'goto', url: to }), click = (name, role = 'button') => ({ type: 'click', role, name });
const steps = (...list) => list.map(([id, action, more], i) => ({ id, label: id, action, friction: [], next: list[i + 1] ? [{ to: list[i + 1][0], label: 'go' }] : [], ...more }));
async function walked(list, extra) {
  const dir = tempProject(url, { phone: false, ...extra });
  return walkSteps(dir, readState(dir, 'config'), steps(...list), 'shots/w');
}

test('with a dialog open, a click lands in the dialog and not on the same button behind it', async () => {
  const r = await walked([['list', go('/dialog')], ['form', click('Create patient')], ['save', click('Create patient'), { expect: { name: 'Patient created' } }]]);
  assert.deepEqual(r.map(x => x.ok), [true, true, true], r[2].error);
  assert.equal(r[2].checked[0].passed, true);
});

test('with a dialog open, typing fills the dialog even when the page behind has the closer name', async () => {
  const dir = tempProject(url, { phone: false }), driver = await openWeb(dir, readState(dir, 'config'));
  try {
    await driver.goto('/dialog'); await driver.act(click('Create patient'));
    await driver.act({ type: 'fill', role: 'textbox', name: 'Patient', value: 'Ada' });
    assert.deepEqual(await driver.page.evaluate(() => ['front', 'behind'].map(id => document.getElementById(id).value)), ['Ada', '']);
  } finally { await driver.close(); }
});

test('an exact name wins over a loose one, even when it has to be scrolled to', async () => {
  const dir = tempProject(url, { phone: false }), driver = await openWeb(dir, readState(dir, 'config'));
  try {
    for (const [page, name] of [['/long', 'Address'], ['/footer', 'City']]) {
      await driver.goto(page);
      assert.equal(await driver.check({ role: 'textbox', name }).then(r => r.passed), true, `${name} shows`);
      assert.equal(await driver.page.evaluate(() => scrollY + [...document.querySelectorAll('div')].reduce((n, d) => n + d.scrollTop, 0)), 0, 'checking does not scroll');
      await driver.act({ type: 'fill', role: 'textbox', name, value: 'here' });
      assert.deepEqual(await driver.page.evaluate(() => ['exact', 'loose'].map(id => document.getElementById(id).value)), ['here', ''], page);
    }
  } finally { await driver.close(); }
});

test('a control covered by a dialog does not count as showing, and pins land on the one in front', async () => {
  const at = { role: 'button', name: 'Create patient' };
  const r = await walked([['list', go('/dialog')], ['form', click('Create patient'), { expect: { role: 'textbox', name: 'Patient' }, friction: [{ problem: 'x', at }] }]]);
  assert.equal(r[1].checked[0].passed, false, 'the field named exactly "Patient" is behind the dialog');
  assert.ok(r[1].boxes[0][0] > .6, `pin at ${r[1].boxes[0]}`);
});

test('a styled checkbox under its own label can be ticked', async () => {
  const r = await walked([['roles', go('/checkbox')], ['tick', click('Clinician', 'checkbox'), { expect: { name: 'Clinician on' } }]]);
  assert.equal(r[1].ok, true, r[1].error);
  assert.equal(r[1].checked[0].passed, true);
});

test('a screenshot waits for a drawer moved by script to arrive', async () => {
  const dir = tempProject(url, { phone: false }), driver = await openWeb(dir, readState(dir, 'config'));
  try {
    await driver.goto('/slide'); await driver.act(click('Open'));
    await driver.screenshot(join(dir, 'a.png'));
    assert.equal(await driver.page.locator('#d').evaluate(e => new DOMMatrix(getComputedStyle(e).transform).e), 0);
  } finally { await driver.close(); }
});

test('login may start by waiting, because the first page is opened first', async () => {
  const [r] = await walked([['home', go('/')]], { login: [{ type: 'wait', role: 'heading', name: 'Home' }] });
  assert.equal(r.ok, true, r.error);
});

test('a link to another site is saved without its query', async () => {
  const dir = tempProject(url, { phone: false });
  await crawl(dir, readState(dir, 'config'));
  const saved = readFileSync(join(dir, '.uxmate', 'exploration.json'), 'utf8');
  assert.match(saved, /pay\.example\.com\/invoice\/123/);
  assert.doesNotMatch(saved, /SECRET/);
});

test('init leaves .gitignore alone when git already ignores .uxmate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uxmate-')), git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); writeFileSync(join(dir, '.git', 'info', 'exclude'), '.uxmate/\n');
  assert.deepEqual(initProject(dir, { baseUrl: url }), { gitignore: false });
  assert.equal(git('status', '--short'), '');
});

test('init still protects the folder when git ignores only some of its files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uxmate-')), git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); writeFileSync(join(dir, '.git', 'info', 'exclude'), '.uxmate/config.json\n');
  assert.deepEqual(initProject(dir, { baseUrl: url }), { gitignore: true });
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.uxmate\/\*$/m);
});

test('the workflow list does not cover the race', async t => {
  const review = await startReview(projectWith([flow('w', { proposal })])), browser = await launchBrowser(process.cwd());
  t.after(async () => { await browser.close(); await review.close(); });
  for (const width of [1160, 1440, 1920]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    await page.goto(review.url); await page.locator('html[data-ready]').waitFor();
    await page.locator('#labels .place').first().click(); await page.locator('#review-rail').waitFor(); await page.keyboard.press('r'); await page.locator('.race').waitFor();
    const hidden = await page.evaluate(() => { const lane = document.querySelector('.lane').getBoundingClientRect(), rail = document.querySelector('#review-rail').getBoundingClientRect(); return Math.max(0, Math.round(rail.right - lane.left)); });
    assert.equal(hidden, 0, `${hidden} px of the left lane is covered at ${width} wide`);
    await page.keyboard.press('Escape'); await page.close();
  }
});
