import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { beginAudit, noBrowser, openBrowser, progress, serveLive, serving, takeOver } from '../skills/uxmate/scripts/lib/live.mjs';
import { boardData } from '../skills/uxmate/scripts/lib/review.mjs';
import { readState, workflowHash, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { reporter, underway } from '../skills/uxmate/scripts/lib/underway.mjs';
import { startSampleApp } from '../sample-app/server.mjs';
import { collisions } from './collisions.mjs';
import { assign } from '../skills/uxmate/scripts/lib/assign.mjs';
import { finish } from '../skills/uxmate/scripts/lib/finish.mjs';
import { openLine } from '../skills/uxmate/scripts/lib/line.mjs';
import { loadMemory } from '../skills/uxmate/scripts/lib/memory.mjs';
import { startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { testing } from '../skills/uxmate/scripts/lib/testing.mjs';
import { flow, step, tempDir, tempProject, PNG } from './helpers.mjs';

const CLI = new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url).pathname;
let browser;
before(async () => { browser = await launchBrowser(process.cwd()); });
after(() => browser.close());

const until = async (what, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await what(); if (v) return v; } assert.fail(`never happened: ${what}`); };
const seen = { screenshot: 'shots/x/one.png' };
const recorded = id => flow(id, { steps: [step('one', [['two', 'taps Next']], seen), step('two', [], seen)] });
const pages = n => ({ pages: Array.from({ length: n }, (_, i) => ({ url: `http://x.test/${'abcdefghijklmnopq'[i]}`, title: `Screen ${i}`, ...seen, controls: [], links: [], consoleErrors: [], failedRequests: [] })), skipped: [], limitHit: false, marks: [] });
const inventory = { items: [{ id: 'home', kind: 'route', name: 'Home', source: 'a:1' }] };
const age = (dir, minutes) => { const then = new Date(Date.now() - minutes * 60000); spawnSync('find', [join(dir, '.uxmate'), '-exec', 'touch', '-d', then.toISOString(), '{}', '+']); };
/** The same, with the audit itself also starting that much earlier. */
const quietFor = (dir, minutes) => { writeState(dir, 'live', { ...readState(dir, 'live'), since: 0 }); age(dir, minutes); };

async function project() {
  const dir = tempProject('http://localhost:1');
  mkdirSync(join(dir, '.uxmate', 'shots', 'x'), { recursive: true });
  writeFileSync(join(dir, '.uxmate', 'shots', 'x', 'one.png'), PNG);
  await beginAudit(dir);
  return dir;
}
/** The live server, run in this process so a test can end it. */
async function live(t, dir, options) {
  const ended = serveLive(dir, options), up = await until(() => serving(dir));
  t.after(async () => { await takeOver(dir); await ended; });
  return { ...up, ended, url: `http://127.0.0.1:${up.port}/?t=${up.token}` };
}
async function watch(t, url, { width = 1280, height = 900, motion = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: motion ? 'no-preference' : 'reduce' }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let loads = 0; page.on('load', () => loads++);
  t.after(() => page.close());
  await page.goto(url); await page.locator('html[data-ready]').waitFor();
  return { page, errors, loads: () => loads };
}

test('the live page hears when a file it shows code from changes', async t => {
  const dir = await project(), code = { file: 'deals.js', snippet: 'parseInt(value)', why: 'It cuts', sure: true };
  writeFileSync(join(dir, 'deals.js'), 'parseInt(value)\n'); writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one', [], { friction: [{ problem: 'Wrong', why: 'It is cut off', severity: 'high', code }] })] })] });
  const { port, token } = await live(t, dir), get = async path => (await fetch(`http://127.0.0.1:${port}/${path}?t=${token}`)).json(), line = async () => (await get('data')).workflows[0].steps[0].friction[0].code.line, version = async () => (await get('pulse')).live.version;
  assert.equal(await line(), 1); const was = await version(); assert.equal(await version(), was);
  writeFileSync(join(dir, 'deals.js'), '// New\nparseInt(value)\n'); assert.notEqual(await version(), was); assert.equal(await line(), 2);
});

