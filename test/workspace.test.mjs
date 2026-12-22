// An audit has to stay in the workspace it was meant for, in a made-up app whose links can switch it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { launchBrowser } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { hasLoginSteps, isOffLimits } from '../skills/uxmate/scripts/lib/safety.mjs';
import { forgetSession, readSession, signInStatus } from '../skills/uxmate/scripts/lib/session.mjs';
import { serveSignIn } from '../skills/uxmate/scripts/lib/signin.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk, walkSteps } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, step, tempProject } from './helpers.mjs';

const north = { role: 'button', name: 'North shop' }, BODY = {
  '/': '<h1>Home</h1><a href="/plain">Plain</a><a href="/people">People</a><a href="/people?team=South">Ada</a><a href="/last">Last</a>',
  '/people': `<h1>People</h1><button onclick="d.hidden=false">New</button><button onclick="document.cookie='team=South; Path=/';location='/plain'">Move</button>
    <div id=d hidden role=dialog style="position:fixed;inset:0;background:#fff"><h2>New person</h2><button onclick="d.hidden=true">Close</button></div>`,
  '/narrow': "<script>if (innerWidth < 600) document.cookie = 'team=South; Path=/'</script>",
  '/bill': '<h1>Bill</h1><a href="https://pay.example.com/invoice/SECRET?s=SECRET">Pay</a><a href="mailto:help@example.com">Help</a>',
};
let server, url, seen = [];
before(async () => {
  server = createServer((q, r) => {
    const { pathname, searchParams } = new URL(q.url, 'http://x'), cookie = q.headers.cookie ?? '';
    const team = /^\/(South)\//.exec(pathname)?.[1] ?? searchParams.get('team') ?? /team=(\w+)/.exec(cookie)?.[1] ?? 'North';
    if (pathname === '/favicon.ico') return r.end();
    seen.push(`${pathname} in ${team}`);
    r.setHeader('content-type', 'text/html');
    if (pathname === '/login') return r.end('<h1>Sign in</h1><input type=password><a href="/in">Enter</a><a href="/in-south">Enter South</a>');
    if (pathname === '/in-south') { r.writeHead(303, { location: '/', 'set-cookie': 'team=South; Path=/' }); return r.end(); }
    if (pathname === '/in') { r.writeHead(303, { location: '/', 'set-cookie': 'in=1; Path=/' }); return r.end(); }
    if (pathname === '/private' && !/in=1/.test(cookie)) { r.writeHead(302, { location: '/login' }); return r.end(); }
    if (searchParams.has('team')) r.setHeader('set-cookie', `team=${team}; Path=/`);
    if (pathname === '/stuck') { r.write(`<button>${team} shop</button>`); return setTimeout(() => r.destroy(), 300); }
    if (pathname === '/bare') return r.end('<button>North shop</button><a href="/bare/new">Add</a>');
    if (pathname === '/bare/new') return r.end('<button>New</button>');
    const label = /^\/label(\/south)?$/.exec(pathname);
    if (label) return r.end(`${label[1] ? '<p>A banner that moves the page down</p>' : ''}<span id=l>${label[1] ? 'South' : 'North'} shop</span><button id=team aria-labelledby=l>▼</button><a href="/label/south">Ada</a>`);
    if (pathname.startsWith('/side')) return r.end(`<nav><button class="team md:flex">${pathname === '/side' ? 'North' : 'South'} shop</button></nav><a href="/side/south">Ada</a>`);
    // Like many apps: some pages leave the workspace out, and phones hide it.
    r.end(`<!doctype html><meta name=viewport content="width=device-width"><title>Shop</title><style>@media (max-width: 600px) { #team { display: none } }</style>${pathname === '/plain' ? '' : `<button id=team>${team} shop</button>`}${BODY[pathname] ?? '<h1>Page</h1>'}`);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const click = name => ({ type: 'click', role: 'button', name }), open = to => ({ type: 'goto', url: to });
const project = extra => { seen = []; const dir = tempProject(url, { phone: false, mustShow: north, ...extra }); return [dir, readState(dir, 'config')]; };
const paths = x => x.pages.map(p => p.url.slice(url.length));

test('a crawl stops at the start when the right workspace is not showing', async () => {
  const [dir, config] = project({ mustShow: { role: 'button', name: 'South shop' } });
  await assert.rejects(crawl(dir, config), /^Error: Stopped: "South shop" does not show in the app/);
  assert.deepEqual([...new Set(seen)], ['/ in North']);
});

test('a crawl stops when a link moves it to another workspace, and says how to leave such links out', async () => {
  const [dir, config] = project();
  await assert.rejects(crawl(dir, config), /no longer shows after .*\/people\?team=South.* add "\?team=" to "offLimits"/);
  assert.ok(seen.includes('/plain in North'), 'a page that never shows the workspace is fine');
  assert.ok(!seen.some(s => s.startsWith('/last')), 'nothing after the link is opened');
  const x = await crawl(dir, { ...config, offLimits: ['?team='] });
  assert.deepEqual(paths(x), ['/', '/plain', '/people', '/last']);
  assert.ok(x.skipped.some(s => s.reason === 'Off limits for this audit'));
});

test('a walk stops when a step moves it, and removes nothing there', async () => {
  const [dir, config] = project({ allowCleanup: true }), notes = {};
  const steps = [step('a', [['b', 'go']], { action: open('/people') }), step('b', [['c', 'go']], { action: click('Move') }), step('c', [], { action: open('/last') })];
  await assert.rejects(walkSteps(dir, config, steps, 'shots/w', { notes, cleanup: [{ type: 'click', role: 'link', name: '{unique}' }] }), /no longer shows after "Step b"/);
  assert.ok(!seen.some(s => s.startsWith('/last')));
  assert.match(notes.cleanup[0].error, /moved to another account or workspace/);
});

test('a cleanup that moves to another workspace stops there', async () => {
  const [dir, config] = project({ allowCleanup: true }), notes = {};
  const cleanup = [open('/people?team=South'), open('/last'), { type: 'click', role: 'link', name: '{unique}' }];
  await assert.rejects(walkSteps(dir, config, [step('a', [], { action: open('/people?made={unique}') })], 'shots/w', { notes, cleanup }), /no longer shows after .*team=South/);
  assert.ok(!seen.some(s => s.startsWith('/last')));
  assert.match(notes.cleanup[0].error, /no longer shows/);
});

test('a crawl stops when a page that fails to open moves it', async () => {
  const [dir, config] = project();
  await assert.rejects(crawl(dir, { ...config, maxPages: 2 }, { seeds: ['/stuck?team=South'] }), /no longer shows after .*\/stuck/);
  const x = await crawl(dir, { ...config, offLimits: ['?team='] }, { seeds: ['/stuck'] });
  assert.ok(x.skipped.some(s => s.url.endsWith('/stuck')), 'a page that only fails is left out');
});

test('a crawl that stops leaves the last one and its pictures as they were', async () => {
  const [dir, config] = project({ phone: true, phones: ['iphone-se'], offLimits: ['?team='] });
  const shots = () => readState(dir, 'exploration').pages.flatMap(p => [p.screenshot, p.phone.screenshot]).map(f => readFileSync(join(dir, '.uxmate', f)));
  await crawl(dir, config);
  const before = readState(dir, 'exploration'), pictures = shots();
  await assert.rejects(crawl(dir, config, { seeds: ['/South/people'] }), /no longer shows/);
  assert.deepEqual([readState(dir, 'exploration'), shots()], [before, pictures]);
  await crawl(dir, config);
  assert.equal(readdirSync(join(dir, '.uxmate', 'shots', 'pages')).length, 1, 'older pictures are removed once a new crawl is saved');
});

test('a crawl stops when a page moves it only on a phone', async () => {
  const [dir, config] = project({ phone: true, phones: ['iphone-se'], offLimits: ['?team='] });
  await assert.rejects(crawl(dir, config, { seeds: ['/narrow'] }), /no longer shows after opening the pages on iPhone SE/);
});

test('a phone walk that ends by only looking is still checked', async () => {
  const [dir, config] = project();
  const steps = [step('a', [['b', 'go']], { action: open('/people') }), step('b', [['c', 'go']], { action: click('Move') }), step('c', [])];
  await assert.rejects(walkSteps(dir, config, steps, 'shots/w', { phone: true }), /no longer shows after "Step c"/);
});

test('a phone walk that fails after moving removes nothing there', async () => {
  const [dir, config] = project({ allowCleanup: true }), notes = {};
  const steps = [step('a', [['b', 'go']], { action: open('/people?made={unique}') }), step('b', [['c', 'go']], { action: click('Move') }), step('c', [], { action: click('Missing') })];
  await assert.rejects(walkSteps(dir, config, steps, 'shots/w', { phone: true, notes, cleanup: [open('/last'), { type: 'click', role: 'link', name: '{unique}' }] }), /no longer shows/);
  assert.ok(!seen.some(s => s.startsWith('/last')));
});

test('a walk that stops saves why, and points at no picture it removed', async () => {
  const [dir] = project(), steps = to => [step('a', [['b', 'go']], { action: open('/people') }), step('b', [['c', 'go']], { action: open(to) }), step('c', [], { action: open('/last') })];
  const saved = () => readState(dir, 'workflows').workflows[0].steps;
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: steps('/plain') })] });
  await walk(dir, 'w');
  assert.ok(saved().every(s => s.screenshot));
  writeState(dir, 'workflows', { workflows: [flow('w', { steps: saved().map(s => s.id === 'b' ? { ...s, action: open('/people?team=South') } : s) })] });
  await assert.rejects(walk(dir, 'w'), /no longer shows/);
  assert.deepEqual(saved().map(s => Boolean(s.screenshot)), [true, false, false]);
  assert.match(saved()[1].missed, /no longer shows/);
  assert.match(saved()[2].missed, /Not reached/);
  assert.ok(existsSync(join(dir, '.uxmate', saved()[0].screenshot)));
});

