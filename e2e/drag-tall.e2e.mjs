// Drags the scrollbar through filtered lists whose rows are between one line and several
// screens tall. Compares the position with the real heights of all rows: does the content move
// at an even speed, or does it race (e.g. towards the end) because the total height was
// estimated wrong? Run against a dev server:
//   npx ng serve demo --port 4321
//   node e2e/drag-tall.e2e.mjs       (E2E_URL, E2E_BROWSER=chrome|msedge)
import { chromium } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const STEPS = 100;
/**
 * Heights are unknown until rows are rendered, so some speeding up is unavoidable when tall rows
 * follow short ones. Before the estimate was updated during the drag, it was up to 800x.
 */
const MAX_SPEED = 8;
const browser = await chromium.launch({
  channel: process.env.E2E_BROWSER ?? 'chrome',
  // Playwright hides scrollbars in headless mode: there would be no thumb to drag.
  ignoreDefaultArgs: ['--hide-scrollbars'],
});

/** Number of words of a row, by row id. About 1.7 px of height per word. */
const KINDS = {
  // Any height, in random order.
  mixed: (id, r) => (r < 0.5 ? 4 : Math.floor(r * r * 2000)),
  // Short rows first, then mostly tall ones in a row.
  'tall at the end': (id, r, share) => (share < 0.4 || r < 0.15 ? 4 : 600 + Math.floor(r * 1100)),
  // Runs of tall rows between runs of short ones.
  runs: (id, r) => (Math.floor(id / 45) % 2 ? 500 + Math.floor(r * 1200) : 4),
  // Nearly all short, a few very tall ones.
  few: (id, r) => (r < 0.08 ? 1600 : 4),
};

async function run(kind, total) {
  const page = await browser.newPage({ viewport: { width: 926, height: 820 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = async () => {
    await page.goto(URL);
    await page.waitForSelector('tbody tr[aria-rowindex]');
    await page.evaluate(
      ([source, total]) => {
        const words = (0, eval)(`(${source})`);
        const app = (window.app = window.ng.getComponent(document.querySelector('app-root')));
        const proto = Object.getPrototypeOf(app.data());
        const at = proto.at;
        const cache = new Map();
        proto.at = function (i) {
          const row = at.call(this, i);
          if (!row) return row;
          if (!cache.has(row.id)) {
            const r = ((Math.imul(row.id + 1, 2654435761) >>> 0) % 1000) / 1000;
            cache.set(row.id, { ...row, text: 'lorem '.repeat(words(row.id, r, row.id / total)) });
          }
          return cache.get(row.id);
        };
        /** Every `keep`-th row stays, like a filter in an app. */
        window.setRows = (keep) => {
          const ids = Uint32Array.from({ length: Math.floor(total / keep) }, (_, i) => i * keep);
          app.scroller().expectReorder();
          app.order = () => ids;
          app.size.set(ids.length);
          window.ng.applyChanges(app);
          return ids.length;
        };
        window.frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      },
      [KINDS[kind].toString(), total],
    );
  };

  // Real heights of all rows that the filter keeps.
  await open();
  const real = await page.evaluate(async () => {
    const n = window.setRows(3);
    const h = new Array(n);
    for (let i = 0; i < n; i++) {
      if (h[i] !== undefined) continue;
      window.app.scroller().scrollToIndex(i);
      await window.frame();
      for (const tr of document.querySelectorAll('tbody tr[aria-rowindex]')) {
        h[tr.getAttribute('aria-rowindex') - 2] = tr.getBoundingClientRect().height;
      }
    }
    return h;
  });
  const offsets = [0];
  for (const h of real) offsets.push(offsets.at(-1) + h);

  // Fresh page: unfiltered list, scrolled a bit, then filtered and dragged.
  await open();
  await page.evaluate(async () => {
    window.setRows(1);
    await window.frame();
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    for (let i = 0; i < 12; i++) {
      vp.scrollTop += 500;
      await window.frame();
    }
    await new Promise((r) => setTimeout(r, 300));
    window.setRows(3);
    await new Promise((r) => setTimeout(r, 400));
  });
  const box = await page.locator('cdk-virtual-scroll-viewport').boundingBox();
  const x = box.x + box.width - 6;
  const read = async () => {
    const s = await page.evaluate(async () => {
      await window.frame();
      const vp = document.querySelector('cdk-virtual-scroll-viewport');
      const top = vp.querySelector('thead th').getBoundingClientRect().bottom;
      const bottom = vp.getBoundingClientRect().top + vp.clientTop + vp.clientHeight;
      let first = null;
      let covered = 0;
      for (const tr of vp.querySelectorAll('tbody tr[aria-rowindex]')) {
        const r = tr.getBoundingClientRect();
        covered += Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top));
        if (!first && r.bottom > top + 0.5) first = { index: tr.getAttribute('aria-rowindex') - 2, into: top - r.top };
      }
      return { first, blank: bottom - top - covered, visible: bottom - top, thumb: vp.scrollTop / (vp.scrollHeight - vp.clientHeight) };
    });
    const at = s.first ? offsets[s.first.index] + s.first.into : NaN;
    return { ...s, share: at / (offsets.at(-1) - s.visible) };
  };
  await page.mouse.move(x, box.y + 20);
  await page.mouse.down();
  let prev = await read();
  let speed = 0;
  let speedAt = 0;
  let offset = 0;
  let wrong = 0;
  let blank = 0;
  let end = 0;
  for (let i = 1; i <= 2 * STEPS; i++) {
    const k = i <= STEPS ? i : 2 * STEPS - i;
    await page.mouse.move(x, box.y + 20 + (box.height * k) / STEPS);
    const now = await read();
    const dThumb = now.thumb - prev.thumb;
    const d = now.share - prev.share;
    if (now.blank > 2) blank++;
    if (Math.abs(dThumb) > 1e-6) {
      // 1 = the content moves exactly as fast as the thumb.
      if (Math.abs(d / dThumb) > speed) {
        speed = Math.abs(d / dThumb);
        speedAt = now.thumb;
      }
      if (d * dThumb < 0 && Math.abs(d) * offsets.at(-1) > 3) wrong++;
    }
    offset = Math.max(offset, Math.abs(now.share - now.thumb));
    if (i === STEPS) end = now.share;
    prev = now;
  }
  await page.mouse.up();
  await page.close();
  const ok = speed < MAX_SPEED && wrong === 0 && blank === 0 && Math.abs(end - 1) < 0.002 && Math.abs(prev.share) < 0.002 && !errors.length;
  return {
    ok,
    text:
      `${kind}, ${real.length} rows (${Math.min(...real).toFixed(0)}-${Math.max(...real).toFixed(0)}px, total ${offsets.at(-1).toFixed(0)}px): ` +
      `top speed ${speed.toFixed(1)}x at ${(speedAt * 100).toFixed(0)}% · off by at most ${(offset * 100).toFixed(0)}% · ` +
      `wrong direction ${wrong}x · frames with gaps ${blank} · end ${(end * 100).toFixed(1)}%, back at ${(prev.share * 100).toFixed(1)}%` +
      (ok ? '' : '  ✘') + (errors.length ? ` · ${errors[0]}` : ''),
  };
}

let failed = false;
for (const total of [150, 900]) {
  const results = await Promise.all(Object.keys(KINDS).map((kind) => run(kind, total)));
  for (const r of results) {
    console.log(r.text);
    failed ||= !r.ok;
  }
}
await browser.close();
process.exit(failed ? 1 : 0);
