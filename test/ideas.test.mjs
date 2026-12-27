import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { acceptDesign, designData, finishDesign } from '../skills/uxmate/scripts/lib/designing.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { drawIdeas } from '../skills/uxmate/scripts/lib/drawing.mjs';
import { ideasData } from '../skills/uxmate/scripts/lib/ideas.mjs';
import { openLine } from '../skills/uxmate/scripts/lib/line.mjs';
import { nextStep, startReview } from '../skills/uxmate/scripts/lib/reviewing.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { useData, useDesign, withdrawUse } from '../skills/uxmate/scripts/lib/using.mjs';
import { allDone, designFor, flow, projectWith, tempProject } from './helpers.mjs';

const idea = (id, css, more = {}) => ({ id, title: `A ${id}`, why: 'It is too loud.', screen: '/', css, ...more });

test('each idea is drawn on the running app, and only ones that show are kept', async t => {
  let moving = false;
  const html = q => `<!doctype html><title>${q}</title><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><button class="btn">Go</button><button class="btn" disabled>No</button>${q === '/' ? '<a href="/two">Two</a>' : `<p class="low">Low</p><i id="n"></i>${moving ? `<script>setInterval(()=>{const n=document.querySelector('#n');n.textContent=Date.now();n.style.marginLeft=Date.now()%300+'px'},50)</script>` : ''}`}`;
  // The app forbids styles that are not its own, as many do.
  const css = 'body{margin:0;background:#ffe0c0;font:15px Arial;color:#111}.btn{background:#1f6b52;color:#fff;padding:9px}.btn:disabled{background:#eee;color:#aaa}', app = createServer((q, r) => q.url === '/app.css' ? r.writeHead(200, { 'content-type': 'text/css' }).end(css) : r.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "style-src 'self'" }).end(html(q.url))); await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phones: ['iphone-se'] }); await crawl(dir, readState(dir, 'config')); const seen = readState(dir, 'styles/crawl'); designFor(dir); openLine(dir);
  const write = (...ideas) => writeState(dir, 'design-ideas', { ideas }); write(idea('page', 'body{background:#fff}')); await assert.rejects(drawIdeas(dir), /after the person said yes/);
  acceptDesign(dir, { hash: designData(dir).hash }); assert.match(nextStep(dir).todo.join(), /Draw ideas for a better look/); writeState(dir, 'styles/crawl', seen);
  write(idea('page', 'body{}'), idea('page', 'body{}', { screen: '/nowhere' })); await assert.rejects(drawIdeas(dir), /Two ideas have the id "page"[^]*the crawl opened no screen \/nowhere/);
  write(idea('page', '.none{color:red}'), idea('text', '.btn{color:#2f7b62}')); await assert.rejects(drawIdeas(dir), /"A page" changes nothing on [^]*"A text" on [^]*needs 4\.5/); write(idea('text', '.btn:not(:disabled){background:#fff;color:#999}')); await assert.rejects(drawIdeas(dir), /"A text" on [^]*needs 4\.5/, 'one that was hard to read before excuses no other'); write(idea('text', '.btn:not(:disabled){background:#fbe3d3}'), idea('pale', '.btn:disabled{color:#999}')); await assert.rejects(drawIdeas(dir), e => /"A text"/.test(e.message) && !/"A pale"/.test(e.message)); assert.deepEqual(readdirSync(join(dir, '.uxmate/shots/_ideas')), []);
  // Something moves there all the time, and nobody can see a font that is not installed.
  moving = true; write(idea('none', '.none{color:red}', { screen: '/two' }), idea('font', 'body{font-family:"No Such Font",Arial}', { screen: '/two' })); await assert.rejects(drawIdeas(dir), /"A none" changes nothing on [^]*"A font" changes nothing on /); moving = false;
  write(idea('page', 'body{background:#fff}'), idea('low', '.low{text-indent:30px}', { screen: '/two' }), idea('phone', '@media(max-width:600px){.btn{padding:20px}}'));
  const { ideas, all } = await drawIdeas(dir); assert.equal(all, 2); assert.deepEqual(ideas.map(i => [i.id, i.screens, !!i.changed.desktop, !!i.changed.phone]), [['page', 2, true, true], ['low', 1, true, true], ['phone', 0, false, true]]);
  const files = ideas.flatMap(i => [...Object.values(i.before), ...Object.values(i.after)]); for (const f of files) assert.ok(existsSync(join(dir, '.uxmate', f)), f);
  assert.deepEqual(readdirSync(join(dir, '.uxmate/shots/_ideas'), { recursive: true }).filter(f => /desktop.*png$/.test(f)).map(f => f.split('/').at(-1)).sort(), ['0-before.png', '0-idea-page.png', '1-before.png', '1-idea-low.png', '1-idea-page.png'], 'only screens that an idea changes');
  assert.equal(ideasData(dir), null, 'they show once the design system is written'); finishDesign(dir); assert.equal(ideasData(dir).ideas.length, 3);
  // Once the screens are changing, a picture would show that too. After dropping every idea, none is left on the board.
  const { sentAt: of } = readState(dir, 'design-answer'); useDesign(dir, { of }); await assert.rejects(drawIdeas(dir), /come too late/); withdrawUse(dir, { sentAt: useData(dir).sentAt });
  write(); await drawIdeas(dir); assert.equal(ideasData(dir), null); assert.ok(files.every(f => !existsSync(join(dir, '.uxmate', f))));
});

