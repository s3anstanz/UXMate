import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assign, assignSent, handoff } from '../skills/uxmate/scripts/lib/assign.mjs';
import { compareFlows } from '../skills/uxmate/scripts/lib/compare.mjs';
import { finishItem, loadLine, takeBack, takeNext, testedSoFar } from '../skills/uxmate/scripts/lib/line.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { carriedDecisions, describeMemory, ignoreIssue, improvementStatus, loadMemory } from '../skills/uxmate/scripts/lib/memory.mjs';
import { finish } from '../skills/uxmate/scripts/lib/finish.mjs';
import { beginAudit } from '../skills/uxmate/scripts/lib/live.mjs';
import { report } from '../skills/uxmate/scripts/lib/report.mjs';
import { approveFirstRound, boardData, decisionsNow, describeItem, fixRequest, foundStep, send, skipsFrom, submit, withdraw, writeReviewMarkdown } from '../skills/uxmate/scripts/lib/review.mjs';
import { startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { openBugs, testing } from '../skills/uxmate/scripts/lib/testing.mjs';
import { pathOf } from '../skills/uxmate/scripts/lib/standing.mjs';
import { hasState, readState, workflowHash, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, step, proposal, projectWith, PNG } from './helpers.mjs';

const d = (verdict, more = {}) => ({ verdict, comment: '', testCurrent: false, ...more });
const bug = (id, more = {}) => ({ id, assignmentId: 'a--happy', kind: 'bug', title: `Bug ${id}`, severity: 'high', steps: ['Open'], expected: 'x', actual: 'y', evidence: ['Screen displayed y'], foundBy: 'qa-1', reproduction: { by: 'qa-2', reproduced: true, notes: 'Saw y after reopening' }, ...more });
const result = (dir, assignmentId, outcome, more = {}) => writeState(dir, `results/${assignmentId}`, { assignmentId, by: 'qa-3', outcome, notes: '', ...more });
const checked = { ...proposal, checks: ['Creating a task takes one page', 'A message confirms the save'] };

function firstRun(workflows, decisions, findings = []) {
  const dir = projectWith(workflows);
  submit(dir, { action: 'approve', decisions });
  assign(dir);
  for (const f of findings) writeState(dir, `findings/${f.id}`, f);
  report(dir);
  finish(dir);
  return dir;
}
const nextRun = (dir, decisions) => { submit(dir, { action: 'approve', decisions: { ...carriedDecisions(dir), ...decisions } }); return assign(dir); };

test('verdicts carry over until the workflow changes, even if it was dropped for a while', () => {
  const dir = firstRun([flow('a'), flow('fake')], { a: d('right'), fake: d('not_real', { comment: 'Staff only' }) });
  writeState(dir, 'workflows', { workflows: [flow('a')] });
  submit(dir, { action: 'feedback', decisions: { a: d('right') } });
  writeState(dir, 'workflows', { workflows: [flow('a', { goal: 'New goal' }), flow('fake')] });
  assert.deepEqual(Object.keys(carriedDecisions(dir)), ['fake']);
  assert.match(describeMemory(dir), /Flow fake.*Staff only/s);
});

const broken = id => flow(id, { steps: [step('one', [['two', 'taps Next']]), step('two', [], { expect: { name: 'Saved' }, checked: [{ passed: false, name: 'Saved' }] })] });
const works = id => flow(id, { steps: [step('one', [['two', 'taps Next']]), step('two', [], { expect: { name: 'Saved' }, checked: [{ passed: true, name: 'Saved' }] })] });

const asked = dir => Object.keys(boardData(dir).reopened);

test('the board asks again when the new recording fails, and in chat the steps are still right', () => {
  const dir = firstRun([works('a'), works('b'), works('fake')], { a: d('right'), b: d('bad_ux', { proposal: 'keep_current' }), fake: d('not_real') });
  assert.deepEqual([asked(dir), boardData(dir).settledBefore], [[], ['a', 'b', 'fake']]);
  writeState(dir, 'workflows', { workflows: ['a', 'b', 'fake'].map(broken) });
  assert.deepEqual([asked(dir), boardData(dir).settledBefore], [['a', 'b'], ['fake']], 'what people do not do stays left out');
  assert.deepEqual(boardData(dir, { stage: 3 }).reopened, {}, 'nothing is judged while the audit still runs');
  assert.deepEqual(submit(dir, { action: 'approve', kept: decisionsNow(dir) }).unchecked, []);
  writeState(dir, 'workflows', { workflows: ['a', 'b', 'fake'].map(works) }); assert.deepEqual(asked(dir), [], 'it works again');
  const [one, two] = flow('a').steps;
  writeState(dir, 'workflows', { workflows: [works('b'), { ...works('a'), steps: [one, { ...two, expect: { name: 'Saved' }, phone: { missed: 'Could not be performed: no button' } }] }] });
  assert.deepEqual(asked(dir), ['a'], 'on a phone counts too');
});

test('the report asks again about a workflow with a new bug, which starts on "Fix it", unless it was skipped', async t => {
  const start = async skipped => {
    const dir = firstRun([flow('a')], { a: d('right', skipped ? { skipped: [{ stepId: 'found-old', problem: 'Bug one' }] } : {}) });
    approveFirstRound(dir); assign(dir); writeState(dir, 'findings/one', bug('one')); report(dir); return dir;
  };
  const dir = await start(false); assert.deepEqual(asked(dir), ['a']); assert.deepEqual(asked(await start(true)), []);
  const browser = await launchBrowser(process.cwd()); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' }); await page.goto(`file://${join(dir, '.uxmate', 'report.html')}`);
  const frame = page.frameLocator('iframe'); await frame.locator('html[data-ready]').waitFor();
  await frame.getByRole('button', { name: /^Flow a\. 1 problem/ }).first().click();
  await frame.getByText('You checked this before, but testing found “Bug one”, and no test has shown that it is gone.').first().waitFor();
  assert.equal(await frame.getByRole('button', { name: 'Fix it' }).getAttribute('aria-pressed'), 'true');
});

test('an open bug keeps asking until a test passes, and a skip pasted after "uxmate auto" is done can be taken back', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('one')]);
  assert.deepEqual(asked(dir), ['a']); approveFirstRound(dir); assign(dir); assert.deepEqual(asked(dir), ['a'], 'handing out tests proves nothing');
  result(dir, 'issue-1--recheck', 'issues', { notes: 'Still there' }); assert.deepEqual(asked(dir), ['a']);
  // The tester used other words for it this time. The report shows those.
  writeState(dir, 'findings/two', bug('two', { title: 'Reworded', issueId: 'issue-1' })); assert.deepEqual(boardData(dir).reopened.a.bugs, ['Reworded']); finish(dir);
  const skip = text => submit(dir, { action: 'approve', decisions: { a: d('right', { skipped: skipsFrom(dir, 'a', [text]) }) } });
  assert.throws(() => skip('Unconfirmed'), /has no problem/); skip('Reworded (found by testing)'); assert.deepEqual(asked(dir), []);
  skip('none'); assert.deepEqual(asked(dir), ['a']);
  assign(dir); result(dir, 'issue-1--recheck', 'passed', { notes: 'It is gone' }); assert.deepEqual(asked(dir), []); finish(dir); assert.deepEqual(asked(dir), []);
});

test('asking again keeps the better way and the note from before, and a finished report keeps every answer', async t => {
  const dir = projectWith([{ ...broken('a'), proposal }, flow('b')]);
  submit(dir, { action: 'approve', decisions: { a: d('bad_ux', { proposal: 'accept', testCurrent: true, comment: 'Too many pages' }), b: d('right') } });
  assign(dir); writeState(dir, 'findings/one', bug('one', { assignmentId: 'b--happy' })); report(dir);
  const browser = await launchBrowser(process.cwd()); t.after(() => browser.close());
  const open = async url => { const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); await page.goto(url); return page; };
  const done = (await open(`file://${join(dir, '.uxmate', 'report.html')}`)).frameLocator('iframe');
  await done.getByRole('button', { name: /^Flow b\. Checked/ }).first().waitFor(); assert.equal(await done.getByText('You checked this before').count(), 0);
  finish(dir); const review = await startReview(dir); t.after(() => review.close());
  const page = await open(review.url); await page.getByRole('button', { name: /^Flow a\./ }).click();
  await page.getByText('You checked this before, but a step does not work now.').waitFor();
  await page.locator('#dock').getByRole('button', { name: 'Send now' }).click(); await page.locator('#dock').getByRole('heading', { name: /^Sent\./ }).waitFor();
  const memory = readState(dir, 'memory'); assert.equal(memory.improvements.length, 1); assert.deepEqual([memory.verdicts.a.proposal, memory.verdicts.a.comment], ['accept', 'Too many pages']);
});

