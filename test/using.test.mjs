import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { acceptDesign, designData, finishDesign, withdrawDesign } from '../skills/uxmate/scripts/lib/designing.mjs';
import { launchBrowser, openWeb } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { finish } from '../skills/uxmate/scripts/lib/finish.mjs';
import { onlyDesign, openLine } from '../skills/uxmate/scripts/lib/line.mjs';
import { beginAudit } from '../skills/uxmate/scripts/lib/live.mjs';
import { loadMemory } from '../skills/uxmate/scripts/lib/memory.mjs';
import { compare, differ, standOut } from '../skills/uxmate/scripts/lib/pictures.mjs';
import { report } from '../skills/uxmate/scripts/lib/report.mjs';
import { nextStep, reviewRoutes, roundOf, startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { answerUse, photographAfter, photographBefore, useData, useDesign, useWaits, withdrawUse } from '../skills/uxmate/scripts/lib/using.mjs';
import { allDone, designFor, flow, projectWith, tempDir, tempProject } from './helpers.mjs';

const CLI = new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url).pathname;
const run = (dir, ...args) => new Promise(done => { let out = ''; const p = spawn(process.execPath, [CLI, ...args], { cwd: dir }); for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d; }); p.on('close', code => done({ code, out })); });
/** A project whose design system is written, and what the board sends to use it. */
const project = () => { const dir = projectWith([flow('a')]); designFor(dir); openLine(dir); accepted(dir); return { dir, of: designData(dir).sent.sentAt }; };
const accepted = (dir, more = {}) => { acceptDesign(dir, { hash: designData(dir).hash, ...more }); nextStep(dir); finishDesign(dir); };
const shot = { url: 'http://localhost:3000/', title: 'Home', before: { desktop: 'shots/_design/1/desktop/001.png' } };
/** Stands in for the commands that take the pictures. */
const pictured = (dir, more = {}) => writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'ready', screens: [{ ...shot, after: { desktop: 'shots/_design/2/desktop/001.png' }, changed: { desktop: 0.1 } }], ...more });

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
  const back = withdrawUse(dir, useData(dir)); assert.deepEqual(back, { back: true, notes: { [shot.url]: 'Too pale' } }); assert.deepEqual([useData(dir).state, useData(dir).ask, useData(dir).notes], ['ready', 'use', {}], 'pictures taken again are not those of the request that was taken back');
  assert.deepEqual(withdrawUse(dir, useData(dir)), {}, 'there is nothing to take back twice');
  answerUse(dir, { ask: 'fix', sentAt: useData(dir).sentAt, notes: { [shot.url]: 'Too pale' } });
  const step = nextStep(dir); assert.deepEqual(step.off, [{ screen: shot.url, note: 'Too pale' }]); assert.equal(step.change, undefined);
  pictured(dir); answerUse(dir, { ask: 'undo', sentAt: useData(dir).sentAt }); assert.equal(nextStep(dir).ask, 'undo'); pictured(dir, { state: 'back' });
  useDesign(dir, { of }); assert.equal(useData(dir).screens, undefined, 'it can be tried again, with new pictures');
  withdrawUse(dir, useData(dir)); assert.equal(useData(dir).state, 'back');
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

