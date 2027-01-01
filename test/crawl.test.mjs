import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSampleApp } from '../sample-app/server.mjs';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { openWeb } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { flow, step, tempProject } from './helpers.mjs';

const paths = x => x.pages.map(p => new URL(p.url).pathname);

test('crawling the sample app', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempProject(app.url);
  const x = await crawl(dir, readState(dir, 'config'));

  await t.test('finds linked pages with screenshots', () => {
    for (const p of ['/tasks', '/tasks/1', '/tasks/new', '/settings', '/calendar']) assert.ok(paths(x).includes(p), p);
    for (const p of x.pages) assert.ok(existsSync(join(dir, '.uxmate', p.screenshot)), p.screenshot);
    assert.ok(!paths(x).includes('/admin'));
  });
  await t.test('skips risky links without requesting them', () => {
    assert.ok(x.skipped.some(s => s.url.endsWith('/logout') && /risky/i.test(s.reason)));
    assert.ok(!app.requests.some(r => /logout|delete/.test(r.url)));
  });
  await t.test('stops on endless pages and says so', () => {
    assert.equal(paths(x).filter(p => p === '/calendar').length, 4, 'the plain page, then three ?month= pages');
    assert.equal(x.limitHit, true);
  });
  await t.test('only sends GET requests', () => assert.deepEqual([...new Set(app.requests.map(r => r.method))], ['GET']));
  await t.test('records console errors and unlabeled controls', () => {
    assert.ok(x.pages.find(p => p.url.includes('/calendar')).consoleErrors.length);
    assert.ok(x.pages.find(p => p.url.endsWith('/tasks')).controls.some(c => c.role === 'textbox' && c.name === ''));
  });
  await t.test('photographs every page on a phone too, and measures what runs off the side', () => {
    for (const p of x.pages) assert.ok(existsSync(join(dir, '.uxmate', p.phone.screenshot)), p.url);
    assert.ok(x.pages.find(p => p.url.endsWith('/settings')).phone.wide > 600);
    assert.equal(x.pages.find(p => p.url.endsWith('/tasks')).phone.wide, undefined);
  });
  await t.test('saves a valid exploration', () => assert.deepEqual(readState(dir, 'exploration'), x));
});

test('never contacts a host that is not allowed, even by redirect', async t => {
  const hits = [];
  const outside = createServer((q, r) => { hits.push(q.url); r.end('outside'); });
  await new Promise(r => outside.listen(0, '127.0.0.1', r));
  const port = outside.address().port;
  const inside = createServer((q, r) => {
    if (q.url === '/go') { r.writeHead(302, { location: `http://uxmate-outside.test:${port}/redirected` }); return r.end(); }
    if (q.url === '/ok') { r.writeHead(302, { location: '/landed' }); return r.end(); }
    r.setHeader('content-type', 'text/html');
    r.end(`<title>In</title><a href="/go">go</a><a href="/ok">ok</a><a href="http://uxmate-outside.test:${port}/linked">out</a>`);
  });
  await new Promise(r => inside.listen(0, '127.0.0.1', r));
  t.after(() => { inside.close(); outside.close(); });
  const dir = tempProject(`http://127.0.0.1:${inside.address().port}`);
  const x = await crawl(dir, readState(dir, 'config'));
  assert.deepEqual(hits, []);
  assert.equal(x.skipped.filter(s => /not an allowed host/.test(s.reason)).length, 2);
  assert.ok(paths(x).includes('/landed'));
});

