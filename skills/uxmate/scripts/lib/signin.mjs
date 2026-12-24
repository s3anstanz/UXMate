import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { launchBrowser } from './drivers/web.mjs';
import { verifiedBuild } from './drivers/ios-build.mjs';
import { isBooted, newPhone, removePhone, showPhone, SIGN_IN_PHONE, simctl } from './drivers/simulator.mjs';
import { firstShot, serving } from './live.mjs';
import { asksToSignIn, isAllowed, isSignInAddress } from './safety.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';

const MINUTE = 60000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const snapshot = context => context.storageState({ indexedDB: true }).catch(() => context.storageState());
const belongs = ({ domain }, hosts) => hosts.some(h => domain.startsWith('.') ? `.${h}`.endsWith(domain) : h === domain);

/** A field of a stored record. Playwright writes one that JSON cannot hold as ['o', name, value, ...], or { o: [{ k, v }] } in older versions. */
const fieldOf = (v, name, encoded) => {
  if (!encoded) return v?.[name];
  if (!Array.isArray(v)) return v?.o?.find?.(x => x.k === name)?.v;
  for (let i = 1; i < v.length; i += 2) if (v[i] === name) return v[i + 1];
};
/** What identifies a record in its IndexedDB store: a key beside it, or fields inside it. */
const keyOf = ({ keyPath, keyPathArray }, r) => {
  if ('key' in r || 'keyEncoded' in r) return JSON.stringify(r.key ?? r.keyEncoded);
  const encoded = 'valueEncoded' in r, parts = (keyPathArray ?? [keyPath]).map(p => String(p).split('.').reduce((v, name) => fieldOf(v, name, encoded), encoded ? r.valueEncoded : r.value));
  return parts.includes(undefined) ? null : JSON.stringify(parts);
};
/** The same databases, stores and records as at sign-in, each record as it is now. */
const renewedDatabases = (then, now = []) => then.map(db => ({ ...db, stores: db.stores.map(store => {
  const later = now.find(d => d.name === db.name)?.stores.find(s => s.name === store.name), latest = new Map(later?.records.map(r => [keyOf(later, r), r]));
  latest.delete(null);
  return { ...store, records: store.records.map(r => latest.get(keyOf(store, r)) ?? r) };
}) }));

/**
 * Brings a sign-in up to date after a browser used it. Only stored values that were there at sign-in change,
 * so drafts and settings from one walk do not leak into the next. Cookies are all taken, because an app may split its
 * session over more of them when it renews it.
 */
export function renewed(session, now) {
  const origins = session.state.origins.map(o => {
    const later = now.origins.find(n => n.origin === o.origin), latest = new Map(later?.localStorage.map(x => [x.name, x.value]));
    return { ...o, localStorage: o.localStorage.map(x => ({ name: x.name, value: latest.get(x.name) ?? x.value })), ...(o.indexedDB ? { indexedDB: renewedDatabases(o.indexedDB, later?.indexedDB) } : {}) };
  });
  return { ...session, uses: session.uses + 1, state: { cookies: now.cookies.filter(c => belongs(c, session.kept)), origins } };
}

/** Opens the app again in a clean, hidden browser with the sign-in, to prove it works and see which sites it needs. */
async function tryOut(dir, config, state, url) {
  const browser = await launchBrowser(dir);
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: state, serviceWorkers: 'block' });
    const page = await context.newPage(), contacted = new Set([new URL(config.baseUrl).hostname]), through = new Set();
    page.on('request', r => {
      if (!['document', 'xhr', 'fetch'].includes(r.resourceType())) return;
      const { hostname, host } = new URL(r.url());
      contacted.add(hostname);
      if (r.isNavigationRequest() && r.frame() === page.mainFrame() && !isAllowed(r.url(), config)) through.add(host);
    });
    for (const address of new Set([config.baseUrl, url])) {
      await page.goto(address, { waitUntil: 'load', timeout: 20000 }).catch(e => { if (!/interrupted by another navigation|ERR_ABORTED/.test(e.message)) throw e; });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    }
    if (await asksToSignIn(page, config)) return null;
    await page.screenshot({ path: firstShot(dir) }).catch(() => {}); // for the live page
    // Leave out what the app does not need, such as cookies for the person's Google account.
    const kept = [...contacted], now = await snapshot(context);
    return { id: randomBytes(8).toString('hex'), uses: 0, origin: new URL(config.baseUrl).origin, kept, through: [...through], home: page.url(),
      state: { cookies: now.cookies.filter(c => belongs(c, kept)), origins: now.origins.filter(o => kept.includes(new URL(o.origin).hostname)) } };
  } finally { await browser.close(); }
}

/** What the page asks for right now. Signing in can take several steps at one address, so the address alone is not enough. */
const glance = page => page.evaluate(() => {
  const shown = [...document.querySelectorAll('h1, h2, input, select, textarea')].filter(e => e.checkVisibility?.() ?? e.offsetParent);
  return shown.map(e => /^H/.test(e.tagName) ? e.innerText.replace(/\d+/g, '#') : [e.tagName, e.type, e.name, e.id].join(' ')).join('\n'); // no values, and no ticking clocks
}).catch(() => '');

