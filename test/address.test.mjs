import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { onChosen, onlySignIn, readAddress, readStart, testInstead } from '../skills/uxmate/scripts/lib/address.mjs';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { beginAudit, firstShot, serveLive, serving, takeOver } from '../skills/uxmate/scripts/lib/live.mjs';
import { forgetSession, signInStatus } from '../skills/uxmate/scripts/lib/session.mjs';
import { serveSignIn } from '../skills/uxmate/scripts/lib/signin.mjs';
import { readState, validate, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, step, tempProject } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url));
const run = (dir, ...args) => new Promise(r => execFile(process.execPath, [CLI, ...args], { cwd: dir }, (e, out, err) => r({ code: e?.code ?? 0, out, err })));
const until = async (what, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await what(); if (v) return v; } assert.fail(`never happened: ${what}`); };
const config = dir => readState(dir, 'config');
const move = (dir, text) => testInstead(dir, readAddress(text, config(dir)));

test('an address is read the way an address bar reads it', () => {
  const read = (text, baseUrl = 'http://localhost:3000') => readAddress(text, { baseUrl }).href;
  for (const [text, href] of [
    ['staging.example.com', 'https://staging.example.com/'], [' staging.example.com/login ', 'https://staging.example.com/login'],
    ['http://dev.example.com', 'http://dev.example.com/'], ['staging.example.com:8443/#/login', 'https://staging.example.com:8443/#/login'],
    ['localhost:4000', 'http://localhost:4000/'], ['localhost', 'http://localhost/'], ['192.168.1.20:3000', 'http://192.168.1.20:3000/'], ['app.localhost:3000', 'http://app.localhost:3000/'],
    ['devbox:3000', 'http://devbox:3000/'], ['[::1]:3000', 'http://[::1]:3000/'],
    ['/login', 'http://localhost:3000/login'], ['login', 'http://localhost:3000/login'], ['login.html', 'http://localhost:3000/login.html'], ['', 'http://localhost:3000/'],
  ]) assert.equal(read(text), href, text);
  assert.equal(read('dev.example.com/login', 'http://dev.example.com'), 'http://dev.example.com/login', 'the app’s own site keeps its scheme');
  for (const bad of ['ftp://nope', 'mailto:me', 'javascript:alert(1)', 'http://']) assert.throws(() => read(bad), /is not an address/, bad);
  assert.throws(() => read('https://me:secret@staging.example.com'), /Leave the name and password out/);
  assert.throws(() => read('me:secret@staging.example.com'), e => /is not an address/.test(e.message) && !e.message.includes('secret'));
});

test('testing another copy keeps the pages where they were, and allows only that copy', () => {
  const dir = tempProject('http://localhost:3000/app', { signInUrl: 'http://localhost:3000/login?next=1', allowedHosts: ['files.example.com'] });
  const before = config(dir);
  move(dir, 'staging.example.com');
  const { baseUrl, signInUrl, allowedHosts, chosen } = config(dir);
  assert.deepEqual([baseUrl, signInUrl, allowedHosts], ['https://staging.example.com/app', 'https://staging.example.com/login?next=1', ['files.example.com', 'staging.example.com']]);
  assert.equal(chosen.baseUrl, 'http://localhost:3000/app');
  assert.equal(onChosen('http://localhost:3000/app/x?y=1', config(dir)), 'https://staging.example.com/app/x?y=1');
  for (const same of ['/x', 'https://other.example.com/x']) assert.equal(onChosen(same, config(dir)), same);

  // A sign-in page is where to sign in, not where the app starts. Any other page is.
  move(dir, 'dev.example.com:8443/sign-in');
  assert.deepEqual([config(dir).baseUrl, config(dir).signInUrl, config(dir).allowedHosts], ['https://dev.example.com:8443/app', 'https://dev.example.com:8443/sign-in', ['files.example.com', 'dev.example.com:8443']], 'a mistyped host does not stay allowed');
  move(dir, 'dev.example.com/v2/');
  assert.deepEqual([config(dir).baseUrl, config(dir).signInUrl], ['https://dev.example.com/v2', undefined]);

  move(dir, 'dev.example.com');
  assert.equal(config(dir).baseUrl, 'https://dev.example.com/app', 'nothing of an earlier choice is left');

  move(dir, 'localhost:3000/app/home');
  assert.deepEqual(config(dir), before, 'going back brings back what the agent had set');
});

