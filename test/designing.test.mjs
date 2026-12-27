import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { acceptDesign, askDesign, declineDesign, designData, finishDesign, stylesData, withdrawDesign } from '../skills/uxmate/scripts/lib/designing.mjs';
import { drift } from '../skills/uxmate/scripts/lib/design.mjs';
import { finish } from '../skills/uxmate/scripts/lib/finish.mjs';
import { beginAudit, serveLive, serving, takeOver } from '../skills/uxmate/scripts/lib/live.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { closeLine, dropOutdated, joinLine, onlyDesign, openLine, toldFinished } from '../skills/uxmate/scripts/lib/line.mjs';
import { loadMemory } from '../skills/uxmate/scripts/lib/memory.mjs';
import { nextStep, reviewData, roundOf, startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { hasState, readState, validate, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { choicesOf, tidied } from '../skills/uxmate/scripts/lib/tidy.mjs';
import { allDone, designFor, driftedIn, flow, projectWith } from './helpers.mjs';

import { useDesign } from '../skills/uxmate/scripts/lib/using.mjs';

const CLI = new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url).pathname;
const until = async what => { for (let i = 0; i < 200; i++) { const v = await what(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail('never happened'); };
const project = () => { const dir = projectWith([flow('a')]), design = designFor(dir); openLine(dir); return { dir, design, yes: more => acceptDesign(dir, { hash: designData(dir).hash, ...more }) }; };

test('there is one choice for each kind of style that has something to merge', () => {
  const { design } = project();
  assert.deepEqual(choicesOf(design).map(c => [c.id, c.now, c.then]), [['fill', 4, 3], ['line', 2, 1], ['size', 4, 2]]);
  assert.deepEqual(choicesOf(design)[2].moves, [{ name: 'body', to: '15px', from: ['14.5px', '14px'] }]);
});

test('keeping a kind gives every value its own name, and leaves the other kinds tidied up', () => {
  const { design } = project();
  design.sizes.push({ id: 'body-2', name: 'Other', value: '13px' }); design.sizes[1].merge.push('15px', '14px');
  const out = tidied(design, ['size']);
  assert.deepEqual(out.sizes.map(s => [s.id, s.value]), [['big', '64px'], ['body', '15px'], ['body-3', '14.5px'], ['body-4', '14px'], ['body-2', '13px']]);
  assert.deepEqual(out.colors, design.colors); assert.deepEqual(validate('design', out), []);
  assert.deepEqual(tidied(design), design);
  design.colors[0] = { ...design.colors[0], jobs: ['fill', 'text'], merge: ['#1f6b53'] }; design.colors[1].name = 'brand 2';
  const [first, second] = tidied(design, ['fill'], { '#1f6b52': ['fill', 'text'], '#1f6b53': ['fill'] }).colors;
  assert.deepEqual([first.jobs, second.jobs, second.name], [['fill', 'text'], ['fill'], 'brand 3'], 'a color only does what it was seen doing, under a name of its own');
});

test('the page has nothing to show without a design system that matches the screens', () => {
  const { dir, design } = project();
  assert.equal(designData(dir).screens, 1); assert.deepEqual(designData(dir).design.components.map(c => c.looks[0].pale), [false, true, false, false, false], 'white words need a dark background');
  const button = (text, fill) => ({ kind: 'button', code: 'a.ghost', look: { text, ...(fill ? { fill } : {}) }, n: 1 });
  writeState(dir, 'styles/a-first', { from: 'a-first', screens: [{ screen: '/b', on: 'desktop', values: [], components: [button('#17211d'), button('#ffffff', '#ffffff1a'), button('#ffffff', '#000000cc')] }] });
  const ghost = designData(dir).design.components[1]; assert.equal(ghost.screens, 2); assert.deepEqual(ghost.looks.map(l => [l.text, l.fill, l.pale]).sort(), [['#17211d', undefined, false], ['#ffffff', '#000000cc', false], ['#ffffff', '#ffffff1a', true], ['#ffffff', undefined, true]].sort());
  const card = (id, look) => ({ kind: 'card', code: id, look, n: 1 }), cards = { clear: { fill: '#ffffff0d', line: '#ffffff1a' }, solid: { fill: '#ffffff', shadow: '0px 1px 2px 0px #000000' }, lined: { line: '#e4e8e4' }, tinted: { fill: '#1f6b5233' } };
  writeState(dir, 'styles/a-first', { from: 'a-first', screens: [{ screen: '/b', on: 'desktop', values: [], components: Object.entries(cards).map(([id, look]) => card(id, look)) }] });
  writeState(dir, 'design', { ...design, components: Object.keys(cards).map(id => ({ id, name: id, kind: 'card', seen: [id] })) });
  assert.deepEqual(designData(dir).design.components.map(c => c.looks[0].pale), [true, false, false, false], 'a clear white card needs one too');
  writeState(dir, 'design', { ...design, sizes: [{ id: 'x', name: 'x', value: '99px' }] }); assert.equal(designData(dir), null);
  writeFileSync(join(dir, '.uxmate', 'design.json'), '{ "colors": ['); assert.equal(designData(dir), null, 'half written');
  assert.equal(designData(projectWith([flow('a')])), null);
});

test('the agent gets what the person said yes to, until it says it is done', () => {
  const { dir, yes } = project();
  assert.equal(nextStep(dir), null);
  const was = JSON.stringify(roundOf(dir));
  yes({ keep: ['size', 'gone'], answers: { 'colors/quiet/Is this the main text?': ' For hints ', 'colors/words/What was this?': 'x' }, note: 'Nice' });
  assert.notEqual(JSON.stringify(roundOf(dir)), was, 'the board hears of it');
  assert.throws(() => yes(), /already sent/);
  const step = nextStep(dir);
  assert.equal(step.status, 'design'); assert.equal(step.design.sizes.length, 4); assert.equal(step.notes, 'Nice');
  assert.deepEqual(step.answers, [{ about: 'quiet', question: 'Is this the main text?', answer: 'For hints' }], 'two styles with the same question have their own answers');
  assert.deepEqual(nextStep(dir), step, 'a session that was cut off gets it again');
  assert.throws(() => withdrawDesign(dir, designData(dir).sent), /already started/);
  finishDesign(dir); assert.equal(designData(dir).sent.state, 'done'); assert.equal(nextStep(dir), null);
  writeState(dir, 'design', { ...readState(dir, 'design'), spaces: [] }); assert.equal(designData(dir).sent, undefined, 'a new proposal is asked about again');
});

test('a yes can be taken back, and is only for what was on the page', () => {
  const { dir, design, yes } = project(), { hash } = designData(dir);
  assert.throws(() => finishDesign(dir), /no design system to finish/);
  yes(); withdrawDesign(dir, designData(dir).sent); assert.equal(designData(dir).sent, undefined); assert.equal(nextStep(dir), null);
  yes(); const { sent } = designData(dir); assert.equal(withdrawDesign(dir, sent), true); assert.equal(withdrawDesign(dir, sent), false);
  while (new Date().toISOString() === sent.sentAt); yes({ note: 'Second' });
  assert.throws(() => withdrawDesign(dir, sent), /sent again/, 'a tab that still shows the first one leaves the second alone'); withdrawDesign(dir, designData(dir).sent);
  yes(); writeState(dir, 'design', { ...design, spaces: [] });
  assert.equal(nextStep(dir).design.spaces.length, 1, 'the agent gets what the person saw, not what it became');
  finishDesign(dir); assert.throws(() => acceptDesign(dir, { hash }), /changed the design system/);
});

test('taking back a yes to a second proposal leaves the first one finished', async () => {
  for (const undo of [d => withdrawDesign(d, designData(d).sent), beginAudit]) {
    const { dir, design, yes } = project(); assert.equal(designData(dir).after, ''); yes(); nextStep(dir); assert.equal(designData(dir).after, ''); finishDesign(dir);
    const first = designData(dir).sent.sentAt; assert.equal(designData(dir).after, first);
    writeState(dir, 'design', { ...design, spaces: [] }); yes(); assert.equal(designData(dir).after, first);
    await undo(dir); assert.equal(designData(dir).sent, undefined); assert.equal(designData(dir).after, first);
    writeState(dir, 'design', design); assert.equal(designData(dir).sent.state, 'done');
  }
});

test('a name the person asked for shows on the board and goes along to the screens', () => {
  const dir = projectWith([flow('a')]); designFor(dir); openLine(dir); const names = more => writeState(dir, 'design-names', { names: [{ list: 'sizes', id: 'body', name: 'Reading' }, ...more] });
  names([]); acceptDesign(dir, { hash: designData(dir).hash, note: 'Call the normal text Reading' }); assert.equal(hasState(dir, 'design-names'), false, 'names of an earlier one are not for this one');
  assert.match(nextStep(dir).todo.join(), /design-names\.json/); names([{ list: 'colors', id: 'nope', name: 'X' }]); assert.throws(() => finishDesign(dir), /not in this design system: colors\/nope/);
  names([]); finishDesign(dir); assert.equal(hasState(dir, 'design-names'), false); const { sent } = designData(dir); assert.deepEqual(sent.names, [{ list: 'sizes', id: 'body', name: 'Reading' }]);
  useDesign(dir, { of: sent.sentAt }); const step = nextStep(dir); assert.ok(step.design.sizes.some(s => s.name === 'Reading')); assert.deepEqual([...new Set(step.change.filter(c => c.kind === 'size').map(c => c.name))], ['Reading']);
});

test('the audit cannot be closed while a design system waits to be written', () => {
  const { dir, yes } = project(); yes(); writeState(dir, 'assignments', { assignments: [] });
  assert.throws(() => finish(dir), /said yes to the design system/);
});

test('a yes is refused when the screens look different from what the page showed', () => {
  const { dir } = project(), { hash } = designData(dir), styles = readState(dir, 'styles/crawl');
  styles.screens[0].components[0].look.fill = '#17211d'; writeState(dir, 'styles/crawl', styles);
  assert.throws(() => acceptDesign(dir, { hash }), /changed the design system/);
});

test('what was sent stays on the page after the app looks different', () => {
  const { dir, yes } = project(), was = JSON.stringify(roundOf(dir)); yes(); const shown = designData(dir);
  const styles = readState(dir, 'styles/crawl'); styles.screens[0].values = styles.screens[0].values.filter(v => v.value !== '#eef1ed'); writeState(dir, 'styles/crawl', styles);
  assert.deepEqual(designData(dir), shown); assert.notEqual(JSON.stringify(roundOf(dir)), was);
  nextStep(dir); finishDesign(dir); assert.equal(designData(dir).sent.state, 'done');
});

test('a yes from an audit that was cut off does not count in the next one', async () => {
  for (const started of [false, true]) for (const next of [beginAudit, d => writeState(d, 'memory', { ...loadMemory(d), run: loadMemory(d).run + 1 })]) {
    const { dir, yes } = project(); yes(); if (started) nextStep(dir);
    await next(dir); openLine(dir);
    assert.equal(designData(dir).sent, undefined); assert.equal(nextStep(dir), null); yes(); assert.equal(nextStep(dir).status, 'design');
    finishDesign(dir); await next(dir); assert.equal(designData(dir).sent.state, 'done', 'one that was written is still in the project');
  }
});

test('workflows go first, and a finished review still hands over the design system before it ends', () => {
  const { dir, yes } = project(), run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
  yes(); joinLine(dir, [{ id: 'a', test: false, steps: [], notes: '', fixes: [], skipped: [] }]);
  assert.equal(nextStep(dir).status, 'sent');
  const line = readState(dir, 'line'); line.items[0].state = 'done'; writeState(dir, 'line', line); closeLine(dir);
  assert.equal(JSON.parse(run('review', '--no-open').stdout).status, 'design');
  assert.match(run('design', '--done').stdout, /marked as written/);
  assert.equal(JSON.parse(run('review', '--no-open').stdout).status, 'finished', 'still told that the person is finished');
});

test('the person looks at the design system, keeps what they like and says yes', async t => {
  const { dir } = project(), review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' });
  t.after(async () => { await browser.close(); await review.close(); });
  const open = async () => { await page.goto(review.url); await page.locator('html[data-ready]').waitFor(); await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click(); };
  await open(); const dock = page.locator('#dock'), sizes = page.getByRole('group', { name: 'text sizes' });
  await dock.getByText('with 3 things tidied up').waitFor();
  assert.equal(await page.locator('.sizes li').count(), 2);
  await sizes.getByRole('button', { name: 'Keep all' }).click();
  await dock.getByText('with 2 things tidied up').waitFor(); assert.equal(await page.locator('.sizes li').count(), 4);
  await page.getByRole('textbox', { name: /^quiet: Is this/ }).fill('For hints');
  assert.equal(await page.getByRole('textbox', { name: /^words: Is this/ }).inputValue(), '');
  await open(); assert.equal(await page.getByRole('textbox', { name: /^quiet: Is this/ }).inputValue(), 'For hints', 'answers survive a reload');
  // The agent changes it while the person looks at it: they hear of it, and keep what they wrote.
  await page.route('**/pulse*', r => r.abort()); writeState(dir, 'design', { ...readState(dir, 'design'), spaces: [] });
  await dock.getByRole('button', { name: 'Yes, create it' }).click(); await dock.getByText(/changed the design system in the meantime/).waitFor();
  assert.equal(await page.getByRole('textbox', { name: /^quiet: Is this/ }).inputValue(), 'For hints');
  // Choosing something, or leaving, ends what the bar said about the last try.
  await sizes.getByRole('button', { name: 'Keep all' }).click(); await dock.getByText('with 2 things tidied up').waitFor();
  // Nothing can be changed while it is on its way.
  await page.route('**/design?*', async r => { await new Promise(go => setTimeout(go, 1000)); await r.continue(); });
  await dock.getByRole('button', { name: 'Yes, create it' }).click(); await dock.getByRole('button', { name: 'Sending' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: /^quiet: Is this/ }).isDisabled(), true); await dock.getByRole('heading', { name: /is writing it into the project/ }).waitFor();
  await page.getByText('You kept all of them.').waitFor();
  const step = await review.done; assert.equal(step.design.sizes.length, 4); assert.equal(step.answers[0].answer, 'For hints');
  // Had the agent been busy, it could still be taken back, with every answer kept.
  await page.unroute('**/pulse*'); writeState(dir, 'design-answer', { ...readState(dir, 'design-answer'), state: 'waiting' });
  await dock.getByRole('button', { name: 'Take it back' }).click(); await dock.getByText('with 2 things tidied up').waitFor();
  const field = page.getByRole('textbox', { name: /^quiet: Is this/ }); assert.equal(await field.inputValue(), 'For hints');
  // What is typed while new pictures load is kept.
  await page.route('**/shots/**', async r => { await new Promise(go => setTimeout(go, 1500)); await r.continue(); });
  const asked = page.waitForRequest('**/shots/**'), all = readState(dir, 'workflows'); all.workflows[0].steps[0].screenshot = 'shots/x/three.png'; writeState(dir, 'workflows', all);
  await asked; await field.fill('While it loads'); await page.waitForResponse('**/shots/**'); await page.waitForTimeout(500);
  assert.equal(await field.inputValue(), 'While it loads');
  // A yes pressed while a changed proposal is still loading its pictures is about the one on the page.
  const loading = page.waitForRequest('**/shots/**'); all.workflows[0].steps[0].screenshot = 'shots/x/two.png'; writeState(dir, 'design', { ...readState(dir, 'design'), fonts: [] }); writeState(dir, 'workflows', all);
  await loading; await dock.getByRole('button', { name: 'Yes, create it' }).click(); await dock.getByText(/changed the design system in the meantime/).waitFor();
  // Another tab that saves a workflow leaves these answers alone, and one on this page follows along.
  const flows = await browser.newPage({ reducedMotion: 'reduce' }); await flows.goto(review.url); await flows.locator('html[data-ready]').waitFor(); await flows.locator('.place').first().click();
  await field.fill('Still here'); const saved = flows.waitForResponse('**/save?*'); await flows.getByRole('textbox', { name: /^Anything else/ }).fill('A note'); await saved;
  await page.reload(); await page.locator('html[data-ready]').waitFor(); await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click();
  assert.equal(await field.inputValue(), 'Still here'); await dock.getByText('with 2 things tidied up').waitFor();
  // The next proposal starts without the answers to this one, also in a tab that did not send it and keeps saving its own.
  const other = await browser.newPage({ reducedMotion: 'reduce' }); await other.goto(review.url); await other.locator('html[data-ready]').waitFor(); await other.getByRole('button', { name: 'More' }).click(); await other.getByRole('button', { name: /^Design system/ }).click();
  const theirs = other.getByRole('textbox', { name: /^quiet: Is this/ }); await theirs.fill('An old answer');
  await sizes.getByRole('button', { name: 'Tidy up' }).click(); await other.locator('#dock').getByText('with 3 things tidied up').waitFor(); await sizes.getByRole('button', { name: 'Keep all' }).click(); await dock.getByText('with 2 things').waitFor(); await theirs.fill('An old answer');
  await dock.getByRole('button', { name: 'Yes, create it' }).click(); await dock.getByRole('button', { name: 'Take it back' }).waitFor();
  nextStep(dir); finishDesign(dir); await dock.getByRole('heading', { name: 'Use it on your screens?' }).waitFor();
  writeState(dir, 'design', { ...readState(dir, 'design'), weights: [] }); await dock.getByText('with 3 things tidied up').waitFor();
  assert.equal(await field.inputValue(), '');
  await other.locator('#dock').getByText('with 3 things tidied up').waitFor(); assert.equal(await theirs.inputValue(), '');
});

test('the keyboard never lands behind the bar, and two names for the same code share one sample', async t => {
  const { dir, design } = project(); writeState(dir, 'styles/a-first', { from: 'a-first', screens: [{ screen: '/b', on: 'desktop', values: [], components: [{ kind: 'button', code: 'a.btn', look: { fill: '#c0392b', text: '#ffffff' }, n: 1 }] }] });
  writeState(dir, 'design', { ...design, components: [...design.components, { ...design.components[0], id: 'other', name: 'Other button' }] });
  const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ viewport: { width: 375, height: 667 }, reducedMotion: 'reduce' });
  t.after(async () => { await browser.close(); await review.close(); });
  await page.goto(review.url); await page.locator('html[data-ready]').waitFor(); await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click();
  await page.getByText('a.btn, Other button').waitFor(); assert.equal(await page.locator('.parts li').count(), 5);
  await page.locator('#page .seg button').first().focus(); let seen = 0;
  for (let i = 0; i < 10; i++, await page.keyboard.press('Tab')) {
    const hidden = await page.evaluate(() => { const el = document.activeElement; return el.closest('#page') ? el.getBoundingClientRect().bottom > document.querySelector('#dock').getBoundingClientRect().top && (el.dataset.k || el.textContent) : null; });
    if (hidden !== null) { seen++; assert.equal(hidden, false); }
  }
  assert.ok(seen >= 9, `${seen} controls`);
});

