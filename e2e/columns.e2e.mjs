// Browser checks for column resize and drag & drop (table[columns], columnRow, *columnCell):
//   npx ng serve demo --port 4321   (in a second terminal)
//   npm run e2e:columns             (optional: E2E_URL, E2E_BROWSER=chrome|msedge|firefox, HEADED=1)
import { chromium, firefox } from 'playwright-core';

const URL = process.env.E2E_URL ?? 'http://localhost:4321/';
const CHANNEL = process.env.E2E_BROWSER ?? 'chrome';
const DEFAULT_ORDER = ['num', 'name', 'text', 'amount', 'status'];

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
}

/** Header order and widths, and the column order of every rendered body row. */
async function layout(page) {
  return page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    const table = vp.querySelector('table');
    const ths = [...table.querySelectorAll('thead th')];
    const colOf = (td) =>
      td.classList.contains('num')
        ? 'num'
        : td.classList.contains('text')
          ? 'text'
          : td.classList.contains('amount')
            ? 'amount'
            : td.querySelector('.status')
              ? 'status'
              : 'name';
    const rows = [...table.querySelectorAll('tbody tr[aria-rowindex]')].map((tr) => ({
      index: +tr.getAttribute('aria-rowindex'),
      cols: [...tr.children].filter((c) => c.tagName === 'TD').map(colOf),
      widths: [...tr.children]
        .filter((c) => c.tagName === 'TD')
        .map((c) => c.getBoundingClientRect().width),
      top: tr.getBoundingClientRect().top - vp.getBoundingClientRect().top,
      bottom: tr.getBoundingClientRect().bottom - vp.getBoundingClientRect().top,
      height: tr.getBoundingClientRect().height,
    }));
    return {
      order: ths.map((th) => th.dataset.dhColumn),
      widths: Object.fromEntries(
        ths.map((th) => [th.dataset.dhColumn, th.getBoundingClientRect().width]),
      ),
      tableWidth: table.getBoundingClientRect().width,
      rows,
      headBottom: ths[0].getBoundingClientRect().bottom - vp.getBoundingClientRect().top,
      stored: localStorage.getItem('demo-table'),
      focused: document.activeElement?.dataset?.dhColumn ?? null,
    };
  });
}

/** Columns and widths in the saved layout. */
function storedColumns(l) {
  return JSON.parse(l.stored ?? '{}').columns ?? [];
}
function storedWidths(l) {
  return Object.fromEntries(storedColumns(l).map((c) => [c.id, c.width]));
}

async function settle(page, ms = 150) {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

async function headerBox(page, key) {
  return page.locator(`thead th[data-dh-column="${key}"]`).boundingBox();
}

async function drag(page, from, to, steps = 12) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  await settle(page, 350); // > save debounce
}