test('a browser is only tried where somebody could see it', () => {
  assert.match(noBrowser({ CI: 'true' }, 'darwin'), /build server/);
  assert.match(noBrowser({ SSH_CONNECTION: '1' }, 'darwin'), /remote/);
  assert.match(noBrowser({}, 'linux'), /no display/);
  assert.equal(noBrowser({ DISPLAY: ':0' }, 'linux'), undefined);
  assert.equal(noBrowser({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux'), undefined);
  for (const system of ['darwin', 'win32']) assert.equal(noBrowser({ CI: 'false' }, system), undefined);
});

test('a browser that fails to open is noticed', { skip: process.platform !== 'linux' }, async () => {
  const bin = tempDir(), path = process.env.PATH;
  try {
    process.env.PATH = bin;
    assert.equal(await openBrowser('http://x.test'), false);
    for (const code of [0, 3]) { writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\nexit ${code}\n`); chmodSync(join(bin, 'xdg-open'), 0o755); assert.equal(await openBrowser('http://x.test'), code === 0); }
  } finally { process.env.PATH = path; }
});

test('without a display the command says so and starts nothing', async () => {
  const dir = await project(), env = { ...process.env, CI: '1' };
  const r = spawnSync(process.execPath, [CLI, 'live', '--dir', dir], { env, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /No live page: this is a build server.*uxmate report/);
  assert.equal(await serving(dir), null);
  spawnSync(process.execPath, [CLI, 'auto', '--dir', dir], { env: { ...env, CI: '', DISPLAY: ':0' } });
  assert.equal(await serving(dir), null);
});

test('the command returns at once, leaves one server running, and a page nobody loads is reported', { skip: process.platform !== 'linux' }, async t => {
  const dir = await project(), bin = tempDir();
  writeFileSync(join(bin, 'xdg-open'), '#!/bin/sh\nexit 3\n'); chmodSync(join(bin, 'xdg-open'), 0o755);
  const env = { ...process.env, CI: '', SSH_CONNECTION: '', SSH_TTY: '', DISPLAY: ':0', PATH: `${bin}${delimiter}${process.env.PATH}` };
  t.after(() => takeOver(dir));
  const run = (...more) => spawnSync(process.execPath, [CLI, 'live', '--dir', dir, ...more], { env, encoding: 'utf8' }).stdout;
  const first = run();
  assert.match(first, /No browser opened it/);
  const link = s => s.match(/http\S+/)[0];
  assert.equal(link(run('--no-open')), link(first));
  assert.equal(statSync(join(dir, '.uxmate', 'live.json')).mode & 0o777, 0o600);
});

test('the stage follows the files, and ignores what an earlier audit left', async () => {
  const dir = await project(), at = () => progress(dir);
  assert.equal(at().stage, 0);
  writeState(dir, 'inventory', inventory); assert.equal(at().stage, 1);
  writeState(dir, 'exploration', pages(2)); assert.equal(at().stage, 2);
  mkdirSync(join(dir, '.uxmate', 'proposals'), { recursive: true }); writeFileSync(join(dir, '.uxmate', 'proposals', 'code.json'), '{}');
  assert.deepEqual(at().researchers.map(r => r.done), [true, false, false]);
  writeState(dir, 'workflows', { workflows: [recorded('a'), flow('b')] });
  assert.equal(at().stage, 3); assert.match(at().doing, /1 of 2/);
  age(dir, 60); await beginAudit(dir);
  assert.deepEqual([at().stage, at().shows], [0, []]);
});

test('what is saved right after an audit starts counts, though files are dated by a clock that runs a little behind', async t => {
  const now = Date.now; t.mock.method(Date, 'now', () => now() + 4);
  const dir = await project(); writeState(dir, 'inventory', inventory);
  assert.equal(progress(dir).stage, 1);
});

test('screens and workflows arrive in the open page, and nothing can be judged yet', async t => {
  const dir = await project(), { url } = await live(t, dir), { page, errors, loads } = await watch(t, url);
  await page.locator('#dock').getByText('Reading the code').waitFor();
  assert.ok(await page.locator('#wait .frame').count() > 3);
  writeState(dir, 'inventory', inventory);
  await page.locator('#dock').getByText('Exploring the app').waitFor();
  writeState(dir, 'exploration', pages(3));
  await until(async () => await page.locator('.hit').count() === 3);
  await page.locator('#wait').waitFor({ state: 'hidden' });
  writeState(dir, 'workflows', { workflows: [recorded('a')] });
  await page.locator('#labels .place').getByText('Flow a').waitFor();
  writeState(dir, 'workflows', { workflows: [recorded('a'), recorded('b')] });
  await page.locator('#labels .place').getByText('Flow b').click();
  for (const name of [/^Yes/, /Not quite/, /^Fix it/, /^Skip/, /^Edit/, /Add a workflow/, /^Save/, /^Send/]) assert.equal(await page.getByRole('button', { name }).count(), 0, String(name));
  for (const key of 'aefxcu') await page.keyboard.press(key);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(existsSync(join(dir, '.uxmate', 'approval.json')), false);
  assert.equal(loads(), 1); assert.deepEqual(errors, []);
});

test('a crawl that is running shows as exploring, even when workflows are already recorded', async () => {
  const dir = await project();
  writeState(dir, 'workflows', { workflows: [recorded('a')] });
  assert.match(progress(dir).doing, /Getting them ready/);
  const crawling = reporter(dir, 'crawl');
  crawling.save({ pages: pages(2).pages });
  assert.equal(progress(dir).doing, 'Exploring the app: 2 screens so far');
  crawling.end();
  assert.match(progress(dir).doing, /Getting them ready/);
});

test('an open page hears about what a look reached', async t => {
  const dir = await project(); await live(t, dir);
  const version = async () => (await serving(dir)).live.version, before = await version();
  writeState(dir, 'looks', { workflows: [recorded('peek')] });
  assert.notEqual(await version(), before);
});

test('every screen of a crawl and every step of a walk is reported before the command ends', async t => {
  const app = await startSampleApp(0); t.after(() => app.close());
  const dir = tempProject(app.url, { phones: ['iphone-se'], maxPages: 4 }), seen = [];
  await beginAudit(dir);
  const watching = setInterval(() => { try { const { running, doing, note } = progress(dir); if (running) seen.push({ doing, note, crawl: running.crawl?.pages.length, steps: running.walks[0]?.workflow.steps.map(s => !!s.screenshot).join() }); } catch {} }, 15);
  t.after(() => clearInterval(watching));
  await crawl(dir, readState(dir, 'config'));
  const some = [...new Set(seen.map(s => s.crawl))];
  assert.ok(some.includes(1) && some.includes(4), some.join());
  assert.ok(seen.some(s => /iPhone SE: \d of 4/.test(s.doing)));
  assert.equal(progress(dir).running.crawl, null);
  writeState(dir, 'workflows', { workflows: [flow('w', { title: 'Look around', steps: [step('one', [['two', 'opens settings']], { action: { type: 'goto', url: `${app.url}/` } }), step('two', [], { action: { type: 'goto', url: `${app.url}/settings` } })] })] });
  seen.length = 0;
  await walk(dir, 'w');
  assert.ok(seen.some(s => s.steps === 'true,false' && s.doing === 'Recording “Look around”: step 2 of 2'), JSON.stringify(seen.slice(0, 9)));
  assert.ok(seen.some(s => s.note === '0 of 1 workflow recorded so far. Now on iPhone SE.'));
  assert.deepEqual(readdirSync(join(dir, '.uxmate', 'underway')), []);
  assert.match(progress(dir).doing, /1 workflow recorded/);
});

test('screens land one by one, and an interrupted crawl keeps what it reached until the next one', async t => {
  const dir = await project(), { url } = await live(t, dir), { page, errors } = await watch(t, url);
  const hits = n => until(async () => await page.locator('.hit').count() === n);
  let crawling = reporter(dir, 'crawl');
  for (const n of [1, 2, 3]) { crawling.save({ pages: pages(n).pages }); await page.locator('#dock').getByText(`Exploring the app: ${n} screen${n > 1 ? 's' : ''} so far`).waitFor(); await hits(n); }
  assert.equal(await page.getByText(/Not reached/).count(), 0);
  crawling.fail();
  await page.locator('#dock').getByText('Exploring stopped early, after 3 screens').waitFor();
  await hits(3);
  crawling = reporter(dir, 'crawl'); crawling.save({ pages: pages(1).pages });
  await hits(1);
  writeState(dir, 'exploration', pages(4)); crawling.end();
  await hits(4);
  assert.deepEqual(errors, []);
});

test('screens and steps are counted on every size of screen', async () => {
  const dir = await project(), count = () => { const { done, of, timed } = progress(dir).count ?? {}; return [done, of, timed]; }, crawling = reporter(dir, 'crawl');
  crawling.save({ pages: pages(4).pages }); assert.equal(progress(dir).count, null, 'more screens may come');
  crawling.save({ pages: pages(4).pages, on: 'iPhone SE', done: 1, turn: 2, turns: 3 }); assert.deepEqual(count(), [9, 12, true]);
  crawling.fail(); assert.equal(progress(dir).count, null);
  writeState(dir, 'exploration', pages(4)); assert.equal(progress(dir).count, null);
  writeState(dir, 'workflows', { workflows: [recorded('a'), flow('b'), flow('c')] });
  const b = readState(dir, 'workflows').workflows[1], n = b.steps.length; assert.deepEqual(count(), [2, 2 + 2 * n, false]);
  const walking = reporter(dir, 'walk'); walking.save({ workflow: b, done: 0, of: n, turn: 1, turns: 2 }); assert.deepEqual(count(), [2 + n / 2, 2 + 2 * n, true]);
  walking.end(); assert.deepEqual(count(), [2, 2 + 2 * n, false]);
  // "walk --only phone" leaves no desktop picture.
  writeState(dir, 'workflows', { workflows: [recorded('a'), { ...b, steps: b.steps.map(s => ({ ...s, phone: { device: 'iphone-se', screenshot: 'shots/x/one.png' } })) }, flow('c')] });
  assert.deepEqual(count(), [2 + n, 2 + 2 * n, false]); assert.match(progress(dir).doing, /2 of 3 done/);
});

test('a page nobody looks at closes, also while it waits for a sign-in', async () => {
  const dir = await project(), ended = serveLive(dir, { idle: 2000 }), up = await until(() => serving(dir));
  await fetch(`http://127.0.0.1:${up.port}/ask?t=${up.token}`, { method: 'POST' });
  assert.equal((await serving(dir)).live.signIn.state, 'needed');
  await Promise.race([ended, sleep(15000).then(() => assert.fail('still running'))]);
});

test('opening the page again is not the agent doing something', async t => {
  const dir = await project(); writeState(dir, 'inventory', inventory); quietFor(dir, 40);
  await live(t, dir);
  assert.ok((await serving(dir)).live.quiet > 39 * 60000);
});

test('the steps are named, time is given where it is known, and a button keeps the focus while time passes', async t => {
  const dir = await project(), { url } = await live(t, dir), { page, errors } = await watch(t, url, { motion: true }), dock = page.locator('#dock'), here = dock.locator('.track [aria-current=step]');
  await dock.getByText(/sec so far/).waitFor(); assert.equal(await here.innerText(), 'Read the code'); assert.equal(await dock.locator('.track li').count(), 6);
  writeState(dir, 'exploration', star(3)); await until(async () => await here.innerText() === 'Find workflows');
  assert.equal(await dock.locator('.track .over').count(), 2); assert.equal(await dock.locator('.track b.busy').count(), 1);
  // The times come from the server, so they are set here to see each way of saying them.
  let set = { part: .5, left: 130000, spent: 70000 }; await page.route('**/pulse*', async r => { const got = await (await r.fetch()).json(); await r.fulfill({ json: { live: { ...got.live, ...set } } }); });
  await dock.getByText('About 2 minutes left').waitFor(); assert.match(await dock.locator('.track b').getAttribute('style'), /50%/);
  await page.evaluate(() => { const b = document.createElement('button'); b.id = 'mine'; document.querySelector('#dock .acts').append(b); b.focus(); });
  set = { part: .8, left: 20000, spent: 200000 }; await dock.getByText('Less than a minute left').waitFor(); assert.match(await dock.locator('.track b').getAttribute('style'), /80%/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mine', 'only the times changed');
  await page.setViewportSize({ width: 320, height: 568 });
  const lift = () => page.evaluate(() => { const r = document.querySelector('#dock').getBoundingClientRect(); return Math.round(parseFloat(document.documentElement.style.getPropertyValue('--dock')) - (innerHeight - r.top)); });
  // Everything keeps clear of the bar, however long its words are. The page works that out on the next frame after a new size.
  for (const quiet of [0, 48000, 0]) { set = { ...set, quiet }; await dock.getByText(quiet ? 'Last activity 48 seconds ago.' : 'Last activity just now.').waitFor(); await until(async () => Math.abs(await lift()) < 2); }
  set = { part: null, left: null, spent: 200000 }; await dock.getByText('3 min so far').waitFor();
  set = { part: null, left: null, spent: null }; await until(async () => await dock.locator('.when').count() === 0);
  assert.deepEqual(errors, []);
});

test('two walks at once both show, and one that died or walks an older version does not', async () => {
  const dir = await project();
  writeState(dir, 'workflows', { workflows: [flow('a'), flow('b')] });
  const a = reporter(dir, 'walk'), b = reporter(dir, 'walk');
  a.save({ workflow: recorded('a'), done: 1, of: 2 }); b.save({ workflow: recorded('b'), done: 0, of: 2 });
  assert.equal(progress(dir).doing, 'Recording 2 workflows at once');
  const shown = () => boardData(dir, progress(dir), progress(dir).running).workflows.map(w => !!w.steps[0].screenshot);
  assert.deepEqual(shown(), [true, true]);
  a.save({ workflow: { ...recorded('a'), title: 'Rewritten since' }, done: 1, of: 2 });
  assert.deepEqual(shown(), [false, true]);
  a.end();
  const folder = join(dir, '.uxmate', 'underway'), [left] = readdirSync(folder), silent = new Date(Date.now() - 20000);
  b.save({ workflow: recorded('b'), done: 0, of: 2 }); await beginAudit(dir); writeState(dir, 'live', { ...readState(dir, 'live'), since: 0 });
  utimesSync(join(folder, left), silent, silent);
  assert.equal(underway(dir).walks.length, 0);
  b.end();
});

test('new screens wait while the person is moving the board', async t => {
  const dir = await project(), { url } = await live(t, dir);
  writeState(dir, 'exploration', pages(3));
  const { page } = await watch(t, url);
  await until(async () => await page.locator('.hit').count() === 3);
  writeState(dir, 'exploration', pages(5));
  await page.mouse.move(600, 300);
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 3); await sleep(200); assert.equal(await page.locator('.hit').count(), 3); }
  await until(async () => await page.locator('.hit').count() === 5);
});

/** A first screen that links to all the others. */
const star = n => { const { pages: all, ...rest } = pages(n); all[0].links = all.slice(1).map(p => ({ name: p.title, url: p.url })); return { pages: all, ...rest }; };

test('the view stays on the newest screen until the person scrolls away, and Follow brings it back', async t => {
  const dir = await project(), { url } = await live(t, dir), { page, errors } = await watch(t, url), crawling = reporter(dir, 'crawl');
  const box = i => page.locator(`.hit[aria-label^="Screen: Screen ${i}."]`).boundingBox(), dock = async () => (await page.locator('#dock').boundingBox()).y;
  const inView = async i => { const b = await box(i); return !!b && b.y >= 60 && b.y + b.height <= await dock(); }, follow = page.getByRole('button', { name: 'Follow' });
  // New buttons are put in their places on the next frame, so a check straight after they appear would be too early.
  const reach = async n => { crawling.save({ pages: star(n).pages }); await until(async () => await page.locator('.hit').count() === n); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))); };
  await reach(3); assert.ok(await inView(0) && await inView(2)); assert.equal(await follow.count(), 0);
  await reach(12); await until(() => inView(11)); assert.equal(await inView(0), false);
  await page.mouse.move(600, 300); await page.mouse.wheel(0, -3000);
  await follow.waitFor(); await until(() => inView(0));
  await reach(14); assert.ok(await inView(0), 'the view stays where the person left it'); assert.equal(await inView(13), false);
  await follow.click(); await until(() => inView(13)); assert.equal(await follow.count(), 0);
  await page.getByRole('button', { name: 'Screen: Screen 13.' }).click(); await follow.waitFor();
  await reach(15); assert.equal(await inView(14), false, 'a screen being read stays open');
  await follow.click(); await until(() => inView(14));
  crawling.end(); assert.deepEqual(errors, []);
});

test('a person who moved away is not sent to the workflows when they appear', async t => {
  const dir = await project(), { url } = await live(t, dir); writeState(dir, 'exploration', star(12));
  const { page } = await watch(t, url), follow = page.getByRole('button', { name: 'Follow' });
  await page.getByRole('button', { name: 'Screen: Screen 1.' }).click(); await follow.waitFor();
  writeState(dir, 'workflows', { workflows: [recorded('a')] });
  await page.locator('#dock').getByText(/Record|record/).first().waitFor(); await sleep(2500);
  assert.equal(await page.locator('.place:visible').count(), 0);
  await follow.click(); await page.locator('.place:visible').waitFor(); assert.equal(await follow.count(), 0);
});

test('a new screen’s arrow draws itself in, and is there at once with reduced motion', async t => {
  for (const motion of [true, false]) {
    const dir = await project(), { url } = await live(t, dir), { page } = await watch(t, url, { motion }), crawling = reporter(dir, 'crawl');
    crawling.save({ pages: star(2).pages }); await until(async () => await page.locator('.hit').count() === 2);
    // A line that is part of the way there is drawn as one long dash.
    await page.evaluate(() => { window.partly = 0; const was = CanvasRenderingContext2D.prototype.setLineDash; CanvasRenderingContext2D.prototype.setLineDash = function (d) { window.partly += d.length > 0; return was.call(this, d); }; });
    crawling.save({ pages: star(3).pages }); await until(async () => await page.locator('.hit').count() === 3); await sleep(1800); crawling.end();
    assert.equal(await page.evaluate(() => window.partly > 0), motion);
  }
});

test('workflows glide to their new places when the board makes room', async t => {
  const dir = await project(), { url } = await live(t, dir), some = n => ({ workflows: 'abcdefg'.slice(0, n).split('').map(recorded) });
  writeState(dir, 'exploration', pages(1)); writeState(dir, 'workflows', some(2));
  const { page } = await watch(t, url, { motion: true });
  await until(async () => await page.locator('.place:visible').count() === 2); await sleep(1500);
  await page.evaluate(() => { window.seen = new Set(); const look = () => { window.seen.add(Math.round(document.querySelector('.place').getBoundingClientRect().left)); requestAnimationFrame(look); }; look(); });
  writeState(dir, 'workflows', some(7)); await until(async () => await page.locator('.place:visible').count() === 7); await sleep(1200);
  assert.ok(await page.evaluate(() => window.seen.size) > 3, 'the workflows were seen moving'); assert.deepEqual(await page.evaluate(collisions), []);
});

test('a file caught halfway through being written changes nothing on the page', async t => {
  const dir = await project(), { url } = await live(t, dir);
  writeState(dir, 'exploration', pages(3));
  const { page, errors } = await watch(t, url);
  await until(async () => await page.locator('.hit').count() === 3);
  writeFileSync(join(dir, '.uxmate', 'exploration.json'), '{"pages": [');
  await sleep(1500);
  assert.equal(await page.locator('.hit').count(), 3);
  writeState(dir, 'exploration', pages(4));
  await until(async () => await page.locator('.hit').count() === 4);
  assert.deepEqual(errors, []);
});

test('the same tab stays the board while the agent works on what was sent, until the person is finished', async t => {
  const dir = await project(), server = await live(t, dir);
  writeState(dir, 'workflows', { workflows: [recorded('a')] });
  const { page, errors, loads } = await watch(t, server.url);
  await page.locator('#labels .place').getByText('Flow a').waitFor();
  await until(async () => (await serving(dir)).watching);
  const review = () => { const out = [], child = spawn(process.execPath, [CLI, 'review', '--dir', dir], { env: { ...process.env, PATH: '' } }); t.after(() => child.kill()); child.stdout.on('data', d => out.push(d)); return { out, exit: new Promise(r => child.once('exit', r)) }; };
  const cli = (...args) => { const r = spawnSync(process.execPath, [CLI, ...args, '--dir', dir], { encoding: 'utf8' }); return r.stdout + r.stderr; };
  const { out, exit } = review(), dock = page.locator('#dock');
  await page.getByRole('button', { name: /^Start with/ }).click();
  assert.match(out.join(''), new RegExp(`127.0.0.1:${server.port}/`));
  await page.getByRole('textbox', { name: /^Anything else about/ }).fill('Too many screens');
  await dock.getByRole('button', { name: 'Send now' }).click();
  await exit;
  assert.match(out.join(''), /"status": "sent".*Too many screens/s);
  await dock.getByRole('heading', { name: 'Sent. Your agent is on this one now' }).waitFor();
  assert.match(cli('done', 'a'), /Test it first/);
  assert.match(cli('assign', 'a'), /5 assignments/);
  await dock.getByText('Testing, 0 of 5 checks done').waitFor();
  for (const { id } of readState(dir, 'assignments').assignments) result(dir, id);
  assert.match(cli('done', 'a'), /a went back to the person/);
  await dock.getByRole('heading', { name: 'Done', exact: true }).waitFor();
  const second = review();
  await dock.getByRole('button', { name: 'All workflows' }).click(); await dock.getByRole('button', { name: 'Finish the review' }).click();
  await second.exit;
  assert.match(second.out.join(''), /"status": "finished"/);
  await dock.getByText('Testing is done. Writing the report').waitFor();
  assert.equal(loads(), 1); assert.deepEqual(errors, []);
});

test('undo never brings back an answer that was sent', async t => {
  const dir = await project(), server = await live(t, dir);
  writeState(dir, 'workflows', { workflows: [recorded('a'), recorded('b')] });
  const { page, errors } = await watch(t, server.url), dock = page.locator('#dock');
  const child = spawn(process.execPath, [CLI, 'review', '--no-open', '--dir', dir]); t.after(() => child.kill()); const exit = new Promise(r => child.once('exit', r));
  await page.getByRole('button', { name: /^Start with/ }).click();
  await dock.getByRole('button', { name: 'Save, send later' }).click();
  await page.getByRole('button', { name: 'Undo: Flow a, saved' }).waitFor();
  await page.keyboard.press('h'); await dock.getByRole('button', { name: 'Send it' }).click(); await dock.getByRole('button', { name: 'Send it' }).click();
  await exit;
  await dock.getByRole('heading', { name: '1 for you, while your agent works on “Flow a”' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Undo/ }).count(), 0);
  await page.keyboard.press('z');
  await sleep(300);
  await page.locator('#labels .place').filter({ hasText: 'Flow a' }).getByText('Getting ready to test').waitFor();
  assert.deepEqual(errors, []);
});

