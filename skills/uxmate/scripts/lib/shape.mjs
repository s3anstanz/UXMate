/** Same page, same key. Plain anchors are dropped; "#/route" addresses are kept. */
export function normalise(url, base) {
  const u = new URL(url, base);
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