test('an idea drawn on one screen is gone before the next, where both are one document', async t => {
  const html = `<!doctype html><title>App</title><style>body{background:#ffe0c0}</style><h1></h1><a href="#/one">One</a> <a href="#/two">Two</a><script>const show=()=>{document.querySelector('h1').textContent=location.hash||'Start';document.querySelector('h1').className=location.hash.slice(2)};let at;const look=()=>{if(at!==location.hash){at=location.hash;show()}setTimeout(look,30)};look()</script>`;
  const app = createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(html)); await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phones: [] }); await crawl(dir, readState(dir, 'config')); const seen = readState(dir, 'styles/crawl'); designFor(dir); openLine(dir); acceptDesign(dir, { hash: designData(dir).hash }); nextStep(dir); writeState(dir, 'styles/crawl', seen);
  writeState(dir, 'design-ideas', { ideas: [idea('two', '.two{padding:40px}', { screen: '/#/two' }), idea('page', 'body{background:#fff}', { screen: '/#/two' })] }); const { ideas, all } = await drawIdeas(dir); assert.equal(all, 3); assert.deepEqual(ideas.map(i => i.screens), [1, 3]);
});

test('an idea that makes one button easier to read is not blamed for the others', async t => {
  const html = `<!doctype html><title>App</title><style>button{background:#eee;color:#aaa}</style><button class="one">One</button> <button class="two">Two</button> <button class="two">Three</button>`;
  const app = createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(html)); await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phones: [] }); await crawl(dir, readState(dir, 'config')); const seen = readState(dir, 'styles/crawl'); designFor(dir); openLine(dir); acceptDesign(dir, { hash: designData(dir).hash }); nextStep(dir); writeState(dir, 'styles/crawl', seen);
  const write = css => writeState(dir, 'design-ideas', { ideas: [idea('one', css)] }); write('.one{color:#111}'); assert.equal((await drawIdeas(dir)).ideas[0].screens, 1);
  write('.one{color:#111}.two:last-child{color:#bbb}'); await assert.rejects(drawIdeas(dir), /"A one" on [^]*text #bbbbbb on #eeeeee/, 'though another is easier to read now');
});

