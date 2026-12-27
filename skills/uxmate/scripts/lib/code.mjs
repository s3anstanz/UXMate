import { readFileSync, realpathSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const MOST_LINES = 12, MOST_LETTERS = 1500, BIGGEST = 2_000_000;
// Files that hold keys and passwords, and what those look like. A report is shared, so neither may end up in one.
const SECRET_FILE = /^\.(env|npmrc|netrc|pypirc|htpasswd|dev\.vars)|\.(env|pem|key|p12|pfx|keystore|jks|mobileprovision|tfvars)$|^id_(rsa|dsa|ecdsa|ed25519)|^(secrets?|credentials?)\b/i;
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY|\b(sk|rk|pk)_live_\w|\bsk-[\w-]{16}|\bAKIA[A-Z0-9]{12}|\bgh[pousr]_\w{20}|\bgithub_pat_\w|\bxox[abprs]-\w|\bAIza[\w-]{30}|\beyJ[\w-]{10,}\.eyJ/;
const linesOf = text => text.replace(/\r\n?/g, '\n').split('\n');

/** Where a file of the app's own code really is, or `wrong` with what to put right. */
export function findFile(dir, file) {
  let root, path;
  try { root = realpathSync(resolve(dir)); path = realpathSync(resolve(root, file)); } catch { return { wrong: `there is no file "${file}" in the project` }; }
  const inside = relative(root, path).split(sep);
  // A link inside the project can lead out of it, so this looks at where the file really is.
  if (inside[0] === '..' || resolve(root, relative(root, path)) !== path || !relative(root, path)) return { wrong: `"${file}" is outside the project` };
  if (inside.some(p => ['.git', '.uxmate', 'node_modules'].includes(p)) || SECRET_FILE.test(inside.at(-1))) return { wrong: `"${file}" is not the app's own code, or can hold secrets` };
  try { if (!statSync(path).isFile()) throw new Error(); } catch { return { wrong: `"${file}" cannot be read as code` }; }
  return { path, name: inside.join('/') };
}

/**
 * Looks up the lines an agent says cause a problem. What the board shows is read from the file, never taken from the agent,
 * so a wrong quote or line number cannot reach a person. Gives the place, or `wrong` with what to put right.
 */
export function findCode(dir, { file, snippet, line }) {
  const { path, name, wrong } = findFile(dir, file);
  if (wrong) return { wrong };
  const wanted = linesOf(snippet).map(l => l.trim()); while (wanted.length && !wanted[0]) wanted.shift(); while (wanted.length && !wanted.at(-1)) wanted.pop();
  if (!wanted.length) return { wrong: 'its "snippet" is empty' };
  if (wanted.length > MOST_LINES || snippet.length > MOST_LETTERS) return { wrong: `its "snippet" is too long. Quote ${MOST_LINES} lines or fewer` };
  let text; try { if (statSync(path).size > BIGGEST) throw new Error(); text = linesOf(readFileSync(path, 'utf8')); } catch { return { wrong: `"${file}" cannot be read as code` }; }
  const at = text.flatMap((_, i) => wanted.every((l, n) => text[i + n]?.trim() === l) ? [i] : []);
  if (!at.length) return { wrong: `those lines are not in "${file}". Copy whole lines, exactly as they are now` };
  if (at.length > 1 && !at.includes(line - 1)) return { wrong: `those lines are in "${file}" ${at.length} times. Quote more of them, or add the "line" they start on` };
  const start = at.length > 1 ? line - 1 : at[0], found = text.slice(start, start + wanted.length);
  if (found.some(l => SECRET.test(l))) return { wrong: 'those lines hold a key or a password. Quote the lines around it' };
  const indent = Math.min(...found.filter(l => l.trim()).map(l => l.match(/^\s*/)[0].length));
  return { file: name, line: start + 1, snippet: found.map(l => l.slice(indent).trimEnd()).join('\n') };
}

/** The files that code was looked up in, for each project, so a board that is open can tell when one changes. */
const lookedIn = new Map();
/** Changes whenever a file that the board shows lines of has changed, or was added or removed. */
export const codeVersion = dir => [...lookedIn.get(resolve(dir)) ?? []].map(file => { try { return statSync(resolve(dir, file)).mtimeMs; } catch { return 0; } }).join();

/** A problem or a finding with its code looked up now. Code that has changed or moved away since is left out. */
export function withCode(dir, item) {
  if (!item.code) return item;
  const { code, ...rest } = item, project = resolve(dir), place = findCode(dir, code);
  if (!lookedIn.has(project)) lookedIn.set(project, new Set());
  lookedIn.get(project).add(code.file);
  return place.wrong ? rest : { ...rest, code: { ...code, ...place } };
}
const placed = (dir, steps) => steps.map(s => s.friction.some(f => f.code) ? { ...s, friction: s.friction.map(f => withCode(dir, f)) } : s);
export const placeCode = (dir, workflows) => workflows.map(w => ({ ...w, steps: placed(dir, w.steps), ...(w.proposal ? { proposal: { ...w.proposal, steps: placed(dir, w.proposal.steps) } } : {}) }));

/** Code that the board cannot show, in words an agent can act on. */
const unshown = (dir, { code }, title, where = '') => {
  const wrong = code && findCode(dir, code).wrong;
  return wrong ? [`${where}the code for "${title}" will not show, because ${wrong}.`] : [];
};
export const codeProblems = (dir, workflows) => workflows.flatMap(w => w.steps.flatMap(s => s.friction.flatMap(f => unshown(dir, f, f.problem, `${w.id}, ${s.id}: `))));
export const findingCodeProblems = (dir, findings) => findings.flatMap(f => unshown(dir, f, f.title));