/**
 * Opens a window where the person signs in however the app asks: password, code, link or single sign-on. They drive
 * it, so it may visit any site. It closes by itself once they are past the sign-in page and the sign-in is shown to work.
 */
async function signInWindow(dir, config, { launch, wait, confirmed, stopped, tell, check }) {
  const browser = await launch(dir, { window: true });
  try {
    const context = await browser.newContext({ viewport: null });
    let asked = false;
    // Single sign-on can pass through its page too quickly to be seen by looking now and then.
    context.on('page', p => p.on('framenavigated', f => { if (f === p.mainFrame() && /^https?:/.test(f.url()) && (!isAllowed(f.url(), config) || isSignInAddress(f.url(), config))) asked = true; }));
    const first = await context.newPage();
    const start = config.signInUrl ?? config.baseUrl;
    try { await first.goto(start, { timeout: 20000 }); }
    catch (e) { if (/ERR_CONNECTION|ERR_NAME|ERR_ADDRESS/.test(e.message)) throw new Error(`Could not reach ${start}. Is the app running, and is that the right address?`, { cause: e }); }
    await first.bringToFront().catch(() => {});
    let steady = null, tried = null;
    for (const end = Date.now() + wait; ; await sleep(250)) {
      if (stopped()) return null;
      if (!browser.isConnected() || !context.pages().length) throw new Error(tried ? 'You signed in, but the app asked again in a new window. It may keep the sign-in only in the one tab, which cannot be reused.' : 'The window was closed before you were signed in.');
      if (Date.now() > end) throw new Error('Nobody finished signing in.');
      let inside = null, wall = false;
      for (const page of context.pages()) {
        if (!/^https?:/.test(page.url())) continue;
        // A page that is loading or closing cannot answer. It is asked again shortly.
        const at = await asksToSignIn(page, config).catch(() => true);
        if (at) wall = asked = true; else inside = page;
      }
      const sure = confirmed();
      if (!sure && (!inside || wall)) { steady = null; continue; }
      const url = inside?.url() ?? config.baseUrl, step = `${url}\n${inside ? await glance(inside) : ''}`;
      if (steady?.step !== step) steady = { step, since: Date.now() };
      // An app whose first page is public waits until the person has been to its sign-in page, or says they are in.
      if (!sure && (!asked || tried === step || Date.now() - steady.since < 1500)) continue;
      tried = step;
      check(true);
      const session = await tryOut(dir, config, await snapshot(context), url).finally(() => check(false));
      if (session) return session;
      tell('Your app still asks to sign in. Finish in the Chrome window.');
    }
  } finally { await browser.close().catch(() => {}); }
}

/** Gives up on something that may never answer, such as a picture of a simulator that the person just closed. */
const within = (ms, work) => { let timer; return Promise.race([work, new Promise((_, fail) => { timer = setTimeout(() => fail(Error('It took too long')), ms); })]).finally(() => clearTimeout(timer)); };

/**
 * Starts the simulator once more and pictures the app for the live page. A restart is the only thing that also clears what iOS
 * was asking over the app, so this shows what every walk starts from. An app that just opened shows its launch screen first,
 * which is still too, so this gives it some seconds, and more when it keeps moving. The sign-in never depends on it: without a
 * new picture the one from before goes, because it can show another account.
 */
async function pictureAfresh(phone, sim, bundleId, path, { stopped, pause, patience }) {
  const next = `${path}.new.png`;
  let last;
  try {
    await within(patience * 6, sim('bootstatus', phone, '-b'));
    await within(patience * 2, sim('launch', phone, bundleId));
    for (let n = 1, same = 0; n <= 15 && !(n > 6 && same > 1) && !stopped(); n++) {
      await sleep(pause);
      await within(patience, sim('io', phone, 'screenshot', next));
      const now = readFileSync(next);
      same = last?.equals(now) ? same + 1 : 0; last = now;
    }
  } catch { /* closed by hand, or too slow: the last picture has to do */ }
  rmSync(next, { force: true });
  if (stopped()) return;
  if (last) writeFileSync(path, last); else rmSync(path, { force: true });
}

/**
 * Opens the app on a simulator of its own, where the person signs in by hand. Nothing here can tell that they are in, so
 * they say so. The simulator is then turned off and kept, and every walk works on a copy of it.
 */