/** Approves every workflow and hands out the tests. */
function approved(dir, ...ids) {
  const workflows = ids.map(recorded); writeState(dir, 'exploration', pages(2)); writeState(dir, 'workflows', { workflows });
  writeState(dir, 'approval', { status: 'approved', hash: workflowHash(workflows), notes: '', decisions: Object.fromEntries(ids.map(id => [id, { verdict: 'right', comment: '', testCurrent: true }])) });
  return assign(dir);
}
const result = (dir, assignmentId, outcome = 'passed') => writeState(dir, `results/${assignmentId}`, { assignmentId, by: 'tester-1', outcome, notes: 'Looked' });
const finding = (dir, id, assignmentId, more = {}) => writeState(dir, `findings/${id}`, { id, assignmentId, kind: 'bug', title: `Problem ${id}`, severity: 'high', steps: ['Open it'], expected: 'It works', actual: 'It does not', evidence: ['Saw it'], foundBy: 'tester-1', ...more });
const repeated = (by = 'tester-2', did = true) => ({ reproduction: { by, reproduced: did, notes: 'Tried it' } });

test('a bug on the live page counts only when the report would count it', async () => {
  const dir = await project(); approved(dir, 'a', 'b');
  finding(dir, 'new', 'a--edge'); finding(dir, 'sure', 'a--edge', repeated()); finding(dir, 'alone', 'a--edge', repeated('tester-1')); finding(dir, 'gone', 'a--edge', repeated('tester-2', false)); finding(dir, 'hard', 'b--ux', { kind: 'ux' });
  result(dir, 'a--edge', 'issues');
  writeFileSync(join(dir, '.uxmate', 'findings', 'half.json'), '{"id": "ha');
  const { a, b } = testing(dir), state = Object.fromEntries([...a.found, ...b.found].map(f => [f.id, f.state]));
  assert.deepEqual(state, { new: 'checking', sure: 'confirmed', alone: 'checking', gone: 'unconfirmed', hard: 'ux' });
  assert.deepEqual(a.checks.map(c => c.outcome), [null, null, 'issues', null, null]);
  assert.equal(progress(dir).doing, 'Testing: 1 of 10 checks done');
  assert.equal(progress(dir).note, 'So far: 1 confirmed bug, 2 possible bugs to repeat, 1 idea.');
});

