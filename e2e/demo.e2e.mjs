// Browser checks for the demo app, run against a dev server:
//   npx ng serve demo --port 4321   (in a second terminal)
//   npm run e2e                     (optional: E2E_URL, E2E_BROWSER=chrome|msedge|firefox, HEADED=1)
//
// Uses the locally installed Chrome or Edge through playwright-core (no browser download).
import { chromium, firefox } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
}

/** Positions of the rendered rows relative to the viewport (row index from aria-rowindex). */
async function snapshot(page) {
  return page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    const r0 = vp.getBoundingClientRect();
    // Coordinates relative to the top of the viewport's content box (inside the border).
    const vr = { top: r0.top + vp.clientTop };
    // The header cells are sticky (not the <thead> box itself).
    const head = vp.querySelector('thead th').getBoundingClientRect();
    const headerRows = vp.querySelector('thead').rows.length;
    const rows = [...vp.querySelectorAll('tbody tr[aria-rowindex]')].map((tr) => {
      const r = tr.getBoundingClientRect();
      return {
        index: +tr.getAttribute('aria-rowindex') - headerRows - 1,
        top: r.top - vr.top,
        bottom: r.bottom - vr.top,
      };
    });
    return {
      rows,
      headTop: head.top - vr.top,
      headBottom: head.bottom - vr.top,
      scrollTop: vp.scrollTop,
      scrollHeight: vp.scrollHeight,
      clientHeight: vp.clientHeight,
    };
  });
}

/** Waits until scroll position and row positions are stable for a few frames. */
async function settle(page, minMs = 0) {
  await page.waitForTimeout(minMs);
  let last = '';
  for (let i = 0; i < 60; i++) {
    const s = JSON.stringify(await snapshot(page));
    if (s === last) return;
    last = s;
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  }
}

const rowAt = (snap, index) => snap.rows.find((r) => r.index === index);
/** First row whose bottom is below the header, i.e. the first visible one. */
const firstVisible = (snap) => snap.rows.find((r) => r.bottom > snap.headBottom + 1);

async function selectOption(page, test, value) {
  await page.selectOption(`[data-test="${test}"]`, value);
  await settle(page, 300);
}

async function wheelAnchoring(page, label, deltas) {
  let maxError = 0;
  let detail = '';
  for (const delta of deltas) {
    await page.mouse.move(700, 500);
    const before = await snapshot(page);
    const anchor = firstVisible(before);
    await page.mouse.wheel(0, delta);
    await settle(page, 120);
    const after = await snapshot(page);
    const moved = before.scrollTop !== after.scrollTop || delta === 0;
    const same = rowAt(after, anchor.index);
    if (!same) {
      // The anchor scrolled out of the rendered range: only possible for huge deltas.
      continue;
    }
    const expected = anchor.top - delta;
    const error = Math.abs(same.top - expected);
    if (moved && error > maxError) {
      maxError = error;
      detail = `row ${anchor.index}: expected y=${expected.toFixed(1)}, got ${same.top.toFixed(1)}`;
    }
  }
  check(
    `${label}: content moves exactly with the wheel (no jumps)`,
    maxError <= 2,
    maxError > 0 ? `max error ${maxError.toFixed(1)}px; ${detail}` : '',
  );
}

