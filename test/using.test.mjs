import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { acceptDesign, designData, finishDesign, withdrawDesign } from '../skills/uxmate/scripts/lib/designing.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { finish } from '../skills/uxmate/scripts/lib/finish.mjs';
import { onlyDesign, openLine } from '../skills/uxmate/scripts/lib/line.mjs';
import { beginAudit } from '../skills/uxmate/scripts/lib/live.mjs';
import { loadMemory } from '../skills/uxmate/scripts/lib/memory.mjs';
import { differ } from '../skills/uxmate/scripts/lib/pictures.mjs';
import { nextStep, reviewRoutes, roundOf } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { answerUse, photographAfter, photographBefore, useData, useDesign, useWaits, withdrawUse } from '../skills/uxmate/scripts/lib/using.mjs';
import { designFor, flow, projectWith, tempDir, tempProject } from './helpers.mjs';

const CLI = new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url).pathname;
const run = (dir, ...args) => new Promise(done => { let out = ''; const p = spawn(process.execPath, [CLI, ...args], { cwd: dir }); for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d; }); p.on('close', code => done({ code, out })); });
/** A project whose design system is written, and what the board sends to use it. */
const project = () => { const dir = projectWith([flow('a')]); designFor(dir); openLine(dir); accepted(dir); return { dir, of: designData(dir).sent.sentAt }; };
const accepted = (dir, more = {}) => { acceptDesign(dir, { hash: designData(dir).hash, ...more }); nextStep(dir); finishDesign(dir); };
const shot = { url: 'http://localhost:3000/', title: 'Home', before: { desktop: 'shots/design/1/desktop/001.png' } };
/** Stands in for the commands that take the pictures. */
const pictured = (dir, more = {}) => writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'ready', screens: [{ ...shot, after: { desktop: 'shots/design/2/desktop/001.png' }, changed: { desktop: 0.1 } }], ...more });

test('the agent is asked to use the design system only after the person said yes, until it is done', () => {
  const { dir, of } = project(), was = JSON.stringify(roundOf(dir));
  assert.equal(nextStep(dir), null); assert.equal(useData(dir), null);
  assert.throws(() => useDesign(dir, { of: 'another' }), /changed in the meantime/); assert.throws(() => useDesign(dir, {}), /changed in the meantime/);
  useDesign(dir, { of }); assert.notEqual(JSON.stringify(roundOf(dir)), was, 'the board hears of it');
  assert.throws(() => useDesign(dir, { of }), /already sent/);
  const step = nextStep(dir); assert.equal(step.status, 'design-use'); assert.equal(step.ask, 'use'); assert.match(step.todo[0], /--before/);
  assert.deepEqual(step.change.filter(c => c.kind === 'size'), [{ kind: 'size', what: 'text size', from: '14.5px', to: '15px', name: 'body' }, { kind: 'size', what: 'text size', from: '14px', to: '15px', name: 'body' }]);
  assert.deepEqual(nextStep(dir), step, 'a session that was cut off gets it again');
  assert.throws(() => withdrawUse(dir, useData(dir)), /already started/);
});

test('kinds the person kept are not changed on the screens either', () => {
  const dir = projectWith([flow('a')]); designFor(dir); openLine(dir); accepted(dir, { keep: ['size'] });
  useDesign(dir, { of: designData(dir).sent.sentAt }); assert.deepEqual(nextStep(dir).change.map(c => c.kind), ['fill', 'line']);
});

