import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hasState, readState, writeState } from './state.mjs';

/**
 * How the commands reach the sign-in. It is held in the memory of one background process (signin.mjs) and
 * handed only to other uxmate commands on this computer. No cookie or token of the app is ever written to a file:
 * signin.json holds the address of that process, which means nothing once it ends.
 */
const CLI = fileURLToPath(new URL('../uxmate.mjs', import.meta.url));

async function ask(dir, path, body) {
  if (!hasState(dir, 'signin')) return null;
  const { port, token } = readState(dir, 'signin');
  try {
    const r = await fetch(`http://127.0.0.1:${port}/${path}?t=${token}`, { signal: AbortSignal.timeout(5000), ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** Where signing in is: { state: 'idle' | 'open' | 'done', problem }. Nothing when no one has started. */
export const signInStatus = dir => ask(dir, 'status');
/** The sign-in for this app, or nothing. */
export async function readSession(dir, config) {
  if (config.platform === 'ios' || !config.baseUrl) return null;
  const session = await ask(dir, 'session');
  return session?.origin === new URL(config.baseUrl).origin ? session : null;
}
/** Hands back what the browser held at the end, because many apps replace a token when it is used and refuse the old one. */
export const renewSession = (dir, { id }, now) => ask(dir, 'renew', { id, now });
export const expireSession = (dir, { id, uses }) => ask(dir, 'expire', { id, uses });
/** The person says they are in, for an app whose sign-in page cannot be recognised. */
export const confirmSignIn = dir => ask(dir, 'confirm', {});
/** Wipes the sign-in and ends the process that held it. */
export const forgetSession = dir => ask(dir, 'stop', {});

/** Saves the address the person signs in at. A path belongs to the app itself. */
export function setSignInUrl(dir, url) {
  const config = readState(dir, 'config');
  let at;
  try { at = new URL(url.trim(), `${config.baseUrl}/`); } catch { /* explained below */ }
  if (!at || !/^https?:$/.test(at.protocol)) throw new Error(`"${url}" is not an address to sign in at. Use one such as ${config.baseUrl}/login`);
  if (config.signInUrl !== at.href) writeState(dir, 'config', { ...config, signInUrl: at.href });
}

/** Opens Chrome for the person to sign in, in a background process that outlives this command. */
export async function startSignIn(dir) {
  if (await ask(dir, 'open', {})) return;
  const child = spawn(process.execPath, [CLI, 'login', '--serve', '--dir', dir], { detached: true, stdio: 'ignore', cwd: dir });
  let ended = false;
  child.once('exit', () => { ended = true; }); child.once('error', () => { ended = true; });
  child.unref();
  for (let i = 0; i < 100 && !ended; i++) {
    if (await signInStatus(dir)) return;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('The sign-in window could not start here.');
}
