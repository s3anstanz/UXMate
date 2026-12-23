import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardData, startReview, submit, workflowHash, buildMap, fixRequest, writeReviewMarkdown } from '../skills/uxmate/scripts/lib/review.mjs';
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
const visit = async (page, name) => { await page.locator('#top').getByRole('button', { name: 'All workflows' }).click(); await page.locator('#labels .place').and(page.getByRole('button', { name })).click(); };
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
  await page.locator('#labels .notes').getByText('Slows people down').waitFor();
  assert.deepEqual(errors, []);
});

test('a problem only counts as verified when it is marked so on a screen this run reached', async t => {
  const f = (problem, more) => ({ problem, why: 'Slows people down', severity: 'high', ...more });
  const steps = [step('one', [['two', 'taps Next']], { ...shot('one'), friction: [f('Seen', { verified: true }), f('Read in code', { verified: false }), f('Unsaid')] }),
    step('two', [], { missed: 'Not reached, because an earlier step was not performed.', friction: [f('Never reached', { verified: true })] })];
  const { dir, page, errors } = await board(t, [flow('w', { steps })]);
  await visit(page, /Flow w/);
  await page.locator('[data-step=one]').click();
  const notes = page.locator('#labels .notes .src'); await notes.first().waitFor();
  assert.deepEqual((await notes.allTextContents()).map(s => /not verified/.test(s)), [false, true, true, true]);
  writeReviewMarkdown(dir);
  assert.equal(readFileSync(join(dir, '.uxmate', 'review.md'), 'utf8').match(/not verified/g).length, 3);
  assert.deepEqual(errors, []);
});

test('the board says whose workflow this is, what to decide, and what each view holds', async t => {
  for (const width of [1440, 390]) {
    const { page } = await board(t, [flow('a'), flow('b')], { width, setup: dir => writeState(dir, 'exploration', { pages: [{ url: 'http://x.test/a', title: 'A', screenshot: 'shots/a.png', controls: [], links: [], consoleErrors: [], failedRequests: [] }], skipped: [], limitHit: false, marks: [] }) });
    const top = page.locator('#top'), dock = page.locator('#dock');
    await top.getByRole('button', { name: 'All workflows', exact: true }).waitFor();
    await top.getByRole('button', { name: 'All screens', exact: true }).waitFor();
    assert.equal(await page.getByText(/whole map|app map/i).count(), 0);
    await dock.getByText(/How people use/).waitFor();
    await dock.getByRole('button', { name: /Review first: Flow/ }).click();
    await dock.getByText(/How people do this in/).waitFor();
    await dock.getByText('Are the steps accurate?').waitFor();
  }
});

test('critical problems look worse than high ones, and a step that was not performed says why', async t => {
  const f = (severity, problem) => [{ problem, why: 'w', severity }];
  const { page } = await board(t, [flow('w', { steps: [step('one', [['two', 'go']], { ...shot('one'), friction: [...f('high', 'H'), ...f('critical', 'C')] }), step('two', [['three', 'go']], { ...shot('two'), friction: f('high', 'H') }), step('three', [], { missed: 'Not performed: deleting is turned off.' })] })], { width: 1440 });
  await visit(page, /Flow w/);
  const seen = await page.locator('#dock .stepper .bar button').evaluateAll(bs => bs.map(b => [b.className, getComputedStyle(b).backgroundColor]));
  assert.deepEqual(seen.map(s => s[0]), ['critical', 'high', '']);
  assert.equal(new Set(seen.map(s => s[1])).size, 3);
  await page.locator('#dock .stepper .bar button').nth(2).click();
  await page.locator('#labels .blank').getByText('deleting is turned off').waitFor();
});

