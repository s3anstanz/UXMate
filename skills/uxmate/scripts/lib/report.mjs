import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isTested } from './review.mjs';
import { improvementStatus, loadMemory } from './memory.mjs';
import { listState, readState, stateDir, workflowHash } from './state.mjs';

const ORDER = ['critical', 'high', 'medium', 'low'];
const bySeverity = (a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const LENS = { ux: 'Simulated user', happy: 'Happy path', edge: 'Edge cases', accessibility: 'Accessibility', device: 'Devices', recheck: 'Recheck of a known issue', verify: 'Check that an improvement was built' };
const STATUS = { accepted: 'Not checked yet', built: 'Built', partly_built: 'Partly built', not_built: 'Not built', regressed: 'Was built, now broken' };

export function report(dir) {
  const { assignments, target } = readState(dir, 'assignments');
  const { workflows } = readState(dir, 'workflows');
  const findings = listState(dir, 'findings').sort(bySeverity);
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
        findings.some(f => f.assignmentId !== job.id || f.issueId !== target)) {
      throw new Error('A targeted run can only contain results for the selected issue.');
    }
  }
  const why = f => {
    if (!f.reproduction) return 'Nobody has tried to reproduce it';
    if (!f.reproduction.reproduced) return `Could not be reproduced. ${f.reproduction.notes}`;
    if (f.reproduction.by.trim() === f.foundBy.trim()) return 'Only its own finder reproduced it';
    if (!f.evidence.some(e => e.trim())) return 'Missing finding evidence';
    if (!f.reproduction.notes.trim()) return 'Missing reproduction notes';
    return '';
  };
  const confirmed = f => !why(f);
  const memory = loadMemory(dir);
  const issueOf = f => memory.issues.find(i => i.id === f.issueId);
  const bugs = findings.filter(f => f.kind === 'bug' && confirmed(f) && !issueOf(f));
  const unconfirmed = findings.filter(f => f.kind === 'bug' && !confirmed(f) && issueOf(f)?.status !== 'ignored');
  const ux = findings.filter(f => f.kind === 'ux' && !issueOf(f));
  const seen = i => findings.some(f => f.issueId === i.id && (f.kind === 'ux' || confirmed(f)));
  const untested = [];
  const completed = new Map();
  for (const a of assignments) {
    const result = results.find(r => r.assignmentId === a.id);
    if (!result) untested.push({ ...a, reason: 'No result was recorded' });
    else if (result.outcome === 'blocked') untested.push({ ...a, reason: result.notes.trim() || 'Blocked' });
    else if (a.lens === 'recheck' && result.outcome === 'passed' && !result.notes.trim()) {
      untested.push({ ...a, reason: 'Missing recheck observation in notes' });
    } else completed.set(a.id, result);
  }
  if (target && findings.length && completed.get(assignments[0].id)?.outcome === 'passed') {
    throw new Error('The recheck says passed but records a finding. Resolve the conflicting evidence first.');
  }
  const recheck = i => completed.get(`${i.id}--recheck`);
  const ignored = memory.issues.filter(i => i.status === 'ignored' && findings.some(f => f.issueId === i.id));
  const known = memory.issues.filter(i => i.status !== 'ignored' && (seen(i) || recheck(i)?.outcome === 'issues')).map(i => ({ ...i, returned: i.status === 'fixed' }));
  const fixed = memory.issues.filter(i => i.status === 'open' && !seen(i) && recheck(i)?.outcome === 'passed');
  const improvements = target ? [] : memory.improvements.map(i => {
    const result = completed.get(`${i.workflowId}--verify`);
    return result ? { ...i, status: improvementStatus(i, result), checked: i.checks.map(text => result.checks?.find(c => c.text === text) ?? { text, passed: false, evidence: 'Not checked' }) } : i;
  });
  const out = { partial: target, bugs, known, fixed, ignored, ux, unconfirmed, untested, improvements };

  const name = id => workflows.find(w => w.id === assignments.find(a => a.id === id)?.workflowId)?.title ?? id;
  const nameOf = f => f.assignmentId ? name(f.assignmentId) : workflows.find(w => w.id === f.workflowId)?.title ?? f.workflowId;
  const sections = [
    [memory.run > 1 ? 'New bugs' : 'Confirmed bugs', 'Each was reproduced by a second agent.', bugs, () => ''],
    ...(known.length ? [['Still there', 'Known from an earlier run.', known, i => i.returned ? 'Fixed before, now back' : `First seen in run ${i.firstRun}`]] : []),
    ['UX findings', 'From simulated users. Treat these as hypotheses to check with real people.', ux, () => 'Simulated user'],
    ['Unconfirmed', 'Not proven, so not counted as bugs.', unconfirmed, why],
  ];
  const md = ['# UXMate report', '', `${bugs.length} ${memory.run > 1 ? 'new' : 'confirmed'} bugs, ${known.length ? `${known.length} still there, ` : ''}${fixed.length ? `${fixed.length} fixed, ` : ''}${ux.length} UX findings, ${unconfirmed.length} unconfirmed, ${untested.length} checks not completed.`, ''];
  if (target) md[2] = `Partial coverage: ${target} only. ${md[2]}`;
  const lists = [
    ['Improvements you accepted', improvements.flatMap(i => [`${i.title}: ${STATUS[i.status]}`, ...(i.checked ?? []).map(c => `${c.passed ? 'Yes' : 'No'}: ${c.text}. ${c.evidence}`)])],
    ['Fixed since the last run', fixed.map(i => `${i.title}: ${recheck(i).notes}`)], ['Seen but ignored', ignored.map(i => `${i.title}: ${i.reason}`)],
  ].filter(([, items]) => items.length);
  for (const [title, items] of lists) md.push(`## ${title}`, '', ...items.map(i => `- ${i}`), '');
  for (const [title, intro, items, note] of sections) {
    md.push(`## ${title}`, '', intro, '');
    if (!items.length) md.push('None.', '');
    for (const f of items) md.push(`### ${f.title}`, '', `**Severity:** ${f.severity}. **Workflow:** ${nameOf(f)}.${note(f) ? ` **${note(f)}**` : ''}`, '', ...f.steps.map((s, i) => `${i + 1}. ${s}`), '', `- Expected: ${f.expected}`, `- Actual: ${f.actual}`, ...(f.evidence ?? []).map(e => `- Evidence: ${e}`), '');
  }
  md.push('## Not tested', '', ...(untested.length ? untested.map(a => `- ${name(a.id)}, ${LENS[a.lens].toLowerCase()}: ${a.reason}`) : ['Everything assigned was tested.']), '');
  writeFileSync(join(stateDir(dir), 'report.md'), md.join('\n'));

  const card = note => f => `<article><h3>${esc(f.title)}</h3><p class="meta"><b class="${f.severity}">${f.severity}</b> ${esc(nameOf(f))}${note(f) ? ` · ${esc(note(f))}` : ''}</p>
<ol>${f.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol><dl><dt>Expected</dt><dd>${esc(f.expected)}</dd><dt>Actual</dt><dd>${esc(f.actual)}</dd></dl>
${(f.evidence ?? []).map(e => /^shots\/[\w/.-]+\.png$/.test(e) && !e.includes('..') ? `<img src="${esc(e)}" alt="Evidence for ${esc(f.title)}">` : `<p class="meta">${esc(e)}</p>`).join('')}</article>`;
  writeFileSync(join(stateDir(dir), 'report.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UXMate report</title>
<style>:root{color-scheme:light dark;--bg:light-dark(#e9edf0,#12181c);--card:light-dark(#fff,#1b2329);--ink:light-dark(#16212a,#e6ecf0);--soft:light-dark(#53616c,#9fadb8);--line:light-dark(#cfd7dd,#33404a)}
body{font:16px/1.55 system-ui,sans-serif;background:var(--bg);color:var(--ink);margin:0}main{max-width:820px;margin:auto;padding:32px 16px 64px}h1{font-size:28px}h2{margin-top:40px}article{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px 20px;margin:12px 0;overflow-wrap:anywhere}
h3{margin:0}.meta{color:var(--soft)}.critical,.high{color:light-dark(#a82f12,#ff9d80)}dt{font-weight:600}dd{margin:0 0 8px}img{max-width:100%;border:1px solid var(--line)}</style>
<main><h1>UXMate report</h1><p>${md[2]}</p>${lists.map(([title, items]) => `<h2>${title}</h2><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('')}${sections.map(([title, intro, items, note]) => `<h2>${title}</h2><p class="meta">${intro}</p>${items.map(card(note)).join('') || '<p>None.</p>'}`).join('')}
<h2>Not tested</h2>${untested.length ? `<ul>${untested.map(a => `<li>${esc(name(a.id))}, ${LENS[a.lens].toLowerCase()}: ${esc(a.reason)}</li>`).join('')}</ul>` : '<p>Everything assigned was tested.</p>'}</main></html>`);
  return out;
}
