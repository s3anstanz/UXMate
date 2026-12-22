import { createHash } from 'node:crypto';
import { isRiskyName } from '../safety.mjs';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 20);
const normalize = (s) =>
  s
    .replace(/\b\d{4}-\d\d-\d\d\b/g, '#')
    .replace(/\d+/g, '#')
    .trim();
const listItem = (c) => c.role === 'row' || c.containers.includes('Cell');
export const identityOf = (c) => (c.role === 'tab' ? c.name : c.accessibilityIdentifier || c.name);
// Identifiers such as "deleteAccount" or "account.delete" hide their words from a plain match.
export const spoken = (s = '') => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_.:/]/g, ' ');
export const isRiskyControl = (...names) => names.some((s) => isRiskyName(spoken(s)));

/** What a screen calls itself, if it does. */
export function headingOf(tree) {
  const heading = tree.find((c) => c.type === 'NavigationBar') ?? tree.find((c) => c.role === 'heading');
  const tab = tree.find((c) => c.role === 'tab' && c.selected);
  return heading?.name || heading?.accessibilityIdentifier || tab?.name || '';
}
/** A name for people to read: the largest text in the top part of a screen that has no heading. */
function largestText(tree) {
  const bottom = Math.max(...tree.map((c) => (c.frame ? c.frame[1] + c.frame[3] : 0)));
  const texts = tree.filter((c) => c.role === 'text' && c.name.trim() && c.frame?.[1] < bottom / 3);
  return texts.sort((a, b) => b.frame[3] - a.frame[3])[0]?.name.trim().slice(0, 60);
}

// Content changes inside a row must not manufacture a new destination. Keep
// the exact visible controls separately so replay can detect a changed list.
export function screenOf(tree) {
  const heading = tree.find((c) => c.type === 'NavigationBar') ?? tree.find((c) => c.role === 'heading');
  const tab = tree.find((c) => c.role === 'tab' && c.selected);
  const title = headingOf(tree);
  const stable = tree.filter(
    (c) => !['image', 'scroll'].includes(c.role) && (c.role !== 'row' || c.name),
  );
  const shape = stable
    .filter(
      (c) =>
        !(heading?.type === 'NavigationBar' && c.type === 'StaticText') &&
        !listItem(c) &&
        c.role !== 'text',
    )
    .map((c) => [c.role, normalize(identityOf(c))])
    .sort();
  const screenId = hash([normalize(title), tab?.name, shape]);
  const state = new Set();
  for (const c of stable) {
    if (listItem(c)) state.add('populated');
    if (c.role === 'row') continue;
    if (c.containers.includes('Sheet')) state.add('sheet');
    if (c.role === 'text' && !/\b(error|failed|empty|no results|unsaved|invalid)\b/i.test(c.name)) {
      if (title || c.accessibilityIdentifier || listItem(c)) continue;
    }
    if (listItem(c) && c.role === 'button' && !c.accessibilityIdentifier) continue;
    state.add(JSON.stringify([c.role, normalize(identityOf(c)), c.enabled, c.selected]));
  }
  const stateId = hash([...state].sort());
  const viewport = hash(stable.map((c) => [c.role, identityOf(c), c.name, c.enabled, c.selected]));
  return {
    title: title || largestText(tree) || 'Untitled screen',
    screenId,
    stateId,
    viewport,
    url: 'screen://' + screenId + '/' + stateId,
  };
}

/**
 * The containers that scroll a screen up and down. A row of filters or cards that scrolls sideways is wide,
 * and much lower than the list it sits above or in.
 */
export function scrollsOf(tree) {
  const all = tree.filter((c) => c.role === 'scroll');
  const tallest = Math.max(...all.map((c) => c.frame?.[3] ?? 0));
  return all.filter((c) => !c.frame || c.frame[2] < c.frame[3] || c.frame[3] * 2 > tallest);
}

export function matches(c, locator) {
  return (
    (!locator.role || locator.role === c.role) &&
    (locator.name === undefined || locator.name === c.name) &&
    (!locator.accessibilityIdentifier ||
      locator.accessibilityIdentifier === c.accessibilityIdentifier) &&
    (!locator.container || c.containers.includes(locator.container))
  );
}

const blocked =
  /\b(save|send|submit|create|update|confirm|post|subscribe|join|share|upload|download|export|invite|grant|allow|checkout|order|transfer|donate|like|favorite|reset|clear|safari|mail|external|open in|continue|next|done|apply|add|edit)\b|https?:\/\//i;
export function skipReason(c, navigation) {
  if (!c.enabled) return 'Disabled control';
  if (!c.name.trim()) return 'Unlabeled control';
  if (!['tab', 'button', 'row', 'link'].includes(c.role)) return 'Input or state-changing control';
  const words = [c.name, c.accessibilityIdentifier].map(spoken);
  if (isRiskyControl(...words) || words.some((s) => blocked.test(s)) || /https?:\/\//i.test(c.name))
    return 'Risky, external or potentially mutating control';
  if (c.role === 'link') return 'External destination cannot be ruled out';
  if (c.containers.some((s) => ['Alert', 'Sheet', 'Popover', 'ActionSheet'].includes(s)))
    return 'Dialog or sheet';
  if (c.selected || c.accessibilityIdentifier === 'BackButton')
    return 'Already selected or back navigation';
  if (!navigation.some((rule) => (rule.name || rule.accessibilityIdentifier) && matches(c, rule)))
    return 'Unreviewed navigation';
  return '';
}