test('the person looks at each screen before and after, says what is off, and keeps the rest', async t => {
  const { dir } = project(), review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' }); t.after(async () => { await browser.close(); await review.close(); });
  const dock = page.locator('#dock'), at = name => dock.getByRole('heading', { name }).waitFor(), press = name => dock.getByRole('button', { name }).click(), open = async () => { await page.goto(review.url); await page.locator('html[data-ready]').waitFor(); await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click(); };
  await open(); await at('Use it on your screens?'); await press('Yes, use it'); assert.equal((await review.done).status, 'design-use'); await at('Your agent is changing your screens'); await page.getByRole('heading', { name: /^What .* looks like/ }).waitFor();
  // Had the agent been busy, it could still be taken back.
  writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'waiting' }); await press('Take it back'); await at('Use it on your screens?'); assert.equal(useData(dir), null);
  await press('Yes, use it'); await at('Sent. It is in line'); nextStep(dir); await at('Your agent is changing your screens');
  const url = p => `http://localhost:3000${p}`, both = p => ({ desktop: `shots/x/${p}.png`, phone: `shots/x/${p}.png` }), screen = (p, title, changed, more = {}) => ({ url: url(p), title, before: both('one'), after: both('two'), changed, ...more });
  const screens = [screen('/a', 'Small', { desktop: 0.1, phone: 0 }), screen('/b', 'Twice', { desktop: 0.4, phone: 0.2 }), screen('/c?x=1', 'Twice', { desktop: 0.2, phone: 0.1 }), screen('/d', 'Same', { desktop: 0, phone: 0.3 }), screen('/e', 'Gone', {}, { after: {} })];
  const ready = (more = {}) => writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'ready', screens, missing: [url('/lost')], sentAt: new Date().toISOString(), ...more }); ready({ note: 'The tag stays small.' });
  await at('Do your screens still look right?'); const names = () => page.locator('.screens h3').allTextContents();
  assert.deepEqual(await names(), ['Gone', '/b Twice', '/c?x=1 Twice', 'Small']); for (const said of ['1 other screen looks the same.', 'Not pictured: /lost.', 'This screen is not there any more.', 'Your agent says: “The tag stays small.”']) await page.locator('.screens').getByText(said).waitFor();
  await page.getByRole('button', { name: 'Phone', exact: true }).click(); assert.deepEqual(await names(), ['Gone', 'Same', '/b Twice', '/c?x=1 Twice']);
  await page.getByRole('button', { name: 'Something’s off: Same' }).click(); await page.keyboard.type('Too pale'); await dock.getByRole('button', { name: 'Send 1 note' }).waitFor();
  await page.getByRole('button', { name: 'Desktop', exact: true }).click(); assert.deepEqual((await names()).at(-1), 'Same', 'a screen with a note stays'); await open(); await dock.getByRole('button', { name: 'Send 1 note' }).waitFor();
  // Both pictures are in the same place when one is looked at closer.
  await page.getByRole('button', { name: 'Look closer at Small, before' }).click(); const large = page.getByRole('dialog', { name: 'Small' }); assert.match(await large.locator('img').getAttribute('src'), /one\.png/);
  await large.getByRole('button', { name: 'After', exact: true }).click(); assert.match(await large.locator('img').getAttribute('src'), /two\.png/); await page.keyboard.press('Escape');
  await press('Send 1 note'); await at('Sent. It is in line'); await page.getByText('Your note: Too pale').waitFor(); assert.deepEqual(useData(dir).notes, { [url('/d')]: 'Too pale' });
  await press('Take it back'); await dock.getByRole('button', { name: 'Send 1 note' }).waitFor(); assert.equal(await page.getByRole('textbox', { name: 'What’s off? Same' }).inputValue(), 'Too pale');
  // Writing goes on where it was when new pictures arrive, and nothing is said about pictures nobody has seen.
  const box = page.getByRole('textbox', { name: 'What’s off? Same' }); await box.focus(); await box.evaluate(b => b.setSelectionRange(3, 3)); ready({ note: 'New ones' }); await page.getByText('New ones').waitFor(); await page.keyboard.type('!'); assert.equal(await box.inputValue(), 'Too! pale');
  await page.route('**/pulse*', r => r.abort()); ready(); await press('Send 1 note'); await dock.getByText(/changed in the meantime/).waitFor(); assert.equal(await box.inputValue(), 'Too! pale'); await page.unroute('**/pulse*');
  await press('Put it all back'); await at('Sent. It is in line'); await press('Take it back'); await dock.getByRole('button', { name: 'Send 1 note' }).waitFor(); await press('Put it all back'); await at('Sent. It is in line'); nextStep(dir); await at('Your agent is putting your screens back'); writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'back', note: 'The header differs.' });
  await at('Use it on your screens?'); await dock.getByText('Your agent put your screens back.').waitFor(); await page.getByText('Your agent says: “The header differs.”').waitFor(); await press('Yes, use it'); await at('Sent. It is in line'); nextStep(dir); ready(); await press('Yes, keep them'); await at('Your screens use your design system'); assert.equal(useData(dir).state, 'done');
});

