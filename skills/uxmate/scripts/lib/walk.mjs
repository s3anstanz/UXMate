import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openWeb, PHONE } from './drivers/web.mjs';
import { readState, stateDir, writeState } from './state.mjs';
import { isRiskyLink, isRiskyName } from './safety.mjs';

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
  const frame = tree.find(c => c.name === at.name && (!at.role || c.role === at.role))?.frame ?? await driver.where?.(at);
  if (!frame) return undefined;
  let [x, y, w, h] = frame;
  if (phone) {
    const right = Math.min(width, x + w), low = Math.min(height, y + h);
    x = Math.max(0, x); y = Math.max(0, y); w = right - x; h = low - y;
    if (w < 8 || h < 8) return undefined;
  }
  return x >= 0 && y >= 0 && x + w <= width && y + h <= height ? [x / width, y / height, w / width, h / height] : undefined;
}

/** An expected outcome in plain words, such as: "Task saved" shows. */
export function expectation({ role, name, url, absent }) {
  if (url !== undefined) return `the address ${absent ? 'no longer starts' : 'starts'} with ${url}`;
  const what = role && role !== 'text' ? `the ${role} "${name}"` : `"${name}"`;
  return `${what} ${absent ? 'is gone' : 'shows'}`;
}

/** How the expected outcomes of a walk turned out: how many steps had them, and which ones failed. */
export function outcomes(steps, results) {
  const failed = [];
  let total = 0;
  for (const r of results) {
    const step = steps.find(s => s.id === r.id), expect = step?.expect ?? [];
    total += expect.length;
    if (!r.ok) { if (expect.length) failed.push(...expect.map(e => ({ step: r.id, expect: expectation(e), saw: 'Not checked, because the step was not performed' }))); continue; }
    (r.checked ?? []).forEach((c, i) => { if (!c.passed) failed.push({ step: r.id, expect: expectation(expect[i]), saw: c.saw }); });
  }
  return { total, passed: total - failed.length, failed };
}

/** Why a step has no screenshot, for the person looking at the board. */
function whyMissed({ error }) {
  if (/^Refused /.test(error)) return 'Not performed. It could delete, buy, or sign out, and that is turned off for this run.';
  if (/^Not reached/.test(error)) return 'Not reached, because an earlier step was not performed.';
  return `Could not be performed. ${error}`;
}

function checkSafe(action, config) {
  if (action.type === 'wait') return; // waiting only looks
  const risky = isRiskyName(action.name) || (action.url && isRiskyLink(action.url));
  if (risky && !config.allowDestructive) throw new Error(`Refused "${action.name ?? action.url}": set allowDestructive in config.json to permit it`);
}

/**
 * Performs steps in the app. Each path starts in a clean session.
 * `options.open` supplies the driver; `options.viewport` sets the window size; `options.phone` uses a phone-size one.
 */
export async function walkSteps(dir, config, steps, shotFolder, { open = openWeb, phone = false, viewport = phone ? PHONE : { width: 1024, height: 700 } } = {}) {
  const results = new Map(steps.map(s => [s.id, { id: s.id, ok: false, error: 'Not reached: an earlier step failed' }]));
  for (const path of pathsThrough(steps)) {
    const driver = await open(dir, config, { viewport, phone });
    let current;
    try {
      const signIn = !path.some(s => /login|sign-?in/i.test(s.action?.url ?? ''));
      if (signIn) for (const a of config.login ?? []) await driver.act(a);
      if (!['goto', 'launch'].includes(path[0].action?.type)) await driver.start();
      for (current of path) {
        driver.logs();
        let ms = 0, box;
        for (const a of phone ? current.phoneFirst ?? [] : []) { checkSafe(a, config); await driver.act(a); }
        if (current.action) { checkSafe(current.action, config); ({ ms, box } = await driver.act(current.action)); }
        if (results.get(current.id).ok) continue;
        const checked = [];
        for (const expect of current.expect ?? []) {
          checked.push(driver.check ? await driver.check(expect) : { passed: false, saw: 'This kind of app cannot be checked yet' });
        }
        const screenshot = `${shotFolder}/${current.id}.png`;
        mkdirSync(dirname(join(stateDir(dir), screenshot)), { recursive: true });
        await driver.screenshot(join(stateDir(dir), screenshot));
        const tree = await driver.tree(), size = await driver.size();
        const fields = tree.filter(c => ['textbox', 'combobox', 'checkbox', 'radio'].includes(c.role));
        results.set(current.id, {
          id: current.id, ok: true, screenshot, url: driver.location(), ms, actionBox: box, ...driver.logs(), ...(checked.length ? { checked } : {}),
          fields: fields.length, required: fields.filter(c => c.required).length,
          boxes: await Promise.all(current.friction.map(f => f.at && boxOf(driver, tree, f.at, size, phone))), wide: phone ? await driver.wide?.() : undefined,
        });
      }
    } catch (e) {
      const failed = current ?? path[0];
      if (!results.get(failed.id).ok) results.set(failed.id, { id: failed.id, ok: false, error: e.message.split('\n')[0], url: driver.location() });
    } finally { await driver.close(); }
  }
  return [...results.values()];
}

const put = (o, key, value) => { if (value === undefined || value === null) delete o[key]; else o[key] = value; };

/** Records a workflow on a desktop and on a phone. `options.screens` can ask for just one of them. */
export async function walk(dir, workflowId, { screens = ['desktop', 'phone'], ...options } = {}) {
  const config = readState(dir, 'config'), out = {};
  const state = readState(dir, 'workflows');
  const workflow = state.workflows.find(w => w.id === workflowId);
  if (!workflow) throw new Error(`No workflow "${workflowId}". Available: ${state.workflows.map(w => w.id).join(', ')}`);
  const folder = `shots/${workflowId}`, root = join(stateDir(dir), folder);
  if (screens.includes('desktop')) {
    if (existsSync(root)) for (const f of readdirSync(root)) if (f !== 'phone') rmSync(join(root, f), { recursive: true, force: true });
    out.steps = await walkSteps(dir, config, workflow.steps, folder, options);
    for (const r of out.steps) {
      const step = workflow.steps.find(s => s.id === r.id);
      for (const key of ['screenshot', 'url', 'ms', 'fields', 'required', 'checked']) put(step, key, r.ok ? r[key] : undefined);
      put(step, 'missed', r.ok ? undefined : whyMissed(r));
      if (step.action) put(step.action, 'box', r.actionBox);
      step.friction.forEach((f, i) => put(f, 'box', r.boxes?.[i]));
    }
  }
  if (screens.includes('phone') && config.phone !== false) {
    rmSync(join(root, 'phone'), { recursive: true, force: true });
    out.phone = await walkSteps(dir, config, workflow.steps, `${folder}/phone`, { ...options, phone: true });
    for (const r of out.phone) {
      const step = workflow.steps.find(s => s.id === r.id);
      step.phone = r.ok ? { screenshot: r.screenshot, url: r.url, ms: r.ms, ...(r.wide ? { wide: r.wide } : {}), ...(r.checked ? { checked: r.checked } : {}) } : { missed: whyMissed(r) };
      if (step.action) put(step.action, 'phoneBox', r.actionBox);
      step.friction.forEach((f, i) => put(f, 'phoneBox', r.boxes?.[i]));
    }
  }
  writeState(dir, 'workflows', state);
  out.outcomes = {};
  if (out.steps) out.outcomes.desktop = outcomes(workflow.steps, out.steps);
  if (out.phone) out.outcomes.phone = outcomes(workflow.steps, out.phone);
  return out;
}