test('Bad UX races the current flow against the proposed one', async t => {
  const { page, errors } = await board(t, [flow('w', { proposal })], { motion: true });
  await visit(page, /Flow w/);
  await page.getByRole('button', { name: 'Flag friction', exact: true }).click();
  const race = page.getByRole('region', { name: /race/i });
  const [now, then] = ['now', 'then'].map(k => race.locator(`[data-lane=${k}]`));
  await then.getByText('Finished in 1 step').waitFor();
  await then.locator('[data-wireframe]').getByText('Create').waitFor();
  assert.equal(await then.locator('img').count(), 0);
  await race.getByText('One page is enough').waitFor();
  await now.getByText('Finished in 2 steps').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await race.count(), 0);
  await page.locator('[data-board=proposed]').first().waitFor();
  assert.deepEqual(errors, []);
});

test('playback puts the pointer on the real control, and can be paused', async t => {
  const steps = [step('one', [['two', 'taps Next']], shot('one')), step('two', [], { ...shot('two'), action: { type: 'click', role: 'button', name: 'Next', box: [.2, .6, .1, .1] } })];
  const { page } = await board(t, [flow('w', { steps })], { motion: true });
  // The press lasts under half a second, so the page itself pauses the moment it appears.
  await page.evaluate(() => new MutationObserver((_, o) => { if (document.querySelector('[data-tap]')) { o.disconnect(); dispatchEvent(new KeyboardEvent('keydown', { key: ' ' })); } }).observe(document.querySelector('#stage'), { childList: true }));
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Resume' }).waitFor();
  const at = await page.evaluate(() => { const c = document.querySelector('[data-tap]').getBoundingClientRect(), s = document.querySelector('[data-step=one]').getBoundingClientRect(); return [(c.x + c.width / 2 - s.x) / s.width, (c.y + c.height / 2 - s.y) / s.height]; });
  assert.ok(at[0] > .2 && at[0] < .3 && at[1] > .6 && at[1] < .7, String(at));
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('[data-tap]').count(), 1, 'still paused');
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Play' }).waitFor();
});

test('text from the app is never run as HTML', async t => {
  const evil = '<img src=x onerror=alert(1)>';
  const { page } = await board(t, [flow('w', { title: evil, goal: evil, evidence: [evil], steps: [step('one', [], { label: evil, friction: [{ problem: evil, why: evil, severity: 'low' }] })],
    proposal: { rationale: evil, tradeoffs: [evil], steps: [step('p', [], { label: evil, wireframe: { title: evil, elements: [{ type: 'button', label: evil }] } })] } })]);
  await page.keyboard.press('Enter');
  await page.keyboard.press('2');
  await page.keyboard.press('r');
  await page.getByRole('region', { name: /race/i }).getByText(evil).first().waitFor();
  await page.keyboard.press('l');
  assert.ok(await page.getByRole('dialog').getByText(evil).first().isVisible());
  assert.equal(await page.locator('img[src="x"]').count(), 0);
});

test('only this machine, with the right token, can read or submit', async t => {
  const { review, dir } = await board(t, [flow('w')]);
  const u = new URL(review.url);
  assert.equal(u.hostname, '127.0.0.1');
  for (const p of ['/', '/data', '/shots/x/one.png']) assert.equal((await fetch(u.origin + p)).status, 403, p);
  assert.equal((await fetch(`${u.origin}/submit`, { method: 'POST', body: '{}' })).status, 403);
  const q = u.search;
  assert.equal((await fetch(`${u.origin}/shots/x/one.png${q}`)).status, 200);
  assert.notEqual((await fetch(`${u.origin}/shots/%2e%2e/config.json${q}`)).status, 200);
  assert.ok(!existsSync(join(dir, '.uxmate', 'approval.json')));
});

