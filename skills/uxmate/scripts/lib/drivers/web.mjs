import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { answerPrompt, asksToSignIn, isAllowed, isOffLimits, isRiskyName, isSignInAddress, resolveValue } from '../safety.mjs';
import { withoutSignIn } from '../shape.mjs';
import { onChosen } from '../address.mjs';
import { PAGE_STYLES } from './page-styles.mjs';
import { expireSession, readSession, renewSession } from '../session.mjs';

const SCRIPTS = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');
const INSTALL = `Playwright is not available. Install it beside the skill, leaving the project alone:
  npm install --prefix "${SCRIPTS}" playwright
Then run "uxmate doctor" again. It uses Chrome if you have it.`;

function loadPlaywright(dir) {
  for (const base of [join(dir, 'package.json'), import.meta.url]) {
    for (const name of ['playwright', '@playwright/test']) {
      try { return createRequire(base)(name); } catch { /* try the next place */ }
    }
  }
  throw new Error(INSTALL);
}

/** Starts a hidden browser, or with `window` one the person can see and use. */
export async function launchBrowser(dir, { window = false } = {}) {
  const { chromium } = loadPlaywright(dir);
  if (window) {
    let problem;
    for (const channel of ['chrome', undefined]) try { return await chromium.launch({ headless: false, channel }); } catch (e) { problem = e; }
    if (/display|XServer|ozone/i.test(problem.message)) throw new Error('This computer has no screen to open a window on. Use a test account with login steps.');
    throw new Error('No browser window could be opened. Install Chrome, or run: npx playwright install chromium. If your assistant runs commands in a sandbox, allow this one.');
  }
  try { return await chromium.launch(); } catch { /* fall back to installed Chrome */ }
  try { return await chromium.launch({ channel: 'chrome' }); }
  catch { throw new Error('No browser found. Run: npx playwright install chromium'); }
}

/**
 * How large the page is, and how much its main part hides when that scrolls by itself. Main is what takes half of a window `tall` high.
 * With `most`, a part that keeps its height in a taller window gets the height of what is in it. One whose content grows along with it is left alone.
 */
