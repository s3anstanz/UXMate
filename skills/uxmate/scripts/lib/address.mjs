import { auditStart, isFresh } from './audit.mjs';
import { isAllowed, isSignInAddress } from './safety.mjs';
import { readState, writeState } from './state.mjs';
import { underway } from './underway.mjs';

const HOST = /^(\[[\da-f:]+\]|[^\s/?#:@.]+(\.[^\s/?#:@.]+)*)(:\d+)?$/i, FILE = /\.(html?|php|aspx?|jsp)$/i;
const NEARBY = /^(\[.*\]|[^.]+|[\d.]+|.+\.(localhost|local|test|internal))$/i;

const isSite = first => HOST.test(first) && !FILE.test(first) && (/[.:]/.test(first) || first.toLowerCase() === 'localhost');
const schemeOf = first => NEARBY.test(first.replace(/:\d+$/, '')) ? 'http:' : 'https:';

/** Reads the address where the app starts. "localhost:3000" is one too, as in a browser. */
export function readStart(text) {
  const typed = text.trim(), [first] = typed.split(/[/?#]/);
  let at;
  try { at = new URL(isSite(first) ? `${schemeOf(first)}//${typed}` : typed); } catch { /* explained below */ }
  // What is typed before an "@" can be a password, so it is never repeated.
  if (!at || !/^https?:$/.test(at.protocol)) throw new Error(`${text.includes('@') ? 'This' : `"${text}"`} is not the address of a web app. Use one such as http://localhost:3000`);
  return at;
}

/**
 * Reads an address the way a browser's address bar does: "staging.example.com" is a site, and "/login" is a page of
 * the app. Without "http" in front, a site on the internet is taken to be secure, and one on this network is not.
 */
export function readAddress(text, { baseUrl, chosen }) {
  const typed = text.trim(), [first] = typed.split(/[/?#]/), known = [baseUrl, chosen?.baseUrl].filter(Boolean).map(u => new URL(u)).find(u => u.host === first.toLowerCase());
  const site = isSite(first), scheme = known ? known.protocol : schemeOf(first);
  let at;
  try { at = new URL(site ? `${scheme}//${typed}` : typed, `${baseUrl}/`); } catch { /* explained below */ }
  // What is typed before an "@" can be a password, so it is never repeated.
  if (!at || !/^https?:$/.test(at.protocol)) throw new Error(`${text.includes('@') ? 'This' : `"${text}"`} is not an address to sign in at. Use one such as ${baseUrl}/login`);
  // Settings are saved in a file, and nothing secret may end up there.
  if (at.username || at.password) throw new Error('Leave the name and password out of the address. You type them in the Chrome window.');
  return at;
}

export const isOtherSite = (at, { baseUrl }) => at.origin !== new URL(baseUrl).origin;

/** Whether the audit has looked at the app. From then on its screens and workflows belong to that copy of it. */
export const hasLooked = dir => {
  const { crawl, walks } = underway(dir, auditStart(dir));
  return Boolean(crawl || walks.length) || ['exploration', 'looks', 'workflows'].some(n => isFresh(dir, n));
};

/** The settings as the agent made them, before the person chose another copy. */
export const withoutChoice = ({ chosen, ...config }) => !chosen ? config
  : { ...config, chosen: undefined, baseUrl: chosen.baseUrl, signInUrl: chosen.signInUrl, allowedHosts: config.allowedHosts.filter(h => h !== chosen.allowed) };

/**
 * Tests the copy of the app at this address, which the person chose, instead of the one the agent set up. Every choice
 * starts from the agent's settings, so changing it again or going back leaves nothing of an earlier one behind.
 */
export function testInstead(dir, at) {
  if (hasLooked(dir)) throw new Error('The audit already has screens from the other address. Ask your agent to start again at this one.');
  const config = withoutChoice(readState(dir, 'config')), start = new URL(config.baseUrl), { origin } = start;
  const bare = at.pathname === '/' && !at.search && !at.hash;
  const within = url => url.href.slice(url.origin.length), old = config.signInUrl && new URL(config.signInUrl);
  const signsIn = isSignInAddress(origin + within(at), config);
  if (at.origin === origin) return writeState(dir, 'config', signsIn ? { ...config, signInUrl: at.href } : config);
  // A copy of the same app has its pages in the same places, so its sign-in page is where it was.
  const allowed = isAllowed(at.href, config) ? undefined : at.host;
  writeState(dir, 'config', { ...config,
    baseUrl: (signsIn || bare ? at.origin + within(start) : at.href).replace(/\/$/, ''),
    signInUrl: signsIn ? at.href : bare && old?.origin === origin ? at.origin + within(old) : undefined,
    allowedHosts: allowed ? [...config.allowedHosts, allowed] : config.allowedHosts,
    chosen: { baseUrl: config.baseUrl, signInUrl: config.signInUrl, allowed } });
}

/** Has the app sign in at this address on another site, as the person said, and keeps what the agent had set. */
export function onlySignIn(dir, at) {
  const config = readState(dir, 'config'), { baseUrl, signInUrl } = config;
  writeState(dir, 'config', { ...config, signInUrl: at.href, chosen: config.chosen ?? { baseUrl, signInUrl } });
}

/** Whether the audit is of another copy than the one the agent set up. */
export const isElsewhere = ({ baseUrl, chosen }) => Boolean(chosen) && isOtherSite(new URL(baseUrl), chosen);

/** An address from the agent, moved to the copy the person chose if it names the one that was set up. */
export const onChosen = (url, { baseUrl, chosen } = {}) => {
  const from = chosen && new URL(chosen.baseUrl).origin;
  return from && URL.canParse(url) && new URL(url).origin === from ? new URL(baseUrl).origin + new URL(url).href.slice(from.length) : url;
};
