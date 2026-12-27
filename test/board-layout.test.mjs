import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { loadLine } from '../skills/uxmate/scripts/lib/line.mjs';
import { startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { acceptDesign, designData } from '../skills/uxmate/scripts/lib/designing.mjs';
import { allDone, designFor, driftedIn, flow, step, projectWith } from './helpers.mjs';
import { collisions } from './collisions.mjs';

let browser;
before(async () => { browser = await launchBrowser(process.cwd()); });
after(() => browser.close());

function png(w, h) {
  const part = (type, data) => { const len = Buffer.alloc(4), sum = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.from({ length: (w + 1) * h }, (_, i) => i % (w + 1) ? 225 : 0))), part('IEND', Buffer.alloc(0))]);
}
const severities = ['low', 'medium', 'high', 'critical'];
const problems = (n, long) => Array.from({ length: n }, (_, i) => ({ problem: long ? `Problem ${i + 1} has an unusually long name that keeps going well past what anyone would call short` : `Problem ${i + 1}`, why: long ? 'It slows people down every single time they come here, and most of them never find out why. '.repeat(3) : 'It slows people down', severity: severities[i % 4], evidence: 'Seen in src/some/deeply/nested/folder/with-a-long-file-name.mjs:1234', box: i % 3 === 2 ? undefined : [.3, .3 + i * .012, .5, .05] }));
const chain = (n, more = () => ({})) => Array.from({ length: n }, (_, i) => step(`s${i}`, i < n - 1 ? [[`s${i + 1}`, 'clicks the button that says Continue to the next page']] : [], more(i)));
const seen = { screenshot: 'shots/x/one.png' };
/** Everything that has broken a layout before, or could. */
function nasty() {
  const proposal = { rationale: 'One page is enough, because only a single field is ever needed and everything else has a sensible default. '.repeat(2).trim(), tradeoffs: ['There is no separate review page for people who want to check their work', 'Notes are easier to overlook'], steps: chain(3, i => ({ wireframe: { title: `Sketch ${i}`, elements: [{ type: 'input', label: 'Title' }, { type: 'button', label: 'Create' }] } })) };
  const branchy = [step('a', [['b', 'goes on'], ['x', 'looks around for a much faster way to do the same thing'], ['y', 'gives up']], { ...seen, friction: problems(1) }), step('b', [['c', 'x'], ['z', 'tries the other button']], seen), step('c', [['a', 'starts again from the very beginning']], { ...seen, friction: problems(2, true) }),
    step('x', [['x2', 'reads it'], ['x3', 'a side path of a side path']], { ...seen, friction: problems(2) }), step('x2', [], seen), step('x3', [], seen), step('y', [], { missed: 'Not performed. It could delete, buy, or sign out, and that is turned off for this run.' }), step('z', [], seen)];
  return [flow('short', { title: 'Sign in', steps: chain(2, () => seen), proposal }),
    flow('long', { title: 'Compare two suppliers, agree on a price, and send the contract to everyone who has to sign it', goal: 'Get a signed contract back from everybody without having to chase any of them by email', steps: chain(14, i => ({ ...seen, label: i % 2 ? `Step ${i} with a label that is far longer than seven words ever should be` : `Step ${i}`, friction: problems(i % 3, i % 2 === 0) })), proposal }),
    flow('crowded', { title: 'Datenschutzeinstellungen', steps: chain(3, i => ({ ...seen, label: 'Benachrichtigungseinstellungen öffnen', friction: i === 1 ? problems(5, true) : [] })) }),
    flow('branchy', { title: 'Find a thing', steps: branchy, proposal }), flow('one', { title: 'Look', steps: chain(1, () => ({ ...seen, friction: problems(1) })) }), flow('bare', { steps: chain(5) })];
}
// The same workflows with phone pictures, one step that fails there, and comments that belong to one size only.
const onPhone = w => ({ ...w, steps: w.steps.map((s, i) => ({ ...s, phone: i === 1 ? { missed: 'Could not be performed. No visible link named "Settings" on http://localhost:3000/a/long/address' } : { screenshot: 'shots/x/phone.png', ...(i % 3 ? {} : { wide: 745 }) }, ...(i % 4 ? {} : { phoneFirst: [{ type: 'click', role: 'button', name: 'Menu' }] }),
  otherPhones: { 'iphone-18-pro-max': { screenshot: 'shots/x/phone.png' }, 'iphone-se': { screenshot: 'shots/x/se.png', ...(i % 2 ? {} : { wide: 745 }) } },
  friction: s.friction.map((f, k) => ({ ...f, ...(k % 3 === 1 ? { only: 'phone' } : {}), ...(f.box ? { phoneBox: [.1, .4, .9, .1] } : {}) })) })) });
