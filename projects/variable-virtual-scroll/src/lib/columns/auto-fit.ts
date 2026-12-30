/** Room for the sort arrow in front of the title (see `dynamic-height.css`). */
const ARROW_SPACE = 16;

/** Classes that make a title give way to the arrow; without them, the title has its natural width. */
const TITLE_CLASSES = ['dh-sort-shown', 'dh-sort-reserved', 'dh-sort-animate', 'dh-col-title-cut', 'dh-col-title-tiny'];

/**
 * Width in px (border box) that each column needs to show the title and the rendered cells
 * without line breaks. Measured in an invisible copy next to the table, so that the app's styles
 * apply and the table itself (scroll position, observers) is not touched.
 */
export function naturalColumnWidths(table: HTMLTableElement): Record<string, number> {
  const doc = table.ownerDocument;
  const copy = table.cloneNode(true) as HTMLTableElement;
  for (const el of Array.from(copy.querySelectorAll('[name], [id], iframe, video, audio'))) {
    // Two checked radio buttons with the same name would uncheck the one in the table.
    el.removeAttribute('name');
    el.removeAttribute('id');
    el.removeAttribute('src');
  }
  copy.removeAttribute('id');
  for (const row of Array.from(copy.querySelectorAll('tr'))) {
    if (row.closest('table') !== copy) continue;
    // Detail rows, status and placeholder rows do not belong to one column.
    if (Array.from(row.cells).some((cell) => cell.colSpan > 1) || !row.cells.length) row.remove();
  }
  const headers = Array.from(copy.querySelectorAll<HTMLElement>('th[data-dh-column], td[data-dh-column]'));
  for (const th of headers) {
    th.classList.remove(...TITLE_CLASSES);
    th.style.width = '';
  }
  for (const [name, value] of [
    ['width', 'max-content'],
    ['min-width', '0'],
    ['max-width', 'none'],
    ['table-layout', 'auto'],
  ]) {
    copy.style.setProperty(name, value, 'important');
  }

  const box = doc.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  box.style.cssText =
    'position:absolute;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict';
  box.append(copy);
  table.after(box);
  const result: Record<string, number> = {};
  try {
    // The title alone needs room for the arrow; wider cells leave it anyway.
    const all = headers.map((th) => th.getBoundingClientRect().width);
    for (const body of Array.from(copy.tBodies)) body.style.display = 'none';
    headers.forEach((th, i) => {
      const title = th.getBoundingClientRect().width + (th.classList.contains('dh-col-sortable') ? ARROW_SPACE : 0);
      result[th.dataset['dhColumn']!] = Math.ceil(Math.max(all[i], title));
    });
  } finally {
    box.remove();
  }
  return result;
}

/**
 * Limits `natural` to `limit`. If the table is then narrower than `available`, the columns that
 * were cut off share the rest.
 */
export function limitWidths(
  natural: Readonly<Record<string, number>>,
  limit: number,
  available: number,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of Object.keys(natural)) result[key] = Math.min(natural[key], limit);
  let cut = Object.keys(natural).filter((key) => natural[key] > limit);
  let rest = Math.floor(available) - Object.values(result).reduce((sum, w) => sum + w, 0);
  while (cut.length && rest >= cut.length) {
    const share = Math.floor(rest / cut.length);
    for (const key of cut) {
      const more = Math.min(share, natural[key] - result[key]);
      result[key] += more;
      rest -= more;
    }
    cut = cut.filter((key) => natural[key] > result[key]);
  }
  return result;
}
