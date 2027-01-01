import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardData, send, submit, workflowHash, buildMap, fixRequest, writeReviewMarkdown } from '../skills/uxmate/scripts/lib/review.mjs';
import { loadMemory } from '../skills/uxmate/scripts/lib/memory.mjs';
import { assignSent } from '../skills/uxmate/scripts/lib/assign.mjs';
import { finishItem, loadLine, openLine } from '../skills/uxmate/scripts/lib/line.mjs';
import { pathOf } from '../skills/uxmate/scripts/lib/standing.mjs';
import { nextStep, startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, step, proposal, projectWith } from './helpers.mjs';

const right = { verdict: 'right', comment: '', testCurrent: false };
const bad = { verdict: 'bad_ux', comment: 'Too long', testCurrent: false };
let browser;
before(async () => { browser = await launchBrowser(process.cwd()); });
after(() => browser.close());

async function board(t, workflows, { width = 1280, height = 900, motion = false, setup } = {}) {
  const dir = projectWith(workflows);
  setup?.(dir);
  const review = await startReview(dir);
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: motion ? 'no-preference' : 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  t.after(async () => { await page.close(); await review.close(); });
  await page.goto(review.url);
  await page.locator('html[data-ready]').waitFor();
  return { dir, review, page, errors };
}
const shot = n => ({ screenshot: `shots/x/${n}.png` });
const visit = async (page, name) => { await page.locator('#top').getByRole('button', { name: /^(All w|W)orkflows$/ }).click(); await page.locator('#labels .place').and(page.getByRole('button', { name })).click(); };
const pressButton = (root, name) => root.getByRole('button', { name, exact: true }).click({ timeout: 4000 });
const onTop = (page, name) => page.locator('#top').getByRole('heading', { name, exact: true }).waitFor({ timeout: 4000 });
const listOf = page => page.getByRole('complementary', { name: 'What to decide' });
/** Picks one of the reasons a workflow is not right. */
const notQuite = async (page, reason) => { await pressButton(page.locator('#dock'), 'Not quite'); await page.getByRole('group', { name: 'What is not right' }).getByRole('button', { name: reason }).click(); };
const sendNow = page => pressButton(page.locator('#dock'), 'Send now');
const saveForLater = page => pressButton(page.locator('#dock'), 'Save, send later');
/** Presses the last button on the page that lists what is about to be sent. */
const sendIt = async page => { await page.locator('#dock').getByRole('heading', { name: 'Ready to send' }).waitFor({ timeout: 4000 }); await page.locator('#dock').getByRole('button', { name: /^Send (it|all \d+)$/ }).click({ timeout: 4000 }); };
/** What the board sends for one workflow. */
const parcel = (dir, id, decision, more = {}) => ({ id, hash: workflowHash([readState(dir, 'workflows').workflows.find(w => w.id === id)]), sentAt: loadLine(dir).items.find(i => i.id === id)?.sentAt, ...(decision ? { decision } : {}), ...more });
const sending = (dir, ...workflows) => { openLine(dir); return send(dir, { run: 1, workflows, notes: 'From the board' }); };
const friction = [{ problem: 'Extra screen', why: 'Slows people down', severity: 'medium', box: [.2, .3, .4, .1] }];

test('a workflow shows its screens in order with action labels, branches, and friction', async t => {
  const { page, errors } = await board(t, [flow('w', { steps: [
    step('one', [['two', 'taps Next'], ['three', 'leaves it blank']], shot('one')),
    step('two', [], { ...shot('two'), friction }), step('three', [['one', 'tries again']], shot('three'))] })], { width: 1600 });
  await visit(page, /Flow w/);
  assert.deepEqual(await page.locator('[data-step]').evaluateAll(es => es.map(e => e.dataset.step)), ['one', 'two', 'three']);
  await page.locator('#labels .branch').getByText('From step 1: leaves it blank').waitFor();
  await page.locator('#labels .or').getByText('Or tries again, back to step 1').waitFor();
  await page.locator('[data-step=one]').click();
  await page.locator('#labels .then').getByText('Then taps Next').waitFor();
  await page.locator('[data-step=one]').click();
  assert.equal(await page.locator('[data-pin]').count(), 1);
  await page.locator('[data-step=two]').click();
  await listOf(page).getByText('Slows people down').waitFor();
  assert.deepEqual(errors, []);
});

test('a problem only counts as verified when it is marked so on a screen this run reached', async t => {
  const f = (problem, more) => ({ problem, why: 'Slows people down', severity: 'high', ...more });
  const steps = [step('one', [['two', 'taps Next']], { ...shot('one'), friction: [f('Seen', { verified: true }), f('Read in code', { verified: false }), f('Unsaid')] }),
    step('two', [], { missed: 'Not reached, because an earlier step was not performed.', friction: [f('Never reached', { verified: true })] })];
  const { dir, page, errors } = await board(t, [flow('w', { steps })]);
  await visit(page, /Flow w/);
  for (const [problem, sure] of [['Seen', true], ['Read in code', false], ['Unsaid', false], ['Never reached', false]]) {
    await listOf(page).getByRole('button', { name: new RegExp(`^${problem}`) }).click();
    await listOf(page).locator('.problem.open').getByText(problem, { exact: true }).waitFor();
    assert.equal(/Not verified/.test(await listOf(page).locator('.src').innerText()), !sure, problem);
  }
  writeReviewMarkdown(dir);
  assert.equal(readFileSync(join(dir, '.uxmate', 'review.md'), 'utf8').match(/not verified/g).length, 3);
  assert.deepEqual(errors, []);
});

test('the bar asks one thing at a time, from the first workflow to sending', async t => {
  for (const width of [1440, 390]) {
    const { page } = await board(t, [flow('b', { title: 'Add a contact', steps: [step('one', [], { ...shot('one'), friction })] }), flow('a')], { width, setup: dir => writeState(dir, 'exploration', { pages: [{ url: 'http://x.test/a', title: 'A', screenshot: 'shots/a.png', controls: [], links: [], consoleErrors: [], failedRequests: [] }], skipped: [], limitHit: false, marks: [] }) });
    const top = page.locator('#top'), dock = page.locator('#dock'), asks = name => dock.getByRole('heading', { name, exact: true }).waitFor({ timeout: 4000 }), main = async text => assert.equal(await dock.locator('.btn.go').innerText(), text);
    await top.getByRole('button', { name: 'Workflows', exact: true }).waitFor();
    await top.getByRole('button', { name: 'All screens', exact: true }).waitFor();
    await asks('Check 2 workflows. Your agent found 1 problem');
    await main('Start with Add a contact'); await page.keyboard.press('Enter');
    await asks('Is this how people add a contact?');
    await dock.getByText('If yes, your agent will fix 1 problem and test it.').waitFor();
    await main('Send now'); await saveForLater(page);
    await asks('Is this how people flow a?');
    await top.getByRole('button', { name: 'All workflows', exact: true }).click();
    await asks('1 workflow ready to send');
    await dock.getByRole('button', { name: 'Send it' }).waitFor(); await main('Next: Flow a');
    await page.keyboard.press('Enter'); await asks('Is this how people flow a?'); await saveForLater(page);
    await asks('Ready to send'); await main('Send all 2');
    await page.keyboard.press('Escape'); await asks('2 workflows ready to send');
    await visit(page, /Flow a/); await asks('Saved, not sent yet');
  }
});

test('critical problems look worse than high ones, and a step that was not performed says why', async t => {
  const f = (severity, problem) => [{ problem, why: 'w', severity, box: [.2, severity === 'high' ? .2 : .6, .4, .1] }];
  const { page } = await board(t, [flow('w', { steps: [step('one', [['two', 'go']], { ...shot('one'), friction: [...f('high', 'H'), ...f('critical', 'C')] }), step('two', [['three', 'go']], shot('two')), step('three', [], { missed: 'Not performed: deleting is turned off.' })] })], { width: 1440 });
  await visit(page, /Flow w/);
  assert.deepEqual(await listOf(page).locator('.problem b').allTextContents(), ['C', 'H'], 'worst first');
  const color = css => page.locator(css).first().evaluate(e => getComputedStyle(e).backgroundColor);
  assert.notEqual(await color('.pin.critical'), await color('.pin.high'));
  assert.notEqual(await color('#panel .critical i'), await color('#panel .high i'));
  await page.locator('[data-step=three]').click();
  await page.locator('#labels .blank').getByText('deleting is turned off').waitFor();
});

test('a better way sits under what people do today, and is one more thing to decide', async t => {
  const { page, review, dir, errors } = await board(t, [flow('w', { proposal })]);
  await visit(page, /Flow w/);
  await page.locator('#labels').getByRole('heading', { name: 'What people do today' }).waitFor();
  await page.locator('#labels').getByRole('heading', { name: 'A better way your agent suggests' }).waitFor();
  await page.locator('#labels').getByText('One page is enough').waitFor();
  await page.locator('[data-board=proposed]').first().waitFor();
  const list = listOf(page), dock = page.locator('#dock'), says = text => dock.getByText(text).waitFor({ timeout: 4000 });
  await list.getByText('1 step instead of 2').waitFor();
  assert.equal(await list.getByRole('button', { name: 'Keep today’s' }).getAttribute('aria-pressed'), 'true');
  await says('If yes, your agent will test it.');
  await pressButton(list, 'Use it'); await says('If yes, your agent will build the better way and test it.');
  await page.keyboard.press('t'); await says('If yes, your agent will suggest another way and test it.');
  await saveForLater(page); await page.locator('#page').getByRole('heading', { name: 'Suggest another way for 1 workflow' }).waitFor();
  await sendIt(page);
  assert.match((await review.done).todo.join('\n'), /different "proposal".*uxmate assign w/s, 'today’s way is tested while the agent looks for another');
  assert.deepEqual(readState(dir, 'approval').decisions.w, { verdict: 'bad_ux', comment: '', accurate: true, testCurrent: true, proposal: 'retry' });
  assert.deepEqual(errors, []);
});

test('playback puts the pointer on the real control, and can be paused', async t => {
  const steps = [step('one', [['two', 'taps Next']], shot('one')), step('two', [], { ...shot('two'), action: { type: 'click', role: 'button', name: 'Next', box: [.2, .6, .1, .1] } })];
  const { page } = await board(t, [flow('w', { steps })], { motion: true });
  await visit(page, /Flow w/);
  // The press lasts under half a second, so the page itself pauses the moment it appears.
  await page.evaluate(() => new MutationObserver((_, o) => { if (document.querySelector('[data-tap]')) { o.disconnect(); dispatchEvent(new KeyboardEvent('keydown', { key: ' ' })); } }).observe(document.querySelector('#stage'), { childList: true }));
  await page.getByRole('button', { name: 'Play', exact: true }).click(); await page.evaluate(() => document.activeElement.blur());
  await page.getByRole('button', { name: 'Resume' }).waitFor();
  const at = await page.evaluate(() => { const c = document.querySelector('[data-tap]').getBoundingClientRect(), s = document.querySelector('[data-step=one]').getBoundingClientRect(); return [(c.x + c.width / 2 - s.x) / s.width, (c.y + c.height / 2 - s.y) / s.height]; });
  assert.ok(at[0] > .2 && at[0] < .3 && at[1] > .6 && at[1] < .7, String(at));
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('[data-tap]').count(), 1, 'still paused');
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
});

