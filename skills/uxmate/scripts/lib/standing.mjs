// Where a workflow stands, and which answers, fixes and notes still count for it. This is worked out here and nowhere
// else: the board, its sending page, the copied text, what is sent and the approval all ask this file.
// The board gets a copy of the whole file, so nothing here can use the project folder.

/** Will this decision send the workflow to testing? */
export const isTested = d => d?.accurate !== false && (d?.verdict === 'right' || (d?.verdict === 'bad_ux' && (d.proposal === 'keep_current' || (['accept', 'retry'].includes(d.proposal) && d.testCurrent))));
/** Has the person said enough about this workflow to act on it? Asking for another way settles it only if today's way is tested meanwhile. */
export const isSettled = d => d?.verdict === 'not_real' || (d?.accurate !== false && (d?.verdict === 'right' || (d?.verdict === 'bad_ux' && (['accept', 'keep_current'].includes(d.proposal) || (d.proposal === 'retry' && d.testCurrent)))));

/** Where a problem is, in the words of the copied review. Reading a pasted one asks here too. */
export const placeOf = ({ label, found }, only) => found ? `found by testing${only ? ` on ${only === 'phone' ? 'a phone' : 'desktop'}` : ''}` : `step: ${label}${only ? `, only on ${only === 'phone' ? 'phones' : 'desktop'}` : ''}`;

/** Whether the board shows something testing found. A bug that only one tester saw counts once the workflow is back, because then no other agent could repeat it. */
export const isOnBoard = (f, item) => ['confirmed', 'ux', item?.state === 'done' && 'checking'].includes(f.state);

/** Every problem on the steps of a workflow. */
export const listed = w => w.steps.flatMap(s => s.friction.map(f => ({ stepId: s.id, problem: f.problem })));
/**
 * Problems in groups, where the ones that workflows share are together: the same words on the same screen (`screens` holds it for each
 * step). Two on one screen of one workflow stay two. Without a screen, only the workflow itself says where a problem is.
 */
export function sharedOut(problems, screens) {
  const seen = new Map(), groups = new Map(), add = (map, k, v) => map.set(k, [...map.get(k) ?? [], v]);
  for (const p of problems) {
    const { workflowId: id, stepId, problem } = p, where = JSON.stringify([screens?.[id]?.[stepId] ?? `${id}/${stepId}`, problem]), mine = `${id} ${where}`;
    add(seen, mine, p); add(groups, `${seen.get(mine).length} ${where}`, p);
  }
  return [...groups.values()];
}
/** Whether a fix that was asked for is about this problem. The same words on another step are another problem, unless the step is gone. */
export const isAbout = (fix, p, w) => fix.problem === p.problem && (fix.stepId === p.stepId || !w.steps.some(s => s.id === fix.stepId));

/**
 * What a person said yes to: each step in words, what kind of action it is, the address it opens and where it leads.
 * The name of a button is left out, because a fix they asked for may change it.
 */
export const pathOf = w => w.steps.map(s => [s.label, s.action?.type, s.action?.url, ...s.next.map(n => `${n.label}: ${n.to}`)].filter(Boolean).join('\n'));
export const samePath = (item, w) => JSON.stringify(item.steps) === JSON.stringify(pathOf(w));
/** Whether two problems are the same one. Testers may word a bug in other ways: `was` is the name a known one has in memory, and `also` holds what other testers called it. */
const namesOf = p => [p.problem, p.was, ...p.also ?? []].filter(Boolean);
export const isSame = (a, b, w) => namesOf(a).some(x => namesOf(b).some(y => isAbout({ ...a, problem: x }, { ...b, problem: y }, w)));
/** A problem to skip, as it is saved. */
export const asSkip = ({ stepId, problem, was, also }) => ({ stepId, problem, ...(was ? { was } : {}), ...(also ? { also } : {}) });
/** `from` is a sent workflow, or a decision from before. Both keep the problems that were skipped. */
export const wasSkipped = (from, p, w) => !!from.skipped?.some(s => isSame(s, p, w));
/** Whether the person chose to leave a problem: in what they sent, or else in an answer that still counts or in any earlier version (`skipped`). The board and the report both ask here. */
export const isLeft = (p, w, { item, decision, skipped }) => (item ? [item] : [decision, { skipped }]).some(from => from && wasSkipped(from, p, w));
/** Whether a finished workflow has a problem the person did not already skip. */
export const isNew = (item, w) => listed(w).some(p => !wasSkipped(item, p, w));
/**
 * Where the latest recording shows that a step does not work: it could not be performed, or what it should lead to never showed.
 * A step that was left alone on purpose, or never reached, is not one of them.
 */