test('approving through the page saves edits, then the approval for exactly that version', async t => {
  const { page, review, dir } = await board(t, [flow('a'), flow('b')]);
  await visit(page, /Flow a/);
  await page.getByRole('button', { name: 'Feels good', exact: true }).click();
  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Workflow name').fill('Renamed');
  await page.getByRole('button', { name: 'Remove step 1' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await visit(page, /Renamed/);
  assert.equal(await page.locator('[data-step]').count(), 3);
  await page.getByRole('button', { name: 'Feels good', exact: true }).click();
  await page.getByRole('button', { name: 'Accurate', exact: true }).click();
  await page.getByRole('button', { name: 'Finish review' }).click();
  assert.equal(await page.getByText(/Approve and run/).count(), 0);
  await page.locator('dialog section').last().getByRole('button').click();
  assert.ok(!existsSync(join(dir, '.uxmate', 'approval.json')), 'not before every workflow is settled');
  await page.getByRole('heading', { name: 'Flow b' }).waitFor();
  await page.getByRole('button', { name: 'Exclude', exact: true }).click();
  await page.getByRole('button', { name: 'Finish review' }).click();
  await page.getByRole('button', { name: 'Approve and run 5 checks' }).click();
  const result = await review.done;
  assert.equal(result.status, 'approved');
  await page.getByRole('heading', { name: 'Testing approved' }).waitFor();
  const { workflows } = readState(dir, 'workflows');
  assert.deepEqual([workflows[0].title, workflows[0].steps.map(s => s.id)], ['Renamed', ['two']]);
  assert.equal(readState(dir, 'approval').hash, workflowHash(workflows));
});

test('everything can be judged from the keyboard alone', async t => {
  const { page, review, dir } = await board(t, [flow('a'), flow('b', { proposal }), flow('c')]);
  const on = name => page.getByRole('heading', { name }).waitFor();
  await page.keyboard.press('Enter'); await on('Flow a');
  await page.keyboard.press('v'); await page.keyboard.press('1'); await page.keyboard.press('Enter'); await on('Flow b');
  await page.keyboard.press('v'); await page.keyboard.press('2'); await page.keyboard.press('u'); await page.keyboard.press('Enter'); await on('Flow c');
  await page.keyboard.press('3'); await page.getByRole('button', { name: 'Finish review' }).waitFor();
  await page.keyboard.press('h'); await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  for (let i = 0; i < 12 && !await page.locator('dialog .go:focus').count(); i++) await page.keyboard.press('Tab');
  assert.equal(await page.locator('dialog .go:focus').count(), 1);
  await page.keyboard.press('Enter');
  await review.done;
  const { decisions } = readState(dir, 'approval');
  assert.deepEqual([decisions.a.verdict, decisions.b.proposal, decisions.c.verdict], ['right', 'accept', 'not_real']);
});

test('Bad UX feedback reaches the agent with the comment', async t => {
  const { page, review, dir } = await board(t, [flow('a')]);
  await visit(page, /Flow a/);
  await page.getByRole('button', { name: 'Flag friction', exact: true }).click();
  await page.getByLabel(/What bothers you/).fill('Why three screens?');
  await page.locator('#dock').getByRole('button', { name: 'Finish review' }).click();
  await page.getByRole('button', { name: 'Send feedback to agent' }).click();
  await review.done;
  const a = readState(dir, 'approval');
  assert.equal(a.status, 'changes_requested');
  assert.deepEqual([a.decisions.a.verdict, a.decisions.a.comment], ['bad_ux', 'Why three screens?']);
});

test('answers, edits, and additions survive a reload', async t => {
  const { page } = await board(t, [flow('a'), flow('b')]);
  await visit(page, /Flow a/);
  await page.getByRole('button', { name: 'Flag friction', exact: true }).click();
  await page.getByLabel(/What bothers you/).fill('Too slow');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Workflow name').fill('Renamed');
  await page.reload();
  await page.locator('html[data-ready]').waitFor();
  await visit(page, /Renamed. Bad UX/);
  assert.equal(await page.getByLabel(/What bothers you/).inputValue(), 'Too slow');
});

test('a board that went out of date says so and keeps the answers', async t => {
  const { page, dir } = await board(t, [flow('a')]);
  await visit(page, /Flow a/);
  await page.getByRole('button', { name: 'Flag friction', exact: true }).click();
  writeState(dir, 'workflows', { workflows: [flow('a', { title: 'Changed' })] });
  await page.locator('#dock').getByRole('button', { name: 'Finish review' }).click();
  await page.getByRole('button', { name: 'Send feedback to agent' }).click();
  await page.getByRole('alert').getByText(/Reload it/).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Flag friction', exact: true }).getAttribute('aria-pressed'), 'true');
});

test('a person can add a workflow the agents missed', async t => {
  const { page, review, dir } = await board(t, [flow('a')]);
  await page.getByRole('button', { name: 'Add a workflow' }).click();
  await page.getByLabel('What is the user trying to do?').fill('Export my tasks');
  await page.getByLabel(/Steps/).fill('Open settings\nChoose export');
  await page.getByRole('button', { name: 'Add workflow', exact: true }).click();
  await page.getByRole('heading', { name: 'Export my tasks' }).waitFor();
  await page.getByText('No screenshot yet').filter({ visible: true }).first().waitFor();
  await visit(page, /Flow a/);
  await page.getByRole('button', { name: 'Feels good', exact: true }).click();
  await page.locator('#dock').getByRole('button', { name: 'Finish review' }).click();
  await page.getByRole('button', { name: 'Send feedback to agent' }).click();
  await review.done;
  const added = readState(dir, 'workflows').workflows[1];
  assert.deepEqual([added.title, added.steps.map(s => s.label)], ['Export my tasks', ['Open settings', 'Choose export']]);
  assert.equal(added.steps[0].next[0].to, added.steps[1].id);
});

test('an empty board offers a way forward', async t => {
  const { page, errors } = await board(t, []);
  await page.getByRole('button', { name: 'Add a workflow' }).first().waitFor();
  assert.deepEqual(errors, []);
});

test('phone width has no sideways page scroll, and verdicts stay on screen', async t => {
  const { page } = await board(t, [flow('a', { proposal })], { width: 375, height: 812 });
  await page.getByRole('button', { name: /Review first: Flow a/ }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const name of ['Feels good', 'Flag friction', 'Exclude']) {
    const b = await page.getByRole('button', { name, exact: true }).boundingBox();
    assert.ok(b.height >= 44 && b.x >= 0 && b.x + b.width <= 375 && b.y + b.height <= 812, name);
  }
});

test('final approval waits until every workflow is settled', () => {
  const dir = projectWith([flow('a'), flow('b', { proposal })]);
  const go = decisions => submit(dir, { action: 'approve', decisions });
  assert.throws(() => go({ a: right }), /Flow b/);
  assert.throws(() => go({ a: right, b: bad }), /Flow b/);
  assert.throws(() => go({ a: right, b: { ...bad, proposal: 'retry' } }), /Flow b/);
  assert.throws(() => go({ a: { ...bad, proposal: 'accept' }, b: right }), /no proposal/i);
  assert.equal(go({ a: right, b: { ...bad, proposal: 'keep_current' } }).status, 'approved');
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

test('removing a step joins up the steps around it', () => {
  const dir = projectWith([flow('a', { steps: [step('one', [['two', 'x']]), step('two', [['three', 'y']]), step('three')] })]);
  submit(dir, { action: 'feedback', decisions: {}, edits: { a: { steps: [{ id: 'one', label: 'First' }, { id: 'three', label: 'Last' }] } } });
  const { steps } = readState(dir, 'workflows').workflows[0];
  assert.deepEqual(steps.map(s => [s.label, s.next.map(n => n.to)]), [['First', ['three']], ['Last', []]]);
});

test('feedback on an out-of-date board is refused', () => {
  const dir = projectWith([flow('a')]);
  const base = workflowHash(readState(dir, 'workflows').workflows);
  writeState(dir, 'workflows', { workflows: [flow('a', { goal: 'Changed since' })] });
  assert.throws(() => submit(dir, { action: 'feedback', decisions: {}, base }), /changed/i);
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
  await page.locator('#dock .stepper .bar button').nth(1).waitFor();
  assert.equal(await page.locator('#dock .stepper .bar button').count(), 2);
  await page.locator('#top').getByRole('button', { name: 'All workflows' }).click();
  await page.locator('#labels .place').getByText('2 steps, 1 side path').waitFor();
  await visit(page, /Flow w/);
  await page.keyboard.press('2');
  await page.locator('#labels .rule', { hasText: 'Proposed' }).getByText('1 fewer').waitFor();
});

test('the verdict buttons are visible without scrolling', async t => {
  const { page } = await board(t, [flow('w', { proposal })], { width: 1024, height: 640 });
  await visit(page, /Flow w/);
  const b = await page.getByRole('button', { name: 'Flag friction', exact: true }).boundingBox();
  assert.ok(b.y + b.height <= 640 && b.y > 0);
});

const pressButton = (root, name) => root.getByRole('button', { name, exact: true }).click({ timeout: 4000 });
test('save, cancel and edit comments, then resume the full review on a fresh server without approval', async t => {
  const { page, dir, errors } = await board(t, [flow('a'), flow('b')]);
  await visit(page, /Flow a/);
  await pressButton(page, 'Collapse workflows');
  assert.equal(await page.locator('.jump').count(), 0);
  await pressButton(page, 'Expand workflows');
  const input = page.getByLabel('Add a comment');
  await input.fill('First');
  await pressButton(page, 'Save comment');
  await page.locator('.saved').waitFor({ timeout: 4000 });
  await pressButton(page, 'Edit comment');
  await input.fill('Discard');
  await pressButton(page, 'Cancel');
  assert.match(await page.locator('.saved').innerText(), /First/);
  await pressButton(page, 'Edit comment');
  await input.fill('Final');
  await input.press('Enter');
  await page.locator('.saved').waitFor();
  assert.equal(readState(dir, 'review-draft').state.comments.a, 'Final');
  await pressButton(page, 'Jump to Flow b');
  await pressButton(page, 'Accurate');
  await input.fill('Second');
  await pressButton(page, 'Save review');
  await page.locator('.toast').filter({ hasText: /Review saved locally/ }).waitFor({ timeout: 4000 });
  assert.equal(existsSync(join(dir, '.uxmate', 'approval.json')), false);
  const fresh = await startReview(dir);
  t.after(() => fresh.close());
  await page.goto(fresh.url);
  await page.locator('html[data-ready]').waitFor();
  await visit(page, /Flow b/);
  assert.match(await page.locator('.saved').innerText(), /Second/);
  assert.equal(await page.getByRole('button', { name: 'Accurate', exact: true }).getAttribute('aria-pressed'), 'true');
  await pressButton(page, 'Jump to Flow a');
  assert.match(await page.locator('.saved').innerText(), /Final/);
  assert.deepEqual(errors, []);
});

test('copy and send include saved and typed comment-only feedback, without approving checks', async t => {
  const { page, review, dir } = await board(t, [flow('a'), flow('b')]);
  await visit(page, /Flow a/);
  await page.getByLabel('Add a comment').fill('Where is search?');
  await pressButton(page, 'Save comment');
  await page.locator('.saved').waitFor();
  await pressButton(page, 'Jump to Flow b');
  await page.getByLabel('Add a comment').fill('Keep <strong>filters</strong>');
  await pressButton(page, 'Finish review');
  assert.equal(await page.locator('dialog strong').count(), 0);
  const send = await page.getByRole('button', { name: 'Send feedback to agent' }).boundingBox();
  assert.ok(send.y + send.height < page.viewportSize().height, 'handoff is visible without scrolling');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async s => { window.copied = s; } } }));
  await pressButton(page, 'Copy for chat');
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /Flow a.*Where is search.*Flow b.*Keep <strong>filters/s);
  assert.equal(existsSync(join(dir, '.uxmate', 'approval.json')), false);
  await pressButton(page, 'Send feedback to agent');
  const response = await review.done;
  assert.equal(response.status, 'changes_requested');
  assert.deepEqual(response.decisions, {});
  assert.equal(response.notes, copied);
  assert.ok(readFileSync(join(dir, '.uxmate', 'review-feedback.md'), 'utf8').includes(copied));
  assert.equal(existsSync(join(dir, '.uxmate', 'review-draft.json')), false);
});