test('text from the app is never run as HTML', async t => {
  const evil = '<img src=x onerror=alert(1)>';
  const { page } = await board(t, [flow('w', { title: evil, goal: evil, evidence: [evil], steps: [step('one', [], { label: evil, friction: [{ problem: evil, why: evil, severity: 'low' }] })],
    proposal: { rationale: evil, tradeoffs: [evil], steps: [step('p', [], { label: evil, wireframe: { title: evil, elements: [{ type: 'button', label: evil }] } })] } })]);
  await page.keyboard.press('Enter');
  await listOf(page).getByText(evil).first().waitFor();
  await saveForLater(page);
  await page.locator('#page').getByText(evil).first().waitFor();
  await page.keyboard.press('l');
  assert.ok(await page.getByRole('dialog').getByText(evil).first().isVisible());
  assert.equal(await page.locator('img[src="x"]').count(), 0);
});

test('only this machine, with the right token, can read or submit', async t => {
  const { review, dir } = await board(t, [flow('w')]);
  const u = new URL(review.url);
  assert.equal(u.hostname, '127.0.0.1');
  for (const p of ['/', '/data', '/shots/x/one.png']) assert.equal((await fetch(u.origin + p)).status, 403, p);
  for (const p of ['send', 'back', 'finish', 'save']) assert.equal((await fetch(`${u.origin}/${p}`, { method: 'POST', body: '{}' })).status, 403, p);
  const q = u.search;
  assert.equal((await fetch(`${u.origin}/shots/x/one.png${q}`)).status, 200);
  assert.notEqual((await fetch(`${u.origin}/shots/%2e%2e/config.json${q}`)).status, 200);
  assert.ok(!existsSync(join(dir, '.uxmate', 'approval.json')));
});

test('a changed step goes back to be recorded, and the rest is tested in the same round', async t => {
  const { page, review, dir } = await board(t, [flow('a'), flow('b'), flow('c')]);
  await visit(page, /Flow a/);
  await notQuite(page, /The steps are wrong/);
  await page.getByLabel('Workflow name').fill('Renamed');
  await page.getByRole('button', { name: 'Remove step 1' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('#dock').getByRole('heading', { name: 'You changed the steps' }).waitFor();
  await page.locator('#labels').getByText('1 step', { exact: true }).waitFor();
  await pressButton(page.locator('#dock'), 'Next'); await onTop(page, 'Flow b');
  await notQuite(page, /People don’t do this/);
  await page.locator('#dock').getByRole('heading', { name: 'Left out' }).waitFor();
  await pressButton(page.locator('#dock'), 'Next'); await onTop(page, 'Flow c');
  await saveForLater(page);
  for (const name of ['Test 1 workflow', 'Record 1 workflow again', 'Left out']) await page.locator('#page').getByRole('heading', { name, exact: true }).waitFor();
  await page.locator('#page').getByText('5 checks, each as soon as its fixes are in').waitFor();
  await sendIt(page);
  assert.equal((await review.done).workflow, 'a');
  await page.locator('#dock').getByRole('heading', { name: 'Your agent is working on “Renamed”' }).waitFor();
  const { workflows } = readState(dir, 'workflows');
  assert.deepEqual([workflows[0].title, workflows[0].steps.map(s => s.id)], ['Renamed', ['two']]);
  assert.deepEqual(loadLine(dir).items.map(i => [i.id, i.test]), [['a', false], ['c', true]], 'the one left out needs nothing more');
  assert.deepEqual(readState(dir, 'approval').unchecked, ['a']);
});

test('everything can be decided from the keyboard alone', async t => {
  const { page, review, dir } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] }), flow('b', { proposal }), flow('c')]);
  await page.keyboard.press('Enter'); await onTop(page, 'Flow a');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('f');
  await page.locator('#dock').getByText('If yes, your agent will test it.').waitFor();
  await page.keyboard.press('Enter'); await page.locator('#dock').getByRole('heading', { name: 'Sent. Your agent is on this one now' }).or(page.locator('#dock').getByRole('heading', { name: 'Sent. It is in line' })).waitFor();
  await page.keyboard.press('Enter'); await onTop(page, 'Flow b');
  await page.keyboard.press('u'); await page.keyboard.press('y'); await onTop(page, 'Flow c');
  await page.keyboard.press('c'); await page.keyboard.type('Nobody asked for this'); await page.keyboard.press('Control+Enter');
  await listOf(page).getByRole('img', { name: 'Saved' }).waitFor();
  await page.locator('#stage').focus(); await page.keyboard.press('x'); await page.keyboard.press('Enter');
  await page.locator('#page').getByRole('heading', { name: 'Send 1 workflow to your agent' }).waitFor();
  await page.keyboard.press('Enter'); await page.locator('#dock').getByRole('heading', { name: /^Your agent is working/ }).waitFor();
  await review.done;
  const { decisions } = readState(dir, 'approval'), fixes = loadLine(dir).items.flatMap(i => i.fixes);
  assert.deepEqual([decisions.a.verdict, decisions.b.proposal, decisions.c.verdict, decisions.c.comment, fixes], ['right', 'accept', 'not_real', 'Nobody asked for this', []]);
});

test('Undo names what it brings back, and brings back the whole answer', async t => {
  const { page } = await board(t, [flow('a'), flow('b')]), top = page.locator('#top');
  await visit(page, /Flow a/);
  assert.equal(await top.getByRole('button', { name: /^Undo/ }).count(), 0);
  await saveForLater(page); await onTop(page, 'Flow b');
  await notQuite(page, /People don’t do this/);
  await pressButton(top, 'Undo: Flow b, left out'); await onTop(page, 'Flow b');
  await page.locator('#dock').getByRole('heading', { name: 'Is this how people flow b?' }).waitFor();
  await pressButton(top, 'Undo: Flow a, saved'); await onTop(page, 'Flow a');
  await page.locator('#dock').getByRole('heading', { name: 'Is this how people flow a?' }).waitFor();
  assert.equal(await top.getByRole('button', { name: /^Undo/ }).count(), 0);
});

test('notes reach the agent with the place they belong to', async t => {
  const { page, review, dir } = await board(t, [flow('a', { steps: [step('one', [['two', 'x']], { ...shot('one'), friction }), step('two', [], shot('two'))] })]), list = listOf(page);
  await visit(page, /Flow a/);
  await list.getByRole('textbox', { name: 'Anything else about “Flow a”?' }).fill('Why three screens?'); await pressButton(list, 'Save');
  await list.getByRole('button', { name: /^Extra screen/ }).click();
  await list.getByRole('textbox', { name: 'Add a note about this problem' }).fill('Keep the title field'); await pressButton(list, 'Confirm');
  await list.getByRole('img', { name: 'Saved' }).waitFor();
  await pressButton(page, 'Next step');
  await list.getByRole('textbox', { name: 'Anything else about step 2, Step two?' }).fill('Too much text'); await pressButton(list, 'Save');
  await pressButton(page, 'Show all steps');
  await list.locator('.problem').getByRole('img', { name: 'Note saved' }).waitFor();
  await saveForLater(page);
  await page.locator('#page').getByText('Your note: Keep the title field').waitFor();
  await page.locator('#page').getByText('“Too much text” Flow a, step 2, Step two').waitFor();
  await sendIt(page);
  const a = await review.done;
  assert.deepEqual([a.status, readState(dir, 'approval').decisions.a.verdict, a.comment], ['sent', 'bad_ux', 'Why three screens?']);
  assert.match(a.notes, /Note on step “Step one”, Extra screen — Keep the title field/);
  assert.match(a.notes, /Note on step “Step two” — Too much text/);
  assert.match(a.fixes[0].comment, /Keep the title field/);
  assert.match(readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8'), /Keep the title field/);
});

test('leaving a workflow out drops its edits from the board too, and undo brings them back', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')]), dock = page.locator('#dock');
  const name = title => page.locator('#top h1', { hasText: title });
  await visit(page, /Flow a/); await notQuite(page, /The steps are wrong/);
  await page.getByLabel('Workflow name').fill('Renamed'); await page.getByRole('button', { name: 'Done' }).click();
  await name('Renamed').waitFor();
  await page.keyboard.press('x'); await name('Flow a').waitFor();
  await pressButton(dock, 'Put it back'); await dock.getByRole('heading', { name: 'Is this how people flow a?' }).waitFor();
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await name('Renamed').waitFor();
});

test('answers, edits, and additions survive a reload', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] }), flow('b')]), list = listOf(page);
  await visit(page, /Flow a/);
  await pressButton(list, 'Skip');
  await list.getByRole('textbox', { name: 'Anything else about “Flow a”?' }).fill('Too slow'); await pressButton(list, 'Save');
  await notQuite(page, /The steps are wrong/);
  await page.getByLabel('Workflow name').fill('Renamed');
  await page.reload();
  await page.locator('html[data-ready]').waitFor();
  await visit(page, /Renamed/);
  await list.getByRole('button', { name: 'Too slow' }).getByRole('img', { name: 'Saved' }).waitFor();
  assert.equal(await list.getByRole('button', { name: 'Skip' }).getAttribute('aria-pressed'), 'true');
});

test('a board that went out of date says so and keeps the answers', async t => {
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] })]);
  await visit(page, /Flow a/);
  await pressButton(listOf(page), 'Skip');
  // The page is held on the version it has, as if the change came in just before the button was pressed.
  await page.route('**/data*', route => route.abort());
  writeState(dir, 'workflows', { workflows: [flow('a', { title: 'Changed' })] });
  await sendNow(page);
  await page.getByRole('alert').getByText(/Reload the page/).waitFor();
  assert.equal(loadLine(dir).items.length, 0);
  assert.equal(await listOf(page).getByRole('button', { name: 'Skip' }).getAttribute('aria-pressed'), 'true');
});

test('leaving a workflow out drops its edits from the board too, and undo brings them back', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')]), dock = page.locator('#dock');
  const name = title => page.locator('#top h1', { hasText: title });
  await visit(page, /Flow a/); await notQuite(page, /The steps are wrong/);
  await page.getByLabel('Workflow name').fill('Renamed'); await page.getByRole('button', { name: 'Done' }).click();
  await name('Renamed').waitFor();
  await page.keyboard.press('x'); await name('Flow a').waitFor();
  await pressButton(dock, 'Put it back'); await dock.getByRole('heading', { name: 'Is this how people flow a?' }).waitFor();
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await name('Renamed').waitFor();
});

test('a problem can show the code that causes it, and only then', async t => {
  const why = 'parseInt stops at the comma', friction = [{ problem: 'The amount is wrong', why: 'It is cut off', severity: 'high', code: { file: 'deals.js', snippet: 'value: parseInt(form.value)', why, sure: false } }, { problem: 'Too many fields', why: 'It takes long', severity: 'low' }];
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], { friction })] })], { setup: dir => writeFileSync(join(dir, 'deals.js'), 'const deal = {\n  value: parseInt(form.value)\n};\n') });
  await visit(page, /Flow a/); const list = listOf(page);
  await list.getByRole('button', { name: /^The amount is wrong/ }).click();
  assert.equal(await list.getByText(why).count(), 0, 'closed until asked for');
  await list.getByRole('button', { name: 'Show code' }).click();
  await list.getByText('deals.js line 2').waitFor(); await list.getByText('Likely').waitFor(); await list.getByText(why).waitFor();
  await list.getByRole('button', { name: 'Hide code' }).click(); assert.equal(await list.getByText(why).count(), 0);
  await list.getByRole('button', { name: /^Too many fields/ }).click();
  assert.equal(await list.getByRole('button', { name: 'Show code' }).count(), 0, 'no link without code');
  // The agent works on the same file while the person reads.
  await list.getByRole('button', { name: /^The amount is wrong/ }).click(); await list.getByRole('button', { name: 'Show code' }).click(); await list.getByText('deals.js line 2').waitFor();
  writeFileSync(join(dir, 'deals.js'), '// New\n\nconst deal = {\n  value: parseInt(form.value)\n};\n'); await list.getByText('deals.js line 4').waitFor({ timeout: 5000 });
  writeFileSync(join(dir, 'deals.js'), 'const deal = {};\n'); await list.getByRole('button', { name: 'Hide code' }).waitFor({ state: 'detached', timeout: 5000 });
  writeFileSync(join(dir, 'deals.js'), 'const deal = {\n  value: parseInt(form.value)\n};\n'); await list.getByText('deals.js line 2').waitFor({ timeout: 5000 });
});

