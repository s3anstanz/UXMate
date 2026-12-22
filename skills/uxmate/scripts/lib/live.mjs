import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openWeb } from './drivers/web.mjs';
import { loadMemory } from './memory.mjs';
import { boardData, serveBoard } from './review.mjs';
import { hasState, readState, stateDir, workflowHash, writeState } from './state.mjs';
import { underway } from './underway.mjs';

const CLI = fileURLToPath(new URL('../uxmate.mjs', import.meta.url));
const MINUTE = 60000;
export const STAGES = ['Read', 'Explore', 'Find', 'Record', 'Review', 'Test'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const changedAt = path => { try { return statSync(path).mtimeMs; } catch { return 0; } };
const jsonIn = folder => { try { return readdirSync(folder).filter(f => f.endsWith('.json')); } catch { return []; } };
const saveLive = (dir, live) => { writeState(dir, 'live', live); chmodSync(join(stateDir(dir), 'live.json'), 0o600); }; // it holds the page's token
const firstShot = dir => join(stateDir(dir), 'live-first.png');

// --- where the audit is ----------------------------------------------------

/** Marks the start of an audit, so the live page ignores what an unfinished earlier one left behind. */
export async function beginAudit(dir) {
  const { run } = loadMemory(dir), live = hasState(dir, 'live') ? readState(dir, 'live') : {};
  // Running init again partway through does not start over while the page is up.
  if (live.run === run && await serving(dir)) return;
  rmSync(firstShot(dir), { force: true });
  saveLive(dir, { ...live, since: Date.now(), run });
}

/** When this audit began: at the last "uxmate init", or when the previous run was saved. */
function auditStart(dir) {
  const saved = join(stateDir(dir), 'runs', String(loadMemory(dir).run - 1));
  return Math.max(hasState(dir, 'live') ? readState(dir, 'live').since : 0, changedAt(saved));
}

const DATA = ['inventory', 'exploration', 'workflows', 'approval', 'assignments', 'memory', 'live'];
/** Changes whenever the board has something new to show. */
const versionOf = (dir, stage, { crawl, walks }) => [stage, ...[crawl, ...walks].filter(Boolean).map(r => `${r.file}:${r.n}`), ...DATA.map(n => changedAt(join(stateDir(dir), `${n}.json`)))].join();
/** The newest change to anything the audit writes. Screenshots count, so a long crawl never looks stuck. */
function lastChange(dir) {
  const root = stateDir(dir), shots = join(root, 'shots');
  const folders = !existsSync(shots) ? [] : [shots, ...readdirSync(shots, { recursive: true, withFileTypes: true }).filter(e => e.isDirectory()).map(e => join(e.parentPath, e.name))];
  const notes = ['proposals', 'results', 'findings'].flatMap(f => jsonIn(join(root, f)).map(n => join(root, f, n)));
  return Math.max(...[...DATA.map(n => join(root, `${n}.json`)), ...notes, ...folders].map(changedAt));
}

const short = title => title.length > 32 ? `${title.slice(0, 30).trimEnd()}…` : title;
const recording = walks => walks.length > 1 ? `Recording ${walks.length} workflows at once`
  : (({ workflow, done, of }) => `Recording “${short(workflow.title)}”: step ${Math.min(done + 1, of)} of ${of}`)(walks[0]);
const exploring = ({ pages, on, done, stopped }) => stopped ? `Exploring stopped early, after ${plural(pages.length, 'screen')}`
  : on ? `Checking the screens on ${on}: ${done + 1} of ${pages.length}` : `Exploring the app: ${plural(pages.length, 'screen')} so far`;

/**
 * Where the audit is, worked out from the files it writes, so no agent has to report anything.
 * `startedRun` is the run the page opened on: once memory has moved past it, that run is finished.
 */
export function progress(dir, startedRun = loadMemory(dir).run) {
  const root = stateDir(dir), run = loadMemory(dir).run;
  const at = (stage, doing, more = {}) => ({ stage, stages: STAGES, doing, ...more });
  if (run > startedRun) return at(STAGES.length, 'The audit is finished', { report: true });
  const since = auditStart(dir), fresh = name => changedAt(join(root, `${name}.json`)) >= since && hasState(dir, name);
  const ios = hasState(dir, 'config') && readState(dir, 'config').platform === 'ios';
  const running = underway(dir, since), { walks } = running;
  // A crawl that stopped early only counts until a later one is saved.
  if (running.crawl?.at < changedAt(join(root, 'exploration.json'))) running.crawl = null;
  if (fresh('assignments')) {
    const { assignments } = readState(dir, 'assignments'), saved = new Set(jsonIn(join(root, 'results')).map(f => f.slice(0, -5)));
    const n = assignments.filter(a => saved.has(a.id)).length;
    return at(5, n < assignments.length ? `Testing: ${n} of ${plural(assignments.length, 'check')} done` : 'Testing is done. Writing the report', { shows: ['exploration', 'workflows'] });
  }
  const shows = ['exploration', 'workflows'].filter(n => fresh(n) || n === 'exploration' && running.crawl);
  const showing = (stage, doing, more) => at(stage, doing, { shows, running, ...more });
  if (fresh('workflows')) {
    const { workflows } = readState(dir, 'workflows'), approval = fresh('approval') ? readState(dir, 'approval') : null;
    if (approval?.status === 'changes_requested') return showing(4, walks.length ? recording(walks) : 'Working on your feedback');
    if (approval?.hash === workflowHash(workflows)) return showing(5, 'Handing out the tests');
    const n = workflows.filter(w => w.steps.some(s => s.screenshot || s.missed) && !walks.some(r => r.workflow.id === w.id)).length;
    if (walks.length) return showing(3, recording(walks), { note: `${n} of ${plural(workflows.length, 'workflow')} recorded so far.${walks.length === 1 && walks[0].on ? ` Now on ${walks[0].on}.` : ''}` });
    return showing(3, n < workflows.length ? `Recording the workflows: ${n} of ${workflows.length} done` : `${plural(n, 'workflow')} recorded. Getting them ready for you`);
  }
  if (running.crawl) return showing(1, exploring(running.crawl));
  if (fresh('exploration')) {
    const found = jsonIn(join(root, 'proposals')).filter(f => changedAt(join(root, 'proposals', f)) >= since).map(f => f.slice(0, -5));
    return showing(2, 'Working out what people come here to do', ios ? {} : { researchers: [['code', 'Code'], ['live', 'Live app'], ['docs', 'Docs and tests']].map(([id, name]) => ({ name, done: found.includes(id) })) });
  }
  if (fresh('inventory')) return showing(1, `Exploring the app. ${plural(readState(dir, 'inventory').items.length, 'part')} found in the code`);
  return showing(0, 'Reading the code');
}

// --- whether anyone could be watching ----------------------------------------

/** Why a browser window opened here would be seen by nobody, or nothing when it can be tried. */
export function noBrowser(env = process.env, platform = process.platform) {
  if (env.CI && env.CI !== 'false') return 'this is a build server';
  if (env.SSH_CONNECTION || env.SSH_TTY) return 'this is a remote session';
  if (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) return 'this machine has no display';
}

/** Opens an address in the person's browser. Resolves to false when the command that opens it fails. */
export function openBrowser(url, platform = process.platform) {
  const [cmd, ...rest] = { darwin: ['open'], win32: ['explorer'] }[platform] ?? ['xdg-open'];
  return new Promise(done => {
    const child = spawn(cmd, [...rest, url], { stdio: 'ignore', detached: true });
    child.once('error', () => done(false));
    // Windows' explorer returns 1 even when it works, and some openers stay running.
    child.once('exit', code => done(code === 0 || platform === 'win32'));
    setTimeout(() => { child.unref(); done(true); }, 3000);
  });
}

// --- the background server -----------------------------------------------------

const address = ({ port, token }, path = '') => `http://127.0.0.1:${port}/${path}?t=${token}`;
async function ask(dir, path, method = 'GET') {
  if (!hasState(dir, 'live')) return null;
  const live = readState(dir, 'live');
  if (!live.port) return null;
  try {
    const r = await fetch(address(live, path), { method, signal: AbortSignal.timeout(2000) });
    return r.ok ? { ...live, ...await r.json() } : null;
  } catch { return null; }
}
/** The page that is up for this project, whether the live server or a review is behind it. */
export const serving = dir => ask(dir, 'live');

/** Asks the live server to step aside, so a review can answer at the same address. */
export async function takeOver(dir) {
  const r = await ask(dir, 'handover', 'POST');
  return r && { port: r.port, token: r.token, watching: r.watching };
}

/** Starts the live server in its own process, at the address it had before if there was one. */
export async function startLive(dir) {
  const up = await serving(dir);
  if (up) return address(up);
  const child = spawn(process.execPath, [CLI, 'live', '--serve', '--dir', dir], { detached: true, stdio: 'ignore', cwd: dir });
  let ended = false;
  child.once('exit', () => { ended = true; }); child.once('error', () => { ended = true; });
  child.unref();
  for (let i = 0; i < 100 && !ended; i++) {
    const r = await serving(dir);
    if (r) return address(r);
    await sleep(100);
  }
  throw new Error('The live page could not start here. The audit does not need it, so carry on.');
}

/** Waits for a browser to load the page. */
export async function wasSeen(dir, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if ((await serving(dir))?.watching) return true;
  return false;
}

/** Takes one picture of the app as it opens, so the page has something real to show from the start. */
async function photographFirst(dir) {
  const config = readState(dir, 'config');
  if (config.platform === 'ios' || existsSync(firstShot(dir))) return;
  const app = await openWeb(dir, config);
  try { await app.start(); await app.screenshot(firstShot(dir)); } finally { await app.close(); }
}

/** Runs inside the background process until the audit is over, a review takes the address, or nobody needs it. */
export async function serveLive(dir, { idle = 30 * MINUTE, after = 10 * MINUTE } = {}) {
  const saved = { since: 0, run: loadMemory(dir).run, ...(hasState(dir, 'live') ? readState(dir, 'live') : {}) };
  // Read every time, because a new audit can start while the page is still up.
  const startedRun = () => { try { return readState(dir, 'live').run; } catch { return saved.run; } };
  let asked = 0, last = null, running, handed = false, close;
  const ended = new Promise(r => { close = r; });
  const now = () => {
    // An agent may be halfway through writing a file. Keep the last good answer until it is whole.
    try { const { running: r = { crawl: null, walks: [] }, ...at } = progress(dir, startedRun()); running = r; last = { ...at, version: versionOf(dir, at.stage, r), changed: lastChange(dir) }; } catch (e) { if (!last) throw e; }
    return { ...last, quiet: Math.max(0, Date.now() - last.changed), first: existsSync(firstShot(dir)) };
  };
  let good = null;
  const server = await serveBoard(dir, {
    port: saved.port, token: saved.token,
    data: () => { try { const live = now(); good = { ...boardData(dir, live, running), live, follow: true }; } catch (e) { if (!good) throw e; } return good; },
    routes: {
      'GET /live': () => { const watching = Date.now() - asked < 5000; return { live: now(), watching }; },
      'GET /pulse': () => { asked = Date.now(); return { live: now() }; },
      'POST /handover': () => { handed = true; setImmediate(close); return { watching: Date.now() - asked < 90000 }; },
      'GET /first': () => existsSync(firstShot(dir)) ? readFileSync(firstShot(dir)) : null,
      'GET /report': () => { for (const f of [join('runs', String(startedRun()), 'report.html'), 'report.html']) if (existsSync(join(stateDir(dir), f))) return readFileSync(join(stateDir(dir), f), 'utf8'); return null; },
    },
  });
  saveLive(dir, { since: saved.since, run: saved.run, port: server.port, token: server.token });
  const started = Date.now();
  let pictured;
  const look = () => {
    if (!existsSync(stateDir(dir))) return close();
    let state; try { state = now(); if (readState(dir, 'live').since !== pictured) { pictured = readState(dir, 'live').since; photographFirst(dir).catch(() => {}); } } catch { return; }
    const unseen = Date.now() - Math.max(asked, started);
    if (state.report ? unseen > after || state.quiet > 4 * idle : unseen > idle && state.quiet > idle) close();
  };
  const watch = setInterval(look, Math.min(5000, idle));
  look();
  await ended;
  clearInterval(watch);
  await server.close(handed);
}