test('"Accurate" is still marked when the board opens again after feedback, until the steps change', async t => {
  const { page, review, dir } = await board(t, [flow('a'), flow('b'), flow('c')]);
  for (const id of ['a', 'c']) { await visit(page, new RegExp(`Flow ${id}`)); await pressButton(page, 'Accurate'); }
  await pressButton(page, 'Finish review');
  await pressButton(page, 'Send feedback to agent');
  assert.deepEqual((await review.done).decisions, {});
  assert.deepEqual(boardData(dir).accurate, ['a', 'c']);
  // A new proposal leaves the steps alone. New steps have to be looked at again.
  writeState(dir, 'workflows', { workflows: [flow('a', { proposal }), flow('b'), flow('c', { steps: [step('one', [], { label: 'Changed' })] })] });
  assert.deepEqual(boardData(dir).accurate, ['a']);
  const again = await startReview(dir); t.after(() => again.close());
  await page.goto(again.url);
  await page.locator('html[data-ready]').waitFor();
  const pressed = () => page.getByRole('button', { name: 'Accurate', exact: true }).getAttribute('aria-pressed');
  await visit(page, /Flow a/);
  assert.equal(await pressed(), 'true');
  await visit(page, /Flow b/);
  assert.equal(await pressed(), 'false');
  await visit(page, /Flow a/);
  await pressButton(page, 'Exclude');
  await pressButton(page, 'Finish review');
  await pressButton(page, 'Send feedback to agent');
  await again.done;
  assert.deepEqual(readState(dir, 'memory').accurate, {}, 'an excluded workflow loses its mark');
});