async function resize(page, key, dx) {
  const box = await headerBox(page, key);
  const y = box.y + box.height / 2;
  // Stay inside the window: Playwright's Firefox drops a pointerup outside of it (a real
  // browser gets it through the OS mouse capture).
  const x = Math.max(2, box.x + box.width - 3 + dx);
  await drag(page, { x: box.x + box.width - 3, y }, { x, y });
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rowsFollow = (l) => l.rows.length > 0 && l.rows.every((r) => same(r.cols, l.order));
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
/** Body cells line up with the header cells. */
const aligned = (l) => l.rows.every((r) => r.cols.every((c, i) => near(r.widths[i], l.widths[c])));

async function basics(page) {
  console.log('\nInitial layout');
  const l = await layout(page);
  check('header follows the definitions', same(l.order, DEFAULT_ORDER), l.order.join(','));
  check('body rows follow the header', rowsFollow(l));
  check(
    'definition widths applied',
    near(l.widths.num, 90) && near(l.widths.name, 150) && near(l.widths.status, 100),
    JSON.stringify(l.widths),
  );
  check(
    'every header cell has a resize handle',
    (await page.locator('thead th .dh-resize-handle').count()) === 5,
  );

  // A plain click on a handle (no movement) changes nothing.
  const box = await headerBox(page, 'name');
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await settle(page, 350);
  const clicked = await layout(page);
  check(
    'click on a handle without moving changes nothing',
    same(clicked.widths, l.widths) &&
      (await page.evaluate(() => document.querySelector('table').style.width)) === '',
  );
}

async function resizing(page) {
  console.log('\nResize');
  const before = await layout(page);
  await resize(page, 'name', 80);
  const after = await layout(page);
  check(
    'dragging the handle widens the column',
    near(after.widths.name, before.widths.name + 80, 2),
    `${before.widths.name.toFixed(1)} -> ${after.widths.name.toFixed(1)}`,
  );
  check(
    'other columns keep their width',
    ['num', 'text', 'amount', 'status'].every((k) => near(after.widths[k], before.widths[k], 2)),
    JSON.stringify(after.widths),
  );
  const sum = Object.values(after.widths).reduce((a, b) => a + b, 0);
  check(
    'table width is the sum of the columns',
    near(after.tableWidth, sum, 2),
    `${after.tableWidth} vs ${sum}`,
  );
  check('body cells line up with the header', aligned(after));

  await resize(page, 'num', -500);
  check(
    'min width is respected',
    near((await layout(page)).widths.num, 60),
    `${(await layout(page)).widths.num}`,
  );

  // The left edge of a cell resizes the column before it (grip centered on the border).
  const beforeEdge = await layout(page);
  const text = await headerBox(page, 'text');
  await drag(
    page,
    { x: text.x + 2, y: text.y + text.height / 2 },
    { x: text.x + 2 + 40, y: text.y + text.height / 2 },
  );
  const afterEdge = await layout(page);
  check(
    'dragging the left edge resizes the previous column',
    near(afterEdge.widths.name, beforeEdge.widths.name + 40, 2),
    `name ${beforeEdge.widths.name} -> ${afterEdge.widths.name}`,
  );
  check('… and not the column itself', near(afterEdge.widths.text, beforeEdge.widths.text, 2));
  check(
    'first column has no left grip',
    await page.evaluate(
      () =>
        document
          .querySelector('thead th[data-dh-column]')
          .querySelector('.dh-resize-handle-start').hidden,
    ),
  );

  // Shift + double click resets to the definition width.
  const box = await headerBox(page, 'num');
  await page.keyboard.down('Shift');
  await page.mouse.dblclick(box.x + box.width - 3, box.y + box.height / 2);
  await page.keyboard.up('Shift');
  await settle(page);
  check('Shift + double click on the handle resets the width', near((await layout(page)).widths.num, 90));
}

async function reordering(page) {
  console.log('\nDrag & drop');
  // Start from the definitions, so the table fits into the window (Playwright's Firefox drops a
  // pointerup outside of it).
  await page.click('[data-test="reset-columns"]');
  await settle(page, 400);
  const num = await headerBox(page, 'num');
  const status = await headerBox(page, 'status');
  // Drop "num" into the gap between "amount" and "status".
  await drag(
    page,
    { x: num.x + num.width / 2, y: num.y + num.height / 2 },
    { x: status.x + 5, y: status.y + status.height / 2 },
  );
  let l = await layout(page);
  const expected = ['name', 'text', 'amount', 'num', 'status'];
  check('header moved', same(l.order, expected), l.order.join(','));
  check('body rows moved with it', rowsFollow(l));
  check('body cells line up after the move', aligned(l));
  check(
    'no drag leftovers',
    (await page.locator('.dh-col-ghost, .dh-drop-indicator').count()) === 0,
  );

  // Escape cancels.
  const name = await headerBox(page, 'name');
  await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
  await page.mouse.down();
  await page.mouse.move(status.x + status.width, name.y + 10, { steps: 8 });
  check(
    'ghost and drop line while dragging',
    (await page.locator('.dh-col-ghost, .dh-drop-indicator').count()) === 2,
  );
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await settle(page);
  check('Escape cancels the drag', same((await layout(page)).order, expected));

  // Rows rendered later (far down) use the new order.
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = vp.scrollHeight / 2;
  });
  await settle(page, 400);
  l = await layout(page);
  check(
    'rows rendered after scrolling follow the order',
    rowsFollow(l) && l.rows[0].index > 1000,
    `first rowindex ${l.rows[0]?.index}`,
  );
  check('… and line up with the header', aligned(l));
}

async function keyboard(page) {
  console.log('\nKeyboard');
  const before = await layout(page);
  await page.focus('thead th[data-dh-column="name"]');
  await page.keyboard.press('Alt+ArrowRight');
  await settle(page);
  let l = await layout(page);
  check(
    'Alt+ArrowRight moves the column',
    l.order.indexOf('name') === before.order.indexOf('name') + 1,
    l.order.join(','),
  );
  check('the moved header keeps the focus', l.focused === 'name', `focused: ${l.focused}`);
  check('body rows follow', rowsFollow(l));
  await page.keyboard.press('Alt+ArrowLeft');
  await settle(page);
  check('Alt+ArrowLeft moves it back', same((await layout(page)).order, before.order));

  await page.focus('thead th[data-dh-column="amount"] .dh-resize-handle');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await settle(page);
  l = await layout(page);
  check(
    'arrow keys on the handle resize',
    near(l.widths.amount, before.widths.amount + 60, 2),
    `${before.widths.amount} -> ${l.widths.amount}`,
  );
}