test('a button with only an icon is drawn without a word, and not beside the same one with words', async t => {
  const { dir, design } = project(), box = { fill: '#7a2fb0', corner: 'round', padding: '0px 0px' }, plain = { padding: '4px 4px' }, save = { fill: '#0a5bd3', corner: '8px', padding: '6px 12px' };
  const components = [['a.tick', box], ['a.tick', plain], ['a.tick', { fill: '#ffffff', line: '#ffffff', corner: 'round', padding: '0px 0px' }], ['a.tick', { fill: '#ffffff', shadow: '0px 1px 4px 0px #00000055', padding: '0px 0px' }], ['a.save', { ...save, text: '#ffffff', size: '14px' }], ['a.save', save], ['a.save', { ...save, padding: '6px 6px' }]].map(([code, look]) => ({ kind: 'button', code, look, n: 1 }));
  writeState(dir, 'styles/a-first', { from: 'a-first', screens: [{ screen: '/b', on: 'desktop', values: [], components }] });
  writeState(dir, 'design', { ...design, components: [['tick', 'Tick'], ['save', 'Save']].map(([id, name]) => ({ id, name, kind: 'button', seen: [`a.${id}`] })) });
  const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' });
  t.after(async () => { await browser.close(); await review.close(); });
  await page.goto(review.url); await page.locator('html[data-ready]').waitFor(); await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click();
  const drawn = name => page.locator('.parts li', { hasText: name }).locator('.look');
  await drawn('Tick').first().waitFor(); assert.deepEqual(await drawn('Tick').allTextContents(), ['', '', '', '']);
  assert.equal(await page.locator('.look.plain').count(), 1); assert.equal(await page.locator('.looks.pale .look.plain').count(), 0); assert.equal(await page.locator('.looks.pale .look').count(), 1, 'a white one shows on something dark');
  const size = await drawn('Tick').first().boundingBox(); assert.ok(size.width >= 24 && Math.abs(size.width - size.height) < 1, JSON.stringify(size));
  assert.deepEqual(await drawn('Save').allTextContents(), ['Button', ''], 'a square one looks different');
});

