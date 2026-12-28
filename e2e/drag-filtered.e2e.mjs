// Drags the scrollbar thumb through a short (filtered) list with very different row heights:
// does the content move smoothly, or does it jump when newly measured rows change the total
// height? Run against a dev server:
//   npx ng serve demo --port 4321
//   node e2e/drag-filtered.e2e.mjs   (E2E_URL, E2E_BROWSER=chrome|msedge, HEADED=1)
import { chromium } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const browser = await chromium.launch({
  channel: process.env.E2E_BROWSER ?? 'chrome',
  headless: !process.env.HEADED,
  // Playwright hides scrollbars in headless mode: there would be no thumb to drag.
  ignoreDefaultArgs: ['--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: 926, height: 820 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForSelector('tbody tr[aria-rowindex]');

const STEPS = 100;
let failed = false;

/**
 * Shows only some of the `total` rows, like a filter in an app: every `keep`-th row stays, the
 * others are removed in between (`keep` 1: no filter). The `first` rows stay as well. Dev mode only: ng.getComponent.
 */
const setRows = (total, keep, first = 0) =>
  page.evaluate(
    ([total, keep, first]) => {
      const app = window.ng.getComponent(document.querySelector('app-root'));
      const ids = [];
      // Skips the huge row 997: measured one step before the end, the remaining distance would
      // have to fit into that step.
      for (let id = 0; id < total; id++) if ((id < first || id % keep === keep - 1) && (id === 0 || id % 997 !== 0)) ids.push(id);
      app.scroller().expectReorder();
      app.order = () => Uint32Array.from(ids);
      app.size.set(ids.length);
      window.ng.applyChanges(app);
      return ids.length;
    },
    [total, keep, first],
  );

/** Drags down and back up; per step: how far did the rows move on the screen? */
async function run(label, total, keep, { scrolled = false, unfilter = false, first = 0 } = {}) {
  await setRows(total, 1);
  await page.waitForTimeout(300);
  if (scrolled) {
    await page.evaluate(() => {
      const vp = document.querySelector('cdk-virtual-scroll-viewport');
      vp.scrollTop = vp.scrollHeight / 2;
    });
    await page.waitForTimeout(300);
  }
  let rows = await setRows(total, keep, first);
  if (unfilter) {
    await page.waitForTimeout(300);
    rows = await setRows(total, 1);
  }
  await page.waitForTimeout(500);
  // Do the stored heights belong to the rows that are shown now?
  const stale = await page.evaluate(() => {
    const h = window.ng.getComponent(document.querySelector('app-root')).scroller().strategy.heights;
    return [...document.querySelectorAll('tbody tr[aria-rowindex]')].filter((tr, i) => {
      const known = h.getMeasured(i);
      return known === undefined || Math.abs(known - tr.getBoundingClientRect().height) > 1.5;
    }).length;
  });
  const measured = await page.evaluate(
    () => window.ng.getComponent(document.querySelector('app-root')).scroller().getMetrics().measuredCount,
  );
  const box = await page.locator('cdk-virtual-scroll-viewport').boundingBox();
  const x = box.x + box.width - 6;
  const read = () =>
    page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const vp = document.querySelector('cdk-virtual-scroll-viewport');
      const m = window.ng.getComponent(document.querySelector('app-root')).scroller().getMetrics();
      const tops = {};
      for (const tr of vp.querySelectorAll('tbody tr[aria-rowindex]')) {
        tops[tr.getAttribute('aria-rowindex')] = tr.getBoundingClientRect().top;
      }
      return { tops, logical: m.logicalScrollOffset, size: m.logicalSize, scrollTop: vp.scrollTop, scrollHeight: vp.scrollHeight, client: vp.clientHeight };
    });
  const travel = box.height; // beyond the end of the track, so even a small thumb reaches it
  const moves = [];
  const thumb = [];
  const heights = new Set();
  let prev = await read();
  await page.mouse.move(x, box.y + 22);
  await page.mouse.down();
  for (let i = 1; i <= 2 * STEPS; i++) {
    const k = i <= STEPS ? i : 2 * STEPS - i;
    await page.mouse.move(x, box.y + 22 + (travel * k) / STEPS);
    const now = await read();
    thumb.push(Math.abs(now.scrollTop - prev.scrollTop));
    const common = Object.keys(now.tops).find((r) => r in prev.tops);
    moves.push(common ? prev.tops[common] - now.tops[common] : Infinity);
    if (i > 1) heights.add(now.scrollHeight);
    prev = now;
    if (i === STEPS) moves.end = now;
  }
  await page.mouse.up();
  await page.waitForTimeout(400);
  const after = await read();
  const fair = after.size / STEPS;
  const worst = Math.max(...moves.map(Math.abs));
  const at = moves.findIndex((d) => Math.abs(d) === worst);
  // The content may move faster than the thumb (the scroll height is held fixed, the real one is
  // measured on the way), but not by a multiple.
  const factor = Math.max(...moves.map((d, i) => (thumb[i] > 2 ? Math.abs(d) / thumb[i] : 0)));
  const back = moves.filter((d, i) => (i < STEPS ? d < -2 : d > 2)).length;
  const atEnd = Math.abs(moves.end.logical - (moves.end.size - moves.end.client)) < 2;
  const ok =
    factor < 2 && back === 0 && measured > 0 && stale === 0 && heights.size === 1 && atEnd && after.logical < 1;
  failed ||= !ok;
  console.log(
    `${label}, ${rows} rows: total ${after.size.toFixed(0)}px, fair step ~${fair.toFixed(0)}px · worst step ${worst.toFixed(0)}px (#${at + 1}, thumb moved ${thumb[at].toFixed(0)}px) · at most ${factor.toFixed(1)}x the thumb · ` +
      `wrong direction ${back}x · measured after filter ${measured}, wrong heights ${stale} · scroll height changes ${heights.size - 1} · reached end: ${atEnd} · after drag back up at ${after.logical.toFixed(0)}px` + (ok ? '' : '  ✘'),
  );
}
await run('filter', 120, 3);
await run('filter', 600, 3);
await run('filter', 3000, 3);
await run('filter while scrolled down', 600, 3, { scrolled: true });
await run('filter while scrolled down', 5000, 60, { scrolled: true });
await run('filter that keeps the first rows', 200, 5, { first: 30 });
await run('filter removed again', 200, 4, { scrolled: true, unfilter: true });
await browser.close();
if (errors.length) console.log('Console:', errors.slice(0, 3).join(' | '));
process.exit(failed || errors.length ? 1 : 0);