async function heights(page) {
  console.log('\nRow heights after resize');
  // Scroll into the middle, remember the first visible row, then make "text" narrow.
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = 200_000;
  });
  await settle(page, 400);
  const before = await layout(page);
  const anchor = before.rows.find((r) => r.bottom > before.headBottom + 1);
  await resize(page, 'text', -250);
  await settle(page, 400);
  const after = await layout(page);
  const same = after.rows.find((r) => r.index === anchor.index);
  const avg = (l) => l.rows.reduce((s, r) => s + r.height, 0) / l.rows.length;
  check(
    'narrower text column makes rows taller',
    avg(after) > avg(before) + 5,
    `${avg(before).toFixed(1)} -> ${avg(after).toFixed(1)}`,
  );
  check(
    'first visible row stays in place',
    !!same && Math.abs(same.top - anchor.top) < 3,
    same ? `top ${anchor.top.toFixed(1)} -> ${same.top.toFixed(1)}` : 'not rendered',
  );
  check(
    'rows stay gapless',
    after.rows.every((r, k) => k === 0 || near(r.top, after.rows[k - 1].bottom, 2)),
  );
}

async function persistence(page) {
  console.log('\nPersistence');
  const before = await layout(page);
  check(
    'layout saved to localStorage',
    !!before.stored && storedColumns(before).map((c) => c.id).join() === before.order.join(),
    before.stored ?? 'nothing stored',
  );
  check(
    'every column has id, visible and width',
    storedColumns(before).length === 5 &&
      storedColumns(before).every((c) => c.id && c.visible === true && c.width > 0),
  );
  await page.reload();
  await page.waitForSelector('tbody tr[aria-rowindex]');
  await settle(page, 400);
  const after = await layout(page);
  check('order restored after reload', same(after.order, before.order), after.order.join(','));
  check(
    'widths restored after reload',
    Object.keys(before.widths).every((k) => near(after.widths[k], before.widths[k], 2)),
    JSON.stringify(after.widths),
  );
  check('restored body rows follow the header', rowsFollow(after) && aligned(after));
}

async function visibility(page) {
  console.log('\nShow and hide columns');
  const before = await layout(page);
  await page.click('[data-test="column-name"]');
  await settle(page, 400);
  let l = await layout(page);
  const without = before.order.filter((k) => k !== 'name');
  check('column hidden in header and rows', same(l.order, without) && rowsFollow(l) && aligned(l), l.order.join(','));
  const w = await widths(page);
  check('the other columns fill the width', w.table >= w.client - 1.5, `${w.table} / ${w.client}`);
  check(
    'stored as not visible, at its position and with its width',
    storedColumns(l).map((c) => `${c.id}:${c.visible}`).join() ===
      before.order.map((k) => `${k}:${k !== 'name'}`).join() && storedWidths(l).name === storedWidths(before).name,
    l.stored ?? '',
  );
  await page.locator('tbody tr[aria-rowindex]').first().click();
  await settle(page, 200);
  check('detail row spans the visible columns', aligned(await layout(page)));
  await page.locator('tbody tr[aria-rowindex]').first().click();
  await page.reload();
  await page.waitForSelector('tbody tr[aria-rowindex]');
  await settle(page, 400);
  l = await layout(page);
  check('still hidden after reload', same(l.order, without) && rowsFollow(l) && aligned(l), l.order.join(','));
  await page.click('[data-test="column-name"]');
  await settle(page, 400);
  l = await layout(page);
  check(
    'shown again at its position with its width',
    same(l.order, before.order) && near(l.widths.name, before.widths.name) && rowsFollow(l) && aligned(l),
    `${l.order.join(',')} ${l.widths.name}`,
  );
}

async function variants(page) {
  console.log('\nRow rendering variants');
  for (const variant of ['component', 'contents', 'template']) {
    await page.selectOption('[data-test="variant"]', variant);
    await settle(page, 300);
    const l = await layout(page);
    check(`${variant}: body rows follow the header`, rowsFollow(l), l.rows[0]?.cols.join(','));
    check(`${variant}: body cells line up`, aligned(l));
  }
}

async function reset(page) {
  console.log('\nReset');
  await page.click('[data-test="reset-columns"]');
  await settle(page, 400);
  const l = await layout(page);
  check('reset restores the definition order', same(l.order, DEFAULT_ORDER), l.order.join(','));
  check(
    'reset restores the definition widths',
    near(l.widths.num, 90) && near(l.widths.name, 150),
    JSON.stringify(l.widths),
  );
  check('body rows follow after reset', rowsFollow(l) && aligned(l));
  // The layout is saved 250 ms after a change: nothing may be written back after the reset.
  check('reset removes the stored layout', l.stored === null, l.stored ?? '');
}

/** Visible width of the viewport (without vertical scrollbar) and the width of the table. */
async function widths(page) {
  return page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    return {
      client: vp.clientWidth,
      table: vp.querySelector('table').getBoundingClientRect().width,
      scrollWidth: vp.scrollWidth,
    };
  });
}