const SCROLLS = ({ tall, most }) => {
  const main = [...document.querySelectorAll('body, body *')].filter(el => el.clientHeight > tall / 2 && el.clientWidth > innerWidth / 2 && /auto|scroll/.test(getComputedStyle(el).overflowY) && el !== document.scrollingElement), hides = el => el.scrollHeight - el.clientHeight, opened = window.__uxmateOpened ??= new Map();
  if (most) for (const el of main) {
    const hid = hides(el); if (hid <= 1 || el.clientHeight >= most) continue;
    const was = opened.get(el) ?? el.getAttribute('style'), now = el.getAttribute('style'), to = Math.min(el.offsetHeight + hid, most);
    for (const [k, v] of [['box-sizing', 'border-box'], ['height', `${to}px`], ['max-height', 'none'], ['flex', 'none'], ['transition', 'none']]) el.style.setProperty(k, v, 'important');
    if (hides(el) < hid) opened.set(el, was); else if (now === null) el.removeAttribute('style'); else el.setAttribute('style', now);
  }
  return { hidden: Math.max(0, ...main.map(hides)), width: innerWidth, height: document.documentElement.scrollHeight };
};
/** Gives the parts that were opened for a picture their own height back. */
const CLOSE = () => { for (const [el, was] of window.__uxmateOpened ?? []) if (was === null) el.removeAttribute('style'); else el.setAttribute('style', was); delete window.__uxmateOpened; };
const PAGE_CONTROLS = () => {
  const roleOf = el => {
    if (el.getAttribute('role')) return el.getAttribute('role');
    const tag = el.tagName.toLowerCase(), type = (el.type ?? '').toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || ['submit', 'button', 'reset', 'image'].includes(type)) return 'button';
    if (tag === 'select') return 'combobox';
    if (type === 'checkbox' || type === 'radio') return type;
    return 'textbox';
  };
  const nameOf = el => (
    el.getAttribute('aria-label')
    || (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map(i => document.getElementById(i)?.textContent ?? '').join(' ')
    || [...(el.labels ?? [])].map(l => l.innerText).join(' ')
    || (['A', 'BUTTON'].includes(el.tagName) || el.getAttribute('role') ? el.innerText || el.querySelector('img[alt]')?.alt : '')
    || (['submit', 'button', 'reset'].includes(el.type) ? el.value : '')
    || el.placeholder || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  return [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch]')]
    .filter(el => el.checkVisibility())
    .map(el => {
      const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      const top = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? el.getRootNode().elementFromPoint(x, y) : null;
      const covered = Boolean(top) && !el.contains(top) && ![...(el.labels ?? [])].some(l => l.contains(top));
      return { role: roleOf(el), name: nameOf(el), ...(covered ? { covered } : {}), frame: [r.x, r.y, r.width, r.height].map(Math.round), ...(el.required || el.getAttribute('aria-required') === 'true' ? { required: true } : {}), ...(el.tagName === 'A' ? { href: el.href } : {}) };
    });
};

const WAIT_MS = 15000, CHECK_MS = 5000, COVERED_MS = 1000, STILL_MS = 3000, DATA_MS = 8000, QUIET_MS = 150, ACTION_MS = 8000;
/** The desktop window that pages are explored and recorded in. */
export const DESKTOP = { width: 1280, height: 800 };

/**
 * What a click at the middle of a control would land on: the control itself ("clear"), its own styled label
 * ("label"), or something else, such as an open dialog ("covered"). A control that only needs scrolling is tried
 * where scrolling would put it, and then everything is put back, so looking never moves the page.
 */
const REACH = el => {
  if (!el.isConnected) return 'covered';
  const land = () => {
    // The middle of a link that wraps can be empty, so it is pressed on its first line, as Playwright does.
    const r = [...el.getClientRects()].find(r => r.width && r.height) ?? el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return 'covered';
    const top = el.getRootNode().elementFromPoint(x, y);
    if (!top || el.contains(top)) return 'clear';
    return [...(el.labels ?? [])].some(l => l.contains(top)) ? 'label' : 'covered';
  };
  const here = land();
  if (here !== 'covered') return here;
  const held = [];
  for (let p = el; p; p = p.parentElement ?? p.getRootNode().host) held.push([p, p.scrollTop, p.scrollLeft]);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const there = land();
  for (const [p, top, left] of held) p.scrollTo({ top, left, behavior: 'instant' });
  return there;
};
/**
 * Whether an open dialog lies over some words. Words on the page behind it are drawn, but are not what the person
 * sees. A notice that lets clicks through is on top even though a click would land on the dialog.
 */
const BEHIND = el => {
  if (getComputedStyle(el).pointerEvents === 'none') return false;
  const r = el.getBoundingClientRect(), over = el.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('dialog, [role=dialog], [role=alertdialog], [aria-modal=true]');
  return Boolean(over) && !over.contains(el);
};
const TOGGLES = ['checkbox', 'radio', 'switch'], CONTROLS = ['button', 'link', 'textbox', 'combobox', 'tab', 'menuitem', ...TOGGLES];
const described = ({ role, name, url, absent }) => {
  const what = url !== undefined ? `the address did not start with ${url}` : `${role && role !== 'text' ? `no ${role} named` : 'no text'} "${name}" showed`;
  return absent ? (url !== undefined ? `the address still started with ${url}` : `"${name}" was still showing`) : what;
};

/**
 * Phones a page can be recorded on. Each size is the part of the page Safari shows between its own bars
 * (the screen in points, less about 180 for the bars on a phone with Face ID). Phone-size windows, not real phones.
 */
/** "height" is the page area Safari leaves; "screen" is the whole display. */
export const PHONES = [
  { id: 'iphone-18-pro', name: 'iPhone 18 Pro', width: 402, height: 694, screen: 874 },
  { id: 'iphone-18-pro-max', name: 'iPhone 18 Pro Max', width: 440, height: 776, screen: 956 },
  { id: 'iphone-se', name: 'iPhone SE', width: 375, height: 548, screen: 667 },
  { id: 'iphone-air', name: 'iPhone Air', width: 420, height: 732, screen: 912 },
  { id: 'iphone-17e', name: 'iPhone 17e', width: 390, height: 664, screen: 844 },
];
/** The phones recorded unless config.json names others. */
export const DEFAULT_PHONES = ['iphone-18-pro', 'iphone-18-pro-max', 'iphone-se'];
/** The phones a project records, main one first. An empty list when it records none. */
export function phonesFor(config) {
  if (config.phone === false || config.platform === 'ios') return [];
  return (config.phones ?? DEFAULT_PHONES).map(id => PHONES.find(p => p.id === id) ?? (() => { throw new Error(`No phone "${id}". Use one of: ${PHONES.map(p => p.id).join(', ')}`); })());
}
/** The main phone: the one the researchers judge, and the size used when no other is named. */
export const PHONE = PHONES[0];

/**
 * Operates a web app. Main-page navigation is confined to allowed hosts, redirects included. It starts with the
 * person's sign-in, if they gave one for this audit, unless `signedOut` asks for a clean start.
 */
export async function openWeb(dir, config, { phone = false, signedOut = false, viewport = phone ? PHONE : DESKTOP } = {}) {
  if (!config.baseUrl) throw new Error('Set baseUrl first: uxmate init --url http://localhost:3000');
  if (!isAllowed(config.baseUrl, config)) throw new Error(`${config.baseUrl} is not an allowed host. Add a test host to allowedHosts in .uxmate/config.json`);
  const session = signedOut ? null : await readSession(dir, config);
  // The app may pass through its sign-in site on the way in, as it did when the person signed in.
  const mayOpen = url => !isOffLimits(url, config) && (isAllowed(url, config) || Boolean(session?.through.includes(new URL(url).host)));
  const offLimits = url => new Error(`${url} is off limits for this audit`);
  const prompt = answerPrompt(config); // before Chrome opens, because a missing variable stops here
  const browser = await launchBrowser(dir);
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: 'block', ...prompt, ...(session ? { storageState: session.state } : {}), ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const refused = [];
  let logs = { consoleErrors: [], failedRequests: [] };
  const noSignIn = text => text.replaceAll(/(https?:\/\/)[^/\s@"'?#]+@/gi, '$1');
  const here = () => withoutSignIn(page.url());

  await context.route('**/*', async route => {
    const request = route.request();
    if (!request.isNavigationRequest() || request.frame().parentFrame()) return route.continue();
    const refuse = url => { refused.push(withoutSignIn(url)); return route.abort('blockedbyclient'); };
    if (!mayOpen(request.url())) return refuse(request.url());
    let response;
    try { response = await route.fetch({ maxRedirects: 0 }); } catch { return route.abort('connectionrefused').catch(() => {}); }
    const location = response.headers().location;
    if (response.status() >= 300 && response.status() < 400 && location) {
      const target = new URL(location, request.url()).href;
      if (!mayOpen(target)) return refuse(target);
    }
    return route.fulfill({ response }).catch(() => {});
  });

  const watch = page => {
    page.on('console', m => { if (m.type() === 'error') logs.consoleErrors.push(noSignIn(m.text())); });
    page.on('pageerror', e => logs.consoleErrors.push(noSignIn(String(e.message ?? e))));
    page.on('response', r => { if (r.status() >= 400) logs.failedRequests.push(`${r.status()} ${r.request().method()} ${withoutSignIn(r.url())}`); });
    page.on('dialog', d => d.dismiss().catch(() => {}));
  };
  context.on('page', watch);
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_MS);

  // "networkidle" resolves after 500 ms of quiet. Track that so it is not blamed on the app.
  let waited = 0;
  // It happens once for each page that loads, so it says nothing about data a click asks for later on the same page.
  // Follow those requests here, by when they started.
  const net = await context.newCDPSession(page), asking = new Map(), loads = [];
  const over = id => { if (asking.has(id)) loads.push([asking.get(id), Date.now()]); asking.delete(id); };
  net.on('Network.requestWillBeSent', e => { if (['XHR', 'Fetch'].includes(e.type)) asking.set(e.requestId, Date.now()); });
  for (const end of ['Network.loadingFinished', 'Network.loadingFailed']) net.on(end, e => over(e.requestId));
  // A stream of events stays open for good, so it is never waited for.
  net.on('Network.responseReceived', e => { if (e.response.mimeType === 'text/event-stream') asking.delete(e.requestId); });
  // A page that is left takes its requests with it.
  net.on('Page.frameNavigated', e => { if (!e.frame.parentId) [...asking.keys()].forEach(over); });
  await Promise.all([net.send('Network.enable'), net.send('Page.enable')]);
  // The browser reports what a click asked for before it answers this, however busy the computer is.
  const caughtUp = () => net.send('Runtime.evaluate', { expression: '0' }).catch(() => {});
  /** How long since `from` nothing asked for since `since` was loading. Only that part of a wait is ours. The rest is the app's. */
  const idleFor = (from, since) => {
    const now = Date.now(); let idle = 0, at = from;
    for (const [start, end] of [...loads, ...[...asking.values()].map(start => [start, now])].filter(([start]) => start >= since).sort((a, b) => a[0] - b[0])) {
      idle += Math.max(0, start - at); at = Math.max(at, end);
    }
    return idle + Math.max(0, now - at);
  };
  /** Waits for the page to load, and for the data asked for since `since`. Connections from before then do not count. */
  const settle = async since => {
    const began = Date.now();
    const idle = await page.waitForLoadState('networkidle', { timeout: 3000 }).then(() => true, () => false);
    waited += idle ? Math.min(500, Date.now() - began) : idleFor(began, since);
    await caughtUp();
    const open = () => [...asking].filter(([, at]) => at >= since).map(([id]) => id), end = Date.now() + DATA_MS;
    // Data often asks for more data, so it has to stay quiet for a moment.
    // A turn can take longer than that moment on a busy page, so look at what is open before the time.
    let quiet = Date.now();
    while (Date.now() < end) {
      if (open().length) quiet = Date.now();
      else if (Date.now() - quiet >= QUIET_MS) break;
      await page.waitForTimeout(25); await caughtUp();
    }
    waited += Math.min(QUIET_MS, Date.now() - quiet);
    // Whatever is still open is probably meant to stay open, so do not wait for it again.
    for (const id of open()) asking.delete(id);
  };
  // A click or key press can start loading a page just after it returns. Wait for that page, so
  // the next thing read is the new page and not the one being left.
  const main = page.mainFrame(), moves = { asked: 0, done: 0 };
  let answer;
  page.on('response', r => { if (r.request().isNavigationRequest() && r.frame() === main) answer = r.status(); });
  page.on('request', r => { if (r.isNavigationRequest() && r.frame() === main && !r.redirectedFrom()) moves.asked++; });
  page.on('framenavigated', f => { if (f === main) moves.done = moves.asked; });
  page.on('requestfailed', r => { if (r.isNavigationRequest() && r.frame() === main) moves.done = moves.asked; });
  page.on('download', () => { moves.done = moves.asked; });
  const arrive = async (asked, since) => {
    const began = Date.now(), took = () => Date.now() - began;
    // A busy page or computer can need longer than 100 ms to ask for the next page, so the page also gets a few
    // turns of its own to do it in. A page that is moving on throws these away.
    let turns = 0;
    (async () => { for (; turns < 3; turns++) await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r)))); })().catch(() => { turns = 3; });
    while (moves.asked === asked && took() < 5000 && (took() < 100 || turns < 3)) await page.waitForTimeout(10);
    if (moves.asked === asked) return void (waited += idleFor(began, since));
    while (moves.done < moves.asked && Date.now() - began < 20000) await page.waitForTimeout(10);
  };
  // Chrome treats a checked redirect, and the error page left by a refused one, as a
  // second navigation that "interrupts" the first. Wait for the former, retry the latter.
  const openPage = async (url, attempts = 3) => {
    try { await page.goto(url, { waitUntil: 'load', timeout: 20000 }); }
    catch (e) {
      if (!/interrupted by another navigation/.test(e.message)) throw e;
      if (!/navigation to "chrome-error/.test(e.message)) {
        await page.waitForURL(u => /^https?:$/.test(u.protocol), { waitUntil: 'load', timeout: 20000 });
      } else if (attempts > 1) await openPage(url, attempts - 1);
      else throw e;
    }
  };
  let walled = false, expired = false;
  const askedAgain = () => Object.assign(new Error('The app asked to sign in again. Run "uxmate login" and ask the person to sign in.'), { walled: true });
  /** Whether the sign-in stopped working: the page that proved it asks to sign in now. One page may ask for other reasons. */
  const lapsed = async () => {
    if (expired) return true;
    const seen = refused.length, kept = logs, tab = await context.newPage();
    logs = { consoleErrors: [], failedRequests: [] };
    try {
      await tab.goto(session.home, { waitUntil: 'load', timeout: 20000 }).catch(() => {});
      await tab.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      return expired = refused.length > seen || /^https?:/.test(tab.url()) && await asksToSignIn(tab, config);
    } finally { refused.length = seen; logs = kept; await tab.close().catch(() => {}); }
  };
  /** Why a page asked a signed-in person to sign in. */
  const wall = async url => await lapsed() ? askedAgain() : new Error(`${url} asks to sign in, but the sign-in still works elsewhere. The account may not be allowed to open it.`);
  const route = url => { const u = new URL(url); return u.pathname + (/^#!?\//.test(u.hash) ? u.hash : ''); };
  const strayed = () => session && /^https?:/.test(here()) && !isAllowed(here(), config);
  const goto = async url => {
    const target = withoutSignIn(url, config.baseUrl);
    if (!isAllowed(target, config)) throw new Error(`${target} is not an allowed host`);
    if (isOffLimits(target, config)) throw offLimits(target);
    const before = refused.length, began = Date.now();
    try { await openPage(target); }
    catch (e) {
      if (refused.length > before) {
        if (isOffLimits(refused.at(-1), config)) throw offLimits(refused.at(-1));
        if (session) throw await wall(target);
        throw new Error(`${refused.at(-1)} is not an allowed host. If it is the app's sign-in page, run "uxmate login" and ask the person to sign in`, { cause: e });
      }
      if (/ERR_CONNECTION|ERR_NAME|ERR_ADDRESS/.test(e.message)) throw new Error(`Could not reach ${target}. Is the app running?`, { cause: e });
      throw new Error(`${target} did not load: ${e.message.split('\n')[0]}`, { cause: e });
    }
    await settle(began);
    // A page can move itself to another address without loading it, so ask the page where it ended up.
    // A move between hash routes can take a moment to reach page.url().
    const landed = await page.evaluate(() => location.href).catch(() => here());
    if (isOffLimits(landed, config)) throw offLimits(landed);
    if (session && await asksToSignIn(page, config)) {
      // Being sent to a sign-in page is a wall. A password field on the page that was asked for is one only if the sign-in ended.
      if (route(landed) !== route(target)) throw await wall(target);
      if (await lapsed()) throw askedAgain();
    }
    if (strayed()) throw await wall(target);
  };
  const find = async ({ role, name }) => {
    const target = page.getByRole(role ?? 'button', name === undefined ? {} : { name, exact: true });
    const loose = page.getByRole(role ?? 'button', { name });
    // Password and unusual fields have no textbox role, so fall back to their label.
    const options = [target, loose, ...(name ? [page.getByLabel(name, { exact: true }), page.getByPlaceholder(name, { exact: true })] : []),
      // A dropdown is a field too, for a step that does not say which kind it fills.
      ...(name && role === 'textbox' ? [page.getByRole('combobox', { name, exact: true })] : [])];
    const began = Date.now(), end = began + 5000;
    do {
      // A page behind a dialog keeps its controls, often with the same names, so prefer one a click would reach.
      // Exact names still come before loose ones, on screen or not.
      let covered;
      for (const o of options) for (const el of await o.all()) {
        if (!await el.isVisible()) continue;
        if (await el.evaluate(REACH).catch(() => 'covered') !== 'covered') return el;
        covered ??= el;
      }
      if (covered && Date.now() - began >= COVERED_MS) return covered;
      await page.waitForTimeout(100);
    } while (Date.now() < end);
    throw new Error(`No visible ${role ?? 'button'} named "${name ?? ''}" on ${here()}`);
  };

  /** Picks an option of a dropdown by its words, or by its value. Options can load late, so it allows a few seconds. */
  const choose = async (el, action) => {
    const plain = s => s.trim().replace(/\s+/g, ' '), wanted = plain(resolveValue(action.value)), end = Date.now() + 5000;
    for (;;) {
      const options = (await el.evaluate(s => [...s.options].map(o => ({ label: o.label, value: o.value, off: o.disabled || Boolean(o.parentElement.disabled) }))))
        .map((o, index) => ({ ...o, label: plain(o.label), index })).filter(o => !o.off);
      const option = options.find(o => o.label === wanted) ?? options.find(o => o.value === wanted);
      if (option) {
        // Some dropdowns act as soon as an option is picked, so one that deletes is held back like a button that does.
        if (isRiskyName(option.label) && !config.allowDestructive) throw new Error(`Refused "${option.label}": set allowDestructive in config.json to permit it`);
        return void await el.selectOption({ index: option.index });
      }
      if (Date.now() >= end) throw new Error(`The dropdown "${action.name ?? ''}" has no option "${action.value}" to pick. It has: ${options.map(o => o.label).join(', ') || 'none'}`);
      await page.waitForTimeout(100);
    }
  };

  /** Whether something is on screen now: a control or heading by role, plain words, or the page's address. */
  const holds = async ({ role, name, url }) => {
    if (url !== undefined) return here().startsWith(new URL(onChosen(url, config), config.baseUrl).href);
    const found = role && role !== 'text' ? page.getByRole(role, name ? { name, exact: true } : {}) : page.getByText(name);
    for (const el of await found.all().catch(() => [])) {
      if (!await el.isVisible().catch(() => false)) continue;
      // A control behind an open dialog is drawn but cannot be used, so it does not count as showing.
      // Nor do words that a dialog lies over.
      if (CONTROLS.includes(role) ? await el.evaluate(REACH).catch(() => 'covered') !== 'covered' : !await el.evaluate(BEHIND).catch(() => true)) return true;
    }
    return false;
  };
  /** Waits until a check holds, or for "absent" until it stops holding. Gives up after `ms`. */
  const until = async (check, ms) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await holds(check) !== Boolean(check.absent)) return true;
      if (Date.now() >= end) return false;
      await page.waitForTimeout(100);
    }
  };

  /**
   * Whether the account or workspace named by "mustShow" is still the one in use. Being behind a dialog is fine here.
   * Some pages, and most phones, never show it. The app's first page then decides, in a desktop-size tab of its own.
   * A workspace can also be part of the address, which that tab would not notice. So when a control such as a
   * workspace switcher is named, the same control on this page must not name another workspace.
   */
  let moved = false, sawSignIn = false;
  /**
   * How to find the same control on another page: by an id of its own, or by its place and styling in the header or a
   * sidebar. Nothing when it has neither, because another button could then be in the same place.
   */
  const SAME = el => {
    if (el.id) return `#${CSS.escape(el.id)}`;
    if (el.dataset.testid) return `[data-testid="${CSS.escape(el.dataset.testid)}"]`;
    if (!el.classList.length || !el.closest('header, nav, aside, [role=banner], [role=navigation], [role=complementary]')) return null;
    const path = [];
    for (let e = el; e.parentElement; e = e.parentElement) path.unshift(`${e.localName}:nth-child(${[...e.parentElement.children].indexOf(e) + 1})`);
    return `:root > ${path.join(' > ')}${[...el.classList].map(c => `.${CSS.escape(c)}`).join('')}`;
  };
  const inPlace = async () => {
    const { role, name } = config.mustShow;
    const shows = async at => {
      const found = role && role !== 'text' ? at.getByRole(role, { name, exact: true, includeHidden: true }) : at.getByText(name, { exact: true });
      for (const el of await found.all().catch(() => [])) if (await el.isVisible().catch(() => false)) return el;
    };
    /** Whether the control seen on the first page names something else here. The page gets a moment to fill it in. */
    const renamed = async there => {
      if (!CONTROLS.includes(role)) return false;
      const same = await there.evaluate(SAME).catch(() => null);
      if (!same) return false;
      const named = async what => await page.locator(same).and(page.getByRole(role, { name: what, exact: true, includeHidden: true })).count() > 0;
      for (const end = Date.now() + 2000; ; await page.waitForTimeout(100)) {
        if (!await named(/\S/) || await named(name)) return false;
        if (Date.now() >= end) return true;
      }
    };
    if (await shows(page)) return true;
    const seen = refused.length, kept = logs, tab = await context.newPage();
    logs = { consoleErrors: [], failedRequests: [] };
    try {
      await tab.setViewportSize(DESKTOP);
      await tab.goto(config.baseUrl, { waitUntil: 'load', timeout: 20000 }).catch(() => {});
      for (const end = Date.now() + CHECK_MS; ; await tab.waitForTimeout(100)) {
        const there = await shows(tab);
        if (there) return !await renamed(there);
        // A workflow about signing in may not be signed in yet.
        if (signedOut && await asksToSignIn(tab, config)) return true;
        if (Date.now() >= end) return false;
      }
    } finally { refused.length = seen; logs = kept; await tab.close().catch(() => {}); }
  };

  // A page with no phone layout is laid out wider than the phone and shrunk to fit, so ask the page.
  const size = async () => phone ? page.evaluate(() => ({ width: document.documentElement.clientWidth, height: Math.round(document.documentElement.clientWidth * visualViewport.height / visualViewport.width) })) : viewport;

  /**
   * On a page much wider than the phone, the phone shows a part of what the browser laid out. Playwright then looks for the control in
   * the wrong place and never clicks. So this scrolls there and taps what is really on the screen. Returns false when a normal click will do.
   */
  const tapZoomed = async (el, underLabel) => {
    // Scrolling can close a menu, so it happens only on such a page, and only to reach a control that is out of sight or covered.
    // Says where in the control to tap.
    const bring = () => el.evaluate(e => {
      if (!e.isConnected) return { x: 0, y: 0 };
      const v = visualViewport, r = [...e.getClientRects()].find(r => r.width && r.height) ?? e.getBoundingClientRect(), all = e.getBoundingClientRect(); if (innerWidth <= v.width + 1 && innerHeight <= v.height + 1) return null;
      const top = e.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2), open = top && (e.contains(top) || [...(e.labels ?? [])].some(l => l.contains(top)));
      if (!open || r.top < v.offsetTop || r.left < v.offsetLeft || r.bottom > v.offsetTop + v.height || r.right > v.offsetLeft + v.width) e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      return { x: r.x - all.x + r.width / 2, y: r.y - all.y + r.height / 2 };
    });
    if (!await bring()) return false;
    // As a normal click does, this waits while a button is not ready, still moves or is covered. The page can replace it or push it
    // away meanwhile, so each round looks for it again and brings it back.
    let at, spot, why;
    for (const end = Date.now() + ACTION_MS; ;) {
      const ready = await el.isEnabled(); spot = await bring(); if (!spot) return false;
      const was = at; at = await el.boundingBox();
      why = !ready ? 'was not ready' : !at || !isDeepStrictEqual(was, at) ? 'kept moving' : await el.evaluate(REACH) !== 'clear' && !await underLabel() ? 'was covered' : '';
      if (!why) break;
      if (Date.now() > end) throw new Error(`The control ${why} for ${ACTION_MS / 1000} s, so it could not be tapped`);
      await page.waitForTimeout(50);
    }
    await page.mouse.click(at.x + spot.x, at.y + spot.y);
    return true;
  };

  return {
    page, refused,
    /** True when the person's own sign-in is in use, so the login steps in config.json are not needed. */
    signedIn: Boolean(session),
    /** Whether the app asked to sign in when it was started. */
    asksToSignIn: () => walled,
    async start() {
      const before = refused.length;
      // With a sign-in, goto() has already stopped at a wall. A login form it let through is only part of the app's first page.
      try { await goto(config.baseUrl); walled = !session && await asksToSignIn(page, config); }
      catch (e) { walled ||= Boolean(e.walled) || refused.length > before && !isOffLimits(refused.at(-1), config); expired = Boolean(session) && walled; throw e; }
    },
    goto,
    /** Stops the audit when it is not in the account or workspace that "mustShow" names. `by` is what may have moved it. */
    async stayed(by) {
      // A workflow about signing in starts signed out, so there is no workspace until it leaves the sign-in page.
      if (!config.mustShow || signedOut && (!sawSignIn || await asksToSignIn(page, config)) || await inPlace()) return;
      moved = true;
      const { name } = config.mustShow, query = by && URL.canParse(by) && [...new URL(by).searchParams.keys()][0];
      throw Object.assign(new Error(by
        ? `Stopped: "${name}" no longer shows after ${by}, so it may have moved to another account or workspace. ${query ? `If so, add "?${query}=" to` : 'If so, leave it out, or add its path to'} "offLimits" in config.json. Check that the app is back in the right place, then run this again.`
        : `Stopped: "${name}" does not show in the app. This may be another account or workspace. Ask the person to switch to the right one, or correct "mustShow" in config.json.`), { moved: true });
    },
    /** Performs one action. Returns how long the app took in ms, and where the control was (0 to 1). */
    async act(action) {
      const before = refused.length, asked = moves.asked, from = here();
      let presses = ['click', 'press'].includes(action.type);
      const asking = session && presses && await asksToSignIn(page, config).catch(() => false), began = Date.now();
      waited = 0; loads.length = 0;
      let box;
      const locate = async target => {
        const el = await find(target), b = await el.boundingBox(), { width, height } = await size();
        const onScreen = b && b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height;
        if (onScreen) box = [b.x / width, b.y / height, b.width / width, b.height / height];
        return el;
      };
      if (action.type === 'goto' || action.type === 'launch') await goto(onChosen(action.url ?? config.baseUrl, config));
      else if (action.type === 'click') {
        const el = await locate(action);
        // A styled checkbox sits under its own label. A person clicks the label, so click there too.
        const underLabel = async () => TOGGLES.includes(action.role) && await el.evaluate(REACH) === 'label';
        if (!phone || !await tapZoomed(el, underLabel)) await el.click({ force: await underLabel() });
      }
      else if (action.type === 'fill') {
        const el = await locate({ role: 'textbox', ...action });
        // Picking an option can open a page, as a click can.
        if (await el.evaluate(e => e.tagName === 'SELECT')) { presses = true; await choose(el, action); }
        else await el.fill(resolveValue(action.value));
      }
      else if (action.type === 'press') await page.keyboard.press(action.value);
      else if (action.type === 'swipe') await page.mouse.wheel(0, action.value === 'down' ? -600 : 600);
      else if (action.type === 'wait') {
        if (!await until(action, WAIT_MS)) throw new Error(`Waited ${WAIT_MS / 1000} s, but ${described(action)} on ${here()}`);
      }
      else throw new Error(`Unknown action "${action.type}"`);
      if (presses) await arrive(asked, began);
      await page.waitForLoadState('load').catch(() => {});
      await settle(began);
      const ms = Math.max(1, Date.now() - began - waited), elsewhere = refused[before];
      // An app that changes pages without loading them only shows its new address afterwards.
      const barred = [...refused.slice(before), here()].find(u => isOffLimits(u, config));
      if (barred) throw offLimits(barred);
      if (elsewhere) { if (session && await lapsed()) throw askedAgain(); throw new Error(`${elsewhere} is not an allowed host`); }
      if (strayed()) throw await wall(here());
      // A page to change a password looks like a sign-in page too, so check that the sign-in still works.
      if (session && presses && (!asking || route(here()) !== route(from)) && await asksToSignIn(page, config) && await lapsed()) throw askedAgain();
      if (signedOut) sawSignIn ||= await asksToSignIn(page, config).catch(() => false);
      return { ms, box };
    },
    /** Checks an expected outcome, allowing it a few seconds to appear. */
    async check(expect) {
      const passed = await until(expect, CHECK_MS);
      return passed ? { passed } : { passed, saw: `The page was ${here()}` };
    },
    tree: () => page.evaluate(PAGE_CONTROLS),
    styles: ({ each = false } = {}) => page.evaluate(PAGE_STYLES, each),
    /** Puts CSS on top of the page's own, in place of what was put there before. It works where the app forbids styles from elsewhere. */
    restyle: css => page.evaluate(text => { const s = window.__uxmateStyle ??= new CSSStyleSheet(); s.replaceSync(text); document.adoptedStyleSheets = [...document.adoptedStyleSheets.filter(x => x !== s), s]; }, css),
    /**
     * Ends the timers of the page and pauses its moving drawings, so nothing moves between two pictures. They never come back, so leave the page after.
     * Its scripts stay on, because a chart draws itself again when its size changes.
     */
    async freeze() {
      const still = () => {
        const pause = root => { for (const el of root.querySelectorAll('*')) { if (el.localName === 'svg' && !el.ownerSVGElement) el.pauseAnimations(); if (el.shadowRoot) pause(el.shadowRoot); } }; pause(document);
        for (const [start, stop] of [[setTimeout, clearTimeout], [requestAnimationFrame, cancelAnimationFrame], [requestIdleCallback, cancelIdleCallback]]) for (let id = start(() => {}); id > 0; id--) stop(id);
      };
      await Promise.all(page.frames().map(f => f.evaluate(still).catch(() => {}))); // a frame can go away meanwhile
    },
    /** Leaves the page, so the next one starts afresh even where the app keeps all its screens in one document. */
    leave: () => page.goto('about:blank'),
    /** Where a heading, message, or piece of text is, as [x, y, width, height]. Controls are in tree(). */
    async where({ role, name }) {
      if (!name && (!role || role === 'text')) return undefined;
      const found = role && role !== 'text' ? page.getByRole(role, name ? { name, exact: true } : {}) : page.getByText(name, { exact: true });
      for (const el of await found.all().catch(() => [])) {
        const b = await el.isVisible() && await el.boundingBox();
        // A heading is often as wide as the page, so its words say better where it is.
        const words = b && (!role || ['heading', 'text'].includes(role)) ? await el.evaluate(el => {
          const all = el.getBoundingClientRect(), range = document.createRange(), texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), rects = [];
          while (texts.nextNode()) { range.selectNodeContents(texts.currentNode); rects.push(...[...range.getClientRects()].filter(r => r.width && r.height)); }
          const left = Math.max(all.left, Math.min(...rects.map(r => r.left))), top = Math.max(all.top, Math.min(...rects.map(r => r.top)));
          const width = Math.min(all.right, Math.max(...rects.map(r => r.right))) - left, height = Math.min(all.bottom, Math.max(...rects.map(r => r.bottom))) - top;
          // A marker needs a few pixels to point at, and a control is marked as a whole.
          if (!rects.length || width < 8 || height < 8 || el.closest('button,a[href],input,select,textarea,label,[role=button],[role=link],[role=tab]')) return null;
          return width > 0 && height > 0 ? [left - all.left, top - all.top, width, height] : null;
        }).catch(() => null) : null;
        if (words) return [b.x + words[0], b.y + words[1], words[2], words[3]];
        if (b) return [b.x, b.y, b.width, b.height];
      }
    },
    /**
     * Waits until two pictures in a row match, so drawers have arrived and totals have finished counting.
     * With `whole` it goes on below the window, for up to six windows, since a page can load more without end.
     * Where a part of the page scrolls instead of the page itself, the window grows until that part fits. A part that does not grow with it is opened.
     */
    async screenshot(path, { whole = false } = {}) {
      const most = viewport.height * 6; let tall = viewport.height, stuck = 0;
      const look = open => page.evaluate(SCROLLS, { tall: viewport.height, most: open && most });
      const measure = async () => {
        for (;;) {
          const { hidden, width, height } = await look();
          if (hidden <= 1 || hidden === stuck || tall >= most) return { x: 0, y: 0, width, height: Math.min(height, most) };
          tall = Math.min(tall + hidden, most); await page.setViewportSize({ width: viewport.width, height: tall });
          // What is as tall as the window grows along with it, and always hides as much.
          if ((await look()).hidden >= hidden) stuck = (await look(true)).hidden;
        }
      };
      const end = Date.now() + STILL_MS;
      let last, shot;
      try {
        do {
          if (last) await page.waitForTimeout(150);
          last = shot;
          const all = whole && await measure();
          shot = await page.screenshot({ animations: 'disabled', timeout: 30000, ...(all ? { fullPage: true, clip: all } : {}) }); // a busy computer can be slow to draw
        } while (!last?.equals(shot) && Date.now() < end);
      } finally { if (tall !== viewport.height) { await page.evaluate(CLOSE).catch(() => {}); await page.setViewportSize({ width: viewport.width, height: viewport.height }); } }
      writeFileSync(path, shot);
    },
    size,
    /** How wide the page is, if that is more than the window can show. */
    async wide() { const w = await page.evaluate(() => document.documentElement.scrollWidth); return w > viewport.width + 1 ? w : undefined; },
    location: () => here(),
    /** What the server answered for the page that is open, such as 200. A move within a page keeps it. */
    status: () => answer,
    title: () => page.title(),
    logs() { const out = logs; logs = { consoleErrors: [], failedRequests: [] }; return out; },
    async close() {
      try {
        if (expired) await expireSession(dir, session);
        else if (moved) { /* keep the sign-in as it was before the move */ }
        else if (session && isAllowed(here(), config) && !isSignInAddress(here(), config)) await renewSession(dir, session, await context.storageState({ indexedDB: true }).catch(() => context.storageState()));
      } catch { /* the page is gone, so keep the sign-in as it was */ }
      await browser.close();
    },
  };
}