test('a pasted review of a new board can skip a bug of an earlier audit, or ask for its fix', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('one')]), skips = () => readState(dir, 'memory').skips.a.map(s => s.problem), say = text => submit(dir, { action: 'approve', decisions: { a: d('right', { skipped: skipsFrom(dir, 'a', [text]) }) } });
  utimesSync(join(dir, '.uxmate', 'workflows.json'), new Date(Date.now() + 5000), new Date(Date.now() + 5000)); // recorded again
  say('Bug one'); assert.deepEqual([skips(), asked(dir)], [['Bug one'], []]); say('none'); assert.deepEqual([skips(), asked(dir)], [[], ['a']]);
  // One that is fixed is not on the board, so a skip of it says nothing new.
  say('Bug one'); const memory = readState(dir, 'memory'); memory.issues[0].status = 'fixed'; writeState(dir, 'memory', memory); say('none'); assert.deepEqual(skips(), ['Bug one']);
});

test('the board shows the bugs earlier audits left open, and one the person sends is done only when its recheck passed', async t => {
  const dir = firstRun([flow('a'), flow('b')], { a: d('bad_ux', { proposal: 'keep_current' }), b: d('right') }, [bug('one'), bug('two'), bug('idea', { kind: 'ux' })]);
  const known = () => testedSoFar(dir).a?.found.map(f => f.title) ?? []; writeState(dir, 'workflows', { workflows: [flow('a', { goal: 'New goal' }), flow('b')] }); assert.deepEqual(known(), ['Bug one', 'Bug two']);
  writeReviewMarkdown(dir); assert.match(readFileSync(join(dir, '.uxmate', 'review.md'), 'utf8'), /Still open from earlier audits:\n\n- Problem \(high\): Bug one/);
  report(dir); const browser = await launchBrowser(process.cwd()); t.after(() => browser.close()); const review = await startReview(dir); t.after(() => review.close());
  for (const url of [`file://${join(dir, '.uxmate', 'report.html')}`, review.url]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); await page.goto(url); const board = url === review.url ? page : page.frameLocator('iframe');
    await board.getByRole('button', { name: /^Flow a\. 2 problems/ }).first().click(); await board.getByRole('button', { name: /^Bug one/ }).first().click();
    await board.getByText('not tested again yet').first().waitFor(); assert.equal(await board.getByRole('button', { name: 'Fix it' }).first().getAttribute('aria-pressed'), 'true'); await page.close();
  }
  const go = blocked => { const last = loadLine(dir).items[0]?.sentAt, w = readState(dir, 'workflows').workflows[0]; send(dir, { run: 2, workflows: [{ id: 'a', hash: workflowHash([w]), ...(last ? { sentAt: last } : {}), decision: d('right'), fixes: [{ stepId: 'found-issue-1', problem: 'Bug one' }], skipped: [{ stepId: 'found-issue-2', problem: 'Bug two' }] }] });
    takeNext(dir); assignSent(dir, 'a').forEach(j => result(dir, j.id, j.id === 'issue-1--recheck' && blocked ? 'blocked' : 'passed', { notes: 'x' })); return finishItem(dir, 'a'); };
  const half = go(true); assert.deepEqual([half.fixed, half.back, known()], [[], true, ['Bug one']]);
  const done = go(false); assert.deepEqual([done.fixed, done.back, known()], [['Bug one'], false, []]); const r = report(dir); assert.deepEqual([r.repaired.length, r.fixed.length], [0, 2], 'in one list, with the skipped one that is gone too'); finish(dir); assert.deepEqual(known(), []);
});

test('a known bug stays on the board while nothing better proven replaces it, and one the recheck still sees is not fixed', () => {
  const start = () => { const dir = firstRun([flow('a')], { a: d('right') }, [bug('one')]); approveFirstRound(dir); assign(dir); return dir; }, shown = dir => testedSoFar(dir).a.found.map(f => f.title).sort();
  const weak = start(); writeState(weak, 'findings/x', bug('x', { title: 'Weak', issueId: 'issue-1', reproduction: undefined })); assert.equal(shown(weak).includes('Bug one'), true);
  writeState(weak, 'findings/x', bug('x', { title: 'Proven', issueId: 'issue-1' })); assert.deepEqual(shown(weak), ['Proven']);
  const dir = start(); send(dir, { run: 2, workflows: [{ id: 'a', hash: workflowHash([flow('a')]), decision: d('right'), fixes: [{ stepId: 'found-issue-1', problem: 'Bug one' }] }] }); takeNext(dir);
  assignSent(dir, 'a').forEach(j => result(dir, j.id, j.lens === 'recheck' ? 'issues' : 'passed', { notes: 'x' })); assert.throws(() => finishItem(dir, 'a'), /Still listed as a problem: Bug one/);
  const other = start(); send(other, { run: 2, workflows: [{ id: 'a', hash: workflowHash([flow('a')]), decision: d('right'), fixes: [{ stepId: 'found-issue-1', problem: 'Bug one' }] }] }); takeNext(other); assignSent(other, 'a').forEach(j => result(other, j.id, 'passed', { notes: 'x' }));
  writeState(other, 'findings/r', bug('r', { title: 'Reworded', sameAs: 'issue-1', assignmentId: 'a--edge' })); assert.throws(() => finishItem(other, 'a'), /Still listed as a problem: Bug one/);
  // The tester records it under the same title and leaves out which known bug it is.
  writeState(dir, 'findings/again', bug('again', { title: 'Bug one' })); assert.deepEqual([finishItem(dir, 'a', 'Not possible').left, shown(dir)], [['Bug one'], ['Bug one']]);
  const r = report(dir); assert.deepEqual([r.bugs.length, r.known.length], [0, 1]); finish(dir); assert.equal(readState(dir, 'memory').issues.length, 1);
});

test('a review pasted after a run was saved can skip an older bug its board showed', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('one')]); approveFirstRound(dir); assign(dir); writeState(dir, 'findings/new', bug('new')); report(dir); finish(dir);
  assert.deepEqual(skipsFrom(dir, 'a', ['Bug one']).map(s => s.problem), ['Bug one']); assert.deepEqual(skipsFrom(dir, 'a', ['Bug new']).map(s => s.problem), ['Bug new']);
});

test('a skipped bug stays skipped when a tester words it in another way', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('one')]);
  submit(dir, { action: 'feedback', decisions: { a: d('right', { skipped: skipsFrom(dir, 'a', ['Bug one']) }) } });
  for (const n of [1, 2]) {
    submit(dir, { action: 'approve', kept: decisionsNow(dir) }); assign(dir); writeState(dir, `findings/again-${n}`, bug(`again-${n}`, { title: 'Other words', issueId: 'issue-1' }));
    assert.deepEqual(asked(dir), []); finish(dir); assert.deepEqual(asked(dir), []);
  }
});

test('approving in chat cannot reuse a verdict on a workflow that changed', () => {
  const dir = projectWith([flow('a')]);
  submit(dir, { action: 'feedback', decisions: { a: d('right') } });
  writeState(dir, 'workflows', { workflows: [flow('a', { goal: 'Changed' })] });
  assert.throws(() => submit(dir, { action: 'approve', decisions: carriedDecisions(dir) }), /Nobody has checked a workflow yet/);
});

test('finishing a run saves known issues, archives results, and locks testing again', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1'), bug('weak', { reproduction: undefined })]);
  const m = readState(dir, 'memory');
  assert.deepEqual(m.issues.map(i => [i.title, i.status]), [['Bug b1', 'open']]);
  assert.equal(m.run, 2);
  assert.ok(existsSync(join(dir, '.uxmate', 'runs', '1', 'findings', 'b1.json')));
  assert.ok(!hasState(dir, 'findings/b1') && !hasState(dir, 'assignments'));
  assert.throws(() => assign(dir), /not been approved/);
  assert.throws(() => finish(dir), /nothing to finish/i);
});

