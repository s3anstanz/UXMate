import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { hasSignIn, withoutSignIn } from './shape.mjs';

export const stateDir = dir => join(dir, '.uxmate');
const ID = /^[A-Za-z0-9][\w-]*$/;

// --- small schema checker -------------------------------------------------
const is = (ok, want) => (v, at, out) => { if (!ok(v)) out.push(`${at} must be ${want}`); };
const str = is(v => typeof v === 'string', 'text');
const text = is(v => typeof v === 'string' && v.trim() !== '', 'non-empty text');
const id = is(v => typeof v === 'string' && ID.test(v), 'an id (letters, numbers, - and _)');
const num = is(v => Number.isFinite(v), 'a number');
const count = is(v => Number.isInteger(v) && v > 0, 'a whole number above 0');
const area = is(v => typeof v === 'string' && /^(\/[^/]|\?[^=&]+)/.test(v), 'a path such as "/admin", or a query such as "?team="');
/** What is in an address ends up in screenshots, state files and the report, so a sign-in may not be in one. */
const address = (v, at, out) => { str(v, at, out); if (typeof v === 'string' && hasSignIn(v)) out.push(`${at} has a user name or password in the address, which would end up in the report. Take it out. If the browser asks for one before the app opens, use "basicAuth", as references/schemas.md shows`); };
/** Where the app starts or signs in, which is always a whole address. */
const webAddress = (v, at, out) => { address(v, at, out); if (typeof v === 'string' && !/^https?:\/\/[^/]/i.test(v)) out.push(`${at} must start with http:// or https://`); };
const secret = is(v => typeof v === 'string' && /^\$[A-Z_][A-Z0-9_]*$/.test(v), 'the name of an environment variable, such as "$APP_PASSWORD"');
const bool = is(v => typeof v === 'boolean', 'true or false');
const any = () => {};
const one = (...xs) => is(v => xs.includes(v), `one of: ${xs.join(', ')}`);
const list = item => (v, at, out) => Array.isArray(v) ? v.forEach((x, i) => item(x, `${at}[${i}]`, out)) : out.push(`${at} must be a list`);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const map = item => (v, at, out) => isObj(v) ? Object.entries(v).forEach(([k, x]) => item(x, `${at}.${k}`, out)) : out.push(`${at} must be an object`);
const obj = shape => (v, at, out) => {
  if (!isObj(v)) return void out.push(`${at} must be an object`);
  for (const [key, check] of Object.entries(shape)) {
    const name = key.replace('?', '');
    if (v[name] === undefined) { if (!key.endsWith('?')) out.push(`${at}.${name} is missing`); }
    else check(v[name], `${at}.${name}`, out);
  }
};

