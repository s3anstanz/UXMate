import { readdirSync, statSync } from 'node:fs';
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

/** What testing has shown so far: for each tested workflow, its checks and the findings, newest first. `again` marks one from an earlier round, not tested again yet. */
export function testing(dir) {
  if (!hasState(dir, 'assignments')) return {};
  const { assignments } = readState(dir, 'assignments'), results = saved(dir, 'results'), { issues } = loadMemory(dir), out = {};
  const known = f => issues.find(i => i.id === f.issueId);
  const now = saved(dir, 'findings'), earlier = saved(dir, 'pending').filter(f => !now.some(n => n.id === f.id)).map(f => ({ ...f, again: true }));
  const findings = [...now, ...earlier].filter(f => known(f)?.status !== 'ignored').sort((a, b) => b.at - a.at);
  for (const a of assignments) {
    const w = out[a.workflowId] ??= { checks: [], found: [] };
    const result = results.find(r => r.assignmentId === a.id);
    w.checks.push({ name: LENS[a.lens], outcome: result?.outcome ?? null, done: !whyUndone(a, result, now), ...(a.issueId ? { issueId: a.issueId } : {}) });
    w.found.push(...findings.filter(f => f.assignmentId === a.id).map(f => withCode(dir, f)).map(f => ({
      id: f.id, check: LENS[a.lens], title: f.title, severity: f.severity, steps: f.steps, expected: f.expected, actual: f.actual, at: f.at, known: !!known(f), ...(f.issueId ? { issueId: f.issueId } : {}), ...wasOf(f, issues), ...(f.again ? { again: true } : {}), ...pictureOf(f), ...(f.code ? { code: f.code } : {}),
      state: stateOf(f),
    })));
  }
  for (const w of Object.values(out)) w.found.sort((a, b) => b.at - a.at);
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
