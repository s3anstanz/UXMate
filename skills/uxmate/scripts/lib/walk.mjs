import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DESKTOP, openWeb, PHONE, phonesFor } from './drivers/web.mjs';
import { readState, stateDir, writeState } from './state.mjs';
import { logIn, isNamedSignIn, isRiskyLink, isRiskyName } from './safety.mjs';
import { onChosen } from './address.mjs';
import { readStyles, saveStyles } from './styles.mjs';
import { reporter } from './underway.mjs';

/** Routes from a first step to each ending, so every step and branch is covered once. */
export function pathsThrough(steps) {
  const byId = new Map(steps.map(s => [s.id, s]));
  const targets = new Set(steps.flatMap(s => s.next.map(n => n.to)));
  const starts = steps.filter((s, i) => i === 0 || !targets.has(s.id));
  const covered = new Set(), paths = [];
  const visit = (step, trail) => {
    const path = [...trail, step];
    covered.add(step.id);
    const onward = step.next.map(n => byId.get(n.to)).filter(s => !covered.has(s.id));
    if (!onward.length) return paths.push(path);
    for (const s of onward) if (!covered.has(s.id)) visit(s, path);
  };
  starts.forEach(s => visit(s, []));
  return paths;
}

/** Where something is, from 0 to 1. On a phone, the visible part of something that runs off the edge counts. */
async function boxOf(driver, tree, at, { width, height }, phone) {
  const frame = driver.settle ? await driver.where(at).catch(() => undefined) : (tree.find(c => !c.covered && c.name === at.name && (!at.role || c.role === at.role)) ?? tree.find(c => c.name === at.name && (!at.role || c.role === at.role)))?.frame ?? await driver.where?.(at);
  if (!frame) return undefined;
  let [x, y, w, h] = frame;
  if (phone) {
    const right = Math.min(width, x + w), low = Math.min(height, y + h);
    x = Math.max(0, x); y = Math.max(0, y); w = right - x; h = low - y;
    if (w < 8 || h < 8) return undefined;
  }
  return x >= 0 && y >= 0 && x + w <= width && y + h <= height ? [x / width, y / height, w / width, h / height] : undefined;
}

/** A step's expected outcomes as a list. A step may give one outcome or several. */
export const expected = step => step.expect === undefined ? [] : [].concat(step.expect);

/** An expected outcome in plain words, such as: "Task saved" shows. */
export function expectation({ role, name, url, absent, on, value, accessibilityIdentifier }) {
  if (url !== undefined) return `the address ${absent ? 'no longer starts' : 'starts'} with ${url}`;
  const label = name ?? accessibilityIdentifier, what = role && role !== 'text' ? `the ${role} "${label}"` : `"${label}"`;
  if (value !== undefined) return `${what} holds "${value}"`;
  return `${what} ${absent ? 'is gone' : on === undefined ? 'shows' : on ? 'is on' : 'is off'}`;
}

/** How the expected outcomes of a walk turned out: how many steps had them, and which ones failed. */
export function outcomes(steps, results) {
  const failed = [];
  let total = 0;
  for (const r of results) {
    const step = steps.find(s => s.id === r.id), expect = step ? expected(step) : [];
    total += expect.length;
    if (!r.ok) { if (expect.length) failed.push(...expect.map(e => ({ step: r.id, expect: expectation(e), saw: 'Not checked, because the step was not performed' }))); continue; }
    (r.checked ?? []).forEach((c, i) => { if (!c.passed) failed.push({ step: r.id, expect: expectation(expect[i]), saw: c.saw }); });
  }
  return { total, passed: total - failed.length, failed };
}

/** Why a step has no screenshot, for the person looking at the board. */
function whyMissed({ error }) {
  if (/^Signing in with /.test(error)) return `Could not be performed. ${error}`;
  if (/ is off limits for this audit/.test(error)) return 'Not performed. It opens a part of the app that is off limits for this audit.';
  if (/ is not an allowed host$/.test(error)) return 'Not performed. It leads to another site, and this audit stays in the app.';
  if (/^(Refused|Blocked risky) /.test(error)) return 'Not performed. It could delete, buy, or sign out, and that is turned off for this run.';
  if (/^Not reached: an earlier check/.test(error)) return 'Not reached, because an earlier check failed.';
  if (/^Not reached/.test(error)) return 'Not reached, because an earlier step was not performed.';
  return `Could not be performed. ${error}`;
}

function checkSafe(action, config) {
  if (action.type === 'wait') return; // waiting only looks
  const risky = isRiskyName(action.name) || (action.url && isRiskyLink(action.url));
  if (risky && !config.allowDestructive) throw new Error(`Refused "${action.name ?? action.url}": set allowDestructive in config.json to permit it`);
}