/** A problem on one step. The same words on another step are another problem. `was` is the name a bug has in memory, when a tester worded it in another way, and `also` holds what other testers called it. */
const problemAt = obj({ stepId: id, problem: text, 'was?': text, 'also?': list(text) });
const decision = obj({ verdict: one('right', 'bad_ux', 'not_real'), 'accurate?': bool, comment: str, 'proposal?': one('accept', 'retry', 'keep_current'), testCurrent: bool, 'on?': one('phone', 'desktop'), 'skipped?': list(problemAt) });
const severity = one('critical', 'high', 'medium', 'low');
const locator = { 'role?': str, 'name?': str, 'accessibilityIdentifier?': text, 'container?': text };
const actionShape = obj({ type: one('goto', 'launch', 'click', 'fill', 'press', 'swipe', 'back', 'wait'), ...locator, 'url?': str, 'value?': str, 'box?': list(num), 'phoneBox?': list(num) });
const NEEDS = { click: 'name', fill: 'value', press: 'value' }, ACTION_KEYS = ['type', 'role', 'name', 'url', 'value', 'box', 'phoneBox', 'accessibilityIdentifier', 'container'];
const action = (v, at, out) => {
  actionShape(v, at, out);
  if (!isObj(v)) return;
  if (!(v.type === 'click' && v.accessibilityIdentifier) && NEEDS[v.type] && v[NEEDS[v.type]] === undefined) out.push(`${at}: "${v.type}" needs a ${NEEDS[v.type]}`);
  if (v.type === 'wait' && v.name === undefined && v.url === undefined) out.push(`${at}: "wait" needs a name or a url`);
  for (const k of Object.keys(v)) if (!ACTION_KEYS.includes(k)) out.push(`${at}: "${k}" is not used. Use ${ACTION_KEYS.slice(1, 5).join(', ')}`);
};
const destination = (v, at, out) => {
  obj(locator)(v, at, out);
  if (isObj(v) && !v.name && !v.accessibilityIdentifier) out.push(`${at} needs a label or identifier`);
};
// A problem can be about a control that has no label, which an empty name says.
const spot = (v, at, out) => {
  obj(locator)(v, at, out);
  if (isObj(v) && v.name === undefined && !v.accessibilityIdentifier) out.push(`${at} needs a name or an accessibilityIdentifier`);
};
// "expect" is what a step should show once its action is done: one outcome or a list. The walk fills in "checked", one per outcome.
const outcomeShape = obj({ ...locator, 'url?': str, 'absent?': bool, 'on?': bool, 'value?': str });
const outcome = (v, at, out) => {
  outcomeShape(v, at, out);
  if (!isObj(v)) return;
  const named = v.name !== undefined || v.accessibilityIdentifier !== undefined;
  if (named === (v.url !== undefined)) out.push(`${at} needs a name or a url, not both`);
  for (const k of Object.keys(v)) if (![...Object.keys(locator).map(k => k.replace('?', '')), 'url', 'absent', 'on', 'value'].includes(k)) out.push(`${at}: "${k}" is not used. Use role, name, url, absent, on, value`);
  if (v.on !== undefined && (v.absent || v.url !== undefined)) out.push(`${at}: "on" is for a switch that shows, so it cannot go with absent or url`);
  if (v.value !== undefined && (v.absent || v.url !== undefined || v.on !== undefined)) out.push(`${at}: "value" is for a text field that shows, so it cannot go with absent, on or url`);
};
const outcomes = (v, at, out) => Array.isArray(v) ? list(outcome)(v, at, out) : outcome(v, at, out);
// "name" is what the control says on the screen, when the step only gave its name in the code.
const checked = list(obj({ passed: bool, 'saw?': str, 'name?': str }));
// "device" is the phone that took it, from the phones in config.json.
const phone = obj({ 'device?': str, 'screenshot?': str, 'url?': str, 'ms?': num, 'missed?': str, 'wide?': num, 'checked?': checked });
// Phones other than the main one, by id. "boxes" follows the step's friction, in order; "actionBox" is the action's.
const otherPhones = map(obj({ 'device?': str, 'screenshot?': str, 'url?': str, 'ms?': num, 'missed?': str, 'wide?': num, 'checked?': checked, 'actionBox?': list(num), 'boxes?': list((v, at, out) => v === null || list(num)(v, at, out)) }));
// The lines that cause a problem, quoted from the project's own code. "sure" is for code that was shown to cause it.
const code = obj({ file: text, snippet: text, why: text, sure: bool, 'line?': count });
const step = obj({
  id, label: text, 'action?': action, 'expect?': outcomes, 'checked?': checked, 'expectedScreen?': text, 'captureOmitted?': text, 'screenshot?': str, 'url?': str, 'ms?': num, 'fields?': num, 'required?': num, 'missed?': str,
  // "phoneFirst" is what a phone needs before the action, such as opening a menu. The walk fills in "phone".
  'phoneFirst?': list(action), 'phone?': phone, 'otherPhones?': otherPhones,
  'wireframe?': obj({ title: str, elements: list(obj({ type: one('heading', 'text', 'input', 'button', 'list', 'image', 'nav', 'message'), label: str, 'changed?': bool })) }),
  // "only" is for a problem that one size of screen has and the other does not.
  // "at" names the control the problem is about; "box" is where the walk found it (0 to 1).
  friction: list(obj({ problem: text, why: text, severity, 'evidence?': str, 'verified?': bool, 'at?': spot, 'only?': one('phone', 'desktop'), 'box?': list(num), 'phoneBox?': list(num), 'code?': code })),
  next: list(obj({ to: id, label: str })),
});
const workflow = obj({
  id, title: text, persona: text, goal: text, 'skipLogin?': bool, steps: list(step), score: num,
  confidence: one('high', 'medium', 'low'), evidence: list(str), dissent: list(str), 'foundBy?': list(str), 'why?': str,
  'proposal?': obj({ rationale: text, tradeoffs: list(str), steps: list(step), 'checks?': list(text) }),
  // Actions that remove what a walk created, found by its "{unique}" name. Run after each path.
  'cleanup?': list(action),
});

