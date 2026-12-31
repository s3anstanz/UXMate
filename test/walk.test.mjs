import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { startSampleApp } from '../sample-app/server.mjs';
import { repeatsNames, walk } from '../skills/uxmate/scripts/lib/walk.mjs';
import { readState, workflowHash, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { failing } from '../skills/uxmate/scripts/lib/standing.mjs';
import { tempProject } from './helpers.mjs';

const step = (id, label, action, next = []) => ({ id, label, ...(action ? { action } : {}), friction: [], next: next.map(to => ({ to, label: 'go' })) });
const flow = (id, steps) => ({ id, title: id, persona: 'New user', goal: 'g', score: 5, confidence: 'high', evidence: [], dissent: [], steps });
async function setup(t, steps, extra) {
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const dir = tempProject(app.url, extra);
  writeState(dir, 'workflows', { workflows: [flow('w', steps)] });
  return { app, dir, saved: () => readState(dir, 'workflows').workflows[0].steps };
}

test('walks sign-in and create, one screenshot per step, without storing the password', async t => {
  process.env.UXMATE_PASSWORD = 'sample-only-pw';
  const { dir, saved } = await setup(t, [
    step('open', 'Open sign in', { type: 'goto', url: '/login' }, ['email']),
    step('email', 'Enter email', { type: 'fill', name: 'Email', value: 'demo@example.test' }, ['pw']),
    step('pw', 'Enter password', { type: 'fill', name: 'Password', value: '$UXMATE_PASSWORD' }, ['in']),
    step('in', 'Sign in', { type: 'click', role: 'button', name: 'Sign in' }, ['new']),
    step('new', 'Start a task', { type: 'click', role: 'link', name: 'New task' }, ['title']),
    step('title', 'Name it', { type: 'fill', name: 'Title', value: 'Buy milk' }),
  ]);
  const r = await walk(dir, 'w');
  assert.deepEqual(r.steps.map(s => s.ok), Array(6).fill(true));
  for (const s of saved()) {
    assert.equal(s.screenshot, `shots/w/${s.id}.png`);
    assert.ok(statSync(join(dir, '.uxmate', s.screenshot)).size > 1000);
  }
  for (const f of readdirSync(join(dir, '.uxmate')).filter(f => f.endsWith('.json'))) {
    assert.ok(!readFileSync(join(dir, '.uxmate', f), 'utf8').includes('sample-only-pw'), f);
  }
});

test('walks each branch from the start', async t => {
  const { dir, app } = await setup(t, [
    step('home', 'Open tasks', { type: 'goto', url: '/tasks' }, ['a', 'b']),
    step('a', 'Open a task', { type: 'click', role: 'link', name: 'Book dentist' }),
    step('b', 'Start a new one', { type: 'click', role: 'link', name: 'New task' }),
  ]);
  const r = await walk(dir, 'w', { screens: ['desktop'] });
  assert.deepEqual(r.steps.map(s => [s.id, s.ok]), [['home', true], ['a', true], ['b', true]]);
  assert.match(r.steps[1].url, /tasks\/1$/);
  assert.match(r.steps[2].url, /tasks\/new$/);
  assert.equal(app.requests.filter(q => q.url === '/tasks').length, 2);
});

test('a loop back to an earlier step does not walk forever', async t => {
  const { dir } = await setup(t, [step('x', 'Tasks', { type: 'goto', url: '/tasks' }, ['y']), step('y', 'Settings', { type: 'goto', url: '/settings' }, ['x'])]);
  assert.deepEqual((await walk(dir, 'w')).steps.map(s => s.ok), [true, true]);
});

test('a missing button fails its step, names the button, and keeps earlier screenshots', async t => {
  const { dir, saved } = await setup(t, [
    step('home', 'Open tasks', { type: 'goto', url: '/tasks' }, ['bad']),
    step('bad', 'Export', { type: 'click', role: 'button', name: 'Export' }, ['after']),
    step('after', 'Never reached'),
  ]);
  const [home, bad, after] = (await walk(dir, 'w')).steps;
  assert.ok(home.ok && !bad.ok && !after.ok);
  assert.match(bad.error, /Export/);
  assert.match(after.error, /not reached/i);
  assert.ok(existsSync(join(dir, '.uxmate', saved()[0].screenshot)));
  assert.equal(saved()[2].screenshot, undefined);
});

test('a pin can point at a heading, a message, or plain words, not only at controls', async t => {
  const bad = (problem, at) => ({ problem, why: 'w', severity: 'low', at });
  const { dir, saved } = await setup(t, [
    { ...step('home', 'Open tasks', { type: 'goto', url: '/tasks' }), friction: [bad('count', { role: 'text', name: '3 open tasks' }), bad('title', { role: 'heading', name: 'Tasks' }), bad('gone', { role: 'text', name: 'Not on this page' })] },
  ]);
  await walk(dir, 'w');
  const [count, title, gone] = saved()[0].friction;
  assert.ok(count.box?.[2] > 0 && title.box?.[2] > 0);
  assert.ok(count.box[1] > title.box[1], 'the count sits below the heading');
  assert.equal(gone.box, undefined);
});

test('a key press that opens a slow page is seen on the new page, not the old one', async t => {
  const { createServer } = await import('node:http');
  const server = createServer((q, r) => setTimeout(() => { r.setHeader('content-type', 'text/html'); r.end(`<title>t</title><h1>${q.url.includes('q=') ? 'Results' : 'Home'}</h1><form action="/find"><input name="q" aria-label="Find"></form>`); }, q.url.includes('q=') ? 400 : 0));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`);
  writeState(dir, 'workflows', { workflows: [flow('w', [step('home', 'Open', { type: 'goto', url: '/' }, ['type']), step('type', 'Type', { type: 'fill', name: 'Find', value: 'milk' }, ['go']),
    { ...step('go', 'Search', { type: 'press', value: 'Enter' }), friction: [{ problem: 'p', why: 'w', severity: 'low', at: { role: 'heading', name: 'Results' } }] }])] });
  const r = await walk(dir, 'w');
  assert.deepEqual(r.steps.map(s => s.error), [undefined, undefined, undefined]);
  const go = readState(dir, 'workflows').workflows[0].steps[2];
  assert.match(go.url, /find\?q=milk/);
  assert.ok(go.friction[0].box, 'the results heading was found');
  assert.ok(go.ms >= 350, `the wait is counted: ${go.ms}`);
});

test('a page that is busy before it moves on is still waited for', async t => {
  const { createServer } = await import('node:http');
  const busy = `event.preventDefault(); const f = this; setTimeout(() => { const from = performance.now(); while (performance.now() - from < 300); f.submit(); })`;
  const server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>t</title><h1>${q.url.includes('q=') ? 'Results' : 'Home'}</h1><form action="/find" onsubmit="${busy}"><input name="q" aria-label="Find"></form>`); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`, { phone: false });
  writeState(dir, 'workflows', { workflows: [flow('w', [step('home', 'Open', { type: 'goto', url: '/' }, ['type']), step('type', 'Type', { type: 'fill', name: 'Find', value: 'milk' }, ['go']),
    step('go', 'Search', { type: 'press', value: 'Enter' })])] });
  await walk(dir, 'w');
  const go = readState(dir, 'workflows').workflows[0].steps[2];
  assert.match(go.url, /find\?q=milk/);
  assert.ok(go.ms >= 250, `the busy time is counted: ${go.ms}`);
});

async function dropdownApp(t, extra) {
  const requests = [];
  const server = createServer((q, r) => { requests.push(q.url); r.setHeader('content-type', 'text/html'); r.end(`<title>t</title><h1>${q.url.includes('stage=won') ? 'Won deals' : 'All deals'}</h1>
<form action="/deals"><label>Stage <select name="stage" onchange="this.form.submit()"><option value="">Any stage</option><option value="won"> Closed
  won </option><option value="lost" disabled>Closed lost</option><option value="gone">Delete all</option></select></label></form>`); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`, { phone: false, ...extra });
  const choose = async (value, more = { role: 'combobox' }) => {
    writeState(dir, 'workflows', { workflows: [flow('w', [step('open', 'Open deals', { type: 'goto', url: '/deals' }, ['pick']), step('pick', 'Choose a stage', { type: 'fill', name: 'Stage', value, ...more })])] });
    return (await walk(dir, 'w')).steps[1];
  };
  return { choose, requests };
}

