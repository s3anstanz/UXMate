import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { assign, handoff } from '../skills/uxmate/scripts/lib/assign.mjs';
import { approveFirstRound, submit } from '../skills/uxmate/scripts/lib/review.mjs';
import { finish } from '../skills/uxmate/scripts/lib/finish.mjs';
import { report } from '../skills/uxmate/scripts/lib/report.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, projectWith, PNG, step } from './helpers.mjs';

let browser;
before(async () => {
  browser = await launchBrowser(process.cwd());
});
after(() => browser.close());
const approve = (dir) =>
  submit(dir, { action: 'approve', decisions: { a: { verdict: 'right', comment: '', testCurrent: false } } });
const file = (dir, path = 'report.html') => join(dir, '.uxmate', path);
const payload = '</script><script>window.injected=true</script><img src="https://example.org">';
function fixture() {
  const dir = projectWith([flow('a')]);
  approve(dir);
  assign(dir);
  const bug = {
    id: 'lost',
    title: 'Notes revert',
    assignmentId: 'a--happy',
    kind: 'bug',
    severity: 'high',
    device: 'Phone',
    steps: ['Edit notes', 'Reload'],
    expected: 'New notes',
    actual: 'Old notes',
    evidence: ['shots/x/one.png', 'Observed after reload'],
    foundBy: 'first',
    reproduction: { by: 'second', reproduced: true, notes: 'Reproduced on phone' },
  };
  writeFileSync(file(dir, 'shots/x/one.png'), PNG);
  writeState(dir, 'findings/lost', bug);
  writeState(dir, 'findings/slow', {
    ...bug,
    id: 'slow',
    title: 'Too many screens',
    device: 'Desktop',
    assignmentId: 'a--ux',
    kind: 'ux',
    evidence: ['Three steps'],
    reproduction: undefined,
  });
  writeState(dir, 'findings/raw', {
    ...bug,
    id: 'raw',
    device: undefined,
    title: payload,
    evidence: ['shots/missing.png', '../secret.png'],
    reproduction: undefined,
  });
  for (const [lens, outcome] of [
    ['happy', 'issues'],
    ['ux', 'issues'],
    ['edge', 'blocked'],
  ]) {
    const assignmentId = 'a--' + lens;
    writeState(dir, 'results/' + assignmentId, {
      assignmentId,
      outcome,
      by: 'first',
      notes: outcome === 'blocked' ? 'No fixture' : '',
    });
  }
  report(dir);
  return dir;
}

async function open(t, dir, path, colorScheme = 'light', view = 'results') {
  const p = await browser.newPage({ colorScheme });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  p.setDefaultTimeout(3000);
  t.after(async () => {
    await p.close();
    assert.deepEqual(errors, []);
  });
  await p.goto(pathToFileURL(file(dir, path)).href);
  if (view) await p.click(`[data-view=${view}]`);
  return p;
}

test('real report counts, blocker details, device filters, navigation and empty combinations', async (t) => {
  const p = await open(t, fixture());
  assert.deepEqual(await p.locator('.stats b').allTextContents(), ['2', '1', '1', '3']);
  await p.click('#blocked');
  assert.match(await p.innerText('dialog'), /No fixture/);
  assert.match(await p.innerText('dialog'), /No result was recorded/);
  await p.keyboard.press('Escape');
  await p.click('#next');
  assert.match(await p.innerText('#detail'), /Too many screens/);
  await p.click('#previous');
  await p.selectOption('#device', 'Phone');
  assert.equal(await p.locator('.item').count(), 1);
  await p.click('[data-f=ux]');
  assert.match(await p.innerText('#detail'), /No matching/);
  await p.selectOption('#device', 'Desktop');
  await p.click('.actions .primary');
  assert.match(await p.inputValue('textarea'), /Review this observation/);
  await p.keyboard.press('Escape');
  await p.click('#summary');
  assert.match(await p.inputValue('textarea'), /No fixture/);
});

test('archived report retains local screenshots and uses the real saved ID for the handoff', async (t) => {
  const dir = fixture();
  finish(dir);
  unlinkSync(file(dir, 'shots/x/one.png'));
  const p = await open(t, dir, 'runs/1/report.html', 'dark');
  assert.equal(await p.locator('body.dark').count(), 1);
  await p.click('#theme');
  assert.equal(await p.locator('body.dark').count(), 0);
  await p.click('figure button');
  assert.equal(await p.locator('dialog img').evaluate((img) => img.naturalWidth), 1);
  await p.keyboard.press('Escape');
  await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await p.click('.actions .primary');
  assert.match(await p.inputValue('textarea'), /Notes revert.*New notes.*Old notes/s);
  assert.match(await p.innerText('dialog button.primary'), /selected/);
  await p.keyboard.press('Escape');
  await p.click('.actions .outline');
  assert.match(await p.inputValue('textarea'), /uxmate recheck issue-1/);
  assert.equal(readState(dir, 'memory').issues[0].title, 'Notes revert');
});