test('a new proposal, or a later audit, never hides screens that are changing or wait to be looked at', async t => {
  const { dir, of } = project(); allDone(dir); writeState(dir, 'design-answer', { ...readState(dir, 'design-answer'), run: 9 }); useDesign(dir, { of }); nextStep(dir);
  const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' }), dock = page.locator('#dock'), at = name => dock.getByRole('heading', { name }).waitFor(), errors = []; page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await browser.close(); await review.close(); }); await page.goto(review.url); await at('Your agent is changing your screens');
  // One screen could not be pictured on a phone before, and it does open there now.
  const pic = 'shots/x/one.png'; writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'ready', missing: ['http://a/late'], screens: [{ url: 'http://a/', title: 'Home', before: { desktop: pic, phone: pic }, after: { desktop: pic, phone: pic }, changed: { desktop: 0.1, phone: 0.1 } }, { url: 'http://a/late', title: 'Late', before: { desktop: pic }, after: { desktop: pic, phone: pic }, changed: { desktop: 0.2 } }] });
  await at('Your screens are ready to look at'); writeState(dir, 'design', { ...readState(dir, 'design'), spaces: [] }); await dock.getByRole('button', { name: 'Take a look' }).click(); await at('Do your screens still look right?');
  assert.equal(await page.getByText('Not pictured').count(), 0); await page.getByRole('button', { name: 'Something’s off: Late' }).click(); await page.keyboard.type('x'); await page.getByRole('button', { name: 'Phone', exact: true }).click(); await page.getByText('Not pictured: /late. You wrote a note under Desktop.').waitFor(); assert.deepEqual(await page.locator('.screens h3').allTextContents(), ['Home']);
  // The next pictures are here, but what shows is still the last round, because another picture is loading.
  await page.route('**/shots/**', async r => { await new Promise(go => setTimeout(go, 1500)); await r.continue(); }); const loading = page.waitForRequest('**/three.png*'), all = readState(dir, 'workflows'); all.workflows[0].steps[0].screenshot = 'shots/x/three.png'; writeState(dir, 'design-use', { ...readState(dir, 'design-use'), sentAt: 'later' }); writeState(dir, 'workflows', all);
  await loading; await dock.getByRole('button', { name: 'Send 1 note' }).click(); await dock.getByText(/changed in the meantime/).waitFor(); assert.equal(useData(dir).state, 'ready'); assert.deepEqual(errors, []);
});