test('styles have drifted only when two kinds of them are too many, on more than two screens', () => {
  const some = (n, more = {}) => Array.from({ length: n }, () => ({ uses: 2, ...more })), app = more => ({ screens: 3, sizes: some(9), weights: [], corners: some(6), close: [], ...more });
  assert.deepEqual(drift(app()), ['9 text sizes', '6 kinds of corner']);
  assert.deepEqual(drift(app({ corners: [], close: [1, 2] })), ['9 text sizes', '2 groups of nearly the same color']);
  for (const fine of [{ sizes: some(8) }, { corners: some(5) }, { screens: 2 }, { sizes: some(20, { uses: 1 }) }, { corners: some(20, { content: true }) }]) assert.deepEqual(drift(app(fine)), []);
});

test('a design system is offered once, and only to an app that surely has none', () => {
  const fresh = has => { const dir = projectWith([flow('a')]); driftedIn(dir, has); openLine(dir); return dir; }, dir = fresh();
  assert.equal(stylesData(dir).offer, true); assert.deepEqual(stylesData(dir).colors, ['#1f6b52']);
  for (const has of ['some', 'full']) assert.equal(stylesData(fresh(has)).offer, false);
  const unsure = fresh(); writeState(unsure, 'inventory', { items: [] }); assert.equal(stylesData(unsure).offer, false);
  assert.equal(stylesData(projectWith([flow('a')])), null, 'no styles were read');
  declineDesign(dir); assert.equal(stylesData(dir).offer, false);
  writeState(dir, 'memory', { ...loadMemory(dir), run: loadMemory(dir).run + 1 }); assert.equal(stylesData(dir).offer, false, 'the next audit remembers it');
  askDesign(dir); assert.equal(nextStep(dir).status, 'design-wanted', 'it can still be asked for');
});