const explored = dir => writeState(dir, 'exploration', { pages: Array.from({ length: 17 }, (_, i) => ({ url: `http://x.test/${'abcdefghijklmnopq'[i]}`, title: i % 4 ? `Screen ${i}` : `A screen with quite a long name, number ${i}`, screenshot: 'shots/x/one.png', controls: [], links: i ? [] : 'bcdefghij'.split('').map(l => ({ url: `http://x.test/${l}`, text: '' })), consoleErrors: [], failedRequests: [] })), skipped: [], limitHit: true, marks: [{ itemId: 'admin', status: 'blocked', reason: 'Needs an admin account, and nobody provided one for this run' }] });

async function open(t, workflows, { width, height, shape = [512, 350], motion = false, map = true, phone = false, font } = {}) {
  if (phone) workflows = workflows.map(onPhone);
  const dir = projectWith(workflows); if (map) { explored(dir); writeState(dir, 'inventory', { items: [{ id: 'admin', kind: 'role', name: 'Administrator of the whole workspace', source: 'a:1' }] }); }
  writeFileSync(join(dir, '.uxmate', 'shots', 'x', 'one.png'), png(...shape));
  writeFileSync(join(dir, '.uxmate', 'shots', 'x', 'phone.png'), png(402, 694));
  writeFileSync(join(dir, '.uxmate', 'shots', 'x', 'se.png'), png(375, 548));
  const review = await startReview(dir), page = await browser.newPage({ viewport: { width, height }, reducedMotion: motion ? 'no-preference' : 'reduce' }), errors = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  t.after(async () => { await page.close(); await review.close(); });
  if (font) await page.route(u => u.pathname === '/', async route => { const r = await route.fetch(); await route.fulfill({ response: r, body: (await r.text()).replace('</head>', `<style>body, kbd { font-family: ${font} !important; }</style></head>`) }); });
  await page.goto(review.url); await page.locator('html[data-ready]').waitFor();
  return { page, errors, dir };
}
const calm = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
/** Opening a problem that only a phone has shows the board at phone size, once its pictures are in. */
const sized = async page => { await calm(page); await page.locator('html:not([data-busy])').waitFor(); await calm(page); };
const clickNth = (page, css, n) => page.evaluate(([css, n]) => [...document.querySelectorAll(css)].filter(e => getComputedStyle(e).display !== 'none' && !e.inert)[n].click(), [css, n]);
const phoneSize = async (page, name) => { await page.locator('#top').getByRole('button', { name: /^Phone/ }).click(); await page.getByRole('group', { name: 'Phone size' }).getByRole('button', { name }).click(); await page.locator('html[data-device=phone]').waitFor(); await sized(page); };
const openDesign = async page => { await page.keyboard.press('h'); await page.waitForFunction(() => { const more = document.querySelector('[data-k=more]'); more.click(); const has = document.body.innerText.includes('Colors, text and components'); if (!has) more.click(); return has; }, null, { polling: 300 }); await page.getByRole('button', { name: /^Design system/ }).click(); await page.locator('#page .system').waitFor(); };
const count = (page, css) => page.evaluate(css => [...document.querySelectorAll(css)].filter(e => getComputedStyle(e).display !== 'none' && !e.inert).length, css);
async function sweep(page, label, dir) {
  const found = [], look = async where => { await calm(page); found.push(...(await page.evaluate(collisions)).filter(f => where !== 'the better way' || !/top bar covers/.test(f)).map(f => `${label} ${where}: ${f}`)); };
  await look('all workflows');
  const trays = await count(page, '.place');
  for (let i = 0; i < trays; i++) {
    await page.keyboard.press('h'); await calm(page); await clickNth(page, '.place', i); await look(`workflow ${i + 1}`);
    for (let s = 0, n = await count(page, '.hit'); s < n; s++) { await clickNth(page, '.hit', s); await look(`workflow ${i + 1}, screen ${s + 1}`); await clickNth(page, '.hit', s); await calm(page); }
    for (let m = 0, n = Math.min(3, await count(page, '#panel .problem:not(.idea) .what')); m < n; m++) { await clickNth(page, '#panel .problem:not(.idea) .what', m); await sized(page); await look(`workflow ${i + 1}, problem ${m + 1}`); }
    // Showing the better way can scroll the route up under the top bar.
    if (await count(page, '#panel [data-k=better]')) { await clickNth(page, '#panel [data-k=better]', 0); await look('the better way'); }
    await page.keyboard.press('Escape'); await sized(page); await page.keyboard.press('x'); await look(`workflow ${i + 1}, left out`); await page.keyboard.press('z');
  }
  await page.keyboard.press('h'); await calm(page); await clickNth(page, '.place', 0); await calm(page); await page.keyboard.press('y'); await look('after saving one');
  await page.keyboard.press('h'); await look('one saved'); await page.locator('#dock').getByRole('button', { name: 'Send it' }).click(); await look('what is sent');
  await page.keyboard.press('Escape'); await page.keyboard.press('z'); await page.keyboard.press('m'); await look('all screens');
  designFor(dir, true); await openDesign(page); await look('the design system');
  for (let y = 0; await page.evaluate(() => { const p = document.querySelector('#page'), was = p.scrollTop; p.scrollTop += p.clientHeight / 2; return p.scrollTop > was; }); y++) await look(`the design system, scrolled ${y + 1}`);
  await page.locator('#dock').getByRole('button', { name: 'Yes, create it' }).click(); await page.locator('#dock').getByRole('heading', { name: /writing it|in line/ }).waitFor();
  const answer = state => writeState(dir, 'design-answer', { ...readState(dir, 'design-answer'), state });
  answer('working'); await page.locator('#dock').getByRole('heading', { name: /writing it/ }).waitFor(); await look('the design system, being written');
  answer('waiting'); await page.locator('#dock').getByRole('button', { name: 'Take it back' }).waitFor(); await look('the design system, sent');
  rmSync(join(dir, '.uxmate', 'design-answer.json'));
  // One workflow is being worked on, one waits, and two came back, with something fixed and something not.
  const item = (id, state, more = {}) => ({ id, sentAt: new Date().toISOString(), state, test: true, steps: [], notes: '', fixes: [], skipped: [], ...more });
  const problem = 'Problem 1 has an unusually long name that keeps going well past what anyone would call short', back = { back: true, assigned: true, fixed: [problem, 'Problem 2'], left: [problem], note: 'The list comes from another service, which this project cannot change. '.repeat(2).trim() };
  writeState(dir, 'line', { ...loadLine(dir), items: [item('short', 'done', back), item('long', 'working', { fixes: [{ stepId: 's1', problem }] }), item('crowded', 'waiting'), item('one', 'done', { ...back, left: [], note: undefined })] });
  // Testing found bugs and ideas on the one that came back, some without a picture and some on a phone.
  const tested = (id, kind, title, more = {}) => writeState(dir, `findings/short--ux--${id}`, { id: `short--ux--${id}`, assignmentId: 'short--ux', kind, title, severity: 'high', steps: ['Look'], expected: 'Something else, said in quite a few words so that it wraps', actual: 'It goes wrong in a way that takes a whole sentence to explain', evidence: ['shots/x/one.png'], foundBy: 't1', ...(kind === 'bug' ? { reproduction: { by: 't2', reproduced: true, notes: 'again' } } : {}), ...more });
  writeState(dir, 'assignments', { assignments: [{ id: 'short--ux', workflowId: 'short', lens: 'ux' }] }); writeState(dir, 'results/short--ux', { assignmentId: 'short--ux', by: 't1', outcome: 'issues', notes: '' });
  tested('a', 'bug', 'A negative value is accepted and saved without any message at all'); tested('b', 'bug', 'The button hides behind the keyboard', { device: 'Phone', evidence: ['shots/x/phone.png'] }); tested('c', 'ux', 'Benachrichtigungseinstellungen sind schwer zu finden'); tested('d', 'ux', 'No picture here', { evidence: ['Seen'] });
  await page.keyboard.press('h'); await page.locator('#dock').getByRole('heading', { name: /while your agent works/ }).waitFor(); await look('while the agent works');
  await page.keyboard.press('h');
  for (let i = 0; i < 5; i++) { await page.keyboard.press('n'); if (i !== 3) await look(`workflow ${i + 1}, once sent`); }
  await page.keyboard.press('h'); await page.locator('#dock').getByRole('button', { name: 'See the 2 ideas' }).click(); await look('the ideas');
  await page.locator('#page').getByRole('button', { name: /^See the screen: Bena/ }).click(); await sized(page); await look('an idea on its screen');
  await page.locator('#panel').getByRole('button', { name: /^Problems/ }).click(); await page.locator('#panel').getByRole('button', { name: /^A negative/ }).click(); await sized(page); await look('a bug that testing found');
  writeState(dir, 'line', { ...loadLine(dir), items: [] }); await page.keyboard.press('h'); await page.locator('#dock').getByRole('heading', { name: /^Check 6 workflows/ }).waitFor();
  return found;
}

