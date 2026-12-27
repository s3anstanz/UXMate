// Apps that load their data after a click, on a made-up list of records.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { openWeb } from '../skills/uxmate/scripts/lib/drivers/web.mjs';
import { readState } from '../skills/uxmate/scripts/lib/state.mjs';
import { walkSteps } from '../skills/uxmate/scripts/lib/walk.mjs';
import { step, tempProject } from './helpers.mjs';

const PAGES = {
  '/record': `<h1>Orders</h1><button onclick="x.textContent='';fetch('/slow').then(() => fetch('/slow')).then(() => x.textContent='Total 42')">Open record</button><p id=x></p>`,
  '/slow-turns': `<script>requestAnimationFrame = done => setTimeout(done, 600)</script><h1>Orders</h1><button onclick="fetch('/slow').then(() => fetch('/slow')).then(() => x.textContent='Total 42')">Open record</button><button onclick="x.textContent='Nothing to load'">Look</button><p id=x></p>`,
  '/link': `<h1>Orders</h1><button onclick="location='/loading'">Open record</button>`,
  '/loading': `<h1>Orders</h1><p id=x></p><script>setTimeout(() => fetch('/slow?ms=4000').then(() => x.textContent='Total 42'), 50)</script>`,
  '/stream': `<h1>Orders</h1><button onclick="x.textContent='Opened'">Open record</button><button onclick="fetch('/events');x.textContent='Listening'">Listen</button><button onclick="fetch('/forever')">Hang</button><p id=x></p>`,
  '/busy': `<h1>Orders</h1><button onclick="fetch('/slow?ms=2000').then(() => { clearInterval(t); x.textContent='Total 42'; });t=setInterval(() => { for (const end = Date.now() + 300; Date.now() < end;); }, 50)">Open record</button><p id=x></p><script>let t</script>`,
  '/late': `<h1>List</h1><button onclick="setTimeout(()=>{x.innerHTML='<h2>Form</h2><button onclick=&quot;x.textContent=\\'Saved\\'&quot;>Save</button>'},900)">New</button><button onclick="document.title='wrong'">Save</button><div id=x style="position:absolute;inset:0 0 auto 0;background:#fff"></div>`,
  '/behind': `<h1>Shops</h1><p>Harbour Street</p><div role=dialog aria-label=New style="position:fixed;inset:0;background:#fff"><p>Loading</p></div><p style="position:fixed;top:0;right:0;pointer-events:none">Shop saved</p>`,
};
let server, url;
before(async () => {
  server = createServer((q, r) => {
    const { pathname, searchParams } = new URL(q.url, 'http://x');
    if (pathname === '/slow') return setTimeout(() => r.end('ok'), Number(searchParams.get('ms') ?? 700));
    if (pathname === '/forever') return r.write('open');
    if (pathname === '/events') { r.setHeader('content-type', 'text/event-stream'); return r.write('data: 1\n\n'); }
    r.setHeader('content-type', 'text/html'); r.end(PAGES[pathname] ?? '');
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const click = name => ({ type: 'click', role: 'button', name });
async function using(path, act) {
  const dir = tempProject(url, { phone: false }), driver = await openWeb(dir, readState(dir, 'config'));
  try { await driver.goto(path); await act(driver); } finally { await driver.close(); }
}
const words = driver => driver.page.locator('#x').textContent();

test('a click waits for the data it asked for, and for the data that data asked for', () => using('/record', async driver => {
  const { ms } = await driver.act(click('Open record'));
  assert.equal(await words(driver), 'Total 42');
  assert.ok(ms >= 1300, `the app took ${ms} ms, and that is what is reported`);
}));

test('while data loads, the time is the time of the app, however slowly the computer keeps up', async () => {
  await using('/slow-turns', async driver => {
    const { ms: nothing } = await driver.act(click('Look')); assert.ok(nothing < 1500, `${nothing} ms, though the app did nothing for most of it`);
    const { ms } = await driver.act(click('Open record')); assert.equal(await words(driver), 'Total 42'); assert.ok(ms >= 1300, `the app took ${ms} ms`);
  });
  await using('/link', async driver => { const { ms } = await driver.act(click('Open record')); assert.equal(await words(driver), 'Total 42'); assert.ok(ms >= 3900, `the next page took ${ms} ms`); });
});

test('a page that is opened waits for its own data, even when it is slow', () => using('/loading', async driver => {
  assert.equal(await words(driver), 'Total 42');
}));

test('a page too busy to answer is still waited for', () => using('/busy', async driver => {
  await driver.act(click('Open record'));
  assert.equal(await words(driver), 'Total 42');
}));

test('connections that stay open do not hold every click back', () => using('/stream', async driver => {
  const took = async name => { const began = Date.now(); await driver.act(click(name)); return Date.now() - began; };
  assert.ok(await took('Listen') < 6000, 'a stream of events is ignored');
  assert.ok(await took('Hang') >= 8000, 'a request that never ends is given up on');
  assert.ok(await took('Open record') < 6000, 'and is not waited for twice');
}));

test('a side path waits for the steps it shares with the main one', async () => {
  const dir = tempProject(url, { phone: false });
  const r = await walkSteps(dir, readState(dir, 'config'), [
    step('list', [['form', 'go']], { action: { type: 'goto', url: '/late' } }),
    step('form', [['main', 'go'], ['side', 'or']], { action: click('New'), expect: { role: 'heading', name: 'Form' } }),
    step('main', [], { action: click('Save'), expect: { name: 'Saved' } }),
    step('side', [], { action: click('Save'), expect: { name: 'Saved' } }),
  ], 'shots/w');
  assert.deepEqual(r.map(x => x.checked?.[0].passed), [undefined, true, true, true]);
});

test('a shared step whose check fails only on a side path is reported as failing', async () => {
  const dir = tempProject(url, { phone: false });
  let paths = 0;
  const open = async () => {
    const passed = ++paths === 1;
    return { act: async () => ({ ms: 1 }), check: async () => passed ? { passed } : { passed, saw: 'Nothing' }, screenshot: async () => {}, tree: async () => [], size: async () => ({}), location: () => url, logs: () => ({}), close: async () => {} };
  };
  const r = await walkSteps(dir, readState(dir, 'config'), [step('list', [['main', 'go'], ['side', 'or']], { action: { type: 'goto', url: '/' }, expect: { name: 'Ready' } }), step('main'), step('side')], 'shots/w', { open });
  assert.deepEqual(r.map(x => [x.ok, x.checked?.[0].passed]), [[true, false], [true, undefined], [true, undefined]]);
});

test('words behind an open dialog do not count as showing, but a notice above it does', () => using('/behind', async driver => {
  const shows = async name => (await driver.check({ name })).passed;
  assert.deepEqual([await shows('Harbour Street'), await shows('Loading'), await shows('Shop saved')], [false, true, true]);
}));

test('a step that fails leaves a picture of what was on screen', async () => {
  const dir = tempProject(url, { phone: false });
  const [, b] = await walkSteps(dir, readState(dir, 'config'), [step('a', [['b', 'go']], { action: { type: 'goto', url: '/record' } }), step('b', [], { action: click('Nope') })], 'shots/w');
  assert.equal(b.ok, false);
  assert.ok(existsSync(join(dir, '.uxmate', b.failure)));
});
