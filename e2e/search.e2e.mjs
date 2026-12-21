// Browser checks for the search ([scrollSearch] + <scroll-search-bar>): shortcut, highlighting,
// jumping between hits, and several hits inside one entry that is taller than the viewport.
//   npx ng serve demo --port 4321   (in a second terminal)
//   npm run e2e:search              (optional: E2E_URL, E2E_BROWSER=chrome|msedge|firefox, HEADED=1)
import { chromium, firefox } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';
/** Every 997th demo row has a very long text (see HUGE_EVERY in projects/demo/src/app/data.ts). */
const HUGE = 997;

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
}

/** Search state as the user sees it: counter, highlights, and where the current hit is. */
async function state(page) {
  return page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    const vr = vp.getBoundingClientRect();
    const top = vr.top + vp.clientTop;
    const head = vp.querySelector('thead th, .cards-head')?.getBoundingClientRect();
    const supported = typeof CSS !== 'undefined' && 'highlights' in CSS;
    const all = supported ? CSS.highlights.get('dh-search') : null;
    const current = supported ? CSS.highlights.get('dh-search-current') : null;
    let hit = null;
    if (current && current.size === 1) {
      const range = [...current][0];
      const rect = range.getBoundingClientRect();
      const el = range.startContainer.parentElement;
      hit = {
        index: +(el.closest('[data-index]')?.dataset.index ?? -1),
        text: range.toString(),
        top: rect.top - top,
        bottom: rect.bottom - top,
      };
    }
    return {
      supported,
      count: document.querySelector('.dh-search-count')?.textContent.trim() ?? '',
      highlights: all?.size ?? 0,
      currentSize: current?.size ?? 0,
      hit,
      headBottom: head ? head.bottom - top : 0,
      clientHeight: vp.clientHeight,
      scrollTop: vp.scrollTop,
      focused: document.activeElement?.classList.contains('dh-search-input') ?? false,
      open: !!document.querySelector('.dh-search-input'),
    };
  });
}

async function settle(page, ms = 200) {
  await page.waitForTimeout(ms);
  let last = '';
  for (let i = 0; i < 60; i++) {
    const s = JSON.stringify(await state(page));
    if (s === last) return;
    last = s;
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  }
}

/** Waits for the app's debounced search over all rows to finish. */
async function searched(page) {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector('[data-test=search-progress]'), null, {
    timeout: 30_000,
  });
  await settle(page, 200);
}

const visible = (s) =>
  s.hit !== null && s.hit.top >= s.headBottom - 0.5 && s.hit.bottom <= s.clientHeight + 0.5;
const counter = (s) => {
  // "3 / 57" (English labels) or "3 von 57" (German labels in the demo).
  const m = /^([\d.,]+)\s*(?:\/|von|of)\s*([\d.,]+)$/.exec(s.count);
  return m ? { position: +m[1].replace(/\D/g, ''), total: +m[2].replace(/\D/g, '') } : null;
};

async function jump(page, index) {
  await page.fill('[data-test=jump-input]', String(index));
  await page.click('[data-test=jump]');
  await settle(page, 300);
}

async function basics(page) {
  console.log('\nShortcut, counter, highlighting');
  await page.mouse.click(700, 500);
  await page.keyboard.press('Control+f');
  await settle(page);
  let s = await state(page);
  check('Ctrl+F focuses the search bar', s.open && s.focused);

  await page.keyboard.type('consequat');
  await searched(page);
  s = await state(page);
  const c = counter(s);
  check('counter shows "1 / n"', c?.position === 1 && c.total > 10, s.count);
  if (s.supported) {
    check('all visible hits are highlighted', s.highlights >= 2, `${s.highlights} ranges`);
    check('exactly one current hit', s.currentSize === 1);
  } else {
    console.log('  – no CSS Custom Highlight API in this browser: highlight checks skipped');
  }
  check('the current hit is visible', !s.supported || visible(s), JSON.stringify(s.hit));
  const first = s.hit;

  await page.keyboard.press('Enter');
  await settle(page);
  s = await state(page);
  check('Enter goes to the next hit', counter(s)?.position === 2, s.count);
  check('… which is visible', !s.supported || visible(s), JSON.stringify(s.hit));

  await page.keyboard.press('Shift+Enter');
  await settle(page);
  s = await state(page);
  check('Shift+Enter goes back', counter(s)?.position === 1, s.count);
  check(
    '… to the same hit',
    !s.supported || (s.hit?.index === first?.index && Math.abs(s.hit.top - first.top) < 2),
  );

  // A hit far away: wrap around backwards to the last hit.
  await page.keyboard.press('Shift+Enter');
  await settle(page, 400);
  s = await state(page);
  check('Shift+Enter on the first hit wraps to the last', counter(s)?.position === c.total, s.count);
  check(
    '… far down in the list, visible',
    !s.supported || (s.hit?.index > 900_000 && visible(s)),
    JSON.stringify(s.hit),
  );

  await page.click('.dh-search-next');
  await settle(page, 400);
  s = await state(page);
  check('the next button wraps to the first hit', counter(s)?.position === 1, s.count);
}

