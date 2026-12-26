import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { beginAudit, serveLive, serving, takeOver } from '../skills/uxmate/scripts/lib/live.mjs';
import { forgetSession, readSession, signInStatus, startSignIn } from '../skills/uxmate/scripts/lib/session.mjs';
import { renewed, serveSignIn } from '../skills/uxmate/scripts/lib/signin.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, step, tempProject } from './helpers.mjs';

delete process.env.UXMATE_EMAIL; delete process.env.UXMATE_PASSWORD;
const CLI = fileURLToPath(new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url));
const run = (dir, ...args) => new Promise(r => execFile(process.execPath, [CLI, ...args], { cwd: dir }, (e, out, err) => r({ code: e?.code ?? 0, out, err })));
const until = async (what, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await what(); if (v) return v; } assert.fail(`never happened: ${what}`); };

/**
 * An app that sends people to a sign-in site on another host, like a hosted single sign-on page.
 * Its token works once: every page replaces it and refuses the old one.
 */
async function startApp(t, { sticks = true, open = false, form = false } = {}) {
  const live = new Set(), app = { opened: [], revoke: () => live.clear() };
  let n = 0;
  const issue = () => { const token = `token-${++n}`; live.add(token); return token; };
  const listen = async handler => { const s = createServer(handler); await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.close(); s.closeAllConnections(); }); return s.address().port; };
  const html = (r, body, headers = {}) => { r.writeHead(200, { 'content-type': 'text/html', ...headers }); r.end(`<!doctype html><link rel="icon" href="data:,">${body}`); };
  const authPort = await listen((q, r) => {
    app.authVisits = (app.authVisits ?? 0) + 1;
    html(r, `<title>SSO</title><h1>Enter your code</h1><a href="${app.url}/callback">Verify</a>`, { 'set-cookie': 'provider=private; Path=/' });
  });
  const port = await listen((q, r) => {
    const path = new URL(q.url, 'http://x').pathname, token = /token=([\w-]+)/.exec(q.headers.cookie ?? '')?.[1];
    if (path === '/callback') { r.writeHead(303, { location: '/home', ...(sticks ? { 'set-cookie': `token=${issue()}; Path=/; HttpOnly` } : {}) }); return r.end(); }
    if (path === '/' && form) return html(r, '<title>Welcome</title><h1>Welcome</h1><label>Password<input type="password"></label><a href="/home">Home</a>');
    if (path === '/' && open) return html(r, '<title>Shop</title><h1>Anyone can see this</h1>');
    if (path === '/home' && !sticks && !app.shown) { app.shown = true; return html(r, '<title>Home</title><h1>Home</h1>'); }
    if (!live.delete(token)) { r.writeHead(302, { location: `http://auth.localhost:${authPort}/` }); return r.end(); }
    app.opened.push(path);
    html(r, `<title>Home</title><h1>Welcome back</h1><a href="/home">Home</a><a href="/account">Account</a>${path === '/account' ? '<label>New password<input type="password"></label>' : ''}<dialog>What is new</dialog><script>if (!localStorage.seen) { localStorage.seen = 1; document.querySelector('dialog').showModal(); }</script>`,
      { 'set-cookie': `token=${issue()}; Path=/; HttpOnly` });
  });
  app.url = `http://127.0.0.1:${port}`;
  return app;
}

/** Stands in for the person: opens a hidden browser and does `act` in the first page that login opens. */
const person = act => async dir => {
  const browser = await launchBrowser(dir), newContext = browser.newContext.bind(browser);
  browser.newContext = async () => { const c = await newContext(); c.on('page', p => { act(p).catch(() => {}); }); return c; };
  return browser;
};
const signsIn = person(async page => {
  await page.getByRole('link', { name: 'Verify' }).click();
});

