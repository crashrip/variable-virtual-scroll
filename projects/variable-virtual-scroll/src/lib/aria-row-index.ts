/**
 * Tells screen readers where the rendered items are in the whole list. Attributes are only
 * written when they change.
 *
 * - Tables (`container` inside a `<table>`): `aria-rowcount` on the `<table>` (header rows +
 *   data rows) and `aria-rowindex` (1-based, after the header rows) on the first element of
 *   each rendered item.
 * - Lists (`<ul>`, `<ol>`, `role="list"` or `role="feed"`): `aria-setsize` and
 *   `aria-posinset` (1-based) on the first element of each rendered item.
 * - Anything else: nothing.
 *
 * `totalUnknown` (more rows can be loaded): the total is written as `-1`, as ARIA defines it.
 */
export function writeAriaRowIndex(
  container: Element | null,
  dataLength: number,
  items: readonly { index: number }[],
  firstElements: readonly (Element | null)[],
  totalUnknown = false,
): void {
  if (!container) {
    return;
  }
  const table = container.closest('table');
  if (table) {
    const headerRows = table.tHead?.rows.length ?? 0;
    setAttr(table, 'aria-rowcount', totalUnknown ? '-1' : String(headerRows + dataLength));
    for (let k = 0; k < items.length; k++) {
      setAttr(firstElements[k], 'aria-rowindex', String(headerRows + items[k].index + 1));
    }
    return;
  }
  if (isList(container)) {
    const size = totalUnknown ? '-1' : String(dataLength);
    for (let k = 0; k < items.length; k++) {
      const el = firstElements[k];
      setAttr(el, 'aria-setsize', size);
      setAttr(el, 'aria-posinset', String(items[k].index + 1));
    }
  }
}

function isList(el: Element): boolean {
  const role = el.getAttribute('role');
  return el.tagName === 'UL' || el.tagName === 'OL' || role === 'list' || role === 'feed';
}

function setAttr(el: Element | null, name: string, value: string): void {
  if (el && el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}