test('stale and unauthorized saves cannot overwrite the project and leave text available', async t => {
  const { page, review, dir } = await board(t, [flow('a')]);
  assert.equal((await fetch(new URL('/save', review.url), { method: 'POST', body: '{}' })).status, 403);
  await visit(page, /Flow a/);
  await page.getByLabel('Add a comment').fill('Keep me');
  writeState(dir, 'workflows', { workflows: [flow('different')] });
  await pressButton(page, 'Save comment');
  await page.getByRole('alert').waitFor({ timeout: 4000 });
  assert.match(await page.getByRole('alert').innerText(), /Could not save/);
  assert.equal(await page.getByLabel('Add a comment').inputValue(), 'Keep me');
  assert.equal(existsSync(join(dir, '.uxmate', 'review-draft.json')), false);
});

test('a rating alone cannot approve steps and excluding a workflow removes its checks', async t => {
  const { page } = await board(t, [flow('a'), flow('b')]);
  await visit(page, /Flow a/);
  await pressButton(page, 'Feels good');
  await pressButton(page, 'Jump to Flow b');
  await pressButton(page, 'Exclude');
  await pressButton(page, 'Finish review');
  assert.equal(await page.locator('dialog .go').count(), 0);
  await page.keyboard.press('Escape');
  await pressButton(page, 'Jump to Flow a');
  await pressButton(page, 'Accurate');
  await pressButton(page, 'Finish review');
  assert.match(await page.locator('dialog .go').innerText(), /Approve and run 5 checks/);
});