test('the agent is asked for a design system until there is one that fits, and only in this review', async () => {
  const { dir, design, yes } = project(), gone = () => rmSync(join(dir, '.uxmate', 'design.json')); gone();
  assert.throws(() => askDesign(projectWith([flow('a')])), /No screen of this app was read/);
  const was = JSON.stringify(roundOf(dir)); askDesign(dir); assert.notEqual(JSON.stringify(roundOf(dir)), was);
  assert.equal(nextStep(dir).wrong, undefined); assert.equal(nextStep(dir).status, 'design-wanted');
  writeState(dir, 'design', { ...design, sizes: [{ id: 'x', name: 'x', value: '99px' }] }); assert.match(nextStep(dir).wrong.join(), /99px/);
  writeState(dir, 'design', design); assert.equal(nextStep(dir), null); assert.equal(stylesData(dir).asked, true);
  yes(); withdrawDesign(dir, designData(dir).sent); assert.equal(stylesData(dir).asked, true, 'taking a yes back is not taking back the request');
  yes(); nextStep(dir); finishDesign(dir); assert.equal(stylesData(dir).asked, false); gone(); rmSync(join(dir, '.uxmate', 'design-answer.json'));
  assert.equal(nextStep(dir), null, 'it was answered'); askDesign(dir); assert.equal(nextStep(dir).status, 'design-wanted');
  await beginAudit(dir); openLine(dir); assert.equal(nextStep(dir), null, 'a new audit starts without it');
});

