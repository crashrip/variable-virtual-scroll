// Browser checks for the card list (no table): placeholders, sticky header, jumps, ARIA.
//   npx ng serve demo --port 4321   (in a second terminal)
//   npm run e2e:list                (optional: E2E_URL, E2E_BROWSER=chrome|msedge|firefox, HEADED=1)
import { chromium, firefox } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
}

/** Positions of the rendered cards relative to the top of the viewport's content box. */
async function snapshot(page) {
  return page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    const top = vp.getBoundingClientRect().top + vp.clientTop;
    const head = vp.querySelector('.cards-head').getBoundingClientRect();
    const list = vp.querySelector('.cards');
    const wrapper = vp.querySelector('.cdk-virtual-scroll-content-wrapper');
    const cards = [...list.querySelectorAll('article[data-index]')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        index: +el.dataset.index,
        top: r.top - top,
        bottom: r.bottom - top,
        posinset: el.getAttribute('aria-posinset'),
        setsize: el.getAttribute('aria-setsize'),
      };
    });
    return {
      cards,
      headTop: head.top - top,
      headBottom: head.bottom - top,
      spacers: list.querySelectorAll(':scope > .dh-spacer').length,
      transform: wrapper.style.transform,
      scrollTop: vp.scrollTop,
      scrollHeight: vp.scrollHeight,
      clientHeight: vp.clientHeight,
    };
  });
}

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

const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
const cardAt = (snap, index) => snap.cards.find((c) => c.index === index);
const firstVisible = (snap) => snap.cards.find((c) => c.bottom > snap.headBottom + 1);

/** Gaps between neighbouring rendered cards: all equal to the card margin (12px). */
function gaps(snap) {
  const out = [];
  for (let i = 1; i < snap.cards.length; i++) {
    out.push(snap.cards[i].top - snap.cards[i - 1].bottom);
  }
  return out;
}

async function jump(page, index) {
  await page.fill('[data-test=jump-input]', String(index));
  await page.click('[data-test=jump]');
  await settle(page, 300);
}

async function layoutChecks(page, label) {
  const s = await snapshot(page);
  const g = gaps(s);
  check(
    `${label}: no gaps or overlaps between cards`,
    g.length > 0 && g.every((x) => near(x, 12, 1)),
    g.length ? `${Math.min(...g).toFixed(2)}…${Math.max(...g).toFixed(2)}` : 'no cards',
  );
  check(`${label}: sticky header at the top`, near(s.headTop, 0, 1), s.headTop.toFixed(2));
  check(
    `${label}: placeholders instead of a transform`,
    s.spacers >= 1 && (s.transform === '' || s.transform === 'translateY(0px)'),
    `${s.spacers} spacer(s), transform "${s.transform}"`,
  );
  check(
    `${label}: aria-posinset/aria-setsize`,
    s.cards.every((c) => +c.posinset === c.index + 1 && c.setsize === s.cards[0].setsize),
    `${s.cards[0]?.posinset}/${s.cards[0]?.setsize}`,
  );
  return s;
}

async function jumps(page, size) {
  const label = size.toLocaleString('en');
  console.log(`\nCard list, ${label} entries`);
  await page.selectOption('[data-test=size]', String(size));
  await settle(page, 400);
  await jump(page, 0);
  let s = await layoutChecks(page, 'top');
  check(`${label}: aria-setsize is the length`, s.cards[0]?.setsize === String(size), s.cards[0]?.setsize);
  // Everything in front of the first card (header and the list's padding-top) is the sticky
  // inset: a jumped-to card sits where card 0 sits at the top.
  const firstTop = cardAt(s, 0)?.top ?? NaN;
  check(
    'first card below the header, scrollTop 0',
    s.scrollTop === 0 && firstTop > s.headBottom,
    `${firstTop.toFixed(2)} / header ${s.headBottom.toFixed(2)}`,
  );

  for (const index of [Math.floor(size / 2), size - 1000, 12345]) {
    await jump(page, index);
    s = await snapshot(page);
    const card = cardAt(s, index);
    check(
      `jump to ${index.toLocaleString('en')}: card where the first card starts`,
      card && near(card.top, firstTop, 1.5),
      card ? `top ${card.top.toFixed(2)} / ${firstTop.toFixed(2)}` : 'not rendered',
    );
    await layoutChecks(page, `at ${index.toLocaleString('en')}`);
  }

  // Wheel scrolling deep inside: the card under the header moves by the wheel delta.
  let worst = 0;
  let checked = 5;
  for (const delta of [400, 400, -250, 1200, -800]) {
    await page.mouse.move(700, 500);
    const before = await snapshot(page);
    const anchor = firstVisible(before);
    await page.mouse.wheel(0, delta);
    await settle(page, 150);
    const after = await snapshot(page);
    const same = cardAt(after, anchor.index);
    const moved = after.scrollTop - before.scrollTop;
    if (same) worst = Math.max(worst, Math.abs(anchor.top - same.top - moved));
    else checked--;
  }
  check(
    'wheel: cards move with the scroll position',
    worst <= 1.5 && checked >= 3,
    `max error ${worst.toFixed(2)}px over ${checked} steps`,
  );
  await layoutChecks(page, 'after wheel');

  await jump(page, size - 1);
  s = await snapshot(page);
  const last = cardAt(s, size - 1);
  check(
    'jump to the last card: fully visible at the bottom',
    last && last.bottom <= s.clientHeight + 1 && s.scrollTop + s.clientHeight >= s.scrollHeight - 1,
    last ? `bottom ${last.bottom.toFixed(1)} / ${s.clientHeight}` : 'not rendered',
  );

  // Expanding a card above the visible one keeps the visible card in place.
  await jump(page, 2000);
  s = await snapshot(page);
  const anchor = cardAt(s, 2000);
  await page.click('article[data-index="2000"] .card-name');
  await settle(page, 200);
  const after = await snapshot(page);
  check(
    'expanding the visible card keeps its top in place',
    near(cardAt(after, 2000).top, anchor.top, 1),
    `${anchor.top.toFixed(2)} → ${cardAt(after, 2000).top.toFixed(2)}`,
  );
  await page.click('article[data-index="2000"] .card-name');
  await settle(page, 200);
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
await page.selectOption('[data-test=view]', 'cards');
await page.waitForSelector('article[data-index]');
await settle(page, 300);

try {
  await jumps(page, 1_000_000);
  await jumps(page, 5_000_000);
} finally {
  console.log('');
  check('no console errors or warnings', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