test('new pictures never hide a note or move the page, and nothing is called the same that is not', async t => {
  const { dir, of } = project(); allDone(dir); useDesign(dir, { of }); nextStep(dir);
  const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' }), dock = page.locator('#dock'); t.after(async () => { await browser.close(); await review.close(); });
  const tall = await browser.newPage({ viewport: { width: 400, height: 900 } }), png = await tall.screenshot(); await page.route('**/shots/y/**', async r => { await new Promise(go => setTimeout(go, 300)); await r.fulfill({ body: png, contentType: 'image/png' }); });
  const url = n => `http://localhost:3000/${n}`, round = (r, changed = () => ({ desktop: 0.1, phone: 0 }), after = f => ({ desktop: f, phone: f })) => writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'ready', note: `Round ${r}`, sentAt: `${r}`, screens: [1, 2, 3, 4].map(n => ({ url: url(n), title: `Screen ${n}`, before: { desktop: `shots/y/b${n}.png`, phone: `shots/y/b${n}.png` }, after: after(`shots/y/${r}-${n}.png`, n), changed: changed(n) })) });
  round(1); await page.goto(review.url); await dock.getByRole('button', { name: 'Take a look' }).click(); await page.getByRole('button', { name: 'Something’s off: Screen 3' }).click(); await page.keyboard.type('Too pale');
  const box = page.getByRole('textbox', { name: 'What’s off? Screen 3' }), loaded = async () => { for (let i = 0; i < 60 && !await page.evaluate(() => [...document.querySelectorAll('.screens .pair img')].slice(2, 6).every(i => i.naturalWidth)); i++) await page.waitForTimeout(100); }; for (const n of [1, 2, 3]) await page.getByRole('button', { name: `Look closer at Screen ${n}, after` }).scrollIntoViewIfNeeded(); await loaded(); await box.scrollIntoViewIfNeeded(); const y = (await box.boundingBox()).y;
  round(2); await page.getByText('Round 2').waitFor(); assert.ok(Math.abs((await box.boundingBox()).y - y) < 3, 'while they load'); await loaded(); assert.ok(Math.abs((await box.boundingBox()).y - y) < 3, 'and after');
  // The screen with the note is gone now. The note still shows, and can be taken away to keep the rest.
  round(3, () => ({ desktop: 0, phone: 0 }), (f, n) => n === 3 ? {} : { desktop: f, phone: f }); await page.getByText('Round 3').waitFor(); assert.equal(await box.inputValue(), 'Too pale'); await page.getByRole('button', { name: 'It is fine: Screen 3' }).click(); await dock.getByRole('button', { name: 'Yes, keep them' }).waitFor();
  await page.getByRole('button', { name: 'Look closer at Screen 3, before' }).click(); assert.equal(await page.getByRole('button', { name: 'After', exact: true }).count(), 0); await page.keyboard.press('Escape');
  // Only the phone changed, so the page starts there, and says so on the other size.
  round(4, () => ({ desktop: 0, phone: 0.2 })); await page.getByText('Round 4').waitFor(); assert.equal(await page.getByRole('button', { name: 'Phone', exact: true }).getAttribute('aria-pressed'), 'true'); await page.getByRole('button', { name: 'Desktop', exact: true }).click(); await page.getByText('Nothing changed on a desktop. Look at Phone.').waitFor();
  // Before anyone picks a size, new pictures of the other size leave the note where it is being written.
  await page.reload(); await page.getByRole('button', { name: 'Take a look' }).click().catch(() => {}); round(5); await page.getByText('Round 5').waitFor(); await page.getByRole('button', { name: 'Something’s off: Screen 1' }).click(); await page.keyboard.type('Hm');
  const use = readState(dir, 'design-use'); writeState(dir, 'design-use', { ...use, note: 'Round 6', sentAt: '6', screens: use.screens.map((s, i) => i ? { ...s, changed: { desktop: 0, phone: 0.3 } } : { ...s, before: { desktop: s.before.desktop }, changed: { desktop: 0 } }) }); await page.getByText('Round 6').waitFor(); await page.keyboard.type('m'); assert.equal(await page.getByRole('textbox', { name: 'What’s off? Screen 1' }).inputValue(), 'Hmm'); await page.getByText('Nothing changed on a desktop. Look at Phone.').waitFor();
});

