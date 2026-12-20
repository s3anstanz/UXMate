import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeEstimate, estimate } from '../skills/uxmate/scripts/lib/estimate.mjs';
import { likelyChecks } from '../skills/uxmate/scripts/lib/assign.mjs';
import { flow, projectWith } from './helpers.mjs';

test('gives time one at a time and in parallel, and tokens, before approval', () => {
  const e = estimate(30);
  assert.deepEqual([e.oneAtATime, e.inParallel], [[90, 240], [24, 64]]);
  const text = describeEstimate(e);
  assert.match(text, /^30 checks: about 1\.5 to 4 hours one at a time, or 25 to 65 minutes with 4 at once, and 1\.2 to 4\.5 million tokens/);
  assert.match(text, /rough guide/);
  assert.match(describeEstimate(estimate(1)), /^1 check: about 5 to 10 minutes/);
  assert.match(describeEstimate(estimate(0)), /No checks/);
});

test('counts the likely checks for every workflow before anyone decides', () => {
  const dir = projectWith(Array.from({ length: 6 }, (_, i) => flow(`f${i}`)));
  assert.equal(likelyChecks(dir), 30);
});