/**
 * "{unique}" in a value, name or address becomes a tag that is new for every walk, screen and path,
 * so records a walk creates can be told apart and found again to remove.
 */
export const UNIQUE = '{unique}';
/** Whether a step opens a page to sign in on. */
const opensSignIn = ({ action }, config) => !!action?.url && (/login|sign-?in|^\/sso\b/i.test(action.url) || isNamedSignIn(onChosen(action.url, config), config));
const SEARCH = /\b(search|filter)|\bfind\b/i, SECRET = /password|passcode|\bcode\b/i, ACCOUNT = /e-?mail|user/i, SIGN_UP = /sign.?up|register|join|(create|new).*account/i;
/** The values a workflow types that could end up in a record. Searching, signing in and emptying a field create nothing. */
function savedValues(steps, config) {
  const values = []; let signingIn = false, given = false;
  for (const step of steps) {
    const a = step.action, says = a?.name ?? a?.accessibilityIdentifier ?? '';
    if (a?.type === 'goto') { signingIn = opensSignIn(step, config); given = false; }
    else if (a?.type === 'click' || a?.type === 'press') signingIn &&= !given && !SIGN_UP.test(says); // the password or code was sent, so the rest happens in the app
    if (a?.type !== 'fill' || !a.value?.trim() || a.role === 'searchbox' || SEARCH.test(says)) continue;
    if (signingIn && SECRET.test(says)) given = true; else if (!signingIn || !ACCOUNT.test(says) || a.value.includes(UNIQUE)) values.push(a.value);
  }
  return values;
}
/** Whether every walk would leave more records with the same names. One field with a new value each time is enough to tell them apart. */
export const repeatsNames = (w, config) => {
  const typed = savedValues(w.steps, config);
  return !w.cleanup?.length && typed.some(v => !/^\$[A-Z_]/.test(v)) && !typed.some(v => v.includes(UNIQUE));
};
const withTag = (action, tag) => Object.fromEntries(Object.entries(action).map(([k, v]) => [k, typeof v === 'string' ? v.replaceAll(UNIQUE, tag) : v]));
const usesTag = actions => actions.some(a => Object.values(a).some(v => typeof v === 'string' && v.includes(UNIQUE)));
export const newTag = phone => `uxm${randomBytes(3).toString('hex')}${phone ? 'p' : 'd'}`;

/**
 * Removes what one path created, in the same session. allowCleanup lets cleanup delete, and nothing
 * else, and only by clicking, after it has opened the record by clicking its tagged name. An address
 * with the tag in it proves nothing about which record it changes, so it gets no exception.
 * `stayed` stops it when an action moves it to another workspace, where the next one could remove something that is not ours.
 */
async function cleanUp(driver, cleanup, config, tag, stayed) {
  if (!cleanup.some(a => a.type === 'click' && a.name?.includes(UNIQUE))) throw new Error(`Cleanup must first click the record by a name that includes ${UNIQUE}, so it cannot remove anything else`);
  let opened = false;
  for (const a of cleanup) {
    const ours = a.type === 'click' && (opened || a.name?.includes(UNIQUE));
    if (!(config.allowCleanup && ours)) checkSafe(a, config);
    const action = withTag(a, tag);
    await driver.act(action);
    await stayed(action.url ?? `"${action.name ?? action.type}" in the cleanup`);
    if (a.type === 'click' && a.name?.includes(UNIQUE)) opened = true;
  }
}

/** Keeps what was on screen when a step failed, so whoever fixes the step can see why. Nothing if it cannot be taken. */
async function pictureOf(dir, driver, file) {
  try {
    mkdirSync(dirname(join(stateDir(dir), file)), { recursive: true });
    await driver.screenshot(join(stateDir(dir), file));
    return file;
  } catch { return undefined; }
}

/**
 * Performs steps in the app. Each path starts in a clean session.
 * `options.open` supplies the driver; `options.viewport` sets the window size; `options.phone` uses a phone-size one.
 * `options.onStep` gets each result as soon as its step ends.
 */