test('a chart, a moving drawing and a note about JavaScript are no part of an idea', async t => {
  const html = `<!doctype html><title>App</title><style>body{margin:20px}.chart{width:300px}.tag{padding:14px;margin:0;background:#eee;color:#aaa}</style><noscript>Please turn on JavaScript.</noscript><svg width="100" height="30"><rect width="20" height="20"><animate attributeName="x" from="0" to="80" dur="1.3s" repeatCount="indefinite"/></rect></svg><p class="tag">Draft</p><x-spin></x-spin><div class="chart"><canvas width="300" height="150">No chart</canvas></div><script>document.querySelector('x-spin').attachShadow({mode:'open'}).append(document.querySelector('svg').cloneNode(true));const box=document.querySelector('.chart'),c=box.firstChild,draw=()=>{const x=c.getContext('2d');x.fillStyle='green';x.fillRect(0,0,c.width,c.height)};draw();new ResizeObserver(()=>{if(c.width!==box.clientWidth){c.width=box.clientWidth;requestAnimationFrame(draw)}}).observe(box)</script>`;
  const app = createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(html)); await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phones: [] }); await crawl(dir, readState(dir, 'config')); const seen = readState(dir, 'styles/crawl'); designFor(dir); openLine(dir); acceptDesign(dir, { hash: designData(dir).hash }); nextStep(dir); writeState(dir, 'styles/crawl', seen);
  writeState(dir, 'design-ideas', { ideas: [idea('none', '.none{color:red}'), idea('chart', '.chart{display:flex}'), idea('note', 'body{display:flow-root}')] }); await assert.rejects(drawIdeas(dir), /"A none" changes nothing[^]*"A chart" changes nothing[^]*"A note" changes nothing/);
  // The chart draws itself again when it is made wider, and is back as it was for the next idea. A tag that was hard to read before stays the app's own problem, also when it gets smaller.
  writeState(dir, 'design-ideas', { ideas: [idea('wide', '.chart{width:500px}'), idea('small', '.tag{padding:4px}')] }); const [wide] = (await drawIdeas(dir)).ideas; assert.ok(wide.changed.desktop > 200 * 150 / (1280 * 800) * 0.9, 'the wider part is drawn too');
  writeState(dir, 'design-ideas', { ideas: [idea('wide', '.chart{width:500px}'), idea('after', '.none{color:red}')] }); await assert.rejects(drawIdeas(dir), e => /"A after" changes nothing/.test(e.message) && !/"A wide"/.test(e.message));
});

/** A project whose design system is written, with two ideas drawn for it. */
function project() {
  const dir = projectWith([flow('a')]); designFor(dir); openLine(dir); allDone(dir); acceptDesign(dir, { hash: designData(dir).hash }); nextStep(dir); finishDesign(dir);
  mkdirSync(join(dir, '.uxmate/shots/x'), { recursive: true }); for (const f of ['one', 'two']) if (!existsSync(join(dir, `.uxmate/shots/x/${f}.png`))) writeFileSync(join(dir, `.uxmate/shots/x/${f}.png`), '');
  const both = f => ({ desktop: `shots/x/${f}.png`, phone: `shots/x/${f}.png` }), of = designData(dir).sent.sentAt;
  const drawn = (at, more = {}) => writeState(dir, 'design-drawn', { of, at: `2999-01-0${at}`, screens: 3, ideas: ['menu', 'page'].map((id, n) => ({ id, title: `A ${id}`, why: 'It is too loud.', css: 'a{}', url: 'http://localhost:3000/', before: both('one'), after: both('two'), changed: { desktop: 0.2, phone: n ? 0 : 0.1 }, screens: n ? 1 : 3 })), ...more });
  drawn('1'); return { dir, of, drawn };
}

test('the ideas a person takes go along with using the design system, and only those', () => {
  const { dir, of, drawn } = project();
  assert.throws(() => useDesign(dir, { of, ideas: ['page'], drawn: '2999-01-00' }), /changed the ideas/); assert.throws(() => useDesign(dir, { of, ideas: ['other'], drawn: '2999-01-01' }), /changed the ideas/); assert.equal(useData(dir), null);
  useDesign(dir, { of, ideas: ['page'], drawn: '2999-01-01' }); assert.deepEqual(withdrawUse(dir, { sentAt: useData(dir).sentAt }), { back: true, notes: {}, ideas: ['page'], drawn: '2999-01-01' });
  useDesign(dir, { of, ideas: ['page'], drawn: '2999-01-01' }); const step = nextStep(dir); assert.deepEqual(step.ideas, [{ id: 'page', title: 'A page', why: 'It is too loud.', screen: 'http://localhost:3000/', css: 'a{}' }]); assert.match(step.todo.join(), /Build each idea/);
  writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'back' }); useDesign(dir, { of, ideas: [], drawn: '2999-01-01' }); const plain = nextStep(dir); assert.equal(plain.ideas, undefined); assert.doesNotMatch(plain.todo.join(), /Build each idea/);
  drawn('2', { of: 'another' }); assert.equal(ideasData(dir), null, 'ideas for an earlier design system are not shown'); drawn('3', { at: '2000-01-01' }); assert.equal(ideasData(dir), null, 'nor those from before the app was explored again');
});

