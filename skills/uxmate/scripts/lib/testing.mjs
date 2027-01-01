import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { withCode } from './code.mjs';
import { improvementStatus, loadMemory } from './memory.mjs';
import { doubt, LENS, whyUndone } from './report.mjs';
import { hasState, readState, stateDir } from './state.mjs';

/** Every file of one kind that can be read now. A tester may be halfway through writing one, or have got one wrong. */
function saved(dir, folder) {
  let names = []; try { names = readdirSync(join(stateDir(dir), folder)).filter(f => f.endsWith('.json')); } catch {}
  return names.flatMap(f => {
    const name = `${folder}/${f.slice(0, -5)}`;
    try { return [{ ...readState(dir, name), at: statSync(join(stateDir(dir), `${name}.json`)).mtimeMs }]; } catch { return []; }
  });
}

/** The first picture a tester left with a finding, and whether a phone took it. */
function pictureOf({ evidence, device }) {
  const screenshot = evidence?.find(e => /^shots\/.*\.png$/.test(e));
  return { ...(screenshot ? { screenshot } : {}), phone: /phone|mobile/i.test(device ?? '') || /\/phone\//.test(screenshot ?? '') };
}

/** The name a finding has in memory, when a tester worded it in another way. */
export const wasOf = (f, issues) => { const was = issues.find(i => i.id === f.issueId)?.title; return was && was !== f.title ? { was } : {}; };

/** What a finding counts as. A bug counts once somebody other than its finder repeats it, exactly as in the report. */
export const stateOf = f => f.kind === 'ux' ? 'ux' : !f.reproduction || f.reproduction.reproduced && doubt(f) ? 'checking' : doubt(f) ? 'unconfirmed' : 'confirmed';

const flat = s => s.replace(/\s+/g, ' ').trim().toLowerCase();
/** Every title a finding goes by. */
const namesOf = f => [f.title, ...f.also ?? []];
/** Whether two findings on one workflow are the same bug or idea: the same known issue, linked with "sameAs", or with a title in common. `also` holds the titles of reports that were put away. */
export const areTwins = (a, b) => a.kind === b.kind && (a.issueId && b.issueId ? a.issueId === b.issueId : a.sameAs === b.id || b.sameAs === a.id || !!a.sameAs && a.sameAs === b.sameAs || namesOf(a).some(x => namesOf(b).some(y => flat(x) === flat(y))));
/** How well a finding is proven. Lower is better, and ideas are all the same. */
export const proofOf = state => ['confirmed', 'checking', 'unconfirmed'].indexOf(state);
/** What is still open in memory, and the findings of earlier rounds that these name in "sameAs", directly or through each other. They only link and name what is there now. `root` is where they are kept. */
function linkedBefore(dir, root, findings, workflowOf) {
  // Two open bugs under one title link nothing, because either could be the one a report means.
  const isLike = (a, b) => a.kind === b.kind && a.workflowId === b.workflowId && flat(a.title) === flat(b.title), known = loadMemory(dir).issues.filter(i => i.status === 'open');
  const out = known.filter(i => known.filter(o => isLike(o, i)).length === 1).map(({ id, kind, title, workflowId }) => ({ id, issueId: id, kind, title, workflowId, past: true, issue: true })), all = [...out, ...findings]; let rounds;
  for (const f of all) {
    if (!f.sameAs || all.some(x => x.id === f.sameAs)) continue;
    try { rounds ??= readdirSync(root); } catch { rounds = []; }
    const file = rounds.map(r => join(root, r, 'findings', `${f.sameAs}.json`)).findLast(existsSync); if (!file) continue;
    try { const old = { ...JSON.parse(readFileSync(file, 'utf8')), past: true, workflowId: f.workflowId ?? workflowOf(f) }; out.push(old); all.push(old); } catch {}
  }
  return out;
}
/** Where a finding was seen, as far as its tester or its picture says. */
const seenOn = f => f.device ?? (pictureOf(f).phone ? 'Phone' : undefined);
/** What the equally proven reports of one bug add to the one that stands for them, when it was seen on both sizes of screen: that it was, and what each saw. */
function seenBy(f, reports) {
  const first = new Map([f, ...reports].map(r => [seenOn(r), r]).filter(([on]) => on).reverse()); first.delete(seenOn(f));
  const on = [seenOn(f), ...first.keys()]; if (!first.size || !on.includes('Both') && !(on.includes('Desktop') && on.includes('Phone'))) return {};
  return { device: 'Both', evidence: [...new Set([f, ...reports.filter(r => first.get(seenOn(r)) === r)].flatMap(r => r.evidence))] };
}
const WORST = ['critical', 'high', 'medium', 'low'];
/**
 * Each bug and idea once, however many testers reported it. The best proven report stands for all, then the worst one. `also` holds
 * the other titles, `own` its own picture, `ids` all the findings, and `twins` the checks that saw it. Two different known issues never become one. One from an earlier round (`again`) stays beside a new one only while it is better proven.
 */
export function once(dir, findings, workflowOf, root = join(stateDir(dir), 'earlier')) {
  const groups = [], at = f => f.past ? f.workflowId : workflowOf(f), issueIn = g => g.find(f => f.issueId)?.issueId;
  for (const f of [...findings, ...linkedBefore(dir, root, findings, workflowOf)]) {
    let mine = [f];
    for (const g of groups.filter(g => g.some(x => at(x) === at(f) && areTwins(x, f)))) {
      const [a, b] = [issueIn(mine), issueIn(g)]; if (a && b && a !== b) continue;
      groups.splice(groups.indexOf(g), 1); mine = [...g, ...mine];
    }
    groups.push(mine);
  }
  const proof = f => proofOf(stateOf(f)), phone = f => pictureOf(f).phone;
  const kept = new Map(groups.flatMap(g => {
    const best = g.filter(f => !f.past).sort((a, b) => proof(a) - proof(b) || WORST.indexOf(a.severity) - WORST.indexOf(b.severity) || phone(a) - phone(b) || a.id.localeCompare(b.id));
    const fresh = best.find(f => !f.again), old = best.find(f => f.again), titles = new Set(g.filter(f => !f.issue).flatMap(namesOf)), ids = g.map(f => f.id), twins = [...new Set(best.map(f => f.assignmentId))], issueId = issueIn(g);
    return [fresh, old && (!fresh || proof(old) < proof(fresh)) && old].filter(Boolean).map(f => { const also = [...titles].filter(t => t !== f.title); return [f.id, { ...f, own: pictureOf(f), ...seenBy(f, best.filter(r => proof(r) === proof(f))), ...(issueId ? { issueId } : {}), ...(also.length ? { also } : {}), ids, twins }]; });
  }));
  return findings.flatMap(f => kept.get(f.id) ?? []);
}

/** What testing has shown so far: for each tested workflow, its checks and the findings, newest first. `again` marks one from an earlier round, not tested again yet. */
export function testing(dir) {
  if (!hasState(dir, 'assignments')) return {};
  const { assignments } = readState(dir, 'assignments'), results = saved(dir, 'results'), { issues } = loadMemory(dir), out = {};
  const known = f => issues.find(i => i.id === f.issueId);
  const now = saved(dir, 'findings'), earlier = saved(dir, 'pending').filter(f => !now.some(n => n.id === f.id)).map(f => ({ ...f, again: true }));
  const jobs = new Map(assignments.map(a => [a.id, a])), findings = once(dir, [...now, ...earlier].filter(f => jobs.has(f.assignmentId)), f => jobs.get(f.assignmentId).workflowId).filter(f => known(f)?.status !== 'ignored').sort((a, b) => b.at - a.at);
  for (const a of assignments) {
    const w = out[a.workflowId] ??= { checks: [], found: [] };
    const result = results.find(r => r.assignmentId === a.id);
    w.checks.push({ name: LENS[a.lens], outcome: result?.outcome ?? null, done: !whyUndone(a, result, now), ...(a.issueId ? { issueId: a.issueId } : {}) });
    w.found.push(...findings.filter(f => f.assignmentId === a.id).map(f => withCode(dir, f)).map(f => ({
      id: f.id, ids: f.ids, check: LENS[a.lens], checks: f.twins.map(t => LENS[jobs.get(t).lens]), title: f.title, ...(f.also ? { also: f.also } : {}), severity: f.severity, steps: f.steps, expected: f.expected, actual: f.actual, at: f.at, known: !!known(f), ...(f.issueId ? { issueId: f.issueId } : {}), ...wasOf(f, issues), ...(f.again ? { again: true } : {}), ...f.own, ...(f.device === 'Both' ? { both: true } : {}), ...(f.code ? { code: f.code } : {}),
      state: stateOf(f),
    })));
  }
  for (const w of Object.values(out)) w.found.sort((a, b) => b.at - a.at);
  return out;
}

/**
 * The bugs of earlier audits that are still open, in the shape of findings, as long as the board shows no finding of this audit about
 * them (`shown`) and no recheck has shown that they are gone. Memory can hold one bug twice, and it shows once.
 */
export function openBugs(dir, tests, shown) {
  const out = {};
  for (const i of loadMemory(dir).issues.filter(i => i.kind === 'bug' && i.status === 'open')) {
    const { found = [], checks = [] } = tests[i.workflowId] ?? {}, mine = out[i.workflowId] ??= [], twin = mine.find(f => flat(f.title) === flat(i.title));
    if (found.some(f => (f.issueId === i.id || [f.title, f.was].some(t => t && flat(t) === flat(i.title))) && f.state !== 'ux' && shown(f, i.workflowId)) || checks.some(c => c.issueId === i.id && c.done && c.outcome === 'passed')) continue;
    if (twin) { twin.ids.push(i.id); continue; }
    mine.push({ id: i.id, ids: [i.id], check: LENS.recheck, checks: [LENS.recheck], title: i.title, severity: i.severity, steps: i.steps, expected: i.expected, actual: i.actual, at: 0, known: true, issueId: i.id, again: true, run: i.lastRun, phone: i.device === 'Phone', ...(i.device === 'Both' ? { both: true } : {}), state: 'confirmed' });
  }
  return out;
}

/** The improvements the person accepted, as the checks of this run show them. The board and the report both ask here. */
export function improvementsNow(dir) {
  const { improvements } = loadMemory(dir); if (!hasState(dir, 'assignments')) return improvements;
  const { assignments } = readState(dir, 'assignments'), results = saved(dir, 'results');
  return improvements.map(i => {
    const job = assignments.find(a => a.id === `${i.workflowId}--verify`), result = results.find(r => r.assignmentId === job?.id);
    return !job || whyUndone(job, result, []) ? i : { ...i, status: improvementStatus(i, result), checked: i.checks.map(text => result.checks?.find(c => c.text === text) ?? { text, passed: false, unchecked: true, evidence: '' }) };
  });
}

/** How many findings of this round are in one state. */
export const countOf = (tests, state) => Object.values(tests).flatMap(w => w.found).filter(f => !f.again && f.state === state).length;
/** The findings so far in one line, or nothing before the first. */
export function foundSoFar(tests) {
  const of = state => countOf(tests, state);
  const bugs = of('confirmed'), checking = of('checking'), ux = of('ux');
  const parts = [bugs && `${bugs} confirmed ${bugs === 1 ? 'bug' : 'bugs'}`, checking && `${checking} possible ${checking === 1 ? 'bug' : 'bugs'} to repeat`, ux && `${ux} ${ux === 1 ? 'idea' : 'ideas'}`].filter(Boolean);
  return parts.length ? `So far: ${parts.join(', ')}.` : undefined;
}