const nativePath = list(obj({ action, url: text, viewport: text, title: text }));
const verdict = obj({ title: text, verdict: one('right', 'bad_ux', 'not_real'), 'accurate?': bool, comment: str, 'proposal?': one('accept', 'retry', 'keep_current'), testCurrent: bool, 'skipped?': list(problemAt), hash: text, run: count, 'fixed?': obj({ run: count, problems: list(text) }) });
const improvement = obj({ workflowId: id, title: text, comment: str, rationale: text, checks: list(text), hash: text, acceptedRun: count, status: one('accepted', 'built', 'partly_built', 'not_built', 'regressed') });
/** What the person changed about a workflow, and one they added. */
const edit = obj({ 'title?': str, 'goal?': str, 'steps?': list(obj({ 'id?': str, label: str })) }), addition = obj({ id, title: text, 'goal?': str, steps: list(str) });
const seenFinding = obj({ id, 'check?': text, 'issueId?': id, 'was?': text, title: text, state: one('confirmed', 'checking', 'ux'), severity, steps: list(str), expected: text, actual: text, 'screenshot?': text, phone: bool, 'both?': bool, 'code?': code });
/** Problems on steps that the person asked to fix, for the report. */
const asked = list(obj({ workflowId: id, stepId: id, problem: text }));
/** One workflow in the line. */
const sent = {
  id, sentAt: text, state: one('waiting', 'working', 'done'),
  // "test" says whether to test it. Without that the steps are recorded, and the person looks at it again.
  test: bool, 'assigned?': bool, steps: list(str), 'decision?': decision, notes: str,
  // A fix for something a tester found keeps a copy of it, because the next round of testing moves the finding away.
  fixes: list(obj({ stepId: id, problem: text, 'comment?': str, 'finding?': seenFinding })), skipped: list(problemAt),
  // What the person chose and wrote on the board, so taking it back brings that back too.
  'marks?': obj({ picks: map(bool), comments: map(str) }),
  // What the memory held about it before it was sent, for the same reason.
  'had?': obj({ 'verdict?': verdict, 'accurate?': text, 'skips?': list(problemAt), 'asked?': asked, improvements: list(improvement) }),
  // The workflow before the person changed its steps or name, with what they changed, or the one they added.
  'was?': workflow, 'became?': workflow, 'edit?': edit, 'added?': addition,
  'fixed?': list(text), 'left?': list(text), 'failed?': list(text), 'back?': bool,
  'note?': str,
};
const finding = obj({
  id, assignmentId: id, kind: one('bug', 'ux'), 'device?': one('Phone', 'Desktop', 'Both'), title: text, severity, steps: list(str), expected: text, actual: text, 'code?': code,
  evidence: list(str), foundBy: text, 'issueId?': id, 'sameAs?': id, 'also?': list(text), 'reproduction?': obj({ by: text, reproduced: bool, notes: str }),
});
const styleKind = one('text', 'fill', 'line', 'size', 'weight', 'font', 'corner', 'space', 'shadow'), part = one('button', 'field', 'label', 'card');
/** One named style. "merge" holds values that would become this one. "ask" is a question for the person, when its use is unclear. */
const named = { id, name: text, value: text, 'merge?': list(text), 'use?': text, 'ask?': text };
/** Something for each size of screen. */
const sized = item => obj({ 'desktop?': item, 'phone?': item });
const STYLES = ['sizes', 'weights', 'fonts', 'corners', 'spaces', 'shadows'];
const renames = list(obj({ list: one('colors', ...STYLES, 'components'), id, name: text }));
const schemas = {
  config: obj({
    platform: one('web', 'ios'), 'baseUrl?': webAddress, 'basicAuth?': obj({ username: text, password: secret }), allowedHosts: list(str), allowDestructive: bool, 'allowCleanup?': bool, 'phone?': bool, 'phones?': list(text),
    // Parts of the app to leave alone, as paths. "setup" is what was agreed, or assumed, before the audit began.
    'offLimits?': list(area), 'mustShow?': obj({ 'role?': str, name: text }), 'setup?': obj({ 'focus?': str, 'limits?': str, 'assumed?': list(text) }),
    maxPages: count, maxPerRoute: count, maxWorkflows: count, 'login?': list(action), 'signInUrl?': address,
    // Set when the person picked another copy of the app, or another site to sign in at, on the live page: what the agent had set, and the host allowed for it.
    'chosen?': obj({ baseUrl: address, 'signInUrl?': address, 'allowed?': text }),
    'ios?': obj({ bundleId: text, appPath: text, device: text, testBackendConfirmed: bool,
      'navigation?': list(destination), 'maxActions?': count, 'maxDepth?': count, 'maxDurationSeconds?': count,
      'resetStrategy?': one('relaunch','reinstall','fixture'), 'fixtureArguments?': list(text),
      'confirmation?': obj({ app: text, bundleId: text, digest: text, confirmedAt: text, launchSettings: text }) }),
  }),
  // Where the live page is, and when this audit began. The run is the one it opened on.
  live: obj({ since: num, run: count, 'port?': count, 'token?': text, 'skipSignIn?': bool }),
  // Where the process that holds the sign-in answers. The sign-in itself is never written down. For an iPhone app it is
  // on a simulator, named here so that it is deleted even if that process was stopped.
  signin: obj({ port: count, token: text, 'phone?': text }),
  inventory: obj({ items: list(obj({ id, kind: one('route', 'screen', 'component', 'form', 'role', 'state'), name: text, 'path?': str, source: text })),
    // Whether the code already names its colors, text styles and components in one place, and where.
    'designSystem?': obj({ has: one('none', 'some', 'full'), 'source?': text }) }),
  exploration: obj({
    pages: list(obj({ url: text, title: str, 'screenshot?': str, 'captureOmitted?': text, 'path?': nativePath,
      'alternatePaths?': list(nativePath), 'screenId?': text, 'stateId?': text,
      'association?': obj({ status: one('verified','ambiguous','unverified','unmatched'), itemIds:list(id), evidence:text }),
      'scrolls?': list(obj({ path: nativePath, viewport:text, controls:list(any), 'screenshot?':text, 'captureOmitted?':text })), controls: list(any), links: list(any), consoleErrors: list(str), failedRequests: list(str), 'phone?': phone, 'otherPhones?': otherPhones })),
    skipped: list(obj({ url: str, reason: text })), limitHit: bool,
    marks: list(obj({ itemId: id, status: one('reached', 'blocked', 'unreached'), reason: str })),
  }),
  // How screens looked, read by one crawl or walk. No words from the app are kept.
  styles: obj({ from: id, screens: list(obj({ screen: text, on: one('desktop', 'phone'), 'unread?': bool,
    values: list(obj({ kind: styleKind, value: text, n: count, 'inline?': count })),
    components: list(obj({ kind: part, look: map(text), n: count, code: text })) })) }),
  // The design system an agent proposes from those styles. "seen" is how each component was listed, and "left" is what it leaves out.
  design: obj({
    colors: list(obj({ ...named, jobs: list(one('text', 'fill', 'line')) })),
    ...Object.fromEntries(STYLES.map(k => [k, list(obj(named))])),
    components: list(obj({ id, name: text, kind: part, seen: list(text), 'file?': text, 'use?': text, 'ask?': text })),
    'left?': list(obj({ kind: one('text', 'fill', 'line', 'size', 'weight', 'font', 'corner', 'space', 'shadow', 'button', 'field', 'label', 'card'), value: text, why: text })),
  }),
  // The person asked for a design system, and the agent has not proposed one yet.
  'design-ask': obj({ run: count, askedAt: text }),
  // What the person said yes to on the board. "shown" is what they saw, and "keep" the kinds of style they did not want tidied up.
  'design-answer': obj({ run: count, shown: obj({ hash: text, made: text, design: any }),  keep: list(text), answers: map(str), note: str, sentAt: text, state: one('waiting', 'working', 'done'), 'names?': renames, 'before?': any }),
  // The names an agent wrote into the project that are not the ones on the board, such as those the person asked for.
  'design-names': obj({ names: renames }),
  // Using that design system on the app's screens. "of" says which one, and "ask" what the agent has to do. Each screen has its picture from before and after. "fixed" holds the notes the latest pictures answer, and "own" how much of a screen changed in a way that most others did not.
  'design-use': obj({ run: count, of: text, sentAt: text, ask: one('use', 'fix', 'undo'), state: one('waiting', 'working', 'ready', 'done', 'back'), notes: map(text), 'fixed?': map(text), 'note?': str, 'device?': text, 'missing?': list(text), 'last?': any, 'ideas?': list(obj({ id, title: text, why: text, screen: text, css: text })), 'drawn?': text,
    'screens?': list(obj({ url: text, title: str, before: sized(text), 'answers?': sized(num), 'after?': sized(text), 'changed?': sized(num), 'own?': sized(num) })) }),
  // Ideas for a better look, each as CSS that shows it on one screen. "design-drawn" holds them with their pictures, and "of" says for which design system.
  'design-ideas': obj({ ideas: list(obj({ id, title: text, why: text, screen: text, css: text })) }),
  'design-drawn': obj({ of: text, at: text, screens: num, ideas: list(obj({ id, title: text, why: text, css: text, url: text, before: sized(text), after: sized(text), changed: sized(num), screens: num })) }),
  // "ranBy" says who did this research. "separate" is true only for an agent that saw no other researcher's work.
  proposals: obj({ persona: text, ranBy: obj({ agent: text, separate: bool }), workflows: list(workflow) }),
  workflows: obj({ workflows: list(workflow) }),
  // Short walks an agent uses to look around. The person never sees them.
  looks: obj({ workflows: list(workflow) }),
  'review-draft': obj({ run: count, savedAt: text, state: obj({
    decisions: map(decision), drafts: map(str), accurate: map(bool), comments: map(str),
    edits: map(edit),
    added: list(addition),
    // Which problems to fix, which flow to use, and the workflows checked in this review.
    'picks?': map(bool), 'ways?': map(one('accept', 'retry', 'keep_current')), 'ok?': map(bool), 'open?': map(bool), 'hashes?': map(text),
  }) }),
  approval: obj({
    status: one('approved', 'changes_requested'), hash: text, notes: str,
    decisions: map(decision), 'firstRound?': bool,
    // Workflows the person has not checked yet, so nothing about them is approved.
    'unchecked?': list(id),
    // Asked in chat or in a pasted review. What is sent from the board is in the line.
    'asked?': asked,
  }),
  // What the person sent from the board, in the order the agent takes it.
  line: obj({ run: count, open: bool, 'finished?': bool, 'told?': bool,
    // The person wants a design system and no audit, so the workflows of an earlier one stay out.
    'designOnly?': bool, items: list(obj({ ...sent, 'before?': obj(sent) })),
    // Everything fixed so far, over all rounds, for the report. A workflow that is sent again starts over in "items".
    'repaired?': asked }),
  assignments: obj({ 'target?': id, assignments: list(obj({ id, workflowId: id, lens: one('ux', 'happy', 'edge', 'accessibility', 'device', 'recheck', 'verify'), 'issueId?': id })) }),
  findings: finding,
  // Findings of an earlier round of testing. Each stays here until the check that found it is done again.
  pending: finding,
  results: obj({ assignmentId: id, by: text, outcome: one('passed', 'issues', 'blocked'), notes: str, 'checks?': list(obj({ text, passed: bool, evidence: str })) }),
  baseline: obj({ workflows: list(workflow) }),
  // Exists only while "uxmate finish" is saving a run, so one that was interrupted can be completed.
  finishing: obj({ run: count, untested: num, partial: bool }),
  memory: obj({
    run: count,
    // Workflows whose steps a person called accurate, each with a hash of those steps.
    'accurate?': map(text),
    // They said no thanks to a design system, so nobody offers one again.
    'noDesign?': bool,
    // The problems the person chose to leave in each workflow. This outlives their verdicts, which count for one version only.
    'skips?': map(list(problemAt)),
    verdicts: map(verdict),
    issues: list(obj({ id, kind: one('bug', 'ux'), 'device?': one('Phone', 'Desktop', 'Both'), title: text, workflowId: id, severity, steps: list(str), expected: text, actual: text, 'findingId?': id, status: one('open', 'fixed', 'ignored'), 'reason?': str, firstRun: count, lastRun: count })),
    improvements: list(improvement),
  }),
};