export async function walkSteps(dir, config, steps, shotFolder, { open, approveActions = false, skipLogin = false, styles, phone = false, viewport = phone ? PHONE : DESKTOP, cleanup = [], tag, notes = {}, onStep } = {}) {
  const ios = config.platform === 'ios';
  open ??= ios ? (await import('./drivers/ios.mjs')).openIos : openWeb;
  if (ios) phone = false;
  tag ??= newTag(phone);
  const results = new Map(steps.map(s => [s.id, { id: s.id, ok: false, error: 'Not reached: an earlier step failed' }]));
  const paths = pathsThrough(steps);
  notes.tags = []; notes.cleanup = [];
  for (const [n, path] of paths.entries()) {
    // A workflow about signing in starts signed out.
    const aboutSignIn = path.some(s => opensSignIn(s, config));
    const driver = await open(dir, config, { viewport, phone, approveActions, signedOut: ios ? skipLogin : aboutSignIn });
    const pathTag = paths.length > 1 ? `${tag}${n + 1}` : tag;
    const tagged = a => withTag(a, pathTag);
    if (usesTag(path.flatMap(s => [s.action, ...(s.phoneFirst ?? [])].filter(Boolean)))) notes.tags.push(pathTag);
    let current, made = false, moved;
    const stayed = async by => { if (config.mustShow) await driver.stayed?.(by); };
    /** The error that says the app moved, if it did. An action can move it and then fail for another reason. */
    const movedBy = async (e, by) => e.moved ? e : e.walled ? undefined : stayed(by).then(() => undefined, m => m.moved ? m : undefined);
    try {
      if (ios) await driver.start();
      const signIn = !driver.signedIn && !(ios ? skipLogin : aboutSignIn);
      if (signIn && config.login?.length) {
        if (!ios) await driver.start(); // login may begin by waiting for something on the first page, as it does when exploring
        await logIn(config, a => driver.act(a));
      }
      if (!ios && !['goto', 'launch'].includes(path[0].action?.type)) await driver.start();
      // Opening the first page changes nothing yet, so a path that starts by opening one is checked once it is there.
      if (!['goto', 'launch'].includes(path[0].action?.type)) await stayed();
      for (current of path) {
        driver.logs();
        let ms = 0, box;
        for (const a of phone ? current.phoneFirst ?? [] : []) { checkSafe(a, config); await driver.act(tagged(a)); }
        const alreadyLaunched = ios && current === path[0] && current.action?.type === 'launch';
        if (current.action && !alreadyLaunched) {
          checkSafe(current.action, config);
          ({ ms, box } = await driver.act(tagged(current.action)));
          made ||= usesTag([current.action]);
        }
        // A phone rarely shows where it is, and asking the first page every time is slow, so it is asked at the start and the end.
        if (phone ? current === path[0] || current === path.at(-1) : current.action) {
          const { type, url } = current.action ? tagged(current.action) : {};
          // The first page opened moves nobody, unless its address asks to.
          await stayed(current === path[0] && type === 'goto' && !url.includes('?') ? undefined : url ?? `"${current.label}"`);
        }
        let checked = [], broken = false;
        const checkScreen = async () => {
          checked = [];
          const checks = expected(current);
          if (!checks.length) await driver.settle();
          for (const e of checks) checked.push(e.url === undefined ? await driver.check(tagged(e)) : { passed: false, saw: 'iOS screens have no address to check' });
          // Going on from the wrong screen could tap something nobody reviewed, so the path ends here, with its picture.
          broken = checked.some(c => !c.passed);
          if (!broken && current.expectedScreen && current.expectedScreen !== driver.location()) throw Error('Unexpected native screen during replay');
        };
        if (ios) await checkScreen();
        // A step already recorded on an earlier path is still checked here, because the next step needs it to be ready.
        if (!ios) for (const e of expected(current)) {
          checked.push(driver.check ? await driver.check(tagged(e)) : { passed: false, saw: 'This kind of app cannot be checked yet' });
        }
        // A step shared by several paths keeps its first result, unless its check fails on a later one.
        if (results.get(current.id).ok && checked.every(c => c.passed)) continue;
        const screenshot = `${shotFolder}/${current.id}.png`;
        mkdirSync(dirname(join(stateDir(dir), screenshot)), { recursive: true });
        const captured = await driver.screenshot(join(stateDir(dir), screenshot), ios ? { recheck: checkScreen } : undefined);
        const looks = styles && await readStyles(driver, driver.location(), phone ? 'phone' : 'desktop');
        if (looks) styles.push(looks);
        const tree = await driver.tree(), size = await driver.size();
        const capture = ios && captured === false ? { captureOmitted: 'Sensitive input' } : { screenshot };
        const fields = tree.filter(c => ['textbox', 'combobox', 'checkbox', 'radio'].includes(c.role));
        results.set(current.id, {
          id: current.id, ok: true, ...capture, url: driver.location(), ms, actionBox: box, ...driver.logs(), ...(checked.length ? { checked } : {}),
          fields: fields.length, required: fields.filter(c => c.required).length,
          boxes: await Promise.all(current.friction.map(f => f.at && boxOf(driver, tree, f.at, size, phone))), wide: phone ? await driver.wide?.() : undefined,
        });
        onStep?.(results.get(current.id));
        if (broken) {
          for (const s of path) if (!results.get(s.id).ok) results.set(s.id, { id: s.id, ok: false, error: 'Not reached: an earlier check failed' });
          break;
        }
      }
    } catch (e) {
      const failed = current ?? path[0];
      if (!results.get(failed.id).ok) {
        const failure = ios ? undefined : await pictureOf(dir, driver, `${shotFolder}/${failed.id}.failed.png`);
        results.set(failed.id, { id: failed.id, ok: false, error: e.message.split('\n')[0], url: driver.location(), ...(failure ? { failure } : {}) });
      }
      moved = await movedBy(e, current && `"${current.label}"`);
      onStep?.(results.get(failed.id));
    }
    try {
      // In another workspace, cleanup could remove something that is not ours.
      if (moved && cleanup.length) notes.cleanup.push({ tag: pathTag, ok: false, error: 'Skipped: the app moved to another account or workspace' });
      else if (cleanup.length && !made) notes.cleanup.push({ tag: pathTag, ok: false, error: `Skipped: this path typed nothing with ${UNIQUE}, so it made nothing to remove` });
      else if (cleanup.length) {
        try { await cleanUp(driver, cleanup, config, pathTag, stayed); notes.cleanup.push({ tag: pathTag, ok: true }); }
        catch (e) {
          moved = await movedBy(e, 'the cleanup');
          notes.cleanup.push({ tag: pathTag, ok: false, error: (moved ?? e).message.split('\n')[0] });
        }
      }
    } finally { await driver.close(); }
    if (moved) throw Object.assign(moved, { steps: [...results.values()] });
  }
  return [...results.values()];
}