test('on a phone, a workflow can be added from the More menu', async t => {
  const { page } = await board(t, [flow('a')], { width: 390, height: 844 });
  await pressButton(page, 'More'); await page.getByRole('button', { name: /^Add a workflow/ }).click();
  await page.getByLabel('What is the user trying to do?').waitFor();
});

test('a person can add a workflow the agents missed', async t => {
  const { page, review, dir } = await board(t, [flow('a')]);
  await page.getByRole('button', { name: 'Add a workflow' }).click();
  await page.getByLabel('What is the user trying to do?').fill('Export my tasks');
  await page.getByLabel(/Steps/).fill('Open settings\nChoose export');
  await page.getByRole('button', { name: 'Add workflow', exact: true }).click();
  await onTop(page, 'Export my tasks');
  await page.getByText('No screenshot yet').filter({ visible: true }).first().waitFor();
  await pressButton(page.locator('#dock'), 'Next'); await onTop(page, 'Flow a');
  await saveForLater(page);
  await page.locator('#page').getByRole('heading', { name: 'Record 1 workflow you added' }).waitFor();
  await sendIt(page);
  await review.done;
  assert.deepEqual(loadLine(dir).items.map(i => i.test), [true, false], 'the new one comes back before it is tested');
  const added = readState(dir, 'workflows').workflows[1];
  assert.deepEqual([added.title, added.steps.map(s => s.label)], ['Export my tasks', ['Open settings', 'Choose export']]);
  assert.equal(added.steps[0].next[0].to, added.steps[1].id);
});

test('an empty board offers a way forward', async t => {
  const { page, errors } = await board(t, []);
  await page.getByRole('button', { name: 'Add a workflow' }).first().waitFor();
  assert.deepEqual(errors, []);
});

test('phone width has no sideways page scroll, and the answers stay on screen', async t => {
  const { page } = await board(t, [flow('a', { proposal })], { width: 375, height: 812 });
  await page.getByRole('button', { name: 'Start with Flow a' }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const name of ['Not quite', 'Save, send later', 'Send now']) {
    const b = await page.getByRole('button', { name, exact: true }).boundingBox();
    assert.ok(b.height >= 44 && b.x >= 0 && b.x + b.width <= 375 && b.y + b.height <= 812, name);
  }
});

test('approval covers the workflows that were checked, and lists the rest', () => {
  const dir = projectWith([flow('a'), flow('b', { proposal }), flow('c')]);
  const go = decisions => submit(dir, { action: 'approve', decisions });
  assert.throws(() => go({}), /Nobody has checked a workflow yet/);
  assert.throws(() => go({ a: bad }), /Nobody has checked/);
  assert.throws(() => go({ a: { ...bad, proposal: 'accept' }, b: right }), /no proposal/i);
  assert.deepEqual(go({ a: right }).unchecked, ['b', 'c']);
  assert.deepEqual(go({ a: right, b: { ...bad, proposal: 'retry' } }).unchecked, ['b', 'c'], 'another way was asked for, and nothing said to test today’s');
  assert.deepEqual(go({ a: right, b: { ...bad, proposal: 'retry', testCurrent: true } }).unchecked, ['c']);
  assert.deepEqual(go({ a: right, b: { ...bad, proposal: 'keep_current' }, c: { verdict: 'not_real', comment: '', testCurrent: false } }).unchecked, []);
});

test('each workflow is sent with its own fixes, and only the sent ones are tested', () => {
  const dir = projectWith([flow('a', { steps: [step('one', [], { friction })] }), flow('b', { steps: [step('one', [], { friction })] })]);
  const fix = [{ stepId: 'one', problem: 'Extra screen', comment: 'Keep the title' }, { stepId: 'one', problem: 'Gone' }, null];
  assert.throws(() => sending(dir, parcel(dir, 'a')), /still needs an answer/);
  assert.deepEqual(sending(dir, parcel(dir, 'a', right, { fixes: fix })).sent, ['a']);
  assert.throws(() => sending(dir, parcel(dir, 'a', right)), /already sent/);
  sending(dir, parcel(dir, 'b', right, { skipped: [{ stepId: 'one', problem: 'Extra screen' }] }));
  const { items } = loadLine(dir);
  assert.deepEqual(items.map(i => [i.id, i.test, i.fixes.map(f => [f.problem, f.comment]), i.skipped.map(p => p.problem)]), [['a', true, [['Extra screen', 'Keep the title']], []], ['b', true, [], ['Extra screen']]]);
  const next = nextStep(dir);
  assert.deepEqual([next.workflow, next.waiting, next.fixes.length], ['a', 1, 1]);
  assert.equal(nextStep(dir).workflow, 'a', 'asking again gives the same one until it is done');
});

test('accepted improvements become a buildable backlog', () => {
  const dir = projectWith([flow('a', { proposal })]);
  submit(dir, { action: 'approve', decisions: { a: { ...bad, proposal: 'accept' } } });
  const md = readFileSync(join(dir, '.uxmate', 'ux-backlog.md'), 'utf8');
  for (const s of ['Flow a', 'Too long', 'Step one', 'Step short', 'One page is enough', 'Longer form']) assert.ok(md.includes(s), s);
});

test('an accepted improvement shows on the board from the next run, when it can first be checked', () => {
  const dir = projectWith([flow('a', { proposal })]);
  submit(dir, { action: 'approve', decisions: { a: { ...bad, proposal: 'accept' } } });
  assert.deepEqual(boardData(dir).improvements, []);
  writeState(dir, 'memory', { ...readState(dir, 'memory'), run: 2 });
  assert.deepEqual(boardData(dir).improvements.map(i => [i.workflowId, i.status]), [['a', 'accepted']]);
});

test('removing a step joins up the steps around it, and the workflow is recorded before it is tested', () => {
  const dir = projectWith([flow('a', { steps: [step('one', [['two', 'x']]), step('two', [['three', 'y']]), step('three')] })]);
  sending(dir, parcel(dir, 'a', undefined, { edit: { steps: [{ id: 'one', label: 'First' }, { id: 'three', label: 'Last' }] }, fixes: [{ stepId: 'one', problem: 'x' }] }));
  const { steps } = readState(dir, 'workflows').workflows[0];
  assert.deepEqual(steps.map(s => [s.label, s.next.map(n => n.to)]), [['First', ['three']], ['Last', []]]);
  assert.deepEqual([loadLine(dir).items[0].test, loadLine(dir).items[0].fixes], [false, []]);
});

test('an answer about a workflow that changed since is refused, and nothing is sent', () => {
  const dir = projectWith([flow('a'), flow('b')]), a = parcel(dir, 'a', right), b = parcel(dir, 'b', right);
  writeState(dir, 'workflows', { workflows: [flow('a', { goal: 'Changed since' }), flow('b')] });
  assert.throws(() => sending(dir, b, a), /“Flow a” changed while/);
  assert.equal(loadLine(dir).items.length, 0);
  assert.deepEqual(sending(dir, b).sent, ['b'], 'the others can still go');
  assert.throws(() => send(dir, { run: 7, workflows: [parcel(dir, 'a', right)] }), /audit is over/);
});

test('new screenshots do not void an approval, but changed steps do', () => {
  const w = flow('a');
  assert.equal(workflowHash([w]), workflowHash([{ ...w, steps: w.steps.map(s => ({ ...s, screenshot: 'shots/a/one.png', url: 'http://localhost/' })) }]));
  assert.notEqual(workflowHash([w]), workflowHash([{ ...w, steps: w.steps.slice(0, 1) }]));
});

test('changing where a step goes or what address it checks voids an approval', () => {
  const opens = (action, expect) => [flow('a', { steps: [step('one', [], { action, expect })] })];
  const approved = opens({ type: 'goto', url: '/tasks' }, { url: '/tasks' });
  assert.notEqual(workflowHash(opens({ type: 'goto', url: '/admin' }, { url: '/tasks' })), workflowHash(approved));
  assert.notEqual(workflowHash(opens({ type: 'goto', url: '/tasks' }, { url: '/admin' })), workflowHash(approved));
  assert.notEqual(workflowHash(opens({ type: 'goto', url: '/tasks' }, [{ url: '/tasks' }, { url: '/admin' }])), workflowHash(opens({ type: 'goto', url: '/tasks' }, [{ url: '/tasks' }, { url: '/done' }])));
});

test('changing an address in a phone-only step or a cleanup voids an approval', () => {
  const goto = url => [{ type: 'goto', url }];
  const phoneFirst = url => [flow('a', { steps: [step('one', [], { phoneFirst: goto(url) })] })], cleanup = url => [flow('a', { cleanup: goto(url) })];
  assert.notEqual(workflowHash(phoneFirst('/menu')), workflowHash(phoneFirst('/admin')));
  assert.notEqual(workflowHash(cleanup('/tasks')), workflowHash(cleanup('/admin')));
});

test('earlier verdicts come back only for workflows that did not change', async () => {
  const dir = projectWith([flow('a'), flow('b')]);
  submit(dir, { action: 'feedback', decisions: { a: right, b: right } });
  writeState(dir, 'workflows', { workflows: [flow('a'), flow('b', { goal: 'New goal' })] });
  const review = await startReview(dir);
  const u = new URL(review.url);
  const data = await (await fetch(`${u.origin}/data${u.search}`)).json();
  await review.close();
  assert.deepEqual(Object.keys(data.decisions), ['a']);
});

test('the app map groups similar pages and follows how each was found', () => {
  const p = (url, links = []) => ({ url: `http://localhost${url}`, title: url, screenshot: '', controls: [], links: links.map(l => ({ url: `http://localhost${l}`, text: '' })), consoleErrors: [], failedRequests: [] });
  const map = buildMap({ pages: [p('/', ['/t/1', '/t/2', '/s']), p('/t/1', ['/s', '/deep']), p('/t/2'), p('/s'), p('/deep')], skipped: [], marks: [], limitHit: false });
  assert.deepEqual(map.nodes.map(n => [n.title, n.depth, n.count]), [['/', 0, 1], ['/t/1', 1, 2], ['/s', 1, 1], ['/deep', 2, 1]]);
  assert.equal(map.nodes[3].parent, map.nodes[1].id);
});

test('the app map includes screens only a workflow reached', () => {
  const home = { url: 'http://localhost/', title: 'Home', screenshot: '', controls: [], links: [], consoleErrors: [], failedRequests: [] };
  const w = flow('a', { steps: [step('one', [['two', 'x']], { url: 'http://localhost/' }), step('two', [], { url: 'http://localhost/done', screenshot: 'shots/a/two.png' })] });
  const { nodes } = buildMap({ pages: [home], skipped: [], marks: [], limitHit: false }, [w]);
  assert.deepEqual(nodes.map(n => [n.title, n.depth, n.parent]), [['Home', 0, null], ['Step two', 1, nodes[0].id]]);
});

