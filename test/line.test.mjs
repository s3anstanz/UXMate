import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, utimesSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assignSent } from '../skills/uxmate/scripts/lib/assign.mjs';
import { closeLine, finishItem, joinLine, loadLine, openLine, settle, takeBack, takeNext, toldFinished } from '../skills/uxmate/scripts/lib/line.mjs';
import { describeMemory, loadMemory } from '../skills/uxmate/scripts/lib/memory.mjs';
import { report } from '../skills/uxmate/scripts/lib/report.mjs';
import { finish } from '../skills/uxmate/scripts/lib/finish.mjs';
import { progress } from '../skills/uxmate/scripts/lib/live.mjs';
import { accepted, boardData, decisionsNow, send, submit, withdraw } from '../skills/uxmate/scripts/lib/review.mjs';
import { nextStep, reviewData, reviewRoutes, roundOf, startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { standing } from '../skills/uxmate/scripts/lib/standing.mjs';
import { readState, workflowHash, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, step, proposal, projectWith } from './helpers.mjs';

const CLI = new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url).pathname;
const right = { verdict: 'right', comment: '', testCurrent: false };
const extra = { problem: 'Extra screen', why: 'Slows people down', severity: 'medium' };
const wordy = { problem: 'Gray text', why: 'Hard to read', severity: 'low' };
const troubled = id => flow(id, { steps: [step('one', [], { friction: [extra, wordy] })] });
const find = (dir, id) => readState(dir, 'workflows').workflows.find(w => w.id === id);
const change = (dir, id, fn) => { const s = readState(dir, 'workflows'); fn(s.workflows.find(w => w.id === id)); writeState(dir, 'workflows', s); };
/** Sends one workflow the way the board does. */
const sendOne = (dir, id, decision = right, more = {}) => { openLine(dir); return send(dir, { run: loadMemory(dir).run, workflows: [{ id, hash: workflowHash([find(dir, id)]), sentAt: loadLine(dir).items.find(i => i.id === id)?.sentAt, decision, ...more }], notes: id }); };
const pass = (dir, jobs, outcome = 'passed') => jobs.forEach(j => writeState(dir, `results/${j.id}`, { assignmentId: j.id, by: 'qa-1', outcome, notes: 'ok' }));
const fix = p => ({ fixes: [{ stepId: 'one', problem: p.problem }] });

test('workflows are taken in the order they were sent, one at a time', () => {
  const dir = projectWith([]); openLine(dir);
  joinLine(dir, [{ id: 'a' }, { id: 'b' }].map(x => ({ ...x, test: false, steps: [], notes: '', fixes: [], skipped: [] })));
  assert.equal(takeNext(dir).id, 'a'); assert.equal(takeNext(dir).id, 'a', 'one that was never finished comes first');
  assert.throws(() => takeBack(dir, 'a'), /already started/);
  takeBack(dir, 'b'); assert.deepEqual(loadLine(dir).items.map(i => i.id), ['a']);
  assert.throws(() => closeLine(dir), /still working/);
});

test('a workflow goes back with what was fixed, and has to be tested first', () => {
  const dir = projectWith([troubled('a')]);
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current', testCurrent: true }, { ...fix(extra), skipped: [{ stepId: 'one', problem: 'Gray text' }] });
  assert.throws(() => finishItem(dir, 'a'), /not the workflow being worked on/);
  const next = nextStep(dir);
  assert.match(next.todo.join('\n'), /fixes\.md.*uxmate walk a.*uxmate assign a.*uxmate done a/s);
  assert.throws(() => finishItem(dir, 'a'), /Still listed as a problem: Extra screen/);
  change(dir, 'a', w => { w.steps[0].friction = [wordy]; });
  assert.throws(() => finishItem(dir, 'a'), /Test it first/);
  const jobs = assignSent(dir, 'a');
  assert.throws(() => finishItem(dir, 'a'), /No result yet for a--/);
  pass(dir, jobs);
  const done = finishItem(dir, 'a');
  assert.deepEqual([done.state, done.fixed, done.left, done.back], ['done', ['Extra screen'], [], false], 'nothing new to look at');
});