test('a fill step on a dropdown picks the option by its words or its value, and waits for the page it opens', async t => {
  const { choose } = await dropdownApp(t);
  for (const [value, more] of [['Closed won'], ['won'], ['Closed won', {}]]) {
    const picked = await choose(value, more);
    assert.equal(picked.error, undefined);
    assert.match(picked.url, /stage=won/);
  }
});

test('a dropdown without the wanted option says which ones it has', async t => {
  const { choose } = await dropdownApp(t);
  assert.match((await choose('Archived')).error, /no option "Archived".*Any stage, Closed won, Delete all/);
  assert.match((await choose('Closed lost')).error, /no option "Closed lost"/);
});

test('a dropdown option that deletes is refused unless allowed', async t => {
  const no = await dropdownApp(t);
  assert.match((await no.choose('Delete all')).error, /^Refused "Delete all".*allowDestructive/);
  assert.match((await no.choose('gone')).error, /^Refused "Delete all"/);
  assert.ok(!no.requests.some(u => u.includes('stage=gone')));
  const yes = await dropdownApp(t, { allowDestructive: true });
  assert.match((await yes.choose('Delete all')).url, /stage=gone/);
});

test('a step that was not performed says why in plain words, and forgets it once it works', async t => {
  const { dir, saved } = await setup(t, [step('open', 'Open task', { type: 'goto', url: '/tasks/1' }, ['del']), step('del', 'Delete', { type: 'click', role: 'link', name: 'Delete task' }, ['after']), step('after', 'See the list')]);
  const before = workflowHash(readState(dir, 'workflows').workflows);
  await walk(dir, 'w');
  assert.equal(saved()[0].missed, undefined);
  assert.match(saved()[1].missed, /turned off for this run/);
  assert.match(saved()[2].missed, /earlier step/);
  assert.equal(workflowHash(readState(dir, 'workflows').workflows), before);
  writeState(dir, 'config', { ...readState(dir, 'config'), allowDestructive: true });
  await walk(dir, 'w');
  assert.equal(saved()[1].missed, undefined);
});