/** Runs the process that holds the sign-in inside this one, so a test can stand in for the person. */
async function holder(t, dir, options) {
  const ended = serveSignIn(dir, options);
  await until(() => signInStatus(dir));
  t.after(async () => { await forgetSession(dir); await ended; });
  return { ended, settled: () => until(async () => { const s = await signInStatus(dir); return s.state !== 'open' && s; }) };
}
const everything = dir => readdirSync(join(dir, '.uxmate'), { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => readFileSync(join(f.parentPath, f.name), 'latin1')).join('\n');

test('signing in once through another site is enough to crawl and walk, and nothing is saved', async t => {
  const app = await startApp(t), dir = tempProject(app.url, { phones: ['iphone-se'], login: [{ type: 'fill', name: 'Email', value: '$UXMATE_EMAIL' }] });
  const config = readState(dir, 'config');
  await assert.rejects(crawl(dir, config), /run "uxmate login"/);
  const { ended, settled } = await holder(t, dir, { launch: signsIn });
  assert.deepEqual((await settled()).state, 'done', 'the window closes by itself');
  const visits = app.authVisits;

  const x = await crawl(dir, config);
  assert.deepEqual(x.pages.map(p => new URL(p.url).pathname).sort(), ['/', '/account', '/home']);
  assert.ok(x.pages.every(p => p.phone.screenshot), 'the phone pass is signed in too');
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [
    step('home', [['account', 'go']], { action: { type: 'goto', url: '/home' }, expect: { role: 'heading', name: 'Welcome back' } }),
    step('account', [], { action: { type: 'click', role: 'link', name: 'Account' } }),
  ] })] });
  const w = await walk(dir, 'w');
  assert.deepEqual([...w.steps, ...w.phone].map(s => s.ok), [true, true, true, true]);
  assert.equal(app.authVisits, visits, 'the sign-in site was never needed again');

  await t.test('no file holds it, and the sign-in site\'s own cookies are not kept at all', async () => {
    const { state } = await readSession(dir, config);
    assert.deepEqual(state.cookies.map(c => c.name), ['token']);
    assert.ok(!everything(dir).includes(state.cookies[0].value));
    if (process.platform !== 'win32') assert.equal(statSync(join(dir, '.uxmate', 'signin.json')).mode & 0o777, 0o600);
  });
  await t.test('only this computer, with the token, can ask for it', async () => {
    const { port } = readState(dir, 'signin');
    for (const query of ['', '?t=wrong']) assert.equal((await fetch(`http://127.0.0.1:${port}/session${query}`)).status, 403);
  });
  await t.test('a workflow about signing in starts signed out', async () => {
    writeState(dir, 'workflows', { workflows: [flow('w', { steps: [step('in', [], { action: { type: 'goto', url: '/login' } })] })] });
    assert.match((await walk(dir, 'w', { screens: ['desktop'] })).steps[0].error, /auth\.localhost.*not an allowed host/);
  });
  await t.test('an expired sign-in is dropped, and says so', async () => {
    app.revoke();
    await assert.rejects(crawl(dir, config), /asked to sign in again/);
    assert.deepEqual([await readSession(dir, config), (await signInStatus(dir)).problem], [null, 'Your app signed you out.']);
  });
  await t.test('a new audit wipes it and ends the process that held it', async () => {
    await beginAudit(dir); await ended;
    assert.equal(await signInStatus(dir), null);
    assert.equal(existsSync(join(dir, '.uxmate', 'signin.json')), false);
  });
});

test('a sign-in that is not finished, or does not last, is explained', async t => {
  const app = await startApp(t), settle = async (url, options) => { const dir = tempProject(url), h = await holder(t, dir, options); return h.settled(); };
  const closes = person(async p => { await p.getByRole('link', { name: 'Verify' }).waitFor(); await p.close(); });
  const forgetful = await startApp(t, { sticks: false });
  const [late, closed, lost] = await Promise.all([
    settle(app.url, { launch: person(async () => {}), wait: 1500 }), settle(app.url, { launch: closes }),
    settle(forgetful.url, { launch: person(async p => { await p.getByRole('link', { name: 'Verify' }).click(); await p.getByRole('heading', { name: 'Home' }).waitFor(); await p.waitForTimeout(5000); await p.close(); }) }),
  ]);
  assert.match(late.problem, /Nobody finished/); assert.match(closed.problem, /window was closed/); assert.match(lost.problem, /asked again in a new window/);
});

