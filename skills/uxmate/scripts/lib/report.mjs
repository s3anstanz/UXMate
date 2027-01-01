import { writeResults } from './results.mjs';
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { askedInChat, boardCopy, decisionsNow } from './review.mjs';
import { isAbout, isLeft, isTested, listed, sharedOut } from './standing.mjs';
import { screensOf } from './shape.mjs';
import { loadLine } from './line.mjs';
import { loadMemory, skipsOf } from './memory.mjs';
import { improvementsNow, once } from './testing.mjs';
import { agreed, inProject } from './designing.mjs';
import { useData } from './using.mjs';
import { hasState, listPending, listState, readState, stateDir, workflowHash } from './state.mjs';

const ORDER = ['critical', 'high', 'medium', 'low'];
const bySeverity = (a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity);
export const LENS = { ux: 'Simulated user', happy: 'Happy path', edge: 'Edge cases', accessibility: 'Accessibility', device: 'Devices', recheck: 'Recheck of a known issue', verify: 'Check that an improvement was built' };
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
/** What this review did with the design system. Nothing when it was no part of it. */
function designLines(dir, workflows, run) {
  const written = inProject(dir), use = useData(dir), mine = use?.run === run, tried = mine && !!use.screens?.some(s => s.after); if (!written || written.run !== run && !mine) return [];
  const { design } = agreed(written), names = Object.values(design).filter(Array.isArray).flat().filter(s => s.name).length, out = [`${plural(names, 'name')} for colors, text, spacing and components, written into the project. DESIGN.md lists them.`];
  if (use?.state === 'back') return [...out, 'It was tried on the screens and put back.'];
  if (!tried || !['ready', 'done'].includes(use.state)) return out;
  out.push(`It is used on the screens. ${use.screens.filter(s => Object.values(s.changed ?? {}).some(Boolean)).length} of ${use.screens.length} look different from before.`);
  if (use.state === 'ready') out.push('Nobody has said yet whether the screens look right.');
  if (use.ideas?.length) out.push(`Ideas you took: ${use.ideas.map(i => i.title).join(', ')}.`);
  if (!use.screens.some(s => Object.values(s.changed ?? {}).some(Boolean))) return out;
  // The folder of the pictures is named after the time they were taken.
  const since = Math.max(...use.screens.flatMap(s => Object.values(s.after ?? {})).map(f => Number(f.split('/')[2]))), takenAt = f => { try { return statSync(join(stateDir(dir), f)).mtimeMs; } catch { return Infinity; } };
  const old = workflows.filter(w => w.steps.some(s => s.screenshot && takenAt(s.screenshot) < since));
  if (old.length) out.push(`The pictures of ${old.length === workflows.length ? 'the workflows' : plural(old.length, 'workflow')} are from before the screens changed.`);
  return out;
}
const STATUS = { accepted: 'Not checked yet', built: 'Built', partly_built: 'Partly built', not_built: 'Not built', regressed: 'Was built, now broken' };

/** Why a bug does not count yet, or nothing once a second tester has repeated it with evidence. */
export function doubt(f) {
  if (!f.reproduction) return 'Nobody has tried to reproduce it';
  if (!f.reproduction.reproduced) return `Could not be reproduced. ${f.reproduction.notes}`;
  if (f.reproduction.by.trim() === f.foundBy.trim()) return 'Only its own finder reproduced it';
  if (!f.evidence.some(e => e.trim())) return 'Missing finding evidence';
  if (!f.reproduction.notes.trim()) return 'Missing reproduction notes';
  return '';
}

/** Why a check does not count as done, or nothing when it does. `found` holds what was recorded since the check was handed out. */
export function whyUndone(a, result, found) {
  if (!result) return 'No result was recorded';
  if (result.outcome === 'blocked') return result.notes.trim() || 'Blocked';
  if (a.lens === 'recheck' && result.outcome === 'passed' && !result.notes.trim()) return 'Missing recheck observation in notes';
  if (result.outcome === 'issues' && !['recheck', 'verify'].includes(a.lens) && !found.some(f => f.assignmentId === a.id)) return 'It reported issues, but its finding is missing. Another finding with the same id may have replaced it';
  return '';
}