/** Stops finish partway through, by putting something in the way of one of the files it archives. */
function interrupted(blocked) {
  const dir = projectWith([flow('a')]), inTheWay = join(dir, '.uxmate', 'runs', '1', blocked);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  writeState(dir, 'findings/b1', bug('b1'));
  result(dir, 'a--happy', 'issues');
  mkdirSync(inTheWay, { recursive: true });
  writeFileSync(join(inTheWay, 'x'), '');
  assert.throws(() => finish(dir));
  rmSync(inTheWay, { recursive: true });
  return dir;
}

test('finishing again after an interruption completes the same run and saves each bug once', () => {
  for (const blocked of ['findings', 'results', 'assignments.json', 'report.html']) {
    const dir = interrupted(blocked);
    assert.deepEqual(finish(dir), { run: 1, untested: 4 }, blocked);
    const m = readState(dir, 'memory'), archive = join(dir, '.uxmate', 'runs', '1');
    assert.equal(m.run, 2);
    assert.deepEqual(m.issues.map(i => i.title), ['Bug b1']);
    for (const f of ['findings/b1.json', 'results/a--happy.json', 'assignments.json', 'approval.json', 'report.html']) assert.ok(existsSync(join(archive, f)), `${f} after ${blocked}`);
    assert.ok(hasState(dir, 'baseline/workflows'));
    assert.throws(() => finish(dir), /nothing to finish/i);
  }
});

test('a run stopped before anything was saved is finished from the start', () => {
  const dir = projectWith([flow('a')]);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  writeState(dir, 'finishing', { run: 1, untested: 0, partial: false });
  writeState(dir, 'findings/b1', bug('b1'));
  assert.equal(finish(dir).untested, 5);
  assert.deepEqual(readState(dir, 'memory').issues.map(i => i.title), ['Bug b1']);
  assert.ok(!hasState(dir, 'finishing'));
});

test('the next report shows what is new, still there, fixed, and ignored', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1'), bug('b2'), bug('b3'), bug('b4')]);
  const [i1, i2, i3, i4] = readState(dir, 'memory').issues.map(i => i.id);
  ignoreIssue(dir, i3, 'Known browser quirk');
  const jobs = nextRun(dir, {});
  assert.deepEqual(jobs.filter(j => j.lens === 'recheck').map(j => j.issueId), [i1, i2, i4]);
  result(dir, `${i1}--recheck`, 'passed', { notes: 'Reopened and saw x' });
  result(dir, `${i2}--recheck`, 'issues');
  writeState(dir, 'findings/n1', bug('n1', { title: 'Brand new' }));
  writeState(dir, 'findings/n3', bug('n3', { issueId: i3 }));
  const r = report(dir);
  assert.deepEqual(r.bugs.map(f => f.title), ['Brand new']);
  assert.deepEqual([r.known, r.fixed, r.ignored].map(l => l.map(i => i.id)), [[i2], [i1], [i3]]);
  assert.ok(r.untested.some(a => a.issueId === i4), 'never rechecked, so not called fixed');
  finish(dir);
  assert.deepEqual(readState(dir, 'memory').issues.map(i => i.status), ['fixed', 'open', 'ignored', 'open', 'open']);
});

test('a fixed issue that returns is reported as back', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1')]);
  const [{ id }] = readState(dir, 'memory').issues;
  nextRun(dir, {}); result(dir, `${id}--recheck`, 'passed', { notes: 'Reopened and saw x' }); finish(dir);
  nextRun(dir, {}); writeState(dir, 'findings/x', bug('x', { issueId: id }));
  const r = report(dir);
  assert.deepEqual(r.known.map(i => [i.id, i.returned]), [[id, true]]);
  finish(dir);
  assert.equal(readState(dir, 'memory').issues[0].status, 'open');
});

test('an accepted improvement is checked on the next run, not the same one', () => {
  const dir = projectWith([flow('a', { proposal: checked })]);
  submit(dir, { action: 'approve', decisions: { a: d('bad_ux', { proposal: 'accept' }) } });
  assert.deepEqual(assign(dir), []);
  finish(dir);
  const jobs = nextRun(dir, {});
  assert.deepEqual(jobs.map(j => j.id), ['a--verify']);
});

test('built, partly built, not built, and regressed come from the checks', () => {
  const dir = firstRun([flow('a', { proposal: checked })], { a: d('bad_ux', { proposal: 'accept' }) });
  const status = passes => {
    nextRun(dir, {});
    result(dir, 'a--verify', 'passed', { checks: checked.checks.map((text, i) => ({ text, passed: passes[i], evidence: 'seen' })) });
    const [i] = report(dir).improvements;
    finish(dir);
    assert.equal(readState(dir, 'memory').improvements[0].status, i.status);
    return i.status;
  };
  assert.deepEqual([[false, false], [true, false], [true, true], [true, false]].map(status), ['not_built', 'partly_built', 'built', 'regressed']);
});

test('the board and the findings say the same about an improvement that broke again', () => {
  const dir = firstRun([flow('a', { proposal: checked })], { a: d('bad_ux', { proposal: 'accept' }) }), say = passed => result(dir, 'a--verify', 'passed', { checks: checked.checks.map(text => ({ text, passed, evidence: 'seen' })) });
  nextRun(dir, {}); assert.equal(boardData(dir).improvements[0].status, 'accepted', 'nothing was checked yet'); say(true); finish(dir); nextRun(dir, {}); say(false);
  assert.equal(report(dir).improvements[0].status, 'regressed'); assert.equal(boardData(dir).improvements[0].status, 'regressed');
  // One that was accepted, built and checked in the same audit.
  const now = projectWith([flow('a', { proposal: checked })]); send(now, { run: 1, workflows: [{ id: 'a', hash: workflowHash(readState(now, 'workflows').workflows), decision: d('bad_ux', { proposal: 'accept', testCurrent: true }) }] }); assert.deepEqual(boardData(now).improvements, []);
  takeNext(now); writeState(now, 'workflows', { workflows: [flow('a')] }); assignSent(now, 'a'); result(now, 'a--verify', 'passed', { checks: checked.checks.map(text => ({ text, passed: true, evidence: 'seen' })) }); assert.equal(boardData(now).improvements[0].status, 'built');
});

test('a fix asked for in a pasted review counts as fixed once it is gone, also over several rounds', () => {
  const friction = (...names) => names.map(problem => ({ problem, why: 'It is slow', severity: 'low' })), dir = projectWith([flow('a', { steps: [step('one', [], { friction: friction('A', 'B', 'C') })] }), flow('b', { steps: [step('one', [], { friction: friction('A') })] })]);
  const now = (...names) => { const s = readState(dir, 'workflows'); s.workflows[0].steps[0].friction = friction(...names); writeState(dir, 'workflows', s); }, fixed = () => report(dir).repaired.map(r => `${r.workflowId} ${r.problem}`);
  const say = (id, verdict, skip) => submit(dir, { action: 'feedback', kept: decisionsNow(dir), decisions: { [id]: { ...verdict, ...(skip ? { skipped: skipsFrom(dir, id, skip) } : {}) } } }), approve = () => { submit(dir, { action: 'approve', kept: decisionsNow(dir) }); assign(dir); };
  const bad = d('bad_ux', { proposal: 'keep_current' }); say('a', bad, ['C']); say('b', d('right')); approve(); assert.deepEqual(fixed(), [], 'nothing is fixed yet');
  now('B'); assert.deepEqual(fixed(), ['a A'], 'C was skipped, and nobody asked for the one in b');
  say('a', bad, ['none']); approve(); now(); assert.deepEqual(fixed(), ['a A', 'a B']); now('A'); assert.deepEqual(fixed(), ['a B'], 'one that came back is not fixed');
  now(); finish(dir); assert.deepEqual(readState(dir, 'memory').verdicts.a.fixed, { run: 1, problems: ['A', 'B'] }); nextRun(dir, {}); assert.deepEqual(fixed(), [], 'the next audit starts at zero');
});

