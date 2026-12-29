import type { ColumnsDirective } from './columns.directive';
import { MIN_COLUMN_WIDTH, type SortDirection } from './columns-state';

/** `aria-valuemax` of a resize handle without `maxWidth` (the ARIA default would be 100). */
const NO_MAX_WIDTH = 10_000;

/** Movement in px before a press on a header cell turns into a drag. */
const DRAG_THRESHOLD = 4;
/** Distance to the container edge (px) at which a column drag scrolls horizontally. */
const AUTO_SCROLL_EDGE = 40;
/** Horizontal auto-scroll speed (px per frame) with the pointer at the container edge. */
const AUTO_SCROLL_MAX_SPEED = 18;
/** Width change per arrow key press (px), and with Shift. */
const KEY_STEP = 10;
const KEY_STEP_LARGE = 50;

/** A press on these elements inside a header cell does not start a column drag. */
const INTERACTIVE = 'input, button, select, textarea, a[href], label, [contenteditable]';

/** Space between title, sort arrow and drag symbol (px); `margin-left` of `.dh-sort-indicator`. */
const INDICATOR_GAP = 4;

/** Where the sort arrow goes and whether the drag symbol shows, see `measurePlacement`. */
interface HeaderPlacement {
  /** After the title in the text, at a position in the cell (px), or at its right edge. */
  arrow: 'inline' | 'end' | { left: number; top: number };
  grip: boolean;
}

/**
 * Pointer and keyboard behavior of one header cell, created by `ColumnsDirective.attachHeader`:
 * - a resize handle on the right edge (drag, double click or Enter = reset, arrow keys) and a zone on
 *   the left edge that resizes the column before it, so the grip area sits centered on the
 *   column border,
 * - dragging the cell to another column position (with ghost and drop line, Escape cancels,
 *   Alt + arrow keys on the focused cell),
 * - sorting on click, Enter or Space (sortable columns only), with `aria-sort` and an
 *   indicator after the label.
 *
 * Plain DOM code: it runs outside change detection and only calls into `ColumnsDirective`.
 */
export class HeaderCellBehavior {
  private readonly handle: HTMLElement | null = null;
  /** Drag symbol at the right of the cell, hidden without room for it (reorderable columns only). */
  private readonly grip: Element | null = null;
  /** Sort arrow after the label, created when the column becomes sortable. */
  private indicator: HTMLElement | null = null;
  private sortable = false;
  /** Whether this behavior added the `tabindex` (removed again on destroy). */
  private addedTabIndex = false;
  /** Left edge: resizes the previous column (`previousKey`). */
  private readonly startEdge: HTMLElement;
  private previousKey: string | null = null;
  private readonly cleanup: (() => void)[] = [];
  private gesture: (() => void) | null = null;

  constructor(
    private readonly columns: ColumnsDirective,
    private readonly key: string,
    private readonly el: HTMLElement,
  ) {
    const def = columns.def(key);
    el.classList.add('dh-col-header');
    el.dataset['dhColumn'] = key;

    if (def?.resizable !== false) {
      const handle = el.ownerDocument.createElement('span');
      handle.className = 'dh-resize-handle';
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-orientation', 'vertical');
      handle.setAttribute('aria-label', columns.labels.resizeColumn(this.columnName()));
      handle.tabIndex = 0;
      el.appendChild(handle);
      this.handle = handle;
      this.listen(handle, 'pointerdown', (e) => this.startResize(e as PointerEvent, handle));
      this.listen(handle, 'dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        columns.resetColumnWidth(key);
      });
      this.listen(handle, 'keydown', (e) => this.resizeByKey(e as KeyboardEvent));
      // A click on the handle must not reach the header (e.g. sorting).
      this.listen(handle, 'click', (e) => e.stopPropagation());
    }