test('an app with a public first page waits until the person has signed in', async t => {
  const app = await startApp(t, { open: true }), dir = tempProject(app.url);
  let page; await holder(t, dir, { launch: person(async p => { page = p; }) });
  await until(() => page?.url().startsWith(app.url)); await sleep(2500);
  assert.equal((await signInStatus(dir)).state, 'open');
  await page.goto(`${app.url}/home`); await page.getByRole('link', { name: 'Verify' }).click();
  await until(async () => (await signInStatus(dir)).state === 'done');
});

test('a login form on the first page does not end a sign-in that still works', async t => {
  const app = await startApp(t, { form: true }), dir = tempProject(app.url, { phones: ['iphone-se'], signInUrl: `${app.url}/start` });
  const { settled } = await holder(t, dir, { launch: signsIn });
  assert.equal((await settled()).state, 'done');
  const { pages } = await crawl(dir, readState(dir, 'config'));
  assert.ok(pages.some(p => p.url === `${app.url}/home`), 'the crawl goes on past the form');
  assert.equal((await signInStatus(dir)).state, 'done', 'the sign-in is kept');
  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one', [], { action: { type: 'click', role: 'link', name: 'Home' } })] })] });
  assert.deepEqual((await walk(dir, 'a')).steps.map(s => s.ok), [true]);
  app.revoke(); await assert.rejects(crawl(dir, readState(dir, 'config')), /asked to sign in again/, 'one that ended is still noticed');
});

test('it ends by itself when nothing uses it and no page is open', async t => {
  const app = await startApp(t), dir = tempProject(app.url), { ended } = await holder(t, dir, { launch: signsIn, idle: 300 });
  await Promise.race([ended, sleep(20000).then(() => assert.fail('still holding the sign-in'))]);
});

test('an open live page keeps the sign-in, and restarting the page does not lose it', async t => {
  const app = await startApp(t), dir = tempProject(app.url), page = serveLive(dir);
  await until(() => serving(dir));
  const { ended } = await holder(t, dir, { launch: signsIn, idle: 1500 });
  await until(async () => (await signInStatus(dir))?.state === 'done');
  await sleep(3500);
  await takeOver(dir); await page; await sleep(700);
  assert.equal((await signInStatus(dir))?.state, 'done');
  await ended;
});

test('renewing replaces what was there at sign-in, and keeps out what a walk added', async t => {
  const server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<h1>App</h1>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.close(); server.closeAllConnections(); });
  const browser = await launchBrowser(tempProject()); t.after(() => browser.close());
  const context = await browser.newContext(), page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  /** Stores a token in every way an app might: a key inside the record, two of them, one deeper, or one beside it. */
  const store = (token, more) => page.evaluate(([token, more]) => new Promise((done, failed) => {
    localStorage.token = token; if (more) localStorage.draft = 'hi';
    document.cookie = `session=${token}`;
    const open = (name, stores, fill) => new Promise(ok => { const o = indexedDB.open(name, 1);
      o.onupgradeneeded = () => { for (const [s, keyPath] of stores) o.result.createObjectStore(s, keyPath ? { keyPath } : {}); };
      o.onsuccess = () => { const t = o.result.transaction(stores.map(([s]) => s), 'readwrite'); fill(s => t.objectStore(s)); t.oncomplete = () => { o.result.close(); ok(); }; t.onerror = failed; }; });
    const at = new Date(0);
    open('auth', [['in', 'k'], ['two', ['x', 'y']], ['deep', 'a.b'], ['beside', null]], s => {
      s('in').put({ k: 'user', token }); s('in').put({ k: 'dated', token, at }); s('two').put({ x: 1, y: 'q', token, at }); s('deep').put({ a: { b: 'n' }, token, at }); s('beside').put(token, 'key'); s('beside').put({ token, at }, at);
      if (more) { s('in').put({ k: 'draft' }); s('beside').put('draft', 'draft'); }
    }).then(() => more && open('drafts', [['all', 'id']], s => s('all').put({ id: 1 }))).then(done);
  }), [token, more]);
  const snapshot = () => context.storageState({ indexedDB: true });
  await store('old'); const then = await snapshot();
  assert.match(JSON.stringify(then.origins), /old/);
  await store('new', true); const now = await snapshot();
  assert.match(JSON.stringify(now), /draft/);
  now.cookies.push({ name: 'x', domain: 'other.test' });
  const { state, uses } = renewed({ id: '1', uses: 0, kept: ['127.0.0.1'], state: then }, now);
  assert.deepEqual(state, JSON.parse(JSON.stringify(then).replaceAll('old', 'new')));
  assert.equal(uses, 1);
});