test('a sign-in site on another host is not carried along to another copy', () => {
  const dir = tempProject('http://localhost:3000', { signInUrl: 'https://auth.example.com/login' });
  move(dir, 'staging.example.com');
  assert.equal(config(dir).signInUrl, undefined);
  move(dir, 'localhost:3000');
  assert.equal(config(dir).signInUrl, 'https://auth.example.com/login');
});

test('an app that opens at a query or a hash route opens there in another copy too', () => {
  for (const typed of ['staging.example.com', 'staging.example.com/login']) {
    const dir = tempProject('http://localhost:3000/app?team=north#/dashboard');
    move(dir, typed);
    assert.equal(config(dir).baseUrl, 'https://staging.example.com/app?team=north#/dashboard');
  }
});

test('going back without typing the scheme finds the copy the agent set up', () => {
  const dir = tempProject('https://localhost:3000');
  move(dir, 'staging.example.com/users/sign_in');
  assert.deepEqual([config(dir).baseUrl, config(dir).signInUrl], ['https://staging.example.com', 'https://staging.example.com/users/sign_in']);
  move(dir, 'localhost:3000');
  assert.deepEqual([config(dir).baseUrl, config(dir).chosen], ['https://localhost:3000', undefined]);
});

test('changing only the host of the sign-in page keeps it a sign-in page, whatever it is called', () => {
  const dir = tempProject('http://localhost:3000', { signInUrl: 'http://localhost:3000/welcome' });
  move(dir, 'https://staging.example.com/welcome');
  assert.deepEqual([config(dir).baseUrl, config(dir).signInUrl], ['https://staging.example.com', 'https://staging.example.com/welcome']);
});

test('the choice lasts for one audit, and cannot be made once there are screens', async () => {
  const dir = tempProject('http://localhost:3000', { signInUrl: 'http://localhost:3000/enter' }), before = config(dir);
  await beginAudit(dir);
  move(dir, 'staging.example.com/login');
  assert.equal((await run(dir, 'init', '--url', 'https://staging.example.com')).code, 0);
  assert.deepEqual([config(dir).allowedHosts, config(dir).signInUrl], [['staging.example.com'], 'https://staging.example.com/login'], 'an agent that sets up the chosen copy changes nothing');
  assert.equal((await run(dir, 'init', '--url', 'http://localhost:3000')).code, 0);
  assert.deepEqual(config(dir), before);
  writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  assert.throws(() => move(dir, 'staging.example.com'), /already has screens/);
  assert.equal(config(dir).baseUrl, 'http://localhost:3000');
});

test('where the person said the app signs in is kept while the audit goes on, and not for the next one', async t => {
  const app = await copy(t, 'app'), dir = tempProject(app.url, { signInUrl: `${app.url}/login` }), before = config(dir);
  await beginAudit(dir);
  const ended = serveLive(dir); await until(() => serving(dir));
  onlySignIn(dir, new URL('https://auth.example.com/'));
  assert.equal((await run(dir, 'init', '--url', app.url)).code, 0);
  assert.equal(config(dir).signInUrl, 'https://auth.example.com/', 'the same audit goes on');
  await takeOver(dir); await ended;
  assert.equal((await run(dir, 'init', '--url', app.url)).code, 0);
  assert.deepEqual(config(dir), before);
});

