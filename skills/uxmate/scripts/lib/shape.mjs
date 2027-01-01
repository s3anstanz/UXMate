/** An address with no user name or password in it. A link in the app may carry them, and addresses are saved and shown. */
export function withoutSignIn(url, base) {
  try { const u = new URL(url, base); if (!u.username && !u.password) return u.href; u.username = u.password = ''; return u.href; } catch { return url; }
}

/** Whether an address has a user name or password in it, also when it is written in an odd way that a browser still opens. */
export function hasSignIn(url) {
  // On its own and as a link on a page, because the two can be read differently.
  for (const base of [undefined, 'http://app']) try { const u = new URL(url, base); if (u.username || u.password) return true; } catch { /* the words can still show it */ }
  return /^([a-z][\w+.-]*:)?(\/\/)?[^/?#]*@/i.test(url.trim());
}

/** Same page, same key. Plain anchors are dropped; "#/route" addresses are kept. */
export function normalise(url, base) {
  const u = new URL(withoutSignIn(url, base));
  if (!/^#!?\//.test(u.hash)) u.hash = '';
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  return u.href;
}

const ID_PART = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{16,}|\d{4}-\d{2}-\d{2})$/i;

/** Pages that differ only by an id or a query value share a shape. */
export function shapeOf(url) {
  const u = new URL(url);
  if (u.protocol === 'screen:') return u.href;
  const path = u.pathname.split('/').map(p => ID_PART.test(p) ? ':id' : p).join('/');
  return [path, [...new Set(u.searchParams.keys())].sort().join('&'), u.hash].join('?');
}

/**
 * Which screen each step shows, so that a problem on a screen that several workflows use counts once. An iPhone screen has
 * no address, and other data can make it look like another one, so there only the words count.
 */
export function screensOf(workflows) {
  const screen = url => { try { return shapeOf(url).replace(/^screen:.*/, 'screen'); } catch { return url && null; } };
  return Object.fromEntries(workflows.map(w => [w.id, Object.fromEntries(w.steps.map(s => [s.id, screen([s, s.phone, ...Object.values(s.otherPhones ?? {})].find(x => x?.url)?.url)]))]));
}