test('the next audit hears what was called bad and is dealt with, and what still is', () => {
  const bad = (proposal = 'keep_current') => ({ ...right, verdict: 'bad_ux', proposal, testCurrent: true });
  const tidy = w => { w.steps[0].friction = [wordy]; }, twice = [step('one', [['two', 'on']], { friction: [extra] }), step('two', [], { friction: [extra] })];
  /** Whether memory calls the workflow dealt with after one round of work and the end of the audit. */
  const after = (w, decision, fixes, work, note, then) => {
    const dir = projectWith([w]); sendOne(dir, 'a', decision, { fixes, skipped: w.steps[0].friction.length > 1 && fixes.length < 2 ? [{ stepId: 'one', problem: wordy.problem }] : [] }); nextStep(dir); change(dir, 'a', work); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', note); then?.(dir); finish(dir);
    const text = describeMemory(dir); assert.match(text, /Called bad UX.*:\n- Flow a \(a\)/); return /is done:\n- Flow a/.test(text);
  };
  const one = fix(extra).fixes, both = ['one', 'two'].map(stepId => ({ stepId, problem: extra.problem }));
  assert.equal(after(troubled('a'), bad(), one, tidy), true);
  assert.equal(after(troubled('a'), bad(), one, tidy, undefined, dir => pass(dir, [readState(dir, 'assignments').assignments[0]], 'blocked')), false, 'a check could not be done');
  assert.equal(after(troubled('a'), bad(), one, () => {}, 'Not possible'), false);
  assert.equal(after(flow('a', { steps: twice }), bad(), both, w => { w.steps[0].friction = []; }, 'Could not fix the second'), false, 'the same words on another step');
  assert.equal(after(troubled('a'), bad(), one, w => { tidy(w); w.steps[0].missed = 'Could not be performed. Gone'; }, 'It cannot work'), false, 'the recording fails');
  assert.equal(after(troubled('a'), bad(), [], () => {}), false, 'only a note, and nothing shows what became of it');
  assert.equal(after(flow('a', { proposal }), bad('retry'), [], () => {}), false);
  assert.equal(after(flow('a', { proposal }), bad('accept'), [], () => {}, 'Too large'), false);
  const build = w => { w.steps = [step('short')]; delete w.proposal; }, verified = passed => dir => writeState(dir, 'results/a--verify', { ...readState(dir, 'results/a--verify'), checks: loadMemory(dir).improvements[0].checks.map(text => ({ text, passed, evidence: 'seen' })) });
  assert.deepEqual([undefined, verified(false), verified(true)].map(then => after(flow('a', { proposal }), bad('accept'), [], build, undefined, then)), [false, false, true], 'its own checks say whether it was built');
  // A new answer starts over.
  assert.equal(after(troubled('a'), bad(), one, tidy, undefined, dir => { sendOne(dir, 'a', bad(), fix(wordy)); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', 'Not possible'); }), false);
});

test('a new round says what it set aside', () => {
  const dir = projectWith([flow('a')]), said = []; sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a', x => said.push(x))); assert.deepEqual(said, []); finishItem(dir, 'a');
  sendOne(dir, 'a'); nextStep(dir); assignSent(dir, 'a', x => said.push(x)); assert.match(said.join(), /set aside: 5 results and 0 findings/);
});

test('a confirmed bug brings a workflow back, an idea does not, and a bug is fixed once testers no longer find it', () => {
  const dir = projectWith([flow('a')]), found = (kind, title, rest = {}) => writeState(dir, `findings/a--ux--${kind}`, { id: `a--ux--${kind}`, assignmentId: 'a--ux', kind, title, severity: 'low', steps: ['Look'], expected: 'x', actual: 'y', evidence: ['seen'], foundBy: 't1', ...rest });
  const round = more => { sendOne(dir, 'a', right, more); nextStep(dir); pass(dir, assignSent(dir, 'a')); };
  round(); found('ux', 'Faint outline'); assert.equal(finishItem(dir, 'a').back, false);
  round(); found('bug', 'Lost value', { reproduction: { by: 't2', reproduced: true, notes: 'again' } }); assert.equal(finishItem(dir, 'a').back, true);
  round({ fixes: [{ stepId: 'found-a--ux--bug', problem: 'Lost value' }] });
  const done = finishItem(dir, 'a'); assert.deepEqual([done.fixed, done.back], [['Lost value'], false]);
});

test('something left unfixed needs a reason, and the workflow comes back to be decided again', () => {
  const dir = projectWith([troubled('a')]);
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current', testCurrent: true }, { ...fix(extra), skipped: [{ stepId: 'one', problem: 'Gray text' }] }); nextStep(dir);
  pass(dir, assignSent(dir, 'a'));
  const done = finishItem(dir, 'a', 'It comes from another service.');
  assert.deepEqual([done.left, done.back, done.note], [['Extra screen'], true, 'It comes from another service.']); assert.deepEqual(loadLine(dir).repaired, []);
  assert.deepEqual(sendOne(dir, 'a', right).sent, ['a'], 'and it can be sent again');
});

test('a second round of the same workflow keeps the first one aside, so only the new results count', () => {
  const dir = projectWith([troubled('a'), flow('b')]);
  sendOne(dir, 'a'); nextStep(dir); const first = assignSent(dir, 'a'); pass(dir, first, 'issues');
  writeState(dir, 'findings/a--happy--x', { id: 'a--happy--x', assignmentId: 'a--happy', kind: 'bug', title: 'Lost', severity: 'high', steps: ['Open'], expected: 'x', actual: 'y', evidence: ['Saw y'], foundBy: 'qa-1', reproduction: { by: 'qa-2', reproduced: true, notes: 'again' } });
  const said = []; assert.equal(assignSent(dir, 'a', x => said.push(x)).length, first.length, 'asking again changes nothing'); assert.deepEqual(said, []);
  assert.equal(readdirSync(join(dir, '.uxmate', 'results')).length, first.length);
  finishItem(dir, 'a');
  sendOne(dir, 'b'); nextStep(dir); pass(dir, assignSent(dir, 'b')); finishItem(dir, 'b');
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a');
  assert.equal(readdirSync(join(dir, '.uxmate', 'findings')).length, 0);
  assert.equal(readState(dir, 'assignments').assignments.length, 10, 'both workflows are in the report');
  assert.equal(readdirSync(join(dir, '.uxmate', 'earlier')).length, 1);
  closeLine(dir); assert.equal(nextStep(dir).status, 'finished'); assert.equal(nextStep(dir).status, 'finished', 'said again until it was heard');
  toldFinished(dir); assert.equal(nextStep(dir), null);
  report(dir); assert.ok(existsSync(join(dir, '.uxmate', 'report.html')));
});

test('the report lists everything that was fixed, also in an earlier round', () => {
  const dir = projectWith([flow('a', { steps: [step('one', [], { friction: [extra, { ...extra, problem: 'Gray text' }] })] })]);
  const round = (...problems) => { sendOne(dir, 'a', right, { fixes: problems.map(problem => ({ workflowId: 'a', stepId: 'one', problem })) }); nextStep(dir); change(dir, 'a', w => { w.steps[0].friction = w.steps[0].friction.filter(f => !problems.includes(f.problem)); }); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); };
  round('Extra screen'); round('Gray text');
  report(dir); const md = readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8');
  assert.match(md, /2 problems fixed in this review, 0 confirmed bugs/); assert.match(md, /## Fixed in this review\n\n- Extra screen \(Flow a\)\n- Gray text \(Flow a\)/);
  change(dir, 'a', w => { w.steps[0].friction = [extra]; }); assert.deepEqual(report(dir).repaired.map(r => r.problem), ['Gray text'], 'one that came back is not called fixed');
});

test('steps the person never saw are not tested, and go back to them', () => {
  const dir = projectWith([flow('a'), flow('b', { proposal })]);
  sendOne(dir, 'a'); nextStep(dir);
  change(dir, 'a', w => { w.steps[0].label = 'Something else'; });
  assert.throws(() => assignSent(dir, 'a'), /not the ones the person said yes to/);
  assert.equal(finishItem(dir, 'a').back, true);
  // Building the better way changes the steps, as they agreed.
  sendOne(dir, 'b', { verdict: 'bad_ux', proposal: 'accept', comment: '', testCurrent: true });
  assert.match(nextStep(dir).todo.join('\n'), /Build the better way/);
  change(dir, 'b', w => { w.steps = [step('short', [], { label: 'Do it all here' })]; delete w.proposal; });
  assert.ok(assignSent(dir, 'b').some(j => j.lens === 'verify'));
});

test('results from before the steps changed do not count for the new steps', () => {
  const dir = projectWith([flow('a')]);
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a');
  assert.equal(report(dir).untested.length, 0);
  sendOne(dir, 'a', undefined, { edit: { steps: [{ id: 'one', label: 'Something else' }] } }); nextStep(dir); finishItem(dir, 'a');
  assert.equal(readdirSync(join(dir, '.uxmate', 'results')).length, 0); assert.equal(report(dir).untested.length, 5);
});

test('a better way that was built does not stop the next workflow from being sent', () => {
  const dir = projectWith([flow('a', { proposal }), flow('b')]);
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'accept' }); nextStep(dir);
  change(dir, 'a', w => { delete w.proposal; });
  assert.deepEqual(sendOne(dir, 'b').sent, ['b']); assert.ok(!existsSync(join(dir, '.uxmate', 'ux-backlog.md')));
});

test('opening the review does not erase a finish the agent has not heard of', async () => {
  const dir = projectWith([flow('a')]); openLine(dir); closeLine(dir); openLine(dir);
  assert.equal(nextStep(dir).status, 'finished');
  const review = await startReview(dir); assert.equal((await review.done).status, 'finished'); await review.close();
  toldFinished(dir); openLine(dir); assert.ok(loadLine(dir).open);
});

test('finishing says which workflows were never sent', () => {
  const dir = projectWith([flow('a'), flow('b')]);
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); closeLine(dir);
  assert.deepEqual(nextStep(dir).notSent, ['b']);
});