test('the person keeps the new look, has some of it fixed, or has it all put back', () => {
  const { dir, of } = project(); useDesign(dir, { of }); nextStep(dir); pictured(dir);
  assert.equal(nextStep(dir), null, 'it is the person’s turn'); assert.equal(useWaits(dir), false);
  const { sentAt } = useData(dir); assert.throws(() => answerUse(dir, { ask: 'keep', sentAt: 'earlier' }), /new pictures/);
  assert.throws(() => answerUse(dir, { ask: 'fix', sentAt, notes: { [shot.url]: ' ', '/gone': 'x' } }), /what is off/); assert.throws(() => answerUse(dir, { sentAt }), /Say if it stays/);
  answerUse(dir, { ask: 'fix', sentAt, notes: { [shot.url]: ' Too pale ' } });
  const back = withdrawUse(dir, useData(dir)); assert.deepEqual(back, { back: true, notes: { [shot.url]: 'Too pale' } }); assert.equal(useData(dir).state, 'ready');
  assert.deepEqual(withdrawUse(dir, useData(dir)), {}, 'there is nothing to take back twice');
  answerUse(dir, { ask: 'fix', sentAt: useData(dir).sentAt, notes: { [shot.url]: 'Too pale' } });
  const step = nextStep(dir); assert.deepEqual(step.off, [{ screen: shot.url, note: 'Too pale' }]); assert.equal(step.change, undefined);
  pictured(dir); answerUse(dir, { ask: 'undo', sentAt: useData(dir).sentAt }); assert.equal(nextStep(dir).ask, 'undo'); pictured(dir, { state: 'back' });
  useDesign(dir, { of }); assert.equal(useData(dir).screens, undefined, 'it can be tried again, with new pictures');
  withdrawUse(dir, useData(dir)); assert.equal(useData(dir), null);
  useDesign(dir, { of }); nextStep(dir); pictured(dir); answerUse(dir, { ask: 'keep', sentAt: useData(dir).sentAt }); assert.equal(useData(dir).state, 'done'); assert.equal(nextStep(dir), null);
});

test('neither the review nor the audit can end while screens are being changed', async () => {
  const { dir, of } = project(); useDesign(dir, { of }); writeState(dir, 'assignments', { assignments: [] });
  assert.throws(() => finish(dir), /on their screens, and that is not done/);
  let said; const body = { async *[Symbol.asyncIterator]() { yield JSON.stringify({ run: 1 }); } };
  await reviewRoutes(dir)['POST /finish'](body, (status, why) => { said = [status, why]; }); assert.deepEqual(said, [409, 'Your agent is still changing your screens. Look at them first.']);
});

test('a new audit forgets what was not started, and remembers screens that were changed', async () => {
  const next = [beginAudit, d => writeState(d, 'memory', { ...loadMemory(d), run: loadMemory(d).run + 1 })];
  for (const go of next) for (const [act, left] of [[() => {}, undefined], [nextStep, undefined], [d => { nextStep(d); pictured(d); }, 'done'], [d => { nextStep(d); pictured(d); answerUse(d, { ask: 'undo', sentAt: useData(d).sentAt }); }, 'done'], [d => { nextStep(d); pictured(d, { state: 'back' }); }, 'back']]) {
    const { dir, of } = project(); useDesign(dir, { of }); act(dir); await go(dir); openLine(dir);
    assert.equal(useData(dir)?.state, left); assert.equal(nextStep(dir), null);
  }
});

test('another design system starts without the pictures of the one before it', async () => {
  const { dir, of } = project(); useDesign(dir, { of }); nextStep(dir); pictured(dir, { state: 'done' });
  writeState(dir, 'design', { ...readState(dir, 'design'), spaces: [] }); acceptDesign(dir, { hash: designData(dir).hash });
  assert.equal(useData(dir), null); assert.throws(() => useDesign(dir, { of }), /changed in the meantime/);
  await beginAudit(dir); assert.equal(useData(dir).state, 'done', 'the new one was never written, so the first is still in use'); openLine(dir);
  acceptDesign(dir, { hash: designData(dir).hash }); withdrawDesign(dir, designData(dir).sent); assert.equal(useData(dir).state, 'done');
  accepted(dir); assert.equal(useData(dir), null); useDesign(dir, { of: designData(dir).sent.sentAt }); assert.equal(nextStep(dir).ask, 'use');
});

