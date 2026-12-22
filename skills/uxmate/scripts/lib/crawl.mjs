import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { openWeb, phonesFor } from './drivers/web.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';
import { isAllowed, isOffLimits, isRiskyLink } from './safety.mjs';
import { reporter } from './underway.mjs';

const ID_PART = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{16,}|\d{4}-\d{2}-\d{2})$/i;

/** Pages that differ only by an id or a query value share a shape. */
export function shapeOf(url) {
  const u = new URL(url);
  if (u.protocol === 'screen:') return u.href;
  const path = u.pathname.split('/').map(p => ID_PART.test(p) ? ':id' : p).join('/');
  return [path, [...new Set(u.searchParams.keys())].sort().join('&'), u.hash].join('?');
}

/** Same page, same key. Plain anchors are dropped; "#/route" addresses are kept. */
export function normalise(url, base) {
  const u = new URL(url, base);
  if (!/^#!?\//.test(u.hash)) u.hash = '';
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  return u.href;
}

/** An address on another site can hold a key anywhere in it, such as a payment link, so only the site is kept. */
const shareable = (url, config) => {
  const u = new URL(url);
  if (isAllowed(url, config)) return url;
  if (/^https?:$/.test(u.protocol)) return u.origin;
  u.search = u.hash = '';
  return u.href;
};

/** Pages without the parts the board never shows, because a report is written again for every screen. */
export const brief = pages => pages.map(p => ({ ...p, controls: [] }));

/** Opens the same pages again at a phone's size. The main phone fills "phone"; others fill "otherPhones". */
async function photographOnPhone(dir, config, pages, device, main, shots, onPage) {
  const driver = await openWeb(dir, config, { phone: true, viewport: { width: device.width, height: device.height } });
  const at = main ? `${shots}/phone` : `${shots}/phones/${device.id}`, folder = join(stateDir(dir), at);
  const keep = (p, shot) => { if (main) p.phone = shot; else (p.otherPhones ??= {})[device.id] = shot; };
  mkdirSync(folder, { recursive: true });
  try {
    await driver.start();
    if (!driver.signedIn) for (const action of config.login ?? []) await driver.act(action);
    await driver.stayed();
    for (const [n, p] of pages.entries()) {
      onPage(n);
      const file = p.screenshot.split('/').at(-1);
      try { await driver.goto(p.url); } catch (e) {
        if (!e.walled) await driver.stayed(p.url);
        keep(p, { device: device.id, missed: e.message });
        continue;
      }
      await driver.screenshot(join(folder, file));
      const wide = await driver.wide();
      keep(p, { device: device.id, screenshot: `${at}/${file}`, ...(wide ? { wide } : {}) });
    }
    // Phones often hide the workspace, and asking the first page after every screen is slow, so it is asked once at the end.
    await driver.stayed(`opening the pages on ${device.name}`);
  } finally { await driver.close(); }
}

/** Explores the app and saves what it found. The live page can follow each screen as it is reached. */
export async function crawl(dir, config, options = {}) {
  const report = reporter(dir, 'crawl');
  try {
    const result = config.platform === 'ios' ? await (await import('./explore-ios.mjs')).exploreIos(dir, config, { ...options, report }) : await exploreWeb(dir, config, options, report);
    report.end();
    return result;
  } catch (e) { report.fail(); throw e; }
}

async function exploreWeb(dir, config, { seeds = [] }, report) {
  const driver = await openWeb(dir, config);
  // Each crawl has a folder of its own, so one that stops leaves the last one and its pictures as they were.
  const shots = `shots/pages/${Date.now()}`;
  const pages = [], skipped = [], seen = new Set(), perShape = new Map();
  let limitHit = false;
  const skip = (url, reason) => skipped.push({ url: shareable(url, config), reason });
  const queue = [];
  const offer = (href, text = '', forced = false) => {
    let url;
    try { url = normalise(href, config.baseUrl); } catch { return; }
    if (!/^https?:/.test(url) || seen.has(url)) return;
    seen.add(url);
    if (!isAllowed(url, config)) return skip(url, `${new URL(url).host} is not an allowed host`);
    if (isOffLimits(url, config)) return skip(url, 'Off limits for this audit');
    if (isRiskyLink(url, text)) return skip(url, 'Risky link: it could sign out, delete, or buy something');
    const shape = shapeOf(url), n = perShape.get(shape) ?? 0;
    if (!forced && n >= config.maxPerRoute) { limitHit = true; return skip(url, `Limit: already opened ${n} pages like this one`); }
    perShape.set(shape, n + 1);
    queue.push(url);
  };

  try {
    await driver.start();
    if (!driver.signedIn) for (const action of config.login ?? []) await driver.act(action);
    await driver.stayed();
    mkdirSync(join(stateDir(dir), shots), { recursive: true });
    offer(config.baseUrl, '', true);
    for (const s of seeds) offer(s, '', true);

    while (queue.length) {
      const url = queue.shift();
      if (pages.length >= config.maxPages) { limitHit = true; skip(url, `Limit: ${config.maxPages} pages already opened`); continue; }
      driver.logs();
      try { await driver.goto(url); } catch (e) {
        // A page can move the audit and then fail. When it only asks to sign in again, there is no workspace to look for.
        if (!e.walled) await driver.stayed(url);
        skip(url, e.message);
        continue;
      }
      await driver.stayed(url);
      const landed = normalise(driver.location(), config.baseUrl);
      if (landed !== url) {
        if (pages.some(p => p.url === landed)) continue;
        seen.add(landed);
      }
      const screenshot = `${shots}/${String(pages.length + 1).padStart(3, '0')}.png`;
      await driver.screenshot(join(stateDir(dir), screenshot));
      const tree = await driver.tree();
      const links = tree.filter(c => c.href).map(c => ({ url: normalise(c.href, config.baseUrl), text: c.name }));
      pages.push({ url: landed, title: await driver.title(), screenshot, controls: tree.map(({ role, name }) => ({ role, name })), links: links.map(l => ({ ...l, url: shareable(l.url, config) })), ...driver.logs() });
      for (const l of links) offer(l.url, l.text);
      report.save({ pages: brief(pages) });
    }
  } finally { await driver.close(); }

  if (pages.length) for (const [i, device] of phonesFor(config).entries()) await photographOnPhone(dir, config, pages, device, !i, shots, n => report.save({ pages: brief(pages), on: device.name, done: n }));

  const marks = hasState(dir, 'exploration') ? readState(dir, 'exploration').marks : [];
  const result = { pages, skipped, limitHit, marks };
  writeState(dir, 'exploration', result);
  const all = join(stateDir(dir), 'shots', 'pages');
  for (const old of readdirSync(all)) if (old !== basename(shots)) rmSync(join(all, old), { recursive: true, force: true });
  return result;
}
