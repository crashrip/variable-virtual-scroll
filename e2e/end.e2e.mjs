// At the end of the list, scrolling further down must not move anything: samples every
// painted frame (position of the last row, scrollTop, scrollHeight) while wheeling down.
//   npx ng serve demo --port 4321
//   node e2e/end.e2e.mjs        (E2E_URL, E2E_BROWSER, HEADED=1)
import { chromium } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';

const browser = await chromium.launch({ channel: CHANNEL, headless: !process.env.HEADED });
const page = await browser.newPage({
  viewport: { width: Number(process.env.W ?? 926), height: Number(process.env.H ?? 820) },
  deviceScaleFactor: Number(process.env.DPR ?? 1),
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForSelector('tbody tr[aria-rowindex]');

async function toEnd() {
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => {
      const vp = document.querySelector('cdk-virtual-scroll-viewport');
      vp.scrollTop = vp.scrollHeight;
    });
    await page.waitForTimeout(400);
  }
}

async function startSampling() {
  await page.evaluate(() => {
    const samples = [];
    window.__samples = samples;
    window.__sampling = true;
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      const rows = vp.querySelectorAll('tbody tr[aria-rowindex]');
      const last = rows[rows.length - 1];
      const top = vp.getBoundingClientRect().top + vp.clientTop;
      const pos = {};
      for (const r of rows) pos[r.getAttribute('aria-rowindex')] = r.getBoundingClientRect().top - top;
      samples.push({
        pos,
        lastIndex: last ? +last.getAttribute('aria-rowindex') : -1,
        lastBottom: last ? last.getBoundingClientRect().bottom - top : NaN,
        firstTop: rows[0] ? rows[0].getBoundingClientRect().top - top : NaN,
        scrollTop: vp.scrollTop,
        scrollHeight: vp.scrollHeight,
      });
      if (window.__sampling) requestAnimationFrame(() => channel.port2.postMessage(0));
    };
    requestAnimationFrame(() => channel.port2.postMessage(0));
  });
}

/** Content must only move up while scrolling down: any downward step is a wobble. */
function backwardSteps(samples) {
  let worst = 0;
  let count = 0;
  for (let i = 1; i < samples.length; i++) {
    let step = 0;
    for (const [k, y] of Object.entries(samples[i].pos)) {
      const prev = samples[i - 1].pos[k];
      if (prev !== undefined) {
        step = y - prev;
        break;
      }
    }
    if (step > 0.5) {
      count++;
      worst = Math.max(worst, step);
    }
  }
  return { count, worst };
}

async function approach(label, rows, input) {
  await page.selectOption('[data-test="size"]', rows);
  await page.waitForTimeout(400);
  await page.fill('[data-test="jump-input"]', String(Number(rows) - 120));
  await page.click('[data-test="jump"]');
  await page.waitForTimeout(500);
  const box = await page.locator('cdk-virtual-scroll-viewport').boundingBox();
  await page.mouse.move(box.x + 300, box.y + 300);
  await startSampling();
  await input(box);
  await page.waitForTimeout(600);
  const samples = await page.evaluate(() => {
    window.__sampling = false;
    return window.__samples;
  });
  const { count, worst } = backwardSteps(samples);
  const atEnd = samples.findIndex((s) => s.lastIndex === Number(rows) + 1 && Math.abs(s.scrollTop + 0 - s.scrollTop) < 1 && s.lastBottom < 820);
  const after = samples.slice(Math.max(0, atEnd));
  const bottoms = after.map((s) => s.lastBottom);
  const settle = bottoms.length ? Math.max(...bottoms) - Math.min(...bottoms) : 0;
  const ok = count === 0;
  console.log(
    `${ok ? '  ✔' : '  ✘'} ${label}: ${samples.length} frames · backward steps ${count}` +
      `${count ? ` (worst ${worst.toFixed(1)}px)` : ''} · last row bottom range after reaching it ${settle.toFixed(1)}px`,
  );
  return ok;
}

async function scenario(label, rows, input) {
  await page.selectOption('[data-test="size"]', rows);
  await page.waitForTimeout(400);
  await toEnd();
  const box = await page.locator('cdk-virtual-scroll-viewport').boundingBox();
  await page.mouse.move(box.x + 300, box.y + 300);
  await startSampling();
  await input(box);
  await page.waitForTimeout(600);
  const samples = await page.evaluate(() => {
    window.__sampling = false;
    return window.__samples;
  });
  const bottoms = samples.map((s) => s.lastBottom);
  const tops = samples.map((s) => s.firstTop);
  const spreadBottom = Math.max(...bottoms) - Math.min(...bottoms);
  const spreadTop = Math.max(...tops) - Math.min(...tops);
  const heights = new Set(samples.map((s) => s.scrollHeight));
  const scrollTops = new Set(samples.map((s) => s.scrollTop));
  const lastIdx = new Set(samples.map((s) => s.lastIndex));
  const ok = spreadBottom < 1 && spreadTop < 1;
  console.log(
    `${ok ? '  ✔' : '  ✘'} ${label}: ${samples.length} frames · last row bottom moved ${spreadBottom.toFixed(1)}px · ` +
      `first row moved ${spreadTop.toFixed(1)}px · scrollHeight values ${heights.size} · scrollTop values ${scrollTops.size} · last index ${[...lastIdx].join('/')}`,
  );
  if (!ok) {
    const changes = samples.filter((s, i) => i === 0 || s.lastBottom !== samples[i - 1].lastBottom || s.scrollTop !== samples[i - 1].scrollTop);
    console.log('     ', changes.slice(0, 12).map((s) => `bottom=${s.lastBottom.toFixed(1)} top=${s.scrollTop} h=${s.scrollHeight}`).join('\n       '));
  }
  return ok;
}

const wheelDown = async () => {
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(60);
  }
};
const keyEnd = async () => {
  await page.locator('cdk-virtual-scroll-viewport').focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(80);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(80);
  }
};

const wheelLong = async () => {
  for (let i = 0; i < 70; i++) {
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(30);
  }
};

let ok = true;
for (const rows of ['1000', '100000', '1000000', '5000000']) {
  ok = (await approach(`${rows} rows, wheel into the end (unmeasured rows)`, rows, wheelLong)) && ok;
  ok = (await scenario(`${rows} rows, wheel down at the end`, rows, wheelDown)) && ok;
  ok = (await scenario(`${rows} rows, keys down at the end`, rows, keyEnd)) && ok;
}
await browser.close();
if (errors.length) console.log('Errors:', errors.slice(0, 3).join(' | '));
console.log(ok && !errors.length ? '\nNo movement at the end' : '\nMovement at the end');
process.exit(ok && !errors.length ? 0 : 1);
