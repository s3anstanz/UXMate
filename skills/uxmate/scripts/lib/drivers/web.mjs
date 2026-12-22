import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAllowed, resolveValue } from '../safety.mjs';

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

export async function launchBrowser(dir) {
  const { chromium } = loadPlaywright(dir);
  try { return await chromium.launch(); } catch { /* fall back to installed Chrome */ }
  try { return await chromium.launch({ channel: 'chrome' }); }
  catch { throw new Error('No browser found. Run: npx playwright install chromium'); }
}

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

const WAIT_MS = 15000, CHECK_MS = 5000, COVERED_MS = 1000, STILL_MS = 3000;
/** The desktop window that pages are explored and recorded in. */
export const DESKTOP = { width: 1280, height: 800 };

/**
 * What a click at the middle of a control would land on: the control itself ("clear"), its own styled label
 * ("label"), or something else, such as an open dialog ("covered"). A control that only needs scrolling is tried
 * where scrolling would put it, and then everything is put back, so looking never moves the page.
 */
const REACH = el => {
  const land = () => {
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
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

/** Operates a web app. Main-page navigation is confined to allowed hosts, redirects included. */
export async function openWeb(dir, config, { phone = false, viewport = phone ? PHONE : DESKTOP } = {}) {
  if (!config.baseUrl) throw new Error('Set baseUrl first: uxmate init --url http://localhost:3000');
  if (!isAllowed(config.baseUrl, config)) throw new Error(`${config.baseUrl} is not an allowed host. Add a test host to allowedHosts in .uxmate/config.json`);
  const browser = await launchBrowser(dir);
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: 'block', ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const refused = [];
  let logs = { consoleErrors: [], failedRequests: [] };

  await context.route('**/*', async route => {
    const request = route.request();
    if (!request.isNavigationRequest() || request.frame().parentFrame()) return route.continue();
    const refuse = url => { refused.push(url); return route.abort('blockedbyclient'); };
    if (!isAllowed(request.url(), config)) return refuse(request.url());
    let response;
    try { response = await route.fetch({ maxRedirects: 0 }); } catch { return route.abort('connectionrefused').catch(() => {}); }
    const location = response.headers().location;
    if (response.status() >= 300 && response.status() < 400 && location) {
      const target = new URL(location, request.url()).href;
      if (!isAllowed(target, config)) return refuse(target);
    }
    return route.fulfill({ response }).catch(() => {});
  });

  const watch = page => {
    page.on('console', m => { if (m.type() === 'error') logs.consoleErrors.push(m.text()); });
    page.on('pageerror', e => logs.consoleErrors.push(String(e.message ?? e)));
    page.on('response', r => { if (r.status() >= 400) logs.failedRequests.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
    page.on('dialog', d => d.dismiss().catch(() => {}));
  };
  context.on('page', watch);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);

  // "networkidle" resolves after 500 ms of quiet. Track that so it is not blamed on the app.
  let waited = 0;
  const settle = async () => {
    const began = Date.now();
    const idle = await page.waitForLoadState('networkidle', { timeout: 3000 }).then(() => true, () => false);
    waited += idle ? Math.min(500, Date.now() - began) : Date.now() - began;
  };
  // A click or key press can start loading a page just after it returns. Wait for that page, so
  // the next thing read is the new page and not the one being left.
  const main = page.mainFrame(), moves = { asked: 0, done: 0 };
  page.on('request', r => { if (r.isNavigationRequest() && r.frame() === main && !r.redirectedFrom()) moves.asked++; });
  page.on('framenavigated', f => { if (f === main) moves.done = moves.asked; });
  page.on('requestfailed', r => { if (r.isNavigationRequest() && r.frame() === main) moves.done = moves.asked; });
  page.on('download', () => { moves.done = moves.asked; });
  const arrive = async asked => {
    const began = Date.now(), took = () => Date.now() - began;
    // A busy page or computer can need longer than 100 ms to ask for the next page, so the page also gets a few
    // turns of its own to do it in. A page that is moving on throws these away.
    let turns = 0;
    (async () => { for (; turns < 3; turns++) await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r)))); })().catch(() => { turns = 3; });
    while (moves.asked === asked && took() < 5000 && (took() < 100 || turns < 3)) await page.waitForTimeout(10);
    if (moves.asked === asked) return void (waited += Date.now() - began);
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
  const goto = async url => {
    const target = new URL(url, config.baseUrl).href;
    if (!isAllowed(target, config)) throw new Error(`${target} is not an allowed host`);
    const before = refused.length;
    try { await openPage(target); }
    catch (e) {
      if (refused.length > before) throw new Error(`${refused.at(-1)} is not an allowed host`);
      if (/ERR_CONNECTION|ERR_NAME|ERR_ADDRESS/.test(e.message)) throw new Error(`Could not reach ${target}. Is the app running?`);
      throw new Error(`${target} did not load: ${e.message.split('\n')[0]}`);
    }
    await settle();
  };
  const find = async ({ role, name }) => {
    const target = page.getByRole(role ?? 'button', name === undefined ? {} : { name, exact: true });
    const loose = page.getByRole(role ?? 'button', { name });
    // Password and unusual fields have no textbox role, so fall back to their label.
    const options = [target, loose, ...(name ? [page.getByLabel(name, { exact: true }), page.getByPlaceholder(name, { exact: true })] : [])];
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
    throw new Error(`No visible ${role ?? 'button'} named "${name ?? ''}" on ${page.url()}`);
  };

  /** Whether something is on screen now: a control or heading by role, plain words, or the page's address. */
  const holds = async ({ role, name, url }) => {
    if (url !== undefined) return page.url().startsWith(new URL(url, config.baseUrl).href);
    const found = role && role !== 'text' ? page.getByRole(role, name ? { name, exact: true } : {}) : page.getByText(name);
    for (const el of await found.all().catch(() => [])) {
      if (!await el.isVisible().catch(() => false)) continue;
      // A control behind an open dialog is drawn but cannot be used, so it does not count as showing.
      if (!CONTROLS.includes(role) || await el.evaluate(REACH).catch(() => 'covered') !== 'covered') return true;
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

  // A page with no phone layout is laid out wider than the phone and shrunk to fit, so ask the page.
  const size = async () => phone ? page.evaluate(() => ({ width: document.documentElement.clientWidth, height: Math.round(document.documentElement.clientWidth * visualViewport.height / visualViewport.width) })) : viewport;

  return {
    page, refused,
    start: () => goto(config.baseUrl),
    goto,
    /** Performs one action. Returns how long the app took in ms, and where the control was (0 to 1). */
    async act(action) {
      const before = refused.length, asked = moves.asked, began = Date.now();
      waited = 0;
      let box;
      const locate = async target => {
        const el = await find(target), b = await el.boundingBox(), { width, height } = await size();
        const onScreen = b && b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height;
        if (onScreen) box = [b.x / width, b.y / height, b.width / width, b.height / height];
        return el;
      };
      if (action.type === 'goto' || action.type === 'launch') await goto(action.url ?? config.baseUrl);
      else if (action.type === 'click') {
        const el = await locate(action);
        // A styled checkbox sits under its own label. A person clicks the label, so click there too.
        await el.click({ force: TOGGLES.includes(action.role) && await el.evaluate(REACH) === 'label' });
      }
      else if (action.type === 'fill') await (await locate({ role: 'textbox', ...action })).fill(resolveValue(action.value));
      else if (action.type === 'press') await page.keyboard.press(action.value);
      else if (action.type === 'swipe') await page.mouse.wheel(0, action.value === 'down' ? -600 : 600);
      else if (action.type === 'wait') {
        if (!await until(action, WAIT_MS)) throw new Error(`Waited ${WAIT_MS / 1000} s, but ${described(action)} on ${page.url()}`);
      }
      else throw new Error(`Unknown action "${action.type}"`);
      if (['click', 'press'].includes(action.type)) await arrive(asked);
      await page.waitForLoadState('load').catch(() => {});
      await settle();
      if (refused.length > before) throw new Error(`${refused.at(-1)} is not an allowed host`);
      return { ms: Math.max(1, Date.now() - began - waited), box };
    },
    /** Checks an expected outcome, allowing it a few seconds to appear. */
    async check(expect) {
      const passed = await until(expect, CHECK_MS);
      return passed ? { passed } : { passed, saw: `The page was ${page.url()}` };
    },
    tree: () => page.evaluate(PAGE_CONTROLS),
    /** Where a heading, message, or piece of text is, as [x, y, width, height]. Controls are in tree(). */
    async where({ role, name }) {
      if (!name && (!role || role === 'text')) return undefined;
      const found = role && role !== 'text' ? page.getByRole(role, name ? { name, exact: true } : {}) : page.getByText(name, { exact: true });
      for (const el of await found.all().catch(() => [])) {
        const b = await el.isVisible() && await el.boundingBox();
        if (b) return [b.x, b.y, b.width, b.height];
      }
    },
    /** Waits until two pictures in a row match, so drawers have arrived and totals have finished counting. */
    async screenshot(path) {
      const end = Date.now() + STILL_MS;
      let last, shot;
      do {
        if (last) await page.waitForTimeout(150);
        last = shot;
        shot = await page.screenshot({ animations: 'disabled', timeout: 30000 }); // a busy computer can be slow to draw
      } while (!last?.equals(shot) && Date.now() < end);
      writeFileSync(path, shot);
    },
    size,
    /** How wide the page is, if that is more than the window can show. */
    async wide() { const w = await page.evaluate(() => document.documentElement.scrollWidth); return w > viewport.width + 1 ? w : undefined; },
    location: () => page.url(),
    title: () => page.title(),
    logs() { const out = logs; logs = { consoleErrors: [], failedRequests: [] }; return out; },
    close: () => browser.close(),
  };
}