test('pictures count as different only where a person could see it', async t => {
  const dir = tempDir(), browser = await launchBrowser(dir), page = await browser.newPage({ viewport: { width: 100, height: 100 } }); t.after(() => browser.close());
  const draw = async (name, color, tall = 100) => { await page.setViewportSize({ width: 100, height: tall }); await page.setContent(`<body style="margin:0;background:#ffffff"><div style="width:50px;height:50px;background:${color}">`); const f = join(dir, name); writeFileSync(f, await page.screenshot()); return f; };
  const one = await draw('1.png', '#f0e2fa'); assert.equal(await differ(page, one, await draw('2.png', '#f0e2fa')), 0); assert.equal(await differ(page, one, await draw('3.png', '#f3e5fc')), 0);
  assert.equal(await differ(page, one, await draw('4.png', '#d0e2fa')), 0.25); assert.equal(await differ(page, one, await draw('5.png', '#f0e2fa', 200)), 0.5, 'a longer page');
  assert.deepEqual((await compare(page, one, await draw('4.png', '#d0e2fa'))).ways, { '15,14,15>13,14,15': 0.25 });
});

test('a change on most screens does not count as one of a single screen', () => {
  const one = (key, ways) => [key, { changed: Object.values(ways).reduce((a, b) => a + b, 0), ways }], near = (all, want) => assert.deepEqual(standOut(all).map(([, n]) => n), want);
  near([one('months', { back: 0.9 }), one('list', { back: 0.5 }), one('delete', { back: 0.3, red: 0.01 })], [0, 0, 0.01]);
  near([one('a', { back: 0.5 }), one('b', { back: 0.3, red: 0.01 })], [0.5, 0.31]); // two are too few to say what most have
  near([one('a', { red: 0.01 }), one('b', { red: 0.02 }), one('c', {}), one('d', {}), one('e', {})], [0.01, 0.02, 0, 0, 0]); // most did not change
  const text = { ink: 0.03, paper: 0.03, size: 0.05 }; near([one('a', text), one('b', text), one('c', text), one('broken', { ink: 0.4, paper: 0.4, size: 0.1 })], [0, 0, 0, 0.62]);
});

test('screens the person wrote about come first with the note, and one that stands out before those that changed like all others', async t => {
  const { dir, of } = project(); allDone(dir); useDesign(dir, { of }); nextStep(dir);
  const both = p => ({ desktop: `shots/x/${p}.png` }), screen = (p, changed, own) => ({ url: `http://localhost:3000/${p}`, title: 'My app', before: both('one'), after: both('two'), changed: { desktop: changed }, own: { desktop: own } });
  writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'ready', screens: [screen('calendar', 0.9, 0), screen('tasks', 0.3, 0.01), screen('noted', 0, 0)], fixed: { 'http://localhost:3000/noted': 'Too pale' } });
  const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' }); t.after(async () => { await browser.close(); await review.close(); });
  await page.goto(review.url); await page.locator('#dock').getByRole('button', { name: 'Take a look' }).click();
  await page.getByText('You wrote: “Too pale”').waitFor(); await page.getByText('The ones you wrote about come first, then the biggest changes, not counting what changed on most screens.').waitFor();
  assert.deepEqual(await page.locator('.screens h3').allTextContents(), ['/noted My app', '/tasks My app', '/calendar My app']);
  await page.getByRole('button', { name: 'Something’s off: /tasks' }).waitFor(); await page.getByRole('button', { name: 'Look closer at /calendar, after' }).waitFor();
});

test('the report says what was done with the design system, and that older pictures show the app before it', () => {
  const { dir, of } = project(), md = () => { report(dir); return readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8'); };
  assert.match(md(), /## Design system\n\n- \d+ names for colors[^]*?DESIGN\.md lists them\.\n\n/);
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [{ ...flow('a').steps[1], screenshot: 'shots/x/one.png' }] })] });
  useDesign(dir, { of }); nextStep(dir); const at = Date.now() + 60_000, use = more => pictured(dir, { screens: [{ ...shot, after: { desktop: `shots/_design/${at}/desktop/001.png` }, changed: { desktop: 0.1 } }], ...more });
  use({ state: 'done' }); assert.match(md(), /1 of 1 look different from before\.\n- The pictures of the workflows are from before the screens changed\./);
  const later = new Date(at + 1000); utimesSync(join(dir, '.uxmate/shots/x/one.png'), later, later); assert.doesNotMatch(md(), /from before the screens changed/, 'recorded again since');
  use({ state: 'back' }); assert.match(md(), /tried on the screens and put back/); assert.doesNotMatch(md(), /look different from before/);
});

