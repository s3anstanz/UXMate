import { logIn } from './safety.mjs';
import { readFileSync } from 'node:fs';
import { openWeb } from './drivers/web.mjs';

// Opening the screens a crawl found once more, and comparing the pictures of them.

/** Opens pages again, on a phone or at desktop size. A page that no longer opens goes to `missed`, and the rest carry on. */
export async function reopen(dir, config, device, pages, visit, missed, onPage = () => {}) {
  const driver = await openWeb(dir, config, device ? { phone: true, viewport: { width: device.width, height: device.height } } : {});
  try {
    await driver.start();
    if (!driver.signedIn) await logIn(config, a => driver.act(a));
    await driver.stayed();
    for (const [n, p] of pages.entries()) {
      onPage(n);
      try { await driver.goto(p.url); } catch (e) {
        if (!e.walled) await driver.stayed(p.url);
        missed(p, e); continue;
      }
      await visit(driver, p, n);
    }
    // Phones often hide the workspace, and asking the first page after every screen is slow, so it is asked once at the end.
    await driver.stayed(`opening the pages on ${device?.name ?? 'a desktop'}`);
  } finally { await driver.close(); }
}

/** Runs in a page. It says how much is different, and which colors became which, each as part of the picture. A step of 8 or less in a color is how a browser rounds the edge of a letter, and nobody can see it. */
const DIFFER = async files => {
  const read = async data => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, img.width, img.height);
  };
  const [a, b] = await Promise.all(files.map(read)), width = Math.max(a.width, b.width), height = Math.max(a.height, b.height);
  const p = a.data, q = b.data, ways = {}, all = width * height; let n = 0; const count = way => { n++; ways[way] = (ways[way] ?? 0) + 1; };
  // Nearly the same color counts as the same one.
  const rough = (d, i) => [d[i], d[i + 1], d[i + 2]].map(c => c >> 4).join();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (x >= a.width || x >= b.width || y >= a.height || y >= b.height) { count('size'); continue; }
    const i = (y * a.width + x) * 4, j = (y * b.width + x) * 4;
    if (Math.abs(p[i] - q[j]) > 8 || Math.abs(p[i + 1] - q[j + 1]) > 8 || Math.abs(p[i + 2] - q[j + 2]) > 8) count(`${rough(p, i)}>${rough(q, j)}`);
  }
  // The edges of letters give many tiny ones, which say nothing.
  return { changed: n / all, ways: Object.fromEntries(Object.entries(ways).filter(([, c]) => c / all > .0002).map(([k, c]) => [k, c / all])) };
};
/** How much of a picture is different in another one, from 0 to 1. Where only one of them reaches, everything is. */
export const differ = async (page, one, other) => (await compare(page, one, other)).changed;
/** The same, with the ways in which it is different. */
export async function compare(page, one, other) {
  const files = [one, other].map(f => readFileSync(f));
  return files[0].equals(files[1]) ? { changed: 0, ways: {} } : page.evaluate(DIFFER, files.map(f => f.toString('base64')));
}
/**
 * How much of each picture changed, without what most of them share, such as a new background on every screen. `all` has the unchanged ones too.
 * A change that takes up far more of one picture than usual still counts there, because then something broke on that screen.
 */
export function standOut(all) {
  const usual = way => all.map(([, d]) => d.ways[way] ?? 0).sort((a, b) => a - b)[Math.floor((all.length - 1) / 2)], shared = all.length > 2 ? new Map([...new Set(all.flatMap(([, d]) => Object.keys(d.ways)))].map(way => [way, usual(way) * 3])) : new Map();
  // Rounded, so that nothing left is exactly 0.
  return all.map(([key, d]) => [key, Math.max(0, Number(Object.entries(d.ways).reduce((left, [way, part]) => left - Math.min(part, shared.get(way) ?? 0), d.changed).toFixed(6)))]);
}