test('a fix the person takes back, or one asked for in a workflow that is right, is told as it is', () => {
  const problem = { problem: 'A', why: 'It is slow', severity: 'low' }, start = () => projectWith([flow('a', { steps: [step('one', [], { friction: [problem] })] })]);
  const say = (dir, decision) => submit(dir, { action: 'approve', decisions: { a: decision } }), gone = dir => { writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one')] })] }); return report(dir).repaired.length; };
  const back = start(); say(back, d('bad_ux', { proposal: 'keep_current' })); say(back, d('bad_ux', { proposal: 'keep_current', skipped: [{ stepId: 'one', problem: 'A' }] })); assert.equal(gone(back), 0);
  const right = start(); say(right, d('right', { skipped: [] })); assert.equal(gone(right), 1);
  const out = start(); say(out, d('not_real')); assert.equal(gone(out), 0);
});

test('a bug from testing counts as fixed only when its recheck says so, whatever a pasted review asks', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('one')]); submit(dir, { action: 'approve', decisions: { a: d('right', { skipped: skipsFrom(dir, 'a', ['none']) }) } }); assign(dir);
  const now = () => { const r = report(dir); return [r.repaired.length, r.fixed.length]; };
  assert.deepEqual(now(), [0, 0]); result(dir, 'issue-1--recheck', 'blocked'); assert.deepEqual(now(), [0, 0]); result(dir, 'issue-1--recheck', 'passed', { notes: 'Gone' }); assert.deepEqual(now(), [0, 1]);
});

test('a fix asked for in chat and then sent from the board counts once, also when its step got another id', () => {
  const with_ = (id, ...names) => flow('a', { steps: [step(id, [], { friction: names.map(problem => ({ problem, why: 'It is slow', severity: 'low' })) })] }), bad = d('bad_ux', { proposal: 'keep_current' });
  const start = () => { const dir = projectWith([with_('one', 'A', 'B')]); submit(dir, { action: 'approve', decisions: { a: bad } }); writeState(dir, 'workflows', { workflows: [with_('uno', 'A')] }); return dir; };
  const sent = (dir, more) => send(dir, { run: 1, workflows: [{ id: 'a', hash: workflowHash([with_('uno', 'A')]), decision: bad, ...more }] }), done = dir => { takeNext(dir); writeState(dir, 'workflows', { workflows: [with_('uno')] }); assignSent(dir, 'a').forEach(j => result(dir, j.id, 'passed')); finishItem(dir, 'a'); return report(dir).repaired.map(r => r.problem).sort(); };
  const both = start(); sent(both, { fixes: [{ stepId: 'uno', problem: 'A' }] }); assert.deepEqual(done(both), ['A', 'B']);
  const left = start(); sent(left, { skipped: [{ stepId: 'uno', problem: 'A' }] }); assert.deepEqual(done(left), ['B'], 'the person left A on the board');
  const cut = start(); sent(cut, { edit: { steps: [{ label: 'Another step' }] } }); assert.deepEqual(report(cut).repaired.map(r => r.problem), ['B'], 'a step the person took out is no fix');
  const back = start(); sent(back, { skipped: [{ stepId: 'uno', problem: 'A' }] }); withdraw(back, takeBack(back, 'a')); writeState(back, 'workflows', { workflows: [with_('uno')] }); assert.deepEqual(report(back).repaired.map(r => r.problem), ['A', 'B'], 'taken back, so the answer from chat counts again');
});

test('a finished report shows no answers this browser still holds', async t => {
  const dir = projectWith([flow('a'), flow('b')]); report(dir);
  const browser = await launchBrowser(process.cwd()); t.after(() => browser.close()); const page = await browser.newPage({ reducedMotion: 'reduce' });
  const open = async () => { await page.goto(`file://${join(dir, '.uxmate', 'report.html')}`); const frame = page.frameLocator('iframe'); await frame.locator('html[data-ready]').waitFor(); return frame; };
  const first = await open(); await first.getByRole('button', { name: /^Flow a\./ }).first().click(); await first.getByRole('button', { name: /^Yes/ }).first().click();
  assert.equal(await (await open()).getByRole('button', { name: /^Flow a\. Ready to copy/ }).count(), 1, 'kept until it is sent');
  submit(dir, { action: 'approve', decisions: { b: d('right') } }); assign(dir); report(dir); const done = await open();
  assert.equal(await done.getByRole('button', { name: /Ready to/ }).count(), 0); assert.equal(await done.getByRole('button', { name: /^Flow a\. No problems found/ }).count(), 1);
});

test('a bug that two testers report counts once, everywhere', () => {
  const dir = projectWith([flow('a'), flow('b')]); submit(dir, { action: 'approve', decisions: { a: d('right'), b: d('right') } }); assign(dir);
  const file = (id, more) => writeState(dir, `findings/${id}`, bug(id, more)), once = { reproduction: undefined };
  file('one', { severity: 'low' }); file('two', { title: 'Same thing in other words', sameAs: 'one', assignmentId: 'a--edge', ...once }); file('three', { title: ' bug  ONE', assignmentId: 'a--device', severity: 'critical' });
  file('idea', { kind: 'ux', title: 'Bug one', assignmentId: 'a--ux' }); file('other', { title: 'Bug one', assignmentId: 'b--happy' });
  const r = report(dir); assert.deepEqual([r.bugs.map(f => f.id), r.ux.length, r.unconfirmed.length], [['three', 'other'], 1, 0], 'the worst proven one, an idea apart, and each workflow on its own');
  const { found } = testing(dir).a; assert.deepEqual(found.map(f => f.id).sort(), ['idea', 'three']); assert.deepEqual(found.find(f => f.id === 'three').also.sort(), ['Bug one', 'Same thing in other words']);
  finish(dir); assert.deepEqual(readState(dir, 'memory').issues.map(i => i.title), [' bug  ONE', 'Bug one', 'Bug one']);
  // In the next audit one tester knows it as an old bug and the other does not.
  nextRun(dir, {}); file('x', { title: 'Again', issueId: 'issue-1', ...once }); file('y', { title: 'New words', sameAs: 'x', assignmentId: 'a--edge' });
  const later = report(dir); assert.deepEqual([later.bugs.length, later.known.map(i => i.id), later.unconfirmed.length], [0, ['issue-1'], 0]);
  ignoreIssue(dir, 'issue-1', 'by design'); assert.deepEqual([report(dir).bugs.length, testing(dir).a.found.length], [0, 0]);
});