const put = (o, key, value) => { if (value === undefined || value === null) delete o[key]; else o[key] = value; };

/**
 * Records a workflow on a desktop and on each phone in the config. `options.screens` can ask for just desktop or just phones.
 * `options.from` is "looks" for a short walk that only looks around, which the live page and the board leave out.
 */
export async function walk(dir, workflowId, options = {}) {
  const report = reporter(dir, options.from === 'looks' ? 'look' : 'walk');
  try { return await record(dir, workflowId, options, report); } finally { report.end(); }
}

async function record(dir, workflowId, { screens = ['desktop', 'phone'], from = 'workflows', ...options }, report) {
  const config = readState(dir, 'config'), out = {};
  const state = readState(dir, from);
  const workflow = state.workflows.find(w => w.id === workflowId);
  if (!workflow) throw new Error(`No workflow "${workflowId}". Available: ${state.workflows.map(w => w.id).join(', ')}`);
  const ios = config.platform === 'ios';
  const actions = workflow.steps.map(s => s.action).filter(Boolean);
  if (!ios || !workflow.skipLogin) actions.push(...(config.login ?? []));
  if (!ios) actions.push(...workflow.steps.flatMap(s => s.phoneFirst ?? []));
  if (ios) {
    if (!screens.includes('desktop')) throw Error('iOS has one recording. Omit --only phone');
    if (actions.some(a => a.type === 'goto')) throw Error('goto is unavailable on iOS');
    if (!options.approveActions && actions.some(a => a.type !== 'launch')) throw Error('Review the iOS workflow and login steps, then pass --approve-actions');
    options.skipLogin = workflow.skipLogin;
    out.platform = 'ios';
  } else if (actions.some(a => a.type === 'back' || a.accessibilityIdentifier || a.container) || workflow.steps.some(s => expected(s).some(e => e.on !== undefined || e.value !== undefined) || s.friction.some(f => f.at && f.at.name === undefined))) {
    throw Error('Native locators (accessibilityIdentifier and container), back, and checks of a switch or of what a text field holds require an iOS project');
  }
  // One turn for each size of screen it is recorded on.
  const phones = screens.includes('phone') ? phonesFor(config) : [], first = screens.includes('desktop') ? 1 : 0, turns = first + phones.length;
  /** Puts each result in place as it comes, and tells the live page which step is next. */
  const follow = (on, keep, turn = 0) => {
    const done = new Set();
    const say = () => report.save({ workflow, on, done: done.size, of: workflow.steps.length, turn, turns });
    say();
    return r => { keep(r); done.add(r.id); say(); };
  };
  /** Other workflows may have changed since this walk began, so only this one is put back. */
  const styles = [], tried = [];
  const store = () => { const latest = readState(dir, from), i = latest.workflows.findIndex(w => w.id === workflowId); if (i < 0) latest.workflows.push(workflow); else latest.workflows[i] = workflow; writeState(dir, from, latest); saveStyles(dir, `${from === 'looks' ? 'look' : 'walk'}-${workflowId}`, styles, tried); };
  /** The earlier pictures are gone by the time a walk stops, so what it did record is saved before the error goes on. */
  const kept = async (walking, keep) => {
    try { const steps = await walking; steps.forEach(keep); return steps; }
    catch (e) { if (e.steps) { e.steps.forEach(keep); store(); } throw e; }
  };
  // No workflow id starts with "_", so these pictures never share a folder with a workflow's.
  const own = from === 'looks' ? `shots/_looks/${workflowId}` : `shots/${workflowId}`, folder = ios ? `${own}/ios-${Date.now()}` : own, root = join(stateDir(dir), folder);
  out.folder = folder;
  if (screens.includes('desktop')) {
    tried.push('desktop');
    if (!ios && existsSync(root)) for (const f of readdirSync(root)) if (f !== 'phone' && f !== 'phones') rmSync(join(root, f), { recursive: true, force: true });
    out.desktopNotes = {};
    const keep = r => {
      const step = workflow.steps.find(s => s.id === r.id);
      for (const key of ['screenshot', 'url', 'ms', 'fields', 'required', 'checked']) put(step, key, r.ok ? r[key] : undefined);
      if (ios) {
        delete step.phone; delete step.otherPhones;
        if (step.action) delete step.action.phoneBox;
        step.friction.forEach(f => delete f.phoneBox);
        put(step, 'captureOmitted', r.captureOmitted);
      }
      put(step, 'missed', r.ok ? undefined : whyMissed(r));
      if (step.action) put(step.action, 'box', r.actionBox);
      step.friction.forEach((f, i) => put(f, 'box', r.boxes?.[i]));
    };
    // The pictures of an earlier walk are gone, so nobody watching should be shown them.
    workflow.steps.forEach(step => { delete step.screenshot; delete step.missed; });
    const onStep = follow(undefined, keep);
    out.steps = await kept(walkSteps(dir, config, workflow.steps, folder, { cleanup: workflow.cleanup, ...options, styles, notes: out.desktopNotes, onStep }), keep);
  }
  if (screens.includes('phone')) tried.push('phone');
  // Phones that were turned off leave nothing behind, or their old recordings would count forever.
  if (screens.includes('phone')) {
    rmSync(join(root, 'phone'), { recursive: true, force: true });
    rmSync(join(root, 'phones'), { recursive: true, force: true });
    workflow.steps.forEach(step => { delete step.phone; delete step.otherPhones; });
  }
  if (phones.length) {
    out.otherPhones = [];
    for (const [i, device] of phones.entries()) {
      // The main phone keeps its old place, so researchers and earlier runs find it. Other phones sit beside it.
      const notes = {}, viewport = { width: device.width, height: device.height };
      const keep = r => {
        const step = workflow.steps.find(s => s.id === r.id);
        const shot = r.ok ? { device: device.id, screenshot: r.screenshot, url: r.url, ms: r.ms, ...(r.wide ? { wide: r.wide } : {}), ...(r.checked ? { checked: r.checked } : {}) } : { device: device.id, missed: whyMissed(r) };
        if (!i) {
          step.phone = shot;
          if (step.action) put(step.action, 'phoneBox', r.actionBox);
          step.friction.forEach((f, n) => put(f, 'phoneBox', r.boxes?.[n]));
        } else {
          const boxes = r.boxes?.some(Boolean) ? r.boxes.map(b => b ?? null) : undefined;
          (step.otherPhones ??= {})[device.id] = { ...shot, ...(r.actionBox ? { actionBox: r.actionBox } : {}), ...(boxes ? { boxes } : {}) };
        }
      };
      const results = await kept(walkSteps(dir, config, workflow.steps, i ? `${folder}/phones/${device.id}` : `${folder}/phone`, { cleanup: workflow.cleanup, ...options, ...(i ? {} : { styles }), phone: true, viewport, notes, onStep: follow(device.name, keep, first + i) }), keep);
      if (!i) Object.assign(out, { phone: results, phoneNotes: notes, phoneName: device.name });
      else out.otherPhones.push({ device, steps: results, notes });
    }
  }
  store();
  out.outcomes = {};
  if (out.steps) out.outcomes.desktop = outcomes(workflow.steps, out.steps);
  if (out.phone) out.outcomes.phone = outcomes(workflow.steps, out.phone);
  for (const o of out.otherPhones ?? []) o.outcomes = outcomes(workflow.steps, o.steps);
  return out;
}
