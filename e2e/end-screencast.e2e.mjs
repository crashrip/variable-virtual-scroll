// Records the painted frames (Chrome screencast) while scrolling down at the end of the list
// and reports how far the table content moves between frames. At the end nothing may move.
//   npx ng serve demo --port 4321
//   HEADED=1 node e2e/end-screencast.e2e.mjs   (E2E_URL, E2E_BROWSER, DPR, W, H, ROWS, KEEP_FRAMES)
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';
const KEEP = process.env.KEEP_FRAMES;

const browser = await chromium.launch({ channel: CHANNEL, headless: !process.env.HEADED });
const page = await browser.newPage({
  viewport: { width: Number(process.env.W ?? 926), height: Number(process.env.H ?? 820) },
  deviceScaleFactor: Number(process.env.DPR ?? 1),
});
await page.goto(URL);
await page.waitForSelector('tbody tr[aria-rowindex]');
// Freeze the demo's status line, so only the table can change between frames.
await page.addStyleTag({ content: '.metrics { visibility: hidden }' });
if (process.env.PAGE_SCROLLABLE) {
  // Make the page itself scrollable, as in an app where the table sits in a longer page.
  await page.addStyleTag({ content: 'body { overflow: auto !important } app-root { height: 130% !important }' });
}

const cdp = await page.context().newCDPSession(page);
let frames = [];
cdp.on('Page.screencastFrame', (f) => {
  frames.push(f.data);
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});

/** Vertical shift of the table between two frames, found by comparing a column of pixels. */
async function shifts(list, box) {
  return page.evaluate(
    async ({ list, box }) => {
      const load = async (d) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + d;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const s = img.width / window.innerWidth;
        const x0 = Math.round((box.x + 8) * s);
        const y0 = Math.round(box.y * s);
        const h = Math.min(Math.round(box.height * s), img.height - y0);
        const w = Math.round(200 * s);
        const data = ctx.getImageData(x0, y0, w, h).data;
        // Luminance profile per row of pixels.
        const prof = new Float32Array(h);
        for (let y = 0; y < h; y++) {
          let sum = 0;
          for (let x = 0; x < w; x++) sum += data[(y * w + x) * 4];
          prof[y] = sum / w;
        }
        return prof;
      };
      const profiles = [];
      for (const d of list) profiles.push(await load(d));
      const diff = (a, b, dy) => {
        let e = 0;
        let n = 0;
        for (let y = 60; y < a.length - 60; y++) {
          const v = b[y + dy];
          if (v === undefined) continue;
          e += Math.abs(a[y] - v);
          n++;
        }
        return e / n;
      };
      const result = [];
      for (let i = 1; i < profiles.length; i++) {
        const a = profiles[i - 1];
        const b = profiles[i];
        let best = 0;
        let bestErr = diff(a, b, 0);
        for (let dy = -40; dy <= 40; dy++) {
          const e = diff(a, b, dy);
          if (e < bestErr - 0.01) {
            bestErr = e;
            best = dy;
          }
        }
        result.push({ dy: best, err: +bestErr.toFixed(2), same: diff(a, b, 0) < 0.05 });
      }
      return result;
    },
    { list, box },
  );
}

async function scenario(label, rows, input) {
  await page.selectOption('[data-test="size"]', rows);
  await page.waitForTimeout(400);
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => {
      const vp = document.querySelector('cdk-virtual-scroll-viewport');
      vp.scrollTop = vp.scrollHeight;
    });
    await page.waitForTimeout(400);
  }
  const box = await page.locator('cdk-virtual-scroll-viewport').boundingBox();
  await page.mouse.move(box.x + 300, box.y + 300);
  frames = [];
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  await input();
  await page.waitForTimeout(500);
  await cdp.send('Page.stopScreencast');
  const s = await shifts(frames, box);
  const pageScroll = await page.evaluate(() => document.scrollingElement.scrollTop);
  const moved = s.filter((x) => !x.same);
  if (pageScroll !== 0) {
    moved.push({ dy: `page scrolled ${pageScroll}px` });
  }
  console.log(
    `${moved.length ? '  ✘' : '  ✔'} ${label}: ${frames.length} painted frames · changed ${moved.length}` +
      (moved.length ? ` · shifts ${moved.map((m) => m.dy).join(',')}` : ''),
  );
  if (KEEP && moved.length) {
    fs.mkdirSync(KEEP, { recursive: true });
    frames.forEach((f, i) => fs.writeFileSync(`${KEEP}/${label.replace(/\W+/g, '_')}_${i}.png`, Buffer.from(f, 'base64')));
  }
  return moved.length === 0;
}

let ok = true;
for (const rows of (process.env.ROWS ?? '1000,1000000').split(',')) {
  ok =
    (await scenario(`${rows} rows, wheel`, rows, async () => {
      for (let i = 0; i < 10; i++) {
        await page.mouse.wheel(0, 120);
        await page.waitForTimeout(70);
      }
    })) && ok;
  ok =
    (await scenario(`${rows} rows, small wheel steps (touchpad)`, rows, async () => {
      for (let i = 0; i < 30; i++) {
        await page.mouse.wheel(0, 8);
        await page.waitForTimeout(16);
      }
    })) && ok;
}
await browser.close();
console.log(ok ? '\nNothing moves at the end' : '\nContent moves at the end');
process.exit(ok ? 0 : 1);