test('being sent to a sign-in page inside a hash-routed app is noticed', async t => {
  const server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<link rel="icon" href="data:,"><h1></h1><script>const go=()=>{if(location.hash==="#/private")location.hash="#/enter";document.querySelector("h1").innerHTML=location.hash==="#/enter"?"<input type=password>":"Home"};onhashchange=go;go()</script>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.close(); server.closeAllConnections(); });
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`);
  const { settled } = await holder(t, dir, { launch: person(async p => { await p.getByRole('heading', { name: 'Home' }).waitFor(); await p.evaluate(() => { location.hash = '#/enter'; }); await p.waitForTimeout(600); await p.evaluate(() => { location.hash = '#/home'; }); }) });
  assert.equal((await settled()).state, 'done');
  const x = await crawl(dir, { ...readState(dir, 'config'), phone: false }, { seeds: ['/#/private'] });
  assert.match(x.skipped[0].reason, /asks to sign in, but the sign-in still works elsewhere/);
});

test('the live page asks for the sign-in, holds the crawl until it is there, and shows the app from inside', async t => {
  const app = await startApp(t), dir = tempProject(app.url, { phones: ['iphone-se'] });
  await beginAudit(dir);
  const ended = serveLive(dir), up = await until(() => serving(dir));
  t.after(async () => { await takeOver(dir); await ended; });
  const browser = await launchBrowser(dir); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(`http://127.0.0.1:${up.port}/?t=${up.token}`);
  await page.getByRole('heading', { name: 'Sign in to Sample project' }).waitFor();
  assert.equal(await page.getByLabel('Sign-in page').inputValue(), app.url);
  // The first window is closed again without signing in. The page says so, and offers another.
  let tries = 0; const opens = (...a) => (tries++ ? signsIn : person(async p => { await p.getByRole('link', { name: 'Verify' }).waitFor(); await p.close(); }))(...a);
  await holder(t, dir, { launch: opens });
  await page.locator('#signin').getByText('The window was closed').waitFor();
  await page.getByLabel('Sign-in page').fill('ftp://nope');
  await page.getByRole('button', { name: /with Chrome|again in Chrome/ }).click();
  await page.locator('#signin').getByText('is not an address to sign in at').waitFor();
  await page.getByLabel('Sign-in page').fill('/enter');
  await page.getByRole('button', { name: /with Chrome|again in Chrome/ }).click();
  await page.locator('#signin').getByText('Over to Chrome').waitFor();
  const [r] = await Promise.all([run(dir, 'crawl'), page.locator('#signin').getByText('You\u2019re in').waitFor()]);
  assert.equal(readState(dir, 'config').signInUrl, `${app.url}/enter`);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /Opened 3 pages/);
  await page.locator('#dock').getByRole('button', { name: 'Switch account' }).waitFor();
  await page.locator('#signin').waitFor({ state: 'hidden' });
  // Switching account happens in the same place, and can be left again.
  await page.getByRole('button', { name: 'Switch account' }).click();
  await page.getByRole('button', { name: 'Sign in with Chrome' }).waitFor();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.locator('#signin').waitFor({ state: 'hidden' });
});