test('a bug seen on a desktop and on a phone by two testers is kept as one on both, with what each saw', () => {
  const on = (...found) => { const dir = twins(...found.map(([id, device, more], i) => [id, { title: 'Cannot save', assignmentId: ['a--happy', 'a--edge', 'a--device'][i], evidence: [`Seen by ${id}`], ...(device ? { device } : {}), ...more }])), [b] = report(dir).bugs; finish(dir); return [b.device, b.evidence, loadMemory(dir).issues.map(i => i.device)]; };
  assert.deepEqual(on(['one', 'Desktop'], ['two', 'Phone']), ['Both', ['Seen by one', 'Seen by two'], ['Both']]);
  assert.deepEqual(on(['one', 'Phone'], ['two', undefined, { evidence: ['shots/a/desk.png'] }], ['three', 'Both', { severity: 'low' }]), ['Both', ['shots/a/desk.png', 'Seen by one', 'Seen by three'], ['Both']]);
  assert.deepEqual(on(['one', 'Desktop'], ['two', 'Desktop']), ['Desktop', ['Seen by one'], ['Desktop']], 'nothing more to say');
  assert.deepEqual(on(['one', 'Desktop'], ['two', 'Phone', { reproduction: undefined }]), ['Desktop', ['Seen by one'], ['Desktop']], 'nobody has repeated it on a phone yet');
  assert.equal(on(['one', 'Desktop'], ['two', undefined, { evidence: ['shots/w/phone/save.png'] }])[0], 'Both', 'a picture from a phone says so too');
  // The board shows the picture of the report that stands for both at its own size, and asks for a check on both.
  const dir = twins(['one', { title: 'Cannot save', device: 'Desktop' }], ['two', { title: 'Cannot save', assignmentId: 'a--edge', device: 'Phone', evidence: ['shots/findings/two.png'] }]), [f] = testing(dir).a.found;
  assert.deepEqual([f.phone, f.screenshot, f.both], [false, undefined, true]);
  const s = foundStep(f); assert.match(fixRequest('App', flow('a'), s, { ...s.friction[0], only: 'desktop' }), /gone on a desktop and on a phone\./);
  // So do the fix that is sent, and the bug when it is still open in the next audit.
  send(dir, { run: 1, workflows: [{ id: 'a', hash: workflowHash([flow('a')]), decision: d('right'), fixes: [{ stepId: s.id, problem: 'Cannot save' }] }] }); takeNext(dir); describeItem(dir, loadLine(dir).items[0]);
  assert.match(readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8'), /gone on a desktop and on a phone\./);
  const next = twins(['one', { title: 'Cannot save', device: 'Desktop' }], ['two', { title: 'Cannot save', assignmentId: 'a--edge', device: 'Phone' }]); report(next); finish(next); beginAudit(next); writeState(next, 'workflows', { workflows: [flow('a')] });
  const open = openBugs(next, testing(next), () => false).a; assert.deepEqual(open.map(f => [f.title, f.both]), [['Cannot save', true]]);
});

test('a fix for a bug two testers reported is done only when both checks are, whatever the next tester calls it', () => {
  const start = () => { const dir = projectWith([flow('a')]); approveFirstRound(dir); assign(dir); for (const [id, lens] of [['one', 'happy'], ['two', 'edge']]) writeState(dir, `findings/${id}`, bug(id, { title: 'Bug one', assignmentId: `a--${lens}` }));
    send(dir, { run: 1, workflows: [{ id: 'a', hash: workflowHash([flow('a')]), decision: d('right'), fixes: [{ stepId: 'found-one', problem: 'Bug one' }] }] }); takeNext(dir); assignSent(dir, 'a').forEach(j => result(dir, j.id, 'passed')); return dir; };
  const gone = start(); assert.deepEqual(finishItem(gone, 'a').fixed, ['Bug one']); assert.deepEqual(report(gone).bugs, []);
  const half = start(); result(half, 'a--edge', 'blocked', { notes: 'No network' }); const item = finishItem(half, 'a'); assert.deepEqual([item.fixed, item.back, report(half).bugs.length], [[], true, 1]);
  const again = start(); writeState(again, 'findings/new', bug('new', { title: 'Other words', sameAs: 'one' })); assert.throws(() => finishItem(again, 'a'), /Still listed as a problem: Bug one/);
});

/** One round on workflow a: the person sends it with these answers, and testers then record these findings. The rest passes. */
const roundOn = (dir, answers, found, note, blocked = []) => {
  const last = loadLine(dir).items[0]?.sentAt; send(dir, { run: loadMemory(dir).run, workflows: [{ id: 'a', hash: workflowHash([flow('a')]), ...(last ? { sentAt: last } : {}), decision: d('right'), ...answers }] }); takeNext(dir);
  assignSent(dir, 'a').forEach(j => result(dir, j.id, blocked.includes(j.lens) ? 'blocked' : 'passed', { notes: 'x' })); for (const [id, more] of found) writeState(dir, `findings/${id}`, bug(id, more)); return finishItem(dir, 'a', note);
};
const twins = (...found) => { const dir = projectWith([flow('a')]); approveFirstRound(dir); assign(dir); for (const [id, more] of found) writeState(dir, `findings/${id}`, bug(id, more)); return dir; };
const two = { title: 'Bug two', sameAs: 'one', assignmentId: 'a--edge' }, askOne = { fixes: [{ stepId: 'found-one', problem: 'Bug one' }] }, bugsIn = dir => report(dir).bugs.map(f => f.title);

test('a bug two testers reported stays one, and stays skipped, after its first report was put away', () => {
  const dir = twins(['one']); roundOn(dir, askOne, [['x', { title: 'Words X', sameAs: 'one' }], ['y', { title: 'Words Y', sameAs: 'one', assignmentId: 'a--edge' }]], 'Not possible');
  assert.deepEqual(bugsIn(dir), ['Words X']); assert.equal(testing(dir).a.found[0].also.includes('Bug one'), true, 'its first name is still known');
  const left = twins(['one'], ['two', two]); roundOn(left, { skipped: [{ stepId: 'found-one', problem: 'Bug one' }] }, [['again', { title: 'Bug two', assignmentId: 'a--edge' }]]);
  assert.deepEqual(report(left).leftAlone.map(p => p.problem), ['Bug two']); assert.deepEqual(boardData(left).reopened, {});
});

test('reports of one bug stay one when they name different reports of an earlier round', () => {
  const dir = twins(['one'], ['two', two]); roundOn(dir, askOne, [['same', { title: 'Bug one' }], ['x', { title: 'Words X', sameAs: 'two', assignmentId: 'a--edge' }], ['y', { title: 'Words Y', sameAs: 'one', assignmentId: 'a--device' }]], 'Not possible');
  assert.equal(bugsIn(dir).length, 1); finish(dir); assert.equal(readState(dir, 'memory').issues.length, 1);
});

test('a skipped bug that is saved under another title stays skipped in the next audit', () => {
  const dir = twins(['one']); roundOn(dir, { skipped: [{ stepId: 'found-one', problem: 'Bug one' }] }, [['x', { title: 'Words X', sameAs: 'one' }]]); finish(dir);
  assert.deepEqual([readState(dir, 'memory').issues.map(i => i.title), boardData(dir).reopened], [['Words X'], {}]);
});

test('neither an idea nor an unproven report takes the place of a bug whose check was blocked', () => {
  const idea = twins(['one'], ['idea', { kind: 'ux', title: 'Bug one', assignmentId: 'a--edge' }]); assert.deepEqual([roundOn(idea, askOne, [], '', ['happy']).back, bugsIn(idea)], [true, ['Bug one']]);
  const twice = twins(['one'], ['idea', { kind: 'ux', title: 'Bug one', assignmentId: 'a--edge' }]); roundOn(twice, askOne, [['idea2', { kind: 'ux', title: 'Bug one', assignmentId: 'a--edge' }]], 'No network', ['happy']); assert.deepEqual(bugsIn(twice), ['Bug one']);
  const other = twins(['one']); assert.throws(() => roundOn(other, askOne, [['idea', { kind: 'ux', title: 'Bug one' }]]), /Still listed as a problem: Bug one/, 'still there, now called an idea');
  const weak = twins(['one']); roundOn(weak, askOne, [['weak', { ...two, id: 'weak', reproduction: undefined }]], 'Nobody else could look', ['happy']); assert.deepEqual(bugsIn(weak), ['Bug one']);
});

test('a fix still counts when a worse report of the same bug came in while the person looked', () => {
  const dir = twins(['one', { severity: 'low' }], ['two', two]); send(dir, { run: 1, workflows: [{ id: 'a', hash: workflowHash([flow('a')]), decision: d('right'), ...askOne }] });
  assert.deepEqual(loadLine(dir).items[0].fixes.map(f => f.problem), ['Bug two']);
});

test('a pasted review of a finished audit still knows that differently named reports are one bug', () => {
  const dir = twins(['one'], ['two', two]); roundOn(dir, askOne, [['x', { title: 'Words X', sameAs: 'two', assignmentId: 'a--edge' }], ['y', { title: 'Words Y', sameAs: 'one', assignmentId: 'a--device' }]], 'Not possible'); finish(dir);
  const saved = readState(dir, 'memory').issues[0].title, skipped = skipsFrom(dir, 'a', [saved === 'Words X' ? 'Words Y' : 'Words X']);
  submit(dir, { action: 'feedback', decisions: { a: d('bad_ux', { proposal: 'keep_current', skipped }) } });
  assert.deepEqual(boardData(dir).reopened, {});
});

test('a name that two testers linked is still known two rounds later', () => {
  const dir = twins(['one'], ['two', two]); roundOn(dir, askOne, [['again', { title: 'Bug two', assignmentId: 'a--edge' }]], 'Not possible');
  assert.deepEqual(testing(dir).a.found[0].also, ['Bug one']);
  roundOn(dir, { fixes: [{ stepId: 'found-again', problem: 'Bug two' }] }, [['p', { title: 'Bug one' }], ['q', { title: 'Bug two', assignmentId: 'a--edge' }]], 'Not possible');
  assert.equal(bugsIn(dir).length, 1); finish(dir); assert.equal(readState(dir, 'memory').issues.length, 1);
});

test('a known bug stays known after the report that named it was put away', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('old', { title: 'Bug one' })]);
  approveFirstRound(dir); assign(dir); writeState(dir, 'findings/one', bug('one', { issueId: 'issue-1' }));
  roundOn(dir, askOne, [['again', { assignmentId: 'a--edge', title: 'Bug one' }]], 'Not possible', ['recheck']);
  const r = report(dir); assert.deepEqual([r.bugs.length, r.known.map(i => i.id)], [0, ['issue-1']]);
});