async function run(page, variant, size = 1_000_000) {
  await selectOption(page, 'variant', variant);
  await selectOption(page, 'size', String(size));
  const scaled = await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    return vp.scrollHeight >= 8_000_000;
  });
  console.log(
    `\nVariant: ${variant}, ${size.toLocaleString('en')} rows (${scaled ? 'compressed' : 'uncompressed'} scroll area)`,
  );
  const jumpIndex = Math.floor(size / 2);
  await page.evaluate(() => (document.querySelector('cdk-virtual-scroll-viewport').scrollTop = 0));
  await settle(page, 200);

  let snap = await snapshot(page);
  check(
    'renders rows from index 0',
    snap.rows[0]?.index === 0 && snap.rows.length > 5,
    `${snap.rows.length} rows rendered`,
  );
  check('header at the top', Math.abs(snap.headTop) < 1);
  check('first row directly under the header', Math.abs(snap.rows[0].top - snap.headBottom) < 2);
  const heights = new Set(snap.rows.map((r) => Math.round(r.bottom - r.top)));
  check('rows have different heights', heights.size > 1, `${heights.size} distinct heights`);

  await wheelAnchoring(page, 'scrolling down from the top', [200, 400, 120, 600, 300, 900, 250]);

  // Jump far away, then scroll up into rows that were never measured.
  await page.fill('[data-test="jump-input"]', String(jumpIndex));
  await page.click('[data-test="jump"]');
  await settle(page, 400);
  snap = await snapshot(page);
  let first = firstVisible(snap);
  check(
    `scrollToIndex(${jumpIndex}) shows that row at the top`,
    first?.index === jumpIndex && Math.abs(first.top - snap.headBottom) < 2,
    `first visible ${first?.index} at y=${first?.top.toFixed(1)}`,
  );
  check(
    'sticky header stays at the top',
    Math.abs(snap.headTop) < 1,
    `header y=${snap.headTop.toFixed(1)}`,
  );

  await wheelAnchoring(
    page,
    'scrolling up into unmeasured rows',
    [-300, -500, -200, -800, -400, -150, -600],
  );

  // Expand a visible row: rows above it must not move.
  await page.mouse.move(700, 500);
  snap = await snapshot(page);
  const target = snap.rows.find((r) => r.top > snap.headBottom + 80);
  const anchor = firstVisible(snap);
  await page.mouse.click(
    400,
    (await page.locator('cdk-virtual-scroll-viewport').boundingBox()).y + target.top + 5,
  );
  await settle(page, 200);
  const expanded = await snapshot(page);
  const anchorAfter = rowAt(expanded, anchor.index);
  const next = rowAt(expanded, target.index + 1);
  const nextBefore = rowAt(snap, target.index + 1);
  check(
    'expanding a row keeps the rows above in place',
    anchorAfter && Math.abs(anchorAfter.top - anchor.top) < 2,
    `moved ${anchorAfter ? (anchorAfter.top - anchor.top).toFixed(1) : '?'}px`,
  );
  check(
    'rows below an expanded row move down',
    next && nextBefore && next.top > nextBefore.top + 10,
    `moved ${next && nextBefore ? (next.top - nextBefore.top).toFixed(1) : '?'}px`,
  );
  await page.mouse.click(
    400,
    (await page.locator('cdk-virtual-scroll-viewport').boundingBox()).y + target.top + 5,
  );
  await settle(page, 200);

  // Scrollbar jump to the very end.
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = vp.scrollHeight;
  });
  await settle(page, 400);
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = vp.scrollHeight;
  });
  await settle(page, 400);
  snap = await snapshot(page);
  const last = rowAt(snap, size - 1);
  check(
    'last row reachable at the end',
    !!last && last.bottom <= snap.clientHeight + 2 && last.bottom > snap.clientHeight - 60,
    last ? `bottom ${last.bottom.toFixed(1)} / viewport ${snap.clientHeight}` : 'not rendered',
  );
  check(
    'no gap after the last row',
    !!last && Math.abs(snap.scrollHeight - snap.clientHeight - snap.scrollTop) < 2,
  );
}

async function huge(page) {
  console.log('\nVariant: template, 5,000,000 rows (compressed scroll area)');
  await selectOption(page, 'variant', 'template');
  await selectOption(page, 'size', '5000000');
  const ratio = await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    return vp.scrollHeight;
  });
  check(
    'physical height stays below the browser limits (Firefox sticky: ~8.95M)',
    ratio <= 8_000_000,
    `${(ratio / 1e6).toFixed(2)}M px`,
  );

  // Proportional jump with the scrollbar to the middle.
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = (vp.scrollHeight - vp.clientHeight) / 2;
  });
  await settle(page, 400);
  let snap = await snapshot(page);
  let first = firstVisible(snap);
  check(
    'scrollbar jump to the middle shows rows around 2.5M',
    first && Math.abs(first.index - 2_500_000) < 150_000,
    `first visible ${first?.index}`,
  );

  await wheelAnchoring(page, 'wheel 1:1 in compressed mode', [300, 300, -500, 800, -200]);

  await page.fill('[data-test="jump-input"]', '4321987');
  await page.click('[data-test="jump"]');
  await settle(page, 400);
  snap = await snapshot(page);
  first = firstVisible(snap);
  check(
    'sticky header visible deep in the list (Firefox loses it beyond ~8.95M px)',
    Math.abs(snap.headTop) < 1.5,
    `header y=${snap.headTop.toFixed(1)}`,
  );
  check(
    'scrollToIndex(4321987) in compressed mode',
    first?.index === 4321987 && Math.abs(first.top - snap.headBottom) < 2,
    `first visible ${first?.index} at y=${first?.top.toFixed(1)}`,
  );

  // After idle, the scrollbar is realigned without moving the content.
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, 400);
  await settle(page, 50);
  const beforeIdle = await snapshot(page);
  await page.waitForTimeout(400);
  await settle(page);
  const afterIdle = await snapshot(page);
  const a = firstVisible(beforeIdle);
  const b = rowAt(afterIdle, a.index);
  check(
    'drift correction does not move the content',
    b && Math.abs(b.top - a.top) < 2,
    b ? `moved ${(b.top - a.top).toFixed(1)}px` : 'row gone',
  );

  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => {
      const vp = document.querySelector('cdk-virtual-scroll-viewport');
      vp.scrollTop = vp.scrollHeight;
    });
    await settle(page, 400);
  }
  snap = await snapshot(page);
  const last = rowAt(snap, 4_999_999);
  check(
    'last of 5M rows reachable',
    !!last && last.bottom <= snap.clientHeight + 2 && last.bottom > snap.clientHeight - 60,
    last ? `bottom ${last.bottom.toFixed(1)}` : 'not rendered',
  );

  await page.evaluate(() => (document.querySelector('cdk-virtual-scroll-viewport').scrollTop = 0));
  await settle(page, 400);
  snap = await snapshot(page);
  check(
    'back at the top shows row 0',
    snap.rows[0]?.index === 0 && Math.abs(snap.rows[0].top - snap.headBottom) < 2,
  );
}