test('the person takes the offer, waits for it and says yes', async t => {
  const dir = projectWith([flow('a')]); driftedIn(dir); openLine(dir); allDone(dir);
  const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' }), dock = page.locator('#dock'), press = name => dock.getByRole('button', { name }).click();
  t.after(async () => { await browser.close(); await review.close(); });
  await page.goto(review.url); await dock.getByText('its styles have drifted: 10 text sizes and 7 kinds of corner').waitFor();
  await press('No thanks'); await dock.getByRole('heading', { name: 'Nothing left to decide' }).waitFor(); assert.equal(loadMemory(dir).noDesign, true);
  await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click();
  await page.getByText('Seen on 3 kinds of screen').waitFor(); await dock.getByRole('button', { name: 'Back' }).waitFor(); await press('Yes, show me one');
  await dock.getByRole('heading', { name: /putting your design system together/ }).waitFor(); assert.equal((await review.done).status, 'design-wanted');
  await press('Back to workflows'); await dock.getByRole('button', { name: 'Finish without it' }).waitFor();
  designFor(dir); await press('Take a look'); await page.getByRole('heading', { name: /^What .* looks like$/ }).waitFor();
  await press('Yes, create it'); await dock.getByRole('button', { name: 'Take it back' }).or(dock.getByRole('heading', { name: /is writing it/ })).first().waitFor();
  assert.equal(nextStep(dir).status, 'design'); finishDesign(dir); await dock.getByRole('heading', { name: 'Use it on your screens?' }).waitFor();
  await press('Not now'); const ended = page.waitForResponse('**/finish?*'); await press('Finish the review'); await ended;
  assert.equal(nextStep(dir).status, 'finished');
});