test('a workspace that is part of the address is noticed, even though the first page still shows the right one', async () => {
  const [dir, config] = project();
  await assert.rejects(crawl(dir, { ...config, offLimits: ['?team='] }, { seeds: ['/South/people'] }), /no longer shows after .*\/South\/people/);
});

test('a renamed workspace is noticed by its id or its place in a sidebar, wherever its name comes from', async () => {
  for (const at of ['/label', '/side']) {
    const [dir, config] = project({ baseUrl: `${url}${at}` });
    await assert.rejects(crawl(dir, config), new RegExp(`no longer shows after .*${at}/south`));
  }
});

test('another button in the place of the workspace is not taken for a renamed one', async () => {
  const [dir, config] = project({ baseUrl: `${url}/bare` });
  assert.deepEqual(paths(await crawl(dir, config)), ['/bare', '/bare/new']);
});

test('a workflow about signing in is checked once it is in', async () => {
  const [dir, config] = project(), link = name => ({ type: 'click', role: 'link', name });
  const steps = to => [step('a', [['b', 'go']], { action: open('/login') }), step('b', [['c', 'go']], { action: link(to) }), step('c', [], { action: open('/last') })];
  assert.deepEqual((await walkSteps(dir, config, steps('Enter'), 'shots/w')).map(s => s.ok), [true, true, true]);
  seen = [];
  await assert.rejects(walkSteps(dir, config, steps('Enter South'), 'shots/w'), /no longer shows after "Step b"/);
  assert.ok(!seen.some(s => s.startsWith('/last')));
});