const duplicates = xs => xs.filter((x, i) => xs.indexOf(x) !== i);
function checkSteps(steps, at, out) {
  const ids = steps.map(s => s.id);
  for (const d of duplicates(ids)) out.push(`${at} repeats step id "${d}"`);
  for (const s of steps) for (const n of s.next) if (!ids.includes(n.to)) out.push(`${at} step "${s.id}" leads to "${n.to}", which does not exist`);
}
function checkMeaning(kind, data, out) {
  if (['workflows', 'looks', 'proposals'].includes(kind)) {
    for (const d of duplicates(data.workflows.map(w => w.id))) out.push(`workflow id "${d}" is repeated`);
    for (const w of data.workflows) {
      if (!w.steps.length) out.push(`workflow "${w.id}" has no steps`);
      checkSteps(w.steps, w.id, out);
      // Only what the agent writes. Old recordings that are kept to compare with are not refused.
      for (const s of [...w.steps, ...(w.proposal?.steps ?? []), ...(w.cleanup ?? []).map(action => ({ id: 'cleanup', action }))]) for (const x of [s.action, s.phoneFirst, s.expect].flat()) if (x?.url !== undefined) address(x.url, `${w.id} step "${s.id}" url`, out);
      if (w.proposal) checkSteps(w.proposal.steps, `${w.id} proposal`, out);
    }
  }
  if (kind === 'config') for (const [i, a] of (data.login ?? []).entries()) if (a.url !== undefined) address(a.url, `config.login[${i}].url`, out);
  if (kind === 'design') {
    for (const name of ['colors', ...STYLES, 'components']) for (const d of duplicates(data[name].map(i => i.id))) out.push(`${name} id "${d}" is repeated`);
    for (const c of data.colors) if (!c.jobs.length) out.push(`color "${c.id}" needs a job: text, fill or line`);
    for (const c of data.components) if (!c.seen.length) out.push(`component "${c.id}" needs what it was seen as`);
  }
  if (kind === 'inventory') for (const d of duplicates(data.items.map(i => i.id))) out.push(`inventory id "${d}" is repeated`);
  if (kind === 'exploration') for (const p of data.pages) {
    if (p.screenshot === undefined && !(p.url.startsWith('screen://') && p.captureOmitted)) out.push('exploration page needs a screenshot');
  }
  if (kind === 'exploration') for (const m of data.marks) if (m.status !== 'reached' && !m.reason.trim()) out.push(`mark "${m.itemId}" is ${m.status} and needs a reason`);
}