for (const [width, height, shape] of [[390, 844], [567, 941], [760, 900], [820, 1180, [390, 844]], [1040, 941], [1280, 640], [1440, 900, [390, 844]], [1920, 1080]]) {
  test(`nothing covers, crosses, or cuts off anything else at ${width} by ${height}${shape ? ', with phone screenshots' : ''}`, async t => {
    const { page, errors, dir } = await open(t, nasty(), { width, height, shape });
    assert.deepEqual(await sweep(page, `${width}x${height}`, dir), []);
    assert.deepEqual(errors, []);
  });
}

test('nothing covers the offer of a design system, or anything that follows it', async t => {
  for (const [width, height] of [[360, 640], [390, 844], [760, 900], [1040, 700], [1440, 900]]) {
    const { page, errors, dir } = await open(t, [flow('a', { steps: [step('one', [], seen)] })], { width, height }), found = [];
    const look = async where => { await calm(page); found.push(...(await page.evaluate(collisions)).map(f => `${width} ${where}: ${f}`)); }, bar = page.locator('#dock'), at = name => bar.getByRole('heading', { name }).waitFor();
    driftedIn(dir); allDone(dir);
    await at('Want a design system?'); await look('the offer');
    await bar.getByRole('button', { name: 'Take a look' }).click(); await at(/^Should your agent/); await look('before there is one');
    await bar.getByRole('button', { name: 'Yes, show me one' }).click(); await at(/putting your design/); await look('being made');
    await page.keyboard.press('h'); await bar.getByRole('button', { name: 'Finish without it' }).waitFor(); await look('being made, all workflows');
    designFor(dir, true); await at(/ready to look at/); await look('ready');
    // Written into the project, then used on the screens.
    const design = designData(dir); acceptDesign(dir, { hash: design.hash }); writeState(dir, 'design-answer', { ...readState(dir, 'design-answer'), state: 'done' });
    await at('Use it on your screens?'); await look('written');
    const pics = { desktop: 'shots/x/one.png', phone: 'shots/x/phone.png' }, ideas = ['Benachrichtigungseinstellungen für alle Arbeitsbereiche', 'A calmer background', 'Use the whole window'].map((title, i) => ({ id: `i${i}`, title, why: 'The dark menu is the heaviest thing on every screen, though it is only the way around the app.', css: 'a{}', url: 'http://localhost/', before: pics, after: pics, changed: { desktop: 0.1, phone: i === 2 ? 0 : 0.1 }, screens: 3 }));
    mkdirSync(join(dir, '.uxmate/shots/x'), { recursive: true }); writeFileSync(join(dir, '.uxmate/shots/x/one.png'), ''); writeState(dir, 'design-drawn', { of: designData(dir).sent.sentAt, at: '2999-01-01', screens: 3, ideas }); await at('Your agent has 3 ideas for a better look'); await look('ideas, all workflows'); await bar.getByRole('button', { name: 'Take a look' }).click(); await at('Which ideas do you like?'); await look('ideas'); await page.getByRole('button', { name: 'Take it' }).first().click(); await look('one idea taken');
    for (let y = 0; y < 6; y++) { await page.evaluate(() => { const p = document.querySelector('#page'); p.scrollTop += p.clientHeight / 2; }); await look(`ideas, scrolled ${y + 1}`); }
    await bar.getByRole('button', { name: 'Use it with 1 idea' }).click(); await at('Sent. It is in line'); await look('used, in line');
    const shots = { desktop: 'shots/x/one.png', phone: 'shots/x/phone.png' }, use = more => writeState(dir, 'design-use', { ...readState(dir, 'design-use'), ...more });
    use({ state: 'working' }); await at(/is changing your screens/); await look('being used');
    use({ state: 'ready', note: 'The tag stays as small as it is, because the longer names would not fit in one line. '.repeat(2).trim(), missing: ['http://localhost/a/very/long/address/that/never/opened/again'], screens: ['Benachrichtigungseinstellungen für alle Arbeitsbereiche', 'Home', 'Home'].map((title, i) => ({ url: `http://localhost/${'long-part/'.repeat(8)}${i}`, title, before: shots, after: shots, changed: { desktop: 0.1, phone: 0.1 } })) });
    await at(/still look right/); await look('before and after'); await page.getByRole('button', { name: /^Something’s off/ }).first().click(); await page.keyboard.type('Too pale'); await look('with a note');
    for (let y = 0; await page.evaluate(() => { const p = document.querySelector('#page'), was = p.scrollTop; p.scrollTop += p.clientHeight / 2; return p.scrollTop > was; }); y++) await look(`before and after, scrolled ${y + 1}`);
    await page.locator('.whole').first().click(); await look('one picture large'); await page.keyboard.press('Escape');
    await page.keyboard.press('h'); await at('Your screens are ready to look at'); await look('before and after, all workflows'); use({ state: 'done' }); await bar.getByRole('heading', { name: /ready to look at/ }).waitFor({ state: 'detached' }); await look('used');
    assert.deepEqual(found, []); assert.deepEqual(errors, []);
  }
});

