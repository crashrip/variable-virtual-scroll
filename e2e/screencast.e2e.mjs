// Records the frames the browser actually composites (Chrome screencast) while scrolling fast,
// and checks each one: is the sticky header visible at the top, and is the visible area filled
// with rows? This also catches frames that the compositor paints before the main thread has
// reacted, which DOM measurements cannot see.
//   npx ng serve demo --port 4321
//   HEADED=1 node e2e/screencast.e2e.mjs      (E2E_URL, E2E_BROWSER, ROWS, KEEP_FRAMES=dir)
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';
const ROWS = process.env.ROWS ?? '1000000';
const KEEP = process.env.KEEP_FRAMES;

const browser = await chromium.launch({ channel: CHANNEL, headless: !process.env.HEADED });
const page = await browser.newPage({ viewport: { width: 926, height: 820 } });
await page.goto(URL);
await page.waitForSelector('tbody tr[aria-rowindex]');
await page.selectOption('[data-test="size"]', ROWS);
await page.waitForTimeout(500);

const vpBox = await page.locator('cdk-virtual-scroll-viewport').boundingBox();
const headBox = await page.locator('thead th').first().boundingBox();

const cdp = await page.context().newCDPSession(page);
let frames = [];
cdp.on('Page.screencastFrame', (f) => {
  frames.push(f.data);
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});

/** Analyses one frame (PNG/JPEG base64) in the page with a canvas. */
async function analyse(data) {
  return page.evaluate(
    async ({ data, vp, head }) => {
      const img = new Image();
      img.src = 'data:image/jpeg;base64,' + data;
      await img.decode();
      const sx = img.width / window.innerWidth;
      const c = new OffscreenCanvas(img.width, img.height);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const px = (x, y) => ctx.getImageData(Math.round(x * sx), Math.round(y * sx), 1, 1).data;
      const near = (p, r, g, b) => Math.abs(p[0] - r) < 14 && Math.abs(p[1] - g) < 14 && Math.abs(p[2] - b) < 14;
      // Header: grey (#e5e7eb) in the middle of the header cell, left of the text.
      const hy = head.y + head.height / 2;
      const header = near(px(vp.x + 4, hy), 229, 231, 235) || near(px(vp.x + 6, hy), 229, 231, 235);
      // Rows: count lines in the "#" column below the header that contain dark text pixels.
      let textRows = 0;
      const maxY = Math.min(vp.y + vp.height, window.innerHeight) - 4;
      for (let y = head.y + head.height + 4; y < maxY; y += 3) {
        const row = ctx.getImageData(Math.round((vp.x + 8) * sx), Math.round(y * sx), Math.round(60 * sx), 1).data;
        for (let i = 0; i < row.length; i += 4) {
          if (row[i + 3] > 200 && row[i] < 120 && row[i + 1] < 120 && row[i + 2] < 120) {
            textRows++;
            break;
          }
        }
      }
      return { header, textRows };
    },
    { data, vp: vpBox, head: headBox },
  );
}

async function scenario(label, run) {
  await page.evaluate(() => (document.querySelector('cdk-virtual-scroll-viewport').scrollTop = 0));
  await page.waitForTimeout(400);
  frames = [];
  // Main-thread cost of each animation frame (Long Animation Frames API, >= 50 ms only), plus
  // the time spent in rAF callbacks for every frame.
  await page.evaluate(() => {
    window.__loaf = [];
    window.__po?.disconnect();
    window.__po = new PerformanceObserver((l) => window.__loaf.push(...l.getEntries().map((e) => e.duration)));
    window.__po.observe({ type: 'long-animation-frame' });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, everyNthFrame: 1 });
  await run();
  await page.waitForTimeout(300);
  await cdp.send('Page.stopScreencast');
  let noHeader = 0;
  let empty = 0;
  for (let i = 0; i < frames.length; i++) {
    const a = await analyse(frames[i]);
    if (!a.header) noHeader++;
    if (a.textRows < 3) empty++;
    if (KEEP && (process.env.KEEP_ALL || !a.header || a.textRows < 3)) {
      fs.mkdirSync(KEEP, { recursive: true });
      fs.writeFileSync(`${KEEP}/${label.replace(/\W+/g, '_')}_${i}.jpg`, Buffer.from(frames[i], 'base64'));
    }
  }
  const loaf = await page.evaluate(() => window.__loaf);
  console.log(
    `${label}: ${frames.length} painted frames · header missing in ${noHeader} · empty in ${empty}` +
      ` · main-thread frames >50ms: ${loaf.length}${loaf.length ? ` (max ${Math.max(...loaf).toFixed(0)}ms)` : ''}`,
  );
  return noHeader + empty;
}

let problems = 0;
problems += await scenario('fast wheel', async () => {
  await page.mouse.move(vpBox.x + 300, vpBox.y + 300);
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(8);
  }
});
problems += await scenario('fast wheel up', async () => {
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = vp.scrollHeight / 2;
  });
  await page.waitForTimeout(300);
  await page.mouse.move(vpBox.x + 300, vpBox.y + 300);
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, -1500);
    await page.waitForTimeout(8);
  }
});
problems += await scenario('fast thumb drag', async () => {
  const x = vpBox.x + vpBox.width - 6;
  await page.mouse.move(x, vpBox.y + 25);
  await page.mouse.down();
  for (let i = 1; i <= 25; i++) {
    await page.mouse.move(x, vpBox.y + 25 + i * 28);
    await page.waitForTimeout(10);
  }
  await page.mouse.up();
});

await browser.close();
console.log(problems ? '\nProblems found' : '\nNo problems');
process.exit(problems ? 1 : 0);
