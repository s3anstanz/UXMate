import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { hardToRead } from './design.mjs';
import { writtenFor } from './designing.mjs';
import { launchBrowser, phonesFor } from './drivers/web.mjs';
import { DRAWN } from './ideas.mjs';
import { differ, reopen } from './pictures.mjs';
import { normalise } from './shape.mjs';
import { readState, stateDir, writeState } from './state.mjs';
import { readStyles } from './styles.mjs';
import { useData } from './using.mjs';

// Drawing ideas for a better look. The agent writes each one as CSS, and it goes on top of the running app only for its pictures.
// No code changes until the person takes an idea, together with using the design system on their screens.

const FOLDER = 'shots/_ideas', MOST = 5; // no workflow id can begin with _
/** The yes that the ideas are for. None are drawn once the screens are changing, since the pictures would show that too. */
function ideasFor(dir) {
  const answer = writtenFor(dir), use = useData(dir);
  if (!answer) throw new Error('Ideas come after the person said yes to a design system. "uxmate review" says when.');
  if (answer.state === 'done' && use && use.state !== 'back') throw new Error('The person already said yes to using the design system on their screens, so ideas come too late. "uxmate review" says what is next.');
  return answer;
}

/** Draws every idea on its own, on each screen, with a desktop window and a phone. The pictures of every screen it changes stay, for the agent to look at. */
export async function drawIdeas(dir) {
  const answer = ideasFor(dir), { ideas } = readState(dir, 'design-ideas'), config = readState(dir, 'config'), root = f => join(stateDir(dir), f);
  if (!ideas.length) { for (const f of [`${DRAWN}.json`, FOLDER]) rmSync(root(f), { recursive: true, force: true }); return { ideas, all: 0, missed: [] }; }
  const pages = [...new Map(readState(dir, 'exploration').pages.map(p => [p.url, p])).values()], own = i => pages.find(p => normalise(p.url, config.baseUrl) === normalise(i.screen, config.baseUrl));
  const twice = ideas.filter((i, n) => ideas.findIndex(o => o.id === i.id) !== n);
  const wrong = [...twice.map(i => `Two ideas have the id "${i.id}".`), ...ideas.length > MOST ? [`There are ${ideas.length} ideas. Keep the best ${MOST}.`] : [], ...ideas.filter(i => !own(i)).map(i => `"${i.title}": the crawl opened no screen ${i.screen}.`)];
  if (wrong.length) throw new Error(`design-ideas.json needs work:\n- ${wrong.join('\n- ')}`);
  const [device] = phonesFor(config), folder = `${FOLDER}/${Date.now()}`, shots = [], missed = [], hard = [];
  try {
    for (const [on, size] of [['desktop'], ...device ? [['phone', device]] : []]) {
      mkdirSync(root(join(folder, on)), { recursive: true });
      const miss = (url, why) => missed.push({ url, on, why });
      await reopen(dir, config, size, pages, async (driver, page, n) => {
        if (driver.status() >= 500 || normalise(driver.location(), config.baseUrl) !== normalise(page.url, config.baseUrl)) return miss(page.url, 'it did not open as before');
        const draw = async name => { const file = `${folder}/${on}/${n}-${name}.png`; await driver.screenshot(root(file), { whole: true }); return file; };
        const unread = async () => (await readStyles(driver, page.url, on)).components.flatMap(c => hardToRead({ components: [c] }).map(h => ({ ...h, n: c.n }))), worse = (list, h) => list.filter(o => o.kind === h.kind && o.code === h.code && o.has <= h.has).reduce((n, o) => n + o.n, 0), after = {};
        // The first picture only waits until the page has settled. From then on nothing but an idea can change it.
        await draw('before'); await driver.freeze(true);
        try {
          const before = await draw('before'), was = await unread();
          for (const i of ideas) {
            await driver.restyle(i.css); after[i.id] = await draw(`idea-${i.id}`);
            // What was as hard to read before is a problem of the app, and not of the idea.
            const now = await unread(); for (const h of now.filter(h => worse(now, h) > worse(was, h))) hard.push(`"${i.title}" on ${page.url}: ${h.kind} text ${h.text} on ${h.fill} has a contrast of ${h.has}, and needs ${h.needs}`);
          }
          shots.push({ page, on, before, after });
        } finally { await driver.freeze(false); }
        // Two screens can be one document. The next one must start without this idea, and with the timers that stopping its scripts ended.
        if (n < pages.length - 1) await driver.leave();
      }, ({ url }, e) => miss(url, e.message));
    }
    const browser = await launchBrowser(dir), tab = await browser.newPage();
    try { for (const s of shots) { s.changed = {}; for (const [id, f] of Object.entries(s.after)) if (!(s.changed[id] = await differ(tab, root(s.before), root(f)))) { rmSync(root(f)); delete s.after[id]; } } } finally { await browser.close(); }
    const drawn = ideas.map(({ id, title, why, css }, n) => {
      const page = own(ideas[n]), sizes = shots.filter(s => s.page === page), by = pick => Object.fromEntries(sizes.map(s => [s.on, pick(s)]));
      return { id, title, why, css, url: page.url, before: by(s => s.before), after: Object.fromEntries(sizes.flatMap(s => s.after[id] ? [[s.on, s.after[id]]] : [])), changed: by(s => s.changed[id]), screens: shots.filter(s => s.on === 'desktop' && s.changed[id]).length };
    });
    const lost = drawn.filter(i => !i.before.desktop), same = drawn.filter(i => i.before.desktop && !i.changed.desktop && !i.changed.phone);
    const bad = [...lost.map(i => `"${i.title}": ${i.url} did not open (${missed.find(m => m.url === i.url)?.why}).`), ...same.map(i => `"${i.title}" changes nothing on ${i.url}. Check its CSS against the app's own.`), ...new Set(hard)];
    if (bad.length) throw new Error(`These ideas cannot be shown yet:\n- ${bad.join('\n- ')}`);
    if (ideasFor(dir).sentAt !== answer.sentAt) throw new Error('The person sent something else in the meantime. Run "uxmate review".');
    const all = shots.filter(s => s.on === 'desktop').length; writeState(dir, DRAWN, { of: answer.sentAt, at: new Date().toISOString(), screens: all, ideas: drawn });
    for (const f of readdirSync(root(FOLDER))) if (join(FOLDER, f) !== join(folder)) rmSync(root(join(FOLDER, f)), { recursive: true, force: true });
    return { ideas: drawn, all, folder, files: pages.map((p, n) => `${n}: ${p.url}`), missed: missed.map(m => `${m.url} on ${m.on === 'phone' ? 'a phone' : 'a desktop'}: ${m.why}`) };
  } catch (e) { rmSync(root(folder), { recursive: true, force: true }); throw e; }
}
