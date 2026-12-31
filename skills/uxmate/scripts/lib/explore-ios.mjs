import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { brief } from './crawl.mjs';
import { logIn, resolveValue } from './safety.mjs';
import { openIos } from './drivers/ios.mjs';
import { findAll, headingOf, screenOf, scrollsOf, skipReason } from './drivers/ios-screen.mjs';
import { currentMarks } from './audit.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';

function proposal(page, root) {
  const chain = [{ action: { type: 'launch' }, url: root.url, title: root.title }, ...page.path];
  const steps = chain.map(({ action, url }, i) => ({
    id: 'step' + i,
    label: i === 0 ? 'Launch app' : action.type === 'swipe' ? 'Scroll down' : 'Open ' + action.name,
    action,
    expectedScreen: url,
    friction: [],
    next: i + 1 < chain.length ? [{ to: 'step' + (i + 1), label: 'Continue' }] : [],
  }));
  return {
    id: 'ios-' + page.screenId + '-' + page.stateId,
    title: 'Open ' + page.title,
    persona: 'App user',
    goal: 'Reach ' + page.title,
    score: 1,
    confidence: 'medium',
    foundBy: ['iOS exploration'],
    evidence: [page.url, ...(page.screenshot ? [page.screenshot] : [])],
    dissent: [],
    steps,
  };
}

function offers(tree, navigation, skip) {
  if (tree.some((c) => c.role === 'dialog')) {
    skip('Dialog or sheet requires review');
    return [];
  }
  const actions = [],
    rows = new Map();
  const rank = (c) =>
    c.role === 'tab'
      ? 0
      : c.containers.includes('NavigationBar')
        ? 1
        : c.role === 'row' || c.containers.includes('Cell')
          ? 2
          : 3;
  for (const c of [...tree].sort((a, b) => rank(a) - rank(b))) {
    if (['text', 'image', 'heading', 'scroll'].includes(c.role) || (c.role === 'row' && !c.name))
      continue;
    const reason = skipReason(c, navigation);
    if (reason) {
      skip(reason, c);
      continue;
    }
    const locator = { role: c.role, name: c.name };
    if (c.role === 'tab')
      locator.container = c.containers.includes('TabBar') ? 'TabBar' : 'SegmentedControl';
    else if (c.accessibilityIdentifier) locator.accessibilityIdentifier = c.accessibilityIdentifier;
    if (findAll(tree, locator).length !== 1) {
      skip('Ambiguous control', c);
      continue;
    }
    if (rank(c) === 2) {
      const list = c.containers.join('/');
      const n = rows.get(list) ?? 0;
      if (n >= 2) {
        skip('Row sampling limit', c);
        continue;
      }
      rows.set(list, n + 1);
    }
    actions.push({ type: 'click', ...locator });
  }
  const scrolls = scrollsOf(tree);
  if (
    scrolls.some((c) => c.containers.some((k) => ['Table', 'CollectionView', 'ScrollView'].includes(k)))
  ) {
    skip('Unsupported nested scrolling');
    return actions;
  }
  for (const c of scrolls) {
    const container = c.accessibilityIdentifier || c.type;
    if (scrolls.filter((s) => (s.accessibilityIdentifier || s.type) === container).length !== 1)
      skip('Ambiguous scroll container', c);
    else actions.push({ type: 'swipe', value: 'up', container });
  }
  return actions;
}