async function filling(page) {
  console.log('\nLast column fills the remaining width');
  await resize(page, 'name', -60);
  let l = await layout(page);
  let w = await widths(page);
  check('table spans the visible width', near(w.table, w.client, 1.5), `${w.table} / ${w.client}`);
  check('no horizontal scrollbar', w.scrollWidth <= w.client + 1, `${w.scrollWidth} / ${w.client}`);
  check('the last column takes the rest', l.widths.status > 100 + 50, l.widths.status.toFixed(1));
  check(
    'the extra width is not stored',
    storedWidths(l).status === 100,
    JSON.stringify(storedWidths(l)),
  );

  // Dragging the filled last column narrower keeps its own width; wider stores what is shown.
  await resize(page, 'status', -30);
  l = await layout(page);
  let st = storedWidths(l);
  check(
    'last column dragged narrower: its own width stays, it still fills',
    st.status === 100 && near((await widths(page)).table, (await widths(page)).client, 1.5),
    JSON.stringify(st),
  );
  const shown = l.widths.status;
  await resize(page, 'status', 12);
  l = await layout(page);
  st = storedWidths(l);
  check('last column dragged wider: stores the shown width', near(st.status ?? 0, shown + 12, 2), `${st.status} / ${(shown + 12).toFixed(1)}`);
  await page.click('[data-test=reset-columns]');
  await settle(page, 350);
  await resize(page, 'name', -60);

  await page.setViewportSize({ width: 1700, height: 900 });
  await settle(page, 300);
  l = await layout(page);
  w = await widths(page);
  check('wider window: last column grows', near(w.table, w.client, 1.5), `${w.table} / ${w.client}`);

  await page.setViewportSize({ width: 1000, height: 900 });
  await settle(page, 300);
  l = await layout(page);
  w = await widths(page);
  check(
    'narrower window: columns keep their widths and scroll',
    near(l.widths.status, 100) && w.scrollWidth > w.client,
    `status ${l.widths.status.toFixed(1)}, scrollWidth ${w.scrollWidth} / ${w.client}`,
  );
  await page.setViewportSize({ width: 1400, height: 900 });
  await settle(page, 300);

  // The new last column fills after a move.
  await page.focus('thead th[data-dh-column="status"]');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Alt+ArrowLeft');
  await settle(page, 350);
  l = await layout(page);
  w = await widths(page);
  check(
    'after a move the new last column fills',
    l.order.at(-1) === 'amount' && l.widths.amount > 130 + 50 && near(l.widths.status, 100),
    `${l.order.join(',')} ${JSON.stringify(l.widths)}`,
  );
  check('… and lines up with the body', rowsFollow(l) && aligned(l));
  await page.click('[data-test=reset-columns]');
  await settle(page, 350);
}

/** Text of the name cell of the first rendered body rows. */
async function firstNames(page, count = 2) {
  return page.evaluate((count) => {
    const ths = [...document.querySelectorAll('thead th')];
    const col = ths.findIndex((th) => th.dataset.dhColumn === 'name');
    return [...document.querySelectorAll('tbody tr[aria-rowindex]')]
      .slice(0, count)
      .map((tr) => tr.children[col]?.textContent.trim());
  }, count);
}

async function ariaSort(page) {
  return page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('thead th')].map((th) => [
        th.dataset.dhColumn,
        th.getAttribute('aria-sort'),
      ]),
    ),
  );
}