test('finishing the review ends the wait for a proposal', async t => {
  const dir = projectWith([flow('a')]); driftedIn(dir); openLine(dir); askDesign(dir);
  const review = await startReview(dir); t.after(() => review.close());
  const url = new URL(review.url); url.pathname = '/finish';
  const r = await fetch(url, { method: 'POST', body: JSON.stringify({ run: loadMemory(dir).run, workflows: [] }) }); assert.equal(r.status, 200, await r.text());
  assert.equal(nextStep(dir).status, 'finished');
});

test('a design system can be made without an audit, also after one, and the next audit starts over', async t => {
  const dir = projectWith([flow('old')]), run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
  utimesSync(join(dir, '.uxmate', 'workflows.json'), 1, 1); await beginAudit(dir);
  const served = serveLive(dir), up = await until(() => serving(dir)); t.after(async () => { await takeOver(dir); await served; });
  assert.notEqual(run('design', '--start').status, 0, 'nothing was read yet'); assert.equal(readState(dir, 'workflows').workflows.length, 1);
  const design = designFor(dir); writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] }); rmSync(join(dir, '.uxmate', 'design.json'));
  const browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' }), dock = page.locator('#dock'); t.after(() => browser.close());
  await page.goto(`http://127.0.0.1:${up.port}/?t=${up.token}`);
  assert.match(run('design', '--start').stdout, /#1f6b52/); await dock.getByRole('heading', { name: 'Putting your design system together' }).waitFor();
  writeState(dir, 'design', design);
  const agent = spawn(process.execPath, [CLI, 'review', '--no-open'], { cwd: dir }); let said = ''; agent.stdout.on('data', d => { said += d; }); t.after(() => agent.kill());
  const step = new Promise(r => agent.once('close', () => r(JSON.parse(said.slice(said.indexOf('{'))))));
  await dock.getByRole('button', { name: 'Yes, create it' }).click(); assert.equal((await step).status, 'design');
  finishDesign(dir); await dock.getByRole('heading', { name: 'Use it on your screens?' }).waitFor();
  await dock.getByRole('button', { name: 'Finish the review' }).click(); await dock.getByRole('heading', { name: 'The review is finished' }).waitFor();
  assert.equal(JSON.parse(run('review', '--no-open').stdout).status, 'finished');
  assert.equal(await page.locator('.place').count(), 0); assert.deepEqual(readState(dir, 'workflows').workflows.map(w => w.id), ['old'], 'one bug of the earlier audit can still be checked again');
  openLine(dir); assert.equal(reviewData(dir).workflows.length, 1, 'the next review shows them'); closeLine(dir); toldFinished(dir);
  await beginAudit(dir); await dock.getByRole('heading', { name: 'Exploring the app' }).or(dock.getByRole('heading', { name: 'Reading the code' })).waitFor(); assert.equal(reviewData(dir).workflows.length, 1);
});