test('dragging the window to a new size gives the same board as opening it at that size', async t => {
  const where = page => page.evaluate(() => [...document.querySelectorAll('#labels .hit, #labels .foot, #labels .branch')].filter(e => e.style.display !== 'none').map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)]; }));
  for (const [from, to] of [[567, 1240], [1240, 567]]) {
    const dragged = (await open(t, nasty(), { width: from, height: 941 })).page, fresh = (await open(t, nasty(), { width: to, height: 941 })).page;
    for (const page of [dragged, fresh]) { await clickNth(page, '.place', 3); await calm(page); }
    for (let w = from; w !== to; w += Math.sign(to - from) * Math.min(9, Math.abs(to - w))) await dragged.setViewportSize({ width: w, height: 941 });
    await dragged.setViewportSize({ width: to, height: 941 }); await calm(dragged); await dragged.waitForTimeout(100);
    assert.deepEqual(await where(dragged), await where(fresh), `${from} to ${to}`);
    assert.deepEqual(await dragged.evaluate(collisions), []);
  }
});

test('each circle opens its own problem in the list, and leaves the screen uncovered', async t => {
  const { page } = await open(t, [flow('w', { steps: [step('one', [['two', 'x']], { ...seen, friction: [{ problem: 'No label', why: 'Nobody knows what it is for', severity: 'high', box: [.3, .3, .4, .1] }, { problem: 'Too small', why: 'Thumbs miss it', severity: 'medium', box: [.3, .5, .4, .1] }] }), step('two', [], seen)] })], { width: 1040, height: 941, map: false });
  await page.locator('.place').click();
  const list = page.getByRole('complementary', { name: 'What to decide' });
  await list.getByRole('heading', { name: '2 things to decide' }).waitFor();
  await page.locator('[data-pin=one]').nth(1).click();
  await list.getByText('Thumbs miss it').waitFor();
  assert.equal(await list.getByText('Nobody knows what it is for').count(), 0, 'only the one that was opened');
  await page.locator('[data-pin=one]').first().click();
  await list.getByText('Nobody knows what it is for').waitFor();
  assert.equal(await list.getByText('Thumbs miss it').count(), 0);
  await list.getByRole('button', { name: /^No label/, expanded: true }).waitFor();
  const [box, screen] = [await page.locator('#panel').boundingBox(), await page.locator('[data-step=one]').boundingBox()];
  assert.ok(box.x >= screen.x + screen.width, 'beside the screen');
  assert.deepEqual(await page.evaluate(collisions), []);
});