test('a report that could be either of two known bugs is not taken for one, and an ignored bug stays ignored', () => {
  const old = [bug('p', { title: 'Save fails' }), bug('q', { title: 'Save breaks', assignmentId: 'a--edge' })], again = (dir, ...ids) => { approveFirstRound(dir); assign(dir); ids.forEach((n, i) => writeState(dir, `findings/k${n}`, bug(`k${n}`, { title: 'Save fails', issueId: `issue-${n}`, assignmentId: `a--${['happy', 'edge'][i]}` }))); return { fixes: [{ stepId: `found-k${ids[0]}`, problem: 'Save fails' }] }; };
  const dir = firstRun([flow('a')], { a: d('right') }, old); roundOn(dir, again(dir, 1, 2), [['new', { title: 'Save fails' }]], 'Not possible');
  assert.equal(readState(dir, 'findings/new').issueId, undefined);
  const hidden = firstRun([flow('a')], { a: d('right') }, old.slice(0, 1)); again(hidden, 1); ignoreIssue(hidden, 'issue-1', 'by design'); roundOn(hidden, { skipped: [] }, [['new', { title: 'Save fails' }]]);
  assert.deepEqual(report(hidden).bugs, []); finish(hidden); assert.deepEqual(readState(hidden, 'memory').issues.map(i => i.status), ['ignored']);
});

test('another bug saved under the id of an old one learns nothing from it', () => {
  const dir = twins(['one']); roundOn(dir, { skipped: [{ stepId: 'found-one', problem: 'Bug one' }] }, [['one', { title: 'Brand new' }]], 'Not possible');
  assert.equal(readState(dir, 'findings/one').also, undefined); assert.deepEqual([bugsIn(dir), report(dir).leftAlone], [['Brand new'], []]);
});

test('a report that two open bugs of earlier audits could be is not taken for one, and a fixed idea is listed as fixed', () => {
  const old = [bug('p', { title: 'Save fails' }), bug('q', { title: 'Save breaks', assignmentId: 'a--edge' })], dir = firstRun([flow('a')], { a: d('right') }, old);
  const memory = readState(dir, 'memory'); memory.issues[1].title = 'Save fails'; writeState(dir, 'memory', memory);
  approveFirstRound(dir); assign(dir); writeState(dir, 'findings/one', bug('one'));
  roundOn(dir, askOne, [['new', { title: 'Save fails' }]], 'Not possible', ['recheck']); result(dir, 'issue-1--recheck', 'passed', { notes: 'Gone' }); result(dir, 'issue-2--recheck', 'issues', { notes: 'Still there' });
  assert.equal(readState(dir, 'findings/new').issueId, undefined); const r = report(dir); assert.deepEqual([r.fixed, r.known].map(l => l.map(i => i.id)), [['issue-1'], ['issue-2']]);
  const idea = firstRun([flow('a')], { a: d('right') }, [bug('x', { kind: 'ux', title: 'Idea X', assignmentId: 'a--ux' })]); approveFirstRound(idea); assign(idea);
  writeState(idea, 'findings/x', bug('x', { kind: 'ux', title: 'Idea X', issueId: 'issue-1' })); roundOn(idea, { fixes: [{ stepId: 'found-x', problem: 'Idea X' }] }, []);
  assert.deepEqual(report(idea).repaired.map(x => x.problem), ['Idea X']);
});

test('two known bugs with one name stay two, whatever else is reported', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('p'), bug('q')]); nextRun(dir, {}); const say = (id, more) => writeState(dir, `findings/${id}`, bug(id, { title: 'Save fails', ...more }));
  say('n1'); say('n2', { issueId: 'issue-1' }); say('n3', { issueId: 'issue-2' }); const r = report(dir); assert.deepEqual([r.known.length, r.bugs.length], [2, 0]);
});

test('a check that was skipped never counts as built', () => {
  const dir = firstRun([flow('a', { proposal: checked })], { a: d('bad_ux', { proposal: 'accept' }) });
  nextRun(dir, {});
  result(dir, 'a--verify', 'passed', { checks: [{ text: checked.checks[0], passed: true, evidence: 'seen' }] });
  assert.equal(report(dir).improvements[0].status, 'partly_built');
});

test('an improvement that no test checked is not called unbuilt', () => {
  const dir = firstRun([flow('a', { proposal: checked })], { a: d('bad_ux', { proposal: 'accept' }) }); nextRun(dir, {}); result(dir, 'a--verify', 'passed', {});
  const [i] = report(dir).improvements; assert.equal(i.status, 'accepted'); const md = readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8'); assert.match(md, /: Not checked yet\n- Not checked: /); assert.doesNotMatch(md, /Not built/);
  const [one, two] = checked.checks, was = { ...i, status: 'built' }, say = (...checks) => improvementStatus(was, { checks }); assert.deepEqual([say({ text: one, passed: true }), say({ text: one, passed: true }, { text: two, passed: false })], ['built', 'regressed']);
});

test('an improvement stays on record after its workflow is rewritten to match', () => {
  const dir = firstRun([flow('a', { proposal: checked })], { a: d('bad_ux', { proposal: 'accept', comment: 'Too long' }) });
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('short')] })] });
  const jobs = nextRun(dir, { a: d('right') });
  assert.ok(jobs.some(j => j.id === 'a--verify') && jobs.some(j => j.id === 'a--happy'));
  assert.match(describeMemory(dir), /Creating a task takes one page/);
});

test('comparing flows finds added, removed, changed, and moved steps', () => {
  const act = name => ({ action: { type: 'click', role: 'button', name } });
  const was = [step('one', [['two', '']], act('A')), step('two', [['three', '']], act('B')), step('three', [['four', '']], act('C')), step('four', [], act('D'))];
  const now = [step('one', [['three', '']], act('A')), step('three', [['two', '']], act('C2')), step('two', [['new', '']], act('B')), step('new', [], act('E'))];
  const c = compareFlows({ steps: was }, { steps: now });
  assert.deepEqual(c.now, { one: 'same', three: 'changed', two: 'moved', new: 'added' });
  assert.deepEqual(c.before, { four: 'removed' });
  assert.equal(c.changed, true);
  assert.equal(compareFlows({ steps: was }, { steps: was }).changed, false);
});

/** A run that was recorded, with its pictures where a walk puts them, and then left alone. */
function recordedRun(dir, ids, more = {}) {
  for (const id of ids) { mkdirSync(join(dir, '.uxmate', 'shots', id), { recursive: true }); writeFileSync(join(dir, '.uxmate', 'shots', id, 'one.png'), PNG); }
  writeState(dir, 'workflows', { workflows: ids.map(id => flow(id, { steps: [step('one', [], { screenshot: `shots/${id}/one.png` })], ...more })) });
}

test('a run nobody reviewed is kept, so the next audit has something to compare with', async () => {
  const dir = projectWith([]);
  assert.equal(await beginAudit(dir), 0);
  recordedRun(dir, ['a', 'b']);
  assert.equal(await beginAudit(dir), 2);
  recordedRun(dir, ['a'], { steps: [step('one', [], { screenshot: 'shots/a/one.png' }), step('extra')] });
  writeFileSync(join(dir, '.uxmate', 'shots', 'a', 'one.png'), 'new');
  const { compare } = boardData(dir);
  assert.equal(compare.a.now.extra, 'added');
  assert.deepEqual(readFileSync(join(dir, '.uxmate', compare.a.steps[0].screenshot)), PNG);
  assert.equal(await beginAudit(dir), 1);
  assert.deepEqual(readState(dir, 'baseline/workflows').workflows.map(w => [w.id, w.steps.length]), [['b', 1], ['a', 2]]);
  assert.equal(readState(dir, 'live').run, 1);
  assert.equal(await beginAudit(dir), 0, 'already kept');
  writeFileSync(join(dir, '.uxmate', 'shots', 'a', 'one.png'), 'newer');
  assert.equal(await beginAudit(dir), 1, 'only the picture changed');
  assert.equal(readFileSync(join(dir, '.uxmate', 'baseline', 'shots', 'a', 'one.png'), 'utf8'), 'newer');
});