test('a color goes only where it does the job it was merged in', () => {
  const dir = projectWith([flow('a')]), design = designFor(dir), styles = readState(dir, 'styles/crawl'), at = styles.screens[0].values;
  at.push(...['fill', 'text', 'line'].map(kind => ({ kind, value: '#333333', n: 1 }))); writeState(dir, 'styles/crawl', styles);
  design.colors[0] = { ...design.colors[0], jobs: ['fill', 'line'], merge: ['#333333'] }; design.colors.push({ id: 'dark', name: 'dark', value: '#333333', jobs: ['text'] });
  writeState(dir, 'design', design); openLine(dir); accepted(dir); useDesign(dir, { of: designData(dir).sent.sentAt });
  assert.deepEqual(nextStep(dir).change.filter(c => c.from === '#333333').map(c => c.what), ['background color', 'line color']);
});

test('taking back a second try, or a new audit, brings back what the first one came to', async () => {
  for (const back of [d => withdrawUse(d, useData(d)), beginAudit]) {
    const { dir, of } = project(); useDesign(dir, { of }); nextStep(dir); pictured(dir, { state: 'done' }); const first = useData(dir);
    useDesign(dir, { of }); await back(dir); assert.deepEqual(useData(dir), first);
  }
});

test('another design system waits until the person has looked at their screens', async () => {
  const { dir, of } = project(); useDesign(dir, { of }); nextStep(dir); pictured(dir); writeState(dir, 'design', { ...readState(dir, 'design'), spaces: [] });
  let said; const body = { async *[Symbol.asyncIterator]() { yield JSON.stringify({ run: 1, hash: designData(dir).hash }); } };
  await reviewRoutes(dir)['POST /design'](body, (status, why) => { said = [status, why]; }); assert.equal(said[0], 409); assert.match(said[1], /Look at them first/); assert.equal(useData(dir).state, 'ready');
});

test('a whole picture follows the part that scrolls, and content that comes late', async t => {
  const pages = { '/shell': '<style>body{margin:0}main{height:100vh;overflow:auto}</style><main><p style="margin-top:2000px">Low</p></main>', '/follows': '<style>body{margin:0}main{height:100vh;overflow:auto}</style><main><header style="height:64px">Top</header><div style="min-height:100vh">Body</div></main>', '/pane': '<style>body{margin:0}main{height:600px;max-height:600px;overflow-y:auto}</style><main style="color:red"><p style="margin-top:2000px">Low</p></main>', '/list': '<style>body{margin:0}main{height:600px;overflow-y:auto}</style><main><script>const m=document.querySelector("main"),add=()=>{if(m.scrollHeight-m.scrollTop-m.clientHeight<300){m.append(Object.assign(document.createElement("p"),{style:"height:400px"}))}};add();setInterval(add,20)</script></main>', '/late': '<body><script>setTimeout(()=>{document.body.innerHTML=`<p style="margin-top:2000px">Late</p>`},300)</script>' };
  const app = createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html>${pages[q.url] ?? 'Home'}`)); await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`), driver = await openWeb(dir, readState(dir, 'config')); t.after(() => driver.close());
  await driver.start(); const { height } = driver.page.viewportSize(), file = join(dir, 'a.png');
  for (const url of Object.keys(pages)) { await driver.goto(url); await driver.screenshot(file, { whole: true }); const got = readFileSync(file).readUInt32BE(20); if (url === '/follows') assert.equal(got, height + 128); else assert.ok(got > 2000 && got <= height * 6, `${url} ${got}`); if (url === '/pane') assert.deepEqual(await driver.page.evaluate(() => { const m = document.querySelector('main'); return [m.getAttribute('style'), m.clientHeight]; }), ['color:red', 600]); assert.equal(driver.page.viewportSize().height, height); }
  const low = []; for (const color of ['red', 'blue']) { await driver.goto('/pane'); await driver.page.evaluate(c => { document.querySelector('p').style.color = c; }, color); await driver.screenshot(file, { whole: true }); low.push(readFileSync(file)); } assert.ok(!low[0].equals(low[1]), 'the end of a part with its own height shows');
});