test('the button of a note shows once you type, and the words survive a reload', async t => {
  const { page } = await open(t, [flow('w')], { width: 1040, height: 941, map: false });
  await page.locator('.place').click();
  const field = page.getByRole('textbox', { name: 'Anything else about “Flow w”?' }), button = page.locator('#panel').getByRole('button', { name: 'Save' });
  assert.equal(await button.isVisible(), false, 'there is nothing to save yet');
  await field.pressSequentially('dfsdgf'); await button.waitFor();
  await page.reload(); await page.locator('html[data-ready]').waitFor(); await page.locator('.place').click();
  assert.equal(await field.inputValue(), 'dfsdgf');
  await button.click();
  await page.getByRole('button', { name: 'dfsdgf' }).getByRole('img', { name: 'Saved' }).waitFor();
  assert.equal(await field.count(), 0);
  await page.getByRole('button', { name: 'dfsdgf' }).click();
  assert.equal(await field.inputValue(), 'dfsdgf', 'selecting a saved note opens it again');
});

// The list scrolls, so a button below the text can end up out of sight. It has to be whole wherever somebody types.
for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1024, 700], [1280, 640], [1440, 900]]) {
  test(`the button of a note is whole and in reach wherever you type at ${width} by ${height}`, async t => {
    const { page } = await open(t, nasty(), { width, height }), bad = [];
    const type = async where => {
      await page.locator('#panel textarea').click(); await page.keyboard.type('A note that is long enough to need a second line in the box'); await calm(page);
      const wrong = await page.evaluate(() => {
        const b = document.querySelector('#panel .btn.save'), r = b.getBoundingClientRect(), p = document.querySelector('#panel').getBoundingClientRect();
        return r.top < p.top || r.bottom > p.bottom || r.right > p.right ? 'cut off' : [r.top + 2, r.bottom - 2].some(y => !b.contains(document.elementFromPoint(r.x + r.width / 2, y))) ? 'covered' : r.height > 32 ? 'too big' : '';
      });
      if (wrong) bad.push(`${where}: ${wrong}`);
      await page.locator('#panel .btn.save').click(); await calm(page);
      if (!await page.evaluate(() => { const r = document.querySelector('#panel .kept .tick').getBoundingClientRect(), p = document.querySelector('#panel').getBoundingClientRect(); return r.top >= p.top && r.bottom <= p.bottom; })) bad.push(`${where}: the green check is cut off`);
    };
    for (let i = 0, n = await count(page, '.place'); i < n; i++) {
      await page.keyboard.press('h'); await calm(page); await clickNth(page, '.place', i); await calm(page); await type(`workflow ${i + 1}`);
      for (let m = 0, all = await count(page, '#panel .problem:not(.idea) .what'); m < all; m++) { await page.evaluate(() => document.activeElement.blur()); await clickNth(page, '#panel .problem:not(.idea) .what', m); await sized(page); await type(`workflow ${i + 1}, problem ${m + 1}`); }
    }
    assert.deepEqual(bad, []);
  });
}

