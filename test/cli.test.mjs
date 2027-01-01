import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardData, skipsFrom } from '../skills/uxmate/scripts/lib/review.mjs';
import { readState, validate, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { startSampleApp } from '../sample-app/server.mjs';
import { flow, projectWith, proposal, step, tempDir, tempProject } from './helpers.mjs';

const CLI = new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url).pathname.replace(/%20/g, ' ');
const run = (dir, ...args) => new Promise(r => execFile(process.execPath, [CLI, ...args], { cwd: dir }, (e, out, err) => r({ code: e?.code ?? 0, out, err })));

test('init, crawl, mark and coverage work from the command line', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempDir();
  assert.equal((await run(dir, 'init', '--url', app.url)).code, 0);
  const c = await run(dir, 'crawl', '--seed', '/admin');
  assert.equal(c.code, 0, c.err);
  assert.match(c.out, /pages/);
  assert.equal(c.out.split('\n').filter(line => line.includes('textContent')).length, 1);
  assert.match(c.out, /calendar.*calendar[?]month=.*textContent/);
  writeState(dir, 'inventory', { items: [{ id: 'admin', kind: 'route', name: 'Admin', path: '/admin', source: 's' }, { id: 'beta', kind: 'component', name: 'Beta', source: 's' }] });
  assert.equal((await run(dir, 'mark', 'beta', 'blocked')).code, 1);
  assert.equal((await run(dir, 'mark', 'nope', 'reached')).code, 1);
  assert.equal((await run(dir, 'mark', 'beta', 'blocked', '--reason', 'Flag is off')).code, 0);
  assert.match((await run(dir, 'coverage')).out, /1 reached, 1 blocked, 0 unreached/);
});

test('an app that is down exits with an error', async () => {
  const dir = tempDir();
  await run(dir, 'init', '--url', 'http://127.0.0.1:9');
  const r = await run(dir, 'crawl');
  assert.equal(r.code, 1);
  assert.match(r.err, /Could not reach/);
});

test('the next command completes an interrupted finish before it starts a new round', async () => {
  const dir = projectWith([flow('a')]);
  await run(dir, 'decide', 'a', 'right'); await run(dir, 'approve'); await run(dir, 'assign');
  // As a finish leaves things when it stops after saving memory: run 1 is over, but its files are still here.
  writeState(dir, 'finishing', { run: 1, untested: 5, partial: false });
  writeState(dir, 'memory', { ...readState(dir, 'memory'), run: 2 });
  assert.match((await run(dir, 'assign')).err, /not been approved/);
  assert.ok(existsSync(join(dir, '.uxmate', 'runs', '1', 'assignments.json')));
  assert.ok(!existsSync(join(dir, '.uxmate', 'finishing.json')));
});

test('decisions can be made in chat, and assign stays locked until approve', async () => {
  const dir = projectWith([flow('a'), flow('b', { proposal })]);
  assert.equal((await run(dir, 'assign')).code, 1);
  assert.match((await run(dir, 'approve')).err, /Nobody has checked a workflow yet/);
  assert.equal((await run(dir, 'decide', 'a', 'right')).code, 0);
  assert.match((await run(dir, 'approve')).out, /the person has not checked them: b\./);
  assert.equal((await run(dir, 'decide', 'b', 'bad_ux', '--comment', 'Slow', '--proposal', 'accept')).code, 0);
  assert.equal(readState(dir, 'approval').decisions.a.verdict, 'right');
  assert.equal((await run(dir, 'approve')).code, 0);
  assert.match((await run(dir, 'assign')).out, /5 assignments/);
});