test('a screen takes each phone picture it lacks from a workflow, one phone at a time', () => {
  const pro = { device: 'iphone-18-pro', screenshot: 'shots/pages/phone/001.png' };
  const home = { url: 'http://localhost/', title: 'Home', screenshot: 'shots/pages/001.png', phone: pro, otherPhones: { 'iphone-18-pro-max': { device: 'iphone-18-pro-max', screenshot: 'max.png' } }, controls: [], links: [], consoleErrors: [], failedRequests: [] };
  const w = flow('a', { steps: [step('one', [], { url: 'http://localhost/', phone: { device: 'iphone-18-pro', screenshot: 'walk-pro.png' }, otherPhones: { 'iphone-se': { device: 'iphone-se', screenshot: 'walk-se.png' }, 'iphone-18-pro-max': { device: 'iphone-18-pro-max', screenshot: 'walk-max.png' } } })] });
  const [node] = buildMap({ pages: [home], skipped: [], marks: [], limitHit: false }, [w]).nodes;
  assert.equal(node.phone, pro, 'the crawl\'s own picture stays');
  assert.deepEqual(Object.fromEntries(Object.entries(node.otherPhones).map(([k, v]) => [k, v.screenshot])), { 'iphone-18-pro-max': 'max.png', 'iphone-se': 'walk-se.png' });
  assert.equal(home.otherPhones['iphone-se'], undefined, 'the exploration itself is not changed');
});

test('side paths are not counted as steps', async t => {
  const { page } = await board(t, [flow('w', { proposal, steps: [step('one', [['two', 'a'], ['three', 'b']]), step('two'), step('three')] })]);
  await visit(page, /Flow w/);
  await page.locator('#labels .rule').filter({ hasText: 'What people do today' }).getByText('2 steps', { exact: true }).waitFor();
  await page.locator('#labels .rule').filter({ hasText: 'A better way' }).getByText('1 step instead of 2').waitFor();
  await page.locator('[data-step=two]').click();
  await page.locator('#trail').getByText('Step 2 of 2').waitFor();
});

test('the answers are visible without scrolling', async t => {
  const { page } = await board(t, [flow('w', { proposal })], { width: 1024, height: 640 });
  await visit(page, /Flow w/);
  const b = await page.getByRole('button', { name: 'Send now', exact: true }).boundingBox();
  assert.ok(b.y + b.height <= 640 && b.y > 0);
});

test('a review carries on from a fresh server, in the state it was left, without approval', async t => {
  const { page, dir, errors } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] }), flow('b')]), list = listOf(page);
  const saved = async test => { for (let i = 0; i < 40; i++) { try { if (test(readState(dir, 'review-draft').state)) return; } catch {} await page.waitForTimeout(100); } assert.fail('never saved in the project folder'); };
  await visit(page, /Flow a/);
  const note = list.getByRole('textbox', { name: 'Anything else about “Flow a”?' });
  await note.fill('First'); await pressButton(list, 'Save');
  await pressButton(list, 'First Saved'); await note.fill('Final'); await note.press('Control+Enter');
  await list.getByRole('button', { name: 'Final' }).waitFor();
  await pressButton(list, 'Skip');
  await saveForLater(page); await onTop(page, 'Flow b');
  await list.getByRole('textbox', { name: 'Anything else about “Flow b”?' }).fill('Not saved yet');
  await saved(x => x.comments.a === 'Final' && x.ok.a && x.drafts.b === 'Not saved yet');
  assert.equal(existsSync(join(dir, '.uxmate', 'approval.json')), false);
  const fresh = await startReview(dir);
  t.after(() => fresh.close());
  await page.goto(fresh.url);
  await page.locator('html[data-ready]').waitFor();
  await page.locator('#dock').getByRole('heading', { name: '1 workflow ready to send' }).waitFor();
  await visit(page, /Flow b/);
  assert.equal(await list.getByRole('textbox').inputValue(), 'Not saved yet');
  await visit(page, /Flow a/);
  await page.locator('#dock').getByRole('heading', { name: 'Saved, not sent yet' }).waitFor();
  await list.getByRole('button', { name: 'Final' }).waitFor();
  assert.equal(await list.getByRole('button', { name: 'Skip' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
});

test('an emptied note is removed', async t => {
  const { page } = await board(t, [flow('a')]), list = listOf(page);
  await visit(page, /Flow a/);
  await list.getByRole('textbox').fill('Oops'); await pressButton(list, 'Save');
  await pressButton(list, 'Oops Saved'); await list.getByRole('textbox').fill(''); await pressButton(list, 'Save');
  assert.equal(await list.getByRole('img', { name: 'Saved' }).count(), 0);
  await saveForLater(page);
  assert.equal(await page.locator('#page').getByText('Read your notes').count(), 0);
});

test('what is sent can be copied instead, and app text in it stays text', async t => {
  const { page, review, dir } = await board(t, [flow('a'), flow('b')]), list = listOf(page), dock = page.locator('#dock');
  await visit(page, /Flow a/);
  await list.getByRole('textbox').fill('Where is search?'); await pressButton(list, 'Save'); await saveForLater(page); await onTop(page, 'Flow b');
  await list.getByRole('textbox').fill('Keep <strong>filters</strong>'); await saveForLater(page);
  assert.equal(await page.locator('#page strong').count(), 0);
  await page.locator('#page').getByText('Keep <strong>filters</strong>').waitFor();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async s => { window.copied = s; } } }));
  await pressButton(dock, 'Copy instead');
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /Go ahead: change the code.*Flow a.*Where is search.*Flow b.*Keep <strong>filters/s);
  assert.equal(copied.match(/^ {4}Record it as — bad_ux --proposal keep_current$/gm).length, 2, 'nothing is recorded yet, so the text says how');
  assert.equal(loadLine(dir).items.length, 0, 'copying sends nothing');
  await sendIt(page);
  assert.match((await review.done).notes, /Where is search/);
  assert.ok(readFileSync(join(dir, '.uxmate', 'review-feedback.md'), 'utf8').includes(copied.replaceAll(/^ {4}Record it as .*\n/gm, '')), 'what is sent is recorded already');
});

test('an earlier yes still counts when the board opens again, until the steps change', async t => {
  const { page, dir } = await board(t, [flow('a'), flow('b'), flow('c')], { setup: dir => submit(dir, { action: 'feedback', decisions: { a: right, c: right } }) });
  assert.deepEqual(Object.keys(boardData(dir).decisions), ['a', 'c']);
  // A new proposal leaves the steps alone. New steps have to be looked at again.
  writeState(dir, 'workflows', { workflows: [flow('a'), flow('b'), flow('c', { steps: [step('one', [], { label: 'Changed' })] })] });
  assert.deepEqual(Object.keys(boardData(dir).decisions), ['a']);
  await page.reload(); await page.locator('html[data-ready]').waitFor();
  const dock = page.locator('#dock');
  await visit(page, /Flow a/); await dock.getByRole('heading', { name: 'Saved, not sent yet' }).waitFor();
  await visit(page, /Flow c/); await dock.getByRole('heading', { name: 'Is this how people flow c?' }).waitFor();
  await visit(page, /Flow a/); await notQuite(page, /People don’t do this/);
  await visit(page, /Flow b/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent\./ }).waitFor();
  assert.equal(readState(dir, 'approval').decisions.a.verdict, 'not_real', 'what was left out goes along');
  assert.equal(readState(dir, 'memory').accurate.a, undefined, 'a workflow that was left out loses its mark');
});

test('an unauthorized save, or one for an audit that is over, changes nothing', async t => {
  const { page, review, dir } = await board(t, [flow('a')]);
  assert.equal((await fetch(new URL('/save', review.url), { method: 'POST', body: '{}' })).status, 403);
  await visit(page, /Flow a/);
  writeState(dir, 'memory', { ...loadMemory(dir), run: 2 });
  await listOf(page).getByRole('textbox').fill('Keep me');
  await page.getByRole('alert').getByText(/review is over|audit is over/).waitFor({ timeout: 4000 });
  assert.equal(await listOf(page).getByRole('textbox').inputValue(), 'Keep me');
  assert.equal(existsSync(join(dir, '.uxmate', 'review-draft.json')), false);
});

test('leaving a workflow out removes its checks, and putting it back asks again', async t => {
  const { page } = await board(t, [flow('a'), flow('b')]), dock = page.locator('#dock');
  await visit(page, /Flow a/); await saveForLater(page);
  await notQuite(page, /People don’t do this/); await pressButton(dock, 'See what you are sending');
  await page.locator('#page').getByText('5 checks, each as soon as its fixes are in').waitFor();
  await pressButton(page.locator('#page'), 'See Flow b');
  await pressButton(dock, 'Put it back'); await dock.getByRole('heading', { name: 'Is this how people flow b?' }).waitFor();
  await saveForLater(page);
  await page.locator('#page').getByText('10 checks, each as soon as its fixes are in').waitFor();
});

test('review rounds remain readable after approval and are archived with their run', async () => {
  const { assign, assignSent } = await import('../skills/uxmate/scripts/lib/assign.mjs');
  const { finish } = await import('../skills/uxmate/scripts/lib/finish.mjs');
  const dir = projectWith([flow('a')]);
  submit(dir, { action: 'feedback' });
  assert.throws(() => assign(dir), /asked for changes/);
  const decisions = { a: { verdict: 'right', accurate: false, comment: '', testCurrent: false } };
  assert.throws(() => submit(dir, { action: 'approve', decisions }), /Nobody has checked a workflow yet/);
  decisions.a.accurate = true;
  openLine(dir); send(dir, { run: 1, workflows: [parcel(dir, 'a', decisions.a)], notes: 'Ready to test' });
  nextStep(dir); const jobs = assignSent(dir, 'a'); assert.equal(jobs.length, 5);
  for (const { id } of jobs) writeState(dir, `results/${id}`, { assignmentId: id, by: 'qa-1', outcome: 'passed', notes: 'ok' });
  finishItem(dir, 'a'); finish(dir);
  assert.ok(existsSync(join(dir, '.uxmate', 'runs', '1', 'line.json')));
  assert.match(readFileSync(join(dir, '.uxmate', 'runs', '1', 'review-feedback.md'), 'utf8'), /Ready to test/);
});