test('pictures count as different only where a person could see it', async t => {
  const dir = tempDir(), browser = await launchBrowser(dir), page = await browser.newPage({ viewport: { width: 100, height: 100 } }); t.after(() => browser.close());
  const draw = async (name, color, tall = 100) => { await page.setViewportSize({ width: 100, height: tall }); await page.setContent(`<body style="margin:0;background:#ffffff"><div style="width:50px;height:50px;background:${color}">`); const f = join(dir, name); writeFileSync(f, await page.screenshot()); return f; };
  const one = await draw('1.png', '#f0e2fa'); assert.equal(await differ(page, one, await draw('2.png', '#f0e2fa')), 0); assert.equal(await differ(page, one, await draw('3.png', '#f3e5fc')), 0);
  assert.equal(await differ(page, one, await draw('4.png', '#d0e2fa')), 0.25); assert.equal(await differ(page, one, await draw('5.png', '#f0e2fa', 200)), 0.5, 'a longer page');
});

test('every screen is pictured before and after, and old values left behind are caught', async t => {
  let css = { size: '14px', low: '#111111' }, lost = false;
  const app = createServer((q, r) => { if (lost && q.url === '/two') return void q.socket.destroy(); r.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${q.url}</title><meta name="viewport" content="width=device-width"><style>body{margin:0;font:15px Arial;color:#17211d}</style>${q.url === '/two' ? `<h1>Two</h1><p style="margin-top:1500px;background:${css.low}">Far below</p>` : `<style>b{font-size:${css.size}}</style><b>Home</b><a href="/two">Two</a>`}`); });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phones: ['iphone-se'] }); await crawl(dir, readState(dir, 'config')); const seen = readState(dir, 'styles/crawl');
  designFor(dir); onlyDesign(dir); openLine(dir); accepted(dir); writeState(dir, 'styles/crawl', seen);
  assert.match((await run(dir, 'design', '--before')).out, /has not asked for/);
  useDesign(dir, { of: designData(dir).sent.sentAt }); await assert.rejects(photographBefore(dir), /has not asked for/, 'the agent takes it first'); nextStep(dir);
  assert.match((await run(dir, 'design', '--after')).out, /no pictures from before/);
  assert.match((await run(dir, 'design', '--before')).out, /Took pictures of 2 screens/);
  const before = useData(dir).screens; assert.deepEqual(before.map(s => Object.keys(s.before)), [['desktop', 'phone'], ['desktop', 'phone']]);
  assert.match((await run(dir, 'design', '--before')).out, /as they are/); assert.deepEqual(useData(dir).screens, before);
  const folders = () => readdirSync(join(dir, '.uxmate', 'shots', 'design')).length;
  css.low = '#ff0000'; assert.match((await run(dir, 'design', '--after')).out, /The text size 14px is still on \/\. It becomes 15px, "body"/); assert.equal(folders(), 1); assert.equal(useData(dir).state, 'working');
  css.size = '15px'; lost = true; await assert.rejects(photographAfter(dir), /\/two opened before on desktop, and not now/); lost = false;
  assert.deepEqual(await photographAfter(dir), { screens: 2, different: 2 }); assert.equal(folders(), 2);
  const [home, two] = useData(dir).screens; assert.ok(home.changed.desktop > 0 && two.changed.desktop > 0 && two.changed.phone > 0, 'also below the window'); for (const s of [home, two]) for (const f of [...Object.values(s.before), ...Object.values(s.after)]) assert.ok(existsSync(join(dir, '.uxmate', f)), f);
  answerUse(dir, { ask: 'undo', sentAt: useData(dir).sentAt }); nextStep(dir);
  css = { size: '14px', low: '#ff0000' }; await assert.rejects(photographAfter(dir), /Not everything is back:\n- http\S+\/two still looks different/);
  css.low = '#111111'; await photographAfter(dir); assert.equal(useData(dir).state, 'back'); assert.equal(folders(), 2);
});
