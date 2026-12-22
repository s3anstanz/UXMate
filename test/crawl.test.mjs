import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startSampleApp } from '../sample-app/server.mjs';
import { crawl } from '../skills/uxmate/scripts/lib/crawl.mjs';
import { openWeb } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { readState, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { tempProject } from './helpers.mjs';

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
