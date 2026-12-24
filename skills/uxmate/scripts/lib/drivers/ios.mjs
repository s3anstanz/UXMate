import { findAll, screenOf, scrollsOf, skipReason, isRiskyControl } from './ios-screen.mjs';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolveValue } from '../safety.mjs';
import { signedInPhone } from '../session.mjs';
import { startSession } from './appium.mjs';
import { verifiedBuild } from './ios-build.mjs';

const roles = {
  Button: 'button',
  Link: 'link',
  Cell: 'row',
  TextField: 'textbox',
  SecureTextField: 'textbox',
  TextView: 'textbox',
  SearchField: 'textbox',
  Switch: 'switch',
  Tab: 'tab',
  StaticText: 'text',
  NavigationBar: 'heading',
  Slider: 'slider',
  Image: 'image',
  ScrollView: 'scroll',
  Table: 'scroll',
  CollectionView: 'scroll',
  Alert: 'dialog',
  Sheet: 'dialog',
  ActionSheet: 'dialog',
  Popover: 'dialog',
};
const yes = (v) => [true, 1, '1', 'true'].includes(v);

export function controls(root) {
  const out = [];
  function visit(n, ancestors, identifier = n.rawIdentifier) {
    const type = n.type.replace(/^XCUIElementType/, '');
    if (type === 'Keyboard') return;
    const { x, y, width, height } = n.rect ?? {};
    const visible = yes(n.isVisible ?? n.visible);
    const inside = (kind) => ancestors.some((a) => a.type === kind);
    let role = roles[type];
    if (type === 'Button' && (inside('TabBar') || inside('SegmentedControl'))) role = 'tab';
    if (type === 'StaticText' && inside('NavigationBar')) role = 'heading';
    // React Native draws each text inside an identical one. Only the inner one counts, with the identifier of either.
    const twin = type === 'StaticText' && n.children?.find((k) => k.type.endsWith('StaticText') && k.label === n.label && JSON.stringify(k.rect) === JSON.stringify(n.rect));
    if (visible && role && !twin && width > 0 && height > 0) {
      out.push({
        role,
        type,
        name: n.label ?? '',

        accessibilityIdentifier: identifier ?? '',
        containers: ancestors.flatMap((a) => [a.type, a.id]).filter(Boolean),
        frame: [x, y, width, height],
        enabled: yes(n.isEnabled ?? n.enabled ?? true),
        selected: yes(n.isSelected ?? n.selected) || (role === 'tab' && n.value === '1'),
        ...(role === 'switch' ? { on: yes(n.value) } : {}),
        ...(role === 'textbox' && type !== 'SecureTextField' ? { value: String(n.value ?? '') } : {}),
      });
    }
    for (const child of n.children ?? []) visit(child, [...ancestors, { type, id: n.rawIdentifier }], child === twin ? child.rawIdentifier || identifier : undefined);
  }
  visit(root, []);
  return out;
}

/** Whether a loading spinner is on the screen. */
const isLoading = (n) =>
  (n.type?.endsWith('ActivityIndicator') && yes(n.isVisible ?? n.visible) && n.rect?.width > 0) ||
  (n.children ?? []).some(isLoading);
/** A launch screen shows a picture at most. */
const isBare = (tree) => tree.every((c) => ['image', 'scroll'].includes(c.role));

function select(tree, locator) {
  const { name, accessibilityIdentifier } = locator;
  if (!accessibilityIdentifier && !name) throw Error('A label or accessibility identifier is required');
  const found = findAll(tree, locator);
  if (found.length > 1) throw Error('Ambiguous iOS target. Specify an identifier or container');
  return found[0];
}

const quote = (value) => JSON.stringify(value);
const elementKey = 'element-6066-11e4-a52e-4f735466cecf';
function safeTarget(c) {
  if (!c.enabled) throw Error('iOS target is disabled');
  if (isRiskyControl(c.name, c.accessibilityIdentifier)) throw Error('Blocked risky iOS control');
}