/** One copy of an app. It asks for a password first, unless it is open to anyone. */
async function copy(t, name, { open = false, links = '' } = {}) {
  const app = { opened: [] }, server = createServer((q, r) => {
    app.opened.push(q.url);
    if (q.url === '/in') { r.writeHead(303, { location: '/', 'set-cookie': `${name}=1; Path=/` }); return r.end(); }
    const inside = open || (q.headers.cookie ?? '').includes(`${name}=1`);
    r.writeHead(200, { 'content-type': 'text/html' });
    r.end(`<link rel="icon" href="data:,"><title>${name}</title><h1>${name}</h1>${inside ? `<a href="/reports">Reports</a>${links}` : '<input type="password"><a href="/in">Enter</a>'}`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.close(); server.closeAllConnections(); });
  return Object.assign(app, { site: `127.0.0.1:${server.address().port}`, url: `http://127.0.0.1:${server.address().port}` });
}
/** The live page of an audit, open in a browser. `hold` opens a first window that is closed again. Later ones are signed in to, if `signsIn`. */
async function card(t, app, { signsIn = true } = {}) {
  const dir = tempProject(app.url, { phone: false });
  await beginAudit(dir);
  const ended = serveLive(dir), up = await until(() => serving(dir));
  t.after(async () => { await takeOver(dir); await ended; });
  const browser = await launchBrowser(dir); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(`http://127.0.0.1:${up.port}/?t=${up.token}`);
  await page.getByRole('heading', { name: 'Sign in to' }).waitFor();
  let windows = 0;
  const launch = async at => {
    const enters = windows++ && signsIn;
    const b = await launchBrowser(at), context = b.newContext.bind(b);
    b.newContext = async () => { const c = await context(); c.on('page', p => { (enters ? p.getByRole('link', { name: 'Enter' }).click() : p.waitForLoadState().then(() => p.close())).catch(() => {}); }); return c; };
    return b;
  };
  const hold = async () => { const over = serveSignIn(dir, { launch }); await until(() => signInStatus(dir)); t.after(async () => { await forgetSession(dir); await over; }); await page.locator('#signin').getByText('The window was closed').waitFor(); };
  const press = name => page.locator('#signin').getByRole('button', { name }).click();
  return { dir, page, hold, press, field: page.getByLabel('Address'), says: text => page.locator('#signin').getByText(text).waitFor() };
}

test('typing the address of another copy asks first, then signs in there and tests it', async t => {
  const local = await copy(t, 'local'), staging = await copy(t, 'staging');
  const { dir, hold, press, field, says, page } = await card(t, local);
  await until(() => existsSync(firstShot(dir)));
  await hold(); // its own process would open a real window
  await field.fill(staging.site);
  await press('Try again in Chrome');
  await page.getByRole('heading', { name: `Test ${staging.site}?` }).waitFor();
  assert.equal(config(dir).baseUrl, local.url, 'nothing changes before the answer');
  // Changing the address takes the question away, because it was about the other one.
  await field.fill(local.url); await says('Do it once'); await field.fill(staging.site);
  await press('Try again in Chrome');
  local.opened.length = 0;
  const crawled = run(dir, 'crawl', '--seed', `${local.url}/seeded`);
  await press('Yes, test this copy');
  const r = await crawled;
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(`Testing ${staging.url}, which the person chose on the live page instead of ${local.url}`));
  assert.deepEqual(readState(dir, 'exploration').pages.map(p => p.url), ['/', '/seeded', '/reports'].map(p => staging.url + p));
  assert.ok(!local.opened.includes('/seeded'));

  await t.test('and once the agent sets up the first copy again, the sign-in to the other one is gone', async () => {
    const saved = config(dir);
    assert.equal((await run(dir, 'init', '--url', local.url)).code, 0);
    assert.notEqual((await signInStatus(dir))?.state, 'done');
    writeState(dir, 'config', saved);
  });
  await t.test('and once there are screens, it says why another copy has to wait', async () => {
    await page.getByRole('button', { name: 'Switch account' }).click();
    await field.fill(local.site); await press('Sign in with Chrome');
    await says(`This audit is of ${staging.site}`);
    await press('Go back');
    assert.equal(await field.inputValue(), staging.url);
    assert.equal(config(dir).baseUrl, staging.url);
  });
});