async function performance(page) {
  console.log('\nPerformance: 1,000,000 rows, 120 wheel steps');
  await selectOption(page, 'size', '1000000');
  await page.mouse.move(700, 500);
  const longTasks = await page.evaluate(async () => {
    const tasks = [];
    const po = new PerformanceObserver((list) =>
      tasks.push(...list.getEntries().map((e) => e.duration)),
    );
    // Firefox has no Long Tasks API: the check is skipped there (0 long tasks).
    if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      po.observe({ type: 'longtask', buffered: false });
    }
    window.__longTasks = tasks;
    return true;
  });
  const t0 = Date.now();
  for (let i = 0; i < 120; i++) {
    await page.mouse.wheel(0, 250);
    await page.waitForTimeout(16);
  }
  await settle(page, 200);
  const tasks = await page.evaluate(() => window.__longTasks);
  const worst = tasks.length ? Math.max(...tasks) : 0;
  check(
    'no long tasks (>100ms) while scrolling',
    worst < 100,
    `${tasks.length} long tasks, worst ${worst.toFixed(0)}ms, ${Date.now() - t0}ms total`,
  );
  void longTasks;
}

async function reverse(page) {
  console.log('\nSorting: reverse order + invalidateHeights()');
  await selectOption(page, 'variant', 'template');
  await selectOption(page, 'size', '1000000');
  await page.evaluate(() => (document.querySelector('cdk-virtual-scroll-viewport').scrollTop = 0));
  await settle(page, 300);
  await page.click('[data-test="reverse"]');
  await settle(page, 400);
  const name = await page.evaluate(() =>
    document.querySelector('tbody tr[aria-rowindex] td:nth-child(2)')?.textContent?.trim(),
  );
  const snap = await snapshot(page);
  check(
    'reversed data is rendered from the top',
    name?.endsWith('#999999') && snap.rows[0]?.index === 0,
    `first row: ${name}`,
  );
  check(
    'rows stay gapless after invalidation',
    snap.rows.every((r, k) => k === 0 || Math.abs(r.top - snap.rows[k - 1].bottom) < 2),
  );
  await page.click('[data-test="reverse"]');
  await settle(page, 300);
}

// E2E_BROWSER=firefox uses Playwright's Firefox build (npx playwright-core install firefox).
const browser =
  CHANNEL === 'firefox'
    ? await firefox.launch({ headless: !process.env.HEADED })
    : await chromium.launch({ channel: CHANNEL, headless: !process.env.HEADED });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on(
  'console',
  (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()),
);
await page.goto(URL);
await page.waitForSelector('tbody tr[aria-rowindex]');
await settle(page, 300);

try {
  for (const variant of ['template', 'component', 'contents']) {
    await run(page, variant);
  }
  await run(page, 'template', 100_000);
  await run(page, 'contents', 1_000);
  await huge(page);
  await reverse(page);
  await performance(page);
} finally {
  console.log('');
  check('no console errors or warnings', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