test('hostile text, absent screenshots and symlinks cannot load outside evidence', async (t) => {
  const dir = fixture();
  const f = readState(dir, 'findings/raw');
  writeFileSync(file(dir, 'hidden.png'), PNG);
  symlinkSync(file(dir, 'hidden.png'), file(dir, 'shots/link.png'));
  f.evidence.push('shots/link.png', 'shots/../hidden.png', 'https://example.org/image.png');
  writeState(dir, 'findings/raw', f);
  report(dir);
  assert.ok(!readFileSync(file(dir), 'utf8').includes(payload));
  const p = await open(t, dir);
  await p.locator('.item').last().click();
  assert.equal(await p.innerText('#detail h2'), payload);
  assert.equal(await p.locator('#detail img').count(), 0);
  assert.match(await p.innerText('#detail'), /Missing|missing/);
  assert.equal(await p.evaluate(() => window.injected), undefined);
  assert.equal(await p.locator('#detail').getByText('Copy fix request').count(), 0);
});

test('partial rechecks and completed fixes stay visible with no new findings', async (t) => {
  const dir = fixture();
  finish(dir);
  approve(dir);
  const [job] = assign(dir, 'issue-1');
  writeState(dir, 'results/' + job.id, {
    assignmentId: job.id,
    by: 'third',
    outcome: 'passed',
    notes: 'Edit persisted on reopen',
  });
  report(dir);
  const p = await open(t, dir);
  assert.match(await p.innerText('main'), /Partial coverage: issue-1 only/);
  assert.match(await p.innerText('#history'), /Edit persisted on reopen/);
  assert.equal(await p.isVisible('.warn'), false);
  assert.equal(await p.locator('.actions').count(), 0);
});

test('zero assignments do not imply success', async (t) => {
  const dir = projectWith([flow('a')]);
  writeState(dir, 'assignments', { assignments: [] });
  report(dir);
  const p = await open(t, dir);
  assert.match(await p.innerText('#detail'), /No checks assigned/);
  assert.doesNotMatch(await p.innerText('main'), /NaN|Infinity/);
});

test('long labels and evidence fit phone, tablet and desktop without horizontal scrolling', async (t) => {
  const dir = fixture();
  const f = readState(dir, 'findings/lost');
  f.title = 'A'.repeat(140);
  writeState(dir, 'findings/lost', f);
  report(dir);
  const p = await open(t, dir);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 820 });
    assert.deepEqual(
      await p.evaluate(() =>
        [...document.querySelectorAll('html,.card,.item,.stats,.tabs')]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.className),
      ),
      [],
      'width ' + width,
    );
  }
});

test('keyboard users can inspect evidence, dismiss it and return to the selected item on mobile', async (t) => {
  const p = await open(t, fixture());
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator('.item').first().focus();
  await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'detail');
  await p.focus('figure button');
  await p.keyboard.press('Enter');
  assert.ok(await p.isVisible('dialog'));
  await p.keyboard.press('Escape');
  assert.ok(await p.locator('figure button').evaluate((el) => el === document.activeElement));
  await p.click('.back');
  assert.equal(await p.locator('.item:focus').getAttribute('aria-pressed'), 'true');
});

test('a finding observed on both devices counts once and remains visible under either filter', async (t) => {
  const dir = fixture();
  const f = readState(dir, 'findings/lost');
  writeState(dir, 'findings/lost', { ...f, device: 'Both' });
  report(dir);
  const p = await open(t, dir);
  for (const device of ['Desktop', 'Phone']) {
    await p.selectOption('#device', device);
    assert.equal(await p.locator('.item').filter({ hasText: 'Notes revert' }).count(), 1);
    assert.equal(await p.innerText('[data-f=bug]'), 'Bugs 1');
  }
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.copied = value;
        },
      },
    }),
  );
  await p.click('.actions .primary');
  assert.match(await p.evaluate(() => window.copied), /Notes revert.*Both.*New notes/s);
  await p.keyboard.press('Escape');
  await p.click('.actions .outline');
  assert.doesNotMatch(await p.inputValue('textarea'), /uxmate recheck lost/);
});