test('a sent workflow that is no longer in the audit does not hold up the next one', () => {
  const dir = projectWith([flow('a'), flow('b')]); sendOne(dir, 'a'); nextStep(dir); sendOne(dir, 'b');
  const s = readState(dir, 'workflows'); s.workflows = s.workflows.filter(w => w.id !== 'a'); writeState(dir, 'workflows', s);
  assert.equal(nextStep(dir).workflow, 'b'); assert.deepEqual(loadLine(dir).items.map(i => i.id), ['b']);
});

test('a lock that a stopped command left behind does not block the line', () => {
  const dir = projectWith([flow('a')]), lock = join(dir, '.uxmate', 'line.lock'); mkdirSync(lock);
  utimesSync(lock, 1, 1); openLine(dir);
  assert.ok(loadLine(dir).open); assert.ok(!existsSync(lock));
});

test('the commands say what to do next', () => {
  const dir = projectWith([troubled('a')]), cli = (...args) => { const r = spawnSync(process.execPath, [CLI, ...args, '--dir', dir], { encoding: 'utf8' }); return r.stdout + r.stderr; };
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current', testCurrent: true }, fix(extra));
  const sent = JSON.parse(cli('review', '--no-open'));
  assert.deepEqual([sent.status, sent.workflow, sent.fixes.length], ['sent', 'a', 1]);
  assert.match(readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8'), /Sending them was the go-ahead/);
  assert.match(cli('assign', 'a'), /5 assignments/);
  pass(dir, readState(dir, 'assignments').assignments);
  const id = 'a--edge--comma';
  writeState(dir, `findings/${id}`, { id, assignmentId: 'a--edge', kind: 'bug', title: 'A comma is lost', severity: 'high', steps: ['Type 12,500'], expected: '12,500', actual: '12', evidence: ['notes.md'], foundBy: 'one', reproduction: { by: 'two', reproduced: true, notes: 'Lost again' }, code: { file: 'src/none.js', snippet: 'x', why: 'It stops at the comma', sure: true } });
  assert.match(cli('validate', `findings/${id}`), /check again: the code for "A comma is lost" will not show/);
  assert.match(cli('done', 'a'), /Still listed as a problem/);
  assert.match(cli('done', 'a', '--note', 'Not possible yet'), /a went back to the person, 1 not fixed\. They look at it again.*the code for "A comma is lost" will not show/s);
});

test('taking a workflow back takes the approval back too, and shows the earlier round again', () => {
  const dir = projectWith([flow('a', { proposal }), flow('b')]), approved = () => Object.keys(readState(dir, 'approval').decisions);
  const undo = id => withdraw(dir, takeBack(dir, id));
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'accept' }); undo('a');
  assert.deepEqual(approved(), []); assert.equal(loadMemory(dir).improvements.length, 0); assert.ok(!existsSync(join(dir, '.uxmate', 'ux-backlog.md')));
  sendOne(dir, 'b'); nextStep(dir); pass(dir, assignSent(dir, 'b')); finishItem(dir, 'b', 'All good');
  sendOne(dir, 'b'); undo('b');
  assert.deepEqual(loadLine(dir).items.map(i => [i.id, i.state, i.note]), [['b', 'done', 'All good']]); assert.deepEqual(approved(), ['b'], 'the finished round still counts');
});

test('the same words on two steps are two problems', () => {
  const dir = projectWith([flow('a', { steps: [step('one', [['two', 'x']], { friction: [extra] }), step('two', [], { friction: [extra] })] })]);
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current' }, { ...fix(extra), skipped: [{ stepId: 'two', problem: 'Extra screen' }] }); nextStep(dir);
  change(dir, 'a', w => { w.steps[0].friction = []; }); pass(dir, assignSent(dir, 'a'));
  const done = finishItem(dir, 'a'); assert.deepEqual([done.fixed, done.left, done.back], [['Extra screen'], [], false]);
});

test('a problem that was skipped on one step comes back when it shows up on another', () => {
  const dir = projectWith([flow('a', { steps: [step('one', [['two', 'x']], { friction: [extra] }), step('two')] })]);
  sendOne(dir, 'a', right, { skipped: [{ stepId: 'one', problem: 'Extra screen' }] }); nextStep(dir);
  change(dir, 'a', w => { w.steps[1].friction = [extra]; }); pass(dir, assignSent(dir, 'a'));
  assert.equal(finishItem(dir, 'a').back, true);
});

test('a finished workflow comes back when work on another one changes it, and its old approval ends', () => {
  const dir = projectWith([flow('a'), flow('b'), flow('c')]), back = () => reviewData(dir).line.find(i => i.id === 'a').back;
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); assert.equal(back(), false);
  sendOne(dir, 'b'); assert.deepEqual(Object.keys(readState(dir, 'approval').decisions), ['a', 'b']);
  change(dir, 'a', w => { w.steps[0].friction = [extra]; }); assert.equal(back(), true);
  sendOne(dir, 'c'); assert.deepEqual(Object.keys(readState(dir, 'approval').decisions).sort(), ['b', 'c']);
});

test('a workflow the person left out is not listed as never sent', () => {
  const dir = projectWith([flow('a'), flow('b'), flow('c')]);
  sendOne(dir, 'c', { verdict: 'not_real', comment: '', testCurrent: false }); sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); closeLine(dir);
  assert.deepEqual(nextStep(dir).notSent, ['b']);
});

test('taking back a workflow whose better way was built keeps that it was built', () => {
  const dir = projectWith([flow('a', { proposal })]);
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'accept', testCurrent: true }); nextStep(dir);
  change(dir, 'a', w => { w.steps = [step('short', [], { label: 'Do it all here' })]; delete w.proposal; }); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a');
  const before = loadMemory(dir); sendOne(dir, 'a'); withdraw(dir, takeBack(dir, 'a'));
  assert.deepEqual([loadMemory(dir).improvements, loadMemory(dir).verdicts], [before.improvements, before.verdicts]); assert.equal(before.improvements.length, 1);
});

