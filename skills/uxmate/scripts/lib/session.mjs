import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { launchBrowser } from './drivers/web.mjs';
import { asksToSignIn, isAllowed } from './safety.mjs';

/**
 * A saved sign-in works like a password, so it lives in the person's home folder and never in the project.
 * It is kept per repository and app address, so every worktree of a project shares it.
 */
function sessionFile(dir, config) {
  let project = dir;
  try { project = resolve(dir, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { /* not a git project */ }
  try { project = realpathSync(project); } catch { /* use as given */ }
  const key = createHash('sha256').update(`${project}\n${new URL(config.baseUrl).origin}`).digest('hex').slice(0, 24);
  return join(homedir(), '.uxmate', 'sessions', `${key}.json`);
}

/** The saved sign-in for this app, or undefined. */
export function readSession(dir, config) {
  if (config.platform === 'ios' || !config.baseUrl) return undefined;
  const file = sessionFile(dir, config);
  if (!existsSync(file)) return undefined;
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error('The saved sign-in cannot be read. Run "uxmate login" again.'); }
}

function writeSession(dir, config, session) {
  const file = sessionFile(dir, config), temporary = `${file}.${process.pid}.tmp`;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(temporary, JSON.stringify(session), { mode: 0o600 });
  renameSync(temporary, file);
}

export function forgetSession(dir, config) {
  const file = sessionFile(dir, config), had = existsSync(file);
  rmSync(file, { force: true });
  return had;
}

/**
 * Keeps a sign-in working after the app renews it. Many apps replace their token as it is used and refuse the old one.
 * Only what was there at sign-in is updated, so drafts and settings from one walk do not leak into the next.
 */
export function renewSession(dir, config, session, now) {
  if (readSession(dir, config)?.savedAt !== session.savedAt) return; // forgotten, or replaced by a newer sign-in
  const origins = session.state.origins.map(o => {
    const latest = new Map(now.origins.find(n => n.origin === o.origin)?.localStorage.map(x => [x.name, x.value]));
    return { ...o, localStorage: o.localStorage.map(x => ({ name: x.name, value: latest.get(x.name) ?? x.value })) };
  });
  writeSession(dir, config, { ...session, state: { cookies: now.cookies.filter(c => belongs(c, session.kept)), origins } });
}

const belongs = ({ domain }, hosts) => hosts.some(h => domain.startsWith('.') ? `.${h}`.endsWith(domain) : h === domain);

const DONE = 'uxmate-signed-in';
/** Shows the button that ends sign-in, or takes it away on a sign-in page. Returns whether it was pressed. */
const BUTTON = ({ id, show }) => {
  const old = document.getElementById(id);
  if (old?.dataset.pressed) return true;
  if (!show) { old?.remove(); return false; }
  // An open modal dialog, such as a welcome message, blocks clicks on everything outside it. So sit inside it.
  const home = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.body;
  if (!home || old?.parentElement === home) return false;
  old?.remove();
  const b = document.createElement('button');
  b.id = id;
  b.type = 'button';
  b.textContent = 'I\u2019m signed in. Continue with UXMate';
  b.style.cssText = 'all:initial;position:fixed;right:24px;bottom:24px;z-index:2147483647;padding:14px 22px;border-radius:999px;background:#111;color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer;box-shadow:0 0 0 2px #fff,0 8px 30px rgba(0,0,0,.35)';
  b.addEventListener('click', e => { e.stopPropagation(); b.dataset.pressed = 'yes'; b.textContent = 'Saving\u2026'; }, true);
  b.popover = 'manual'; // shown above everything else on the page
  home.append(b);
  b.style.inset = 'auto 24px 24px auto';
  b.showPopover?.();
  return false;
};

/** Opens the app again in a clean browser with the sign-in, to prove it works and see which sites it needs. */
async function tryOut(browser, state, url, config) {
  const context = await browser.newContext({ storageState: state, serviceWorkers: 'block' });
  try {
    const page = await context.newPage(), contacted = new Set(), through = new Set();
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
    return { ok: !await asksToSignIn(page, config), contacted: [...contacted], through: [...through], title: await page.title(), url: page.url(), state: await context.storageState({ indexedDB: true }) };
  } finally { await context.close(); }
}

/**
 * Opens a window where the person signs in however the app asks: password, code, link or single sign-on.
 * The person drives this window, so it may visit any site. `options.launch` and `options.timeout` are for tests.
 */
export async function login(dir, config, { launch = launchBrowser, timeout = 10 * 60 * 1000 } = {}) {
  if (config.platform === 'ios') throw new Error('"uxmate login" works for web apps only');
  if (!config.baseUrl) throw new Error('Set baseUrl first: uxmate init --url http://localhost:3000');
  if (!isAllowed(config.baseUrl, config)) throw new Error(`${config.baseUrl} is not an allowed host. Add a test host to allowedHosts in .uxmate/config.json`);
  const browser = await launch(dir, { window: true });
  let state, url;
  try {
    const context = await browser.newContext({ viewport: null });
    const first = await context.newPage();
    try { await first.goto(config.baseUrl, { timeout: 20000 }); }
    catch (e) { if (/ERR_CONNECTION|ERR_NAME|ERR_ADDRESS/.test(e.message)) throw new Error(`Could not reach ${config.baseUrl}. Is the app running?`); }
    const end = Date.now() + timeout;
    while (!state) {
      if (!browser.isConnected() || !context.pages().length) throw new Error('The window was closed before the sign-in was saved. Run "uxmate login" again and press "I\u2019m signed in" once you are in.');
      if (Date.now() > end) throw new Error('Nobody finished signing in, so nothing was saved. Run "uxmate login" again when you are ready.');
      for (const page of context.pages()) {
        // A page that is loading or closing cannot answer. It is asked again shortly.
        const pressed = await asksToSignIn(page, config).then(wall => page.evaluate(BUTTON, { id: DONE, show: !wall })).catch(() => false);
        if (!pressed) continue;
        url = page.url();
        state = await context.storageState({ indexedDB: true });
        break;
      }
      if (!state) await new Promise(r => setTimeout(r, 250));
    }
  } finally { await browser.close().catch(() => {}); }

  const checker = await launchBrowser(dir);
  try {
    const seen = await tryOut(checker, state, url, config);
    if (!seen.ok) throw new Error('You signed in, but the app asked again in a new window, so the sign-in was not saved. It may keep the sign-in only in that one tab. Use a test account with login steps instead.');
    // Leave out what the app does not need, such as cookies for the person's Google account.
    const kept = [...new Set([...seen.contacted, new URL(config.baseUrl).hostname])];
    writeSession(dir, config, {
      savedAt: new Date().toISOString(), kept, through: seen.through,
      state: { cookies: seen.state.cookies.filter(c => belongs(c, kept)), origins: seen.state.origins.filter(o => kept.includes(new URL(o.origin).hostname)) },
    });
    return { title: seen.title, url: seen.url };
  } finally { await checker.close(); }
}