    const edge = el.ownerDocument.createElement('span');
    edge.className = 'dh-resize-handle-start';
    edge.setAttribute('aria-hidden', 'true');
    edge.hidden = true;
    el.appendChild(edge);
    this.startEdge = edge;
    this.listen(edge, 'pointerdown', (e) => {
      if (this.previousKey)
        columns.behaviorOf(this.previousKey)?.startResize(e as PointerEvent, edge);
    });
    this.listen(edge, 'dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.previousKey) columns.resetColumnWidth(this.previousKey);
    });
    this.listen(edge, 'click', (e) => e.stopPropagation());

    if (def?.reorderable !== false) {
      el.classList.add('dh-col-reorderable');
      this.ensureFocusable();
      // A description, not `aria-roledescription`: that would replace "column header".
      el.setAttribute('aria-description', columns.labels.movableColumn);
      el.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight');
      this.grip = createGrip(el.ownerDocument);
      el.prepend(this.grip);
      this.listen(el, 'pointerdown', (e) => this.startDrag(e as PointerEvent));
      this.listen(el, 'keydown', (e) => this.moveByKey(e as KeyboardEvent));
    }

    this.listen(el, 'pointermove', (e) => this.updateSortHover(e as PointerEvent));
    this.listen(el, 'pointerleave', () => el.classList.remove('dh-sort-hover'));
    this.listen(el, 'click', (e) => this.sortByClick(e as MouseEvent));
    this.listen(el, 'keydown', (e) => this.sortByKey(e as KeyboardEvent));
  }

  /** Called by `ColumnsDirective` when sortability or the sort state changed. */
  updateSort(sortable: boolean, direction: SortDirection | null): void {
    this.sortable = sortable;
    this.el.classList.toggle('dh-col-sortable', sortable);
    if (!sortable) {
      this.el.removeAttribute('aria-sort');
      this.indicator?.remove();
      this.indicator = null;
      return;
    }
    this.ensureFocusable();
    const ariaSort = direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none';
    if (this.el.getAttribute('aria-sort') !== ariaSort) this.el.setAttribute('aria-sort', ariaSort);
    if (!this.indicator) {
      this.indicator = this.el.ownerDocument.createElement('span');
      this.indicator.className = 'dh-sort-indicator';
      this.indicator.setAttribute('aria-hidden', 'true');
    }
    if (!this.indicator.isConnected) {
      // After the label, in front of the handles (those are positioned absolutely).
      this.el.insertBefore(this.indicator, this.handle ?? this.startEdge);
    }
    this.indicator.dataset['direction'] = direction ?? 'none';
  }

  /** @internal Puts the arrow in its default place, right after the title (before measuring). */
  resetPlacement(): void {
    const indicator = this.indicator;
    if (!indicator) return;
    indicator.classList.remove('dh-sort-indicator-end');
    indicator.style.left = indicator.style.top = '';
  }

  /**
   * @internal Finds out where the arrow fits and whether there is room for the drag symbol. Only
   * reads the layout; `applyPlacement` writes, so all header cells can be measured in one go.
   */
  measurePlacement(): HeaderPlacement {
    const rects = textRects(this.el);
    if (!rects.length) return { arrow: 'inline', grip: true };
    const cell = this.el.getBoundingClientRect();
    const last = rects.reduce((a, b) => (b.bottom > a.bottom ? b : a));
    let occupied = Math.max(...rects.map((r) => r.right));
    let arrow: HeaderPlacement['arrow'] = 'inline';
    const own = this.indicator?.getBoundingClientRect();
    if (own?.height) {
      if ((own.top + own.bottom) / 2 < last.bottom && own.right <= cell.right) {
        occupied = Math.max(occupied, own.right);
      } else {
        // Below the title (a block element, or it fills the line) or outside the cell.
        const lineRight = Math.max(...rects.filter((r) => r.bottom > last.top).map((r) => r.right));
        const left = lineRight + INDICATOR_GAP;
        if (left + own.width <= cell.right) {
          arrow = {
            // The indicator has a margin of INDICATOR_GAP on its left.
            left: lineRight - cell.left - this.el.clientLeft,
            top: (last.top + last.bottom - own.height) / 2 - cell.top - this.el.clientTop,
          };
          occupied = Math.max(occupied, left + own.width);
        } else {
          arrow = 'end';
          occupied = cell.right;
        }
      }
    }
    const grip = this.grip?.getBoundingClientRect();
    return { arrow, grip: !grip || grip.left >= occupied + INDICATOR_GAP };
  }

  /** @internal See `measurePlacement`. */
  applyPlacement({ arrow, grip }: HeaderPlacement): void {
    this.grip?.classList.toggle('dh-drag-grip-hidden', !grip);
    if (!this.indicator || arrow === 'inline') return;
    if (arrow === 'end') {
      this.indicator.classList.add('dh-sort-indicator-end');
    } else {
      this.indicator.style.left = `${arrow.left}px`;
      this.indicator.style.top = `${arrow.top}px`;
    }
  }

  /** @internal Whether this column has a resize handle. */
  get resizable(): boolean {
    return this.handle != null;
  }

  /**
   * Called by `ColumnsDirective` after the order changed: the left edge resizes the column that is
   * rendered before this one (if that one is resizable).
   */
  setPreviousColumn(key: string | null): void {
    this.previousKey = key;
    this.startEdge.hidden = key == null;
  }

  /** Called by `ColumnsDirective` whenever the widths were applied. */
  update(width: number | undefined): void {
    const handle = this.handle;
    if (!handle) return;
    const def = this.columns.def(this.key);
    // A focusable separator needs a current value; without a set width it is the shown one.
    const now = Math.round(width ?? this.el.getBoundingClientRect().width);
    const min = def?.minWidth ?? MIN_COLUMN_WIDTH;
    const max = def?.maxWidth ?? Math.max(NO_MAX_WIDTH, now);
    setAttr(handle, 'aria-valuenow', String(now));
    setAttr(handle, 'aria-valuetext', `${now} px`);
    setAttr(handle, 'aria-valuemin', String(min));
    setAttr(handle, 'aria-valuemax', String(max));
    setAttr(handle, 'aria-label', this.columns.labels.resizeColumn(this.columnName()));
  }

  /** Text of the header cell (for labels), or the column key if it has none. */
  columnName(): string {
    return this.el.textContent?.replace(/\s+/g, ' ').trim() || this.key;
  }

  destroy(): void {
    this.gesture?.();
    for (const fn of this.cleanup) fn();
    this.cleanup.length = 0;
    this.handle?.remove();
    this.startEdge.remove();
    this.grip?.remove();
    this.indicator?.remove();
    this.el.classList.remove('dh-col-header', 'dh-col-reorderable', 'dh-col-sortable', 'dh-sort-hover');
    this.el.removeAttribute('aria-sort');
    this.el.removeAttribute('aria-description');
    this.el.removeAttribute('aria-keyshortcuts');
    if (this.addedTabIndex) this.el.removeAttribute('tabindex');
    delete this.el.dataset['dhColumn'];
  }

  // ------------------------------------------------------------------------------ sort

  private sortByClick(e: MouseEvent): void {
    if (!this.sortable || e.defaultPrevented || e.button !== 0) return;
    const target = e.target as Element | null;
    if (target?.closest('.dh-resize-handle, .dh-resize-handle-start') || target?.closest(INTERACTIVE)) {
      return;
    }
    this.columns.toggleSort(this.key);
  }

  /**
   * Over the title or the arrow, the cell shows that a click sorts (`dh-sort-hover`: arrow and
   * pointer cursor); next to them, that it can be dragged. The title can be a bare text node,
   * which CSS `:hover` cannot match.
   */
  private updateSortHover(e: PointerEvent): void {
    const onHandle = (e.target as Element | null)?.closest('.dh-resize-handle, .dh-resize-handle-start');
    const hover =
      this.sortable &&
      !onHandle &&
      [...textRects(this.el), ...(this.indicator ? [this.indicator.getBoundingClientRect()] : [])].some(
        (r) =>
          e.clientX >= r.left - INDICATOR_GAP &&
          e.clientX <= r.right + INDICATOR_GAP &&
          e.clientY >= r.top - INDICATOR_GAP &&
          e.clientY <= r.bottom + INDICATOR_GAP,
      );
    this.el.classList.toggle('dh-sort-hover', hover);
  }

  private sortByKey(e: KeyboardEvent): void {
    if (!this.sortable || e.target !== this.el || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    this.columns.toggleSort(this.key);
  }

  private ensureFocusable(): void {
    if (!this.el.hasAttribute('tabindex')) {
      this.el.tabIndex = 0;
      this.addedTabIndex = true;
    }
  }

  // ------------------------------------------------------------------------------ resize

  /** @internal `handle` receives the pointer capture: own handle or the next column's left edge. */
  startResize(e: PointerEvent, handle: HTMLElement | null = this.handle): void {
    if (e.button !== 0 || !this.handle || !handle) return;
    e.preventDefault();
    e.stopPropagation();
    this.gesture?.();

    const startX = e.clientX;
    // Displayed width: for the last column it can include the fill (see `fillLastColumn`).
    const startWidth = this.el.getBoundingClientRect().width;
    // Widths before the gesture: a cancelled resize (Escape, pointercancel) goes back to them.
    const before = this.columns.widths();
    // Widths are frozen and committed only once the pointer really moved: a plain click on
    // the handle changes nothing.
    let moved = false;
    let userStart = startWidth;
    let latest: number | null = null;
    let pending: number | null = null;
    let frame = 0;
    const doc = this.el.ownerDocument;
    const win = doc.defaultView ?? window;

    handle.setPointerCapture?.(e.pointerId);
    doc.documentElement.classList.add('dh-col-resizing');
    handle.classList.add('dh-active');

    const flush = () => {
      frame = 0;
      if (pending != null) this.columns.resizeColumn(this.key, pending, false);
      pending = null;
    };
    const listeners = new AbortController();
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved) {
        if (dx === 0) return;
        moved = true;
        this.columns.freezeWidths();
        userStart = this.columns.effectiveWidths()[this.key] ?? startWidth;
      }
      pending = latest = resizedWidth(startWidth, userStart, startWidth + dx);
      if (!frame) frame = win.requestAnimationFrame(flush);
    };
    const end = (drop: boolean) => {
      if (listeners.signal.aborted) return;
      listeners.abort();
      const commit = drop && moved;
      win.cancelAnimationFrame(frame);
      if (commit) flush();
      handle.releasePointerCapture?.(e.pointerId);
      doc.documentElement.classList.remove('dh-col-resizing');
      handle.classList.remove('dh-active');
      this.gesture = null;
      if (commit && latest != null) this.columns.resizeColumn(this.key, latest, true);
      else if (moved && !commit) this.columns.widths.set(before);
    };
    const opts = { signal: listeners.signal };
    handle.addEventListener('pointermove', onMove, opts);
    handle.addEventListener('pointerup', () => end(true), opts);
    handle.addEventListener('pointercancel', () => end(false), opts);
    // The browser took the capture away (e.g. the element left the DOM): the gesture is over.
    handle.addEventListener('lostpointercapture', () => end(true), opts);
    doc.addEventListener(
      'keydown',
      (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          end(false);
        }
      },
      { signal: listeners.signal, capture: true },
    );
    this.gesture = () => end(false);
  }

  private resizeByKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      // Like a double click: back to the defined width.
      e.preventDefault();
      e.stopPropagation();
      this.columns.resetColumnWidth(this.key);
      return;
    }
    const dir = arrowDirection(e);
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    this.columns.freezeWidths();
    const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const displayed = this.el.getBoundingClientRect().width;
    const user = this.columns.effectiveWidths()[this.key] ?? displayed;
    // Narrower: from the width the user set (the last column may show more, see `fillLastColumn`).
    this.columns.resizeColumn(this.key, (dir < 0 ? Math.min(user, displayed) : displayed) + dir * step, true);
  }

  // ------------------------------------------------------------------------------ reorder

  private startDrag(e: PointerEvent): void {
    if (e.button !== 0 || this.gesture) return;
    const target = e.target as Element | null;
    if (
      target?.closest('.dh-resize-handle, .dh-resize-handle-start') ||
      target?.closest(INTERACTIVE)
    ) {
      return;
    }

    const doc = this.el.ownerDocument;
    const win = doc.defaultView ?? window;
    const startX = e.clientX;
    const startY = e.clientY;
    const container = this.columns.scrollContainer();
    let dragging = false;
    let ghost: HTMLElement | null = null;
    let indicator: HTMLElement | null = null;
    let insertion = -1;
    let lastX = startX;
    let lastY = startY;
    let scrollFrame = 0;
    let offsetX = 0;

    const begin = () => {
      dragging = true;
      this.el.setPointerCapture?.(e.pointerId);
      doc.documentElement.classList.add('dh-col-dragging');
      this.el.classList.add('dh-col-source');
      const rect = this.el.getBoundingClientRect();
      offsetX = startX - rect.left;
      ghost = createGhost(this.el, rect);
      indicator = doc.createElement('div');
      indicator.className = 'dh-drop-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      doc.body.append(ghost, indicator);
    };

    const update = () => {
      if (!ghost || !indicator) return;
      ghost.style.transform = `translate(${lastX - offsetX}px, ${lastY - ghost.offsetHeight / 2}px)`;
      const headers = this.columns.orderedHeaders();
      const rects = headers.map((h) => h.el.getBoundingClientRect());
      insertion = rects.findIndex((r) => lastX < r.left + r.width / 2);
      if (insertion < 0) insertion = rects.length;
      const box = container.getBoundingClientRect();
      const x =
        insertion < rects.length
          ? rects[insertion].left
          : (rects[rects.length - 1]?.right ?? box.left);
      const clampedX = Math.min(box.right - 1, Math.max(box.left, x));
      indicator.style.transform = `translate(${clampedX - 1}px, ${box.top}px)`;
      indicator.style.height = `${container.clientHeight || box.height}px`;
    };

    const autoScroll = () => {
      scrollFrame = 0;
      if (!dragging) return;
      const box = container.getBoundingClientRect();
      let speed = 0;
      if (lastX < box.left + AUTO_SCROLL_EDGE)
        speed = -edgeSpeed(box.left + AUTO_SCROLL_EDGE - lastX);
      else if (lastX > box.right - AUTO_SCROLL_EDGE)
        speed = edgeSpeed(lastX - (box.right - AUTO_SCROLL_EDGE));
      if (speed) {
        const before = container.scrollLeft;
        container.scrollLeft += speed;
        if (container.scrollLeft !== before) update();
        scrollFrame = win.requestAnimationFrame(autoScroll);
      }
    };

    const onMove = (ev: PointerEvent) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!dragging) {
        if (Math.hypot(lastX - startX, lastY - startY) < DRAG_THRESHOLD) return;
        begin();
      }
      ev.preventDefault();
      update();
      if (!scrollFrame) scrollFrame = win.requestAnimationFrame(autoScroll);
    };

    const listeners = new AbortController();
    const end = (drop: boolean) => {
      if (listeners.signal.aborted) return;
      listeners.abort();
      win.cancelAnimationFrame(scrollFrame);
      this.gesture = null;
      if (!dragging) return;
      this.el.releasePointerCapture?.(e.pointerId);
      ghost?.remove();
      indicator?.remove();
      doc.documentElement.classList.remove('dh-col-dragging');
      this.el.classList.remove('dh-col-source');
      // The click that follows a drag must not trigger the header's own click handlers.
      suppressNextClick(doc);
      if (drop && insertion >= 0) this.columns.moveColumnToHeaderGap(this.key, insertion);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        end(false);
      }
    };

    const capture = { capture: true, signal: listeners.signal };
    doc.addEventListener('pointermove', onMove, capture);
    doc.addEventListener('pointerup', () => end(true), capture);
    doc.addEventListener('pointercancel', () => end(false), capture);
    doc.addEventListener('keydown', onKey, capture);
    // Released outside the window (Firefox sends no pointerup then, only lostpointercapture).
    this.el.addEventListener('lostpointercapture', () => end(true), { signal: listeners.signal });
    this.gesture = () => end(false);
  }

  private moveByKey(e: KeyboardEvent): void {
    if (!e.altKey || e.target !== this.el) return;
    const dir = arrowDirection(e);
    if (!dir) return;
    e.preventDefault();
    // One step among the rendered headers: columns without a header (not rendered) are
    // stepped over, otherwise nothing would move visibly.
    const visible = this.columns.orderedHeaders().map((h) => h.key);
    const i = visible.indexOf(this.key);
    if (i < 0 || (dir < 0 && i === 0) || (dir > 0 && i === visible.length - 1)) return;
    this.columns.moveColumnToHeaderGap(this.key, dir > 0 ? i + 2 : i - 1);
    const position = i + dir + 1;
    this.columns.announce(this.columns.labels.columnMoved(this.columnName(), position, visible.length));
    // Moving the element out of and back into the DOM drops the focus.
    this.el.focus({ preventScroll: true });
    this.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  private listen(target: EventTarget, type: string, fn: (e: Event) => void): void {
    target.addEventListener(type, fn);
    this.cleanup.push(() => target.removeEventListener(type, fn));
  }
}