/** Whether a control leads to the same place from every screen: a real tab, or one in a row of three or more like it at the bottom of the screen, outside anything that scrolls. */
function inTabBar(c, tree, height) {
  if (c.containers.includes('TabBar')) return true;
  if (!c.frame || c.containers.some((k) => ['ScrollView', 'Table', 'CollectionView', 'Cell'].includes(k))) return false;
  const row = tree.filter((x) => x.role === c.role && x.frame?.[1] === c.frame[1] && x.frame[3] === c.frame[3]);
  return row.length > 2 && c.frame[1] > height - 150;
}
/** What a person typed is not needed to tell screens apart, so it is not saved. */
const unfilled = (tree) => tree.map(({ value, ...c }) => c); // eslint-disable-line no-unused-vars
/** The exploration used up what it may. That is no failure of the step it stopped at. */
class Limit extends Error { limit = true; }
export async function exploreIos(
  dir,
  config,
  { open = openIos, seeds = [], approveActions = false, now = Date.now, report } = {},
) {
  if (seeds.length) throw Error('URL seeds are unavailable for native discovery');
  if (config.login?.length && !approveActions)
    throw Error('Review the configured login before using crawl --approve-actions');
  const { navigation = [], maxActions = 200, maxDepth = 8, maxDurationSeconds = 600 } = config.ios;
  const pages = [],
    skipped = [],
    queue = [],
    limits = new Set(),
    seen = new Map(),
    offered = new Set(),
    views = new Set();
  const marks = currentMarks(dir);
  const folder = 'shots/pages/ios-' + Date.now();
  const inventory = hasState(dir, 'inventory')
    ? readState(dir, 'inventory').items.filter((i) => i.kind === 'screen')
    : [];
  const secrets = (config.login ?? [])
    .filter((a) => a.type === 'fill' && /^\$[A-Z_][A-Z0-9_]*$/.test(a.value))
    .map((a) => resolveValue(a.value))
    .filter(Boolean);
  const driver = await open(dir, config, { approveActions });
  const start = now();
  let actions = 0,
    height,
    current,
    root,
    remaining = 0,
    failedPaths = 0;
  const check = () => {
    if (now() - start >= maxDurationSeconds * 1000) throw new Limit('maxDurationSeconds');
  };
  async function perform(fn) {
    check();
    if (actions >= maxActions) throw new Limit('maxActions');
    actions++;
    await fn();
    check();
  }
  const skip = (url, reason, c) =>
    skipped.push({
      url,
      reason,
      ...(c
        ? { control: { role: c.role, name: c.name, accessibilityIdentifier: c.accessibilityIdentifier } }
        : {}),
    });
  async function observe() {
    check();
    const tree = await driver.tree();
    // Never serialize a login value echoed in a label, identifier or container.
    if (
      secrets.length &&
      tree.some((c) =>
        [c.name, c.accessibilityIdentifier, ...c.containers].some((value) =>
          secrets.some((secret) => value.includes(secret)),
        ),
      )
    ) {
      throw Error('Login data visible in accessibility tree. Capture suppressed');
    }
    const screen = screenOf(tree);
    ({ height } = await driver.size());
    return { ...screen, tree };
  }
  /** Looks again for a moment when a known screen seems different, because details can load late. */
  async function arrive(known) {
    let screen = await observe();
    for (let i = 0; known && i < 4 && (screen.viewport !== known.viewport || screen.url !== known.url); i++) {
      await sleep(500);
      await driver.settle();
      screen = await observe();
    }
    return screen;
  }
  const same = (a, b) => a.url === b.url && a.viewport === b.viewport;
  async function relaunch(known) {
    await perform(() => (root ? driver.restart() : driver.start()));
    if (!driver.signedIn && config.login?.length) {
      await logIn(config, a => perform(() => driver.act(a)));
      await driver.settle();
    }
    return arrive(known);
  }
  async function reset() {
    let home = await relaunch(root);
    if (root && !same(home, root)) {
      // The first launch may have been caught before everything loaded. What two launches in a row agree on is the real start.
      const again = home.title === root.title && (await relaunch(home));
      if (!again || !same(again, home)) throw Error('Starting screen or fixture changed');
      const page = pages[0], old = page.url, { view, picture } = await photograph(again, [], page.screenshot ?? folder + '/001.png');
      home = view;
      delete page.screenshot;
      delete page.captureOmitted;
      Object.assign(page, described(home, picture));
      for (const x of [...skipped, ...pages.flatMap((p) => p.links)]) if (x.url === old) x.url = page.url;
      report?.save({ pages: brief(pages) });
      seen.set(home.url, page);
      views.add(home.url + ':' + home.viewport);
      enqueue(home, page, []);
    }
    current = home.viewport;
    return home;
  }
  async function advance(action, known) {
    current = undefined;
    await perform(() => driver.explore(action));
    await driver.settle();
    const screen = await arrive(known);
    current = screen.viewport;
    return screen;
  }
  async function restore(parent) {
    if (current === parent.viewport) return;
    await reset();
    for (const hop of parent.path) {
      const next = await advance(hop.action, hop);
      if (next.url !== hop.url) throw Error('Replay reached a different destination');
      // Rows may have loaded since. The next control is still looked up on the live screen before it is used.
      hop.viewport = next.viewport;
    }
    parent.viewport = current;
  }
  /** Whether a control that stays on every screen can be used from here, without starting the app again. */
  async function inReach({ action, stays }) {
    if (!stays || !current) return false;
    const { tree } = await observe();
    const found = findAll(tree, action);
    return found.length === 1 && inTabBar(found[0], tree, height) && !skipReason(found[0], navigation) && !tree.some((c) => c.role === 'dialog');
  }
  function enqueue(view, page, path) {
    const local = [];
    for (const action of offers(view.tree, navigation, (reason, c) => skip(page.url, reason, c))) {
      const scroll = action.type === 'swipe';
      const c = !scroll && findAll(view.tree, action)[0];
      // A tab leads to the same place from every screen, so each is followed once. The segments of one screen are not tabs.
      const stays = Boolean(c && inTabBar(c, view.tree, height)), tab = stays && action.role === 'tab';
      const key = JSON.stringify([tab ? 'tabs' : page.url, scroll ? view.viewport : null, action]);
      if (offered.has(key)) continue;
      offered.add(key);
      // Many apps draw their own tab bar out of plain buttons.
      if (stays && !tab) {
        const fixed = JSON.stringify([c.role, c.name, c.accessibilityIdentifier, c.frame]);
        if (offered.has(fixed)) {
          skip(page.url, 'Followed from another screen', c);
          continue;
        }
        offered.add(fixed);
      }
      if (tab && (page.title === action.name || pages.some((p) => p.title === action.name))) continue;
      if (path.length >= maxDepth) {
        limits.add('maxDepth');
        remaining++;
        skip(page.url, 'Depth limit', action);
        continue;
      }
      const job = { parent: { page, path, viewport: view.viewport }, action, stays };
      // Use the current viewport while it is still verified. Defer alternative
      // branches to a fresh launch and guarded replay.
      if (path.length && (scroll || path.at(-1).action.type === 'swipe')) local.push(job);
      else queue.push(job);
    }
    queue.unshift(...local);
  }
  /** Takes the picture of a screen, and returns the screen as it was then: details may have come in after the first look. */
  async function photograph(view, path, file) {
    const captured = await driver.screenshot(join(stateDir(dir), file), { settling: true });
    const after = await observe();
    if (path.length && after.url !== view.url) throw Error('Screen changed during capture');
    current = after.viewport;
    if (path.length) path.at(-1).viewport = after.viewport;
    else root = after;
    return { view: after, picture: captured === false ? { captureOmitted: 'Sensitive input' } : { screenshot: file } };
  }
  /** What is saved about a screen itself, whichever way it was reached. */
  function described(view, picture) {
    const { tree, viewport, ...info } = view; // eslint-disable-line no-unused-vars
    const exact = inventory.filter((item) => item.path === view.url);
    const candidates = exact.length ? exact : inventory.filter((item) => item.name === view.title);
    const association = {
      status:
        exact.length === 1
          ? 'verified'
          : candidates.length > 1
            ? 'ambiguous'
            : candidates.length
              ? 'unverified'
              : 'unmatched',
      itemIds: candidates.map((item) => item.id),
      evidence: exact.length ? 'exact address' : candidates.length ? 'title only' : 'none',
    };
    return { ...info, association, controls: unfilled(tree), ...picture, consoleErrors: [], failedRequests: [], networkAvailable: false, ...driver.logs() };
  }
  async function capture(before, path) {
    const screenshot = folder + '/' + String(pages.length + 1).padStart(3, '0') + '.png';
    const { view, picture } = await photograph(before, path, screenshot);
    const page = { ...described(view, picture), path, alternatePaths: [], links: [], scrolls: [] };
    pages.push(page);
    report?.save({ pages: brief(pages) });
    seen.set(page.url, page);
    views.add(page.url + ':' + view.viewport);
    enqueue(view, page, path);
    return page;
  }
  try {
    mkdirSync(join(stateDir(dir), folder), { recursive: true });
    root = await reset();
    await capture(root, []);
    while (queue.length) {
      check();
      if (pages.length >= config.maxPages) throw new Limit('maxPages');
      const job = queue.shift(),
        { parent, action } = job;
      const from = parent.page;
      try {
        if (!(await inReach(job))) await restore(parent);
        let view = await advance(action);
        const hop = { action, url: view.url, viewport: view.viewport, title: view.title };
        const path = [...parent.path, hop];
        if (action.type === 'swipe') {
          if (
            headingOf(view.tree) !== headingOf(from.controls) ||
            !view.tree.some(
              (c) => c.role === 'scroll' && (c.accessibilityIdentifier || c.type) === action.container,
            )
          )
            throw Error('Scroll changed the destination');
          const key = from.url + ':' + view.viewport;
          if (views.has(key)) {
            skip(from.url, 'End of scroll or repeated content');
            continue;
          }
          views.add(key);
          const file = folder + '/scroll-' + views.size + '.png';
          let picture;
          ({ view, picture } = await photograph(view, path, file));
          views.add(from.url + ':' + view.viewport);
          from.scrolls.push({
            path,
            controls: unfilled(view.tree),
            viewport: view.viewport,
            ...picture,
          });
          enqueue(view, from, path);
          continue;
        }
        if (view.viewport === parent.viewport) {
          skip(from.url, 'No visible change', action);
          continue;
        }
        let page = seen.get(view.url);
        if (page) {
          if (page.alternatePaths.length < 2) page.alternatePaths.push(path);
          else skip(from.url, 'Equivalent arrival limit', action);
          if (!views.has(view.url + ':' + view.viewport)) page.reviewIdentity = true;
        } else page = await capture(view, path);
        from.links.push({ url: page.url, text: action.name });
      } catch (error) {
        current = undefined;
        if (error instanceof Limit) {
          remaining++;
          throw error;
        }
        failedPaths++;
        skip(from.url, error.message, action);
      }
    }
  } catch (error) {
    if (!(error instanceof Limit)) throw error;
    limits.add(error.message);
  } finally {
    await driver.close();
  }
  const workflows = pages.slice(1, 1 + config.maxWorkflows).map((page) => proposal(page, root));
  const result = {
    pages,
    skipped,
    marks,
    limitHit: limits.size > 0,
    limits: [...limits],
    remaining: remaining + queue.length,
    actions,
    failedPaths,
    elapsedMs: now() - start,
    workflowCount: workflows.length,
  };
  writeState(dir, 'exploration', result);
  writeState(dir, 'proposals/ios', { persona: 'App user', ranBy: { agent: 'uxmate crawl', separate: true }, workflows });
  return result;
}
