import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { codeVersion } from './code.mjs';
import { forgetYes } from './designing.mjs';
import { fileURLToPath } from 'node:url';
import { hasLooked, isElsewhere, isOtherSite, onlySignIn, readAddress, testInstead } from './address.mjs';
import { auditStart, isFresh } from './audit.mjs';
import { SIGN_IN_PHONE } from './drivers/simulator.mjs';
import { openWeb } from './drivers/web.mjs';
import { isRecorded } from './evidence.mjs';
import { keepUnfinished } from './finish.mjs';
import { loadMemory } from './memory.mjs';
import { hasLoginSteps } from './safety.mjs';
import { confirmSignIn, forgetSession, setSignInUrl, signInStatus, startSignIn } from './session.mjs';
import { clearOldRecordings } from './recordings.mjs';
import { boardData, serveBoard } from './review.mjs';
import { loadLine, wasDesignOnly } from './line.mjs';
import { reviewData, reviewRoutes, roundOf, TAB } from './reviewing.mjs';
import { hasState, readState, stateDir, workflowHash, writeState } from './state.mjs';
import { pace } from './pace.mjs';
import { countOf, foundSoFar, testing } from './testing.mjs';
import { underway } from './underway.mjs';
import { forgetUse } from './using.mjs';

const CLI = fileURLToPath(new URL('../uxmate.mjs', import.meta.url));
const MINUTE = 60000;
export const STAGES = ['Read the code', 'Explore the app', 'Find workflows', 'Record them', 'Your review', 'Test'];
/** A review of only a design system has no workflows, and nothing to test. */
const DESIGN_STAGES = ['Read the code', 'Explore the app', 'Build the design system', 'Your review'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const changedAt = path => { try { return statSync(path).mtimeMs; } catch { return 0; } };
const jsonIn = folder => { try { return readdirSync(folder).filter(f => f.endsWith('.json')); } catch { return []; } };
const saveLive = (dir, live) => { writeState(dir, 'live', live); chmodSync(join(stateDir(dir), 'live.json'), 0o600); }; // it holds the page's token
export const firstShot = dir => join(stateDir(dir), 'live-first.png');

// --- where the audit is ----------------------------------------------------

/** Whether running init now goes on with the audit whose page is up, and does not start one. */
export async function goesOn(dir) {
  const { run } = loadMemory(dir), live = hasState(dir, 'live') ? readState(dir, 'live') : {};
  // A review that ended without tests is over, though its run never was, and one of only a design system never becomes an audit.
  let ended = false; try { ended = wasDesignOnly(dir) || loadLine(dir).told && !isFresh(dir, 'assignments'); } catch { /* damaged, and removed when the next one begins */ }
  return !ended && live.run === run && Boolean(await serving(dir));
}

/**
 * Marks the start of an audit, so the live page ignores what an unfinished earlier one left behind.
 * Resolves to how many workflows it kept from that one, to compare with.
 */
export async function beginAudit(dir) {
  if (await goesOn(dir)) return 0;
  const live = hasState(dir, 'live') ? readState(dir, 'live') : {};
  // What an earlier audit left may be damaged. That never stops a new one.
  let kept = 0; try { kept = keepUnfinished(dir); } catch {}
  try { clearOldRecordings(dir); } catch {}
  rmSync(firstShot(dir), { force: true });
  rmSync(join(stateDir(dir), 'line.json'), { force: true }); forgetYes(dir); forgetUse(dir); // nobody is working on what was sent then
  rmSync(join(stateDir(dir), 'looks.json'), { force: true }); // what an earlier audit looked at proves nothing about this one
  await forgetSession(dir); // a sign-in lasts for one audit
  saveLive(dir, { ...live, since: Date.now(), run: loadMemory(dir).run, skipSignIn: false });
  // Files are dated by a clock that can run a few milliseconds behind, so without this, something saved right away could look older than the audit.
  await new Promise(done => setTimeout(done, 10));
  return kept;
}

const DATA = ['inventory', 'exploration', 'looks', 'workflows', 'approval', 'assignments', 'memory', 'live', 'line', 'design-ask'];
/** Changes whenever the board has something new to show. */
const versionOf = (dir, stage, { crawl, walks }) => [stage, ...[crawl, ...walks].filter(Boolean).map(r => `${r.file}:${r.n}`), ...DATA.map(n => changedAt(join(stateDir(dir), `${n}.json`))), codeVersion(dir),
  ...(stage === 5 ? ['results', 'findings'].flatMap(f => jsonIn(join(stateDir(dir), f)).map(n => `${n}:${changedAt(join(stateDir(dir), f, n))}`)) : [])].join();
/** The newest change to anything the audit writes. Screenshots count, so a long crawl never looks stuck. */
function lastChange(dir) {
  const root = stateDir(dir), shots = join(root, 'shots');
  const folders = !existsSync(shots) ? [] : [shots, ...readdirSync(shots, { recursive: true, withFileTypes: true }).filter(e => e.isDirectory()).map(e => join(e.parentPath, e.name))];
  const notes = ['proposals', 'results', 'findings'].flatMap(f => jsonIn(join(root, f)).map(n => join(root, f, n)));
  // The page itself writes live.json, so only the start of the audit in it counts.
  return Math.max(auditStart(dir), ...[...DATA.filter(n => n !== 'live').map(n => join(root, `${n}.json`)), ...notes, ...folders].map(changedAt));
}

const short = title => title.length > 32 ? `${title.slice(0, 30).trimEnd()}…` : title;
const recording = walks => walks.length > 1 ? `Recording ${walks.length} workflows at once`
  : (({ workflow, done, of }) => `Recording “${short(workflow.title)}”: step ${Math.min(done + 1, of)} of ${of}`)(walks[0]);
const exploring = ({ pages, on, done, stopped }) => stopped ? `Exploring stopped early, after ${plural(pages.length, 'screen')}`
  : on ? `Checking the screens on ${on}: ${done + 1} of ${pages.length}` : `Exploring the app: ${plural(pages.length, 'screen')} so far`;

/** How many screens of a crawl are done, on every size together. Until the first size is through, nobody knows how many there are. */
const screensDone = ({ pages, on, done, turn, turns, stopped }) => on && turns && !stopped ? { done: pages.length * turn + done, of: pages.length * turns, timed: true } : null;
/** How many steps are recorded. A workflow being recorded counts for the part that is done, on all its sizes of screen. */
function stepsDone(workflows, walks, isDone) {
  const part = w => { const r = walks.find(r => r.workflow.id === w.id); return r ? ((r.turn ?? 0) + r.done / r.of) / (r.turns ?? 1) : isDone(w) ? 1 : 0; };
  const add = of => workflows.reduce((n, w) => n + w.steps.length * of(w), 0);
  return { done: add(part), of: add(() => 1), timed: walks.length > 0 };
}

/**
 * Where the audit is, worked out from the files it writes, so no agent has to report anything.
 * `startedRun` is the run the page opened on: once memory has moved past it, that run is finished.
 */
export function progress(dir, startedRun = loadMemory(dir).run) {
  const root = stateDir(dir), run = loadMemory(dir).run;
  const at = (stage, doing, more = {}) => ({ stage, stages: STAGES, doing, count: null, ...more });
  if (run > startedRun) return at(STAGES.length, 'The audit is finished', { report: true });
  const design = wasDesignOnly(dir), since = auditStart(dir), fresh = name => changedAt(join(root, `${name}.json`)) >= since && hasState(dir, name);
  const ios = hasState(dir, 'config') && readState(dir, 'config').platform === 'ios';
  const running = underway(dir, since), { walks } = running;
  // A crawl that stopped early only counts until a later one is saved.
  if (running.crawl?.at < changedAt(join(root, 'exploration.json'))) running.crawl = null;
  if (fresh('assignments')) {
    const { assignments } = readState(dir, 'assignments'), saved = new Set(jsonIn(join(root, 'results')).map(f => f.slice(0, -5)));
    const n = assignments.filter(a => saved.has(a.id)).length;
    // Testers repeat each other's bugs after the last check, before the report. Once the person has finished the review, nobody will.
    const tests = testing(dir), open = loadLine(dir).finished ? 0 : countOf(tests, 'checking');
    const doing = n < assignments.length ? `Testing: ${n} of ${plural(assignments.length, 'check')} done` : open ? `Checks are done. ${plural(open, 'possible bug')} not repeated yet` : 'Testing is done. Writing the report';
    // Results land many at a time, so how fast they came says nothing about the rest.
    return at(5, doing, { shows: ['exploration', 'workflows'], note: foundSoFar(tests), count: { done: n, of: assignments.length } });
  }
  const shows = ['exploration', 'workflows'].filter(n => fresh(n) || n === 'exploration' && running.crawl);
  const showing = (stage, doing, more) => at(stage, doing, { shows, running, ...(design ? { stages: DESIGN_STAGES } : {}), ...more });
  // Workflows can be there already, written early or being recorded, while the app is still being explored.
  if (running.crawl && !running.crawl.stopped) return showing(1, exploring(running.crawl), { count: screensDone(running.crawl) });
  const line = loadLine(dir), over = () => showing(5, 'The review is finished', { over: true, note: 'Nothing was tested, so there is no report. Your agent tells you what changed.' });
  if (design) return line.finished ? over() : showing(2, 'Putting your design system together', { note: 'You see it here first. Nothing in your app changes.' });
  if (fresh('workflows')) {
    const { workflows } = readState(dir, 'workflows'), approval = fresh('approval') ? readState(dir, 'approval') : null;
    if (fresh('line') && line.finished && !walks.length) return over();
    if (approval?.status === 'changes_requested') return showing(4, walks.length ? recording(walks) : 'Working on your feedback');
    if (approval?.hash === workflowHash(workflows)) return showing(5, 'Handing out the tests');
    const isDone = w => isRecorded(w) && !walks.some(r => r.workflow.id === w.id), n = workflows.filter(isDone).length, count = stepsDone(workflows, walks, isDone);
    if (walks.length) return showing(3, recording(walks), { count, note: `${n} of ${plural(workflows.length, 'workflow')} recorded so far.${walks.length === 1 && walks[0].on ? ` Now on ${walks[0].on}.` : ''}` });
    return showing(3, n < workflows.length ? `Recording the workflows: ${n} of ${workflows.length} done` : `${plural(n, 'workflow')} recorded. Getting them ready for you`, { count });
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

/** Has the live page show its sign-in card, whatever it had settled on. */
export const showSignIn = dir => ask(dir, 'ask', 'POST');

/** What the agent tells the person, so they look at the one place that signs them in. */
export const askOnPage = url => `Tell the person now, in chat: "Please sign in to your app here: ${url}"`;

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

/**
 * Takes one picture of the app as it opens, so the page has something real to show from the start.
 * Resolves to whether the app wants the person to sign in.
 */
async function photographFirst(dir) {
  const config = readState(dir, 'config'), app = await openWeb(dir, config), shot = join(stateDir(dir), `live-first-${Date.now()}.png`);
  try { await app.start(); await app.screenshot(shot); } catch { /* it may be down, or send people elsewhere to sign in */ } finally { await app.close(); }
  // The person may have chosen another copy of the app meanwhile, which has a picture of its own.
  if (existsSync(shot)) { if (readState(dir, 'config').baseUrl === config.baseUrl) renameSync(shot, firstShot(dir)); else rmSync(shot); }
  return app.asksToSignIn() && !hasLoginSteps(config);
}

/**
 * Holds a command back while the person signs in. It gives up before most agents would end the command, and says
 * what to do.
 */
export async function awaitSignIn(dir, say, ms = 90000) {
  await untilSignedIn(dir, say, ms);
  const config = readState(dir, 'config');
  if (isElsewhere(config)) say(`Testing ${config.baseUrl}, which the person chose on the live page instead of ${config.chosen.baseUrl}. Use this address from now on.`);
}
async function untilSignedIn(dir, say, ms) {
  let said = false;
  for (const end = Date.now() + ms; ; await sleep(500)) {
    const page = await serving(dir), live = page?.live, state = (await signInStatus(dir))?.state === 'open' ? 'open' : live?.signIn?.state;
    if (!['checking', 'needed', 'open'].includes(state)) return;
    if (state !== 'checking' && !said) { said = true; say('Waiting for the person to sign in...'); }
    const phone = readState(dir, 'config').platform === 'ios';
    if (Date.now() > end) throw new Error(state === 'open' ? `The person has not signed in yet. Remind them of the ${phone ? `"${SIGN_IN_PHONE}" simulator` : 'Chrome window'} that is open for it. ${phone ? 'Once they say they are in, run "uxmate login --done".' : 'Do other work meanwhile, then run this again.'}` : `The person has not signed in yet. Ask them to press "${phone ? 'Open the simulator' : 'Sign in with Chrome'}" on the live page: ${address(page)}. Do other work meanwhile, then run this again.`);
  }
}

/** Runs inside the background process until the audit is over, a review takes the address, or nobody needs it. */
export async function serveLive(dir, { idle = 30 * MINUTE, after = 10 * MINUTE } = {}) {
  const saved = { since: 0, run: loadMemory(dir).run, ...(hasState(dir, 'live') ? readState(dir, 'live') : {}) };
  // Read every time, because a new audit can start while the page is still up.
  const startedRun = () => { try { return readState(dir, 'live').run; } catch { return saved.run; } };
  const timed = pace(), asksPerson = () => ['needed', 'open'].includes(signIn?.state);
  let waited = 0, asked = 0, last = null, running, handed = false, close, needs, signIn = null, skipped = saved.skipSignIn ?? false, requested = false;
  const skip = on => { skipped = on; requested = !on; saveLive(dir, { ...readState(dir, 'live'), skipSignIn: on }); };
  /** Whether the person should sign in, asked again on every beat because a window may be open. */
  const lookAtSignIn = async () => {
    const config = readState(dir, 'config'), { signInUrl, baseUrl } = config;
    // A build has to be confirmed before it is opened anywhere, also for signing in.
    const ios = config.platform === 'ios' && config.ios;
    if (ios && !ios.testBackendConfirmed) { signIn = null; return; }
    const held = await signInStatus(dir);
    const state = held && held.state !== 'idle' ? held.state : requested ? 'needed' : needs === undefined ? 'checking' : !needs && !held?.problem && !(signInUrl && !hasLoginSteps(config)) ? 'none' : skipped ? 'skipped' : 'needed';
    signIn = { state, checking: held?.checking, problem: held?.problem ?? '', id: held?.id, ...(ios ? { phone: SIGN_IN_PHONE } : { url: signInUrl ?? baseUrl, canMove: !hasLooked(dir) }) };
  };
  const onlySignsIn = new Set();
  /**
   * What to ask about the address in the sign-in card. One on another site can be a copy of the app to test, or only
   * where this app signs in, and nothing in it tells which. The page sends the answer along as `use`.
   */
  const question = (at, config) => {
    // The address the agent gave is not in question. One the person called a sign-in page can be, if they press the wrong button.
    const looked = hasLooked(dir);
    if (!isOtherSite(at, config) || at.href === config.signInUrl && (looked || !onlySignsIn.has(at.href))) return null;
    const app = new URL(config.baseUrl), name = u => at.host === app.host ? u.origin : u.host;
    return { site: name(at), app: name(app), canMove: !looked };
  };
  const goTo = ({ url, use }) => {
    const config = readState(dir, 'config'), at = readAddress(url, config);
    const other = isOtherSite(at, config), ask = use ? null : question(at, config);
    if (ask) return ask;
    if (other && use === 'test') { testInstead(dir, at); return rmSync(firstShot(dir), { force: true }); } // the picture is of the other copy
    if (other && use) { onlySignIn(dir, at); onlySignsIn.add(at.href); } else setSignInUrl(dir, url);
  };
  const bodyOf = async req => { let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 5000) throw new Error('Too much data'); } return raw && readState(dir, 'config').platform !== 'ios' ? JSON.parse(raw) : null; };
  const ended = new Promise(r => { close = r; });
  const now = () => {
    // An agent may be halfway through writing a file. Keep the last good answer until it is whole.
    try { const { running: r = { crawl: null, walks: [] }, ...at } = progress(dir, startedRun()); running = r; last = { ...at, version: versionOf(dir, at.stage, r), changed: lastChange(dir), ...timed(at, auditStart(dir), asksPerson() && at.stage > 0) }; } catch (e) { if (!last) throw e; }
    // Time spent waiting for the person is not the agent being quiet.
    if (asksPerson()) waited = Date.now();
    return { ...last, quiet: Math.max(0, Date.now() - Math.max(last.changed, waited)), first: changedAt(firstShot(dir)), signIn };
  };
  let good = null;
  /** Whether the memory file can no longer be read. The tool saves it whole, so this lasts until somebody repairs it. */
  const damaged = () => { try { loadMemory(dir); return false; } catch { return true; } };
  /** Whether the person can answer now. Signing in comes first, because the agent cannot go on without it. */
  const reviewing = () => { try { return loadLine(dir).open && !asksPerson(); } catch { return false; } };
  const server = await serveBoard(dir, {
    port: saved.port, token: saved.token,
    data: () => { try { if (reviewing()) return good = reviewData(dir); const live = now(); good = { ...boardData(dir, live, running), live, follow: true, testing: live.stage === 5 ? testing(dir) : null }; } catch (e) { if (!good) throw e; } return good; },
    routes: {
      ...reviewRoutes(dir),
      'GET /live': async () => { await lookAtSignIn(); const quiet = Date.now() - asked; return { live: now(), watching: quiet < 5000, open: quiet < TAB }; },
      'GET /pulse': async () => { asked = Date.now(); if (damaged()) return { damaged: true }; await lookAtSignIn(); return reviewing() ? { live: null, round: roundOf(dir) } : { live: now() }; },
      'POST /handover': () => { handed = true; setImmediate(close); return { watching: Date.now() - asked < TAB }; },
      'POST /signin': async (req, send) => {
        try { const body = await bodyOf(req), ask = body && goTo(body); if (ask) return { ask }; } catch (e) { return send(400, e.message); }
        skip(false); await startSignIn(dir); return {};
      },
      // The agent needs the person signed in, even if the first page is public or they skipped it before.
      'POST /ask': () => { skip(false); return {}; },
      'POST /signedin': async () => { await confirmSignIn(dir); return {}; },
      'POST /skip': async (req, send) => {
        try {
          const body = await bodyOf(req);
          if (body?.use === 'test') goTo(body);
          else if (body) { // A copy that needs no sign-in can be chosen too. Any other address does not matter to someone who is not signing in.
            const config = readState(dir, 'config'); let ask = null; try { const at = readAddress(body.url, config); if (at.href !== config.signInUrl) ask = question(at, config); } catch { /* not an address */ }
            if (ask?.canMove) return { ask };
          }
        } catch (e) { return send(400, e.message); }
        skip(true); return {};
      },
      'GET /first': () => existsSync(firstShot(dir)) ? readFileSync(firstShot(dir)) : null,
      'GET /report': () => { for (const f of [join('runs', String(startedRun()), 'report.html'), 'report.html']) if (existsSync(join(stateDir(dir), f))) return readFileSync(join(stateDir(dir), f), 'utf8'); return null; },
    },
  });
  saveLive(dir, { since: saved.since, run: saved.run, skipSignIn: skipped, port: server.port, token: server.token });
  const started = Date.now();
  let pictured, since = saved.since;
  const look = async () => {
    if (!existsSync(stateDir(dir))) return close();
    let state; try {
      await lookAtSignIn(); state = now();
      // Look at the app again for a new audit, and once the person was signed out.
      const live = readState(dir, 'live'), of = [live.since, signIn?.id, readState(dir, 'config').baseUrl].join();
      if (signIn && of !== pictured) { pictured = of; if (signIn.id || live.since !== since) requested = false; since = live.since; needs = signIn.id ? false : undefined; skipped = live.skipSignIn ?? false;
        // Signing in took its own picture. Another browser here could use up a token the crawl is about to need.
        // Nobody can tell from outside whether an iPhone app needs it, so the agent asks.
        if (signIn.phone) needs = false;
        else if (!signIn.id) photographFirst(dir).catch(() => false).then(n => { if (of === pictured) needs = n; });
      }
    } catch { return; }
    if (state.report) forgetSession(dir);
    const unseen = Date.now() - Math.max(asked, started);
    // A page nobody looks at does not stay up for a sign-in that never comes, so waiting for the person counts here.
    const idling = Date.now() - state.changed;
    if (state.report ? unseen > after || idling > 4 * idle : unseen > idle && idling > idle) close();
  };
  const watch = setInterval(look, Math.min(5000, idle));
  look();
  await ended;
  clearInterval(watch);
  await server.close(handed);
}