const failuresOf = s => [['', s], ['phone', s.phone], ...Object.entries(s.otherPhones ?? {})]
  .filter(([, r]) => /^Could not be performed/.test(r?.missed ?? '') || r?.checked?.some(c => !c.passed)).map(([on, r]) => on ? `${s.id} on ${r.device ?? on}` : s.id);
export const failing = w => w.steps.flatMap(failuresOf);
export const failingSteps = w => w.steps.filter(s => failuresOf(s).length);
/** A sent workflow as it is now. Work on another one may have changed it since it was finished, so it may need a new look or a new test. */
export const asOfNow = (item, w) => item.state !== 'done' ? item : { ...item, back: !!item.back || !samePath(item, w) || isNew(item, w) || !!item.failed && failing(w).some(f => !item.failed.includes(f)), assigned: !!item.assigned && samePath(item, w) };

/**
 * `item` is the workflow in the line, as asOfNow() gives it. `earlier` is a decision from before, on this same version.
 * `skipped` is what they chose to leave before, in any version. It answers nothing, but those problems start as skipped.
 * The rest is what the person did on the board and has not sent: `mine`, their decision; `ok`, whether they said yes;
 * `again`, whether the earlier decision has to be confirmed because something does not work; `open`, whether they took an answer away; `redo`, whether they changed the steps; `edited`, whether they changed anything;
 * `way`, which way of doing it they chose; and `pick`, which tells for a problem whether to fix it, if they said.
 */
export function standing(w, { item, earlier, again, skipped, mine, ok, open, redo, edited, way, pick = () => undefined, problems = listed(w) } = {}) {
  const held = !!item && item.state !== 'done', own = ok || mine?.verdict === 'not_real' ? mine : null;
  // What the agent has is as it was sent. After that the newest answer counts, and something that came back needs a new one.
  const decision = held ? item.decision : redo || open ? undefined : own ?? (item ? item.back ? undefined : item.decision : mine ?? earlier);
  const unsure = again && !!decision && decision === earlier;
  const stage = held ? item.state : decision?.verdict === 'not_real' ? 'out' : !redo && (unsure || !isSettled(decision)) ? 'check' : item && !ok && !edited ? 'done' : 'ready';
  // A better way that was built has nothing left to accept. What the person sends now is about the workflow as it is.
  const built = stage === 'ready' && decision?.proposal === 'accept' && !w.proposal;
  const asked = p => item.fixes.some(f => isSame(f, p, w));
  // Problems start as "Fix it" and ideas from testing as "Skip". So does a problem that was skipped before, or that the agent could not fix.
  const usual = p => !p.idea && (item && !ok ? asked(p) ? !namesOf(p).some(n => item.left?.includes(n)) : !isLeft(p, w, { item }) : !!ok || (unsure || decision?.verdict !== 'right') && !isLeft(p, w, { decision, skipped }));
  const wants = p => held ? asked(p) : pick(p) ?? usual(p);
  // Nothing is fixed, built or tested in a workflow that is left out, or whose steps have to be recorded first.
  const goes = stage !== 'out' && !(redo && !held), choice = way ?? decision?.proposal;
  return {
    stage, decision: built ? { ...decision, proposal: 'keep_current', testCurrent: false } : decision, wants, fixes: goes ? problems.filter(wants) : [], skipped: goes ? problems.filter(p => !p.idea && !wants(p)) : [],
    way: goes && (choice === 'retry' || choice === 'accept' && w.proposal) ? choice : 'keep_current',
  };
}
