import { isRiskyLink } from './safety.mjs';

const trim = p => p.replace(/\/+$/, '') || '/';
const quote = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Understands /x/:id, /x/[id], /x/{id}, /x/<id>, /x/$id, catch-alls, and (groups). */
export function matchRoute(pattern, pathname) {
  const source = trim(pattern).split('/').filter(Boolean).map(part => {
    if (/^\(.*\)$/.test(part)) return '';
    if (/^\[\[\.\.\..+\]\]$/.test(part)) return '(?:/.+)?';
    if (/^\[\.\.\..+\]$/.test(part) || /^\*/.test(part) || /^:.+\*$/.test(part)) return '/.+';
    if (/^(:|\$).+/.test(part) || /^(\[.+\]|\{.+\}|<.+>)$/.test(part)) return '/[^/]+';
    return '/' + quote(part);
  }).join('');
  return new RegExp(`^${source || '/'}$`).test(trim(pathname));
}
const isDynamic = p => /[:$*[{<]/.test(p);
const addressOf = url => { const u = new URL(url); return /^#!?\//.test(u.hash) ? u.hash.replace(/^#!?/, '') : u.pathname; };

/** `walked` holds addresses that workflows reached, such as pages behind a form. */
export function coverage(inventory, exploration, walked = []) {
  const routes = inventory.items.filter(i => i.path);
  const best = url => {
    if (url.startsWith('screen://')) {
      const matches = routes.filter(r => r.path === url);
      return matches.length === 1 ? matches : [];
    }
    const hits = routes.filter(r => matchRoute(r.path, addressOf(url)));
    const exact = hits.filter(r => !isDynamic(r.path));
    return exact.length ? exact : hits;
  };
  const visited = new Set(), undocumented = [];
  for (const url of new Set([...exploration.pages.map(p => p.url), ...walked])) {
    const hits = best(url);
    hits.forEach(h => visited.add(h.id));
    if (!hits.length) undocumented.push(url);
  }
  const marks = new Map(exploration.marks.map(m => [m.itemId, m]));
  const out = { reached: [], blocked: [], unreached: [], undocumented };
  for (const item of inventory.items) {
    const mark = marks.get(item.id);
    if (visited.has(item.id) || mark?.status === 'reached') out.reached.push(item);
    else if (mark) out[mark.status].push({ ...item, reason: mark.reason });
    else {
      const skip = item.path && !item.path.startsWith('screen://') && exploration.skipped.find(s => { try { return !s.url.startsWith('screen://') && matchRoute(item.path, addressOf(s.url)); } catch { return false; } });
      out.unreached.push({ ...item, reason: skip ? skip.reason
        : item.path ? (isRiskyLink(item.path) ? 'Risky address: not opened' : 'No link to it was found')
        : 'Not checked yet: look for it, then use "uxmate mark"' });
    }
  }
  return out;
}
