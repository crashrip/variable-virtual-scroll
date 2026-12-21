// Drags the scrollbar thumb in a small window and samples every painted frame: is the sticky
// header at the top, and is the visible area covered with rows? Run against a dev server:
//   npx ng serve demo --port 4321
//   node e2e/drag.e2e.mjs            (E2E_URL, E2E_BROWSER=chrome|msedge, HEADED=1, ROWS=1000000)
import { chromium } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';
const ROWS = process.env.ROWS ?? '1000000';

const browser = await chromium.launch({ channel: CHANNEL, headless: !process.env.HEADED });
const page = await browser.newPage({ viewport: { width: 926, height: 820 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()));
await page.goto(URL);
await page.waitForSelector('tbody tr[aria-rowindex]');
await page.selectOption('[data-test="size"]', ROWS);
await page.waitForTimeout(500);

/** Starts sampling right after each paint (rAF + message = first task after the frame). */
async function startSampling() {
  await page.evaluate(() => {
    const samples = [];
    window.__samples = samples;
    window.__sampling = true;
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      const vr = vp.getBoundingClientRect();
      const top = vr.top + vp.clientTop;
      const bottom = top + vp.clientHeight;
      const th = vp.querySelector('thead th').getBoundingClientRect();
      const headerOk = Math.abs(th.top - top) < 1.5;
      // Visible part below the header that is covered by rendered rows.
      let covered = 0;
      const from = th.bottom;
      for (const tr of vp.querySelectorAll('tbody tr')) {
        const r = tr.getBoundingClientRect();
        const a = Math.max(r.top, from);
        const b = Math.min(r.bottom, bottom);
        if (b > a) covered += b - a;
      }
      samples.push({ headerOk, headerY: th.top - top, coverage: covered / Math.max(1, bottom - from), scrollTop: vp.scrollTop });
      if (window.__sampling) requestAnimationFrame(tick);
    };
    const tick = () => channel.port2.postMessage(0);
    requestAnimationFrame(tick);
  });
}

async function stopSampling() {
  return page.evaluate(() => {
    window.__sampling = false;
    return window.__samples;
  });
}

function report(label, samples) {
  const moving = samples.filter((s, i) => i > 0 && s.scrollTop !== samples[i - 1].scrollTop).length;
  const badHeader = samples.filter((s) => !s.headerOk).length;
  const blank = samples.filter((s) => s.coverage < 0.98).length;
  const worst = Math.min(...samples.map((s) => s.coverage));
  console.log(
    `${label}: ${samples.length} frames (${moving} with scrolling) · header wrong in ${badHeader} · ` +
      `not fully covered in ${blank} (worst ${(worst * 100).toFixed(0)}%)`,
  );
  return { badHeader, blank };
}

let box = await page.locator('cdk-virtual-scroll-viewport').boundingBox();

async function drag(label, fromY, toY, steps) {
  box = await page.locator('cdk-virtual-scroll-viewport').boundingBox();
  const thumbX = box.x + box.width - 6;
  await page.evaluate(() => (document.querySelector('cdk-virtual-scroll-viewport').scrollTop = 0));
  await page.waitForTimeout(400);
  await startSampling();
  await page.mouse.move(thumbX, box.y + fromY);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(thumbX, box.y + fromY + ((toY - fromY) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(400);
  return report(label, await stopSampling());
}

async function wheel(label) {
  await page.mouse.move(box.x + 300, box.y + 300);
  await startSampling();
  for (let i = 0; i < 60; i++) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(400);
  return report(label, await stopSampling());
}

const results = [
  await drag('slow thumb drag', 20, 200, 90),
  await drag('fast thumb drag', 20, 600, 30),
  await wheel('fast wheel scrolling'),
];
// Shrink the window while scrolled.
await page.setViewportSize({ width: 700, height: 500 });
await page.waitForTimeout(500);
results.push(await drag('slow drag, smaller window', 20, 150, 90));
results.push(await wheel('wheel, smaller window'));

await browser.close();
const failed = results.some((r) => r.badHeader > 0 || r.blank > 0);
if (errors.length) console.log('Console:', errors.slice(0, 3).join(' | '));
console.log(failed ? '\nProblems found' : '\nNo problems');
process.exit(failed || errors.length ? 1 : 0);