export function iosDriver(api, config, { approveActions = false, patience = 15000, signedIn = false } = {}) {
  const { call, mobile, source, close } = api,
    { bundleId } = config.ios;
  let snapshot,
    waitedFor,
    sensitive = false,
    logs = {};
  async function foreground() {
    if ((await mobile('activeAppInfo')).bundleId !== bundleId)
      throw Error('iOS left the target app or opened a system prompt');
  }
  async function observe() {
    await foreground();
    const root = await source();
    const tree = controls(root);
    const size = { width: root.rect.width, height: root.rect.height };
    return { tree, size, ...screenOf(tree), waiting: isBare(tree) || isLoading(root), signature: JSON.stringify([size, tree]) };
  }
  /**
   * Waits until the screen stops changing. A launch screen or a loading spinner looks still too, so those get
   * more time. A spinner may never end, so the same screen is only waited for once.
   */
  async function settle() {
    const until = Date.now() + patience;
    let previous = snapshot?.signature,
      still;
    do {
      const current = await observe();
      still = current.signature === previous;
      if (still) {
        snapshot = current;
        if (!current.waiting || current.signature === waitedFor) return;
      }
      previous = current.signature;
      await sleep(350);
    } while (Date.now() < until);
    if (!still) throw Error('iOS screen did not settle');
    waitedFor = snapshot.signature;
  }
  /** Why a check failed, from the screen it ended on. */
  function said(tree, locator, absent, value) {
    const found = findAll(tree, locator);
    if (absent) return 'It was still on the screen';
    if (found.length > 1) return 'More than one control matched';
    if (found.length && value !== undefined) return found[0].value === undefined ? 'It is not a text field that can be read' : sensitive ? 'It held something else' : `It held ${quote(found[0].value)}`;
    if (found.length) return found[0].on === undefined ? 'It is not a switch' : `It was ${found[0].on ? 'on' : 'off'}`;
    const { name, ...rest } = locator;
    const same = locator.accessibilityIdentifier && name !== undefined ? findAll(tree, rest) : [];
    if (same.length !== 1) return 'It was not on the screen';
    return sensitive ? 'It said something else' : `It said ${quote(same[0].name)}`;
  }
  /** The words a control shows, for a check that only gave its name in the code. */
  const onScreen = (found, { name }) => (name === undefined && !sensitive && found.length === 1 && found[0].name ? { name: found[0].name } : {});
  /**
   * Waits for an expected outcome, on a screen that has stopped changing. A screen that cannot be read
   * throws, so "it did not happen" is never confused with "it could not be checked". A loading screen is
   * waited out first, as in settle(), so an outcome is never judged on a screen that is still filling in.
   */
  async function check({ absent = false, on, value, ...locator }) {
    const until = Date.now() + patience;
    let previous, current, still;
    do {
      if (current) await sleep(350);
      previous = current?.signature;
      current = await observe();
      still = current.signature === previous;
      if (!still) continue;
      snapshot = current;
      if (!current.tree.length) continue;
      if (current.waiting && current.signature !== waitedFor && Date.now() + 350 < until) continue;
      const found = findAll(current.tree, locator);
      if (absent ? !found.length : found.length === 1 && (on === undefined || found[0].on === on) && (value === undefined || found[0].value === value)) {
        if (current.waiting) waitedFor = current.signature;
        return { passed: true, ...onScreen(found, locator) };
      }
    } while (Date.now() < until);
    if (!still) throw Error('iOS screen did not settle');
    if (current.waiting) waitedFor = current.signature;
    if (!current.tree.length) throw Error('The iOS screen was empty, so it could not be checked');
    return { passed: false, saw: said(current.tree, locator, absent, value), ...onScreen(findAll(current.tree, locator), locator) };
  }
  async function launch(initial) {
    if (!initial) await mobile('terminateApp', { bundleId });
    // The fixture was set up before the person signed in. Doing it again could sign them out.
    const args = initial && !signedIn && config.ios.resetStrategy === 'fixture' ? config.ios.fixtureArguments : [];
    await mobile('launchApp', { bundleId, arguments: args });
    await settle();
    if (isBare(snapshot.tree)) throw Error('The app never got past its launch screen');
  }
  /** The live elements at a frame of the snapshot. */
  async function atFrame(found, frame) {
    const at = [];
    for (const e of found) {
      const r = e[elementKey] && (await call('/element/' + e[elementKey] + '/rect'));
      if (r && [r.x, r.y, r.width, r.height].every((v, i) => Math.abs(v - frame[i]) < 1)) at.push(e);
    }
    return at;
  }
  async function target(action, discovery) {
    await settle();
    const back = action.type === 'back';
    const locator = back
      ? { role: 'button', container: 'NavigationBar', accessibilityIdentifier: 'BackButton' }
      : action;
    const c = select(snapshot.tree, locator);
    if (!c) throw Error('No matching visible iOS control');
    safeTarget(c);
    if (discovery) {
      const reason = skipReason(c, config.ios.navigation ?? []);
      if (reason || snapshot.tree.some((x) => x.role === 'dialog'))
        throw Error(reason || 'Blocked dialog');
    }
    if (action.type === 'fill' && c.role !== 'textbox') throw Error('Expected a text field');
    const predicate = [
      'visible == 1',
      'type == ' + quote('XCUIElementType' + c.type),
      c.accessibilityIdentifier
        ? 'name == ' + quote(c.accessibilityIdentifier)
        : 'label == ' + quote(c.name),
    ];
    let found = await call('/elements', {
      using: '-ios predicate string',
      value: predicate.join(' AND '),
    });
    // The predicate cannot express a container, so keep the live element at the
    // snapshot frame that the container-scoped locator chose.
    if (found.length > 1) found = await atFrame(found, c.frame);
    if (c.type === 'StaticText') found = found.slice(-1); // the inner one of a text drawn twice
    if (found.length !== 1 || !found[0][elementKey])
      throw Error('Missing or ambiguous live iOS target');
    const path = '/element/' + found[0][elementKey];
    const label = (await call(path + '/attribute/label')) ?? '';
    if (label !== c.name || isRiskyControl(label) || !(await call(path + '/enabled')))
      throw Error('Unsafe or changed iOS target');
    await foreground();
    const [x, y, w, h] = c.frame,
      { width, height } = snapshot.size;
    return { path, box: [x / width, y / height, w / width, h / height], control: c };
  }
  async function scroll(a) {
    await settle();
    const scrolls = scrollsOf(snapshot.tree);
    const targets = scrolls.filter((c) => (c.accessibilityIdentifier || c.type) === a.container);
    if (
      targets.length !== 1 ||
      snapshot.tree.some((c) => c.role === 'dialog') ||
      scrolls.some((c) =>
        c.containers.some((k) => ['Table', 'CollectionView', 'ScrollView'].includes(k)),
      )
    )
      throw Error('Ambiguous, nested or blocked scroll container');
    const c = targets[0];
    const value =
      'type == ' +
      quote('XCUIElementType' + c.type) +
      ' AND visible == 1' +
      (c.accessibilityIdentifier ? ' AND name == ' + quote(c.accessibilityIdentifier) : '');
    let elements = await call('/elements', { using: '-ios predicate string', value });
    if (elements.length > 1) elements = await atFrame(elements, c.frame);
    if (elements.length !== 1 || !elements[0][elementKey])
      throw Error('Missing or ambiguous scroll container');
    await foreground();
    // WDA scroll direction names the destination, while swipe names finger motion.
    await mobile('scroll', {
      direction: a.value === 'up' ? 'down' : 'up',
      elementId: elements[0][elementKey],
      distance: 0.65,
    });
  }
  async function act(a, discovery = false) {
    if (discovery && !(a.type === 'click' || (a.type === 'swipe' && a.container)))
      throw Error('Unsupported discovery action');
    if (a.type !== 'launch' && !approveActions && !discovery)
      throw Error('Review the iOS actions and pass --approve-actions');
    await foreground();
    let box;
    let start = Date.now();
    switch (a.type) {
      case 'launch':
        await launch(false);
        break;
      case 'click':
      case 'back':
      case 'fill': {
        const hit = await target(a, discovery);
        box = hit.box;
        const fill = a.type === 'fill';
        if (fill && hit.control.type === 'SecureTextField' && !/^\$[A-Z_][A-Z0-9_]*$/.test(a.value))
          throw Error('Use an environment reference for secure fields');
        const text = fill ? resolveValue(a.value) : undefined;
        if (fill && /^\$[A-Z_][A-Z0-9_]*$/.test(a.value)) sensitive = true;
        start = Date.now();
        await call(hit.path + '/click', {});
        if (fill) {
          await foreground();
          const readable = hit.control.type !== 'SecureTextField';
          const holds = async () => (await call(hit.path + '/attribute/value')) ?? '';
          await call(hit.path + '/clear', {});
          // WebDriverAgent takes a field that holds only spaces for an empty one, so those are deleted one by one.
          const left = readable ? await holds() : '';
          if (left && !left.trim()) await call(hit.path + '/value', { text: '\b'.repeat(left.length) });
          await call(hit.path + '/value', { text });
          const now = readable ? await holds() : text;
          if (now !== text)
            throw Error('Text field did not accept the requested input.' + (sensitive ? '' : ` It holds ${quote(now)}`));
        }
        break;
      }
      case 'swipe':
        if (!['up', 'down'].includes(a.value)) throw Error('Swipe must be up or down');
        if (a.container) await scroll(a);
        else await mobile('swipe', { direction: a.value });
        break;
      case 'press':
        if (!['Enter', 'Return'].includes(a.value)) throw Error('Only Return is supported on iOS');
        await mobile('keys', { keys: ['\n'] });
        break;
      default:
        throw Error('Unsupported iOS action: ' + a.type);
    }
    const ms = Date.now() - start;
    await foreground();
    if (a.type !== 'launch') snapshot = undefined;
    return { ms, box };
  }
  /** "settling" allows the picture to be of a screen that is still filling up, for a caller that reads the screen again after.
   *  "recheck" runs before each new try, because what was checked may have changed too. */
  async function screenshot(file, { settling = false, recheck } = {}) {
    // A detail that loads late can change the screen under the picture, so it gets a few tries.
    let hidden, png;
    const at = snapshot?.url;
    for (let tries = 1; ; tries++) {
      if (!snapshot) await settle();
      if (tries > 1) await recheck?.();
      // What was checked on one screen says nothing about another.
      if (at && !settling && snapshot.url !== at) throw Error('Screen changed during capture');
      await foreground();
      hidden = sensitive || snapshot.tree.some((c) => c.type === 'SecureTextField');
      png = hidden ? null : await call('/screenshot');
      await foreground();
      if ((await observe()).signature === snapshot.signature) break;
      if (tries === 4) throw Error('Screen changed during capture');
      snapshot = undefined;
    }
    if (png) writeFileSync(file, Buffer.from(png, 'base64'), { mode: 0o600 });
    const entries = await call('/se/log', { type: 'syslog' }).catch(() => null);
    const faults = entries?.filter(
      (e) => e.message?.includes(bundleId) && /\b(fault|crash)\b/i.test(e.message),
    );
    logs = {
      consoleErrors: faults?.length ? ['iOS reported a possible app fault'] : [],
      failedRequests: [],
      logsAvailable: Array.isArray(entries),
    };
    return !hidden;
  }
  async function current() {
    if (!snapshot) await settle();
    return snapshot;
  }
  return {
    signedIn,
    start: () => launch(true),
    async restart() {
      await mobile('terminateApp', { bundleId });
      if (!signedIn && config.ios.resetStrategy === 'reinstall') await api.reinstall();
      snapshot = undefined;
      await launch(true);
    },
    explore: (action) => act(action, true),
    sensitive: () => sensitive,
    act,
    settle,
    check,
    screenshot,
    close,
    tree: async () => (await current()).tree,
    size: async () => (await current()).size,
    location: () => snapshot?.url,
    title: () => snapshot?.title ?? '',
    where: async (locator) => select((await current()).tree, locator)?.frame,
    logs() {
      const result = logs;
      logs = {};
      return result;
    },
  };
}

export async function openIos(dir, config, options = {}) {
  const ios = config.ios;
  const build = verifiedBuild(dir, ios);
  if (ios.resetStrategy === 'fixture' && !ios.fixtureArguments?.length)
    throw Error('Missing fixture launch arguments');
  const phone = options.signedOut ? undefined : await signedInPhone(dir);
  const api = await startSession(build, ios, () => verifiedBuild(dir, ios), phone);
  return iosDriver(api, config, { ...options, signedIn: !!phone });
}