test('another address can also be only where the app signs in, and that answer can be changed', async t => {
  const local = await copy(t, 'local'), other = await copy(t, 'other');
  const { dir, hold, press, field, page } = await card(t, local, { signsIn: false });
  await hold();
  await field.fill(other.url);
  await page.locator('#signin').getByRole('button', { name: 'Try again in Chrome' }).dblclick({ delay: 60 });
  await sleep(400); assert.equal(config(dir).baseUrl, local.url, 'a double click does not answer the question');
  await press('No, I only sign in there');
  await until(() => config(dir).signInUrl === `${other.url}/`);
  assert.equal(config(dir).baseUrl, local.url);
  await until(async () => (await signInStatus(dir)).state === 'idle');
  await press('Try again in Chrome');
  await press('Yes, test this copy');
  await until(() => config(dir).baseUrl === other.url);
  move(dir, local.url);
  assert.deepEqual([config(dir).baseUrl, config(dir).signInUrl], [local.url, undefined], 'the mistaken answer is gone too');
});

test('a sign-in site the person named is not questioned once there are screens', async t => {
  const local = await copy(t, 'local'), other = await copy(t, 'other');
  const { dir, hold, press, field } = await card(t, local, { signsIn: false });
  await hold();
  await field.fill(other.url); await press('Try again in Chrome'); await press('No, I only sign in there');
  await until(() => config(dir).signInUrl === `${other.url}/`);
  const up = await serving(dir), ask = async (path, body) => (await (await fetch(`http://127.0.0.1:${up.port}/${path}?t=${up.token}`, { method: 'POST', body: JSON.stringify(body) })).json()).ask;
  assert.equal(await ask('skip', { url: `${other.url}/` }), undefined, 'leaving the address as it was is not choosing a copy');
  assert.equal((await ask('signin', { url: `${other.url}/` })).canMove, true);
  writeState(dir, 'exploration', { pages: [], skipped: [], limitHit: false, marks: [] });
  assert.equal(await ask('signin', { url: `${other.url}/` }), undefined);
});