test('the report is only being written once no bug is left to repeat', async () => {
  const dir = await project(), jobs = approved(dir, 'a');
  finding(dir, 'x', 'a--edge'); finding(dir, 'y', 'a--edge');
  for (const j of jobs) result(dir, j.id, j.id === 'a--edge' ? 'issues' : 'passed');
  assert.equal(progress(dir).doing, 'Checks are done. 2 possible bugs not repeated yet');
  finding(dir, 'x', 'a--edge', repeated()); finding(dir, 'y', 'a--edge', repeated('tester-2', false));
  assert.equal(progress(dir).doing, 'Testing is done. Writing the report');
  finding(dir, 'z', 'a--edge'); writeState(dir, 'line', { run: 1, open: false, finished: true, items: [] });
  assert.equal(progress(dir).doing, 'Testing is done. Writing the report', 'the person finished, so nobody repeats it any more');
});

test('a workflow says all checks passed only when they did', async t => {
  const dir = await project(), { url } = await live(t, dir), jobs = approved(dir, 'a', 'b'), { page } = await watch(t, url), tile = name => page.locator('.place', { hasText: name });
  for (const j of jobs) result(dir, j.id, j.id === 'b--edge' ? 'blocked' : 'passed');
  await tile('Flow a').getByText('All checks passed').waitFor(); await tile('Flow b').getByText('1 could not finish', { exact: true }).waitFor();
});

