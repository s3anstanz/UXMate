import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { acceptDesign, askDesign, declineDesign, designData, designWaits, designWanted, stopAsking, stylesData, takeDesign, withdrawDesign } from './designing.mjs';
import { codeVersion } from './code.mjs';
import { ideasData } from './ideas.mjs';
import { closeLine, dropOutdated, forget, isDesignOnly, isFinished, lineNow, loadLine, openLine, takeBack, takeNext, testedSoFar, workflowsNow } from './line.mjs';
import { isDamaged, loadMemory } from './memory.mjs';
import { accepted, boardData, decisionsNow, describeItem, send, serveBoard, withdraw } from './review.mjs';
import { hasState, readState, stateDir, writeState } from './state.mjs';
import { answerUse, takeUse, useData, useDesign, useIsUnsettled, useWaits, withdrawUse } from './using.mjs';

// The review: the board while a person can answer on it, and the agent works on what they sent.

/** How long a tab may stay quiet and still count as open. A browser lets one in the background ask only about once a minute. */
export const TAB = 90000;
const changedAt = path => { try { return statSync(path).mtimeMs; } catch { return 0; } };
/** Changes whenever the agent, or another tab, has put something new on the board. */
export function roundOf(dir) {
  const root = stateDir(dir), inside = f => { try { return readdirSync(join(root, f)).map(n => `${n}${changedAt(join(root, f, n))}`); } catch { return []; } };
  return [...['line', 'workflows', 'exploration', 'assignments', 'memory', 'approval', 'design', 'design-answer', 'design-ask', 'design-use', 'design-drawn'].map(n => changedAt(join(root, `${n}.json`))), ...inside('results'), ...inside('findings'), ...inside('pending'), ...inside('styles'), codeVersion(dir)].join();
}
export function reviewData(dir) {
  const board = boardData(dir);
  const testing = testedSoFar(dir); // before the round, which covers the files it looks in
  return { ...board, live: null, follow: true, round: roundOf(dir), line: lineNow(dir, board.workflows), testing, design: designData(dir), use: useData(dir), looks: ideasData(dir), styles: stylesData(dir), designOnly: isDesignOnly(dir) };
}

/** The answers the board can give. Each comes back with a reason when it cannot be taken. */
export function reviewRoutes(dir) {
  const take = act => async (req, reply) => {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 5e6) return reply(413, 'Too much data'); }
    try {
      if (!loadLine(dir).open) throw new Error('This review is over.');
      const data = raw ? JSON.parse(raw) : {};
      // A tab from an earlier audit must not change this one.
      if (data.run !== loadMemory(dir).run) throw new Error('This audit is over. Reload the page to see the latest one.');
      return act(data) ?? {};
    } catch (e) { return reply(409, e.message); }
  };
  return {
    'POST /send': take(data => send(dir, data)),
    'POST /back': take(({ id }) => {
      // The agent may be halfway through writing one of these. Then nothing is taken back yet, and nothing is lost.
      for (const name of ['workflows', 'memory', 'approval', 'assignments']) if (hasState(dir, name)) readState(dir, name);
      const item = takeBack(dir, id), { marks, decision, edit, added, before } = item; return { marks, decision, edit, added, before, hash: withdraw(dir, item) };
    }),
    'POST /settle': take(({ id, skipped, hash, sentAt }) => accepted(dir, id, skipped, { hash, sentAt })),
    'POST /design-ask': take(() => askDesign(dir)),
    'POST /design-no': take(() => declineDesign(dir)),
    'POST /design': take(data => { if (useIsUnsettled(dir)) throw new Error('Your screens are changing to the design system you have. Look at them first.'); acceptDesign(dir, data); }),
    'POST /design-back': take(data => ({ back: withdrawDesign(dir, data) })),
    'POST /design-use': take(data => useDesign(dir, data)),
    'POST /design-look': take(data => answerUse(dir, data)),
    'POST /design-use-back': take(data => withdrawUse(dir, data)),
    'POST /finish': take(data => { if (useWaits(dir)) throw new Error('Your agent is still changing your screens. Look at them first.'); if (data.workflows?.length) send(dir, data); dropOutdated(dir); closeLine(dir); stopAsking(dir); }),
    'POST /save': take(({ run, state, savedAt = new Date().toISOString() }) => {
      writeState(dir, 'review-draft', { run, savedAt, state }); return { savedAt };
    }),
  };
}

/** What the agent does next: a workflow from the line, or nothing because the person is finished. Null means keep waiting. */
export function nextStep(dir) {
  // The line can be empty, or the person finished, with a design system still waiting to be written or used.
  const design = isFinished(dir) || !loadLine(dir).items.some(i => i.state !== 'done') ? takeDesign(dir) ?? takeUse(dir) : null; if (design) return design;
  if (isFinished(dir)) {
    const nothing = { status: 'finished', notSent: [], todo: ['Nothing was tested, so there is no report to write. Tell the person what changed.'] };
    if (isDesignOnly(dir)) return nothing;
    const done = new Set([...loadLine(dir).items.map(i => i.id), ...hasState(dir, 'assignments') ? readState(dir, 'assignments').assignments.map(a => a.workflowId) : []]), decisions = decisionsNow(dir);
    const left = readState(dir, 'workflows').workflows.map(w => w.id).filter(id => !done.has(id) && decisions[id]?.verdict !== 'not_real');
    return hasState(dir, 'assignments') ? { status: 'finished', notSent: left, todo: ['Run "uxmate report", then "uxmate finish", and tell the person what was fixed and found.'] } : { ...nothing, notSent: left };
  }
  const known = new Set(workflowsNow(dir).map(w => w.id));
  let item = takeNext(dir);
  while (item && !known.has(item.id)) { forget(dir, item.id); item = takeNext(dir); }
  return item && { status: 'sent', ...describeItem(dir, item) };
}

/** Opens the review in this process, until the first thing is sent. The background page does the same and stays up. */
export async function startReview(dir, at = {}) {
  boardData(dir); // fail early, before opening a page
  openLine(dir);
  let finish, asked = 0;
  const done = new Promise(r => { finish = r; }); if (isFinished(dir)) finish();
  const after = route => async (req, reply) => { const out = await route(req, reply); const next = loadLine(dir); if (next.finished || next.items.some(i => i.state === 'waiting') || designWaits(dir) || designWanted(dir) || useWaits(dir)) setImmediate(finish); return out; };
  const { 'POST /send': sent, 'POST /finish': finished, 'POST /design': design, 'POST /design-ask': wanted, 'POST /design-use': used, 'POST /design-look': looked, ...rest } = reviewRoutes(dir);
  const options = { data: () => reviewData(dir), routes: { ...rest, 'POST /send': after(sent), 'POST /finish': after(finished), 'POST /design': after(design), 'POST /design-ask': after(wanted), 'POST /design-use': after(used), 'POST /design-look': after(looked),
    'GET /pulse': () => { asked = Date.now(); return isDamaged(dir) ? { damaged: true } : { live: null, round: roundOf(dir) }; }, 'GET /live': () => ({ live: null, watching: Date.now() - asked < 5000, open: Date.now() - asked < TAB }) } };
  // The address may be taken. A new one still lets the person answer.
  const server = await serveBoard(dir, { port: at.port, token: at.token, ...options }).catch(e => { if (!at.port) throw e; return serveBoard(dir, options); });
  return { url: server.url, done: done.then(() => nextStep(dir)), close: server.close };
}