test('choosing to continue signed out lets the audit go on', async t => {
  const app = await startApp(t, { open: true }), dir = tempProject(app.url, { baseUrl: `${app.url}/home`, phone: false });
  await beginAudit(dir);
  const ended = serveLive(dir), up = await until(() => serving(dir)), at = path => `http://127.0.0.1:${up.port}/${path}?t=${up.token}`;
  t.after(async () => { await takeOver(dir); await ended; });
  const state = async () => (await (await fetch(at('live'))).json()).live.signIn.state;
  await until(async () => await state() === 'needed');
  await fetch(at('skip'), { method: 'POST' });
  assert.equal(await state(), 'skipped');

  await t.test('until the agent asks again, which brings the card back and waits', async () => {
    const asked = run(dir, 'login');
    await until(async () => await state() === 'needed');
    await sleep(1500);
    await fetch(at('skip'), { method: 'POST' });
    const r = await asked;
    assert.match(r.out, /Please sign in to your app here: http.*Waiting for the person/s);
  });
});

test('asking for a sign-in shows the card for an app whose first page is public', async t => {
  const app = await startApp(t, { open: true }), dir = tempProject(app.url, { phone: false });
  await beginAudit(dir);
  const ended = serveLive(dir); await until(() => serving(dir));
  t.after(async () => { await takeOver(dir); await ended; });
  const state = async () => (await serving(dir)).live.signIn?.state;
  await until(async () => await state() === 'none');
  const asked = run(dir, 'login');
  await until(async () => await state() === 'needed');
  let page; await holder(t, dir, { launch: person(async p => { page = p; }) });
  await until(() => page?.url().startsWith(app.url));
  await page.goto(`${app.url}/home`); await page.getByRole('link', { name: 'Verify' }).click();
  const r = await asked;
  assert.equal(r.code, 0, r.err); assert.match(r.out, /Signed in/);
  assert.match((await run(dir, 'login')).out, /Already signed in/);
});

test('Chrome opens at the address the person gave, and that page never counts as being signed in', async t => {
  const opened = [], app = createServer((q, r) => {
    opened.push(q.url);
    const inside = /in=1/.test(q.headers.cookie ?? '');
    if (q.url === '/go') { r.writeHead(303, { location: '/', 'set-cookie': 'in=1; Path=/' }); return r.end(); }
    r.writeHead(200, { 'content-type': 'text/html' }); r.end(`<link rel="icon" href="data:,"><h1>${inside ? 'Inside' : 'Welcome'}</h1><a href="/go">Email me a link</a>`);
  });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => { app.close(); app.closeAllConnections(); });
  const url = `http://127.0.0.1:${app.address().port}`, dir = tempProject('http://localhost:1');
  assert.equal((await run(dir, 'init', '--url', url, '--sign-in', '/welcome')).code, 0);
  assert.match((await run(dir, 'init', '--url', url, '--sign-in', 'mailto:me')).err, /not an address/);
  let page; const { settled } = await holder(t, dir, { launch: person(async p => { page = p; }) });
  await until(() => opened.length); await sleep(2500);
  assert.deepEqual([opened, (await signInStatus(dir)).state], [['/welcome'], 'open']);
  await page.getByRole('link').click();
  assert.equal((await settled()).state, 'done');

  // A workflow that opens that page is about signing in, so it starts signed out.
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [step('welcome', [], { action: { type: 'goto', url: '/welcome' }, expect: { role: 'heading', name: 'Welcome' } })] })] });
  writeState(dir, 'config', { ...readState(dir, 'config'), phone: false });
  assert.deepEqual((await walk(dir, 'w')).steps[0].checked, [{ passed: true }]);
});