test('a slow picture of the first copy does not replace or remove the one of the chosen copy', async t => {
  let answer; const slow = createServer((q, r) => { answer = () => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<link rel="icon" href="data:,"><h1>Slow</h1>'); }; });
  await new Promise(r => slow.listen(0, '127.0.0.1', r)); t.after(() => { slow.close(); slow.closeAllConnections(); });
  const open = await copy(t, 'open', { open: true }), dir = tempProject(`http://127.0.0.1:${slow.address().port}`, { phone: false });
  await beginAudit(dir);
  const ended = serveLive(dir); t.after(async () => { await takeOver(dir); await ended; });
  await until(() => answer);
  move(dir, open.url);
  await until(() => existsSync(firstShot(dir)));
  const first = readFileSync(firstShot(dir));
  answer(); await sleep(2500);
  assert.deepEqual(readFileSync(firstShot(dir)), first);
  assert.deepEqual(readdirSync(join(dir, '.uxmate')).filter(f => f.startsWith('live-first')), ['live-first.png']);
});

test('a copy that needs no sign-in can be chosen without one', async t => {
  const local = await copy(t, 'local'), open = await copy(t, 'open', { open: true });
  const { dir, press, field, says, page } = await card(t, local);
  await field.fill(open.site); await press('Continue without signing in');
  await says(`instead of ${local.site}`);
  await press('Yes, test this copy');
  await page.locator('#signin').waitFor({ state: 'hidden' });
  const r = await run(dir, 'crawl');
  assert.equal(r.code, 0, r.err);
  assert.equal(readState(dir, 'exploration').pages[0].url, `${open.url}/`);
  assert.ok(!hasSession(await signInStatus(dir)));
});
const hasSession = s => s?.state === 'done';

test('a link back to the first copy is not followed', async t => {
  const first = await copy(t, 'first', { open: true }), second = await copy(t, 'second', { open: true, links: `<a href="${first.url}/admin">Old</a>` });
  const dir = tempProject(first.url, { phone: false }); move(dir, second.url);
  const { pages, skipped } = await crawl(dir, config(dir));
  assert.deepEqual([pages.map(p => p.url), skipped.map(s => s.reason)], [[`${second.url}/`, `${second.url}/reports`], [`${first.site} is not an allowed host`]]);
  const w = flow('w', { steps: [step('one', [['two', 'Old']], { action: { type: 'goto', url: '/' } }), step('two', [], { action: { type: 'click', role: 'link', name: 'Old' } })] });
  writeState(dir, 'workflows', { workflows: [w] }); await walk(dir, 'w');
  assert.deepEqual(first.opened, [], 'not by pressing it either');
});

test('a crawl that began before the choice stops instead of saving screens of the other copy', async t => {
  const local = await copy(t, 'local', { open: true }), dir = tempProject(local.url, { phone: false }), before = config(dir);
  move(dir, 'staging.example.com');
  await assert.rejects(crawl(dir, before), /chose another address/);
});

test('the question fits on every screen', async t => {
  const local = await copy(t, 'local');
  const { press, field, says, page } = await card(t, local);
  await field.fill('a-rather-long-practice-name.staging.example.com'); await press('Sign in with Chrome'); await says(`instead of ${local.site}`);
  for (const [width, height] of [[1280, 720], [1000, 640], [768, 1024], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const cut = await page.evaluate(() => [...document.querySelectorAll('#signin h2, #signin p, #signin button')].filter(e => e.offsetWidth && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth || e.getBoundingClientRect().left < 0)).map(e => e.textContent));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/choose-${width}x${height}.png` });
    assert.deepEqual(cut, [], `${width}x${height}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/choose-${width}x${height}.png` });
  }
});

test('a typed address that leads to another host says so', async t => {
  let port; const server = createServer((q, r) => { if (q.headers.host.startsWith('www.')) { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<h1>Home</h1>'); } r.writeHead(302, { location: `http://www.app.localhost:${port}/` }); r.end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.close(); server.closeAllConnections(); }); port = server.address().port;
  const dir = tempProject('http://localhost:3000'); move(dir, `app.localhost:${port}`);
  const over = serveSignIn(dir, { launch: at => launchBrowser(at) }); t.after(async () => { await forgetSession(dir); await over; });
  await until(async () => (await signInStatus(dir))?.problem === `app.localhost leads to www.app.localhost:${port}. If your app is there, close the window and type that address instead.`);
});

test('full addresses in login steps and workflows follow the person to the chosen copy', async t => {
  const local = await copy(t, 'local'), staging = await copy(t, 'staging');
  const dir = tempProject(local.url, { phone: false, login: [{ type: 'goto', url: `${local.url}/in` }] });
  move(dir, staging.url);
  const { pages } = await crawl(dir, config(dir));
  assert.deepEqual(pages.map(p => p.url), [`${staging.url}/`, `${staging.url}/reports`]);
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [step('one', [], { action: { type: 'goto', url: `${local.url}/reports` }, expect: { url: `${local.url}/reports` } })] })] });
  const [first] = (await walk(dir, 'w')).steps;
  assert.deepEqual([first.url, first.checked], [`${staging.url}/reports`, [{ passed: true }]]);
  assert.deepEqual(local.opened, []);
});

test('the address an audit starts at is read as a browser would, and anything that is no web app is refused', () => {
  assert.deepEqual(['localhost:4310', '127.0.0.1:4310/app', 'example.com', 'http://localhost:3000'].map(a => readStart(a).href), ['http://localhost:4310/', 'http://127.0.0.1:4310/app', 'https://example.com/', 'http://localhost:3000/']);
  for (const a of ['ftp://example.com', 'file:///tmp/a.html', 'nonsense', '/login']) assert.throws(() => readStart(a), new RegExp(`"${a}" is not the address of a web app\\. Use one such as http`));
  assert.throws(() => readStart('ann:secret@example.com'), e => !e.message.includes('secret'));
  assert.match(validate('config', { ...readState(tempProject(), 'config'), baseUrl: 'localhost:4310' }).join(), /must start with http/);
});