async function signInPhone(dir, { ios }, { sim = simctl, show = showPhone, verify = verifiedBuild, wait, pause = 1000, patience = 10000, confirmed, stopped, check, keep }) {
  check('starting');
  const build = verify(dir, ios), phone = await newPhone(SIGN_IN_PHONE, ios, sim);
  let session = null;
  try {
    keep(phone);
    await sim('install', phone, build.app);
    await sim('launch', phone, build.bundleId, ...(ios.resetStrategy === 'fixture' ? ios.fixtureArguments ?? [] : []));
    await show(phone);
    check(false);
    confirmed(); // an answer from before the app was open does not count
    for (const end = Date.now() + wait; !confirmed(); await sleep(500)) {
      if (stopped()) return null;
      if (Date.now() > end) throw new Error('Nobody finished signing in.');
      if (!await isBooted(phone, sim)) throw new Error('The simulator was closed before you were signed in.');
    }
    check(true);
    // Only a simulator that is off can be copied. The person may have closed it by hand, which is just as good.
    const turnOff = async () => {
      await sim('terminate', phone, build.bundleId).catch(() => {});
      await sim('shutdown', phone).catch(async e => { if (await isBooted(phone, sim)) throw e; });
    };
    await turnOff();
    await pictureAfresh(phone, sim, build.bundleId, firstShot(dir), { stopped, pause, patience });
    if (stopped()) return null;
    await turnOff();
    session = { id: randomBytes(8).toString('hex'), uses: 0, phone };
    return session;
  } finally {
    check(false);
    if (!session) { await removePhone(phone, sim).catch(() => {}); keep(undefined); }
  }
}

/**
 * Runs in a background process: opens the window, then holds the sign-in in memory. It ends, and the sign-in with it,
 * when the audit finishes, a new one begins, or nothing has used it for a while and no page is open.
 */
export async function serveSignIn(dir, { launch = launchBrowser, phone = {}, wait = 10 * MINUTE, idle = 30 * MINUTE } = {}) {
  const token = randomBytes(24).toString('base64url'), file = join(stateDir(dir), 'signin.json');
  // A process that was stopped could not clean up. Its simulator is still signed in, so it goes before a new one is made.
  const left = hasState(dir, 'signin') ? readState(dir, 'signin').phone : undefined;
  let session = left ? { phone: left } : null, busy = null, checking = false, problem = '', sure = false, over = false, used = Date.now(), close;
  const ended = new Promise(r => { close = () => { over = true; r(); }; });
  let opened = '', restart = false;
  const save = kept => { writeState(dir, 'signin', { port: server.address().port, token, ...(kept ? { phone: kept } : {}) }); chmodSync(file, 0o600); };
  const keep = kept => { if (existsSync(stateDir(dir))) save(kept); };
  /** A sign-in on a simulator is only gone once that simulator is. */
  const forget = async old => { if (old?.phone) { await removePhone(old.phone, phone.sim).catch(() => {}); keep(undefined); } };
  const open = () => {
    const at = readState(dir, 'config').signInUrl;
    // A different address closes the window that is open and starts again there.
    if (busy) { restart ||= at !== opened; return; }
    opened = at; restart = false;
    const old = session; session = null; problem = ''; sure = false;
    const config = readState(dir, 'config'), ask = config.platform === 'ios' ? signInPhone : signInWindow;
    busy = forget(old).then(() => ask(dir, config, { ...phone, keep, tell: text => { problem = text; }, check: on => { checking = on; }, launch, wait, stopped: () => over || restart, confirmed: () => { const was = sure; sure = false; return was; } }))
      .then(s => { session = s; problem = ''; used = Date.now(); }, e => { problem = e.message.split('\n')[0]; }).finally(() => { busy = null; if (restart && !over) open(); });
  };
  const routes = {
    'GET /status': () => ({ state: busy ? 'open' : session ? 'done' : 'idle', checking, problem, id: session?.id }),
    'GET /session': () => { used = Date.now(); return session ?? {}; },
    'POST /open': () => { open(); return {}; },
    'POST /confirm': () => { sure = true; return {}; },
    'POST /renew': ({ id, now }) => { used = Date.now(); if (session?.id === id) session = renewed(session, now); return {}; },
    // A browser that lost a race for a fresh token says it expired. Believe it only if nobody has renewed it since.
    'POST /expire': ({ id, uses }) => { if (session?.id === id && session.uses === uses) { session = null; problem = 'Your app signed you out.'; } return {}; },
    'POST /stop': () => { setImmediate(close); return {}; },
  };
  const server = createServer(async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      const url = new URL(req.url, 'http://127.0.0.1'), route = routes[`${req.method} ${url.pathname}`];
      if (url.searchParams.get('t') !== token || req.headers.host !== `127.0.0.1:${server.address().port}`) return send(403, {});
      if (!route) return send(404, {});
      let raw = '';
      for await (const chunk of req) raw += chunk;
      send(200, route(raw ? JSON.parse(raw) : {}));
    } catch { if (!res.writableEnded) send(500, {}); }
  });
  await new Promise((r, j) => { server.once('error', j); server.listen(0, '127.0.0.1', r); });
  save(left);
  open();
  const watch = setInterval(async () => {
    if (!existsSync(stateDir(dir))) return close();
    // An open page counts as use, so the sign-in outlasts the moment in which the page restarts.
    if (await serving(dir)) used = Date.now();
    else if (!busy && Date.now() - used > idle) close();
  }, Math.min(5000, idle / 3));
  await ended;
  clearInterval(watch);
  await busy; await forget(session); session = null;
  try { if (readState(dir, 'signin').token === token) rmSync(file, { force: true }); } catch { /* already gone */ }
  await new Promise(r => { server.close(r); server.closeIdleConnections(); setTimeout(() => server.closeAllConnections(), 300).unref(); });
}