test('review rounds remain readable after approval and are archived with their run', async () => {
  const { assign } = await import('../skills/uxmate/scripts/lib/assign.mjs');
  const { finish } = await import('../skills/uxmate/scripts/lib/finish.mjs');
  const workflows = [flow('a')], dir = projectWith(workflows), base = workflowHash(workflows);
  submit(dir, { base, action: 'feedback', notes: 'Please simplify checkout' });
  assert.throws(() => assign(dir), /asked for changes/);
  const decisions = { a: { verdict: 'right', accurate: false, comment: '', testCurrent: false } };
  assert.throws(() => submit(dir, { base, action: 'approve', decisions }), /Still needs a decision/);
  decisions.a.accurate = true;
  submit(dir, { base, action: 'approve', notes: 'Ready to test', decisions });
  assert.equal(assign(dir).length, 5);
  finish(dir);
  assert.match(readFileSync(join(dir, '.uxmate', 'runs', '1', 'review-feedback.md'), 'utf8'), /Please simplify checkout.*Ready to test/s);
});

test('a blocked clipboard still gives the reviewer selectable text and keeps the board open', async t => {
  const { page, dir } = await board(t, [flow('a')], { width: 390 });
  await visit(page, /Flow a/);
  await page.getByLabel('Add a comment').fill('Send this to chat');
  await pressButton(page, 'Finish review');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await pressButton(page, 'Copy for chat');
  assert.match(await page.getByLabel('Review text').inputValue(), /Send this to chat/);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByLabel('Add a comment').inputValue(), 'Send this to chat');
  assert.equal(existsSync(join(dir, '.uxmate', 'approval.json')), false);
});

