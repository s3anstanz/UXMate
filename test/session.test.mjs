import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { forgetSession, login, readSession } from '../skills/uxmate/scripts/lib/session.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, step, tempDir, tempProject } from './helpers.mjs';

// Saved sign-ins go in the home folder, so give the tests one of their own.
const realHome = process.env.HOME, home = tempDir();
process.env.HOME = process.env.USERPROFILE = home;
delete process.env.UXMATE_EMAIL; delete process.env.UXMATE_PASSWORD;
after(() => { process.env.HOME = realHome; });
const CLI = fileURLToPath(new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url));
const run = (dir, ...args) => new Promise(r => execFile(process.execPath, [CLI, ...args], { cwd: dir }, (e, out, err) => r({ code: e?.code ?? 0, out, err })));
const savedFiles = () => { const f = join(home, '.uxmate', 'sessions'); return existsSync(f) ? readdirSync(f).map(n => join(f, n)) : []; };

/**
 * An app that sends people to a sign-in site on another host, like a hosted single sign-on page.
 * Its token works once: every page replaces it and refuses the old one.
 */
async function startApp(t, { sticks = true } = {}) {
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
  await page.getByRole('button', { name: /signed in/ }).click();
});

test('signing in once through another site is enough to crawl and walk, with no variables set', async t => {
  const app = await startApp(t), dir = tempProject(app.url, { phones: ['iphone-se'], login: [{ type: 'fill', name: 'Email', value: '$UXMATE_EMAIL' }] });
  const config = readState(dir, 'config');
  await assert.rejects(crawl(dir, config), /uxmate login/);
  const { title } = await login(dir, config, { launch: signsIn });
  assert.equal(title, 'Home');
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

  await t.test('and is kept privately, outside the project, without the sign-in site\'s cookies', () => {
    const [file] = savedFiles();
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    const saved = readFileSync(file, 'utf8');
    assert.match(saved, /token-/);
    assert.doesNotMatch(saved, /provider/);
    for (const f of readdirSync(join(dir, '.uxmate')).filter(f => f.endsWith('.json'))) assert.doesNotMatch(readFileSync(join(dir, '.uxmate', f), 'utf8'), /token-/);
  });
  await t.test('and an expired sign-in says so', async () => {
    app.revoke();
    await assert.rejects(crawl(dir, config), /asked to sign in again.*uxmate login/);
  });
  await t.test('and logout forgets it', async () => {
    assert.match((await run(dir, 'logout')).out, /Forgot/);
    assert.equal(readSession(dir, config), undefined);
    assert.match((await run(dir, 'logout')).out, /no saved/);
  });
});

test('worktrees of one project share a sign-in, and other projects do not', async t => {
  const app = await startApp(t), main = tempProject(app.url), config = readState(main, 'config');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: main, stdio: 'pipe' });
  git('init'); git('commit', '--allow-empty', '-m', 'x');
  const tree = join(tempDir(), 'tree');
  git('worktree', 'add', tree);
  mkdirSync(join(tree, 'src'));
  await login(main, config, { launch: signsIn });
  assert.ok(readSession(tree, config));
  assert.ok(readSession(join(tree, 'src'), config));
  assert.equal(readSession(tempProject(app.url), config), undefined);
  assert.equal(readSession(main, { ...config, baseUrl: 'http://localhost:1' }), undefined);
  forgetSession(tree, config);
  assert.equal(readSession(main, config), undefined);
});

test('a sign-in that is not finished, or does not last, is not saved', async t => {
  const before = savedFiles().length;
  const app = await startApp(t), dir = tempProject(app.url), config = readState(dir, 'config');
  await assert.rejects(login(dir, config, { launch: person(async () => {}), timeout: 1500 }), /Nobody finished/);
  await assert.rejects(login(dir, config, { launch: person(async p => { await p.getByRole('link', { name: 'Verify' }).waitFor(); await p.close(); }) }), /window was closed/);
  const forgetful = await startApp(t, { sticks: false }), other = tempProject(forgetful.url);
  await assert.rejects(login(other, readState(other, 'config'), { launch: signsIn }), /asked again in a new window/);
  assert.equal(savedFiles().length, before);
});

test('a workflow about signing in starts signed out', async t => {
  const app = await startApp(t), dir = tempProject(app.url, { phone: false });
  await login(dir, readState(dir, 'config'), { launch: signsIn });
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: [step('in', [], { action: { type: 'goto', url: '/login' } })] })] });
  const [s] = (await walk(dir, 'w')).steps;
  assert.match(s.error, /auth\.localhost.*not an allowed host/);
});