test('what a pasted review skips stays skipped, in the report and in the next audit, until they change their mind', async () => {
  const bad = problem => ({ problem, why: 'Slow', severity: 'medium' }), steps = [step('one', [['two', 'Next']], { friction: [bad('Gray text'), bad('Extra (old) screen')] }), step('two', [], { friction: [bad('Gray text')] })];
  const dir = projectWith([flow('a', { steps })]), skipped = () => (readState(dir, 'memory').skips?.a ?? []).map(s => `${s.stepId}: ${s.problem}`);
  // With its place it is one problem. The words alone are every problem with those words.
  assert.equal((await run(dir, 'decide', 'a', 'bad_ux', '--proposal', 'keep_current', '--skip', 'Gray text (step: Step two)', '--skip', 'Extra (old) screen')).code, 0);
  assert.deepEqual(skipped().sort(), ['one: Extra (old) screen', 'two: Gray text']);
  assert.equal((await run(dir, 'decide', 'a', 'bad_ux', '--proposal', 'keep_current', '--skip', 'Gray text')).code, 0);
  assert.deepEqual(skipped(), ['one: Gray text', 'two: Gray text']);
  const wrong = await run(dir, 'decide', 'a', 'right', '--skip', 'Grey text'); assert.equal(wrong.code, 1); assert.match(wrong.err, /no problem "Grey text".*It has: Gray text; Extra \(old\) screen/);
  await run(dir, 'decide', 'a', 'bad_ux', '--proposal', 'keep_current'); assert.deepEqual(skipped(), ['one: Gray text', 'two: Gray text'], 'saying nothing about problems changes nothing');
  await run(dir, 'approve'); await run(dir, 'assign');
  // The fix they asked for is done. The rest was left alone.
  steps[0].friction.pop(); writeState(dir, 'workflows', { workflows: [flow('a', { steps })] });
  assert.match((await run(dir, 'report')).out, /0 problems not fixed yet, 2 left alone by choice/);
  assert.equal((await run(dir, 'finish')).code, 0);
  assert.deepEqual(boardData(dir).skips.a.length, 2);
  assert.equal((await run(dir, 'decide', 'a', 'bad_ux', '--proposal', 'keep_current', '--skip', 'none')).code, 0);
  assert.deepEqual(boardData(dir).skips.a, []);
});

test('a pasted skip counts for the step it names, and for no step with a similar name', async () => {
  const gray = [{ problem: 'Gray text', why: 'Slow', severity: 'low' }], names = ['Open', 'Open, then close', 'Open on phone'], ids = ['one', 'two', 'three'];
  const dir = projectWith([flow('a', { steps: ids.map((id, i) => step(id, ids[i + 1] ? [[ids[i + 1], 'Next']] : [], { label: names[i], friction: gray })) })]);
  for (const [i, label] of names.entries()) for (const size of ['', ', only on phones'])
    assert.deepEqual(skipsFrom(dir, 'a', [`Gray text (step: ${label}${size})`]).map(s => s.stepId), [ids[i]]);
});

test('a pasted review can skip a bug that testing found, and ideas in it are no skipped problems', async () => {
  const dir = projectWith([flow('a')]); await run(dir, 'decide', 'a', 'right'); await run(dir, 'approve'); await run(dir, 'assign');
  const found = (id, kind) => writeState(dir, `findings/${id}`, { id, assignmentId: 'a--happy', kind, title: `Title ${id}`, severity: 'low', steps: ['Open'], expected: 'x', actual: 'y', evidence: ['Saw y'], foundBy: 'qa-1' });
  found('bug-1', 'bug'); found('idea-1', 'ux');
  const r = await run(dir, 'decide', 'a', 'right', '--skip', 'Title bug-1 (found by testing on a phone)', '--skip', 'Title idea-1 (found by testing)'); assert.equal(r.code, 0, r.err);
  assert.deepEqual(readState(dir, 'memory').skips.a, [{ stepId: 'found-bug-1', problem: 'Title bug-1' }]);
});

test('bad state and unknown commands fail clearly', async () => {
  const dir = projectWith([flow('a')]);
  writeFileSync(join(dir, '.uxmate', 'inventory.json'), '{"items":[{}]}');
  const v = await run(dir, 'validate', 'inventory');
  assert.equal(v.code, 1);
  assert.match(v.err, /source is missing/);
  assert.match((await run(dir, 'dance')).err, /Unknown command/);
  assert.match((await run(dir, 'help')).out, /uxmate review/);
});