/** Auto-scroll speed for a pointer `depth` px inside the edge zone (faster closer to the edge). */
function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function edgeSpeed(depth: number): number {
  return Math.ceil(Math.min(1, depth / AUTO_SCROLL_EDGE) * AUTO_SCROLL_MAX_SPEED);
}

/** 1 for ArrowRight, -1 for ArrowLeft, 0 for any other key. */
function arrowDirection(e: KeyboardEvent): number {
  return e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Boxes of the visible text in `el`, one per line and text node. */
function textRects(el: HTMLElement): DOMRect[] {
  const doc = el.ownerDocument;
  const range = doc.createRange();
  if (!range.getClientRects) return []; // jsdom
  const rects: DOMRect[] = [];
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  while (walker.nextNode()) {
    if (!walker.currentNode.textContent?.trim()) continue;
    range.selectNodeContents(walker.currentNode);
    rects.push(...Array.from(range.getClientRects()).filter((r) => r.width > 0));
  }
  return rects;
}

/** Six dots (2 × 3): the usual "drag me" symbol. Colored with `currentColor`. */
function createGrip(doc: Document): Element {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'dh-drag-grip');
  svg.setAttribute('viewBox', '0 0 10 16');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const cx of [2.5, 7.5]) {
    for (const cy of [3, 8, 13]) {
      const dot = doc.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', String(cx));
      dot.setAttribute('cy', String(cy));
      dot.setAttribute('r', '1.5');
      svg.appendChild(dot);
    }
  }
  return svg;
}