test('checks and findings land on their workflow, and the tab becomes the report', async t => {
  const dir = await project(), { url } = await live(t, dir), jobs = approved(dir, 'a', 'b'), { page, errors } = await watch(t, url), tray = page.locator('.place', { hasText: 'Flow a' });
  await tray.getByText('0 of 5 checks done').waitFor();
  finding(dir, 'x', 'a--edge'); result(dir, 'a--edge', 'issues');
  await tray.getByText('1 of 5 checks done, 1 possible bug').waitFor();
  finding(dir, 'x', 'a--edge', { title: '<img src=x onerror=alert(1)>', ...repeated() });
  await tray.getByText('1 of 5 checks done, 1 bug', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Results' }).click();
  await page.locator('#dialog').getByText('Confirmed bug, high severity').waitFor(); await page.locator('#dialog').getByText('<img src=x onerror=alert(1)>').waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  for (const j of jobs) if (j.id !== 'a--edge') result(dir, j.id);
  await page.locator('#dock').getByText('Testing is done. Writing the report').waitFor();
  finish(dir);
  await page.waitForURL(/\/report\?.*#findings$/); await page.getByRole('heading', { name: '<img src=x onerror=alert(1)>' }).first().waitFor();
  await page.getByRole('button', { name: 'Workflows' }).click(); await page.frameLocator('#board').getByText('Flow a').first().waitFor();
  assert.deepEqual(errors, []);
});

test('an audit that ends while Results is open becomes the report once it is closed', async t => {
  const dir = await project(), { url } = await live(t, dir); approved(dir, 'a');
  const { page } = await watch(t, url);
  await page.getByRole('button', { name: 'Results' }).click(); await page.locator('#dialog').getByText('Testing so far').waitFor();
  for (const lens of ['ux', 'happy', 'edge', 'accessibility', 'device']) result(dir, `a--${lens}`);
  finish(dir);
  await page.locator('#dock').getByText('The audit is finished').waitFor({ state: 'attached' }); await sleep(1500);
  assert.doesNotMatch(page.url(), /report/);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.waitForURL(/\/report\?.*#findings$/);
});

test('the end of the audit offers the report to someone who is looking at something else', async t => {
  const dir = await project(), { url } = await live(t, dir); approved(dir, 'a');
  const { page } = await watch(t, url);
  await page.locator('.place').click(); await page.getByRole('button', { name: 'Follow' }).waitFor();
  for (const lens of ['ux', 'happy', 'edge', 'accessibility', 'device']) result(dir, `a--${lens}`);
  finish(dir);
  const open = page.getByRole('button', { name: 'Open the report' }); await open.waitFor(); await sleep(1500);
  assert.doesNotMatch(page.url(), /report/);
  await open.click(); await page.waitForURL(/\/report\?/);
});

test('a quiet audit says so instead of looking busy, and a lost page explains itself', async t => {
  const dir = await project(), { url } = await live(t, dir);
  quietFor(dir, 4);
  const { page } = await watch(t, url, { motion: true });
  await page.locator('#dock').getByText('Last activity 4 minutes ago').waitFor();
  quietFor(dir, 11);
  await page.locator('#dock').getByText('Nothing new for 11 minutes').waitFor();
  assert.equal(await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && a.animationName).length), 0);
  await page.route('**/pulse*', r => r.abort());
  await page.locator('#dock').getByText('The live page has stopped').waitFor({ timeout: 25000 });
});

test('a damaged memory file is named on the page, during the audit and the review, until it is repaired', async t => {
  const dir = await project(), { url } = await live(t, dir), memory = join(dir, '.uxmate', 'memory.json');
  writeState(dir, 'memory', loadMemory(dir));
  const { page, errors } = await watch(t, url), dock = page.locator('#dock'), good = readFileSync(memory, 'utf8'), told = dock.getByText('.uxmate/memory.json'); page.setDefaultTimeout(8000);
  writeFileSync(memory, good.slice(0, -9)); await told.waitFor();
  writeFileSync(memory, good); await told.waitFor({ state: 'detached' });
  writeState(dir, 'workflows', { workflows: [recorded('a')] }); openLine(dir);
  await page.getByRole('button', { name: /Start with/ }).waitFor();
  writeFileSync(memory, good.slice(0, -9)); await told.waitFor();
  assert.equal(await page.locator('.hit').count() > 0, true);
  // An answer that is refused meanwhile says why, but the damaged file is still what to repair first.
  await page.getByRole('button', { name: /Start with/ }).click();
  const refused = page.waitForResponse(r => r.url().includes('/send')); await dock.getByRole('button', { name: 'Send now' }).click();
  assert.equal((await refused).status(), 409); await sleep(1500); assert.equal(await told.count(), 1);
  writeFileSync(memory, good); await told.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  // The review can also run without the background page, and says the same.
  const alone = await startReview(dir), pulse = async () => (await (await fetch(alone.url.replace('/?', '/pulse?'))).json()).damaged; t.after(alone.close);
  assert.equal(await pulse(), undefined); writeFileSync(memory, good.slice(0, -9)); assert.equal(await pulse(), true);
});

test('reduced motion leaves nothing moving', async t => {
  const dir = await project(), { url } = await live(t, dir), { page } = await watch(t, url);
  assert.equal(await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length), 0);
});