test('refuses a delete unless allowed', async t => {
  const steps = [step('open', 'Open task', { type: 'goto', url: '/tasks/1' }, ['del']), step('del', 'Delete', { type: 'click', role: 'link', name: 'Delete task' })];
  const no = await setup(t, steps);
  assert.match((await walk(no.dir, 'w')).steps[1].error, /allowDestructive/);
  assert.ok(!no.app.requests.some(r => r.url.includes('delete')));
  const yes = await setup(t, steps, { allowDestructive: true });
  assert.equal((await walk(yes.dir, 'w')).steps[1].ok, true);
  const direct = await setup(t, [step('del', 'Delete', { type: 'goto', url: '/tasks/1/delete' })]);
  assert.match((await walk(direct.dir, 'w')).steps[0].error, /allowDestructive/);
});

test('an unknown workflow lists the ones that exist', async t => {
  const { dir } = await setup(t, [step('home', 'Open')]);
  await assert.rejects(walk(dir, 'zzz'), /No workflow "zzz".*\bw\b/s);
});

test('a walk measures fields and places friction on the real control', async t => {
  const steps = [step('new', 'New task', { type: 'goto', url: '/tasks/new' })];
  steps[0].friction = [{ problem: 'p', why: 'w', severity: 'low', at: { name: 'Next' } }, { problem: 'q', why: 'w', severity: 'low', at: { name: 'Nowhere' } }];
  const { dir, saved } = await setup(t, steps);
  await walk(dir, 'w');
  const [s] = saved();
  assert.deepEqual([s.fields, s.required], [1, 1]);
  assert.ok(s.ms > 0);
  assert.match(s.url, /tasks\/new$/);
  const [x, y, w, h] = s.friction[0].box;
  assert.ok(x > 0 && y > 0 && w > 0 && h > 0 && x + w < 1 && y + h < 1);
  assert.equal(s.friction[1].box, undefined);
});

test('step time is the app\'s, not the time spent waiting for quiet', async t => {
  const { dir, saved } = await setup(t, [
    step('fast', 'Tasks', { type: 'goto', url: '/tasks' }, ['r']), step('r', 'Review', { type: 'goto', url: '/tasks/new/review?title=x' }, ['slow']),
    step('slow', 'Create', { type: 'click', role: 'button', name: 'Create task' }),
  ]);
  // A busy computer can only add time, so one clean run in three is proof enough.
  const runs = [];
  for (let i = 0; i < 3; i++) {
    await walk(dir, 'w', { screens: ['desktop'] });
    const [fast, , slow] = saved();
    runs.push([fast.ms, slow.ms]);
    if (fast.ms < 450 && slow.ms >= 450 && slow.ms < 950) return;
  }
  assert.fail(`the quick page should take under 450 ms and the slow one 450 to 950, but took ${JSON.stringify(runs)}`);
});

test('a walk records where each click and field was on the screen before it', async t => {
  const { dir, saved } = await setup(t, [
    step('home', 'Open tasks', { type: 'goto', url: '/tasks' }, ['new']),
    step('new', 'New task', { type: 'click', role: 'link', name: 'New task' }, ['title']),
    step('title', 'Title', { type: 'fill', name: 'Title', value: 'Milk' }),
  ]);
  const before = workflowHash(readState(dir, 'workflows').workflows);
  await walk(dir, 'w');
  const [home, click, fill] = saved().map(s => s.action.box);
  assert.equal(home, undefined);
  for (const box of [click, fill]) {
    assert.equal(box.length, 4);
    assert.ok(box.every(n => n >= 0 && n <= 1));
  }
  assert.ok(click[1] > 0.4 && click[0] < 0.4, 'New task is low on the left');
  assert.ok(fill[2] > click[2], 'a text field is wider than a button');
  assert.equal(workflowHash(readState(dir, 'workflows').workflows), before);
});