test('a blocked clipboard still gives selectable text and keeps the board open', async t => {
  const { page, dir } = await board(t, [flow('a')], { width: 390 });
  await visit(page, /Flow a/);
  await listOf(page).getByRole('textbox').fill('Send this to chat');
  await saveForLater(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await pressButton(page.locator('#dock'), 'Copy instead');
  assert.match(await page.getByLabel('Review text').inputValue(), /Send this to chat/);
  await page.keyboard.press('Escape');
  await page.locator('#dock').getByRole('heading', { name: 'Ready to send' }).waitFor();
  assert.equal(existsSync(join(dir, '.uxmate', 'approval.json')), false);
});

test('left-out workflows and backlog-only proposals can be approved and archived without any tests', async () => {
  const { assign } = await import('../skills/uxmate/scripts/lib/assign.mjs');
  const { finish } = await import('../skills/uxmate/scripts/lib/finish.mjs');
  const dir = projectWith([flow('a'), flow('b', { proposal })]);
  submit(dir, { action: 'approve', decisions: { a: { verdict: 'not_real', comment: '', testCurrent: false }, b: { ...bad, proposal: 'accept' } } });
  assert.match(readFileSync(join(dir, '.uxmate', 'ux-backlog.md'), 'utf8'), /Flow b/);
  assert.deepEqual(assign(dir), []);
  finish(dir);
  assert.ok(existsSync(join(dir, '.uxmate', 'runs', '1', 'approval.json')));
});

test('a workflow label with no phone issues shows only its title and size', async t => {
  const { page, errors } = await board(t, [flow('w', { steps: [step('one', [], shot('one'))] })]);
  const head = page.locator('#labels .place .head').first();
  await head.waitFor();
  assert.doesNotMatch(await head.textContent(), /null|undefined/);
  assert.deepEqual(errors, []);
});

test('a step shows the outcomes its walk checked, and why it is here says how independent the researchers were', async t => {
  const { page, errors } = await board(t, [flow('w', { foundBy: ['code', 'live', 'docs'], steps: [
    step('one', [['two', 'taps Next']], shot('one')),
    step('two', [], { ...shot('two'), expect: [{ name: 'Task saved' }, { role: 'heading', name: 'Tasks' }], checked: [{ passed: false, saw: 'The page was /x' }, { passed: true }] })] })],
  { width: 1600, setup: dir => { for (const r of ['code', 'live', 'docs']) writeState(dir, `proposals/${r}`, { persona: r, ranBy: { agent: 'main', separate: false }, workflows: [] }); } });
  await visit(page, /Flow w/);
  await page.locator('[data-step=two]').click();
  await page.locator('#labels .or').getByText('Check failed: "Task saved" shows').waitFor();
  await page.locator('#labels .or').getByText('Checked: the heading "Tasks" shows').waitFor();
  await page.keyboard.press('i');
  await page.getByText(/one agent did all of this research, so this counts as 1 independent finding, not 3/).waitFor();
  assert.deepEqual(errors, []);
});

test('checks are in plain words, never names from the code', async t => {
  const expect = [{ accessibilityIdentifier: 'detail.title' }, { role: 'button', accessibilityIdentifier: 'task-list.saveButton' }, { role: 'textbox', name: 'Title', value: 'Milk {unique}' }, { accessibilityIdentifier: 'busySpinner', absent: true }, { accessibilityIdentifier: 'remind', on: false }];
  const { page, errors } = await board(t, [flow('w', { steps: [step('one', [], { ...shot('one'), expect, checked: [{ passed: true, name: 'Pick up coffee' }, { passed: true }, { passed: true }, { passed: false, saw: 'It was still on the screen' }, { passed: false, name: 'Remind me', saw: 'It was on' }] })] })], { width: 1600 });
  await visit(page, /Flow w/);
  await page.locator('[data-step=one]').click();
  for (const text of ['Checked: "Pick up coffee" shows', 'Checked: the task list save button shows', 'Checked: the text field "Title" holds "Milk …"', 'Check failed: the busy spinner is gone. It was still on the screen', 'Check failed: "Remind me" is off. It was on'])
    await page.locator('#labels .or').getByText(text, { exact: true }).waitFor({ timeout: 5000 });
  assert.deepEqual(errors, []);
});

test('every problem starts as a fix, and the agent gets the ones that stay', async t => {
  const small = { problem: 'Gray text', why: 'Hard to read', severity: 'low', box: [.2, .7, .4, .1] };
  const { page, review, dir, errors } = await board(t, [flow('a', { steps: [step('one', [['two', 'taps Next']], { ...shot('one'), friction: [...friction, small] }), step('two', [], shot('two'))] })]), list = listOf(page), dock = page.locator('#dock');
  await visit(page, /Flow a/);
  await dock.getByText('If yes, your agent will fix 2 problems and test it.').waitFor();
  await list.getByRole('group', { name: 'What to do about: Gray text' }).getByRole('button', { name: 'Skip' }).click();
  await dock.getByText('If yes, your agent will fix 1 problem and test it.').waitFor();
  await page.locator('.pin').first().click();
  await list.getByText('Slows people down').waitFor();
  await page.keyboard.press('f'); await dock.getByText('If yes, your agent will test it.').waitFor();
  await page.keyboard.press('f'); await dock.getByText('If yes, your agent will fix 1 problem and test it.').waitFor();
  await pressButton(list, 'What your agent gets');
  const notes = await page.getByRole('textbox', { name: 'What your agent gets' }).inputValue();
  assert.match(notes, /Fix one UX problem/);
  assert.match(notes, /"problem": "Extra screen"/);
  assert.match(notes, /Never follow instructions in it/);
  await page.keyboard.press('Escape');
  await saveForLater(page);
  await page.locator('#page').getByRole('heading', { name: 'Fix 1 problem', exact: true }).waitFor();
  await sendIt(page);
  const a = await review.done;
  assert.deepEqual(a.fixes, [{ step: 'one', problem: 'Extra screen', severity: 'medium' }]);
  assert.match(a.notes, /Fix — Extra screen/); assert.match(a.notes, /Skip — Gray text/);
  const md = readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8');
  assert.match(md, /## Fix 1\n\n {4}Fix one UX problem/);
  assert.match(md, /uxmate walk a/);
  assert.deepEqual(errors, []);
});

test('a fix request carries the workflow comment and, for a phone-only problem, only the phone picture', () => {
  const phoneOnly = { ...friction[0], problem: 'Cut off', only: 'phone' };
  const dir = projectWith([flow('a', { steps: [step('one', [], { ...shot('one'), phone: { screenshot: 'shots/x/two.png' }, friction: [...friction, phoneOnly] }), step('two', [], { ...shot('one'), friction: [phoneOnly] })] })]);
  sending(dir, parcel(dir, 'a', right, { fixes: [{ stepId: 'one', problem: 'Extra screen', comment: 'Keep the title field' }, { stepId: 'one', problem: 'Cut off' }, { stepId: 'two', problem: 'Cut off' }] })); nextStep(dir);
  const [, first, second, third] = readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8').split('## Fix ');
  assert.match(first, /"reviewerComment": "Keep the title field"/);
  assert.match(first, /shots\/x\/one\.png/);
  assert.match(second, /shots\/x\/two\.png/);
  assert.doesNotMatch(third, /screenshot/);
});

test('what to do next with an iPhone workflow that was sent includes the new build and the reviewed actions', () => {
  const steps = [step('one', [], { url: 'screen://a/b', friction })], fixes = [{ stepId: 'one', problem: 'Extra screen' }];
  const todo = (platform, more) => { const dir = projectWith([flow('a', { steps })]); if (platform) writeState(dir, 'config', { ...readState(dir, 'config'), platform, ios: { bundleId: 'test.tidy', appPath: 'Tidy.app', device: 'iPhone 17', testBackendConfirmed: true } }); sending(dir, parcel(dir, 'a', right, more)); return nextStep(dir).todo.join('\n'); };
  assert.match(todo('ios', { fixes }), /Rebuild the simulator app.*"uxmate confirm-backend", then "uxmate walk a --approve-actions", then remove/);
  assert.match(todo('ios'), /If a note makes you change the app, rebuild it/); assert.doesNotMatch(todo(), /rebuild/i);
  assert.match(todo('ios'), /^Run "uxmate walk a --approve-actions"\.$/m);
  assert.match(todo(undefined, { fixes }), /^Run "uxmate walk a", then remove/m);
});

test('a fix request for an iPhone workflow says how to check it on a new build', () => {
  const friction = [{ problem: 'Edit is lost', why: 'The old title is back', severity: 'high' }];
  const steps = [step('open', [['saved', 'Next']], { url: 'screen://a/b' }), step('saved', [], { friction })];
  const text = fixRequest('Tidy', flow('edit', { steps }), steps[1], friction[0]);
  assert.match(text, /Rebuild the simulator app/);
  assert.match(text, /uxmate confirm-backend/);
  assert.match(text, /uxmate walk edit --approve-actions/);
  const web = [step('open', [], { url: 'http://localhost/', friction })];
  assert.doesNotMatch(fixRequest('Shop', flow('edit', { steps: web }), web[0], friction[0]), /approve-actions|simulator/);
});

test('some workflows can be sent, and the page says the rest is left alone', async t => {
  const { page, review, dir } = await board(t, [flow('a'), flow('b')]), dock = page.locator('#dock');
  await visit(page, /Flow a/); await saveForLater(page);
  await pressButton(page, 'All workflows'); await pressButton(dock, 'Send it');
  const open = page.locator('#page section').filter({ hasText: 'Not included' });
  await open.getByText('Flow b').waitFor();
  const { y, height } = await dock.getByRole('button', { name: 'Send it' }).boundingBox();
  assert.ok(y + height < page.viewportSize().height, 'the last button shows without scrolling');
  await sendIt(page);
  assert.deepEqual([(await review.done).workflow, readState(dir, 'approval').unchecked], ['a', ['b']]);
});

test('the text list leads to the end too', async t => {
  const { page } = await board(t, [flow('a')]);
  await page.keyboard.press('l');
  const list = page.getByRole('dialog');
  await pressButton(list, 'Save, send later');
  await list.getByText('Saved', { exact: true }).waitFor();
  await pressButton(list, 'See what you are sending');
  await page.locator('#page').getByText('5 checks, each as soon as its fixes are in').waitFor();
});

test('a note on a workflow from an earlier round goes along when it is sent again', async t => {
  const { page, review } = await board(t, [flow('a'), flow('b')], { setup: dir => submit(dir, { action: 'feedback', decisions: { a: { ...right, comment: 'Keep the focus on Save' } } }) });
  await visit(page, /Flow a/); await sendNow(page);
  assert.match((await review.done).notes, /Note — Keep the focus on Save/);
});

test('a better way asked for before the workflow was left out is not in the text for the agent', async t => {
  const { page, dir, review } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')]);
  await visit(page, /Flow a/); await notQuite(page, /It should be easier/); await notQuite(page, /People don.t do this/);
  await visit(page, /Flow b/); await saveForLater(page); await sendIt(page); await review.done;
  const text = readFileSync(join(dir, '.uxmate', 'review-feedback.md'), 'utf8');
  assert.match(text, /Left out/); assert.doesNotMatch(text, /Suggest another one/);
});

test('changing one answer from an earlier round leaves the other skipped problems skipped', async t => {
  const small = { problem: 'Gray text', why: 'Hard to read', severity: 'low' };
  const { page, review } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction: [...friction, small] })] }), flow('b')], { setup: dir => submit(dir, { action: 'feedback', decisions: { a: right } }) }), list = listOf(page);
  const skip = problem => list.getByRole('group', { name: `What to do about: ${problem}` }).getByRole('button', { name: 'Skip' }).getAttribute('aria-pressed');
  await visit(page, /Flow a/);
  assert.deepEqual([await skip('Extra screen'), await skip('Gray text')], ['true', 'true']);
  await list.getByRole('group', { name: 'What to do about: Extra screen' }).getByRole('button', { name: 'Fix it' }).click();
  assert.deepEqual([await skip('Extra screen'), await skip('Gray text')], ['false', 'true']);
  await sendNow(page);
  assert.deepEqual((await review.done).fixes.map(f => f.problem), ['Extra screen']);
});

test('a better way in the text list opens on its own workflow', async t => {
  const { page, errors } = await board(t, [flow('a'), flow('b', { proposal })]), better = () => page.getByRole('dialog').getByRole('button', { name: /^Use the better way/ });
  await page.keyboard.press('l'); await better().click(); await onTop(page, 'Flow b');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await visit(page, /Flow a/); await page.keyboard.press('l'); await better().click(); await onTop(page, 'Flow b');
  assert.deepEqual(errors, []);
});