/** Columns without widths in a table with automatic layout: the arrow must not change any width. */
async function sortInAutoLayout(page) {
  for (const tableWidth of ['auto', '100%', '560px', '330px']) {
    for (const title of ['Name', 'Startdatum', 'Ein Datum', 'Geplantes Datum']) {
      const r = await page.evaluate(
        async ({ tableWidth, title }) => {
          const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const vp = document.querySelector('cdk-virtual-scroll-viewport');
          const columns = window.ng.getDirectives(vp.querySelector('table')).find((d) => d.resizeColumn);
          const app = window.ng.getComponent(document.querySelector('app-root'));
          const defs = app.columns;
          const widths = columns.widths();
          app.columns = defs.map(({ width, ...def }) => def);
          columns.sort.set(null);
          columns.widths.set({});
          const style = document.createElement('style');
          style.textContent = `body table.grid { table-layout: auto; width: ${tableWidth}; }
            table.grid tbody td { font-size: 0; }
            table.grid tbody td::before { content: 'Text of a cell'; display: block; height: 20px; font-size: 14px; overflow: hidden; }
            .dh-sort-animate, .dh-sort-animate * { transition: none !important; }`;
          document.head.append(style);
          const th = vp.querySelector('th[data-dh-column="name"]');
          const text = [...th.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
          const old = text.data;
          text.data = title;
          window.ng.applyChanges(app);
          await frame();
          columns.reset();
          await frame();
          const read = () => {
            const range = document.createRange();
            range.selectNodeContents(text);
            const s = getComputedStyle(th);
            const c = th.getBoundingClientRect();
            const t = range.getBoundingClientRect();
            return {
              widths: [...vp.querySelectorAll('thead th')].map((e) => +e.getBoundingClientRect().width.toFixed(2)),
              height: c.height,
              left: t.left,
              oneLine: range.getClientRects().length === 1,
              fits: t.right <= c.right - parseFloat(s.paddingRight) + 0.5,
              ellipsis: s.overflowX === 'hidden' && s.textOverflow === 'ellipsis',
            };
          };
          const idle = read();
          const shown = [];
          for (const direction of ['asc', 'desc']) {
            columns.sort.set({ key: 'name', direction });
            await frame();
            shown.push(read());
          }
          columns.sort.set(null);
          text.data = old;
          style.remove();
          app.columns = defs;
          window.ng.applyChanges(app);
          columns.widths.set(widths);
          await frame();
          return { idle, shown };
        },
        { tableWidth, title },
      );
      check(
        `sort arrow keeps the column widths in automatic layout (${title}, ${tableWidth})`,
        r.shown.every(
            (s) =>
              s.widths.every((w, i) => Math.abs(w - r.idle.widths[i]) < 0.1) &&
              s.height === r.idle.height &&
              s.left > r.idle.left + 10 === r.idle.oneLine &&
              (s.fits || s.ellipsis),
          ),
        JSON.stringify(r),
      );
    }
  }
}

/** Automatic layout: the widths follow the first rows and stay, whatever is rendered while scrolling. */
async function scrollInAutoLayout(page) {
  console.log('\nScrolling in automatic layout');
  for (const tableWidth of ['auto', '100%', '700px']) {
    for (const widths of ['none', 'some', 'all']) {
      // A fresh page for every case.
      await page.reload();
      await page.waitForSelector('tbody tr[aria-rowindex]');
      await settle(page);
      const r = await page.evaluate(
        async ({ tableWidth, mode }) => {
          const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const vp = document.querySelector('cdk-virtual-scroll-viewport');
          const table = vp.querySelector('table');
          const columns = window.ng.getDirectives(table).find((d) => d.resizeColumn);
          const app = window.ng.getComponent(document.querySelector('app-root'));
          const defs = app.columns;
          app.columns = defs.map(({ width, ...def }) =>
            mode === 'all' ? { ...def, width: width ?? 300 } : mode === 'some' && def.key === 'num' ? { ...def, width } : def,
          );
          const style = document.createElement('style');
          style.textContent = `body table.grid { table-layout: auto; width: ${tableWidth}; }`;
          document.head.append(style);
          vp.scrollTop = 0;
          window.ng.applyChanges(app);
          await frame();
          columns.reset();
          await frame();
          // What the browser would do with the rows that are rendered now.
          const natural = () => {
            const box = document.createElement('div');
            box.style.cssText = `position: absolute; visibility: hidden; width: ${vp.clientWidth}px`;
            const copy = table.cloneNode(true);
            box.append(copy);
            document.body.append(box);
            copy.style.width = copy.style.tableLayout = '';
            for (const e of copy.querySelectorAll('thead th')) {
              const own = columns.effectiveWidths()[e.dataset.dhColumn];
              e.style.width = own ? `${own}px` : '';
            }
            const result = read(copy);
            box.remove();
            return result;
          };
          const read = (t = table) => [...t.querySelectorAll('thead th')].map((e) => +e.getBoundingClientRect().width.toFixed(2));
          const start = read();
          const naturalStart = natural();
          let drift = 0;
          let naturalDrift = 0;
          const diff = (a, b) => Math.max(...a.map((w, i) => Math.abs(w - b[i])));
          for (let i = 0; i < 25; i++) {
            vp.scrollTop += 400;
            await frame();
            drift = Math.max(drift, diff(read(), start));
            naturalDrift = Math.max(naturalDrift, diff(natural(), naturalStart));
          }
          columns.setColumnVisible('amount', false);
          await frame();
          const hidden = diff(read(), natural());
          columns.setColumnVisible('amount', true);
          await frame();
          const result = { start, naturalStart, hidden, drift, naturalDrift, saved: columns.widths(), overflow: vp.scrollWidth - vp.clientWidth };
          return result;
        },
        { tableWidth, mode: widths },
      );
      const name = `(${widths} widths defined, table ${tableWidth})`;
      check(`column widths stay while scrolling ${name}`, r.drift < 0.1, JSON.stringify(r));
      check(`the test rows would change them ${name}`, widths === 'all' || r.naturalDrift > 1, `${r.naturalDrift}`);
      if (widths !== 'all') {
        check(
          `start with the widths of the automatic layout ${name}`,
          r.start.every((w, i) => near(w, r.naturalStart[i], 0.1)),
        );
        check(`a hidden column leaves its room to the others ${name}`, r.hidden < 0.1, `${r.hidden}`);
      }
      check(`nothing is stored as a user width ${name}`, Object.keys(r.saved).length === 0);
    }
  }
}

/** Titles that get their text after the arrow was placed (bindings, translations). */
async function lateTitle(page) {
  console.log('\nLate title');
  await page.reload();
  await page.waitForSelector('tbody tr[aria-rowindex]');
  const gaps = await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const table = document.querySelector('cdk-virtual-scroll-viewport table');
    const columns = window.ng.getDirectives(table).find((d) => d.resizeColumn);
    const th = table.querySelector('th[data-dh-column="name"]');
    const text = [...th.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    const result = [];
    for (const title of ['Name', 'Ein Name', 'Nachname']) {
      text.data = '';
      columns.sort.set(null);
      await frame();
      columns.sort.set({ key: 'name', direction: 'asc' });
      // Like after creating the cell: the arrow is behind the text node, which is still empty.
      th.querySelector('.dh-sort-indicator').before(text);
      await frame();
      text.data = title;
      await frame();
      const range = document.createRange();
      range.selectNodeContents(text);
      result.push(range.getBoundingClientRect().left - th.querySelector('.dh-sort-indicator').getBoundingClientRect().right);
    }
    columns.sort.set(null);
    return result;
  });
  check('the arrow is in front of a title that comes later', gaps.every((g) => near(g, 4)), gaps.join(', '));
}