test('a new audit leaves alone a finished run, one that is being tested, and files it cannot read', async () => {
  const dir = projectWith([]);
  recordedRun(dir, ['a']);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  assert.equal(await beginAudit(dir), 0);
  assert.ok(!hasState(dir, 'baseline/workflows'));
  finish(dir);
  const before = readState(dir, 'baseline/workflows');
  assert.equal(await beginAudit(dir), 0);
  assert.deepEqual(readState(dir, 'baseline/workflows'), before);
  writeFileSync(join(dir, '.uxmate', 'workflows.json'), '{');
  assert.equal(await beginAudit(dir), 0);
  assert.equal(readState(dir, 'live').run, 2);
});

test('a new audit after a recheck of one bug keeps the screens of the last full audit', async () => {
  const dir = projectWith([]), picture = join(dir, '.uxmate', 'baseline', 'shots', 'a', 'one.png');
  recordedRun(dir, ['a']);
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  writeState(dir, 'findings/b1', bug('b1'));
  finish(dir);
  submit(dir, { action: 'approve', decisions: carriedDecisions(dir) });
  assign(dir, 'issue-1');
  writeFileSync(join(dir, '.uxmate', 'shots', 'a', 'one.png'), 'recheck');
  result(dir, 'issue-1--recheck', 'passed', { notes: 'Now x' });
  finish(dir);
  assert.equal(await beginAudit(dir), 0);
  assert.deepEqual(readFileSync(picture), PNG);
});

test('the board receives the last run to compare with', async () => {
  const dir = firstRun([flow('a', { steps: [step('one', [], { screenshot: 'shots/x/one.png' })] })], { a: d('right') });
  writeState(dir, 'workflows', { workflows: [flow('a')] });
  const review = await startReview(dir);
  const u = new URL(review.url);
  const data = await (await fetch(`${u.origin}/data${u.search}`)).json();
  const image = await fetch(`${u.origin}/${data.compare.a.steps[0].screenshot}${u.search}`);
  await review.close();
  assert.equal(data.compare.a.now.two, 'added');
  assert.equal(image.status, 200);
});

test('the board shows before and after, visual changes, and what was settled before', async t => {
  const dir = projectWith([]);
  const shots = join(dir, '.uxmate', 'shots', 'x');
  const browser = await launchBrowser(process.cwd());
  t.after(() => browser.close());
  const paint = async (file, color) => { const p = await browser.newPage({ viewport: { width: 200, height: 140 } }); await p.setContent(`<body style="background:${color}">`); await p.screenshot({ path: join(shots, file) }); await p.close(); };
  await paint('one.png', 'white'); await paint('two.png', 'white');
  const s = (id, next) => step(id, next, { screenshot: `shots/x/${id}.png` });
  const steps = [s('one', [['two', 'go']]), s('two', [['old', 'go']]), step('old')];
  writeState(dir, 'workflows', { workflows: [flow('a', { steps }), flow('calm')] });
  submit(dir, { action: 'approve', decisions: { a: d('right'), calm: d('right') } });
  assign(dir); finish(dir);
  await paint('two.png', 'navy');
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [s('one', [['two', 'go']]), s('two', [['fresh', 'go']]), step('fresh')] }), flow('calm')] });

  const review = await startReview(dir);
  t.after(() => review.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await page.goto(review.url);
  await page.locator('html[data-ready]').waitFor();
  const visit = async name => { await page.locator('#top').getByRole('button', { name: /^(All w|W)orkflows$/ }).click(); await page.locator('#labels .place').and(page.getByRole('button', { name })).click(); };
  await visit(/Flow a/);
  await page.getByText(/Since the last run: 1 step added, 1 removed \(Step old\), 1 looks different/).waitFor();
  assert.equal(await page.locator('#labels .foot', { hasText: 'Step fresh' }).getByText('New step').count(), 1);
  assert.equal(await page.locator('#labels .foot', { hasText: 'Step two' }).getByText('Looks different').count(), 1);
  assert.equal(await page.locator('#labels .foot', { hasText: 'Step one' }).getByText('Looks different').count(), 0);
  await visit(/Flow calm/);
  await page.getByText('You checked this before, and nothing has changed.').waitFor();
  await page.getByRole('heading', { name: 'Saved, not sent yet' }).waitFor();
});

test('a skip counts for a bug a tester worded in another way, in the report and until the person asks for the fix', async t => {
  const way = d('bad_ux', { proposal: 'keep_current' }), dir = firstRun([flow('a')], { a: way }, [bug('one')]);
  submit(dir, { action: 'approve', decisions: { a: { ...way, skipped: skipsFrom(dir, 'a', ['Bug one']) } } });
  assign(dir); writeState(dir, 'findings/again', bug('again', { title: 'Other words', issueId: 'issue-1' })); report(dir);
  const browser = await launchBrowser(process.cwd()); t.after(() => browser.close()); const page = await browser.newPage({ reducedMotion: 'reduce' });
  const copied = async file => {
    await page.goto(`file://${join(dir, '.uxmate', file)}`); const frame = page.frameLocator('iframe'); await frame.locator('html[data-ready]').waitFor();
    await page.evaluate(() => { document.querySelector('iframe').contentWindow.navigator.clipboard.writeText = async text => { window.copied = text; }; });
    await frame.getByRole('button', { name: 'Copy review' }).first().click(); await page.waitForFunction(() => window.copied); return page.evaluate(() => window.copied);
  };
  assert.match(await copied('report.html'), /Skip — Other words/); finish(dir); assert.match(await copied('runs/2/report.html'), /Skip — Other words/);
  // In the next audit it has a third name, and this time the person wants it fixed.
  submit(dir, { action: 'approve', kept: decisionsNow(dir) }); assign(dir); writeState(dir, 'findings/third', bug('third', { title: 'Third name', issueId: 'issue-1' }));
  const go = (fixes, skipped) => send(dir, { run: 3, workflows: [{ id: 'a', hash: workflowHash([flow('a')]), decision: way, fixes, skipped }] }), p = { stepId: 'found-third', problem: 'Third name' }, before = readState(dir, 'memory'), undo = () => { rmSync(join(dir, '.uxmate', 'line.json')); writeState(dir, 'memory', before); }, skips = () => readState(dir, 'memory').skips.a;
  go([], [p]); assert.deepEqual(skips(), [{ ...p, was: 'Bug one' }]); undo();
  writeState(dir, 'memory', { ...before, skips: { a: [{ stepId: 'found-again', problem: 'Other words', was: 'Bug one' }] } });
  go([p], []); assert.deepEqual(skips(), [], 'no earlier name keeps it skipped'); undo();
  // Two testers report the same bug. It shows once, and either name in a pasted review means that one.
  writeState(dir, 'findings/twin', bug('twin', { title: 'Twin', issueId: 'issue-1' }));
  for (const name of ['Twin', 'Third name']) assert.deepEqual(skipsFrom(dir, 'a', [name]), [{ ...p, was: 'Bug one', also: ['Twin'] }]);
  go([], [p]); assert.deepEqual(report(dir).leftAlone.map(x => x.problem), ['Bug one']);
});