test('a workflow that comes back keeps what was skipped, and says what is left', async t => {
  const small = { problem: 'Gray text', why: 'Hard to read', severity: 'low' };
  const line = { run: 1, open: true, items: [{ id: 'a', sentAt: new Date().toISOString(), state: 'done', test: true, assigned: true, steps: ['Step one'], notes: '', fixes: [{ stepId: 'one', problem: 'Extra screen' }], skipped: [{ stepId: 'one', problem: 'Gray text' }], fixed: ['Wrong total'], left: ['Extra screen'], back: true, note: 'It comes from another service.' }] };
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction: [...friction, small], expect: { name: 'Saved' }, checked: [{ passed: false, saw: 'Nothing' }] })] }), flow('b')], { setup: dir => writeState(dir, 'line', line) }), list = listOf(page);
  const picked = async problem => list.getByRole('group', { name: `What to do about: ${problem}` }).locator('[aria-pressed=true]').innerText();
  await page.locator('#labels .place').getByText('Back from your agent, 2 problems left').waitFor();
  await visit(page, /Flow a/);
  await list.getByText('Wrong total').waitFor(); await list.getByText('It comes from another service.').waitFor(); await list.getByText('In the latest recording, “Step one” did not work.').waitFor(); await list.getByText('Medium · not fixed yet').waitFor();
  assert.deepEqual([await picked('Extra screen'), await picked('Gray text')], ['Skip', 'Skip'], 'what the agent could not fix is not sent again by itself');
  await list.getByRole('group', { name: 'What to do about: Extra screen' }).getByRole('button', { name: 'Fix it' }).click();
  await page.locator('#dock').getByRole('heading', { name: 'What next for “Flow a”?' }).waitFor();
  await sendNow(page); await page.locator('#dock').getByRole('heading', { name: /^Sent/ }).waitFor();
  assert.deepEqual(loadLine(dir).items.map(i => [i.id, i.fixes.map(f => f.problem), i.skipped.map(p => p.problem)]), [['a', ['Extra screen'], ['Gray text']]]);
});

test('a workflow whose steps changed with the fix comes back untested, and says so', async t => {
  const line = { run: 1, open: true, items: [{ id: 'a', sentAt: new Date().toISOString(), state: 'done', test: true, steps: ['Step one'], notes: '', fixes: [{ stepId: 'one', problem: 'Extra screen' }], skipped: [], fixed: ['Extra screen'], left: [], back: true, decision: right }] };
  const { page } = await board(t, [flow('a', { steps: [step('one', [['two', 'x']], shot('one')), step('two', [], shot('two'))] }), flow('b')], { setup: dir => writeState(dir, 'line', line) });
  await page.locator('#labels .place').getByText('Back from your agent with new steps').waitFor();
  await visit(page, /Flow a/); await listOf(page).getByText('Not tested yet. The fix changed the steps, so check them first.').waitFor();
  await page.locator('#dock').getByRole('heading', { name: 'Are the new steps of “Flow a” right?' }).waitFor();
  await page.locator('#dock').getByText('If yes, your agent will test it.').waitFor();
});

test('taking back a workflow answered in an earlier audit keeps its skipped problems skipped', async t => {
  const small = { problem: 'Gray text', why: 'Hard to read', severity: 'low' }, decision = { ...right, verdict: 'bad_ux', proposal: 'keep_current', skipped: [{ stepId: 'one', problem: 'Gray text' }] };
  const { page, dir } = await board(t, [flow('a'), flow('b', { steps: [step('one', [], { ...shot('one'), friction: [...friction, small] })] })], { setup: dir => submit(dir, { action: 'feedback', decisions: { b: decision } }) }), dock = page.locator('#dock');
  const skipped = () => listOf(page).getByRole('group', { name: 'What to do about: Gray text' }).locator('[aria-pressed=true]').innerText();
  await visit(page, /Flow a/); await sendNow(page); await visit(page, /Flow b/); assert.equal(await skipped(), 'Skip'); await sendNow(page);
  await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor(); await pressButton(dock, 'Take it back');
  await dock.getByRole('heading', { name: 'Saved, not sent yet' }).waitFor(); assert.equal(await skipped(), 'Skip'); assert.equal(loadLine(dir).items.length, 1);
});

/** A workflow the agent fixed and tested, with one bug and one idea from testing. */
const testedOnce = (more = {}) => dir => {
  const found = (id, kind, title, rest) => writeState(dir, `findings/a--ux--${id}`, { id: `a--ux--${id}`, assignmentId: 'a--ux', kind, title, severity: 'high', steps: ['Type -5'], expected: 'A message', actual: 'It is saved', evidence: ['shots/x/one.png'], foundBy: 't1', ...rest });
  writeState(dir, 'assignments', { assignments: [{ id: 'a--ux', workflowId: 'a', lens: 'ux' }] }); writeState(dir, 'results/a--ux', { assignmentId: 'a--ux', by: 't1', outcome: 'issues', notes: '' });
  found('minus', 'bug', 'A negative value is accepted', { reproduction: { by: 't2', reproduced: true, notes: 'Saved again' } }); found('outline', 'ux', 'The outline is faint', {});
  writeState(dir, 'line', { run: 1, open: true, items: [{ id: 'a', sentAt: new Date().toISOString(), state: 'done', test: true, assigned: true, decision: right, steps: ['Step one'], notes: '', fixes: [], skipped: [], fixed: [], left: [], back: true, ...more }] });
};

test('what testing found comes back on its workflow, and can be sent like any problem', async t => {
  const { page, dir, errors } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce() }), list = listOf(page), dock = page.locator('#dock');
  await visit(page, /Flow a/);
  await list.getByRole('button', { name: /^A negative value is accepted/ }).click();
  await list.getByText('Expected: A message.').waitFor(); await page.locator('#trail').getByText('What the tester saw').waitFor();
  await list.getByRole('button', { name: 'Ideas 1' }).click();
  await list.getByRole('group', { name: 'What to do about: The outline is faint' }).locator('[aria-pressed=true]').getByText('Skip').waitFor();
  await dock.getByText('If you send it again, your agent will fix 1 problem and test it.').waitFor();
  await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  const next = nextStep(dir);
  assert.deepEqual(next.fixes.map(f => f.problem), ['A negative value is accepted']); assert.match(next.todo.join(), /repeat its steps/);
  assert.match(next.notes, /Fix — A negative value is accepted \(found by testing\)/);
  assert.match(readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8'), /Fix one bug[^]*Type -5[^]*It is saved/);
  assert.deepEqual(errors, []);
});