test('the top shows the whole name, how far along the review is, and a way to every workflow', async t => {
  const { page } = await open(t, nasty(), { width: 1040, height: 941 }), top = page.locator('#top');
  await clickNth(page, '.place', 0);
  assert.equal(await top.locator('.dashes button').count(), 6);
  await top.getByRole('button', { name: /^Datenschutz/ }).click();
  await top.getByRole('heading', { name: 'Datenschutzeinstellungen' }).waitFor();
  await top.getByText('3 of 6').waitFor();
  await page.keyboard.press('n'); await top.getByRole('heading', { name: 'Find a thing' }).waitFor();
  await page.locator('#dock').getByRole('button', { name: 'Save, send later' }).click();
  await top.getByRole('button', { name: 'Find a thing, checked', exact: true }).waitFor();
});

test('a scroll or a pinch always ends on a tidy view', async t => {
  const { page } = await open(t, nasty(), { width: 567, height: 800, motion: true });
  await page.waitForTimeout(900);
  await clickNth(page, '.place', 1); await page.waitForTimeout(1300);
  await page.mouse.move(280, 300);
  for (const [x, y, ctrl] of [[40, 300], [-300, 900], [0, 5000], [0, -9000], [0, 40, true]]) {
    if (ctrl) await page.keyboard.down('Control'); await page.mouse.wheel(x, y); if (ctrl) await page.keyboard.up('Control');
    await page.waitForTimeout(900);
    assert.deepEqual((await page.evaluate(collisions)).filter(f => !/top bar covers/.test(f)), [], `after ${x}, ${y}${ctrl ? ' with a pinch' : ''}`);
  }
});

for (const [width, height] of [[390, 844], [567, 941], [760, 900], [761, 900], [820, 1180], [1040, 941], [1280, 640], [1920, 1080]]) {
  test(`phone screens have a view of their own, with nothing overlapping at ${width} by ${height}`, async t => {
    const { page, errors, dir } = await open(t, nasty(), { width, height, phone: true });
    assert.deepEqual(await sweep(page, `desktop ${width}x${height}`, dir), []);
    await page.keyboard.press('h'); await phoneSize(page, /^iPhone 18 Pro \d|^iPhone 18 Pro$/);
    assert.deepEqual(await sweep(page, `phone ${width}x${height}`, dir), []);
    await page.keyboard.press('h'); await page.keyboard.press('s'); await sized(page); await page.keyboard.press('s'); await sized(page);
    await page.getByRole('button', { name: 'Phone, iPhone SE' }).waitFor();
    assert.deepEqual(await sweep(page, `iPhone SE ${width}x${height}`, dir), []);
    assert.deepEqual(errors, []);
  });
}

const twoSizes = () => [flow('w', { title: 'Change my notifications', steps: [step('one', [['two', 'x']], { ...seen, phone: { screenshot: 'shots/x/phone.png' } }), step('two', [], { ...seen, phone: { screenshot: 'shots/x/phone.png', wide: 745 },
  friction: [{ problem: 'Nothing here can be changed', why: 'Plain words', severity: 'critical', box: [.3, .3, .4, .1], phoneBox: [.1, .5, .3, .1] }, { problem: 'The table runs off a phone screen', why: 'Half the columns are hidden', severity: 'medium', only: 'phone', phoneBox: [.1, .5, .9, .2] }] })] })];