test('a repeat audit shows known bugs, new UX issues, ignored issues and preserved IDs', async (t) => {
  const dir = fixture();
  finish(dir);
  const m = readState(dir, 'memory');
  m.issues[1].status = 'ignored';
  m.issues[1].reason = 'Accepted tradeoff';
  writeState(dir, 'memory', m);
  approve(dir);
  assign(dir);
  const [bug, ux] = m.issues;
  const finding = {
    id: 'repeated',
    assignmentId: 'a--happy',
    issueId: bug.id,
    severity: 'high',
    title: bug.title,
    kind: 'bug',
    steps: bug.steps,
    expected: bug.expected,
    actual: bug.actual,
    evidence: ['Still present today'],
    foundBy: 'qa',
    reproduction: { reproduced: true, by: 'other', notes: 'Observed again' },
  };
  writeState(dir, 'findings/repeated', finding);
  writeState(dir, 'findings/ignored', { ...finding, id: 'ignored', kind: 'ux', issueId: ux.id });
  writeState(dir, 'findings/new', {
    ...finding,
    id: 'new',
    issueId: undefined,
    kind: 'ux',
    title: 'Unclear label',
  });
  finish(dir);
  const p = await open(t, dir, 'runs/2/report.html');
  assert.match(await p.innerText('#detail'), /issue-1.*Still there.*Still present today/s);
  assert.match(await p.innerText('#history'), /Accepted tradeoff/);
  await p.click('[data-f=ux]');
  assert.match(await p.innerText('#detail'), /issue-3.*Unclear label/s);
});

test('blocker dialogs, history, and detail fields render reported markup as literal text', async (t) => {
  const dir = fixture();
  finish(dir);
  approve(dir);
  assign(dir);
  writeState(dir, 'results/issue-1--recheck', {
    assignmentId: 'issue-1--recheck',
    by: 'checker',
    outcome: 'passed',
    notes: payload,
  });
  writeState(dir, 'results/a--ux', {
    assignmentId: 'a--ux',
    by: 'checker',
    outcome: 'blocked',
    notes: payload,
  });
  writeState(dir, 'findings/text', {
    id: 'text',
    assignmentId: 'a--ux',
    kind: 'ux',
    title: payload,
    steps: [payload],
    expected: payload,
    actual: payload,
    severity: 'low',
    evidence: [payload],
    foundBy: 'tester',
  });
  report(dir);
  const p = await open(t, dir);
  await p.click('#blocked');
  for (const selector of ['#history', '#warning', '#content', '#list', '#detail']) {
    assert.ok((await p.textContent(selector)).includes(payload), selector);
    assert.equal(await p.locator(selector + ' :is(script,img)').count(), 0);
  }
  assert.equal(await p.evaluate(() => window.injected), undefined);
});