test('typing only the same values is worth a warning, unless something tells the records apart', () => {
  const w = (values, more = {}) => ({ ...flow('w', values.map((value, i) => step(`s${i}`, 'x', { type: 'fill', name: 'n', value }))), ...more });
  assert.deepEqual([w(['Milk']), w(['Milk', 'Task {unique}']), w(['$PASSWORD']), w(['Milk'], { cleanup: [{ type: 'click' }] }), w([])].map(repeatsNames), [true, false, false, false, false]);
  const typed = (fields, first = '/tasks', config) => repeatsNames(flow('w', [step('go', 'x', { type: 'goto', url: first }), ...fields.map(([name, value, more], i) => step(`s${i}`, 'x', { type: 'fill', name, value, ...more }))]), config);
  assert.deepEqual([typed([['Search tasks', 'Milk']]), typed([['Anything', 'Milk', { role: 'searchbox' }]]), typed([['Title', '']]), typed([['Search tasks', 'Milk'], ['Title', 'Milk']])], [false, false, false, true], 'searching and emptying a field create nothing');
  const account = [['Email', 'a@b.test'], ['Password', 'x']];
  assert.deepEqual([typed(account, '/login'), typed(account, '/signup'), typed([...account, ['Title', 'Milk']], '/login')], [false, true, true], 'signing in creates nothing, but signing up does');
  const more = (...rest) => repeatsNames(flow('w', [step('go', 'x', { type: 'goto', url: '/login' }), ...account.map(([name, value], i) => step(`a${i}`, 'x', { type: 'fill', name, value })), ...rest.map((a, i) => step(`r${i}`, 'x', a))])), invite = { type: 'fill', name: 'Invite by email', value: 'b@x.test' };
  assert.equal(repeatsNames(flow('w', [step('go', 'x', { type: 'goto', url: '/login' }), step('m', 'x', { type: 'fill', name: 'Email', value: 'a@b.test' }), step('n', 'x', { type: 'click', name: 'Next' }), step('c', 'x', { type: 'fill', name: 'Code', value: '123' }), step('v', 'x', { type: 'click', name: 'Verify' }), step('i', 'x', invite)])), true, 'also after signing in with a code');
  assert.deepEqual([more({ type: 'click', name: 'Sign in' }), more({ type: 'click', name: 'Sign in' }, invite), more({ type: 'goto', url: '/team' }, invite)], [false, true, true], 'what is typed after signing in counts');
  const signUp = { type: 'click', name: 'Create account' }, start = (...rest) => repeatsNames(flow('w', [step('go', 'x', { type: 'goto', url: '/login' }), step('up', 'x', signUp), ...rest.map(([name, value], i) => step(`r${i}`, 'x', { type: 'fill', name, value }))]));
  assert.deepEqual([start(...account), start(['Name', 'Ann'], ['Email', 'a{unique}@b.test'], ['Password', 'x'])], [true, false], 'signing up from the sign-in page');
  assert.equal(typed(account, '/start', { baseUrl: 'http://x.test', signInUrl: 'http://x.test/start' }), false, 'the address the person named');
});

test('a problem with a wide heading is marked at its words', async t => {
  const { dir, saved } = await setup(t, [step('home', 'Open tasks', { type: 'goto', url: '/tasks' })]), state = readState(dir, 'workflows');
  state.workflows[0].steps[0].friction = [{ problem: 'It says too little', why: 'w', severity: 'low', at: { role: 'heading', name: 'Tasks' } }]; writeState(dir, 'workflows', state);
  await walk(dir, 'w', { screens: ['desktop'] }); const [, , width, height] = saved()[0].friction[0].box; assert.ok(width > 0 && width < 0.4 && height > 0, String(width));
});

test('every step is also recorded on a phone, with the same comments found there', async t => {
  const { dir, saved } = await setup(t, [
    step('home', 'Open tasks', { type: 'goto', url: '/tasks' }, ['settings']), step('settings', 'Open settings', { type: 'click', role: 'link', name: 'Settings' }),
  ]);
  const state = readState(dir, 'workflows');
  state.workflows[0].steps[1].friction = [{ problem: 'The table runs off a phone screen', why: 'w', severity: 'medium', only: 'phone', at: { role: 'table', name: '' } }];
  writeState(dir, 'workflows', state);
  const before = workflowHash(state.workflows), r = await walk(dir, 'w'), [home, settings] = saved();
  assert.deepEqual([r.steps.map(s => s.ok), r.phone.map(s => s.ok)], [[true, true], [true, true]]);
  assert.equal(home.phone.screenshot, 'shots/w/phone/home.png');
  const png = readFileSync(join(dir, '.uxmate', home.phone.screenshot));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [804, 1388], 'an iPhone 18 Pro-size picture, at twice the pixels so it is sharp');
  assert.ok(settings.action.phoneBox.every(n => n >= 0 && n <= 1));
  assert.equal(home.phone.wide, undefined);
  assert.ok(settings.phone.wide > 600, 'says how wide the page really is');
  const [x, , w] = settings.friction[0].phoneBox;
  assert.ok(w > .7 && Math.abs(x + w - 1) < .01, 'the outline runs to the edge where the table is cut off');
  assert.equal(workflowHash(readState(dir, 'workflows').workflows), before, 'phone pictures do not void an approval');
  assert.deepEqual(r.otherPhones.map(o => o.device.name), ['iPhone 18 Pro Max', 'iPhone SE'], 'the other phones are walked too');
  const se = settings.otherPhones['iphone-se'];
  assert.equal(se.screenshot, 'shots/w/phones/iphone-se/settings.png');
  assert.deepEqual([home.phone.device, se.device], ['iphone-18-pro', 'iphone-se'], 'each picture names the phone that took it');
  const small = readFileSync(join(dir, '.uxmate', se.screenshot));
  assert.deepEqual([small.readUInt32BE(16), small.readUInt32BE(20)], [750, 1096], 'each phone has its own size');
  assert.ok(se.wide > 600 && se.actionBox.every(n => n >= 0 && n <= 1));
  assert.ok(se.boxes[0][2] > .7, 'each phone keeps its own outline of the problem');
  assert.equal(home.otherPhones['iphone-18-pro-max'].wide, undefined);
});

