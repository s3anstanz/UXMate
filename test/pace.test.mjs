import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pace } from '../skills/uxmate/scripts/lib/pace.mjs';

const SEC = 1000, MIN = 60 * SEC, T = 1e12;
/** Looks once a second, from one moment to another, and returns the last answer. */
function watch(look, from, to, at, { since = T, waiting = false } = {}) { let r; for (let s = from; s <= to; s++) r = look(at(s), since, waiting, T + s * SEC); return r; }
const steps = (done, of = 10, timed = true) => ({ stage: 3, count: { done, of, timed } });

test('a step says how long it took so far only when its start was seen', () => {
  const look = pace();
  assert.equal(look({ stage: 0, count: null }, T, false, T + 40 * SEC).spent, 40 * SEC, 'reading the code starts with the audit');
  assert.equal(look({ stage: 1, count: null }, T, false, T + 50 * SEC).spent, 0);
  assert.equal(look({ stage: 1, count: null }, T, false, T + 70 * SEC).spent, 20 * SEC);
  assert.equal(look({ stage: 0, count: null }, T + 80 * SEC, false, T + 90 * SEC).spent, 10 * SEC, 'a new audit starts over');
  assert.equal(pace()({ stage: 2, count: null }, T, false, T + MIN).spent, null, 'the page opened partway');
});

test('time left comes from the speed so far, and only once there is enough to go by', () => {
  const look = pace(), at = s => steps(Math.floor(s / 10));
  assert.equal(watch(look, 0, 19, at).left, null);
  const r = watch(look, 20, 20, at);
  assert.deepEqual([r.part, r.left], [.2, 80 * SEC]);
  assert.equal(watch(look, 21, 25, at).left, 75 * SEC, 'it counts down between steps');
  assert.equal(watch(look, 26, 100, at).left, null, 'nothing is left');
  assert.equal(watch(pace(), 0, 60, s => ({ stage: 5, count: { done: Math.floor(s / 10), of: 10 } })).left, null, 'checks land many at a time');
});

test('a guess that proves wrong is taken back', () => {
  const look = pace(); watch(look, 0, 80, s => steps(Math.floor(s / 10)));
  assert.equal(watch(look, 81, 110, () => steps(8)).left, 0);
  assert.equal(watch(look, 111, 170, () => steps(8)).left, null);
});

test('work that is done again has no time left, until the next step', () => {
  const look = pace(); watch(look, 0, 50, s => steps(Math.floor(s / 10)));
  assert.equal(watch(look, 51, 51, () => steps(4)).left, null);
  assert.equal(watch(look, 52, 100, s => steps(4 + Math.floor((s - 52) / 10))).left, null);
  assert.equal(look({ stage: 4, count: null }, T, false, T + 101 * SEC).part, null);
  assert.ok(watch(look, 102, 140, s => steps(Math.floor((s - 102) / 10))).left > 0);
});

test('recording everything once more never looks almost done in time', () => {
  // The pictures of an earlier audit are still there, so each workflow goes from done to not done as its turn comes.
  const r = watch(pace(), 0, 60, s => s < 2 ? steps(10, 10, false) : steps(8 + (s % 20) / 10));
  assert.equal(r.left, null);
});

test('waiting for the person and a sleeping computer are not counted as work', () => {
  const look = pace(), at = s => steps(Math.floor(s / 10)); watch(look, 0, 30, at);
  const before = look(at(30), T, false, T + 30 * SEC);
  watch(look, 31, 90, () => steps(3), { waiting: true });
  assert.deepEqual(look(steps(3), T, false, T + 90 * SEC), before);
  assert.deepEqual(look(steps(3), T, false, T + 90 * SEC + 60 * MIN), before);
});

test('a workflow added while others are recorded starts the guess over', () => {
  const look = pace(); watch(look, 0, 50, s => steps(Math.floor(s / 10)));
  assert.equal(watch(look, 51, 51, () => steps(5, 20)).left, null);
  assert.ok(watch(look, 52, 120, s => steps(5 + Math.floor((s - 51) / 10), 20)).left > 0);
});