test('the report always opens on the whole workflow board, with findings beside it', async (t) => {
  const dir = projectWith([
    flow('a', {
      steps: [
        { id: 'one', label: 'Open it', screenshot: 'shots/x/one.png', friction: [{ problem: payload, why: 'Slow', severity: 'high' }], next: [] },
      ],
    }),
  ]);
  report(dir); // before any approval, so nothing has been tested
  const p = await open(t, dir, undefined, 'light', null);
  const board = p.frameLocator('#board');
  await board.locator('html[data-ready]').waitFor();
  assert.equal(await p.locator('main').isVisible(), false);
  assert.match(await board.locator('body').innerText(), /Flow a/);
  assert.equal(await p.evaluate(() => window.injected || document.querySelector('#board').contentWindow.injected), undefined);
  const size = await p.locator('#board').evaluate(async (f) => {
    const img = new Image();
    img.src = Object.values(JSON.parse(f.contentDocument.querySelector('#copy').textContent).shots)[0];
    await img.decode();
    return img.naturalWidth;
  });
  assert.equal(size, 1);
  // This copy cannot send anything, so it ends on a button that copies.
  await board.getByRole('button', { name: 'Start with Flow a' }).click();
  await board.getByRole('button', { name: 'Not quite' }).click();
  await board.getByRole('button', { name: /The steps are wrong/ }).click();
  await board.getByLabel('What the user wants').fill('Buy a plan');
  await board.getByRole('button', { name: 'Done' }).click();
  await board.getByRole('button', { name: 'Yes, next' }).click();
  await p.evaluate(() => { document.querySelector('#board').contentWindow.navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await board.getByRole('button', { name: 'Copy for your agent' }).click();
  await p.waitForFunction(() => window.copied);
  assert.match(await p.evaluate(() => window.copied), /What the user wants — Buy a plan/);
  assert.equal(await board.getByRole('button', { name: /^Send/ }).count(), 0);
  await p.click('[data-view=results]');
  assert.match(await p.innerText('main'), /Nothing has been tested yet/);

  // The same after every workflow is judged and tested, and in the archived copy.
  const done = fixture();
  finish(done);
  const later = await open(t, done, 'runs/1/report.html', 'light', null);
  await later.frameLocator('#board').locator('html[data-ready]').waitFor();
  assert.equal(await later.locator('main').isVisible(), false);
  // Its review is over, so nothing asks to finish one. The board itself stays, and so does the way to copy it.
  const old = later.frameLocator('#board');
  for (const at of ['home', 'workflow', 'list']) {
    if (at === 'workflow') await old.locator('#labels .place').getByText('Flow a').click();
    if (at === 'list') await old.locator('body').press('l');
    for (const name of [/^Yes/, /^Fix it/, 'Add a workflow', 'See what you are sending']) assert.equal(await old.getByRole('button', { name }).count(), 0, `${name}, ${at}`);
    if (at !== 'list') await old.getByRole('button', { name: 'Copy review' }).waitFor();
    if (at !== 'list') for (const key of ['a', 'Enter']) { await old.locator('body').press(key); assert.equal(await old.locator('dialog[open]').count(), 0, key); }
  }
  await later.keyboard.press('Escape');
  await later.click('[data-view=results]');
  assert.match(await later.innerText('#detail'), /Notes revert/);
  await later.click('[data-view=workflows]');
  assert.equal(await later.locator('#board').isVisible(), true);
});

test('a copy of the board can hand back a review that leaves every workflow out', async (t) => {
  const dir = projectWith([flow('a')]);
  report(dir);
  const p = await open(t, dir, undefined, 'light', null), board = p.frameLocator('#board');
  await board.getByRole('button', { name: 'Start with Flow a' }).click();
  await board.getByRole('button', { name: 'Not quite' }).click();
  await board.getByRole('button', { name: /People don’t do this/ }).click();
  await board.getByRole('button', { name: 'See what to copy' }).click();
  await board.getByText('You left these workflows out').waitFor();
  await p.evaluate(() => { document.querySelector('#board').contentWindow.navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await board.getByRole('button', { name: 'Copy for your agent' }).click();
  await p.waitForFunction(() => /Record it as — not_real$/m.test(window.copied));
  await board.getByRole('button', { name: 'All workflows' }).click();
  await board.getByRole('heading', { name: '1 workflow ready to copy' }).waitFor();
  assert.equal(await board.getByRole('button', { name: 'Finish the review' }).count(), 0);
});

test('a copied review says how to record each answer', async (t) => {
  const dir = projectWith([flow('a', { steps: [step('one', [], { friction: [{ problem: 'Too slow', why: 'It waits', severity: 'high' }] })] }), flow('b')]);
  report(dir);
  const p = await open(t, dir, undefined, 'light', null), board = p.frameLocator('#board'), next = () => board.getByRole('button', { name: /^Yes/ }).click();
  await board.getByRole('button', { name: 'Start with Flow a' }).click(); await next(); await next();
  await p.evaluate(() => { document.querySelector('#board').contentWindow.navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await board.getByRole('button', { name: 'Copy for your agent' }).click(); await p.waitForFunction(() => window.copied);
  const text = await p.evaluate(() => window.copied);
  assert.match(text, /\(a\)\n {4}Checked\. The steps are right\n {4}Record it as — bad_ux --proposal keep_current\n {4}To test — 5 checks/); assert.match(text, /\(b\)\n.*\n {4}Record it as — right\n/);
  // A review that is over is only a record.
  const done = fixture(); finish(done); const old = await open(t, done, 'runs/1/report.html', 'light', null), was = old.frameLocator('#board'); await was.getByRole('button', { name: 'Copy review' }).waitFor();
  await old.evaluate(() => { document.querySelector('#board').contentWindow.navigator.clipboard.writeText = async text => { window.copied = text; }; }); await was.getByRole('button', { name: 'Copy review' }).click(); await old.waitForFunction(() => window.copied);
  const record = await old.evaluate(() => window.copied); assert.match(record, /Checked\. The steps are right/); assert.doesNotMatch(record, /Record it as|To test/);
});

test('a first round that nobody reviewed still asks for a review', async (t) => {
  const dir = projectWith([flow('a')]);
  approveFirstRound(dir);
  assign(dir);
  report(dir);
  const p = await open(t, dir, undefined, 'light', null);
  await p.frameLocator('#board').getByRole('button', { name: 'Start with Flow a' }).waitFor();
});

test('evidence opens large, and a phone picture shows in a phone of the right shape', async (t) => {
  const dir = fixture();
  const shoot = async (name, width, height, deviceScaleFactor) => {
    const p = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
    await p.screenshot({ path: file(dir, `shots/x/${name}.png`) });
    await p.close();
  };
  await shoot('wide', 1440, 900, 1);
  await shoot('phone', 402, 694, 2);
  writeState(dir, 'findings/lost', { ...readState(dir, 'findings/lost'), evidence: ['shots/x/wide.png', 'shots/x/phone.png'] });
  report(dir);
  const p = await open(t, dir);
  await p.setViewportSize({ width: 1550, height: 1000 });
  const frame = p.locator('figure .shot.phone');
  await frame.waitFor();
  const inner = await frame.evaluate((e) => e.clientWidth / e.clientHeight);
  assert.ok(Math.abs(inner - 402 / 874) < 0.01, `phone shape is ${inner}`);
  assert.match(await p.innerText('#detail'), /iPhone 18 Pro · 402 × 874/);
  await p.click('[aria-label="Enlarge evidence 1"]');
  const width = () => p.locator('.zoom-area img').evaluate((e) => e.getBoundingClientRect().width);
  const fit = await width();
  assert.ok(fit > 1200, `the picture is ${fit} px wide`);
  await p.getByRole('button', { name: 'Zoom in' }).click();
  assert.ok((await width()) > fit * 1.5);
  await p.keyboard.press('Escape');
  await p.click('#summary');
  assert.equal(await p.locator('dialog.picture').count(), 0);
});

test('a finding shows its phone picture on every phone the walk recorded, and so does the board', async (t) => {
  const dir = fixture();
  const sizes = { 'iphone-18-pro': [402, 694], 'iphone-18-pro-max': [440, 776], 'iphone-se': [375, 548] };
  const took = {};
  for (const [device, [width, height]] of Object.entries(sizes)) {
    const p = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    await p.screenshot({ path: file(dir, `shots/x/${device}.png`) });
    await p.close();
    took[device] = { device, screenshot: `shots/x/${device}.png` };
  }
  const { 'iphone-18-pro': phone, ...otherPhones } = took;
  const { workflows } = readState(dir, 'workflows');
  Object.assign(workflows[0].steps[0], { screenshot: 'shots/x/one.png', phone, otherPhones });
  writeState(dir, 'workflows', { workflows });
  writeState(dir, 'findings/lost', { ...readState(dir, 'findings/lost'), evidence: [phone.screenshot] });
  report(dir);
  const p = await open(t, dir);
  const names = ['iPhone 18 Pro', 'iPhone 18 Pro Max', 'iPhone SE'];
  const pick = p.locator('figure select');
  assert.deepEqual(await pick.locator('option').allTextContents(), names);
  for (const [label, text] of [['iPhone SE', '375 × 667'], ['iPhone 18 Pro Max', '440 × 956']]) {
    await pick.selectOption({ label });
    await p.locator('figcaption', { hasText: text }).waitFor();
  }
  await p.click('[data-view=workflows]');
  const board = p.frameLocator('#board');
  await board.locator('html[data-ready]').waitFor();
  await board.getByRole('button', { name: 'Phone', exact: true }).click();
  const phones = board.getByRole('group', { name: 'Phone size' }).getByRole('button');
  assert.deepEqual(await phones.evaluateAll((all) => all.map((b) => b.querySelector('span').firstChild.data)), names);
  await phones.last().click();
  await board.getByRole('button', { name: 'Phone, iPhone SE' }).waitFor();
});

test('an iPhone audit names the simulator it used, and its requests say how to test a new build', async (t) => {
  const dir = fixture(), config = readState(dir, 'config');
  delete config.baseUrl;
  writeState(dir, 'config', { ...config, platform: 'ios', ios: { bundleId: 'example.tidy', appPath: 'Tidy.app', device: 'iPhone 17', testBackendConfirmed: true } });
  const page = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3 });
  await page.screenshot({ path: file(dir, 'shots/x/one.png') });
  await page.close();
  report(dir);
  const p = await open(t, dir);
  await p.locator('figure .shot.phone').waitFor();
  assert.match(await p.innerText('#detail'), /iPhone 17 · 402 × 874/);
  for (const button of ['Copy fix request', 'Prepare verification']) {
    await p.locator('#detail').getByText(button).click();
    assert.match(await p.locator('dialog textarea').inputValue(), /Rebuild the simulator app.*uxmate confirm-backend.*uxmate walk a --approve-actions/);
    await p.keyboard.press('Escape');
  }
  finish(dir);
  assert.match(handoff(dir, 'issue-1'), /Rebuild the simulator app.*uxmate walk a --approve-actions/);
});

test('a fix request carries where the code is, a verification request does not, and long lines wrap', async (t) => {
  const dir = fixture(), long = `const total = ${'deal.value + '.repeat(20)}0;`, id = 'lost';
  writeFileSync(join(dir, 'deals.js'), `${long}\n`);
  writeState(dir, `findings/${id}`, { ...readState(dir, `findings/${id}`), code: { file: 'deals.js', snippet: long, why: 'It adds text', sure: true } });
  report(dir);
  const p = await open(t, dir), detail = p.locator('#detail'), title = readState(dir, `findings/${id}`).title;
  await p.locator('#list').getByText(title).first().click();
  await detail.getByText('Show code').click();
  assert.ok(await detail.locator('.code pre').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'nothing is cut off');
  await detail.getByText('Copy fix request').click();
  assert.match(await p.locator('dialog textarea').inputValue(), /"code": \{\s+"file": "deals\.js",\s+"line": 1,/);
  await p.keyboard.press('Escape');
  await detail.getByText('Prepare verification').click();
  assert.doesNotMatch(await p.locator('dialog textarea').inputValue(), /deals\.js/);
});

test('the worst bug comes first, also when it is an old one that came back', async (t) => {
  const dir = fixture();
  finish(dir);
  const m = readState(dir, 'memory'), { id, ...lost } = m.issues[0];
  m.issues.push({ ...lost, id: 'issue-9', title: 'Data is gone', severity: 'critical', status: 'fixed' });
  writeState(dir, 'memory', m);
  approve(dir);
  assign(dir);
  const bug = { id: 'back', assignmentId: 'a--happy', issueId: 'issue-9', kind: 'bug', title: 'Data is gone', severity: 'critical', steps: ['Save'], expected: 'Data', actual: 'Nothing', evidence: ['Seen'], foundBy: 'qa', reproduction: { reproduced: true, by: 'other', notes: 'Seen again' } };
  writeState(dir, 'findings/back', bug);
  writeState(dir, 'findings/known', { ...bug, id: 'known', issueId: id, title: lost.title, severity: 'high' });
  writeState(dir, 'findings/new', { ...bug, id: 'new', issueId: undefined, title: 'Odd label', severity: 'medium' });
  writeState(dir, 'findings/idea', { ...bug, id: 'idea', issueId: undefined, kind: 'ux', title: 'Shorter form', severity: 'critical' });
  writeState(dir, 'findings/maybe', { ...bug, id: 'maybe', issueId: undefined, title: 'Perhaps', reproduction: undefined });
  const { known } = report(dir);
  assert.deepEqual(known.map((i) => i.title), ['Data is gone', lost.title]);
  const p = await open(t, dir);
  assert.deepEqual(await p.locator('#list .item strong').allInnerTexts(), ['Data is gone', lost.title, 'Odd label', 'Shorter form', 'Perhaps']);
});

test('a copy of the board never says the agent brings something back to it', async (t) => {
  const dir = projectWith([flow('a'), flow('b')]);
  report(dir);
  const p = await open(t, dir, undefined, 'light', null), board = p.frameLocator('#board'), dock = board.locator('#dock');
  await board.getByRole('button', { name: 'Start with Flow a' }).click();
  await board.getByRole('button', { name: /^Yes/ }).click();
  await p.keyboard.press('e');
  await board.getByRole('textbox', { name: 'Step 1', exact: true }).fill('Open another page');
  await p.keyboard.press('Escape');
  await dock.getByRole('heading', { name: 'You changed the steps' }).waitFor();
  assert.match(await dock.innerText(), /After you paste the review, your agent records them again and asks you to check them\./);
  await board.getByRole('button', { name: 'See what to copy' }).click();
  const sheet = await board.locator('.sheet-of').innerText();
  assert.match(sheet, /it fixes and tests\. Pasting/);
  assert.doesNotMatch(sheet, /back to you|this page|back here/);
});