test('a button further down a page much wider than the phone can be tapped', async t => {
  const page = `<!doctype html><title>Wide</title><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><div style="width:1240px;height:20px"></div>${'<p>Row</p>'.repeat(40)}
    <button onclick="document.querySelector('output').textContent='Saved'">Save</button> <button style="margin-left:900px" onclick="document.querySelector('output').textContent='Sent'">Send</button><output></output>`;
  const server = createServer((_, res) => res.end(page)); await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(() => server.close());
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`, { phones: ['iphone-18-pro'] });
  writeState(dir, 'workflows', { workflows: [flow('w', [step('home', 'Open', { type: 'goto', url: '/' }, ['save']), { ...step('save', 'Save', { type: 'click', name: 'Save' }, ['send']), expect: { name: 'Saved' } }, { ...step('send', 'Send', { type: 'click', name: 'Send' }), expect: { name: 'Sent' } }])] });
  const r = await walk(dir, 'w', { screens: ['phone'] }); assert.deepEqual(r.phone.map(s => s.ok), [true, true, true], JSON.stringify(r.phone.map(s => s.error ?? s.missed)));
  assert.ok(readState(dir, 'workflows').workflows[0].steps.slice(1).every(s => s.phone.checked.every(c => c.passed)));
});

test('on a wide page a button under a fixed header is brought out from under it, not the header tapped', async t => {
  const page = `<!doctype html><title>Wide</title><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><header style="position:fixed;top:0;left:0;width:1240px;height:120px;background:#ccc"></header>
    <div style="width:1240px;height:1500px"></div><button style="margin-left:900px" onclick="for(let n=0;n<9;n++)window.scrollBy(0,document.querySelector('#save').getBoundingClientRect().top-50)">Next</button><div style="height:300px"></div><button id="save" style="margin-left:900px" onclick="document.querySelector('output').textContent='Saved'">Save</button><output></output><div style="height:2500px"></div>`;
  const server = createServer((_, res) => res.end(page)); await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(() => server.close());
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`, { phones: ['iphone-18-pro'] });
  writeState(dir, 'workflows', { workflows: [flow('w', [step('home', 'Open', { type: 'goto', url: '/' }, ['next']), step('next', 'Next', { type: 'click', name: 'Next' }, ['save']), { ...step('save', 'Save', { type: 'click', name: 'Save' }), expect: { name: 'Saved' } }])] });
  const r = await walk(dir, 'w', { screens: ['phone'] }); assert.ok(r.phone.every(s => s.ok), JSON.stringify(r.phone)); assert.ok(readState(dir, 'workflows').workflows[0].steps[2].phone.checked[0].passed);
});

