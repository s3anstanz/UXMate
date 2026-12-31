const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

export function isAllowed(url, config) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  // Once the person chose another copy of the app, a link back to the first one would mix the two.
  const left = config.chosen && new URL(config.chosen.baseUrl).origin;
  if (left && u.origin === left && left !== new URL(config.baseUrl).origin) return false;
  return [...LOCAL, ...(config.allowedHosts ?? [])].some(h => h === u.hostname || h === u.host);
}

/**
 * Whether an address is one to leave alone: inside a part of the app, such as "/admin", or with a query that changes
 * where the person is, such as "?team=" on any page or "/people?team=south" on one.
 */
export function isOffLimits(url, config) {
  const inside = (path, area) => !area || path === area || path.startsWith(`${area}/`);
  try {
    const u = new URL(url), [hash, hashQuery] = u.hash.replace(/^#!?/, '').split('?');
    const asked = [...u.searchParams, ...new URLSearchParams(hashQuery ?? '')];
    return (config.offLimits ?? []).some(a => {
      const [path, query] = a.split('?'), area = path.replace(/\/+$/, '');
      const matches = [...new URLSearchParams(query ?? '')].every(([k, v]) => asked.some(([key, value]) => key === k && (!v || v === value)));
      return matches && (inside(decodeURIComponentSafe(u.pathname), area) || inside(decodeURIComponentSafe(hash), area));
    });
  } catch { return false; }
}

const SIGN_IN = /(^|[/#])(log[-_]?in|sign[-_]?in|sso)(\.\w+)?(\/|$)/i;
const pageOf = u => u.origin + u.pathname.replace(/\/+$/, '') + (/^#!?\//.test(u.hash) ? u.hash.split('?')[0] : '');
/** True for the address the person said they sign in at, unless it is the app's own first page. */
export const isNamedSignIn = (url, { signInUrl, baseUrl } = {}) => {
  try { const at = pageOf(new URL(url, baseUrl)); return Boolean(signInUrl) && at === pageOf(new URL(signInUrl)) && at !== pageOf(new URL(baseUrl)); } catch { return false; }
};
/** True for an address that looks like a sign-in page, or is the one the person named. */
export const isSignInAddress = (url, config = {}) => {
  try {
    const u = new URL(url);
    return SIGN_IN.test(u.pathname) || SIGN_IN.test(u.hash.split('?')[0]) || isNamedSignIn(url, config);
  } catch { return false; }
};

/** Whether the page on screen is a sign-in page: another site, a sign-in address, or a password field. */
export async function asksToSignIn(page, config) {
  if (!isAllowed(page.url(), config) || isSignInAddress(page.url(), config)) return true;
  for (const el of await page.locator('input[type=password]').all()) if (await el.isVisible()) return true;
  return false;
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

/** Performs the login steps from config.json. When one fails, the error says so, or the first step of a workflow would get the blame. */
export async function logIn({ login }, act) {
  for (const a of login ?? []) try { await act(a); } catch (e) {
    if (!e.moved && !e.walled && !e.limit) e.message = `Signing in with the "login" steps in config.json did not work: ${e.message}`;
    throw e;
  }
}

/** Whether config.json has sign-in steps that can run here, with every secret they need set. Steps that only wait sign nobody in. */
export const hasLoginSteps = config => Boolean(config.login?.some(a => a.type !== 'wait')) && config.login.every(a => { try { resolveValue(a.value); return true; } catch { return false; } });

/** For an app behind the browser's own sign-in prompt: what to answer there, and only at the app's address. */
export const answerPrompt = ({ basicAuth, baseUrl }) => basicAuth ? { httpCredentials: { username: resolveValue(basicAuth.username), password: resolveValue(basicAuth.password), origin: new URL(baseUrl).origin } } : {};

/** "$NAME" means: read it from the environment, so secrets stay out of state files. */
export function resolveValue(value = '') {
  const m = /^\$([A-Z_][A-Z0-9_]*)$/.exec(value);
  if (!m) return value;
  if (process.env[m[1]] === undefined) throw new Error(`Set the ${m[1]} environment variable first`);
  return process.env[m[1]];
}