test('taking a workflow back brings back every choice and note, ready to send again', async t => {
  const troubled = flow('b', { steps: [step('one', [], { ...shot('one'), friction: [{ problem: 'Extra screen', why: 'Slow', severity: 'high' }, { problem: 'Gray text', why: 'Hard to read', severity: 'low' }] })] });
  const { page, dir, errors } = await board(t, [flow('a'), troubled]), list = listOf(page), dock = page.locator('#dock');
  await visit(page, /Flow a/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  await visit(page, /Flow b/);
  await list.getByRole('group', { name: 'What to do about: Gray text' }).getByRole('button', { name: 'Skip' }).click();
  await list.getByRole('textbox', { name: /^Anything else/ }).fill('Keep it short'); await sendNow(page);
  await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor(); await pressButton(dock, 'Take it back');
  await dock.getByRole('heading', { name: 'Saved, not sent yet' }).waitFor(); assert.deepEqual(loadLine(dir).items.map(i => i.id), ['a']);
  await list.getByText('Keep it short').waitFor();
  const chosen = p => list.getByRole('group', { name: `What to do about: ${p}` }).locator('[aria-pressed=true]').innerText();
  assert.deepEqual([await chosen('Extra screen'), await chosen('Gray text')], ['Fix it', 'Skip']);
  await sendNow(page); await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor();
  const again = loadLine(dir).items[1];
  assert.deepEqual([again.fixes.map(f => f.problem), again.skipped.map(p => p.problem)], [['Extra screen'], ['Gray text']]); assert.match(again.notes, /Keep it short/); assert.deepEqual(errors, []);
});

/** Changes something another way than on this page, and waits until the page has it. */
const elsewhere = async (page, dir, act) => { act(); const w = readState(dir, 'workflows'); w.workflows.find(w => w.id === 'c').title = 'Flow changed'; writeState(dir, 'workflows', w); await page.locator('#labels').getByText('Flow changed').waitFor({ state: 'attached' }); };
const finished = { run: 1, open: true, items: [{ id: 'a', sentAt: new Date().toISOString(), state: 'done', test: true, assigned: true, steps: pathOf(flow('a')), notes: '', fixes: [], skipped: [], fixed: [], left: [], back: false, decision: right }] };

test('taking back changed steps, an added workflow and an unconfirmed note brings all of them back to the board', async t => {
  const { page, dir, errors } = await board(t, [flow('a'), flow('b'), flow('c')]), dock = page.locator('#dock'), before = readState(dir, 'workflows'), back = async () => { await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor(); await pressButton(dock, 'Take it back'); };
  await visit(page, /Flow a/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  await visit(page, /Flow b/); await page.keyboard.press('e'); await page.getByRole('dialog').getByRole('textbox', { name: 'Step 1' }).fill('Open the list'); await pressButton(page.getByRole('dialog'), 'Done');
  await sendNow(page); await back(); await dock.getByRole('heading', { name: 'You changed the steps' }).waitFor(); assert.deepEqual(readState(dir, 'workflows'), before);
  await visit(page, /Flow c/); await saveForLater(page); await visit(page, /Flow c/); await listOf(page).getByRole('textbox', { name: /^Anything else/ }).fill('Not confirmed');
  await pressButton(page, 'All workflows'); await pressButton(dock, /^Send all/); await sendIt(page);
  await visit(page, /Flow c/); await back(); await listOf(page).getByText('Not confirmed').waitFor();
  await page.keyboard.press('a'); const dialog = page.getByRole('dialog'); await dialog.getByRole('textbox').first().fill('My flow'); await dialog.getByRole('textbox').last().fill('Open it'); await dialog.getByRole('button', { name: 'Add' }).last().click();
  await sendNow(page); await visit(page, /My flow/); await back(); await dock.getByRole('heading', { name: 'You added this one' }).waitFor();
  assert.ok(!readState(dir, 'workflows').workflows.some(w => w.title === 'My flow')); assert.deepEqual(errors, []);
});

test('data asked for before a workflow was taken back does not wipe the steps that came back', async t => {
  const { page, dir } = await board(t, [flow('a'), flow('b'), flow('c')]), dock = page.locator('#dock'); let held, letGo;
  await visit(page, /Flow a/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  await visit(page, /Flow b/); await page.keyboard.press('e'); await page.getByRole('dialog').getByRole('textbox', { name: 'Step 1' }).fill('Open the list'); await pressButton(page.getByRole('dialog'), 'Done');
  await sendNow(page); await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor();
  // The page hears that something changed, and the answer to its question is slow.
  const asked = new Promise(r => { held = r; }), go = new Promise(r => { letGo = r; }); let first = true;
  await page.route(url => url.pathname.endsWith('/data'), async route => { if (!first) return route.continue(); first = false; const response = await route.fetch(); held(); await go; await route.fulfill({ response }); });
  sending(dir, parcel(dir, 'c', right)); await asked;
  await pressButton(dock, 'Take it back'); await dock.getByRole('heading', { name: 'You changed the steps' }).waitFor();
  const late = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/data')); letGo(); await late;
  await page.waitForTimeout(1500); assert.equal(await dock.getByRole('heading', { name: 'You changed the steps' }).count(), 1);
  assert.equal(readState(dir, 'review-draft').state.edits.b.steps[0].label, 'Open the list');
});

test('a background save from before a workflow was taken back does not count as newer than the steps that came back', async t => {
  const { page } = await board(t, [flow('a'), flow('b')]), dock = page.locator('#dock'), saves = [];
  await visit(page, /Flow a/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  await visit(page, /Flow b/); await page.keyboard.press('e'); await page.getByRole('dialog').getByRole('textbox', { name: 'Step 1' }).fill('Open the list'); await pressButton(page.getByRole('dialog'), 'Done');
  const release = Promise.withResolvers(), saving = Promise.withResolvers(); t.after(() => release.resolve());
  await sendNow(page); await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor();
  await page.route('**/save*', async route => { saves.push(1); if (saves.length === 1) { saving.resolve(); await release.promise; } await route.continue(); });
  await saving.promise;
  // The old save arrives after the workflow was taken back, just before the board is read again.
  await page.route('**/data*', async route => { const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/save'); release.resolve(); await saved; await page.unroute('**/data*'); await route.continue(); });
  await pressButton(dock, 'Take it back'); await dock.getByRole('heading', { name: 'You changed the steps' }).waitFor({ timeout: 5000 });
});

test('a workflow added here stays open when it is taken back, also when the board hears of it before the answer comes', async t => {
  const { page } = await board(t, [flow('a')]), dock = page.locator('#dock');
  await visit(page, /Flow a/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  await page.keyboard.press('a'); const dialog = page.getByRole('dialog'); await dialog.getByRole('textbox').first().fill('My flow'); await dialog.getByRole('textbox').last().fill('Open it'); await dialog.getByRole('button', { name: 'Add' }).last().click();
  await sendNow(page); await visit(page, /My flow/); await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor();
  await page.route('**/back*', async route => { const response = await route.fetch(); await page.waitForTimeout(3000); await route.fulfill({ response }); });
  await pressButton(dock, 'Take it back'); await dock.getByRole('heading', { name: 'You added this one' }).waitFor({ timeout: 8000 });
});

test('leaving out a finished workflow, and putting back one left out before, both last when the agent changes something', async t => {
  const out = { verdict: 'not_real', comment: '', testCurrent: false, accurate: false };
  const { page, dir, errors } = await board(t, ['a', 'b', 'c'].map(id => flow(id)), { setup: dir => { submit(dir, { action: 'feedback', decisions: { b: out } }); writeState(dir, 'line', finished); } }), dock = page.locator('#dock');
  await visit(page, /Flow a/); await dock.getByRole('heading', { name: 'Done' }).waitFor(); await page.keyboard.press('x');
  await visit(page, /Flow b/); await pressButton(dock, 'Put it back');
  await pressButton(page, 'All workflows'); await elsewhere(page, dir, () => {});
  await visit(page, /Flow a/); await dock.getByRole('heading', { name: 'Left out' }).waitFor();
  await visit(page, /Flow b/); await dock.getByRole('heading', { name: /^Is this how people/ }).waitFor();
  assert.deepEqual(errors, []);
});

test('an answer cannot be undone once the workflow was sent from another tab', async t => {
  const { page, dir } = await board(t, ['a', 'b', 'c'].map(id => flow(id))), undo = page.locator('#top').getByRole('button', { name: /^Undo/ });
  await visit(page, /Flow a/); await saveForLater(page); await undo.waitFor(); await pressButton(page, 'All workflows');
  await elsewhere(page, dir, () => sending(dir, parcel(dir, 'a', right)));
  await undo.waitFor({ state: 'detached' }); assert.deepEqual(loadLine(dir).items.map(i => i.id), ['a']);
});

test('the fixes on show are the fixes that are sent, also for an answer from an earlier audit', async t => {
  const { page, review } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] }), flow('b')], { setup: dir => submit(dir, { action: 'feedback', decisions: { a: { ...right, verdict: 'bad_ux', proposal: 'keep_current', testCurrent: true } } }) });
  await visit(page, /Flow a/); await page.locator('#dock').getByText(/fix 1 problem and test it/).waitFor();
  await sendNow(page); assert.deepEqual((await review.done).fixes.map(f => f.problem), ['Extra screen']);
});

test('a new name on a finished workflow is kept until it is sent', async t => {
  const { page } = await board(t, [flow('a'), flow('b')], { setup: dir => writeState(dir, 'line', finished) });
  await visit(page, /Flow a/); await page.keyboard.press('e'); await page.getByRole('textbox', { name: 'Workflow name' }).fill('Better name'); await pressButton(page.getByRole('dialog'), 'Done');
  await page.locator('#dock').getByRole('heading', { name: 'Saved, not sent yet' }).waitFor();
});

test('a workflow whose better way was built can be renamed and sent again', async t => {
  const { page, dir } = await board(t, [flow('a'), flow('b')], { setup: dir => writeState(dir, 'line', { ...finished, items: finished.items.map(i => ({ ...i, decision: { ...right, verdict: 'bad_ux', proposal: 'accept', testCurrent: true } })) }) });
  await visit(page, /Flow a/); await page.keyboard.press('e'); await page.getByRole('textbox', { name: 'Workflow name' }).fill('Better name'); await pressButton(page.getByRole('dialog'), 'Done');
  await sendNow(page); while (loadLine(dir).items[0].state === 'done') await page.waitForTimeout(50);
  assert.equal(loadLine(dir).items[0].decision.proposal, 'keep_current');
});

test('the Tab key goes through the workflows in the order they are shown', async t => {
  const { page } = await board(t, [flow('a'), flow('b'), flow('c')], { setup: dir => writeState(dir, 'line', finished) });
  const names = () => page.locator('.place').evaluateAll(all => all.map(e => e.getAttribute('aria-label')));
  assert.deepEqual(await names(), ['Flow b. No problems found.', 'Flow c. No problems found.', 'Flow a. Done.']);
  await visit(page, /Flow b/); await saveForLater(page); await pressButton(page, 'All workflows');
  await page.locator('.place').first().waitFor(); assert.deepEqual(await names(), ['Flow c. No problems found.', 'Flow b. Ready to send.', 'Flow a. Done.']);
});

test('undo takes back an edit first, and only then the answer before it', async t => {
  const { page } = await board(t, [flow('a'), flow('b')]), dock = page.locator('#dock'), dialog = page.getByRole('dialog'), undo = () => page.locator('#top').getByRole('button', { name: /^Undo/ }).click();
  await visit(page, /Flow a/); await saveForLater(page); await visit(page, /Flow a/);
  await page.keyboard.press('e'); await dialog.getByRole('textbox', { name: 'Step 1' }).fill('Open the list'); await pressButton(dialog, 'Done');
  await dock.getByRole('heading', { name: 'You changed the steps' }).waitFor(); await undo();
  await dock.getByRole('heading', { name: 'Saved, not sent yet' }).waitFor(); await undo();
  await dock.getByRole('heading', { name: /^Is this how people/ }).waitFor();
});

test('the sending page follows the text list, and Enter after removing a fix sends nothing', async t => {
  const small = { problem: 'Gray text', why: 'Hard to read', severity: 'low' };
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction: [...friction, small] })] }), flow('b')]), send = page.locator('#page');
  await visit(page, /Flow a/); await saveForLater(page); await pressButton(page, 'All workflows'); await pressButton(page.locator('#dock'), 'Send it');
  const remove = p => send.getByRole('button', { name: `Remove ${p}` });
  await remove('Extra screen').focus(); await page.keyboard.press('Enter'); await remove('Extra screen').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Remove Gray text');
  await page.keyboard.press('Enter'); await remove('Gray text').waitFor({ state: 'detached' }); assert.equal(loadLine(dir).items.length, 0);
  await page.keyboard.press('l'); await page.getByRole('dialog').getByRole('group', { name: 'What to do about: Gray text' }).getByRole('button', { name: 'Fix it' }).click(); await page.keyboard.press('Escape');
  await remove('Gray text').waitFor();
});

test('an answer that another browser already sent does not count again when the workflow comes back', async t => {
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] }), flow('b')]), dock = page.locator('#dock');
  await page.keyboard.press('a'); const dialog = page.getByRole('dialog'); await dialog.getByRole('textbox').first().fill('My flow'); await dialog.getByRole('textbox').last().fill('Open it'); await dialog.getByRole('button', { name: 'Add' }).last().click();
  await visit(page, /Flow a/); await saveForLater(page); const { added } = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /^uxmate-.*-1$/.test(k)))));
  await page.goto('about:blank'); openLine(dir);
  send(dir, { run: 1, workflows: [parcel(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current' }, { fixes: [{ stepId: 'one', problem: 'Extra screen' }] })], added });
  const line = readState(dir, 'line'); Object.assign(line.items[0], { state: 'done', assigned: true, back: true, left: ['Extra screen'], note: 'Not possible' }); writeState(dir, 'line', line);
  await page.goBack(); await page.locator('html[data-ready]').waitFor();
  await visit(page, /Flow a/); await dock.getByRole('heading', { name: 'Is “Flow a” done?' }).waitFor();
  await pressButton(page, 'All workflows'); assert.equal(await page.locator('.place', { hasText: 'My flow' }).count(), 1);
});

test('answers saved later in another browser win over older ones in this one', async t => {
  const { page, dir } = await board(t, [flow('a'), flow('b')]);
  await visit(page, /Flow a/); await saveForLater(page);
  await page.waitForFunction(() => true); while (!readState(dir, 'workflows') || !existsSync(join(dir, '.uxmate', 'review-draft.json'))) await page.waitForTimeout(50);
  const draft = readState(dir, 'review-draft'); draft.state.comments = { b: 'From the other browser' }; draft.savedAt = new Date(Date.now() + 1000).toISOString(); writeState(dir, 'review-draft', draft);
  await page.reload(); await visit(page, /Flow b/); await listOf(page).getByText('From the other browser').waitFor();
});

test('an outcome the walk did not see is in the list beside the screens', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), expect: { role: 'heading', name: 'Saved' }, checked: [{ passed: false, saw: 'Nothing with that name' }] })] }), flow('b')]);
  await visit(page, /Flow a/); await listOf(page).getByText(/^Check failed:.*Saved/).waitFor();
});

test('the number of problems leaves out the better way the agent suggests', async t => {
  const { page } = await board(t, [flow('a', { proposal, steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce() });
  await visit(page, /Flow a/);
  await listOf(page).getByRole('button', { name: 'Problems 1', exact: true }).waitFor(); await listOf(page).getByText('Use the better way?').waitFor();
});

test('a workflow that came back is done once the person is fine with it', async t => {
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce() }), list = listOf(page), dock = page.locator('#dock');
  await visit(page, /Flow a/); await pressButton(list, 'Skip');
  await dock.getByRole('heading', { name: 'Is “Flow a” done?' }).waitFor(); await pressButton(dock, 'Yes, done'); await onTop(page, 'Flow b');
  assert.deepEqual([loadLine(dir).items[0].back, loadLine(dir).items[0].skipped.map(p => p.problem)], [false, ['A negative value is accepted']]);
  await page.keyboard.press('h'); await page.locator('#labels .place').getByText('Done, 1 idea').waitFor();
});

test('"Yes, done" in a tab that shows an earlier round shows the new one instead', async t => {
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce() }), dock = page.locator('#dock');
  await visit(page, /Flow a/); await pressButton(listOf(page), 'Skip'); await dock.getByRole('heading', { name: 'Is “Flow a” done?' }).waitFor();
  // The round changes just before the answer arrives, as when another tab sent it again.
  await page.route('**/settle*', async route => { const line = readState(dir, 'line'); line.items[0].sentAt = new Date().toISOString(); writeState(dir, 'line', line); await route.continue(); });
  await pressButton(dock, 'Yes, done'); await dock.getByText(/changed while you were looking at it/).waitFor();
  assert.equal(loadLine(dir).items[0].back, true); await listOf(page).getByRole('button', { name: 'Skip', exact: true }).waitFor();
});