test('a workflow left out after it was tested takes its results out of the report', () => {
  const dir = projectWith([flow('a'), flow('b')]), out = id => sendOne(dir, id, { verdict: 'not_real', comment: '', testCurrent: false });
  for (const id of ['a', 'b']) { sendOne(dir, id); nextStep(dir); pass(dir, assignSent(dir, id)); finishItem(dir, id); }
  out('a'); assert.deepEqual([...new Set(readState(dir, 'assignments').assignments.map(a => a.workflowId))], ['b']);
  assert.equal(readdirSync(join(dir, '.uxmate', 'results')).length, 5); assert.deepEqual(loadLine(dir).items.map(i => i.id), ['b']);
  out('b'); closeLine(dir); assert.match(nextStep(dir).todo[0], /Nothing was tested/);
});

test('results do not count for a workflow whose steps changed while the agent worked on another one', async () => {
  const dir = projectWith([flow('a'), flow('b')]);
  for (const id of ['a', 'b']) { sendOne(dir, id); nextStep(dir); pass(dir, assignSent(dir, id)); if (id === 'a') finishItem(dir, id); }
  change(dir, 'a', w => { w.steps[0].label = 'Something else'; });
  const seen = reviewData(dir).line[0]; assert.deepEqual([seen.back, seen.assigned], [true, false], 'the board says so at once');
  finishItem(dir, 'b'); assert.equal(report(dir).untested.length, 5);
  change(dir, 'b', w => { w.steps[0].label = 'Something else'; }); await reviewRoutes(dir)['POST /finish']([JSON.stringify({ run: 1 })], assert.fail);
  assert.equal(report(dir).untested.length, 10);
});

test('the report names the workflows nobody approved for testing, and leaves out the ones people do not do', () => {
  const dir = projectWith(['a', 'b', 'c'].map(id => flow(id)));
  sendOne(dir, 'c', { verdict: 'not_real', comment: '', testCurrent: false }); sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); report(dir);
  assert.match(readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8'), /## Workflows nobody approved for testing\n\n- Flow b\n\n/);
});

test('approving in chat keeps the fixes that were sent', () => {
  const dir = projectWith([troubled('a'), flow('b')]), file = join(dir, '.uxmate', 'fixes.md');
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current', testCurrent: true }, fix(extra)); nextStep(dir); assert.ok(existsSync(file));
  for (const args of [['decide', 'b', 'right'], ['approve']]) spawnSync(process.execPath, [CLI, ...args, '--dir', dir]);
  assert.ok(existsSync(file)); assert.equal(loadLine(dir).items[0].fixes.length, 1);
});

test('a step that does something else needs a new look, and a renamed button does not', () => {
  const at = url => flow('a', { steps: [step('one', [], { action: { type: 'goto', url } })] }), dir = projectWith([at('/a'), flow('b', { steps: [step('one', [], { action: { type: 'click', role: 'button', name: 'Save' } })] })]);
  sendOne(dir, 'a'); nextStep(dir); change(dir, 'a', w => { w.steps[0].action.url = '/admin'; });
  assert.throws(() => assignSent(dir, 'a'), /not the ones the person said yes to/); finishItem(dir, 'a');
  sendOne(dir, 'b'); nextStep(dir); change(dir, 'b', w => { w.steps[0].action.name = 'Save task'; }); pass(dir, assignSent(dir, 'b'));
  assert.equal(finishItem(dir, 'b').back, false);
});

test('waiting for the person changes nothing on the board', () => {
  const dir = projectWith([flow('a')]); openLine(dir); const before = roundOf(dir);
  utimesSync(join(dir, '.uxmate', 'line.json'), 1, 1); const old = roundOf(dir); assert.notEqual(old, before);
  assert.equal(nextStep(dir), null); assert.equal(roundOf(dir), old);
});

test('a problem skipped in one audit stays skipped in the next', () => {
  const dir = projectWith([troubled('a')]), gray = { stepId: 'one', problem: 'Gray text' };
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current' }, { ...fix(extra), skipped: [gray] }); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', 'Not now');
  finish(dir);
  const earlier = boardData(dir).decisions.a, s = standing(find(dir, 'a'), { earlier });
  assert.deepEqual([s.stage, s.fixes.map(f => f.problem), s.skipped], ['ready', ['Extra screen'], [gray]]);
});

const finishRound = dir => { pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', 'Not now'); };

test('a skipped problem stays skipped when the workflow changed, and only until the person wants it fixed', () => {
  const dir = projectWith([troubled('a')]), gray = { stepId: 'one', problem: 'Gray text' }, chosen = () => { const b = boardData(dir), s = standing(find(dir, 'a'), { earlier: b.decisions.a, skipped: b.skips.a }); return [s.stage, s.fixes.map(f => f.problem), s.skipped.map(f => f.problem)]; };
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current' }, { ...fix(extra), skipped: [gray] }); nextStep(dir);
  change(dir, 'a', w => { w.steps[0].friction = [wordy]; }); pass(dir, assignSent(dir, 'a')); assert.equal(finishItem(dir, 'a').back, false);
  finish(dir);
  assert.deepEqual(chosen(), ['check', [], ['Gray text']], 'fixing another problem does not bring it back');
  assert.match(describeMemory(dir), /chose to leave.*\n- Gray text \(a\)/);
  change(dir, 'a', w => { w.steps[0].friction = [wordy, extra]; }); assert.deepEqual(chosen(), ['check', ['Extra screen'], ['Gray text']], 'a problem that came back is new');
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'keep_current' }, { fixes: [gray], skipped: [{ stepId: 'one', problem: 'Extra screen' }] }); assert.deepEqual(loadMemory(dir).verdicts.a.skipped.map(p => p.problem), ['Extra screen']);
});