test('screens that break are never excused, and the rest only with a note that the person sees', async t => {
  let broken = '', size = '14px'; const errors = new Set(['/old']);
  const app = createServer((q, r) => r.writeHead(broken === q.url || errors.has(q.url) ? 500 : broken === `${q.url}/` ? 302 : 200, { ...(broken === `${q.url}/` ? { location: broken } : {}), 'content-type': 'text/html' }).end(`<!doctype html><title>x</title><p style="font:${size} Arial;color:#17211d">x<a href="/two">a</a><a href="/old">b</a>`));
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phone: false }); await crawl(dir, readState(dir, 'config')); const seen = readState(dir, 'styles/crawl');
  designFor(dir); onlyDesign(dir); openLine(dir); accepted(dir); writeState(dir, 'styles/crawl', seen); useDesign(dir, { of: designData(dir).sent.sentAt }); nextStep(dir);
  const { pages } = readState(dir, 'exploration'); writeState(dir, 'exploration', { ...readState(dir, 'exploration'), pages: [...pages, pages[0], { ...pages[0], url: 'http://127.0.0.1:1/' }] });
  await assert.rejects(photographBefore(dir), /could not be pictured/); assert.equal(useData(dir).screens, undefined);
  const { screens, elsewhere } = await photographBefore(dir, 'That one is gone.'); assert.equal(screens, 2); assert.equal(useData(dir).missing.length, 2, 'a page that only shows an error is no screen'); assert.ok(elsewhere.includes('text size 14.5px, which becomes 15px') && !elsewhere.some(e => /14px/.test(e)));
  broken = '/two'; await assert.rejects(photographAfter(dir, 'Fine'), /\/two on a desktop: it answered with an error \(500\)/); broken = '/two/'; await assert.rejects(photographAfter(dir, 'Fine'), /error \(500\)/); broken = '';
  await assert.rejects(photographAfter(dir), /The text size 14px is still on \/, \/two/, 'also when it is set on the element itself');
  assert.equal((await photographAfter(dir, 'It fits only this way.')).left.length, 1); assert.equal(useData(dir).note, 'It fits only this way.'); size = '15px';
});

test('a screen that is not there any more needs a note, and one that always answered 404 is a screen like any other', async t => {
  let gone = false; const app = createServer((q, r) => r.writeHead(q.url === '/spa' || gone && q.url === '/two' ? 404 : 200, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title><p style="font:15px Arial">x<a href="/two">a</a><a href="/spa">b</a>'));
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phone: false }); await crawl(dir, readState(dir, 'config'));
  designFor(dir); onlyDesign(dir); openLine(dir); accepted(dir); useDesign(dir, { of: designData(dir).sent.sentAt }); nextStep(dir);
  assert.equal((await photographBefore(dir)).screens, 3); gone = true; await assert.rejects(photographAfter(dir), /\/two on a desktop: it is not there any more \(404\)/);
  assert.equal((await photographAfter(dir, 'Another fix removed it.')).left.length, 1); const two = useData(dir).screens.find(s => s.url.endsWith('/two')); assert.deepEqual([two.after, two.changed], [{}, {}]);
});

