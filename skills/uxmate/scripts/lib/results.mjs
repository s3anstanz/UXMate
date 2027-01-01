import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { PHONES } from './drivers/web.mjs';
import { rebuildSteps } from './assign.mjs';
import { withCode } from './code.mjs';
import { hasState, readState, stateDir } from './state.mjs';

const asset = (name) => readFileSync(new URL('../assets/results/' + name, import.meta.url), 'utf8');

// Snapshot only explicit local screenshot references. The archived HTML must
// survive a new walk replacing the working shots directory.
export function screenshot(root, path) {
  if (!/^(?:baseline\/)?shots\/(?:[\w-]+\/)*[\w.-]+\.png$/.test(path)) return;
  try {
    let file = root;
    for (const part of path.split('/')) {
      file = join(file, part);
      if (lstatSync(file).isSymbolicLink()) return;
    }
    if (!lstatSync(file).isFile()) return;
    const png = readFileSync(file);
    if (png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
      return 'data:image/png;base64,' + png.toString('base64');
  } catch {
    /* Missing evidence remains visible as a path. */
  }
}

export function writeResults(
  dir,
  { run, scope, workflows, assignments, workflowOf, issueIds, unconfirmed, findings, sections, lists, untested, nameOf, board },
) {
  const root = stateDir(dir),
    images = Object.create(null);
  const rows = sections.flatMap(([label, , items, note]) =>
    items.map((f) => {
      const known = !f.assignmentId;
      const provisional = unconfirmed.includes(f);
      const saved = known || !!issueIds?.has(f);
      const id = issueIds?.get(f) ?? f.id;
      const source = known
        ? (findings.find((item) => item.issueId === f.id && !unconfirmed.includes(item)) ?? f)
        : f;
      const evidence = source.evidence ?? [];
      for (const value of evidence) {
        if (value.startsWith('shots/')) images[value] ??= screenshot(root, value);
      }
      const device =
        source.device ??
        f.device ??
        (evidence.some((e) => /^shots\/.*\/phone\//.test(e)) ? 'Phone' : 'Unspecified');
      return {
        id,
        saved,
        label,
        workflow: nameOf(f),
        rebuild: rebuildSteps(dir, workflowOf(f)),
        device,
        title: f.title,
        severity: f.severity,
        kind: provisional ? 'unconfirmed' : f.kind,
        steps: f.steps,
        expected: f.expected,
        actual: f.actual,
        note: note(f),
        observation: source.reproduction?.notes,
        evidence,
        code: withCode(dir, source).code,
      };
    }),
  );
  // The worst bug comes first, new or old, then the ideas and what nobody confirmed.
  const place = (r) => ['bug', 'ux', 'unconfirmed'].indexOf(r.kind) * 4 + ['critical', 'high', 'medium', 'low'].indexOf(r.severity);
  rows.sort((a, b) => place(a) - place(b));
  // A phone picture from a walk has the same step on the other phones, so a finding can show them all.
  const variants = Object.create(null);
  for (const s of workflows.flatMap((w) => w.steps)) {
    const taken = [s.phone, ...Object.values(s.otherPhones ?? {})].filter((p) => p?.screenshot && p.device);
    if (taken.length < 2 || !taken.some((p) => images[p.screenshot])) continue;
    const set = taken
      .map((p) => ({ name: PHONES.find((x) => x.id === p.device)?.name ?? p.device, path: p.screenshot }))
      .filter(({ path }) => (images[path] ??= screenshot(root, path)));
    for (const { path } of set) variants[path] = set;
  }
  // Only the PNG reader supplies image URLs. The browser clones these inert
  // elements by index and never interprets report strings as image sources.
  const paths = Object.keys(images).filter(path => images[path]);
  const gallery = paths.map(path => `<img alt="" src="${images[path]}">`).join('');
  const config = hasState(dir, 'config') ? readState(dir, 'config') : {};
  const data = {
    scope,
    project: basename(resolve(dir)),
    run,
    total: assignments.length,
    flows: new Set(assignments.map((a) => a.workflowId)).size,
    rows,
    lists,
    untested,
    imagePaths: paths,
    variants,
    phones: PHONES,
    simulator: config.platform === 'ios' ? config.ios.device : undefined,
  };
  // No raw app text belongs in executable markup, even in a local report.
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  const html = asset('index.html')
    .replace('<!--SCREENSHOTS-->', () => gallery)
    .replace('/*STYLE*/', () => asset('style.css'))
    .replace('/*SCRIPT*/', () => asset('app.js'))
    .replace('/*DATA*/', () => json)
    .replace('/*BOARD*/', () => JSON.stringify(board ?? null).replaceAll('<', '\\u003c'));
  writeFileSync(join(root, 'report.html'), html);
}