test('leaves alone the parts of the app that are off limits, however they are reached', async t => {
  const app = createServer((req, res) => {
    app.seen.push(req.url);
    if (req.url === '/jump') return res.writeHead(302, { location: '/admin/users' }).end();
    if (req.url === '/slide') return res.writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title><script>history.replaceState({}, 0, "/admin/slid")</script>');
    res.writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title><a href="/admin">Admin</a><a href="/admin/users">Users</a><a href="/administer">Other</a><a href="/jump">Jump</a><a href="/slide">Slide</a><button onclick="history.pushState({}, 0, \'/admin/in-page\')">Move</button>');
  });
  app.seen = [];
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const dir = tempProject(`http://127.0.0.1:${app.address().port}`, { phone: false, offLimits: ['/admin/'] });
  const x = await crawl(dir, readState(dir, 'config'), { seeds: ['/admin'] });
  assert.deepEqual(paths(x), ['/', '/administer']);
  assert.ok(!app.seen.some(u => /^\/admin(\/|$)/.test(u)), app.seen.join());
  assert.equal(x.skipped.filter(s => /off limits/i.test(s.reason)).length, 4);
  const driver = await openWeb(dir, readState(dir, 'config'));
  t.after(() => driver.close());
  await driver.start();
  await assert.rejects(driver.act({ type: 'goto', url: '/admin' }), /off limits/);
  await assert.rejects(driver.act({ type: 'click', role: 'link', name: 'Users' }), /off limits/);
  await driver.start();
  await assert.rejects(driver.act({ type: 'click', role: 'button', name: 'Move' }), /off limits/);
  assert.throws(() => writeState(dir, 'config', { ...readState(dir, 'config'), offLimits: ['admin'] }), /a path such as/);
});

test('refuses to start on a host that is not allowed', async () => {
  const dir = tempProject('https://example.com');
  await assert.rejects(crawl(dir, readState(dir, 'config')), /not an allowed host/);
});

test('a stopped app is an error, not an empty map', async () => {
  const dir = tempProject('http://127.0.0.1:9');
  await assert.rejects(crawl(dir, readState(dir, 'config')), /Could not reach/);
});

test('signs in first when login steps are configured, without saving the password', async t => {
  const app = await startSampleApp(0, { gated: true });
  t.after(() => app.close());
  process.env.UXMATE_PASSWORD = 'sample-only-pw';
  const dir = tempProject(app.url, { login: [
    { type: 'goto', url: '/login' },
    { type: 'fill', role: 'textbox', name: 'Email', value: 'demo@example.test' },
    { type: 'fill', role: 'textbox', name: 'Password', value: '$UXMATE_PASSWORD' },
    { type: 'click', role: 'button', name: 'Sign in' },
  ] });
  const x = await crawl(dir, readState(dir, 'config'));
  assert.ok(paths(x).includes('/tasks/1'));
  for (const f of ['config', 'exploration']) assert.ok(!readFileSync(join(dir, '.uxmate', `${f}.json`), 'utf8').includes('sample-only-pw'));
});

test('a repeat crawl keeps marks; seeds reach unlinked pages', async t => {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempProject(app.url, { maxPages: 5 });
  const x = await crawl(dir, readState(dir, 'config'));
  writeState(dir, 'exploration', { ...x, marks: [{ itemId: 'admin', status: 'blocked', reason: 'needs admin' }] });
  const y = await crawl(dir, readState(dir, 'config'), { seeds: ['/admin'] });
  assert.equal(y.marks.length, 1);
  assert.ok(paths(y).includes('/admin'));
  assert.equal(y.pages.length, 5);
});