/** The workflow a check is about, also when that check is not handed out any more. Nothing when there never was such a check. */
function workflowOfCheck(id, { assignments, workflows, memory }) {
  const [, of, lens] = /^(.+)--([a-z]+)$/.exec(id) ?? [];
  return assignments.find(a => a.id === id)?.workflowId ?? (lens === 'recheck' ? memory.issues.find(i => i.id === of)?.workflowId : lens in LENS && (memory.verdicts[of] || workflows.some(w => w.id === of)) ? of : undefined);
}

export function report(dir, { issueIds } = {}) {
  // Without assignments nothing was tested, but the workflows are still worth handing back.
  const started = hasState(dir, 'assignments');
  const { assignments, target } = started ? readState(dir, 'assignments') : { assignments: [] };
  const { workflows } = readState(dir, 'workflows');
  // What an earlier round found stays open until its check is done again.
  const pending = listPending(dir), again = f => f.again ? 'Not tested again yet' : '', now = listState(dir, 'findings'), memory = loadMemory(dir), about = f => f.workflowId ?? workflowOfCheck(f.assignmentId, { assignments, workflows, memory });
  // What two testers reported counts once.
  const findings = once(dir, [...now, ...pending.map(f => ({ ...f, again: true }))], about).sort(bySeverity);
  const results = listState(dir, 'results');
  if (target) {
    const approval = readState(dir, 'approval');
    if (approval.status !== 'approved' || approval.hash !== workflowHash(workflows)) {
      throw new Error('Workflows changed or approval expired. Review them again.');
    }
    const [job] = assignments;
    if (assignments.length !== 1 || job.issueId !== target || job.lens !== 'recheck' ||
        job.id !== `${target}--recheck` || !isTested(approval.decisions[job.workflowId]) ||
        results.some(r => r.assignmentId !== job.id) ||
        [...now, ...pending].some(f => f.assignmentId !== job.id || f.issueId !== target)) {
      throw new Error('A targeted run can only contain results for the selected issue.');
    }
  }
  // Nothing shows which workflow a finding is about when its check does not exist, so it counts as nothing.
  const astray = f => !about(f), why = f => astray(f) ? `It names the check "${f.assignmentId}", which does not exist` : doubt(f), confirmed = f => !why(f);
  const issueOf = f => memory.issues.find(i => i.id === f.issueId);
  const bugs = findings.filter(f => f.kind === 'bug' && confirmed(f) && !issueOf(f));
  const unconfirmed = findings.filter(f => (f.kind === 'bug' && !confirmed(f) || astray(f)) && issueOf(f)?.status !== 'ignored');
  const ux = findings.filter(f => f.kind === 'ux' && !astray(f) && !issueOf(f));
  const seen = i => findings.some(f => f.issueId === i.id && (f.kind === 'ux' ? !astray(f) : confirmed(f)));
  const untested = [];
  const completed = new Map();
  for (const a of assignments) {
    const result = results.find(r => r.assignmentId === a.id), reason = whyUndone(a, result, now);
    if (reason) untested.push({ ...a, reason }); else completed.set(a.id, result);
  }
  if (target && findings.length && completed.get(assignments[0].id)?.outcome === 'passed') {
    throw new Error('The recheck says passed but records a finding. Resolve the conflicting evidence first.');
  }
  const recheck = i => completed.get(`${i.id}--recheck`);
  const ignored = memory.issues.filter(i => i.status === 'ignored' && findings.some(f => f.issueId === i.id));
  const known = memory.issues.filter(i => i.status !== 'ignored' && (seen(i) || recheck(i)?.outcome === 'issues')).map(i => ({ ...i, returned: i.status === 'fixed' })).sort(bySeverity);
  const fixed = memory.issues.filter(i => i.status === 'open' && !seen(i) && recheck(i)?.outcome === 'passed');
  const improvements = target ? [] : improvementsNow(dir);
  const sent = target ? [] : loadLine(dir).items.filter(i => workflows.some(w => w.id === i.id)), untold = r => [...bugs, ...known, ...ux, ...unconfirmed].every(f => f.title !== r.problem && !f.also?.includes(r.problem) || about(f) !== r.workflowId);
  // What the person sent from the board and got back fixed, unless it is there again. Workflows can be renamed or removed after that.
  const still = r => {
    const w = workflows.find(w => w.id === r.workflowId);
    return !!w && listed(w).some(p => isAbout(r, p, w)) || !untold(r);
  };
  // A known bug has its own lists, which follow its recheck. What was asked for in chat is fixed once it is gone from its workflow. Without the workflow nothing shows that.
  const inChat = askedInChat(dir).filter(r => workflows.some(w => w.id === r.workflowId));
  const repaired = target ? [] : [...loadLine(dir).repaired ?? [], ...inChat].filter((r, i, all) => !still(r) && !(r.stepId === 'found' && memory.issues.some(x => x.kind === 'bug' && x.status === 'open' && x.workflowId === r.workflowId && x.title === r.problem)) && all.findIndex(x => isDeepStrictEqual(x, r)) === i);
  // Problems on the steps that nobody fixed, apart from the ones the person chose to leave. A workflow that was left out has none.
  // The line knows best what was skipped. A workflow that came back has no approval until it gets a new answer.
  // It counts here exactly as on the board: an answer stops counting once its workflow has changed, but what was skipped stays skipped.
  const said = decisionsNow(dir), leaves = (w, p) => isLeft(p, w, { item: sent.find(i => i.id === w.id), decision: said[w.id], skipped: skipsOf(memory, w.id) });
  const left = target ? [] : workflows.filter(w => said[w.id]?.verdict !== 'not_real').flatMap(w => listed(w).map(p => ({ workflowId: w.id, ...p, chosen: leaves(w, p) })));
  const open = left.filter(p => !p.chosen), leftAlone = left.filter(p => p.chosen);
  // A bug that testing shows is in its own list already. It is named here as well when the person chose to leave it.
  for (const f of [...bugs, ...known, ...unconfirmed]) {
    const w = workflows.find(w => w.id === about(f)), p = { workflowId: w?.id, stepId: `found-${f.id}`, problem: f.title, ...(f.also ? { also: f.also } : {}) };
    if (w && leaves(w, known.includes(f) ? { ...p, problem: undefined, was: f.title } : { ...p, was: issueOf(f)?.title }) && !leftAlone.some(x => x.workflowId === p.workflowId && x.problem === p.problem)) leftAlone.push(p);
  }
  // A problem on a screen that workflows share counts once, as on the board.
  const screens = screensOf(workflows), grouped = { repaired: sharedOut(repaired, screens), open: sharedOut(open, screens), leftAlone: sharedOut(leftAlone, screens) };
  const counts = Object.fromEntries(Object.entries(grouped).map(([k, groups]) => [k, groups.length]));
  const out = { workflowOf: about, counts, partial: target, bugs, known, fixed, repaired, open, leftAlone, ignored, ux, unconfirmed, untested, improvements };

  const name = id => workflows.find(w => w.id === assignments.find(a => a.id === id)?.workflowId)?.title ?? id;
  const nameOf = f => workflows.find(w => w.id === about(f))?.title ?? about(f) ?? f.assignmentId;
  const sections = [
    [memory.run > 1 ? 'New bugs' : 'Confirmed bugs', 'Each was reproduced by a second agent.', bugs, again],
    ...(known.length ? [['Still there', 'Known from an earlier run.', known, i => i.returned ? 'Fixed before, now back' : `First seen in run ${i.firstRun}`]] : []),
    ['Ideas', 'Not broken, but could be better. They come from simulated users, so check them with real people.', ux, f => again(f) || 'Simulated user'],
    ['Unconfirmed', 'Not proven, so not counted as bugs.', unconfirmed, why],
  ];
  // A first round is small and unreviewed, so the report says so before any count.
  const firstRound = !target && hasState(dir, 'approval') && readState(dir, 'approval').firstRound;
  const scope = !started ? 'Nothing has been tested yet. Run "uxmate review" to check the workflows.' : target ? `Partial coverage: ${target} only.`
    : firstRound ? `First round only: ${new Set(assignments.map(a => a.workflowId)).size} of ${workflows.length} workflows were picked for testing. Run "uxmate review" to check them and test more.` : '';
  const md = ['# UXMate report', '', `${counts.repaired ? `${plural(counts.repaired, 'problem')} fixed in this review, ` : ''}${plural(bugs.length, `${memory.run > 1 ? 'new' : 'confirmed'} bug`)}, ${known.length ? `${known.length} still there, ` : ''}${fixed.length ? `${fixed.length} fixed since the last run, ` : ''}${plural(ux.length, 'idea')}, ${counts.open ? `${plural(counts.open, 'problem')} not fixed yet, ` : ''}${unconfirmed.length} unconfirmed, ${plural(untested.length, 'check')} not completed.`, ''];
  if (scope) md[2] = `${scope} ${md[2]}`;
  const assumed = hasState(dir, 'config') ? readState(dir, 'config').setup?.assumed ?? [] : [];
  // The person can finish after sending only some of the workflows.
  const unsent = started && !target && !firstRound ? workflows.filter(w => !assignments.some(a => a.workflowId === w.id) && said[w.id]?.verdict !== 'not_real') : [];
  const titled = group => `${group[0].problem} (${group.map(r => workflows.find(w => w.id === r.workflowId)?.title ?? r.workflowId).join(', ')})`;
  const lists = [
    ['Workflows nobody approved for testing', unsent.map(w => w.title)],
    ['Assumed without asking', assumed],
    ['Design system', target ? [] : designLines(dir, workflows, memory.run)],
    ['Fixed in this review', grouped.repaired.map(titled)],
    ['Problems not fixed yet', grouped.open.map(titled)],
    ['Problems you chose to leave', grouped.leftAlone.map(titled)],
    ['Improvements you accepted', improvements.flatMap(i => [`${i.title}: ${STATUS[i.status]}`, ...(i.checked ?? []).map(c => c.unchecked ? `Not checked: ${c.text}.` : `${c.passed ? 'Yes' : 'No'}: ${c.text}. ${c.evidence}`)])],
    ['Fixed since the last run', fixed.map(i => `${i.title}: ${recheck(i).notes}`)], ['Seen but ignored', ignored.map(i => `${i.title}: ${i.reason}`)],
  ].filter(([, items]) => items.length);
  for (const [title, items] of lists) md.push(`## ${title}`, '', ...items.map(i => `- ${i}`), '');
  for (const [title, intro, items, note] of sections) {
    md.push(`## ${title}`, '', intro, '');
    if (!items.length) md.push('None.', '');
    for (const f of items) md.push(`### ${f.title}`, '', `**Severity:** ${f.severity}. **Workflow:** ${nameOf(f)}.${note(f) ? ` **${note(f)}**` : ''}`, '', ...f.steps.map((s, i) => `${i + 1}. ${s}`), '', `- Expected: ${f.expected}`, `- Actual: ${f.actual}`, ...(f.evidence ?? []).map(e => `- Evidence: ${e}`), '');
  }
  md.push('## Not tested', '', ...(untested.length ? untested.map(a => `- ${name(a.id)}, ${LENS[a.lens].toLowerCase()}: ${a.reason}`) : [started ? 'Everything assigned was tested.' : 'Nothing was assigned.']), '');
  writeFileSync(join(stateDir(dir), 'report.md'), md.join('\n'));

  if (issueIds) {
    for (const finding of [...bugs, ...ux]) issueIds.set(finding, `issue-${memory.issues.length + issueIds.size + 1}`);
  }
  writeResults(dir, { board: workflows.length ? boardCopy(dir) : null, run: memory.run, scope, workflows, assignments, workflowOf: about, issueIds, unconfirmed, findings, sections, lists,
    untested: untested.map(a => ({ ...a, workflow: name(a.id), label: LENS[a.lens] })), nameOf });
  return out;
}