test('walk separates action completion from calendar errors and outcome verification', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempDir();
  await run(dir, 'init', '--url', app.url);
  writeState(dir, 'workflows', { workflows: [flow('calendar', { steps: [
    { id: 'open', label: 'Calendar', action: { type: 'goto', url: '/calendar' }, friction: [], next: [] },
  ] })] });
  const r = await run(dir, 'walk', 'calendar', '--only', 'desktop');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /1 of 1 actions completed.*1 error.*outcome unchecked/);
  assert.match(r.out, /textContent/);
});

test('walk counts expected outcomes and fails when one is not seen', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempDir();
  await run(dir, 'init', '--url', app.url);
  writeState(dir, 'workflows', { workflows: [flow('tasks', { steps: [
    { id: 'open', label: 'Tasks', action: { type: 'goto', url: '/tasks' }, expect: [{ role: 'heading', name: 'Tasks' }, { name: 'Task saved' }], friction: [], next: [] },
  ] })] });
  const r = await run(dir, 'walk', 'tasks', '--only', 'desktop');
  assert.equal(r.code, 2);
  assert.match(r.out, /1 of 1 actions completed.*1 of 2 expected outcomes seen/);
  assert.match(r.out, /open expected "Task saved" shows\. The page was .*\/tasks/);
  assert.match(r.out, /Exit code 2, because 1 step or expected outcome failed\. Everything else was recorded/);
  assert.doesNotMatch(r.out, /pictures:/);
  writeState(dir, 'looks', { workflows: [flow('peek', { steps: [{ id: 'open', label: 'Tasks', action: { type: 'goto', url: '/tasks' }, friction: [], next: [] }] })] });
  const look = await run(dir, 'look', 'peek', '--only', 'desktop'), [, folder] = look.out.match(/pictures: (\S+)/);
  assert.equal(look.code, 0, look.err); assert.ok(existsSync(join(dir, folder, 'open.png')));
});

test('CLI hands off a saved issue and reports a single blocked recheck as partial', async () => {
  const dir = projectWith([flow('a')]);
  await run(dir, 'decide', 'a', 'right');
  await run(dir, 'approve');
  const memory = readState(dir, 'memory');
  memory.issues.push({ id: 'issue-1', kind: 'bug', title: 'Lost notes', workflowId: 'a', severity: 'high',
    steps: ['Save'], expected: 'New notes', actual: 'Old notes', status: 'open', firstRun: 1, lastRun: 1 });
  writeState(dir, 'memory', memory);
  assert.match((await run(dir, 'handoff', 'issue-1')).out, /Lost notes.*uxmate recheck issue-1/s);
  assert.match((await run(dir, 'recheck', 'issue-1')).out, /Assigned issue-1--recheck/);
  writeState(dir, 'results/issue-1--recheck', { assignmentId: 'issue-1--recheck', by: 'qa', outcome: 'blocked', notes: 'No fixture' });
  assert.match((await run(dir, 'report')).out, /Partial coverage/);
  for (const ext of ['html', 'md']) {
    assert.match(readFileSync(join(dir, '.uxmate', 'report.' + ext), 'utf8'), /Partial coverage: issue-1 only.*No fixture/s);
  }
  const finished = await run(dir, 'finish');
  assert.equal(finished.code, 0);
  assert.match(finished.out, / 1 check was not completed\./);
  assert.ok(existsSync(join(dir, finished.out.match(/\.uxmate\/runs\/\d+\/report\.html/)[0])));
  assert.equal(readState(dir, 'memory').issues[0].status, 'open');
});

