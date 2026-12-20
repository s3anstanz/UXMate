import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agreement, agreementNote, researcherRuns } from '../skills/uxmate/scripts/lib/agreement.mjs';
import { agreements, writeReviewMarkdown } from '../skills/uxmate/scripts/lib/review.mjs';
import { validate, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, projectWith } from './helpers.mjs';

const ALL = ['code', 'live', 'docs'];
const runs = (code, live, docs) => ({ code, live, docs });
const note = (foundBy, r) => agreementNote(agreement(foundBy, r), foundBy);

test('three separate agents count as three findings', () => {
  const r = runs({ agent: 'a', separate: true }, { agent: 'b', separate: true }, { agent: 'c', separate: true });
  assert.equal(agreement(ALL, r).independent, 3);
  assert.equal(note(ALL, r), 'Found by the code, live and docs researchers, each run as a separate agent.');
});

test('one agent playing every role counts once, and says so', () => {
  const r = runs({ agent: 'me', separate: false }, { agent: 'me', separate: false }, { agent: 'me', separate: false });
  assert.equal(agreement(ALL, r).independent, 1);
  assert.match(note(ALL, r), /one agent did all of this research, so this counts as 1 independent finding, not 3/);
});

test('an agent that claims to be separate twice under one name still counts once', () => {
  const r = runs({ agent: 'x', separate: true }, { agent: 'x', separate: true }, { agent: 'y', separate: true });
  assert.equal(agreement(ALL, r).independent, 2);
});

test('a mix, and researchers whose runs were not recorded', () => {
  const mixed = runs({ agent: 'a', separate: true }, { agent: 'me', separate: false }, { agent: 'me', separate: false });
  assert.equal(agreement(ALL, mixed).independent, 2);
  assert.match(note(ALL, mixed), /2 of them were not run as separate agents, so this counts as 2 independent findings, not 3/);
  assert.match(note(['code', 'live'], {}), /it was not recorded that they ran separately, so this counts as 1 independent finding, not 2/);
  assert.equal(note(['live'], {}), 'Found by the live researcher.');
});

test('a proposal must say who ran it', () => {
  assert.match(validate('proposals/code', { persona: 'code', workflows: [] }).join(), /ranBy is missing/);
  assert.deepEqual(validate('proposals/code', { persona: 'code', ranBy: { agent: 'subagent-1', separate: true }, workflows: [] }), []);
});

test('the board and review.md carry the agreement for each workflow', () => {
  const dir = projectWith([flow('a', { foundBy: ALL }), flow('b')]);
  for (const r of ALL) writeState(dir, `proposals/${r}`, { persona: r, ranBy: { agent: 'main', separate: false }, workflows: [] });
  mkdirSync(join(dir, '.uxmate', 'proposals'), { recursive: true });
  writeFileSync(join(dir, '.uxmate', 'proposals', 'old.json'), '{ not json');
  assert.deepEqual(Object.keys(researcherRuns(dir)).sort(), ['code', 'docs', 'live']);
  const found = agreements(dir);
  assert.deepEqual(Object.keys(found), ['a']);
  assert.equal(found.a.independent, 1);
  writeReviewMarkdown(dir);
  assert.match(readFileSync(join(dir, '.uxmate', 'review.md'), 'utf8'), /one agent did all of this research/);
});