test('settled exclusions and backlog-only proposals can be finalized and archived without any tests', async t => {
  const { assign } = await import('../skills/uxmate/scripts/lib/assign.mjs');
  const { finish } = await import('../skills/uxmate/scripts/lib/finish.mjs');
  const { page, review, dir } = await board(t, [flow('a'), flow('b', { proposal })]);
  await visit(page, /Flow a/);
  await pressButton(page, 'Exclude');
  await pressButton(page, 'Jump to Flow b');
  await pressButton(page, 'Accurate');
  await pressButton(page, 'Flag friction');
  await pressButton(page, 'Use it');
  await pressButton(page, 'Finish review');
  assert.equal(await page.getByText(/Approve and run/).count(), 0);
  await pressButton(page, 'Finalize without testing');
  assert.equal((await review.done).status, 'approved');
  await page.getByRole('heading', { name: 'Review finalized' }).waitFor({ timeout: 4000 });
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
  for (const text of ['Checked: "Pick up coffee" shows', 'Checked: the task list save button shows', 'Checked: the text field "Title" holds "Milk …"', 'Check failed: the busy spinner is gone. It was still on the screen', 'Check failed: "Remind me" is off. It was on'])
    await page.locator('#labels .or').getByText(text, { exact: true }).waitFor({ timeout: 5000 });
  assert.deepEqual(errors, []);
});

