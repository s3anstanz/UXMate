import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchRoute, coverage } from '../skills/uxmate/scripts/lib/coverage.mjs';

const item = (id, kind, path, name = id) => ({ id, kind, name, source: 'app.js:1', ...(path ? { path } : {}) });
const page = (url, controls = []) => ({ url: `http://localhost:3000${url}`, title: '', screenshot: '', controls, links: [], consoleErrors: [], failedRequests: [] });

test('dynamic routes match real addresses', () => {
  for (const p of ['/items/:id', '/items/[id]', '/items/{id}', '/items/<int:id>', '/items/$id']) {
    assert.ok(matchRoute(p, '/items/42'), p);
    assert.ok(!matchRoute(p, '/items'), p);
    assert.ok(!matchRoute(p, '/items/42/edit'), p);
  }
  assert.ok(matchRoute('/docs/[...slug]', '/docs/a/b'));
  assert.ok(!matchRoute('/docs/[...slug]', '/docs'));
  assert.ok(matchRoute('/docs/[[...slug]]', '/docs'));
  assert.ok(matchRoute('/(shop)/cart', '/cart'));
  assert.ok(matchRoute('/a.b/', '/a.b') && !matchRoute('/a.b', '/axb'));
});

test('every inventory item lands in exactly one list', () => {
  const inv = { items: [item('home', 'route', '/'), item('detail', 'route', '/items/:id'), item('admin', 'route', '/admin'), item('beta', 'route', '/beta'), item('menu', 'component')] };
  const exp = { pages: [page('/'), page('/items/42'), page('/mystery')], skipped: [], limitHit: false,
    marks: [{ itemId: 'beta', status: 'blocked', reason: 'Needs a feature flag' }, { itemId: 'menu', status: 'reached', reason: '' }] };
  const c = coverage(inv, exp);
  assert.deepEqual([c.reached, c.blocked, c.unreached].map(l => l.map(i => i.id)), [['home', 'detail', 'menu'], ['beta'], ['admin']]);
  assert.ok(c.unreached[0].reason);
  assert.deepEqual(c.undocumented, ['http://localhost:3000/mystery']);
});

test('a static route wins over a dynamic one', () => {
  const inv = { items: [item('detail', 'route', '/items/:id'), item('new', 'route', '/items/new')] };
  const c = coverage(inv, { pages: [page('/items/new')], skipped: [], limitHit: false, marks: [] });
  assert.deepEqual(c.reached.map(i => i.id), ['new']);
  assert.deepEqual(c.unreached.map(i => i.id), ['detail']);
});

test('an unreached route reports why the crawler skipped it', () => {
  const c = coverage({ items: [item('logout', 'route', '/logout')] }, { pages: [], limitHit: false, marks: [], skipped: [{ url: 'http://localhost:3000/logout', reason: 'Risky link' }] });
  assert.equal(c.unreached[0].reason, 'Risky link');
});

test('screens reached by walking a workflow count as reached', () => {
  const c = coverage({ items: [item('review', 'route', '/new/review')] }, { pages: [], skipped: [], limitHit: false, marks: [] }, ['http://localhost:3000/new/review?title=x']);
  assert.deepEqual(c.reached.map(i => i.id), ['review']);
});