test('the person takes or skips each idea on the board', async t => {
  const { dir, drawn } = project(), review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ reducedMotion: 'reduce' }), dock = page.locator('#dock'), errors = []; page.on('pageerror', e => errors.push(e.message)); t.after(async () => { await browser.close(); await review.close(); });
  const at = name => dock.getByRole('heading', { name }).waitFor(), press = name => dock.getByRole('button', { name }).click(), choose = (title, what) => page.getByRole('group', { name: `What to do with: ${title}` }).getByRole('button', { name: what }).click();
  await page.goto(review.url); await at('Your agent has 2 ideas for a better look'); await press('Take a look'); await at('Which ideas do you like?'); await dock.getByRole('button', { name: 'Use it without ideas' }).waitFor();
  for (const said of ['Changes every screen.', 'Changes 1 screen.', 'No code changes until you say yes.']) await page.getByText(said).waitFor(); await page.getByRole('heading', { name: /^What .* looks like/ }).waitFor();
  await choose('A page', 'Take it'); await dock.getByRole('button', { name: 'Use it with 1 idea' }).waitFor(); await choose('A menu', 'Take it'); await choose('A menu', 'Skip'); await page.reload(); await press('Take a look'); await dock.getByRole('button', { name: 'Use it with 1 idea' }).waitFor();
  await page.getByRole('button', { name: 'Phone', exact: true }).click(); await page.getByText('This one looks the same on a phone.').waitFor();
  await page.getByRole('button', { name: 'Look closer at A menu, before' }).click(); await page.getByRole('dialog', { name: 'A menu' }).getByRole('button', { name: 'After', exact: true }).click(); await page.keyboard.press('Escape');
  // New ideas came in the meantime, so what was taken is not about these.
  await page.route('**/pulse*', r => r.abort()); drawn('2'); await press('Use it with 1 idea'); await dock.getByText(/changed the ideas in the meantime/).waitFor(); await dock.getByRole('button', { name: 'Use it without ideas' }).waitFor(); await page.unroute('**/pulse*');
  await choose('A page', 'Take it'); await press('Use it with 1 idea'); await review.done; writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'waiting' }); await at('Sent. It is in line'); await page.getByText('You took it').waitFor(); await page.getByText('Skipped').waitFor();
  await press('Take it back'); await dock.getByRole('button', { name: 'Use it with 1 idea' }).waitFor(); await choose('A page', 'Skip'); await press('Use it without ideas'); await at('Sent. It is in line'); assert.equal(await page.getByText('Ideas for a better look').count(), 0, 'none was taken');
  await press('Take it back'); await choose('A page', 'Take it'); await press('Use it with 1 idea'); await at('Sent. It is in line'); assert.deepEqual(nextStep(dir).ideas.map(i => i.id), ['page']);
  writeState(dir, 'design-use', { ...readState(dir, 'design-use'), state: 'done' }); await at('Your screens use your design system'); await page.getByText('the ideas you took: A page.').waitFor(); assert.equal(await page.getByText('Ideas for a better look').count(), 0); assert.deepEqual(errors, []);
});

test('another page of the design system starts at the top, and says in the past what is done', async t => {
  const { dir, drawn } = project(); drawn('1', { of: 'another' });
  const review = await startReview(dir), browser = await launchBrowser(dir), page = await browser.newPage({ viewport: { width: 390, height: 700 }, reducedMotion: 'reduce' }), top = () => page.locator('#page').evaluate(e => e.scrollTop); t.after(async () => { await browser.close(); await review.close(); });
  await page.goto(review.url); await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: /^Design system/ }).click();
  await page.getByRole('heading', { name: /things tidied up$/ }).waitFor(); await page.getByText('Only in the names so far.').waitFor(); await page.getByRole('heading', { name: /^3 text sizes became 1$|^4 text sizes became 2$/ }).waitFor(); assert.equal(await page.getByText(/to tidy up/).count(), 0);
  await page.getByRole('button', { name: 'Make it again' }).scrollIntoViewIfNeeded(); assert.equal(await page.getByRole('button', { name: 'Make it again' }).count(), 1, 'on the page, since the bar has no room'); assert.ok(await top() > 200);
  const again = page.getByRole('button', { name: 'Make it again' }); for (const [width, where] of [[1280, '#dock'], [390, '#page']]) { await page.setViewportSize({ width, height: 700 }); await page.locator(where).filter({ has: again }).waitFor(); assert.equal(await again.count(), 1, `at ${width}`); }
  await again.scrollIntoViewIfNeeded(); drawn('2'); await page.getByRole('heading', { name: 'Ideas for a better look' }).waitFor(); assert.equal(await top(), 0);
  await page.getByRole('button', { name: 'Make it again' }).click(); await page.locator('#dock').getByRole('heading', { name: /putting your design system together/ }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Make it again' }).count(), 0);
});