test('auto leads an agent to a full report without approvals, and records no verdicts', async () => {
  const dir = tempDir(), auto = () => run(dir, 'auto');
  const has = (name, data) => writeState(dir, name, data);
  assert.match((await auto()).out, /Not finished.*uxmate init/);
  await run(dir, 'init', '--url', 'http://localhost:3000');
  assert.match((await auto()).out, /Stage 1/);
  has('inventory', { items: [] });
  assert.match((await auto()).out, /Stage 2/);
  has('exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  assert.match((await auto()).out, /Stage 3: research/);
  const workflows = [1, 2, 3, 4, 5, 6, 7].map(n => flow(`f${n}`, { score: n }));
  has('workflows', { workflows });
  assert.match((await auto()).out, /walk --all/);
  // The person turned one down in an earlier run, so it is never tested.
  const walked = workflows.map(w => ({ ...w, steps: w.steps.map(s => ({ ...s, missed: 'Not recorded in this test' })) }));
  has('workflows', { workflows: walked });
  await run(dir, 'decide', 'f7', 'not_real');
  assert.match((await auto()).err, /asked for changes/);
  rmSync(join(dir, '.uxmate', 'approval.json'));
  assert.match((await auto()).out, /test these 10 assignments/);
  const jobs = readState(dir, 'assignments').assignments;
  assert.deepEqual([...new Set(jobs.map(j => j.workflowId))], ['f6', 'f5', 'f4', 'f3', 'f2']);
  assert.deepEqual([...new Set(jobs.map(j => j.lens))], ['happy', 'edge']);
  for (const [i, j] of jobs.entries()) {
    has(`results/${j.id}`, { assignmentId: j.id, by: 'tester', outcome: 'passed', notes: '' });
    if (!i) assert.match((await auto()).out, /test these 9 assignments/);
  }
  const end = await auto();
  assert.equal(end.code, 0, end.err);
  assert.match(end.out, /Done\. Send the person this file: .*runs.1.report\.html/);
  const html = readFileSync(join(dir, '.uxmate', 'runs', '1', 'report.html'), 'utf8');
  assert.match(html, /First round only: 5 of 7 workflows were picked for testing/);
  assert.match(html, /Flow f1/);
  assert.deepEqual(Object.keys(readState(dir, 'memory').verdicts), ['f7']);
  // Asking again names the same report. Only a new walk starts another run.
  assert.match((await auto()).out, /Done.*runs.1.report\.html/);
  assert.equal(readState(dir, 'memory').run, 2);
  has('workflows', { workflows: walked });
  assert.match((await auto()).out, /test these 10 assignments/);
});

test('auto accepts a phone-only recording, and the report lists what was assumed without asking', async () => {
  const dir = projectWith([flow('a', { steps: [step('one', [], { phone: { device: 'iphone-18-pro', screenshot: 'shots/x/one.png' } })] })]);
  writeState(dir, 'config', { ...readState(dir, 'config'), setup: { focus: 'Reports', limits: '', assumed: ['Phone only, because the app has no desktop layout'] } });
  writeState(dir, 'inventory', { items: [] });
  writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  assert.match((await run(dir, 'auto')).out, /test these 2 assignments/);
  assert.equal((await run(dir, 'report')).code, 0);
  for (const ext of ['md', 'html']) assert.match(readFileSync(join(dir, '.uxmate', `report.${ext}`), 'utf8'), /Assumed without asking[\s\S]*Phone only, because/);
  // A new audit agrees its setup again, so old assumptions are never reported as its own.
  await run(dir, 'init', '--url', 'http://localhost:3000');
  assert.equal(readState(dir, 'config').setup, undefined);
});

test('auto is refused for iOS and never opens a recheck or changed workflows', async () => {
  const ios = projectWith([flow('a')]);
  writeState(ios, 'config', { ...readState(ios, 'config'), platform: 'ios' });
  assert.match((await run(ios, 'auto')).err, /web apps only/);
  const dir = projectWith([flow('a', { steps: [{ id: 'one', label: 'Open', screenshot: 'shots/x/one.png', friction: [], next: [] }] })]);
  writeState(dir, 'inventory', { items: [] });
  writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  assert.match((await run(dir, 'auto')).out, /test these 2 assignments/);
  assert.match((await run(dir, 'recheck', 'issue-1')).err, /person has reviewed/);
  writeState(dir, 'workflows', { workflows: [flow('a', { title: 'Changed' })] });
  assert.match((await run(dir, 'assign')).err, /changed since/);
});

test('auto stops when a started run no longer matches its workflows, or is only a recheck', async () => {
  const shown = title => flow('a', { title, steps: [{ id: 'one', label: 'Open', screenshot: 'shots/x/one.png', friction: [], next: [] }] });
  const dir = projectWith([shown('First')]), auto = () => run(dir, 'auto');
  writeState(dir, 'inventory', { items: [] });
  writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  await auto();
  const { assignments } = readState(dir, 'assignments'), approval = readState(dir, 'approval');
  for (const { id } of assignments) writeState(dir, `results/${id}`, { assignmentId: id, by: 'tester', outcome: 'passed', notes: '' });
  // Every result is in, so without these checks the next call would archive them.
  writeState(dir, 'workflows', { workflows: [shown('Changed')] });
  assert.match((await auto()).err, /changed after testing started/);
  writeState(dir, 'workflows', { workflows: [shown('First')] });
  writeState(dir, 'approval', { ...approval, status: 'changes_requested' });
  assert.match((await auto()).err, /asked for changes/);
  writeState(dir, 'approval', approval);
  writeState(dir, 'assignments', { target: 'issue-1', assignments: [{ id: 'issue-1--recheck', workflowId: 'a', lens: 'recheck', issueId: 'issue-1' }] });
  assert.match((await auto()).err, /recheck of issue-1 is in progress/);
  assert.equal(existsSync(join(dir, '.uxmate', 'runs')), false);
  // Following the advice for changed workflows starts a fresh first round.
  writeState(dir, 'workflows', { workflows: [shown('Changed')] });
  for (const f of ['assignments.json', 'results']) rmSync(join(dir, '.uxmate', f), { recursive: true });
  assert.match((await auto()).out, /test these 2 assignments/);
});

test('what an earlier audit marked or walked does not count in a new one', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempDir(), cli = (...args) => run(dir, ...args);
  await cli('init', '--url', app.url);
  writeState(dir, 'config', { ...readState(dir, 'config'), maxPages: 1, phone: false });
  writeState(dir, 'inventory', { items: ['menu', 'review'].map(id => ({ id, kind: 'route', name: id, source: 'app.js:1', ...(id === 'review' ? { path: '/new/review' } : {}) })) });
  await cli('crawl');
  await cli('mark', 'menu', 'reached');
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one', [], { url: `${app.url}/new/review` })] })] });
  await cli('crawl');
  assert.match((await cli('coverage')).out, /^2 reached/, 'crawling again in the same audit keeps the mark');
  await new Promise(r => setTimeout(r, 20));
  await cli('init', '--url', app.url);
  for (const args of [['coverage'], ['mark', 'menu', 'reached']]) assert.match((await cli(...args)).err, /not explored the app yet/);
  await cli('crawl');
  assert.deepEqual(readState(dir, 'exploration').marks, []);
  assert.match((await cli('coverage')).out, /^0 reached/);
});

test('a mistyped option and an audit without workflows each get one plain line', async () => {
  const dir = tempProject(), odd = await run(dir, 'walk', '--al'), bare = await run(dir, 'decide', 'a', 'right', '--skip'), unsure = await run(dir, 'review', '--url', '--all');
  for (const r of [odd, bare, unsure]) { assert.equal(r.code, 1); assert.equal(r.err.trim().split('\n').length, 1, r.err); assert.match(r.err, /Run "uxmate help"\.$/m); }
  writeState(dir, 'workflows', { workflows: [] }); for (const c of ['review', 'report']) assert.match((await run(dir, c)).err, /has no workflows yet/); assert.match((await run(dir, 'validate', 'workflows')).out, /check again: it has no workflows/);
  assert.match(validate('workflows', { workflows: [{ ...flow('a'), steps: [] }] }).join(), /workflow "a" has no steps/);
});