test('what was skipped stays skipped when the steps are changed, a decision comes from chat, or the workflow is put back', () => {
  const gray = { stepId: 'one', problem: 'Gray text' }, keep = { ...right, verdict: 'bad_ux', proposal: 'keep_current' }, dir = projectWith([troubled('a')]);
  const fixes = (given = {}) => { const b = boardData(dir); return standing(find(dir, 'a'), { item: reviewData(dir).line?.[0], earlier: b.decisions.a, skipped: b.skips.a, ...given }).fixes.map(f => f.problem); };
  sendOne(dir, 'a', keep, { ...fix(extra), skipped: [gray] }); nextStep(dir); finishRound(dir); finish(dir);
  assert.deepEqual(fixes({ open: true }), ['Extra screen'], 'left out and put back');
  submit(dir, { action: 'feedback', kept: decisionsNow(dir), decisions: { a: keep } }); assert.deepEqual(loadMemory(dir).verdicts.a.skipped, [gray], 'decided in chat');
  sendOne(dir, 'a', undefined, { edit: { title: 'Flow a', goal: 'Get it done', steps: [{ id: 'one', label: 'Something else' }] } }); nextStep(dir); finishItem(dir, 'a');
  assert.deepEqual(fixes(), ['Extra screen'], 'the steps were changed');
  const reword = (label, picks) => { sendOne(dir, 'a', undefined, { edit: { title: 'Flow a', goal: 'Get it done', steps: [{ id: 'one', label }] }, marks: { picks: Object.fromEntries(Object.entries(picks).map(([p, on]) => [`a/one/${p}`, on])), comments: {} } }); nextStep(dir); finishItem(dir, 'a'); };
  reword('New words', { 'Gray text': true, 'Extra screen': false }); assert.deepEqual(fixes(), ['Gray text'], 'what they chose last counts');
  assert.deepEqual(loadMemory(dir).skips.a, [{ stepId: 'one', problem: 'Extra screen' }], 'also in the next audit');
  reword('Newer words', { 'Gray text': false, 'Extra screen': true }); assert.deepEqual(fixes(), ['Extra screen']);
  sendOne(dir, 'a', { verdict: 'not_real', comment: '', testCurrent: false }); assert.deepEqual(fixes({ open: true }), ['Extra screen'], 'left out, sent, and put back');
  change(dir, 'a', w => { w.steps[0].friction = [extra]; }); sendOne(dir, 'a', keep, fix(extra)); change(dir, 'a', w => { w.steps[0].friction = [extra, wordy]; });
  assert.deepEqual(loadMemory(dir).skips.a, [gray], 'an audit that does not list it changes nothing');
  const before = loadMemory(dir); withdraw(dir, takeBack(dir, 'a')); assert.deepEqual(loadMemory(dir).skips, before.skips);
  sendOne(dir, 'a', keep, { fixes: [gray, { stepId: 'one', problem: 'Extra screen' }] }); assert.equal(loadMemory(dir).verdicts.a.skipped, undefined, 'they want everything fixed now');
});

test('a workflow whose latest recording fails is not done, whatever the testers say', () => {
  const dir = projectWith([flow('a'), flow('b')]), phone = more => ({ device: 'iphone-se', ...more }), lost = 'Could not be performed. No button "Save"';
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a'));
  for (const [on, seen] of [['two', w => { w.steps[1].missed = lost; }], ['two on iphone-se', w => { w.steps[1].phone = phone({ missed: lost }); }], ['one on iphone-se', w => { w.steps[0].otherPhones = { 'iphone-se': phone({ checked: [{ passed: false, saw: 'It is still there' }] }) }; }]]) {
    change(dir, 'a', seen); assert.throws(() => finishItem(dir, 'a'), new RegExp(`latest recording still fails: ${on}\\. `)); change(dir, 'a', w => { w.steps = flow('a').steps; });
  }
  change(dir, 'a', w => { w.steps[1].missed = 'Not performed. It could delete, buy, or sign out, and that is turned off for this run.'; }); assert.equal(finishItem(dir, 'a').back, false, 'a step left alone on purpose is fine');
  change(dir, 'a', w => { w.steps[1].missed = lost; }); assert.equal(reviewData(dir).line[0].back, true, 'a later recording that fails brings it back');
  sendOne(dir, 'b'); nextStep(dir); pass(dir, assignSent(dir, 'b')); change(dir, 'b', w => { w.steps[1].missed = lost; });
  assert.equal(finishItem(dir, 'b', 'The test account cannot save').back, true, 'with a reason, the person decides');
  settle(dir, 'b', [], { sentAt: loadLine(dir).items.find(i => i.id === 'b').sentAt, hash: workflowHash([find(dir, 'b')]) });
  assert.equal(reviewData(dir).line.find(i => i.id === 'b').back, false, 'what they accepted does not come back');
});

test('taking back changed steps or an added workflow leaves the audit as it was, and hands the change back', () => {
  const dir = projectWith([flow('a')]), before = readState(dir, 'workflows'), hash = workflowHash(before.workflows), edit = { title: 'Flow a', goal: 'Get it done', steps: [{ id: 'one', label: 'Something else' }] };
  sendOne(dir, 'a', undefined, { edit }); assert.equal(find(dir, 'a').steps.length, 1);
  const item = takeBack(dir, 'a'); assert.deepEqual(item.edit, edit); assert.equal(withdraw(dir, item), hash); assert.deepEqual(readState(dir, 'workflows'), before);
  const mine = { id: 'added-1', title: 'My flow', steps: ['Open it'] };
  send(dir, { run: 1, added: [mine] }); assert.equal(readState(dir, 'workflows').workflows.length, 2);
  const again = takeBack(dir, 'my-flow'); assert.deepEqual(again.added, mine); withdraw(dir, again); assert.deepEqual(readState(dir, 'workflows'), before);
});

test('taking back a changed name keeps what the agent recorded on that workflow meanwhile, and waits for a file that is half written', async () => {
  const dir = projectWith([flow('a')]), file = join(dir, '.uxmate', 'workflows.json'), back = () => new Promise(done => { reviewRoutes(dir)['POST /back']([JSON.stringify({ run: 1, id: 'a' })], (status, text) => done(text)).then(out => out && done(out)); });
  sendOne(dir, 'a', right, { edit: { title: 'Better name', goal: 'Get it done' } }); change(dir, 'a', w => { w.steps[0].screenshot = 'shots/a/new.png'; });
  const whole = readFileSync(file, 'utf8'); writeFileSync(file, whole.slice(0, 40)); assert.match(await back(), /workflows\.json/); assert.equal(loadLine(dir).items.length, 1);
  writeFileSync(file, whole); assert.equal((await back()).edit.title, 'Better name'); assert.equal(find(dir, 'a').steps[0].screenshot, 'shots/a/new.png');
});

test('steps that change after a better way was tested need a new look', () => {
  const dir = projectWith([flow('a', { proposal })]);
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'accept', testCurrent: true }); nextStep(dir);
  change(dir, 'a', w => { delete w.proposal; w.steps = [step('short')]; }); pass(dir, assignSent(dir, 'a'));
  change(dir, 'a', w => { w.steps.push(step('more')); });
  assert.throws(() => assignSent(dir, 'a'), /not the ones the person said yes to/);
  const { back, assigned } = finishItem(dir, 'a'); assert.deepEqual([back, assigned, report(dir).untested.length > 0], [true, false, true]);
});

test('a better way that was not built needs a reason, and comes back', () => {
  const dir = projectWith([flow('a', { proposal })]);
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'accept', testCurrent: true }); nextStep(dir);
  assert.ok(!assignSent(dir, 'a').some(j => j.lens === 'verify')); pass(dir, readState(dir, 'assignments').assignments);
  assert.throws(() => finishItem(dir, 'a'), /not built yet/);
  assert.equal(finishItem(dir, 'a', 'It needs a new service').back, true);
});

test('a better way that was built is checked again in a second round', () => {
  const dir = projectWith([flow('a', { proposal })]), round = () => { const jobs = assignSent(dir, 'a'); pass(dir, jobs); finishItem(dir, 'a'); return jobs.filter(j => j.lens === 'verify').length; };
  sendOne(dir, 'a', { ...right, verdict: 'bad_ux', proposal: 'accept', testCurrent: true }); nextStep(dir); change(dir, 'a', w => { delete w.proposal; }); assert.equal(round(), 1);
  assert.equal(boardData(dir).priorChecks.length, 1, 'the board counts that check too');
  sendOne(dir, 'a'); nextStep(dir); assert.equal(round(), 1);
});