test('a problem that only happens on a phone opens on the phone screen it happens on, then gives the size back', async t => {
  const { page } = await open(t, twoSizes(), { width: 1040, height: 941, map: false });
  const list = page.locator('#panel'), table = page.locator('#labels .hit[data-step=two]'), ratio = async () => { const b = await table.boundingBox(); return b.width / b.height; };
  await page.locator('.place').click();
  await list.getByText('Medium · only on phones').waitFor();
  await calm(page); assert.ok(await ratio() > 1);
  await list.getByRole('button', { name: /^The table runs off a phone screen/ }).click(); await page.locator('html[data-device=phone]').waitFor(); await sized(page);
  await list.getByText('Half the columns are hidden').waitFor();
  assert.ok(Math.abs(await ratio() - 402 / 874) < .02, 'on a whole phone');
  await page.locator('#labels .foot').getByText('The page is 745 px wide, and this phone screen is 402 px').waitFor();
  await page.getByRole('button', { name: 'Show all steps' }).click(); await page.locator('html[data-device=desktop]').waitFor(); await sized(page);
  await page.reload(); await page.locator('html[data-device=desktop][data-ready]').waitFor();
  assert.ok(await page.locator('.place').isVisible(), 'the size was only borrowed');
});

test('the phone button opens the phones to choose from, and says which ones a page is too wide for', async t => {
  const flows = twoSizes(), [one, two] = flows[0].steps;
  one.otherPhones = { 'iphone-18-pro-max': { screenshot: 'shots/x/phone.png' } };
  two.otherPhones = { 'iphone-18-pro-max': { screenshot: 'shots/x/phone.png' }, 'iphone-se': { screenshot: 'shots/x/se.png', wide: 745, boxes: [null, [.1, .5, .9, .2]] } };
  const { page, errors } = await open(t, flows, { width: 1040, height: 941, map: false });
  const top = page.locator('#top'), menu = page.getByRole('group', { name: 'Phone size' }), table = page.locator('#labels .hit[data-step=two]'), ratio = async () => { const b = await table.boundingBox(); return b.width / b.height; };
  await page.locator('.place').click(); await page.locator('[data-step=two]').click(); await calm(page);
  await top.getByRole('button', { name: 'Phone', exact: true }).click();
  assert.deepEqual(await menu.getByRole('button').allTextContents(), ['iPhone 18 Pro402 × 874 · 1 screen too wide', 'iPhone 18 Pro Max440 × 956', 'iPhone SE375 × 667 · 1 screen too wide']);
  await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' });
  await phoneSize(page, /^iPhone SE/);
  await page.locator('#labels .foot').getByText('The page is 745 px wide, and this iPhone SE screen is 375 px').waitFor();
  assert.ok(Math.abs(await ratio() - 375 / 867) < .02, 'the picture is the small phone\'s shape');
  // A dot points at the page, which starts below the status bar.
  const dot = await page.locator('[data-pin=two]').nth(1).boundingBox(), screen = await table.boundingBox();
  assert.ok((dot.y + dot.height / 2 - screen.y) / screen.height > .4, 'the dot is on the page, not on the bars');
  await page.reload(); await page.locator('html[data-device=phone][data-ready]').waitFor();
  await top.getByRole('button', { name: 'Phone, iPhone SE' }).waitFor();
  await page.keyboard.press('s'); await sized(page);
  await top.getByRole('button', { name: 'Phone, iPhone 18 Pro', exact: true }).waitFor();
  await top.getByRole('button', { name: 'Desktop' }).click(); await page.locator('html[data-device=desktop]').waitFor();
  assert.deepEqual(errors, []);
});

test('a phone picture that finishes loading after a switch to Desktop still sits on its own phone', async t => {
  const { page, errors } = await open(t, twoSizes(), { width: 1040, height: 941, map: false });
  let release; const held = new Promise(go => { release = go; });
  await page.route('**/phone.png*', async route => { await held; await route.continue(); });
  await page.locator('.place').click(); await page.locator('[data-step=two]').click(); await calm(page);
  const asked = page.waitForRequest('**/phone.png*');
  await page.keyboard.press('d'); await page.locator('html[data-device=phone]').waitFor(); await asked;
  await page.keyboard.press('d'); await page.locator('html[data-device=desktop]').waitFor();
  const loaded = page.waitForResponse('**/phone.png*'); release(); await loaded; await calm(page);
  await page.keyboard.press('d'); await page.locator('html[data-device=phone]').waitFor(); await calm(page);
  const b = await page.locator('#labels .hit[data-step=two]').boundingBox();
  assert.ok(Math.abs(b.width / b.height - 402 / 874) < .02, `the picture has the whole phone's shape, not ${b.width / b.height}`);
  assert.deepEqual(errors, []);
});

test('a phone problem opens on a phone that recorded it, and the phone from before comes back', async t => {
  const flows = twoSizes(), [one, two] = flows[0].steps; one.otherPhones = { 'iphone-se': { screenshot: 'shots/x/se.png' } }; delete two.otherPhones;
  const { page, errors } = await open(t, flows, { width: 1040, height: 941, map: false }), top = page.locator('#top');
  await page.locator('.place').click(); await phoneSize(page, /^iPhone SE/);
  await page.locator('#panel').getByRole('button', { name: /^The table runs off a phone screen/ }).click();
  await top.getByRole('button', { name: 'Phone, iPhone 18 Pro', exact: true }).waitFor(); await calm(page);
  assert.equal(await page.getByText('No iPhone SE screenshot yet').count(), 0);
  await page.getByRole('button', { name: 'Show all steps' }).click(); await top.getByRole('button', { name: 'Phone, iPhone SE' }).waitFor();
  assert.deepEqual(errors, []);
});