test('a skipped bug that only one tester saw can be unskipped from a pasted review once the workflow is back', () => {
  const dir = projectWith([flow('a')]), one = { stepId: 'found-one', problem: 'Bug one' }, right = { verdict: 'right', comment: '', testCurrent: false };
  submit(dir, { action: 'approve', decisions: { a: right } }); assign(dir); writeState(dir, 'findings/one', bug('one', { reproduction: undefined }));
  const back = state => { writeState(dir, 'line', { run: 1, open: true, items: [{ id: 'a', sentAt: new Date().toISOString(), state, test: true, assigned: true, back: false, decision: right, steps: pathOf(flow('a')), notes: '', fixes: [], skipped: [one] }] }); return skipsFrom(dir, 'a', ['none']); };
  assert.deepEqual(back('working'), [one], 'the board does not show it yet'); assert.deepEqual(back('done'), []);
  assert.deepEqual(report(dir).leftAlone.map(p => p.problem), ['Bug one']);
  const again = projectWith([flow('a')]); cpSync(join(dir, '.uxmate'), join(again, '.uxmate'), { recursive: true }); finish(again);
  writeState(again, 'memory', { ...readState(again, 'memory'), skips: { a: [one] } }); assert.deepEqual(skipsFrom(again, 'a', ['none']), [], 'also from the finished report');
  for (const [file, make] of [['report.html', () => report(again)], ['review.md', () => writeReviewMarkdown(again)]]) {
    make(); const at = join(again, '.uxmate', file); utimesSync(at, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    assert.deepEqual([skipsFrom(again, 'a', ['none']), skipsFrom(again, 'a', ['Bug one'])], [[one], [one]], `${file} made later does not show it`); rmSync(at);
  }
  submit(dir, { action: 'approve', decisions: { a: { ...right, skipped: skipsFrom(dir, 'a', ['none']) } } }); assert.deepEqual([readState(dir, 'memory').skips.a, report(dir).leftAlone], [[], []]);
});

test('the board asks again about a workflow that stopped working', async t => {
  const dir = firstRun([works('a'), works('calm')], { a: d('right'), calm: d('right') });
  writeState(dir, 'workflows', { workflows: [broken('a'), works('calm')] });
  const review = await startReview(dir); t.after(() => review.close());
  const browser = await launchBrowser(process.cwd()); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await page.goto(review.url); await page.locator('html[data-ready]').waitFor();
  await page.getByRole('button', { name: 'Flow calm. Checked last time.' }).waitFor();
  await page.getByRole('button', { name: 'Flow a. A step did not work.' }).click();
  await page.getByText('You checked this before, but a step does not work now.').waitFor();
  await page.locator('#dock').getByRole('heading', { name: 'Is this how people flow a?' }).waitFor();
  writeState(dir, 'workflows', { workflows: [{ ...broken('a'), proposal }, works('calm')] }); await page.reload(); await page.locator('html[data-ready]').waitFor();
  await page.getByRole('button', { name: /^Flow a\./ }).click(); await page.locator('#panel').getByText('The latest recording shows it. Write a note').waitFor();
});

test('an improvement on a workflow nobody checked this time is not tested', () => {
  const dir = firstRun([flow('a', { proposal: checked }), flow('b')], { a: d('bad_ux', { proposal: 'accept' }), b: d('right') });
  assert.deepEqual(submit(dir, { action: 'approve', decisions: { b: d('right') } }).unchecked, ['a']);
  assert.ok(assign(dir).every(j => j.workflowId === 'b'));
});

test('the board says whether an accepted improvement was built', async t => {
  const dir = firstRun([flow('a', { proposal: checked })], { a: d('bad_ux', { proposal: 'accept' }) });
  nextRun(dir, {});
  result(dir, 'a--verify', 'passed', { checks: checked.checks.map((text, i) => ({ text, passed: !i, evidence: 'seen' })) });
  finish(dir);
  const browser = await launchBrowser(process.cwd());
  const review = await startReview(dir);
  t.after(async () => { await browser.close(); await review.close(); });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await page.goto(review.url);
  await page.locator('#labels .place').getByText('Improvement partly built').waitFor();
});

test('passing a recheck without observations leaves the issue open after finish', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1')]);
  const job = nextRun(dir, {}).find(j => j.lens === 'recheck');
  for (const notes of ['', '   ']) {
    result(dir, job.id, 'passed', { notes });
    const r = report(dir);
    assert.equal(r.fixed.length, 0);
    assert.match(r.untested.find(a => a.id === job.id).reason, /observation/);
  }
  assert.equal(finish(dir).untested, 6);
  assert.equal(readState(dir, 'memory').issues[0].status, 'open');
});

test('a handoff is read-only and a targeted recheck preserves other issues and the full baseline', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1'), bug('b2')]);
  const before = readState(dir, 'memory');
  assert.ok(!JSON.stringify(before).includes('Screen displayed y'));
  const brief = handoff(dir, 'issue-1');
  for (const s of ['Bug b1', 'Open', 'runs/1/findings/b1.json', 'issue-1', 'expected', 'actual']) assert.ok(brief.includes(s));
  assert.deepEqual(readState(dir, 'memory'), before);
  assert.throws(() => assign(dir, 'issue-1'), /not been approved/);
  submit(dir, { action: 'approve', decisions: carriedDecisions(dir) });
  assert.throws(() => assign(dir, 'unknown'), /open bug/);
  const [job] = assign(dir, 'issue-1');
  assert.equal(job.id, 'issue-1--recheck');
  assert.equal(readState(dir, 'assignments').assignments.length, 1);
  assert.throws(() => assign(dir), /active/);
  result(dir, job.id, 'passed', { notes: 'Now x' });
  const baseline = readState(dir, 'baseline/workflows');
  writeState(dir, 'workflows', { workflows: [flow('a', { goal: 'Changed' })] });
  assert.throws(() => finish(dir), /changed/);
  writeState(dir, 'workflows', baseline);
  assert.equal(report(dir).partial, 'issue-1');
  finish(dir);
  assert.deepEqual(readState(dir, 'baseline/workflows'), baseline);
  assert.deepEqual(readState(dir, 'memory').issues.map(i => i.status), ['fixed', 'open']);
  assert.throws(() => handoff(dir, 'issue-1'), /open bug/);
});

test('targeted rechecks reject stale results', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1')]);
  submit(dir, { action: 'approve', decisions: carriedDecisions(dir) });
  result(dir, 'issue-1--recheck', 'passed', { notes: 'Old result' });
  assert.throws(() => assign(dir, 'issue-1'), /existing/);
});

test('a partial audit will not archive unrelated findings or replace baseline screens', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1')]);
  submit(dir, { action: 'approve', decisions: carriedDecisions(dir) });
  assign(dir, 'issue-1');
  writeState(dir, 'findings/new', bug('new'));
  assert.throws(() => finish(dir), /targeted run/);
  assert.equal(readState(dir, 'memory').run, 2);
  assert.ok(hasState(dir, 'findings/new'));
});

test('a targeted pass cannot contradict a finding on the same bug', () => {
  const dir = firstRun([flow('a')], { a: d('right') }, [bug('b1')]);
  submit(dir, { action: 'approve', decisions: carriedDecisions(dir) });
  const [job] = assign(dir, 'issue-1');
  result(dir, job.id, 'passed', { notes: 'Saved once' });
  writeState(dir, 'findings/again', bug('again', { assignmentId: job.id, issueId: 'issue-1' }));
  assert.throws(() => finish(dir), /conflicting evidence/);
  assert.equal(readState(dir, 'memory').issues[0].status, 'open');
});

test('excluding a rewritten workflow also excludes its previous improvement check', () => {
  const dir = firstRun([flow('a', { proposal: checked })], { a: d('bad_ux', { proposal: 'accept' }) });
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('short')] })] });
  assert.deepEqual(nextRun(dir, { a: d('not_real') }), []);
});

test('old iPhone recordings are cleared, except the ones something still points to', async () => {
  const dir = projectWith([]), root = join(dir, '.uxmate'), hours = n => `ios-${Date.now() - n * 3600000}`;
  const add = at => { mkdirSync(join(root, 'shots', at), { recursive: true }); writeFileSync(join(root, 'shots', at, 'one.png'), PNG); return at; };
  const there = at => existsSync(join(root, 'shots', at, 'one.png'));
  const current = add(`a/${hours(5)}`), found = add(`a/${hours(6)}`), earlier = add(`a/${hours(7)}`), recent = add(`a/${hours(0.5)}`);
  const unused = [add(`a/${hours(8)}`), add(`_looks/b/${hours(9)}`), add(`pages/${hours(10)}`)], web = add('x');
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one', [], { screenshot: `shots/${current}/one.png` })] })] });
  mkdirSync(join(root, 'runs', '0', 'findings'), { recursive: true });
  writeFileSync(join(root, 'runs', '0', 'findings', 'old.json'), JSON.stringify({ evidence: [`shots/${earlier}/one.png`] }));
  submit(dir, { action: 'approve', decisions: { a: d('right') } });
  assign(dir);
  writeState(dir, 'findings/b1', bug('b1', { evidence: [`shots/${found}/one.png`] }));
  finish(dir);
  for (const at of [current, found, earlier, recent, web]) assert.ok(there(at), at);
  for (const at of unused) assert.ok(!there(at), at);
  assert.ok(!existsSync(join(root, 'baseline', 'shots', unused[0])), 'nor copied for the next run');
  const late = add(`a/${hours(11)}`);
  await beginAudit(dir);
  assert.ok(!there(late) && there(found) && there(earlier));
});