/** Floating copy of the header cell that follows the pointer. */
function createGhost(source: HTMLElement, rect: DOMRect): HTMLElement {
  const doc = source.ownerDocument;
  const style = getComputedStyle(source);
  const ghost = doc.createElement('div');
  ghost.className = 'dh-col-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  const label = doc.createElement('span');
  label.className = 'dh-col-ghost-label';
  label.textContent = source.textContent?.trim() ?? '';
  ghost.append(label, createGrip(doc));
  Object.assign(ghost.style, {
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    padding: style.padding,
    font: style.font,
    color: style.color,
    textAlign: style.textAlign,
    backgroundColor: style.backgroundColor === 'rgba(0, 0, 0, 0)' ? '' : style.backgroundColor,
    boxSizing: 'border-box',
  });
  return ghost;
}

function suppressNextClick(doc: Document): void {
  const stop = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  doc.addEventListener('click', stop, { capture: true, once: true });
  // If no click follows (pointer released outside), do not swallow a later one.
  setTimeout(() => doc.removeEventListener('click', stop, { capture: true }), 0);
}

/**
 * Width to store when a column is dragged from `displayed` to `desired`. Wider: what the user
 * sees. Narrower than displayed: the last column may show more than its own width (the fill,
 * see `fillLastColumn`), which must not be stored, so the result is at most `user`.
 */
export function resizedWidth(displayed: number, user: number, desired: number): number {
  return desired >= displayed ? desired : Math.min(user, desired);
}