test('a send that fails changes nothing', () => {
  const dir = projectWith([flow('a'), flow('b')]), before = readState(dir, 'workflows'), findings = join(dir, '.uxmate', 'findings'); mkdirSync(findings, { recursive: true }); writeFileSync(join(findings, 'x.json'), '{"id"');
  openLine(dir);
  assert.throws(() => send(dir, { run: 1, workflows: [{ id: 'b', hash: workflowHash([find(dir, 'b')]), decision: { ...right, verdict: 'not_real' } }], added: [{ title: 'Mine', steps: ['Open it'] }] }), /saving something right now/);
  assert.deepEqual(readState(dir, 'workflows'), before); assert.equal(loadLine(dir).items.length, 0); assert.deepEqual(loadMemory(dir).verdicts, {});
});

test('an audit cannot be finished while something that was sent is not done', () => {
  const dir = projectWith([flow('a'), flow('b')]);
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); sendOne(dir, 'b');
  assert.throws(() => finish(dir), /The person sent b/);
  nextStep(dir); pass(dir, assignSent(dir, 'b')); finishItem(dir, 'b'); assert.equal(finish(dir).run, 1);
});

test('a review that ends with nothing to test says so on the board', () => {
  const dir = projectWith([flow('a')]); sendOne(dir, 'a', { ...right, verdict: 'not_real' }); closeLine(dir);
  const { doing, note, over } = progress(dir); assert.deepEqual([doing, over], ['The review is finished', true]); assert.match(note, /Nothing was tested/);
});

test('a tab from an earlier audit cannot finish, take back or save anything in this one', async () => {
  const dir = projectWith([flow('a')]); sendOne(dir, 'a'); const routes = reviewRoutes(dir);
  for (const [name, more] of [['send', {}], ['back', { id: 'a' }], ['finish', { workflows: [] }], ['save', { state: {} }]]) {
    let said; await routes[`POST /${name}`]([JSON.stringify({ run: 7, ...more })], (status, text) => { said = [status, text]; });
    assert.equal(said[0], 409); assert.match(said[1], /audit is over/);
  }
  assert.ok(loadLine(dir).open); assert.equal(loadLine(dir).items.length, 1);
});

test('an answer in chat to a workflow that came back counts, and one the agent has is refused', () => {
  const dir = projectWith([flow('a'), flow('b')]), kept = () => decisionsNow(dir);
  sendOne(dir, 'a'); nextStep(dir); change(dir, 'a', w => { w.steps[0].label = 'Something else'; }); finishItem(dir, 'a'); assert.equal(kept().a, undefined);
  submit(dir, { action: 'feedback', decisions: { a: right } }); assert.deepEqual(submit(dir, { action: 'approve', kept: kept() }).unchecked, ['b']);
  sendOne(dir, 'b'); assert.throws(() => submit(dir, { action: 'feedback', decisions: { b: right } }), /was sent from the board/);
});

const bug = (dir, rest = {}) => writeState(dir, 'findings/a--ux--bug', { id: 'a--ux--bug', assignmentId: 'a--ux', kind: 'bug', title: 'Lost value', severity: 'low', steps: ['Look'], expected: 'x', actual: 'y', evidence: ['seen'], foundBy: 't1', ...rest });
const again = { reproduction: { by: 't2', reproduced: true, notes: 'again' } }, lost = { stepId: 'found-a--ux--bug', problem: 'Lost value' };
/** Bugs in the report that no test has settled yet. */
const open = dir => report(dir).bugs.map(f => f.title);
/** The version and round of a workflow that is on screen now. */
const onScreen = dir => ({ hash: workflowHash([find(dir, 'a')]), sentAt: loadLine(dir).items.find(i => i.id === 'a').sentAt });
const yesDone = (dir, skipped = [], seen = onScreen(dir)) => accepted(dir, 'a', skipped, seen);
/** A workflow that came back with one confirmed bug, sent again to fix it. */
const sentAgain = dir => { sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); bug(dir, again); finishItem(dir, 'a'); sendOne(dir, 'a', right, { fixes: [lost] }); return nextStep(dir); };

test('a fixed bug that a tester sees again waits for a second tester', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir); pass(dir, assignSent(dir, 'a')); bug(dir);
  assert.throws(() => finishItem(dir, 'a'), /Only one tester has seen: Lost value/);
  bug(dir, { reproduction: { ...again.reproduction, by: 't1' } }); assert.throws(() => finishItem(dir, 'a'), /Only one tester has seen: Lost value/, 'its finder does not count');
  bug(dir, again); const { fixed, left, back } = finishItem(dir, 'a', 'Harder than it looks'); assert.deepEqual([fixed, left, back], [[], ['Lost value'], true]);
});

test('a bug fixed in a round without a test is not called fixed until one shows it', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir); change(dir, 'a', w => { w.steps[0].label = 'New name'; });
  let done = finishItem(dir, 'a'); assert.deepEqual([done.fixed, done.left, done.back], [[], [], true]);
  sendOne(dir, 'a'); const next = nextStep(dir); assert.deepEqual(next.recheck, [{ title: 'Lost value', steps: ['Look'], expected: 'x', actual: 'y' }]); assert.match(next.todo.join(), /under "recheck"/);
  pass(dir, assignSent(dir, 'a')); done = finishItem(dir, 'a'); assert.deepEqual([done.fixed, done.back, open(dir)], [['Lost value'], false, []]);
});

test('a skipped bug stays skipped in a later round, also after one without a test', () => {
  const dir = projectWith([flow('a')]); sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); bug(dir, again); finishItem(dir, 'a');
  yesDone(dir, [lost]); sendOne(dir, 'a', right, { skipped: [lost] }); nextStep(dir); change(dir, 'a', w => { w.steps[0].label = 'New name'; }); finishItem(dir, 'a');
  sendOne(dir, 'a'); assert.deepEqual(loadMemory(dir).verdicts.a.skipped, [lost]);
  nextStep(dir); pass(dir, assignSent(dir, 'a')); bug(dir, again); assert.equal(finishItem(dir, 'a').back, false);
});

for (const way of ['retry', 'accept']) test(`saying a workflow is done ends an open choice for ${way === 'retry' ? 'another way' : 'a better way that was not built'}`, () => {
  const dir = projectWith([flow('a', { proposal })]); sendOne(dir, 'a', { verdict: 'bad_ux', proposal: way, comment: '', testCurrent: true }); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', 'Here it is');
  yesDone(dir); const { stage, way: now } = standing(find(dir, 'a'), { item: loadLine(dir).items[0] });
  assert.deepEqual([stage, now, decisionsNow(dir).a.proposal, readState(dir, 'approval').decisions.a.proposal, loadMemory(dir).verdicts.a.proposal], ['done', 'keep_current', 'keep_current', 'keep_current', 'keep_current']); assert.deepEqual(loadMemory(dir).improvements, []);
});

