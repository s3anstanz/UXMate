const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

export function isAllowed(url, config) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  return [...LOCAL, ...(config.allowedHosts ?? [])].some(h => h === u.hostname || h === u.host);
}

const RISKY = /\b(log ?out|sign ?out|delete|remove|destroy|erase|unsubscribe|deactivate|purchase|buy|pay|place order|revoke|cancel \w+|reset (all|data|everything))\b/i;
const words = s => s.replace(/[-_/.?&=]+/g, ' ').trim();

export const isRiskyName = name => RISKY.test(words(name ?? ''));

/** True for links that could change or destroy something when opened. */
export function isRiskyLink(url, text = '') {
  let path = url;
  try { const u = new URL(url, 'http://localhost'); path = u.pathname + u.search + u.hash; } catch { /* use as given */ }
  return isRiskyName(decodeURIComponentSafe(path)) || /\/cancel(\/|$|\?)/i.test(path) || isRiskyName(text);
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

/** "$NAME" means: read it from the environment, so secrets stay out of state files. */
export function resolveValue(value = '') {
  const m = /^\$([A-Z_][A-Z0-9_]*)$/.exec(value);
  if (!m) return value;
  if (process.env[m[1]] === undefined) throw new Error(`Set the ${m[1]} environment variable first`);
  return process.env[m[1]];
}