test('a design system can be asked for again, also once there is one', async t => {
  const { dir, design, yes } = project(); allDone(dir); const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' }), dock = page.locator('#dock');
  t.after(async () => { await browser.close(); await review.close(); });
  await page.goto(review.url); await dock.getByRole('heading', { name: 'Nothing left to decide' }).waitFor(); // one that was passed over before does not come back by itself
  await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click(); await dock.getByRole('button', { name: 'Yes, create it' }).waitFor();
  writeState(dir, 'design', { ...design, sizes: [{ id: 'x', name: 'x', value: '99px' }] }); const again = dock.getByRole('button', { name: 'Make it again' }), making = dock.getByRole('heading', { name: /putting your design system together/ });
  await again.click(); await making.waitFor(); assert.equal((await review.done).status, 'design-wanted');
  writeState(dir, 'design', design); await dock.getByRole('button', { name: 'Yes, create it' }).waitFor(); yes(); nextStep(dir); finishDesign(dir);
  await again.click(); await making.waitFor(); assert.equal(nextStep(dir).status, 'design-wanted', 'the one in the project is no answer to this');
  writeState(dir, 'design', { ...design, sizes: [{ id: 'x', name: 'x', value: '99px' }] }); assert.match(nextStep(dir).wrong.join(), /99px/, 'nor is one that does not fit');
  writeState(dir, 'design', design); assert.equal(nextStep(dir), null, 'the same one again is'); await dock.getByRole('heading', { name: 'Use it on your screens?' }).waitFor();
});