export function validate(name, data) {
  const kind = name.split('/')[0];
  if (!schemas[kind]) return [`Unknown state file "${name}"`];
  const out = [];
  schemas[kind](data, kind, out);
  if (!out.length) checkMeaning(kind, data, out);
  return out;
}

// --- files ----------------------------------------------------------------
function fileFor(dir, name) {
  const parts = name.split('/');
  if (parts.length > 2 || !parts.every(p => ID.test(p))) throw new Error(`Invalid state name "${name}"`);
  return join(stateDir(dir), `${name}.json`);
}
export const hasState = (dir, name) => existsSync(fileFor(dir, name));

const parsed = (file, name) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${name}.json is not valid JSON: ${e.message}`, { cause: e }); } };
export function readState(dir, name) {
  const file = fileFor(dir, name);
  if (!existsSync(file)) throw new Error(`${name}.json does not exist yet in .uxmate/`);
  const data = parsed(file, name), problems = validate(name, data);
  if (problems.length) throw new Error(`${name}.json has problems:\n- ${problems.join('\n- ')}`);
  return data;
}

export function writeState(dir, name, data) {
  const file = fileFor(dir, name);
  const problems = validate(name, data);
  if (problems.length) throw new Error(`${name}.json was not saved:\n- ${problems.join('\n- ')}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2) + '\n');
  renameSync(`${file}.tmp`, file);
}