test('a sign-in in the address is refused, and one for the browser\'s own prompt is never saved', async t => {
  const dir = tempProject(), saved = () => readFileSync(join(dir, '.uxmate', 'config.json'), 'utf8'), before = saved();
  for (const url of ['http://ada:s3cret@localhost:3000', 'http://s3cret@localhost:3000', 'ada:s3cret@localhost:3000', ' http://ada:s3cret@localhost:3000', 'http:/ada:s3cret@localhost:3000', 'http:///ada:s3cret@localhost:3000', 'ht\ntp://ada:s3cret@localhost:3000', '\\\\ada:s3cret@localhost:3000']) for (const key of ['baseUrl', 'signInUrl'])
    assert.throws(() => writeState(dir, 'config', { ...readState(dir, 'config'), [key]: url }), e => e.message.includes(`config.${key} has a user name or password`) && !e.message.includes('s3cret'));
  assert.equal(saved(), before);
  assert.throws(() => writeState(dir, 'config', { ...readState(dir, 'config'), basicAuth: { username: 'ada', password: 's3cret' } }), /name of an environment variable/);

  const wanted = `Basic ${Buffer.from('ada:s3cret').toString('base64')}`;
  const server = createServer((req, res) => req.url === '/away' ? res.writeHead(302, { location: 'http://bob:s3cret@evil.example/x' }).end() : req.headers.authorization === wanted ? res.setHeader('content-type', 'text/html').end(`<title>In</title><h1>Welcome</h1><a href="http://bob:s3cret@${req.headers.host}/next">Next</a><a href="/away">Away</a><script>try { fetch('http://bob:s3cret@localhost/') } catch (e) { console.error(e.message) }</script>`) : res.writeHead(401, { 'www-authenticate': 'Basic realm="App"' }).end('No'));
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  process.env.UXMATE_TEST_PASSWORD = 's3cret'; t.after(() => { delete process.env.UXMATE_TEST_PASSWORD; });
  const config = { ...readState(dir, 'config'), baseUrl: `http://127.0.0.1:${server.address().port}`, phone: false, basicAuth: { username: 'ada', password: '$UXMATE_TEST_PASSWORD' } };
  writeState(dir, 'config', config);
  const { pages } = await crawl(dir, config);
  assert.deepEqual(pages.map(p => [new URL(p.url).pathname, p.title]), [['/', 'In'], ['/next', 'In']]);
  assert.ok(!saved().includes('s3cret')); assert.ok(!readFileSync(join(dir, '.uxmate', 'exploration.json'), 'utf8').includes('s3cret'));

  writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one', [['two', 'Next']], { action: { type: 'goto', url: '/' } }), step('two', [], { action: { type: 'click', role: 'link', name: 'Next' }, expect: { url: '/next' } })] })] });
  await walk(dir, 'a');
  const walked = readFileSync(join(dir, '.uxmate', 'workflows.json'), 'utf8'); assert.match(walked, /"url": "http:\/\/127[^"]*\/next"/); assert.ok(!walked.includes('s3cret'));

  for (const more of [{ action: { type: 'goto', url: 'http://bob:s3cret@localhost/' } }, { expect: { url: 'http://bob:s3cret@localhost/' } }])
    assert.throws(() => writeState(dir, 'workflows', { workflows: [flow('a', { steps: [step('one', [], more)] })] }), /has a user name or password/);
  // Without its variable this stops at once, with no browser left open.
  delete process.env.UXMATE_TEST_PASSWORD; await assert.rejects(crawl(dir, config), /Set the UXMATE_TEST_PASSWORD environment variable first/);

  // A project from before this rule is repaired with a new address.
  writeFileSync(join(dir, '.uxmate', 'config.json'), saved().replace(/"baseUrl": "http:..(.*?)"/, '"baseUrl": "http://ada:s3cret@$1", "signInUrl": "http://ada:s3cret@$1/login"'));
  assert.throws(() => readState(dir, 'config'), /has a user name or password/);
  const old = JSON.parse(saved()); writeFileSync(join(dir, '.uxmate', 'config.json'), JSON.stringify({ ...old, chosen: { baseUrl: old.baseUrl, signInUrl: old.signInUrl } }));
  execFileSync(process.execPath, [fileURLToPath(new URL('../skills/uxmate/scripts/uxmate.mjs', import.meta.url)), 'init', '--url', 'http://localhost:3000'], { cwd: dir });
  assert.equal(readState(dir, 'config').baseUrl, 'http://localhost:3000'); assert.ok(!saved().includes('s3cret'));
});