test('starting again leaves an audit alone that grew out of a design system, and gets past a damaged line', async t => {
  const dir = projectWith([flow('a')]); utimesSync(join(dir, '.uxmate', 'workflows.json'), 1, 1); await beginAudit(dir); const served = serveLive(dir); await until(() => serving(dir)); t.after(async () => { await takeOver(dir); await served; });
  onlyDesign(dir); writeState(dir, 'workflows', { workflows: [flow('b')] }); openLine(dir); await beginAudit(dir); assert.equal(readState(dir, 'line').open, true);
  writeFileSync(join(dir, '.uxmate', 'line.json'), '{ "run'); await beginAudit(dir);
});

test('a project that never had an audit can finish a review of only a design system', () => {
  const dir = projectWith([]); rmSync(join(dir, '.uxmate', 'workflows.json')); designFor(dir); writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(run('design', '--start').status, 0); openLine(dir); assert.equal(reviewData(dir).designOnly, true); assert.equal(nextStep(dir), null);
  writeState(dir, 'workflows', { workflows: [flow('b')] }); assert.equal(reviewData(dir).workflows.length, 1, 'an audit that goes on shows its workflows'); rmSync(join(dir, '.uxmate', 'workflows.json'));
  acceptDesign(dir, { hash: designData(dir).hash }); assert.equal(nextStep(dir).status, 'design'); assert.equal(run('design', '--done').status, 0);
  dropOutdated(dir); closeLine(dir); assert.deepEqual(JSON.parse(run('review', '--no-open').stdout).notSent, []);
  assert.equal(run('design', '--start').status, 0); openLine(dir); assert.equal(nextStep(dir).status, 'design-wanted', 'they can ask for another right away');
});
