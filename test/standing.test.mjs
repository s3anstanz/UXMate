import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asOfNow, isAbout, isSettled, isTested, pathOf, standing } from '../skills/uxmate/scripts/lib/standing.mjs';
import { flow, proposal, step } from './helpers.mjs';

const bad = problem => ({ problem, why: 'Slows people down', severity: 'medium' });
const w = flow('a', { steps: [step('one', [['two', 'Next']], { friction: [bad('Extra screen'), bad('Gray text')] }), step('two', [], { friction: [bad('Gray text')] })] });
const right = { verdict: 'right', comment: '', testCurrent: false }, some = { ...right, verdict: 'bad_ux', proposal: 'keep_current' }, out = { ...right, verdict: 'not_real', accurate: false };
const gray = ['one', 'two'].map(stepId => ({ stepId, problem: 'Gray text' }));
const extra = { stepId: 'one', problem: 'Extra screen' };
/** A workflow in the line: the person asked to fix the extra screen and skipped the gray text. */
const sent = (state, more = {}) => ({ id: 'a', state, test: true, assigned: true, steps: pathOf(w), decision: some, fixes: [extra], skipped: gray, ...more });
const names = list => list.map(p => `${p.stepId}: ${p.problem}`);
const ALL = ['one: Extra screen', 'one: Gray text', 'two: Gray text'], EXTRA = ['one: Extra screen'];

// Every way a workflow can stand, with the stage and the fixes that count then.
const cases = [
  ['nobody looked at it yet', {}, 'check', ALL],
  ['a problem was skipped, and nothing is saved yet', { pick: p => p.stepId === 'one' && undefined }, 'check', EXTRA.concat('one: Gray text')],
  ['saved with every fix', { ok: true, mine: some }, 'ready', ALL],
  ['saved with nothing to fix', { ok: true, mine: right, pick: () => false }, 'ready', []],
  ['right in an earlier audit, with its problems left alone', { earlier: right }, 'ready', []],
  ['to be fixed in an earlier audit', { earlier: some }, 'ready', ALL],
  ['an earlier answer that was taken away', { earlier: right, open: true }, 'check', ALL],
  ['left out now', { mine: out }, 'out', []],
  ['left out before', { earlier: out }, 'out', []],
  ['left out before and put back', { earlier: out, open: true }, 'check', ALL],
  ['the steps were changed', { ok: undefined, redo: true, edited: true, earlier: right }, 'ready', []],
  ['in line', { item: sent('waiting') }, 'waiting', EXTRA],
  ['in line, while an older tab still has other choices', { item: sent('waiting'), ok: true, mine: right, open: true, redo: true, pick: () => false }, 'waiting', EXTRA],
  ['with the agent', { item: sent('working') }, 'working', EXTRA],
  ['finished', { item: sent('done') }, 'done', EXTRA],
  ['back from the agent', { item: sent('done', { back: true }) }, 'check', EXTRA],
  ['back, and an answer from before does not count again', { item: sent('done', { back: true }), earlier: right }, 'check', EXTRA],
  ['back, and saved again', { item: sent('done', { back: true }), ok: true, mine: some, pick: p => p.problem === 'Gray text' }, 'ready', ['one: Gray text', 'two: Gray text']],
  ['finished, then left out', { item: sent('done'), mine: out }, 'out', []],
  ['finished, then renamed', { item: sent('done'), edited: true }, 'ready', EXTRA],
];
for (const [name, given, stage, fixes] of cases) test(`where a workflow stands: ${name}`, () => {
  const s = standing(w, given); assert.deepEqual([s.stage, names(s.fixes)], [stage, fixes]);
  if (stage !== 'out' && !given.redo) assert.equal(s.fixes.length + s.skipped.length, 3, 'every problem is fixed or skipped');
});

test('a better way counts only while there is one, and never for a workflow that is left out or recorded again', () => {
  const p = { ...w, proposal }, way = (x, given) => standing(x, given).way;
  assert.equal(way(p, { way: 'accept' }), 'accept'); assert.equal(way(w, { way: 'accept' }), 'keep_current'); assert.equal(way(w, { way: 'retry' }), 'retry');
  assert.equal(way(p, { way: 'accept', mine: out }), 'keep_current'); assert.equal(way(p, { way: 'accept', redo: true }), 'keep_current');
  assert.equal(way(p, { item: sent('waiting', { decision: { ...some, proposal: 'accept' } }) }), 'accept');
});

test('whatever is ready to send has an answer the agent can act on', () => {
  const answers = [undefined, right, some, { ...some, proposal: 'accept' }, { ...some, proposal: 'retry', testCurrent: true }], flags = [undefined, true]; let ready = 0;
  for (const x of [w, { ...w, proposal }]) for (const decision of answers) for (const back of flags) for (const mine of answers) for (const ok of flags) for (const edited of flags) for (const way of [undefined, 'accept', 'retry', 'keep_current']) {
    const s = standing(x, { item: decision && sent('done', { decision, back }), mine, ok: ok && !!mine, edited, way });
    if (s.stage !== 'ready') continue;
    ready++; assert.ok(isSettled(s.decision)); assert.ok(s.decision.proposal !== 'accept' || x.proposal, 'nothing is accepted that is not there');
  }
  assert.ok(ready > 100);
  const built = standing(w, { item: sent('done', { decision: { ...some, proposal: 'accept' } }), edited: true }).decision;
  assert.deepEqual([built.proposal, isTested(built)], ['keep_current', true]);
});

test('a finished workflow comes back for new steps or new problems, and only new steps need a new test', () => {
  const now = x => { const { back, assigned } = asOfNow(sent('done', { skipped: [extra, ...gray] }), x); return [back, assigned]; };
  assert.deepEqual(now(w), [false, true]);
  assert.deepEqual(now({ ...w, steps: [{ ...w.steps[0], friction: [bad('New one')] }, w.steps[1]] }), [true, true]);
  assert.deepEqual(now({ ...w, steps: [w.steps[0], { ...w.steps[1], friction: [bad('Gray text'), bad('Extra screen')] }] }), [true, true], 'the same words on another step are a new problem');
  assert.deepEqual(now({ ...w, steps: [w.steps[0]] }), [true, false]);
  assert.deepEqual(asOfNow(sent('working'), { ...w, steps: [] }), sent('working'), 'the agent may change what it works on');
});

test('a fix is about the same words on its own step, or on any step once its own is gone', () => {
  const gray = { stepId: 'one', problem: 'Gray text' }, other = { stepId: 'two', problem: 'Gray text' };
  assert.deepEqual([isAbout(gray, gray, w), isAbout(gray, other, w), isAbout(gray, other, { steps: [w.steps[1]] })], [true, false, true]);
});

test('ideas from testing, and problems the agent could not fix, start as skipped, and ideas are not counted as skipped problems', () => {
  const idea = { stepId: 'found-x', problem: 'Faint outline', idea: true }, problems = [extra, idea], names = given => { const s = standing(w, { problems, ...given }); return [s.fixes, s.skipped]; };
  assert.deepEqual(names({}), [[extra], []]); assert.deepEqual(names({ pick: p => p.idea || undefined }), [[extra, idea], []]);
  assert.deepEqual(names({ item: sent('done', { back: true, left: ['Extra screen'] }) }), [[], [extra]]);
  assert.deepEqual(names({ item: sent('working', { fixes: [{ stepId: 'found-x', problem: 'Faint outline' }] }) }), [[idea], [extra]], 'the agent has it as it was sent');
});