/** Fitting columns to their content, like in Excel. */
async function autoFit(page) {
  console.log('\nAuto fit');
  await page.reload();
  await page.waitForSelector('tbody tr[aria-rowindex]');
  await page.evaluate(() => (document.querySelector('cdk-virtual-scroll-viewport').scrollTop = 3000));
  await settle(page, 300);
  const read = () =>
    page.evaluate(() => {
      const vp = document.querySelector('cdk-virtual-scroll-viewport');
      // Room between the text and the padding, and the number of lines.
      const space = (cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const s = getComputedStyle(cell);
        const c = cell.getBoundingClientRect();
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        return {
          room: c.right - parseFloat(s.paddingRight) - Math.max(...rects.map((r) => r.right)),
          lines: Math.round(range.getBoundingClientRect().height / 19.6),
        };
      };
      const rows = [...vp.querySelectorAll('tbody tr[aria-rowindex]')];
      const column = (key) => {
        const i = [...vp.querySelectorAll('thead th')].findIndex((th) => th.dataset.dhColumn === key);
        const cells = rows.map((tr) => space(tr.children[i]));
        return { room: Math.min(...cells.map((c) => c.room)), lines: Math.max(...cells.map((c) => c.lines)) };
      };
      return {
        name: column('name'),
        amount: column('amount'),
        cut: [...vp.querySelectorAll('thead .dh-col-title-cut')].map((th) => th.dataset.dhColumn),
        scrollTop: vp.scrollTop,
        overflow: vp.scrollWidth - vp.clientWidth,
        tables: document.querySelectorAll('cdk-virtual-scroll-viewport table').length,
      };
    });
  await resize(page, 'name', -90);
  await resize(page, 'amount', 120);
  const before = await layout(page);
  const top0 = await read();
  check('narrow column wraps before', top0.name.lines > 1, JSON.stringify(top0));

  const box = await headerBox(page, 'name');
  await page.mouse.dblclick(box.x + box.width - 3, box.y + box.height / 2);
  await settle(page, 350);
  const one = await layout(page);
  let r = await read();
  check('double click on the border: one line, no spare room', r.name.lines === 1 && r.name.room >= 0 && r.name.room < 25, JSON.stringify(r));
  check('… only this column changes', near(one.widths.amount, before.widths.amount) && near(one.widths.num, before.widths.num), JSON.stringify(one.widths));

  await page.click('[data-test=autofit-columns]');
  await settle(page, 350);
  const all = await layout(page);
  r = await read();
  check('all columns: no line breaks in the short ones, no title cut off', r.name.lines === 1 && r.amount.lines === 1 && !r.cut.length, JSON.stringify(r));
  check('the long column gets the free room, no sideways scrolling', all.widths.text > 600 && r.overflow === 0 && aligned(all), JSON.stringify(all.widths));
  check('no copy of the table is left', r.tables === 1);
  check('the widths are stored', near(storedWidths(all).name, all.widths.name), JSON.stringify(storedWidths(all)));
  await page.click('[data-test=reset-columns]');
  await settle(page, 350);
  const reset = await layout(page);
  check('reset goes back to the defined widths', near(reset.widths.name, 150) && reset.stored === null, JSON.stringify(reset.widths));
}