export function listState(dir, folder) {
  const path = join(stateDir(dir), folder);
  if (!existsSync(path)) return [];
  return readdirSync(path).filter(f => f.endsWith('.json')).sort().map(f => {
    if (ID.test(f.slice(0, -5))) return readState(dir, `${folder}/${f.slice(0, -5)}`);
    // Testers write these files by hand, so the message says what this one should be called.
    let is; try { const data = JSON.parse(readFileSync(join(path, f), 'utf8')); is = data?.assignmentId && folder === 'results' ? data.assignmentId : data?.id; } catch {}
    // Renaming it over a file that is there would lose that one.
    if (ID.test(is ?? '') && existsSync(join(path, `${is}.json`))) throw new Error(`.uxmate/${folder}/${f} has a name that cannot be used, and ${is}.json is there too. Compare them, keep the one that is right as ${is}.json, and delete the other.`);
    throw new Error(`.uxmate/${folder}/${f} has a name that cannot be used, so it was not read. Rename it to ${ID.test(is ?? '') ? `${is}.json` : 'the id inside it, with only letters, numbers, dashes and underscores'}.`);
  });
}
/** Findings of an earlier round that no test has settled yet. One that was recorded again counts as new. */
export const listPending = dir => listState(dir, 'pending').filter(f => !hasState(dir, `findings/${f.id}`));