test('a tap on a phone page that fits scrolls nothing, and a wide page waits for a button that is not ready', async t => {
  const pages = { '/fits': `<!doctype html><title>Fits</title><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><div style="height:560px"></div>
    <button onclick="menu.hidden=false">Menu</button><div id="menu" hidden><button onclick="document.querySelector('output').textContent='Renamed'">Rename</button></div><output></output><div style="height:2000px"></div><script>addEventListener('scroll',()=>menu.hidden=true)</script>`,
  '/wide': `<!doctype html><title>Wide</title><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><div style="width:1240px;height:1500px"></div><button disabled onclick="document.querySelector('output').textContent='Saved'">Save</button><output></output><script>setTimeout(()=>document.querySelector('button').disabled=false,2500)</script>` };
  const server = createServer((q, res) => res.end(pages[q.url] ?? '')); await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(() => server.close());
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`, { phones: ['iphone-18-pro'] }), go = (id, url, next) => step(id, 'Open', { type: 'goto', url }, next), tap = (id, name, says, next) => ({ ...step(id, name, { type: 'click', name }, next), ...(says ? { expect: { name: says } } : {}) });
  writeState(dir, 'workflows', { workflows: [flow('fits', [go('home', '/fits', ['menu']), tap('menu', 'Menu', '', ['rename']), tap('rename', 'Rename', 'Renamed')]), flow('wide', [go('home', '/wide', ['save']), tap('save', 'Save', 'Saved')])] });
  for (const id of ['fits', 'wide']) { const r = await walk(dir, id, { screens: ['phone'] }); assert.ok(r.phone.every(s => s.ok), JSON.stringify(r.phone.map(s => s.error ?? s.missed))); }
});

test('on a wide page a button that is replaced, pushed away or covered while it gets ready is still tapped, as is a link that wraps, and one never ready fails once', async t => {
  const wide = (late) => `<!doctype html><title>Wide</title><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><div style="width:1240px;height:1500px"></div>
    <main><button disabled onclick="document.querySelector('output').textContent='Saved'">Save</button></main><output></output><div style="height:3000px"></div><script>const old = document.querySelector('main button'); setTimeout(() => { ${late} }, 1200)</script>`;
  const pages = { '/replaced': wide('const b = old.cloneNode(true); b.disabled = false; b.onclick = old.onclick; old.replaceWith(b)'),
    '/pushed': wide("document.querySelector('main').style.cssText = 'overflow-anchor:none;padding-top:1400px'; old.disabled = false"),
    '/redrawn': wide("let n = 0; const main = document.querySelector('main'), draw = setInterval(() => { main.innerHTML = main.innerHTML; if (++n > 200) { clearInterval(draw); const b = main.firstChild; b.disabled = false; } }, 5)"),
    '/covered': wide("document.querySelector('#cover').remove()").replace('disabled ', '').replace('<main>', '<div id="cover" style="position:fixed;inset:0;background:#fff"></div><main>'),
    '/wrapped': wide('').replace(/<button.*<\/button>/, `<p style="width:300px;margin:0">Read this once more now. <a href="#" onclick="document.querySelector('output').textContent='Saved';return false">Save the whole long report</a></p>`),
    '/never': wide('') };
  const ids = ['replaced', 'pushed', 'redrawn', 'covered', 'wrapped', 'never'];
  const server = createServer((q, res) => res.end(pages[q.url] ?? '')); await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(() => server.close());
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`, { phones: ['iphone-18-pro'] });
  writeState(dir, 'workflows', { workflows: ids.map(id => flow(id, [step('home', 'Open', { type: 'goto', url: `/${id}` }, ['save']), { ...step('save', 'Save', { type: 'click', ...(id === 'wrapped' ? { role: 'link', name: 'Save the whole long report' } : { name: 'Save' }) }), expect: { name: 'Saved' } }])) });
  for (const id of ids.slice(0, -1)) { const r = await walk(dir, id, { screens: ['phone'] }); assert.ok(r.phone.every(s => s.ok) && readState(dir, 'workflows').workflows.find(w => w.id === id).steps[1].phone.checked[0].passed, `${id}: ${JSON.stringify(r.phone.map(s => s.error ?? s.missed))}`); }
  const r = await walk(dir, 'never', { screens: ['phone'] }); assert.match(r.phone[1].error, /was not ready for 8 s/);
});

test('config.json can choose which phones to record', async t => {
  const { dir, saved } = await setup(t, [step('home', 'Open tasks', { type: 'goto', url: '/tasks' })], { phones: ['iphone-se'] });
  const r = await walk(dir, 'w');
  assert.equal(r.phoneName, 'iPhone SE', 'the first phone named is the main one');
  assert.deepEqual([r.otherPhones, saved()[0].otherPhones], [[], undefined]);
  writeState(dir, 'config', { ...readState(dir, 'config'), phones: ['iphone-99'] });
  await assert.rejects(walk(dir, 'w'), /No phone "iphone-99". Use one of: iphone-18-pro/);
});

async function menuApp(t) {
  const page = (title, body) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>@media(max-width:600px){nav:not(.open){display:none}}@media(min-width:601px){button{display:none}}</style><button onclick="document.querySelector('nav').classList.add('open')">Menu</button><nav><a href="/about">About</a></nav>${body}`;
  const app = createServer((q, r) => { r.setHeader('content-type', 'text/html'); const title = q.url === '/about' ? 'About' : 'Home'; r.end(page(title, `<h1>${title}</h1>`)); });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  return `http://127.0.0.1:${app.address().port}`;
}
test('a step that only fails on a phone says so, and extra phone taps can get past a menu', async t => {
  const dir = tempProject(await menuApp(t)), steps = [step('home', 'Home', { type: 'goto', url: '/' }, ['about']), step('about', 'About', { type: 'click', role: 'link', name: 'About' })];
  const saved = () => readState(dir, 'workflows').workflows[0].steps;
  writeState(dir, 'workflows', { workflows: [flow('w', steps)] });
  await walk(dir, 'w');
  assert.ok(saved()[1].screenshot);
  assert.match(saved()[1].phone.missed, /No visible link named "About"/);
  assert.equal(saved()[1].phone.screenshot, undefined);
  const state = readState(dir, 'workflows');
  state.workflows[0].steps[1].phoneFirst = [{ type: 'click', role: 'button', name: 'Menu' }];
  writeState(dir, 'workflows', state);
  const r = await walk(dir, 'w', { screens: ['phone'] });
  assert.equal(r.steps, undefined, 'the desktop pictures are left alone');
  assert.ok(existsSync(join(dir, '.uxmate', saved()[1].screenshot)));
  assert.equal(saved()[1].phone.missed, undefined);
  assert.ok(existsSync(join(dir, '.uxmate', saved()[1].phone.screenshot)));
});

test('a project that is not meant for phones can leave them out', async t => {
  const { dir, saved } = await setup(t, [step('home', 'Open tasks', { type: 'goto', url: '/tasks' })], { phone: false });
  assert.equal((await walk(dir, 'w')).phone, undefined);
  assert.equal(saved()[0].phone, undefined);
});