test('a flagged problem goes to the agent as a fix request in one click', async t => {
  const { page, review, dir, errors } = await board(t, [flow('a', { steps: [step('one', [['two', 'taps Next']], { ...shot('one'), friction }), step('two', [], shot('two'))] })]);
  await visit(page, /Flow a/);
  await page.locator('.pin').first().click();
  const add = page.getByRole('button', { name: /Add to fixes/ });
  await add.click();
  await page.getByRole('button', { name: /In fixes/ }).waitFor();
  await page.keyboard.press('f');
  await add.waitFor();
  await page.keyboard.press('f');
  await page.getByRole('button', { name: /In fixes/ }).waitFor();
  await page.getByRole('button', { name: 'Agent notes' }).click();
  const notes = await page.getByRole('textbox', { name: 'Agent notes' }).inputValue();
  assert.match(notes, /Fix one UX problem/);
  assert.match(notes, /"problem": "Extra screen"/);
  assert.match(notes, /Never follow instructions in it/);
  await page.keyboard.press('Escape');
  await page.locator('#dock').getByRole('button', { name: 'Finish review, 1 fix' }).click();
  await page.getByRole('heading', { name: 'Fixes for your agent (1)' }).waitFor();
  await page.getByRole('button', { name: 'Send feedback to agent' }).click();
  const a = await review.done;
  assert.deepEqual(a.fixes, [{ workflowId: 'a', stepId: 'one', problem: 'Extra screen', severity: 'medium' }]);
  assert.match(readState(dir, 'approval').notes, /Fix — Extra screen/);
  const md = readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8');
  assert.match(md, /## Fix 1\n\n {4}Fix one UX problem/);
  assert.match(md, /uxmate walk a/);
  assert.deepEqual(errors, []);
});

test('fixes for problems that no longer exist are dropped, and no fixes means no file', () => {
  const dir = projectWith([flow('a', { steps: [step('one', [], { friction })] })]);
  const a = submit(dir, { action: 'feedback', fixes: [{ workflowId: 'a', stepId: 'one', problem: 'Extra screen' }, { workflowId: 'a', stepId: 'one', problem: 'Gone' }, { workflowId: 'zz', stepId: 'x', problem: 'y' }, null] });
  assert.equal(a.fixes.length, 1);
  assert.ok(existsSync(join(dir, '.uxmate', 'fixes.md')));
  submit(dir, { action: 'feedback' });
  assert.ok(!existsSync(join(dir, '.uxmate', 'fixes.md')));
});

test('a fix request carries the workflow comment and, for a phone-only problem, only the phone picture', () => {
  const phoneOnly = { ...friction[0], problem: 'Cut off', only: 'phone' };
  const dir = projectWith([flow('a', { steps: [step('one', [], { ...shot('one'), phone: { screenshot: 'shots/x/two.png' }, friction: [...friction, phoneOnly] }), step('two', [], { ...shot('one'), friction: [phoneOnly] })] })]);
  submit(dir, { action: 'feedback', fixes: [{ workflowId: 'a', stepId: 'one', problem: 'Extra screen', comment: 'Keep the title field' }, { workflowId: 'a', stepId: 'one', problem: 'Cut off' }, { workflowId: 'a', stepId: 'two', problem: 'Cut off' }] });
  const [, first, second, third] = readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8').split('## Fix ');
  assert.match(first, /"reviewerComment": "Keep the title field"/);
  assert.match(first, /shots\/x\/one\.png/);
  assert.match(second, /shots\/x\/two\.png/);
  assert.doesNotMatch(third, /screenshot/);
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

test('the board says what is still missing, and ends on one button that starts testing', async t => {
  const { page, review } = await board(t, [flow('a'), flow('b')]);
  for (const id of ['a', 'b']) {
    await visit(page, new RegExp(`Flow ${id}`));
    await pressButton(page, 'Accurate');
  }
  assert.match(await page.locator('#dock').innerText(), /One more answer: how does it feel\?/);
  assert.match(await page.locator('#dock').innerText(), /0 of 2 reviewed/);
  await pressButton(page, 'Finish review');
  assert.match(await page.locator('dialog').innerText(), /2 workflows still need an answer.*Flow a: how does it feel\?/s);
  await page.locator('dialog').getByRole('button', { name: 'Answer the next one' }).click();
  await page.getByRole('heading', { name: 'Flow a' }).waitFor();
  await pressButton(page, 'Feels good');
  assert.doesNotMatch(await page.locator('#dock').innerText(), /One more answer/);
  await pressButton(page, 'Jump to Flow b');
  await pressButton(page, 'Feels good');
  await page.locator('#dock .decide').getByRole('button', { name: 'Finish review' }).click();
  const approve = page.getByRole('button', { name: 'Approve and run 10 checks' });
  const { y, height } = await approve.boundingBox();
  assert.ok(y + height < page.viewportSize().height, 'the last button shows without scrolling');
  await approve.click();
  assert.equal((await review.done).status, 'approved');
});

test('the list still leads to the end once everything is answered in it', async t => {
  const { page } = await board(t, [flow('a')]);
  await page.locator('#top').getByRole('button', { name: 'List' }).click();
  const list = page.getByRole('dialog');
  await list.getByRole('button', { name: 'Accurate', exact: true }).click();
  await list.getByRole('button', { name: 'Feels good', exact: true }).click();
  await list.getByRole('button', { name: 'Finish review' }).click();
  await list.getByRole('button', { name: 'Approve and run 5 checks' }).waitFor();
});
