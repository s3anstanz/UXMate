// Tidy Tasks: a small task manager used to try out UXMate. State is in memory.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const wait = ms => new Promise(r => setTimeout(r, ms));

const layout = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Tidy Tasks</title><link rel="icon" href="data:,">
<style>
:root{font:17px/1.5 ui-rounded,"SF Pro Rounded",system-ui,sans-serif;color:#2b1b3d;background:#ffd9c2}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;grid-template-columns:232px 1fr;align-items:start}
header{background:#3d1f5c;min-height:100vh;padding:28px 16px;display:flex;flex-direction:column;gap:4px}header b{color:#fff;font-size:23px;letter-spacing:-.02em;margin:0 12px 22px}header b::before{content:"✓";display:inline-grid;place-items:center;width:28px;height:28px;border-radius:9px;background:#ff7a45;color:#3d1f5c;font-size:17px;margin-right:10px}header a{color:#e6d8f3;text-decoration:none;padding:10px 12px;border-radius:10px;font-weight:600}header a:hover,header a.on{background:#5a3580;color:#fff}
main{max-width:720px;width:calc(100% - 64px);margin:44px 32px;background:#fffaf6;padding:36px 40px;border-radius:24px}h1{font-size:38px;line-height:1.1;letter-spacing:-.03em;margin:0 0 14px}
label{display:block;margin:18px 0;font-weight:600}input,textarea{display:block;font:inherit;font-weight:400;color:inherit;padding:13px 16px;margin-top:6px;width:100%;border:2px solid #bfa9cf;border-radius:12px;background:#fff}input:focus,textarea:focus{outline:3px solid #ff7a45;border-color:#3d1f5c}
button,.button{font:inherit;font-weight:700;background:#d6421a;color:#fff;border:0;border-radius:12px;padding:12px 22px;cursor:pointer;text-decoration:none;display:inline-block}button[type=button]{background:#eadcf5;color:#3d1f5c}main p a{color:#7a2fb0;font-weight:600;margin-right:14px}
ul{list-style:none;padding:0;margin:20px 0 26px}li a{display:block;padding:15px 18px 15px 54px;position:relative;margin-bottom:8px;border-radius:14px;background:#f6e9ff;color:inherit;text-decoration:none;font-weight:600}li a::before{content:"";position:absolute;left:18px;top:17px;width:18px;height:18px;border:2.5px solid #7a2fb0;border-radius:50%}li a.done{color:#6b5a79;text-decoration:line-through;background:#f7f0ea}li a.done::before{content:"✓";background:#7a2fb0;color:#fff;font-size:14px;line-height:18px;text-align:center}
dialog{border:0;border-radius:20px;padding:28px 32px;color:inherit}table{border-collapse:collapse}td,th{padding:12px;text-align:left;white-space:nowrap;border-bottom:2px solid #f0dfd2}.days{display:grid;grid-template-columns:repeat(7,1fr);gap:6px;margin:18px 0}.days i{font-style:normal;background:#f6e9ff;border-radius:10px;min-height:52px;padding:6px 10px;font-size:14px}
@media(max-width:700px){body{grid-template-columns:1fr}header{min-height:0;flex-direction:row;flex-wrap:wrap;padding:14px}header b{margin:0;width:100%}main{width:auto;margin:14px;padding:24px 20px;border-radius:18px}}
</style></head><body><header><b>Tidy Tasks</b><a href="/tasks">Tasks</a><a href="/calendar">Calendar</a><a href="/settings">Settings</a><a href="/login">Sign in</a><a href="/logout">Log out</a></header><main>${body}</main></body></html>`;

export function startSampleApp(port = 4310, { gated = false } = {}) {
  const tasks = new Map([
    [1, { title: 'Book dentist', notes: 'Ask about Tuesday', done: false }],
    [2, { title: 'Send invoice', notes: '', done: true }],
    [3, { title: 'Plan team lunch', notes: 'Twelve people', done: false }],
  ]);
  let nextId = 4;
  const requests = [];

  const list = q => {
    const shown = [...tasks].filter(([, t]) => t.title.toLowerCase().includes(q.toLowerCase()));
    return layout('Tasks', `<h1>Tasks</h1><p>${tasks.size} open tasks</p>
<form action="/tasks"><input name="q" value="${esc(q)}"></form>
<ul>${shown.map(([id, t]) => `<li><a class="${t.done ? 'done' : ''}" href="/tasks/${id}">${esc(t.title)}</a></li>`).join('') || '<li>No matching tasks</li>'}</ul>
<a class="button" href="/tasks/new">New task</a> <button type="button" id="keys">Shortcuts</button>
<dialog id="d"><h2>Shortcuts</h2><p tabindex="0" id="first">N: new task</p><span id="x" style="cursor:pointer">Close</span></dialog>
<script>const d=document.getElementById('d');document.getElementById('keys').onclick=()=>{d.showModal();document.getElementById('first').focus()};
d.addEventListener('cancel',e=>e.preventDefault());d.addEventListener('keydown',e=>{if(e.key==='Tab'||e.key==='Escape')e.preventDefault()});document.getElementById('x').onclick=()=>d.close();</script>`);
  };
  const detail = (id, t) => layout(t.title, `<h1>${esc(t.title)}</h1><form method="post" action="/tasks/${id}">
<label>Title<input name="title" value="${esc(t.title)}" required></label><label>Notes<textarea name="notes" rows="4">${esc(t.notes)}</textarea></label>
<button>Save changes</button></form><p><a href="/tasks/${id}/delete">Delete task</a></p>`);
  const create1 = layout('New task', `<h1>New task: step 1 of 3</h1><form action="/tasks/new/details"><label>Title<input name="title" required></label><button>Next</button></form>`);
  const create2 = q => layout('New task', `<h1>New task: step 2 of 3</h1><form action="/tasks/new/review"><input type="hidden" name="title" value="${esc(q.get('title') ?? '')}"><label>Notes (optional)<textarea name="notes"></textarea></label><button>Next</button></form>`);
  const create3 = q => layout('New task', `<h1>New task: step 3 of 3</h1><p>Title: ${esc(q.get('title') ?? '')}</p><p>Notes: ${esc(q.get('notes') || 'None')}</p>
<form method="post" action="/tasks"><input type="hidden" name="title" value="${esc(q.get('title') ?? '')}"><input type="hidden" name="notes" value="${esc(q.get('notes') ?? '')}"><button>Create task</button></form>`);
  const login = error => layout('Sign in', `<h1>Sign in</h1>${error ? `<p role="alert">${error}</p>` : ''}<form method="post" action="/login"><label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" required></label><button>Sign in</button></form>`);
  const calendar = month => layout('Calendar', `<h1>Calendar</h1><p>Month ${month}</p><div class="days" aria-hidden="true">${Array.from({ length: 28 }, (_, i) => `<i>${i + 1}</i>`).join('')}</div><div id="grid">Three tasks have no date.</div><p><a href="/calendar?month=${month - 1}">Previous</a> <a href="/calendar?month=${month + 1}">Next</a></p><script>document.getElementById('month-grid').textContent='Ready';</script>`);
  const settings = layout('Settings', `<h1>Settings</h1><table><tr><th>Notification</th><th>Email</th><th>Phone</th><th>Desktop</th><th>Weekly summary</th><th>Quiet hours</th></tr><tr><td>Task assigned to me</td><td>On</td><td>Off</td><td>On</td><td>Included</td><td>10 pm to 7 am</td></tr></table><p><a href="https://example.com/help">Help centre</a></p>`);

  const server = createServer(async (req, res) => {
    requests.push({ method: req.method, url: req.url });
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const html = (body, status = 200, headers = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(body); };
    const go = (to, headers = {}) => { res.writeHead(303, { location: to, ...headers }); res.end(); };
    let form = new URLSearchParams();
    if (req.method === 'POST') { let raw = ''; for await (const c of req) raw += c; form = new URLSearchParams(raw); }
    const signedIn = /session=demo/.test(req.headers.cookie ?? '');

    if (path === '/login') {
      if (req.method === 'GET') return html(login());
      if (form.get('email') === 'demo@example.test' && form.get('password') === 'sample-only-pw') return go('/tasks', { 'set-cookie': 'session=demo; HttpOnly; Path=/' });
      return html(login('Error 1'), 401);
    }
    if (gated && !signedIn) return go('/login');
    if (path === '/') return go('/tasks');
    if (path === '/logout') return go('/login', { 'set-cookie': 'session=; Max-Age=0; Path=/' });
    if (path === '/tasks' && req.method === 'GET') return html(list(url.searchParams.get('q') ?? ''));
    if (path === '/tasks' && req.method === 'POST') {
      await wait(500);
      if (!form.get('title')) return html(layout('Error', '<h1>Error 2</h1>'), 400);
      tasks.set(nextId++, { title: form.get('title'), notes: form.get('notes') ?? '', done: false });
      return go('/tasks');
    }
    if (path === '/tasks/new') return html(create1);
    if (path === '/tasks/new/details') return html(create2(url.searchParams));
    if (path === '/tasks/new/review') return html(create3(url.searchParams));
    const m = /^\/tasks\/(\d+)(\/delete)?$/.exec(path);
    if (m && tasks.has(+m[1])) {
      const task = tasks.get(+m[1]);
      if (m[2]) { tasks.delete(+m[1]); return go('/tasks'); }
      if (req.method === 'POST') { task.title = form.get('title') || task.title; return go('/tasks'); }
      return html(detail(+m[1], task));
    }
    if (path === '/calendar') return html(calendar(Number(url.searchParams.get('month')) || 12));
    if (path === '/settings') return html(settings);
    if (path === '/admin') return html(layout('Admin', '<h1>Admin</h1><p>1 workspace</p>'));
    return html(layout('Not found', '<h1>Page not found</h1>'), 404);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`, requests,
      close: () => new Promise(r => { server.close(r); server.closeAllConnections(); }),
    }));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await startSampleApp(Number(process.env.PORT) || 4310, { gated: process.env.GATED === '1' });
  console.log(`Tidy Tasks is running at ${app.url}`);
}