test('a failure on a phone is gone once phones are turned off, and a step the audit may not take never counts as one', async t => {
  const { dir, saved } = await setup(t, [step('open', 'Open', { type: 'goto', url: '/login' }, ['off']), step('off', 'Open sign in', { type: 'goto', url: '/new' })], { offLimits: ['/new'], phones: ['iphone-se'] });
  const state = readState(dir, 'workflows'), broken = { device: 'iphone-se', missed: 'Could not be performed. No link "Menu"' };
  Object.assign(state.workflows[0].steps[0], { phone: broken, otherPhones: { 'iphone-air': broken } }); writeState(dir, 'workflows', state);
  writeState(dir, 'config', { ...readState(dir, 'config'), phone: false });
  assert.deepEqual(failing(state.workflows[0]), ['open on iphone-se', 'open on iphone-se']);
  await walk(dir, 'w');
  assert.match(saved()[1].missed, /^Not performed\..*off limits/); assert.deepEqual(failing({ steps: saved() }), []);
  const away = readState(dir, 'workflows'); away.workflows[0].steps[1].action.url = 'https://example.com/'; writeState(dir, 'workflows', away); await walk(dir, 'w');
  assert.match(saved()[1].missed, /^Not performed\..*another site/);
});

test('expected outcomes are checked after each step, and one that is not seen is reported', async t => {
  const { dir, saved } = await setup(t, [
    { ...step('home', 'Open tasks', { type: 'goto', url: '/tasks' }, ['new']), expect: [{ role: 'heading', name: 'Tasks' }, { name: 'open tasks' }] },
    { ...step('new', 'Start a task', { type: 'click', role: 'link', name: 'New task' }), expect: [{ url: '/tasks/new' }, { name: 'Task saved' }, { role: 'link', name: 'New task', absent: true }] },
  ]);
  const before = workflowHash(readState(dir, 'workflows').workflows);
  const r = await walk(dir, 'w');
  assert.deepEqual(r.outcomes.desktop, { total: 5, passed: 4, failed: [{ step: 'new', expect: '"Task saved" shows', saw: r.outcomes.desktop.failed[0].saw }] });
  assert.match(r.outcomes.desktop.failed[0].saw, /tasks\/new/);
  assert.equal(r.outcomes.phone.passed, 4);
  const [home, next] = saved();
  assert.deepEqual(home.checked, [{ passed: true }, { passed: true }]);
  assert.deepEqual(next.checked.map(c => c.passed), [true, false, true]);
  assert.deepEqual(next.phone.checked.map(c => c.passed), [true, false, true]);
  assert.equal(workflowHash(readState(dir, 'workflows').workflows), before, 'what the walk saw is not part of what was approved');
});

test('a wait step holds until something slow appears, and fails in plain words when it never does', async t => {
  const server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>t</title><h1>Import</h1><p id="s">Working</p><script>setTimeout(() => { document.getElementById("s").textContent = "Import finished" }, 1200)</script>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dir = tempProject(`http://127.0.0.1:${server.address().port}`);
  writeState(dir, 'workflows', { workflows: [flow('w', [
    step('open', 'Open', { type: 'goto', url: '/' }, ['done']),
    { ...step('done', 'Wait for the import', { type: 'wait', role: 'text', name: 'Import finished' }, ['never']), expect: [{ name: 'Working', absent: true }] },
    step('never', 'Wait for a report', { type: 'wait', name: 'Report ready' }),
  ])] });
  const r = await walk(dir, 'w', { screens: ['desktop'] });
  assert.deepEqual(r.steps.map(s => s.ok), [true, true, false]);
  assert.deepEqual(r.outcomes.desktop, { total: 1, passed: 1, failed: [] });
  assert.match(r.steps[2].error, /Waited 15 s, but no text "Report ready" showed/);
});