test('only this machine, with the right token, can follow the audit', async t => {
  const dir = await project(), { port } = await live(t, dir), at = `http://127.0.0.1:${port}`;
  for (const path of ['', 'pulse', 'live', 'data', 'first', 'report']) for (const query of ['', '?t=wrong']) assert.ok((await fetch(`${at}/${path}${query}`)).status >= 400, path);
  assert.ok((await fetch(`${at}/handover?t=wrong`, { method: 'POST' })).status >= 400);
  assert.ok(await serving(dir));
});

test('the page closes itself when nobody needs it, or its project is gone', async () => {
  // Long enough that a slow machine sees the page before it closes. In the second case only the missing project can close it in time.
  const cases = [[{ idle: 3000 }, dir => age(dir, 5)], [{ idle: 60000 }, dir => rmSync(join(dir, '.uxmate'), { recursive: true })]];
  await Promise.all(cases.map(async ([options, then]) => {
    const dir = await project(), ended = serveLive(dir, options);
    await until(() => serving(dir)); then(dir);
    await Promise.race([ended, sleep(20000).then(() => assert.fail('still running'))]);
  }));
});

test('nothing on the live page covers or cuts off anything else, at any size', async t => {
  const long = 'Compare two suppliers, agree on a price, and send the contract to everyone who has to sign it';
  const stages = [['reading', () => {}], ['exploring', dir => writeState(dir, 'inventory', inventory)], ['finding', dir => writeState(dir, 'exploration', star(17))],
    ['recording', dir => writeState(dir, 'workflows', { workflows: [{ ...recorded('a'), title: long, goal: long }, recorded('b'), flow('c')] })],
    ['testing', dir => {
      const workflows = [{ ...recorded('a'), title: long, goal: long }, recorded('b'), recorded('c')]; writeState(dir, 'workflows', { workflows });
      writeState(dir, 'approval', { status: 'approved', hash: workflowHash(workflows), notes: '', decisions: Object.fromEntries(workflows.map(w => [w.id, { verdict: 'right', comment: '', testCurrent: true }])) });
      assign(dir); for (const lens of ['ux', 'happy']) result(dir, `a--${lens}`);
      for (const n of [1, 2, 3]) { finding(dir, `x${n}`, 'a--edge', repeated()); finding(dir, `y${n}`, 'a--edge'); finding(dir, `z${n}`, 'a--ux', { kind: 'ux' }); }
    }], ['stuck', dir => quietFor(dir, 700)]];
  const dir = await project(), { url } = await live(t, dir), found = [];
  const sizes = [[1920, 1080], [1280, 720], [1000, 640], [768, 1024], [390, 844], [320, 568]];
  const open = await Promise.all(sizes.map(async ([width, height]) => ({ at: `${width}x${height}`, ...await watch(t, url, { width, height }) })));
  for (const [name, change] of stages) {
    change(dir); await sleep(name === 'reading' ? 200 : 2500);
    // The view follows the workflow being recorded, so go back to the top, where nothing is halfway under a bar.
    if (name === 'recording' || name === 'testing') { for (const { page } of open) { await page.mouse.move(160, 200); await page.mouse.wheel(0, -4000); } await sleep(800); }
    for (const { page, at } of open) {
      found.push(...await page.evaluate(() => { const at = [...document.querySelectorAll('#dock .track li > span, #dock .nth, #dock .when, #dock .q')].filter(e => e.offsetWidth > 1).map(e => { const r = document.createRange(); r.selectNodeContents(e); return [e.textContent, r.getBoundingClientRect()]; }); return at.flatMap(([a, x], i) => at.slice(i + 1).filter(([, y]) => x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1).map(([b]) => `${a} covers ${b}`)); }).then(all => all.map(b => `${name} ${at}: ${b}`)));
      const bad = await page.evaluate(collisions);
      const early = name === 'reading' || name === 'exploring';
      found.push(...bad.filter(b => !early || b !== 'nothing is on the stage').map(b => `${name} ${at}: ${b}`));
      found.push(...await page.evaluate(() => {
        const out = [], box = q => document.querySelector(q)?.getBoundingClientRect(), dock = box('#dock');
        if (document.documentElement.scrollWidth > innerWidth) out.push('scrolls sideways');
        for (const el of document.querySelectorAll('#dock .turn, #dock .q *, #dock .acts *, #dock .track li > span:not(.sr), #dock .nth, #dock .when *')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > dock.right || r.bottom > dock.bottom + 1 || r.top < dock.top - 1)) out.push(`${el.textContent} leaves the panel`); }
        if (!document.querySelector('#wait').hidden) for (const el of document.querySelectorAll('#wait .frame')) { const r = el.getBoundingClientRect(); if (r.width && (r.bottom > dock.top || r.top < 60)) out.push('a frame runs under a bar'); }
        return out;
      }).then(all => all.map(b => `${name} ${at}: ${b}`)));
    }
    if (process.env.SHOTS) for (const { page, at } of open) await page.screenshot({ path: join(process.env.SHOTS, `${name}-${at}.png`) });
  }
  // The sign-in prompt, in each of its states, on the same page.
  for (const signIn of [{ state: 'needed', problem: '' }, { state: 'needed', problem: 'You signed in, but the app asked again in a new window. It may keep the sign-in only in the one tab, which cannot be reused.' }, { state: 'open', problem: '' }, { state: 'open', checking: true, problem: '' }, { state: 'done', problem: '' }]) {
    await Promise.all(open.map(async ({ page, at }) => {
      await page.route('**/pulse*', async r => { const got = await (await r.fetch()).json(); await r.fulfill({ json: { live: { ...got.live, quiet: 0, stage: 0, signIn: { ...signIn, url: 'https://auth.a-rather-long-practice-name.example.com/sign-in' } } } }); });
      await page.waitForTimeout(1300);
      found.push(...await page.evaluate(() => {
        const out = [], dock = document.querySelector('#dock').getBoundingClientRect(), kids = [...document.querySelectorAll('#dock .turn, #dock .q > *, #dock .acts > *, #dock .track li > span, #dock .nth, #dock .when')];
        for (const el of document.querySelectorAll('#dock .turn, #dock .q *, #dock .acts *, #dock .track li > span:not(.sr), #dock .nth, #dock .when *')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > dock.right + 1 || r.left < dock.left - 1 || r.bottom > dock.bottom + 1 || r.top < dock.top - 1)) out.push(`${el.textContent} leaves the panel`); }
        const card = document.querySelector('#signin .gate'), room = document.querySelector('#signin');
        if (card) { if (room.getBoundingClientRect().bottom > dock.top + 1) out.push('the card runs under the panel'); const c = card.getBoundingClientRect(), all = [...card.querySelectorAll('h2, p, input, button')].filter(e => e.offsetWidth); if (c.left < 0 || c.right > innerWidth) out.push('the card runs off the side'); if (innerHeight >= 640 && room.scrollHeight > room.clientHeight + 1) out.push(`the card does not fit by ${room.scrollHeight - room.clientHeight}`);
          for (const el of all) if (el.scrollWidth > el.clientWidth + 1 && el.tagName !== 'INPUT') out.push(`${el.textContent} is cut off`);
          for (const a of all) for (const b of all) { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); if (a !== b && x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) out.push(`${a.textContent} covers ${b.textContent}`); } }
        for (const a of kids) for (const b of kids) { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); if (a !== b && x.width && y.width && x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) out.push(`${a.textContent} covers ${b.textContent}`); }
        return out;
      }).then(all => all.map(b => `${signIn.state} ${at}: ${b}`)));
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `signin-${signIn.checking ? 'checking' : signIn.state}${signIn.problem ? '-problem' : ''}-${at}.png`) });
      await page.unrouteAll({ behavior: 'wait' });
    }));
  }
  assert.deepEqual([...new Set(found)], []);
});
