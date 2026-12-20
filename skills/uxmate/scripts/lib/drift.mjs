import { execFileSync } from 'node:child_process';

const git = (dir, ...args) => execFileSync('git', args, {
  cwd: dir, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  // Never wait at a password prompt. A fetch that needs one is reported as not fetched.
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
}).trim();
const tryGit = (dir, ...args) => { try { return git(dir, ...args); } catch { return undefined; } };
const counts = (dir, from, to) => {
  const [ahead, behind] = git(dir, 'rev-list', '--left-right', '--count', `${from}...${to}`).split(/\s+/).map(Number);
  return { ahead, behind };
};

/**
 * How the code here differs from its upstream branch and from what is deployed.
 * Mapping code that is not what the live product runs gives a confident but wrong map.
 * `deployed` is a commit, tag or branch, such as the release the live site runs.
 */
export function drift(dir, { deployed, fetch = true } = {}) {
  if (tryGit(dir, 'rev-parse', '--is-inside-work-tree') !== 'true') return { git: false };
  const out = { git: true, head: tryGit(dir, 'rev-parse', '--short', 'HEAD'), branch: tryGit(dir, 'symbolic-ref', '--short', '-q', 'HEAD') ?? null };
  out.changed = (tryGit(dir, 'status', '--porcelain', '--untracked-files=no') ?? '').split('\n').filter(Boolean).length;
  // With no upstream, compare with the remote's main branch, which is usually what gets deployed.
  out.upstream = tryGit(dir, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}') ?? tryGit(dir, 'rev-parse', '--abbrev-ref', 'origin/HEAD') ?? null;
  if (fetch && (out.upstream || deployed)) {
    const remote = out.upstream ? out.upstream.split('/')[0] : 'origin';
    out.fetched = tryGit(dir, 'fetch', '--quiet', '--tags', remote) !== undefined;
  }
  if (out.upstream) out.vsUpstream = counts(dir, 'HEAD', out.upstream);
  if (deployed) {
    const found = tryGit(dir, 'rev-parse', '--verify', '--quiet', `${deployed}^{commit}`);
    out.deployed = found ? { ref: deployed, commit: found.slice(0, 7), ...counts(dir, 'HEAD', found) } : { ref: deployed, missing: true };
  }
  out.differs = Boolean(out.vsUpstream?.behind || out.deployed?.missing || out.deployed?.ahead || out.deployed?.behind);
  return out;
}

const commits = n => `${n} commit${n === 1 ? '' : 's'}`;

/** Plain lines for the person, with the next step when the code may not match the live product. */
export function describeDrift(d) {
  if (!d.git) return ['This folder is not a git checkout, so it cannot be compared with the deployed version. Ask the person whether this code is what the live site runs.'];
  const lines = [`Checked out ${d.branch ?? 'a detached commit'} at ${d.head}.`];
  if (d.changed) lines.push(`${d.changed} file${d.changed === 1 ? ' has' : 's have'} changes that are not committed.`);
  if (d.fetched === false) lines.push('Could not fetch, so this compares with what this computer last downloaded.');
  if (d.vsUpstream) {
    const { ahead, behind } = d.vsUpstream;
    const parts = [behind && `${commits(behind)} behind`, ahead && `${commits(ahead)} ahead of`].filter(Boolean);
    lines.push(parts.length ? `${parts.join(' and ')} ${d.upstream}.` : `Up to date with ${d.upstream}.`);
  } else lines.push('Found no remote branch to compare with.');
  if (d.deployed?.missing) lines.push(`"${d.deployed.ref}" was not found here. Check the name of the deployed commit, tag or branch.`);
  else if (d.deployed) {
    const { ref, commit, ahead, behind } = d.deployed;
    lines.push(!ahead && !behind ? `Matches the deployed version ${ref} (${commit}).`
      : `Differs from the deployed version ${ref} (${commit}): ${[behind && `${commits(behind)} behind it`, ahead && `${commits(ahead)} not deployed`].filter(Boolean).join(', ')}.`);
  } else lines.push('Not compared with the deployed version. Find what the live site runs, such as a release tag, a deploy branch or a version shown in the app, and run "uxmate drift --deployed <commit, tag or branch>".');
  if (d.differs) lines.push('Tell the person before mapping. Ask whether to update this checkout or to map the deployed version instead.');
  return lines;
}