test('{unique} names each walk\'s records apart, and cleanup removes only those', async t => {
  const create = [
    step('new', 'Start a task', { type: 'goto', url: '/tasks/new' }, ['title']),
    step('title', 'Name it', { type: 'fill', name: 'Title', value: 'Buy milk {unique}' }, ['next']),
    step('next', 'Next', { type: 'click', role: 'button', name: 'Next' }, ['review']),
    step('review', 'Review', { type: 'click', role: 'button', name: 'Next' }, ['save']),
    { ...step('save', 'Create', { type: 'click', role: 'button', name: 'Create task' }), expect: [{ role: 'link', name: 'Buy milk {unique}' }] },
  ];
  const cleanup = [{ type: 'goto', url: '/tasks' }, { type: 'click', role: 'link', name: 'Buy milk {unique}' }, { type: 'click', role: 'link', name: 'Delete task' }];
  const app = await startSampleApp(0);
  t.after(() => app.close());
  const titles = async () => [...(await (await fetch(`${app.url}/tasks`)).text()).matchAll(/href="\/tasks\/\d+">([^<]+)</g)].map(m => m[1]);

  const dir = tempProject(app.url);
  writeState(dir, 'config', { ...readState(dir, 'config'), phones: ['iphone-18-pro'] });
  writeState(dir, 'workflows', { workflows: [flow('w', create)] });
  const kept = await walk(dir, 'w');
  const made = (await titles()).filter(x => x.startsWith('Buy milk'));
  assert.equal(made.length, 2, 'desktop and phone each made one');
  assert.deepEqual([kept.outcomes.desktop.passed, kept.outcomes.phone.passed], [1, 1], 'a check can look for the tagged record');
  assert.notEqual(made[0], made[1]);
  assert.deepEqual(made.map(x => x.slice(9)).sort(), [...kept.desktopNotes.tags, ...kept.phoneNotes.tags].sort());
  assert.equal(readState(dir, 'workflows').workflows[0].steps[1].action.value, 'Buy milk {unique}', 'the workflow keeps {unique}');

  // Without allowCleanup, the delete in cleanup is refused like any other.
  writeState(dir, 'workflows', { workflows: [{ ...flow('w', create), cleanup }] });
  const refused = await walk(dir, 'w', { screens: ['desktop'] });
  assert.match(refused.desktopNotes.cleanup[0].error, /allowDestructive/);
  assert.equal((await titles()).filter(x => x.startsWith('Buy milk')).length, 3);

  writeState(dir, 'config', { ...readState(dir, 'config'), allowCleanup: true });
  const cleaned = await walk(dir, 'w');
  assert.deepEqual([...cleaned.desktopNotes.cleanup, ...cleaned.phoneNotes.cleanup].map(c => c.error), [undefined, undefined]);
  assert.equal((await titles()).filter(x => x.startsWith('Buy milk')).length, 3, 'only this walk\'s records went');
  assert.ok((await titles()).includes('Book dentist'));
});

test('cleanup that does not open the record by its {unique} name is refused', async t => {
  const made = [step('new', 'New', { type: 'goto', url: '/tasks/new' }, ['title']), step('title', 'Name it', { type: 'fill', name: 'Title', value: 'Milk {unique}' })];
  const tries = [
    [made, [{ type: 'click', role: 'link', name: 'Delete task' }], /first click the record/],
    [made, [{ type: 'goto', url: '/tasks/1/delete?tag={unique}' }], /first click the record/],
    [[...made.slice(0, 1), { ...made[1], next: [{ to: 'n1', label: 'go' }] }, step('n1', 'Next', { type: 'click', role: 'button', name: 'Next' }, ['n2']), step('n2', 'Next', { type: 'click', role: 'button', name: 'Next' }, ['save']), step('save', 'Create', { type: 'click', role: 'button', name: 'Create task' })],
      [{ type: 'goto', url: '/tasks' }, { type: 'click', role: 'link', name: 'Milk {unique}' }, { type: 'goto', url: '/tasks/1/delete' }], /allowDestructive/],
    [[step('open', 'Open task', { type: 'goto', url: '/tasks/1' })], [{ type: 'goto', url: '/tasks' }, { type: 'click', role: 'link', name: 'Book dentist{unique}' }], /made nothing/],
  ];
  for (const [steps, cleanup, why] of tries) {
    const { dir, app } = await setup(t, steps, { allowCleanup: true });
    writeState(dir, 'workflows', { workflows: [{ ...readState(dir, 'workflows').workflows[0], cleanup }] });
    const r = await walk(dir, 'w', { screens: ['desktop'] });
    assert.match(r.desktopNotes.cleanup[0].error, why);
    assert.ok(!app.requests.some(q => q.url.includes('delete')), JSON.stringify(cleanup));
  }
});

test('a problem in a web app cannot be placed by an iPhone identifier', async () => {
  const dir = tempProject();
  writeState(dir, 'workflows', { workflows: [flow('w', [{ ...step('home', 'Open', { type: 'goto', url: '/' }), friction: [{ problem: 'p', why: 'w', severity: 'low', at: { accessibilityIdentifier: 'tasks.add' } }] }])] });
  await assert.rejects(walk(dir, 'w'), /accessibilityIdentifier.*require an iOS project/);
  const state = readState(dir, 'workflows'); state.workflows[0].steps[0].friction[0].at = { name: 'Save', container: 'Dialog' }; writeState(dir, 'workflows', state);
  await walk(dir, 'w').catch(e => assert.doesNotMatch(e.message, /iOS project/));
});

test('when signing in fails, the first step does not get the blame', async t => {
  const { dir, saved } = await setup(t, [step('home', 'Open tasks', { type: 'goto', url: '/tasks' })]), config = readState(dir, 'config');
  writeState(dir, 'config', { ...config, login: [{ type: 'goto', url: '/login' }, { type: 'click', role: 'button', name: 'No such button' }] }); const r = await walk(dir, 'w', { screens: ['desktop'] });
  assert.match(r.steps[0].error, /^Signing in with the "login" steps in config\.json did not work: /); assert.match(saved()[0].missed, /^Could not be performed\. Signing in/); assert.deepEqual(failing(readState(dir, 'workflows').workflows[0]), ['home']);
});