test('each picture shows under the phone that took it, even after the phone list changes', async t => {
  const flows = twoSizes();
  // Recorded when iPhone SE was the main phone, and iPhone 18 Pro another.
  for (const s of flows[0].steps) { s.phone = { device: 'iphone-se', screenshot: 'shots/x/se.png' }; s.otherPhones = { 'iphone-18-pro': { screenshot: 'shots/x/phone.png' } }; }
  const { page, errors } = await open(t, flows, { width: 1040, height: 941, map: false });
  const table = page.locator('#labels .hit[data-step=two]'), ratio = async () => { const b = await table.boundingBox(); return b.width / b.height; };
  await page.locator('.place').click(); await page.locator('[data-step=two]').click(); await calm(page);
  await page.keyboard.press('d'); await page.locator('html[data-device=phone]').waitFor(); await calm(page);
  await page.getByRole('button', { name: 'Phone, iPhone 18 Pro', exact: true }).waitFor();
  assert.ok(Math.abs(await ratio() - 402 / 874) < .02, 'the main phone shows its own picture, not the old main one');
  await phoneSize(page, /^iPhone SE/);
  assert.ok(Math.abs(await ratio() - 375 / 867) < .02, 'the old main picture shows under iPhone SE');
  assert.deepEqual(errors, []);
});

test('the text list has the problems of both sizes, and an answer says which size it was given on', async t => {
  const { page } = await open(t, twoSizes(), { width: 1040, height: 941, map: false });
  await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Read as a list/ }).click();
  await page.locator('dialog').getByText('Medium · only on phones · step 2, Step two').waitFor();
  await page.keyboard.press('Escape'); await page.locator('dialog').waitFor({ state: 'hidden' }); await page.keyboard.press('d'); await page.locator('html[data-device=phone]').waitFor(); await sized(page);
  await page.locator('.place').click(); const sent = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('/send'));
  await page.getByRole('button', { name: 'Send now' }).click();
  assert.equal((await sent).postDataJSON().workflows[0].decision.on, 'phone');
});

test('a board recorded only on phones opens at phone size', async t => {
  const flows = twoSizes(); for (const w of flows) for (const s of w.steps) delete s.screenshot;
  const { page, errors } = await open(t, flows, { width: 1040, height: 941, map: false });
  assert.equal(await page.locator('html').getAttribute('data-device'), 'phone');
  assert.deepEqual(errors, []);
});

test('with no phone pictures there is no switch, and no comment is hidden', async t => {
  const [w] = twoSizes(); w.steps.forEach(s => { delete s.phone; });
  const { page } = await open(t, [w], { width: 1040, height: 941, map: false });
  assert.equal(await page.locator('#top').getByRole('button', { name: /^Phone/ }).count(), 0);
  await page.locator('.place').click(); await page.locator('#panel').getByRole('button', { name: /^The table runs off a phone screen/ }).click();
  await page.locator('#panel').getByText('Half the columns are hidden').waitFor();
});

for (const font of [undefined, 'Verdana, "DejaVu Sans", sans-serif']) test(`the workflow keeps its name in the top bar beside the size switch${font ? ', even with wide letters' : ''}`, async t => {
  const { page } = await open(t, twoSizes(), { width: 1000, height: 885, font });
  await page.locator('.place').click();
  await page.locator('#top').getByRole('heading', { name: 'Change my notifications' }).waitFor({ timeout: 2000 });
  assert.deepEqual(await page.evaluate(collisions), []);
});

// Every system has its own font. Linux letters are wider than a Mac's, and Verdana's are wider still.
for (const [width, height] of [[390, 844], [600, 941], [761, 900], [920, 900], [1000, 885], [1280, 800]]) {
  test(`wider letters do not break the layout at ${width} by ${height}`, async t => {
    const { page, dir } = await open(t, nasty(), { width, height, phone: true, font: 'Verdana, "DejaVu Sans", sans-serif' });
    assert.deepEqual(await sweep(page, `${width}x${height}`, dir), []);
    await page.keyboard.press('h'); await page.keyboard.press('d'); await page.locator('html[data-device=phone]').waitFor(); await sized(page);
    assert.deepEqual(await sweep(page, `phone ${width}x${height}`, dir), []);
  });
}