/** The settings as they are now, without a sign-in in an address. New settings can so repair a file that readState refuses. */
export function savedConfig(dir) {
  const config = hasState(dir, 'config') ? parsed(fileFor(dir, 'config'), 'config') : {};
  for (const x of [config, config.chosen]) for (const key of ['baseUrl', 'signInUrl']) if (x?.[key]) x[key] = hasSignIn(x[key]) ? withoutSignIn(x[key]).replace(/\/$/, '') : x[key];
  return config;
}

export function initProject(dir, settings = {}) {
  const defaults = { platform: 'web', allowedHosts: [], allowDestructive: false, maxPages: 100, maxPerRoute: 3, maxWorkflows: 20 };
  writeState(dir, 'config', { ...defaults, ...savedConfig(dir), ...settings });
  // The whole folder is already ignored, for example in .git/info/exclude: leave the project's own file alone.
  // A rule for only some of the files is not enough, because screenshots would still be open to a commit.
  try { execFileSync('git', ['check-ignore', '-q', '.uxmate/'], { cwd: dir, stdio: 'ignore' }); return { gitignore: false }; } catch { /* not ignored, or not a repository */ }
  const ignore = join(dir, '.gitignore');
  const before = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  // Memory is worth sharing with a team. Screenshots and results may be private, so they stay out of git.
  if (!before.split(/\r?\n/).includes('!.uxmate/memory.json')) {
    writeFileSync(ignore, before + (before && !before.endsWith('\n') ? '\n' : '') + '.uxmate/*\n!.uxmate/memory.json\n');
    return { gitignore: true };
  }
  return { gitignore: false };
}

// Captured by a walk, or found in the code later, so not part of what a person approved.
const CAPTURED = new Set(['screenshot', 'url', 'ms', 'fields', 'required', 'box', 'missed', 'captureOmitted', 'phone', 'otherPhones', 'phoneBox', 'checked', 'code']);
// A step's own "url" is where the walk ended up. In these, it is an address the person approved.
const APPROVED_URL = new Set(['action', 'expect', 'phoneFirst', 'cleanup']);
const canonical = (v, within) => Array.isArray(v) ? v.map(x => canonical(x, within))
  : isObj(v) ? Object.fromEntries(Object.keys(v).filter(k => !CAPTURED.has(k) || (k === 'url' && APPROVED_URL.has(within))).sort().map(k => [k, canonical(v[k], k)])) : v;
/** Only what the steps are, so new friction or a new proposal does not undo a person's word that they are accurate. */
export const stepsHash = ({ title, goal, steps }) => workflowHash([{ title, goal, steps: steps.map(s => ({ ...s, friction: undefined })) }]);
export const workflowHash = workflows => createHash('sha256').update(JSON.stringify(canonical(workflows))).digest('hex');