async function longEntry(page) {
  console.log('\nSeveral hits inside one long entry');
  await page.fill('.dh-search-input', '');
  await searched(page);
  await jump(page, HUGE);
  const expected = await page.evaluate(
    (huge) =>
      (document.querySelector(`[data-index="${huge}"]`)?.textContent.match(/\blaborum\b/gi) ?? [])
        .length,
    HUGE,
  );
  check(`entry ${HUGE} is taller than the viewport and has several hits`, expected >= 5, `${expected} hits`);

  await page.fill('.dh-search-input', 'laborum');
  await searched(page);
  let s = await state(page);
  const start = counter(s)?.position;
  check('the search starts at the first visible entry', s.hit?.index === HUGE || !s.supported, JSON.stringify(s.hit));

  const scrolls = [];
  let allVisible = true;
  let sameEntry = true;
  for (let i = 1; i < expected; i++) {
    const before = s.scrollTop;
    await page.keyboard.press('Enter');
    await settle(page);
    s = await state(page);
    scrolls.push(s.scrollTop - before);
    if (s.supported) {
      allVisible &&= visible(s);
      sameEntry &&= s.hit?.index === HUGE;
    }
  }
  check(`Enter walks through all ${expected} hits of the entry`, counter(s)?.position === start + expected - 1, s.count);
  check('… staying in the same entry', sameEntry);
  check('… each hit visible', allVisible);
  check(
    '… scrolling inside the entry (downwards, only when needed)',
    scrolls.some((d) => d > 0) && scrolls.every((d) => d >= 0) && scrolls.some((d) => d === 0),
    scrolls.map((d) => Math.round(d)).join(','),
  );

  await page.keyboard.press('Enter');
  await settle(page);
  s = await state(page);
  check('the next Enter leaves the entry', !s.supported || (s.hit?.index > HUGE && visible(s)), JSON.stringify(s.hit));

  await page.keyboard.press('Shift+Enter');
  await settle(page);
  s = await state(page);
  check(
    'Shift+Enter comes back to the last hit of the entry',
    !s.supported || (s.hit?.index === HUGE && visible(s)),
    JSON.stringify(s.hit),
  );
}

async function closing(page) {
  console.log('\nClosing');
  await page.focus('.dh-search-input');
  await page.keyboard.press('Escape');
  await settle(page);
  const s = await state(page);
  check('Esc closes the bar and clears the highlights', !s.open && s.highlights === 0 && s.currentSize === 0);
}

async function cards(page) {
  console.log('\nSearch in the card list');
  await page.selectOption('[data-test=view]', 'cards');
  await page.waitForSelector('article[data-index]');
  await settle(page, 300);
  await page.mouse.click(700, 500);
  await page.keyboard.press('Control+f');
  await page.keyboard.type('Felix #4');
  await searched(page);
  let s = await state(page);
  check('hits in cards', counter(s)?.total > 1, s.count);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await settle(page);
  s = await state(page);
  check('Enter jumps between cards, hit visible', counter(s)?.position === 4 && (!s.supported || visible(s)), `${s.count} ${JSON.stringify(s.hit)}`);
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
await page.evaluate(() => localStorage.removeItem('dh-columns:demo-table'));
await page.reload();
await page.waitForSelector('tbody tr[aria-rowindex]');
await settle(page, 300);

try {
  await basics(page);
  await longEntry(page);
  await closing(page);
  await cards(page);
} finally {
  console.log('');
  check('no console errors or warnings', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
