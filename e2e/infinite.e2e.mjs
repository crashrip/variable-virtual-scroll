// Browser checks for loading on demand ([loadMore], [hasMore], *loadingRow) in the demo's
// "Nachladen" view: a simulated server with pages of 100 rows, 2,000 rows in total.
//   npx ng serve demo --port 4321   (in a second terminal)
//   npm run e2e:infinite            (optional: E2E_URL, E2E_BROWSER=chrome|msedge|firefox, HEADED=1)
import { chromium, firefox } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';
const TOTAL = 2000;
const PAGE = 100;

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
}

async function state(page) {
  return page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    const top = vp.getBoundingClientRect().top + vp.clientTop;
    const head = vp.querySelector('thead th, .cards-head')?.getBoundingClientRect();
    const headBottom = head ? head.bottom - top : 0;
    const items = [...vp.querySelectorAll('[data-index]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { index: +el.dataset.index, top: r.top - top, bottom: r.bottom - top };
    });
    const first = items.find((i) => i.bottom > headBottom + 1) ?? null;
    const loadingRow = vp.querySelector('[data-test=loading-row]');
    const lr = loadingRow?.getBoundingClientRect();
    return {
      loaded: +(/^(\d+)/.exec(document.querySelector('[data-test=loaded]').textContent)?.[1] ?? -1),
      loadingRow: !!loadingRow,
      loadingRowVisible: !!lr && lr.top - top < vp.clientHeight && lr.bottom - top > 0,
      busy: vp.getAttribute('aria-busy'),
      first,
      last: items.at(-1) ?? null,
      scrollTop: vp.scrollTop,
      scrollHeight: vp.scrollHeight,
      clientHeight: vp.clientHeight,
    };
  });
}

const frames = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function toEnd(page) {
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = vp.scrollHeight;
  });
  await frames(page);
}

async function waitLoaded(page, count, timeout = 5000) {
  await page.waitForFunction(
    (count) => document.querySelector('[data-test=loaded]')?.textContent.startsWith(`${count} `),
    count,
    { timeout },
  );
  await frames(page);
  await page.waitForTimeout(100);
}

async function slowServer(page, display) {
  console.log(`\nSlow server (1500 ms), ${display}`);
  await page.selectOption('[data-test=delay]', '1500');
  await page.selectOption('[data-test=infinite-display]', display);
  await page.click('[data-test=reset-loaded]');
  await page.waitForTimeout(100);
  let s = await state(page);
  check('the empty list loads the first page right away', s.loaded === 0 && s.busy === 'true', `loaded ${s.loaded}, aria-busy ${s.busy}`);
  check('no loading row before the delay (300 ms)', !s.loadingRow);
  await page.waitForTimeout(500);
  s = await state(page);
  check('loading row after the delay', s.loadingRowVisible);
  await waitLoaded(page, PAGE);
  s = await state(page);
  check('first page shown, loading row gone', s.first?.index === 0 && !s.loadingRow && s.busy === null, `first ${s.first?.index}, busy ${s.busy}`);

  await toEnd(page);
  await page.waitForTimeout(100);
  s = await state(page);
  check('near the end: the next page is requested', s.busy === 'true', `aria-busy ${s.busy}`);
  // Scrolling on at the end while the request runs must not start a second one.
  for (let i = 0; i < 4; i++) {
    await page.mouse.move(700, 500);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(400);
  s = await state(page);
  check('loading row at the end of the list, visible', s.loadingRowVisible && s.last?.index === PAGE - 1, `last ${s.last?.index}`);
  const before = s.first;

  await waitLoaded(page, 2 * PAGE);
  s = await state(page);
  const same = s.first?.index === before.index && Math.abs(s.first.top - before.top) <= 1.5;
  check(
    'after loading, the position stays (no jump to the new end)',
    same,
    `${before.index}@${before.top.toFixed(1)} → ${s.first?.index}@${s.first?.top.toFixed(1)}`,
  );
  check('loading row gone, new rows rendered below', !s.loadingRow && s.last.index > PAGE - 1, `last ${s.last?.index}`);
  await page.waitForTimeout(1800);
  s = await state(page);
  check('exactly one page was loaded', s.loaded === 2 * PAGE, `${s.loaded} loaded`);
}

async function fastServer(page) {
  console.log('\nFast server (0 ms) up to the end of the data');
  await page.selectOption('[data-test=delay]', '0');
  await page.selectOption('[data-test=infinite-display]', 'table');
  await page.click('[data-test=reset-loaded]');
  await waitLoaded(page, PAGE);
  let flashed = false;
  for (let round = 0; round < 60; round++) {
    await toEnd(page);
    await page.waitForTimeout(60);
    const s = await state(page);
    flashed ||= s.loadingRow;
    if (s.loaded >= TOTAL) break;
  }
  await page.waitForTimeout(300);
  await toEnd(page);
  await page.waitForTimeout(300);
  let s = await state(page);
  check(`all ${TOTAL} rows loaded`, s.loaded === TOTAL, `${s.loaded}`);
  check('a fast server never shows the loading row', !flashed);
  check(
    'hasMore = false: no request, no loading row, last row at the bottom',
    s.busy === null &&
      !s.loadingRow &&
      s.last?.index === TOTAL - 1 &&
      s.last.bottom <= s.clientHeight + 1 &&
      s.scrollTop + s.clientHeight >= s.scrollHeight - 1,
    `busy ${s.busy}, last ${s.last?.index} bottom ${s.last?.bottom.toFixed(1)} / ${s.clientHeight}`,
  );
  await page.waitForTimeout(500);
  s = await state(page);
  check('stays at 2000', s.loaded === TOTAL);
}

async function searchWhileLoading(page) {
  console.log('\nSearch while more rows load');
  await page.selectOption('[data-test=delay]', '1500');
  await page.selectOption('[data-test=infinite-display]', 'table');
  await page.click('[data-test=reset-loaded]');
  await waitLoaded(page, PAGE);
  await page.mouse.click(700, 500);
  await page.keyboard.press('Control+f');
  await page.keyboard.type('Felix');
  await page.waitForTimeout(300);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const count = () => page.evaluate(() => document.querySelector('.dh-search-count')?.textContent.trim());
  const before = await count();
  await toEnd(page);
  // Measure once the loading row is there (it appears after 300 ms and extends the list).
  await page.waitForTimeout(600);
  const s0 = await state(page);
  await waitLoaded(page, 2 * PAGE);
  await page.waitForTimeout(300);
  const s1 = await state(page);
  const after = await count();
  check('new hits keep the selected match', /^4\b/.test(before) && after.startsWith('4 ') && after !== before, `${before} → ${after}`);
  check(
    '… and do not scroll',
    s1.first?.index === s0.first?.index && Math.abs(s1.first.top - s0.first.top) <= 1.5,
    `${s0.first?.index}@${s0.first?.top.toFixed(1)} → ${s1.first?.index}@${s1.first?.top.toFixed(1)}`,
  );
  await page.keyboard.press('Escape');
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
await page.waitForSelector('[data-test=view]');
await page.selectOption('[data-test=view]', 'infinite');
await page.waitForSelector('[data-test=loaded]');

try {
  await slowServer(page, 'table');
  await slowServer(page, 'cards');
  await searchWhileLoading(page);
  await fastServer(page);
} finally {
  console.log('');
  check('no console errors or warnings', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