test('a bug is not called fixed when none of the checks could be done', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir); pass(dir, assignSent(dir, 'a'), 'blocked');
  const { fixed, back } = finishItem(dir, 'a'); assert.deepEqual([fixed, back, open(dir)], [[], true, ['Lost value']]);
});

test('a bug is not called fixed while the check that found it is blocked', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir);
  const jobs = assignSent(dir, 'a'), own = jobs.filter(j => j.lens === 'ux'), rest = jobs.filter(j => j.lens !== 'ux'); assert.ok(own.length && rest.length);
  pass(dir, rest); pass(dir, own, 'blocked');
  let done = finishItem(dir, 'a'); assert.deepEqual([done.fixed, done.back, open(dir)], [[], true, ['Lost value']]);
  assert.deepEqual(reviewData(dir).testing.a.found.map(f => [f.title, f.again]), [['Lost value', true]], 'the person still sees it');
  sendOne(dir, 'a', right, { fixes: [lost] }); assert.deepEqual(nextStep(dir).fixes.map(f => f.problem), ['Lost value'], 'and can ask for it again');
  assert.equal(reviewData(dir).testing.a.found.length, 0); assignSent(dir, 'a'); pass(dir, rest, 'blocked'); pass(dir, own);
  done = finishItem(dir, 'a'); assert.deepEqual([done.fixed, done.back, open(dir)], [['Lost value'], false, []], 'a blocked check of another kind changes nothing');
});

test('a bug stays open when its check reports issues but its finding is missing', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir); pass(dir, assignSent(dir, 'a'), 'issues');
  const { fixed, back } = finishItem(dir, 'a'); assert.deepEqual([fixed, back, open(dir)], [[], true, ['Lost value']]);
});

test('an answer given in chat reaches a board that is open', () => {
  const dir = projectWith([flow('a'), flow('b')]); openLine(dir); let was = roundOf(dir);
  submit(dir, { action: 'feedback', decisions: { a: { ...right, verdict: 'not_real' } } }); assert.notEqual(roundOf(dir), was); was = roundOf(dir); assert.equal(roundOf(dir), was);
  assert.equal(reviewData(dir).decisions.a.verdict, 'not_real');
});

test('a bug whose fix was not tested needs no new test once the person skips it', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir); pass(dir, assignSent(dir, 'a'), 'blocked'); finishItem(dir, 'a'); yesDone(dir, [lost]);
  sendOne(dir, 'a', right, { skipped: [lost] }); assert.equal(nextStep(dir).recheck, undefined);
  pass(dir, assignSent(dir, 'a'), 'blocked'); assert.equal(finishItem(dir, 'a').back, false); assert.deepEqual(open(dir), ['Lost value'], 'though it is not gone');
});

test('a bug whose fix was not tested stays in the report, and the next audit repeats it', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir); pass(dir, assignSent(dir, 'a'), 'blocked'); finishItem(dir, 'a');
  assert.deepEqual(open(dir), ['Lost value']); assert.match(readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8'), /### Lost value[^#]*Not tested again yet/);
  finish(dir); const [issue] = loadMemory(dir).issues; assert.deepEqual([issue.title, issue.status, issue.workflowId], ['Lost value', 'open', 'a']);
  assert.ok(existsSync(join(dir, '.uxmate', 'runs', '1', 'findings', `${issue.findingId}.json`))); assert.ok(!existsSync(join(dir, '.uxmate', 'pending')));
});

test('a finish that stopped between two folders can be completed, also with a finding that was recorded again', () => {
  const dir = projectWith([flow('a')]), root = join(dir, '.uxmate'), old = join(root, 'runs', '1'); sentAgain(dir); assignSent(dir, 'a'); bug(dir, { title: 'Newest' });
  assert.ok(existsSync(join(root, 'pending', 'a--ux--bug.json')));
  writeState(dir, 'finishing', { run: 1, untested: 0, partial: false }); writeState(dir, 'memory', { ...loadMemory(dir), run: 2 }); mkdirSync(old, { recursive: true }); renameSync(join(root, 'findings'), join(old, 'findings'));
  assert.equal(finish(dir).run, 1); assert.ok(!existsSync(join(root, 'pending'))); assert.ok(!existsSync(join(root, 'findings')));
  assert.equal(JSON.parse(readFileSync(join(old, 'findings', 'a--ux--bug.json'), 'utf8')).title, 'Newest');
});

test('a request from a tab that shows an earlier round is refused', async () => {
  const dir = projectWith([flow('a')]); sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); bug(dir, again); finishItem(dir, 'a'); const old = onScreen(dir);
  await new Promise(r => setTimeout(r, 5));
  sendOne(dir, 'a', right, { fixes: [lost] }); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a');
  assert.throws(() => sendOne(dir, 'a', right, { fixes: [lost], ...old }), /changed while you were looking/); assert.equal(loadLine(dir).items[0].state, 'done');
});

test('"Yes, done" counts only for the round and the version that were on screen', async () => {
  const dir = projectWith([flow('a')]); sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); const old = onScreen(dir);
  await new Promise(r => setTimeout(r, 5));
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); bug(dir, again); finishItem(dir, 'a');
  assert.throws(() => yesDone(dir, [], old), /changed while you were looking/); assert.equal(loadLine(dir).items[0].back, true);
  const seen = onScreen(dir); change(dir, 'a', w => { w.steps[0].friction = [extra]; });
  assert.throws(() => yesDone(dir, [lost], seen), /changed while you were looking/); assert.equal(loadLine(dir).items[0].back, true);
  yesDone(dir, [lost]); assert.equal(loadLine(dir).items[0].back, false);
});

test('saying a workflow is done keeps a better way that was built before another one was asked for', () => {
  const dir = projectWith([flow('a', { proposal })]), improve = proposal => change(dir, 'a', w => { if (proposal) w.proposal = proposal; else { w.steps = structuredClone(w.proposal.steps); delete w.proposal; } });
  const round = way => { sendOne(dir, 'a', { verdict: 'bad_ux', proposal: way, comment: '', testCurrent: true }); nextStep(dir); improve(way === 'retry' && proposal); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); };
  round('accept'); round('retry'); yesDone(dir); assert.equal(loadMemory(dir).improvements.length, 1);
});