async function gripAndSort(page) {
  console.log('\nDrag symbol and sorting');
  // Text column: wide, so there is room. Hovering tells sorting (title) and dragging (rest) apart.
  const grip = await page.evaluate(() => {
    const th = document.querySelector('thead th[data-dh-column="text"]');
    const g = th.querySelector('.dh-drag-grip');
    return {
      right: th.getBoundingClientRect().right - g.getBoundingClientRect().right,
      visibility: getComputedStyle(g).visibility,
    };
  });
  check('drag symbol at the right where there is room', grip.right > 0 && grip.right < 30 && grip.visibility === 'visible', JSON.stringify(grip));
  const hover = async (x) => {
    const box = await headerBox(page, 'name');
    await page.mouse.move(box.x + (x < 0 ? box.width + x : x), box.y + box.height / 2);
    await settle(page, 350);
    return page.evaluate(() => {
      const th = document.querySelector('thead th[data-dh-column="name"]');
      return {
        cursor: getComputedStyle(th).cursor,
        arrow: +getComputedStyle(th.querySelector('.dh-sort-indicator'), '::after').opacity,
      };
    });
  };
  const onTitle = await hover(20);
  check('over the title: pointer cursor and arrow', onTitle.cursor === 'pointer' && onTitle.arrow > 0.5, JSON.stringify(onTitle));
  const beside = await hover(-30);
  check('next to the title: drag cursor, no arrow', beside.cursor === 'move' && beside.arrow === 0, JSON.stringify(beside));

  // The app's own cursors do not hide that a click sorts; a button in the cell keeps its own.
  for (const [tag, expected] of [['span', 'pointer'], ['button', 'help']]) {
    const point = await page.evaluate(async (tag) => {
      const th = document.querySelector('thead th[data-dh-column="name"]');
      const text = [...th.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      const box = document.createElement(tag);
      box.id = 'own-cursor';
      box.style.cursor = 'help';
      box.textContent = 'Name';
      text.replaceWith(box);
      window.restoreTitle = () => box.replaceWith(text);
      const style = document.createElement('style');
      style.id = 'own-cursor-style';
      style.textContent = 'body app-root table.grid.grid.grid thead th { cursor: help; }';
      document.head.append(style);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = box.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, tag);
    await page.mouse.move(point.x - 2, point.y);
    await page.mouse.move(point.x, point.y);
    await settle(page, 200);
    const cursor = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return `${el.id}: ${getComputedStyle(el).cursor}`;
    }, point);
    check(`cursor over a title in a <${tag}> with its own cursor`, cursor === `own-cursor: ${expected}`, cursor);
    await page.mouse.move(700, 600);
    await page.evaluate(() => {
      window.restoreTitle();
      document.getElementById('own-cursor-style').remove();
    });
  }

  // Once across the cell: one change to sorting and one back, although the title moves.
  for (const align of ['left', 'center', 'right']) {
    const style = await page.addStyleTag({ content: `thead th { text-align: ${align} !important; }` });
    const box = await headerBox(page, 'name');
    for (const direction of [1, -1]) {
      const states = [];
      for (let i = 0; i <= box.width - 20; i += 2) {
        await page.mouse.move(direction > 0 ? box.x + 10 + i : box.x + box.width - 10 - i, box.y + box.height / 2);
        states.push(await page.evaluate(() => document.querySelector('th.dh-sort-hover') !== null));
      }
      const changes = states.filter((s, i) => i > 0 && s !== states[i - 1]).length;
      check(`hovering across the title does not flicker (${align}, ${direction > 0 ? '→' : '←'})`, changes <= 2, `${changes} changes`);
    }
    await page.mouse.move(700, 600);
    await style.evaluate((el) => el.remove());
  }

  // Titles of different shape and width: the arrow is in front of them, level with the first line,
  // inside the cell, and showing it changes neither the height of the header nor the wrapping.
  const titles = {
    text: 'Startdatum',
    block: '<div>Startdatum</div>',
    flex: '<div style="display:flex"><span>Startdatum</span></div>',
    words: 'Geplantes Startdatum',
  };
  for (const align of ['left', 'center', 'right']) {
    for (const [title, html] of Object.entries(titles)) {
      for (const width of [300, 125, 80]) {
        const r = await page.evaluate(
          async ({ html, width, align }) => {
            const th = document.querySelector('thead th[data-dh-column="name"]');
            const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const columns = window.ng.getDirectives(th.closest('table')).find((d) => d.resizeColumn);
            const text = [...th.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
            const box = document.createElement('span');
            box.style.display = 'contents';
            box.innerHTML = html;
            text.replaceWith(box);
            const style = document.createElement('style');
            style.textContent = `thead th { font-size: 18px; text-align: ${align} !important; }
              .dh-sort-animate, .dh-sort-animate * { transition: none !important; }`;
            document.head.append(style);
            const before = columns.widths();
            columns.sort.set(null);
            columns.resizeColumn('name', width);
            await frame();
            await frame();
            const read = () => {
              const indicator = th.querySelector('.dh-sort-indicator');
              const walker = document.createTreeWalker(box, 4);
              const range = document.createRange();
              range.selectNodeContents(walker.nextNode());
              const t = range.getClientRects()[0];
              const i = indicator.getBoundingClientRect();
              const c = th.getBoundingClientRect();
              const s = getComputedStyle(th);
              return {
                height: c.height,
                width: c.width,
                gap: t.left - i.right,
                off: (i.top + i.bottom - t.top - t.bottom) / 2,
                inside: i.left >= c.left + parseFloat(s.paddingLeft) - 1,
                left: t.left,
                full: t.right <= c.right - parseFloat(s.paddingRight) + 1,
                cut: s.textOverflow !== 'clip' && s.overflowX === 'hidden',
                opacity: +getComputedStyle(indicator, '::after').opacity,
              };
            };
            const idle = read();
            // Like hovering, without depending on the position of the pointer.
            columns.sort.set({ key: 'name', direction: 'asc' });
            await frame();
            await frame();
            const shown = read();
            columns.sort.set(null);
            box.replaceWith(text);
            style.remove();
            columns.widths.set(before);
            await frame();
            await frame();
            return { idle, shown };
          },
          { html, width, align },
        );
        const { idle, shown } = r;
        check(
          `sort arrow in front of the title (${title}, ${align}, ${width}px)`,
          Math.abs(shown.gap - 4) < 1.5 &&
            Math.abs(shown.off) < 1.5 &&
            shown.inside &&
            (shown.full || shown.cut) &&
            idle.opacity === 0 &&
            shown.opacity === 1 &&
            idle.height === shown.height &&
            Math.abs(shown.width - width) < 1,
          JSON.stringify(r),
        );
      }
    }
  }

  let sort = await ariaSort(page);
  check(
    'only sortable columns get aria-sort',
    sort.num === null && sort.text === null && sort.name === 'none' && sort.amount === 'none',
    JSON.stringify(sort),
  );

  // Scroll away first: sorting jumps back to the top.
  await page.evaluate(() => {
    const vp = document.querySelector('cdk-virtual-scroll-viewport');
    vp.scrollTop = vp.scrollHeight / 2;
  });
  await settle(page, 300);
  const name = await headerBox(page, 'name');
  const clickName = () => page.mouse.click(name.x + 20, name.y + name.height / 2);
  await clickName();
  await settle(page, 400);
  sort = await ariaSort(page);
  let names = await firstNames(page);
  const top = await page.evaluate(() => document.querySelector('cdk-virtual-scroll-viewport').scrollTop);
  check('click sorts ascending', sort.name === 'ascending', JSON.stringify(sort));
  check('rows are sorted and shown from the top', names[0] === 'Anna #0' && names[1] === 'Anna #10' && top === 0, `${names} @${top}`);
  check(
    'the sorting is not stored',
    !(await layout(page)).stored?.includes('sort'),
  );

  await clickName();
  await settle(page, 400);
  names = await firstNames(page);
  check('second click sorts descending', (await ariaSort(page)).name === 'descending' && names[0] === 'Jonas #999999', names.join(','));

  await clickName();
  await settle(page, 400);
  names = await firstNames(page);
  check('third click removes the sorting', (await ariaSort(page)).name === 'none' && names[1] === 'Ben #1', names.join(','));
  sort = await ariaSort(page);

  const text = await headerBox(page, 'text');
  await page.mouse.click(text.x + 30, text.y + text.height / 2);
  await settle(page, 300);
  check('click on a column that is not sortable changes nothing', same(await ariaSort(page), sort));

  await page.focus('thead th[data-dh-column="amount"]');
  await page.keyboard.press('Enter');
  await settle(page, 400);
  check('Enter on a focused header sorts', (await ariaSort(page)).amount === 'ascending');

  // Dragging a sortable header moves it, but must not sort.
  const amount = await headerBox(page, 'amount');
  const num = await headerBox(page, 'num');
  await drag(page, { x: amount.x + 30, y: amount.y + amount.height / 2 }, { x: num.x + 5, y: num.y + num.height / 2 });
  const l = await layout(page);
  check(
    'dragging a header does not sort',
    l.order[0] === 'amount' && (await ariaSort(page)).amount === 'ascending',
    `${l.order.join(',')} ${(await ariaSort(page)).amount}`,
  );
  await page.click('[data-test=reset-columns]');
  await settle(page, 400);
  check('reset removes the sorting', (await ariaSort(page)).amount === 'none');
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
await page.evaluate(() => localStorage.removeItem('demo-table'));
await page.reload();
await page.waitForSelector('tbody tr[aria-rowindex]');
await settle(page, 300);

try {
  await basics(page);
  await resizing(page);
  await reordering(page);
  await keyboard(page);
  await heights(page);
  await persistence(page);
  await visibility(page);
  await variants(page);
  await reset(page);
  await filling(page);
  await gripAndSort(page);
  await sortInAutoLayout(page);
  await scrollInAutoLayout(page);
  await lateTitle(page);
  await autoFit(page);
} finally {
  console.log('');
  check('no console errors or warnings', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