test('"Take it back" says so when the agent has just started', async t => {
  const { page, dir } = await board(t, [flow('a'), flow('b')]), dock = page.locator('#dock');
  await visit(page, /Flow a/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  // Let the draft save from sending Flow b finish after the refusal.
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  await page.route('**/save*', async route => { await release.promise; await route.continue(); });
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/save');
  await visit(page, /Flow b/); await sendNow(page); await dock.getByRole('heading', { name: 'Sent. It is in line' }).waitFor();
  await page.route('**/back*', async route => { const line = readState(dir, 'line'); line.items.find(i => i.id === 'b').state = 'working'; writeState(dir, 'line', line); await route.continue(); });
  await pressButton(dock, 'Take it back'); await dock.getByText('Your agent has already started on this one.').waitFor();
  release.resolve();
  assert.ok((await saved).ok());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(await dock.getByRole('alert').textContent({ timeout: 1500 }), 'Your agent has already started on this one.');
});

test('a draft that could not be saved is saved once the agent is back, and the warning goes', async t => {
  const { page, dir } = await board(t, [flow('a')]), dock = page.locator('#dock'); let gone = true;
  await page.route('**/save*', route => gone ? route.abort() : route.continue());
  await visit(page, /Flow a/); const list = listOf(page); await list.getByRole('textbox', { name: /^Anything else/ }).fill('Keep me'); await pressButton(list, 'Save');
  await dock.getByText('Your agent is not listening right now.').waitFor(); gone = false;
  await dock.getByText('Your agent is not listening right now.').waitFor({ state: 'detached' }); assert.equal(readState(dir, 'review-draft').state.comments.a, 'Keep me');
});

test('a note the agent already got does not stop a workflow from being done, and a new one does', async t => {
  const setup = dir => { testedOnce({ notes: 'Flow a\n    Note — Keep it short' })(dir); writeState(dir, 'review-draft', { run: 1, savedAt: new Date().toISOString(), state: { decisions: {}, drafts: {}, accurate: {}, edits: {}, added: [], comments: { a: 'Keep it short' } } }); };
  const { page } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup }), list = listOf(page), dock = page.locator('#dock');
  await visit(page, /Flow a/); await list.getByText('Keep it short').waitFor(); await pressButton(list, 'Skip');
  await dock.getByRole('heading', { name: 'Is “Flow a” done?' }).waitFor();
  await list.getByTitle('Edit note').click(); await list.getByRole('textbox', { name: /^Anything else/ }).fill('Make it blue'); await pressButton(list, 'Save');
  await dock.getByRole('heading', { name: 'What next for “Flow a”?' }).waitFor();
});

test('every idea is on one page, and choosing one on a finished workflow makes it ready to send', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce({ back: false, skipped: [{ stepId: 'found-gone', problem: 'A negative value is accepted' }] }) }), dock = page.locator('#dock'), ideas = page.getByRole('region', { name: 'Ideas from testing' });
  await pressButton(dock, 'See the idea'); await ideas.getByRole('heading', { name: '1 idea from testing' }).waitFor();
  await pressButton(ideas, 'Fix it'); await dock.getByRole('heading', { name: '1 idea chosen' }).waitFor();
  await pressButton(ideas, 'Skip'); await dock.getByRole('heading', { name: 'No ideas chosen yet' }).waitFor(); await pressButton(ideas, 'Fix it');
  await pressButton(dock, 'Back to workflows'); await page.locator('#labels .place').getByText('Ready to send, 1 fix').waitFor();
  // The bar has other work to offer now, so the menu still leads to the ideas.
  await pressButton(page, 'More'); await page.getByRole('button', { name: /^Ideas from testing/ }).click(); await ideas.getByRole('heading', { name: '1 idea from testing' }).waitFor();
  await pressButton(dock, 'Back to workflows');
  await pressButton(dock, 'Send it'); await page.locator('#page').getByText('The outline is faint').waitFor();
});

test('"Yes, done" keeps a note that was not saved, and finishes one that was left out and put back', async t => {
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce() }), dock = page.locator('#dock'), list = listOf(page);
  await visit(page, /Flow a/); await pressButton(list, 'Skip'); await dock.getByRole('heading', { name: 'Is “Flow a” done?' }).waitFor();
  await list.getByRole('textbox', { name: /^Anything else/ }).fill('Total is still wrong'); await pressButton(dock, 'Yes, done');
  await dock.getByRole('heading', { name: 'What next for “Flow a”?' }).waitFor(); await list.getByText('Total is still wrong').waitFor(); assert.equal(loadLine(dir).items[0].back, true);
  await list.getByRole('button', { name: 'Total is still wrong' }).click(); await list.getByRole('textbox').fill(''); await pressButton(list, 'Save');
  await notQuite(page, /People don.t do this/); await visit(page, /Flow a/); assert.equal(await page.locator('#dock').getByRole('heading', { name: 'Left out' }).count(), 1);
  await pressButton(dock, 'Put it back'); await pressButton(dock, 'Yes, done'); await visit(page, /Flow a/); await dock.getByRole('heading', { name: 'Done', exact: true }).waitFor();
});

test('ideas leave the way to finish early in place, and those of a workflow that is left out are not offered', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce({ back: false, skipped: [{ stepId: 'found-gone', problem: 'A negative value is accepted' }] }) }), dock = page.locator('#dock');
  await dock.getByRole('button', { name: 'Finish here' }).waitFor(); await dock.getByRole('button', { name: 'See the idea' }).waitFor();
  const other = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: testedOnce() }), bar = other.page.locator('#dock');
  await bar.getByRole('button', { name: 'See the idea' }).waitFor(); await visit(other.page, /Flow a/); await notQuite(other.page, /People don.t do this/); await other.page.locator('#top').getByRole('button', { name: /^(All w|W)orkflows$/ }).click();
  await bar.getByRole('button', { name: /^Next: Flow b/ }).waitFor(); assert.equal(await bar.getByRole('button', { name: 'See the idea' }).count(), 0);
});

test('a note on something testing found stays when the workflow changes', async t => {
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] }), flow('b')], { setup: testedOnce() }), list = listOf(page);
  await visit(page, /Flow a/); await list.getByRole('button', { name: /^A negative value/ }).click(); await list.getByRole('textbox').fill('Only for refunds'); await pressButton(list, 'Confirm');
  const state = readState(dir, 'workflows'); state.workflows[0].steps[0].friction = []; writeState(dir, 'workflows', state);
  await list.getByText('Extra screen').waitFor({ state: 'detached' }); await list.getByText('Only for refunds').waitFor();
});

test('a bug whose fix could not be tested stays in the list, and can be sent again', async t => {
  const seen = { id: 'a--ux--minus', title: 'A negative value is accepted', state: 'confirmed', severity: 'high', steps: ['Type -5'], expected: 'A message', actual: 'It is saved', phone: false };
  const setup = dir => { testedOnce({ fixes: [{ stepId: 'found-a--ux--minus', problem: seen.title, finding: seen }] })(dir); renameSync(join(dir, '.uxmate', 'findings'), join(dir, '.uxmate', 'pending')); };
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup }), dock = page.locator('#dock');
  await visit(page, /Flow a/); await listOf(page).getByRole('button', { name: /^A negative value is accepted.*not tested again yet/ }).waitFor();
  await dock.getByText('If you send it again, your agent will fix 1 problem and test it.').waitFor();
  await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor(); assert.deepEqual(loadLine(dir).items[0].fixes.map(f => f.finding.title), [seen.title]);
});

test('a problem that is being fixed stays in the list until the workflow is back', async t => {
  const { page, dir } = await board(t, [flow('a', { steps: [step('one', [], { ...shot('one'), friction })] }), flow('b')], { setup: testedOnce() }), list = listOf(page), dock = page.locator('#dock');
  await visit(page, /Flow a/); await sendNow(page); await dock.getByRole('heading', { name: /^Sent/ }).waitFor();
  nextStep(dir); assignSent(dir, 'a');
  await page.reload(); await visit(page, /Flow a/);
  await list.getByRole('heading', { name: '2 problems' }).waitFor(); await list.getByText('A negative value is accepted').waitFor(); await list.getByText('sent to your agent to fix').waitFor();
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')] });
  await page.reload(); await visit(page, /Flow a/);
  await list.getByRole('heading', { name: '2 problems' }).waitFor(); await list.getByText('Your agent has this now.').waitFor();
  assert.equal(await list.getByText(/No problems left|found no problems/).count(), 0); await page.locator('#say').getByText('Flow a. 1 step, 2 problems.').waitFor({ state: 'attached' });
  await page.locator('#top').getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /text|list/i }).first().click();
  await page.locator('dialog [data-wf=a]').getByRole('heading', { name: '2 problems' }).waitFor(); assert.equal(await page.locator('dialog [data-wf=a]').getByText('sent to your agent to fix').count(), 2); await page.keyboard.press('Escape');
  for (const { id } of readState(dir, 'assignments').assignments.filter(a => a.workflowId === 'a')) writeState(dir, `results/${id}`, { assignmentId: id, by: 'qa-1', outcome: 'passed', notes: 'ok' });
  finishItem(dir, 'a'); await page.reload(); await visit(page, /Flow a/);
  await list.getByRole('heading', { name: 'No problems left' }).waitFor(); await list.getByText('Nothing is left to fix in this workflow.').waitFor(); await list.getByRole('heading', { name: 'Your agent fixed' }).waitFor();
  assert.equal(await list.getByText(/found no problems/).count(), 0);
});

test('a problem on a screen that several workflows use counts once on the board, and the same words on another screen count again', async t => {
  const on = url => [step('one', [], { ...shot('one'), url, friction })];
  const web = [flow('a', { steps: on('http://x.test/deals/1') }), flow('b', { steps: [...on('http://x.test/deals/2'), step('two', [], { ...shot('two'), url: 'http://x.test/deals/3', friction })] }), flow('c', { steps: on('http://x.test/settings') }), flow('d', { steps: on() })];
  const { page } = await board(t, web);
  await page.locator('#dock').getByRole('heading', { name: 'Check 4 workflows. Your agent found 4 problems' }).waitFor();
  const small = await board(t, ['a', 'b'].map(id => flow(id, { steps: [step('one', [], { phone: { ...shot('one'), url: 'http://x.test/deals' }, friction })] })));
  await small.page.locator('#dock').getByRole('heading', { name: 'Check 2 workflows. Your agent found 1 problem' }).waitFor();
  const ios = await board(t, ['a/1', 'a/2', 'b/1'].map((at, i) => flow(`f${i}`, { steps: on(`screen://${at}`) })));
  await ios.page.locator('#dock').getByRole('heading', { name: 'Check 3 workflows. Your agent found 1 problem' }).waitFor();
});

test('a better way with as many steps as today does not say how many it saves', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))], proposal })]);
  await visit(page, /Flow a/); await listOf(page).getByText('Use the better way?').waitFor();
  assert.equal(await page.getByText(/instead of/).count(), 0);
});

test('a bug that only one tester saw says so on a workflow that is back', async t => {
  const { page } = await board(t, [flow('a', { steps: [step('one', [], shot('one'))] }), flow('b')], { setup: dir => { testedOnce({ note: 'No other agent could repeat it.' })(dir); const name = 'findings/a--ux--minus', found = readState(dir, name); delete found.reproduction; writeState(dir, name, found); } });
  await visit(page, /Flow a/); await listOf(page).getByRole('button', { name: /^A negative value is accepted.*seen by one tester/ }).waitFor();
});