test('without a second agent, a bug goes back to the person as seen by one tester', () => {
  const dir = projectWith([flow('a')]); sentAgain(dir); pass(dir, assignSent(dir, 'a')); bug(dir);
  const { fixed, left, back } = finishItem(dir, 'a', 'No other agent could repeat it.'); assert.deepEqual([fixed, left, back], [[], ['Lost value'], true]);
  sendOne(dir, 'a', right, { fixes: [lost] }); nextStep(dir); assert.match(readFileSync(join(dir, '.uxmate', 'fixes.md'), 'utf8'), /"seenBy": "one tester only/);
});

test('a bug that came back under another check and was fixed again counts once', () => {
  const dir = projectWith([flow('a')]), other = { ...lost, stepId: 'found-a--happy--bug' }; sentAgain(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a');
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); writeState(dir, 'findings/a--happy--bug', { id: 'a--happy--bug', assignmentId: 'a--happy', kind: 'bug', title: 'Lost value', severity: 'low', steps: ['Look'], expected: 'x', actual: 'y', evidence: ['seen'], foundBy: 't1', ...again }); finishItem(dir, 'a');
  assert.deepEqual(report(dir).repaired, [], 'it is there again'); sendOne(dir, 'a', right, { fixes: [other] }); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a');
  assert.deepEqual(report(dir).repaired.map(r => r.problem), ['Lost value']);
});

test('the report names the problems nobody fixed, apart from the ones the person chose to leave', () => {
  const problems = [extra, { ...extra, problem: 'Gray text' }], dir = projectWith([flow('a', { steps: [step('one', [], { friction: problems })] }), flow('b', { steps: [step('one', [], { friction: [{ ...extra, problem: 'Tiny button' }] })] })]);
  sendOne(dir, 'a', right, { fixes: [{ workflowId: 'a', stepId: 'one', problem: 'Extra screen' }], skipped: [{ stepId: 'one', problem: 'Gray text' }] }); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', 'It comes from another service.');
  const { open, leftAlone } = report(dir); assert.deepEqual([open.map(p => p.problem), leftAlone.map(p => p.problem)], [['Extra screen', 'Tiny button'], ['Gray text']]);
  assert.match(readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8'), /2 problems not fixed yet[^]*## Problems not fixed yet\n\n- Extra screen \(Flow a\)\n- Tiny button \(Flow b\)[^]*## Problems you chose to leave\n\n- Gray text \(Flow a\)/);
});

test('the report keeps a bug open until its fix is tested, also one that was fixed before', () => {
  const dir = projectWith([flow('a')]), found = () => { const { bugs, repaired } = report(dir); return [bugs.map(f => f.title), repaired.map(r => r.problem)]; };
  sentAgain(dir); const jobs = assignSent(dir, 'a'); assert.deepEqual(found(), [['Lost value'], []], 'being tested'); pass(dir, jobs); finishItem(dir, 'a'); assert.deepEqual(found(), [[], ['Lost value']]);
  sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); bug(dir, again); finishItem(dir, 'a');
  sendOne(dir, 'a', right, { fixes: [lost] }); nextStep(dir); pass(dir, assignSent(dir, 'a'), 'blocked'); finishItem(dir, 'a');
  assert.deepEqual(found(), [['Lost value'], []]); assert.match(readFileSync(join(dir, '.uxmate', 'report.md'), 'utf8'), /### Lost value[^#]*Not tested again yet/);
});

test('sending another workflow does not make a skipped problem count as open', () => {
  const dir = projectWith([troubled('a'), flow('b')]); sendOne(dir, 'a', right, { ...fix(extra), skipped: [{ stepId: 'one', problem: wordy.problem }] });
  nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', 'It comes from another service.'); sendOne(dir, 'b');
  const { open, leftAlone } = report(dir); assert.deepEqual([open.map(p => p.problem), leftAlone.map(p => p.problem)], [['Extra screen'], ['Gray text']]);
});

test('a problem skipped in an earlier audit counts as chosen in the next one, also when its workflow is not sent', () => {
  const dir = projectWith([troubled('a'), flow('b')]), gray = [{ stepId: 'one', problem: 'Gray text' }, { stepId: 'one', problem: 'Extra screen' }];
  sendOne(dir, 'a', right, { skipped: gray }); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a'); finish(dir);
  sendOne(dir, 'b'); nextStep(dir); pass(dir, assignSent(dir, 'b')); finishItem(dir, 'b');
  const { open, leftAlone } = report(dir); assert.deepEqual([open, leftAlone.map(p => p.problem).sort()], [[], ['Extra screen', 'Gray text']]);
});

for (const verdict of ['right', 'not_real']) test(`an answer of ${verdict} no longer counts in the report once the workflow has changed, but what was skipped does`, () => {
  const dir = projectWith([troubled('a')]), skipped = verdict === 'right' ? [{ stepId: 'one', problem: 'Gray text' }] : []; submit(dir, { action: 'approve', decisions: { a: { ...right, verdict, skipped } } });
  assert.deepEqual(report(dir).open.map(p => p.problem), verdict === 'right' ? ['Extra screen'] : []); change(dir, 'a', w => { w.steps[0].label = 'New name'; });
  const { open, leftAlone } = report(dir); assert.deepEqual([open.map(p => p.problem), leftAlone.map(p => p.problem)], verdict === 'right' ? [['Extra screen'], ['Gray text']] : [['Extra screen', 'Gray text'], []]);
});

test('the report agrees with the board about a problem skipped in an earlier audit when its workflow changed and was not sent again', () => {
  const dir = projectWith([troubled('a'), flow('b')]); sendOne(dir, 'a', right, { ...fix(extra), skipped: [{ stepId: 'one', problem: wordy.problem }] }); nextStep(dir); pass(dir, assignSent(dir, 'a')); finishItem(dir, 'a', 'It comes from another service.'); finish(dir);
  change(dir, 'a', w => { w.steps[0].label = 'New name'; }); sendOne(dir, 'b'); nextStep(dir); pass(dir, assignSent(dir, 'b')); finishItem(dir, 'b');
  const { open, leftAlone } = report(dir); assert.deepEqual([open.map(p => p.problem), leftAlone.map(p => p.problem)], [['Extra screen'], ['Gray text']]);
});

test('the report names a bug from testing that the person chose to leave', () => {
  const dir = projectWith([flow('a')]); sendOne(dir, 'a'); nextStep(dir); pass(dir, assignSent(dir, 'a')); bug(dir, again); finishItem(dir, 'a');
  assert.deepEqual(report(dir).leftAlone, []); yesDone(dir, [lost]);
  const { bugs, leftAlone, open } = report(dir); assert.deepEqual([bugs.map(b => b.title), leftAlone.map(p => p.problem), open], [['Lost value'], ['Lost value'], []]);
  sendOne(dir, 'a', right, { skipped: [lost] }); nextStep(dir); pass(dir, assignSent(dir, 'a'), 'blocked'); finishItem(dir, 'a');
  assert.deepEqual(report(dir).leftAlone.map(p => p.problem), ['Lost value'], 'also after a round that could not test it');
});