for (const inPlace of [false, true]) test(`a sign-in that ends partway is noticed ${inPlace ? 'when the form shows at the same address' : 'wherever it shows, and one closed page does not end it'}`, async t => {
  const live = new Set(), app = createServer((q, r) => {
    const send = (body, headers = {}) => { r.writeHead(200, { 'content-type': 'text/html', ...headers }); r.end(`<link rel="icon" href="data:,">${body}`); };
    const go = (location, headers = {}) => { r.writeHead(303, { location, ...headers }); r.end(); };
    if (q.url === '/enter') { live.add('1'); return go('/', { 'set-cookie': 'in=1; Path=/' }); }
    const form = () => send('<h1>Log in</h1><label>Password<input type="password"></label><a href="/enter">Email me a link</a>');
    if (q.url === '/login') return form();
    if (q.url === '/password') return send('<h1>Home</h1><label>New password<input type="password"></label>');
    if (q.url === '/end') { live.clear(); return send('<h1>Ended</h1><a href="/report">Report</a>'); }
    if (!live.has(/in=(\w+)/.exec(q.headers.cookie ?? '')?.[1]) || q.url === '/admin') return inPlace ? form() : go('/login');
    send('<h1>Home</h1><a href="/report">Report</a>');
  });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => { app.close(); app.closeAllConnections(); });
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phone: false });
  const { settled } = await holder(t, dir, { launch: person(p => p.getByRole('link', { name: 'Email me a link' }).click()) });
  const goto = url => step(url.slice(1), [], { action: { type: 'goto', url } }), click = step('report', [], { action: { type: 'click', role: 'link', name: 'Report' } });
  const go = async (...steps) => {
    assert.equal((await settled()).state, 'done');
    writeState(dir, 'workflows', { workflows: [flow('w', { steps: steps.map((s, i) => ({ ...s, next: steps[i + 1] ? [{ to: steps[i + 1].id, label: 'go' }] : [] })) })] });
    return { last: (await walk(dir, 'w')).steps.at(-1), after: await signInStatus(dir) };
  };
  const closed = await go(goto(inPlace ? '/password' : '/admin'));
  if (inPlace) assert.equal(closed.last.ok, true, 'a page to change a password is not a sign-in page'); else assert.match(closed.last.error, /may not be allowed to open it/);
  assert.equal(closed.after.state, 'done');
  for (const steps of [[goto('/end'), click], [goto('/end'), goto('/report')]]) {
    const { last, after } = await go(...steps);
    assert.match(last.error, /asked to sign in again/);
    assert.deepEqual([after.state, after.problem], ['idle', 'Your app signed you out.']);
    await startSignIn(dir);
  }
});

test('a sign-in with several steps at one address is tried again after each step', async t => {
  // The password field goes away before the code is asked for, and the server's session only counts after the code.
  const good = new Set(); let looks = 0;
  const app = createServer((q, r) => {
    const id = /in=(\w+)/.exec(q.headers.cookie ?? '')?.[1];
    if (q.url === '/password') { r.writeHead(200, { 'set-cookie': 'in=half; Path=/' }); return r.end(); }
    if (q.url === '/code') { good.add(id); return r.end(); }
    looks++;
    r.writeHead(200, { 'content-type': 'text/html' });
    r.end(good.has(id) ? '<link rel="icon" href="data:,"><h1>Home</h1>' : `<link rel="icon" href="data:,"><main><input type="password"><button>Next</button></main><script>
      const main = document.querySelector('main'), show = html => { main.innerHTML = html; };
      document.querySelector('button').onclick = async () => { await fetch('/password'); show('<p>One moment</p>'); setTimeout(() => {
        show('<label>Code<input name="code"></label><button>Verify</button>');
        document.querySelector('button').onclick = async () => { await fetch('/code'); show('<h1>Home</h1>'); };
      }, 4000); };</script>`);
  });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => { app.close(); app.closeAllConnections(); });
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`);
  const { settled } = await holder(t, dir, { launch: person(async p => {
    await p.getByRole('button', { name: 'Next' }).click();
    await p.getByLabel('Code').waitFor();
    assert.ok(looks > 1, 'it was tried too early once');
    await p.waitForTimeout(500);
    await p.getByRole('button', { name: 'Verify' }).click();
  }) });
  assert.equal((await settled()).state, 'done');
});
