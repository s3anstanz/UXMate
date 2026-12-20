import { randomBytes } from 'node:crypto';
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

/** Why a step has no screenshot, for the person looking at the board. */
function whyMissed({ error }) {
  if (/^Refused /.test(error)) return 'Not performed. It could delete, buy, or sign out, and that is turned off for this run.';
  if (/^Not reached/.test(error)) return 'Not reached, because an earlier step was not performed.';
  return `Could not be performed. ${error}`;
}

function checkSafe(action, config) {
  const risky = isRiskyName(action.name) || (action.url && isRiskyLink(action.url));
  if (risky && !config.allowDestructive) throw new Error(`Refused "${action.name ?? action.url}": set allowDestructive in config.json to permit it`);
}

/**
 * "{unique}" in a value, name or address becomes a tag that is new for every walk, screen and path,
 * so records a walk creates can be told apart and found again to remove.
 */
export const UNIQUE = '{unique}';
const withTag = (action, tag) => Object.fromEntries(Object.entries(action).map(([k, v]) => [k, typeof v === 'string' ? v.replaceAll(UNIQUE, tag) : v]));
const usesTag = actions => actions.some(a => Object.values(a).some(v => typeof v === 'string' && v.includes(UNIQUE)));
export const newTag = phone => `uxm${randomBytes(3).toString('hex')}${phone ? 'p' : 'd'}`;

/**
 * Removes what one path created, in the same session. allowCleanup lets cleanup delete, and nothing
 * else, and only by clicking, after it has opened the record by clicking its tagged name. An address
 * with the tag in it proves nothing about which record it changes, so it gets no exception.
 */
async function cleanUp(driver, cleanup, config, tag) {
  if (!cleanup.some(a => a.type === 'click' && a.name?.includes(UNIQUE))) throw new Error(`Cleanup must first click the record by a name that includes ${UNIQUE}, so it cannot remove anything else`);
  let opened = false;
  for (const a of cleanup) {
    const ours = a.type === 'click' && (opened || a.name?.includes(UNIQUE));
    if (!(config.allowCleanup && ours)) checkSafe(a, config);
    await driver.act(withTag(a, tag));
    if (a.type === 'click' && a.name?.includes(UNIQUE)) opened = true;
  }
}

/**
 * Performs steps in the app. Each path starts in a clean session.
 * `options.open` supplies the driver; `options.viewport` sets the window size; `options.phone` uses a phone-size one.
 */
export async function walkSteps(dir, config, steps, shotFolder, { open = openWeb, phone = false, viewport = phone ? PHONE : { width: 1024, height: 700 }, cleanup = [], tag = newTag(phone), notes = {} } = {}) {
  const results = new Map(steps.map(s => [s.id, { id: s.id, ok: false, error: 'Not reached: an earlier step failed' }]));
  const paths = pathsThrough(steps);
  notes.tags = []; notes.cleanup = [];
  for (const [n, path] of paths.entries()) {
    const driver = await open(dir, config, { viewport, phone });
    const pathTag = paths.length > 1 ? `${tag}${n + 1}` : tag;
    const tagged = a => withTag(a, pathTag);
    if (usesTag(path.flatMap(s => [s.action, ...(s.phoneFirst ?? [])].filter(Boolean)))) notes.tags.push(pathTag);
    let current, made = false;
    try {
      const signIn = !path.some(s => /login|sign-?in/i.test(s.action?.url ?? ''));
      if (signIn) for (const a of config.login ?? []) await driver.act(a);
      if (!['goto', 'launch'].includes(path[0].action?.type)) await driver.start();
      for (current of path) {
        driver.logs();
        let ms = 0, box;
        for (const a of phone ? current.phoneFirst ?? [] : []) { checkSafe(a, config); await driver.act(tagged(a)); }
        if (current.action) { checkSafe(current.action, config); ({ ms, box } = await driver.act(tagged(current.action))); made ||= usesTag([current.action]); }
        if (results.get(current.id).ok) continue;
        const screenshot = `${shotFolder}/${current.id}.png`;
        mkdirSync(dirname(join(stateDir(dir), screenshot)), { recursive: true });
        await driver.screenshot(join(stateDir(dir), screenshot));
        const tree = await driver.tree(), size = await driver.size();
        const fields = tree.filter(c => ['textbox', 'combobox', 'checkbox', 'radio'].includes(c.role));
        results.set(current.id, {
          id: current.id, ok: true, screenshot, url: driver.location(), ms, actionBox: box, ...driver.logs(),
          fields: fields.length, required: fields.filter(c => c.required).length,
          boxes: await Promise.all(current.friction.map(f => f.at && boxOf(driver, tree, f.at, size, phone))), wide: phone ? await driver.wide?.() : undefined,
        });
      }
    } catch (e) {
      const failed = current ?? path[0];
      if (!results.get(failed.id).ok) results.set(failed.id, { id: failed.id, ok: false, error: e.message.split('\n')[0], url: driver.location() });
    }
    try {
      if (cleanup.length && !made) notes.cleanup.push({ tag: pathTag, ok: false, error: `Skipped: this path typed nothing with ${UNIQUE}, so it made nothing to remove` });
      else if (cleanup.length) {
        try { await cleanUp(driver, cleanup, config, pathTag); notes.cleanup.push({ tag: pathTag, ok: true }); }
        catch (e) { notes.cleanup.push({ tag: pathTag, ok: false, error: e.message.split('\n')[0] }); }
      }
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
    out.desktopNotes = {};
    out.steps = await walkSteps(dir, config, workflow.steps, folder, { cleanup: workflow.cleanup, ...options, notes: out.desktopNotes });
    for (const r of out.steps) {
      const step = workflow.steps.find(s => s.id === r.id);
      for (const key of ['screenshot', 'url', 'ms', 'fields', 'required']) put(step, key, r.ok ? r[key] : undefined);
      put(step, 'missed', r.ok ? undefined : whyMissed(r));
      if (step.action) put(step.action, 'box', r.actionBox);
      step.friction.forEach((f, i) => put(f, 'box', r.boxes?.[i]));
    }
  }
  if (screens.includes('phone') && config.phone !== false) {
    rmSync(join(root, 'phone'), { recursive: true, force: true });
    out.phoneNotes = {};
    out.phone = await walkSteps(dir, config, workflow.steps, `${folder}/phone`, { cleanup: workflow.cleanup, ...options, phone: true, notes: out.phoneNotes });
    for (const r of out.phone) {
      const step = workflow.steps.find(s => s.id === r.id);
      step.phone = r.ok ? { screenshot: r.screenshot, url: r.url, ms: r.ms, ...(r.wide ? { wide: r.wide } : {}) } : { missed: whyMissed(r) };
      if (step.action) put(step.action, 'phoneBox', r.actionBox);
      step.friction.forEach((f, i) => put(f, 'phoneBox', r.boxes?.[i]));
    }
  }
  writeState(dir, 'workflows', state);
  return out;
}
