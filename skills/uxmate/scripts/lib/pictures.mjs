import { readFileSync } from 'node:fs';
import { openWeb } from './drivers/web.mjs';

// Opening the screens a crawl found once more, and comparing the pictures of them.

/** Opens pages again, on a phone or at desktop size. A page that no longer opens goes to `missed`, and the rest carry on. */
export async function reopen(dir, config, device, pages, visit, missed, onPage = () => {}) {
  const driver = await openWeb(dir, config, device ? { phone: true, viewport: { width: device.width, height: device.height } } : {});
  try {
    await driver.start();
    if (!driver.signedIn) for (const action of config.login ?? []) await driver.act(action);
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

/** Runs in a page. A step of 8 or less in a color is how a browser rounds the edge of a letter, and nobody can see it. */
const DIFFER = async files => {
  const read = async data => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, img.width, img.height);
  };
  const [a, b] = await Promise.all(files.map(read)), width = Math.max(a.width, b.width), height = Math.max(a.height, b.height);
  const p = a.data, q = b.data; let n = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (x >= a.width || x >= b.width || y >= a.height || y >= b.height) { n++; continue; }
    const i = (y * a.width + x) * 4, j = (y * b.width + x) * 4;
    if (Math.abs(p[i] - q[j]) > 8 || Math.abs(p[i + 1] - q[j + 1]) > 8 || Math.abs(p[i + 2] - q[j + 2]) > 8) n++;
  }
  return n / (width * height);
};
/** How much of a picture is different in another one, from 0 to 1. Where only one of them reaches, everything is. */
export async function differ(page, one, other) {
  const files = [one, other].map(f => readFileSync(f));
  return files[0].equals(files[1]) ? 0 : page.evaluate(DIFFER, files.map(f => f.toString('base64')));
}