test('every screen is pictured before and after, and old values left behind are caught', async t => {
  let css = { size: '14px', low: '#111111' }, lost = false;
  const app = createServer((q, r) => { if (lost && q.url === '/two') return void q.socket.destroy(); r.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${q.url}</title><meta name="viewport" content="width=device-width"><style>body{margin:0;font:15px Arial;color:#17211d}</style>${q.url === '/two' ? `<h1>Two</h1><p style="margin-top:1500px;background:${css.low}">Far below</p>` : `<style>b{font-size:${css.size}}</style><b>Home</b><a href="/two">Two</a>`}`); });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phones: ['iphone-se'] }); await crawl(dir, readState(dir, 'config')); const seen = readState(dir, 'styles/crawl');
  designFor(dir); onlyDesign(dir); openLine(dir); accepted(dir); writeState(dir, 'styles/crawl', seen);
  assert.match((await run(dir, 'design', '--before')).out, /nothing to change on the screens/);
  useDesign(dir, { of: designData(dir).sent.sentAt }); await assert.rejects(photographBefore(dir), /nothing to change on the screens/, 'the agent takes it first'); nextStep(dir);
  assert.match((await run(dir, 'design', '--after')).out, /no pictures from before/);
  assert.match((await run(dir, 'design', '--before')).out, /Took pictures of 2 screens/);
  const before = useData(dir).screens; assert.deepEqual(before.map(s => Object.keys(s.before)), [['desktop', 'phone'], ['desktop', 'phone']]);
  assert.match((await run(dir, 'design', '--before')).out, /stay as they are/); assert.deepEqual(useData(dir).screens, before);
  const folders = () => readdirSync(join(dir, '.uxmate', 'shots', '_design')).length;
  css.low = '#ff0000'; assert.match((await run(dir, 'design', '--after')).out, /The text size 14px is still on \/\. It becomes 15px, "body"/); assert.equal(folders(), 1); assert.equal(useData(dir).state, 'working');
  css.size = '15px'; lost = true; await assert.rejects(photographAfter(dir), /opened before, and not now:\n- \S+\/two on a desktop/); lost = false;
  assert.deepEqual(await photographAfter(dir), { screens: 2, different: 2, left: [] }); assert.equal(folders(), 2);
  // The agent looks at the pictures, makes something better and takes them again before the person answers.
  const first = useData(dir).sentAt; await photographAfter(dir); assert.equal(folders(), 2); assert.throws(() => answerUse(dir, { ask: 'keep', sentAt: first }), /new pictures/);
  const [home, two] = useData(dir).screens; assert.ok(home.changed.desktop > 0 && two.changed.desktop > 0 && two.changed.phone > 0, 'also below the window'); for (const s of [home, two]) for (const f of [...Object.values(s.before), ...Object.values(s.after)]) assert.ok(existsSync(join(dir, '.uxmate', f)), f);
  // A second try keeps the pictures of the first until it has its own, since it can still come to nothing.
  const kept = useData(dir); answerUse(dir, { ask: 'keep', sentAt: kept.sentAt }); useDesign(dir, { of: kept.of }); nextStep(dir); await photographBefore(dir); assert.equal(folders(), 3); writeState(dir, 'design-use', kept);
  // What the person wrote stays with the pictures that answer it, also when the agent takes them again.
  answerUse(dir, { ask: 'fix', sentAt: useData(dir).sentAt, notes: { [home.url]: 'Too big' } }); nextStep(dir); for (const again of [1, 2]) { await photographAfter(dir); assert.deepEqual(useData(dir).fixed, { [home.url]: 'Too big' }, `round ${again}`); }
  answerUse(dir, { ask: 'undo', sentAt: useData(dir).sentAt }); nextStep(dir);
  css = { size: '14px', low: '#ff0000' }; await assert.rejects(photographAfter(dir), /Not everything is back:\n- http\S+\/two still looks different/);
  css.low = '#111111'; await photographAfter(dir); assert.equal(useData(dir).fixed, undefined); assert.equal(useData(dir).state, 'back'); assert.equal(folders(), 2);
});