test('a dialog over the workspace, or a phone that hides it, does not stop a walk', async () => {
  const [dir] = project({ phone: true, phones: ['iphone-se'] });
  writeState(dir, 'workflows', { workflows: [flow('add', { steps: [step('a', [['b', 'go']], { action: open('/people') }), step('b', [['c', 'go']], { action: click('New') }), step('c', [], { action: click('Close') })] })] });
  const { steps, phone } = await walk(dir, 'add');
  assert.deepEqual([...steps, ...phone].map(s => s.ok), Array(6).fill(true));
});

test('a sign-in that a link moved is kept as it was, so the next run starts in the right place', async t => {
  const [dir, config] = project({ baseUrl: `${url}/private` });
  const launch = async d => {
    const browser = await launchBrowser(d), newContext = browser.newContext.bind(browser);
    browser.newContext = async () => { const c = await newContext(); c.on('page', p => p.getByRole('link', { name: 'Enter', exact: true }).click().catch(() => {})); return c; };
    return browser;
  };
  const ended = serveSignIn(dir, { launch });
  t.after(async () => { await forgetSession(dir); await ended; });
  for (const end = Date.now() + 20000; (await signInStatus(dir))?.state !== 'done'; await sleep(50)) assert.ok(Date.now() < end, 'signed in');
  await assert.rejects(crawl(dir, config, { seeds: ['/people?team=South'] }), /no longer shows/);
  assert.ok(!JSON.stringify((await readSession(dir, config)).state).includes('South'));
});

test('an address with a query that moves the person is refused, on one page or on any', () => {
  const at = path => `${url}${path}`, off = (path, ...offLimits) => isOffLimits(at(path), { offLimits });
  assert.deepEqual([off('/people?team=South', '?team='), off('/people?x=1&team=South', '/people?team=South'), off('/#/people?team=South', '?team='), off('/admin/x', '/admin')], [true, true, true, true]);
  assert.deepEqual([off('/people?team=North', '/people?team=South'), off('/people', '?team='), off('/teams?x=1', '/people?team=')], [false, false, false]);
  const [dir, config] = project();
  for (const bad of ['?', '?=x', 'admin']) assert.throws(() => writeState(dir, 'config', { ...config, offLimits: [bad] }), /a path such as/);
});

test('steps that only wait do not count as a way to sign in', () => {
  assert.equal(hasLoginSteps({ login: [{ type: 'wait', ...north }] }), false);
  assert.equal(hasLoginSteps({ login: [{ type: 'goto', url: '/dev-login' }, { type: 'wait', ...north }] }), true);
});

test('a key anywhere in a link to another site is never saved', async () => {
  const [dir, config] = project();
  await crawl(dir, { ...config, offLimits: ['?team='] }, { seeds: ['/bill'] });
  const file = join(dir, '.uxmate', 'exploration.json');
  assert.ok(existsSync(file));
  const saved = readFileSync(file, 'utf8');
  assert.match(saved, /"https:\/\/pay\.example\.com"/);
  assert.doesNotMatch(saved, /SECRET/);
});
