import type { EmbeddedViewRef, ViewContainerRef } from '@angular/core';
import { POSITION_TOLERANCE, positionTolerance } from './browser-rounding';

/** Vertical extent of one rendered item in client coordinates. */
export interface ItemBox {
  /** Absolute data index of the item. */
  index: number;
  /** Top edge; `Infinity` if the item has no element with a layout box. */
  top: number;
  /** Bottom edge; `-Infinity` if the item has no element with a layout box. */
  bottom: number;
  /** First element of the item with a layout box (e.g. its first `<tr>`). */
  first: Element | null;
  /**
   * Sum of the heights of the item's elements. Unlike positions, heights stay exact deep in
   * the document (see `computeItemHeights`).
   */
  own?: number;
}

/** Result of measuring all rendered items. */
export interface MeasureResult {
  /** Rendered items in index order, with their measured height. */
  items: { index: number; height: number }[];
  /** First element of each item (same order as `items`), for ARIA attributes. */
  firstElements: (Element | null)[];
  /** Space between the content wrapper top and the first item (e.g. `<thead>`), or `null`. */
  leading: number | null;
  /** Space between the last item and the content wrapper bottom (e.g. `<tfoot>`), or `null`. */
  trailing: number | null;
  /** Rounding error of positions at the measured depth, see `positionTolerance`. */
  tolerance: number;
}

/** How deep `collectBoxElements` descends into elements without a layout box. */
const MAX_DEPTH = 6;

/**
 * Collects the elements of a view that have a layout box. Comment and text nodes are skipped
 * (anchors of `ngTemplateOutlet`, `@if`, …). Elements without a box (`display: contents`,
 * e.g. a component host that renders `<tr>`s) are replaced by their children.
 */
export function collectBoxElements(nodes: ArrayLike<unknown>, out: Element[], depth = 0): void {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as Node | null;
    if (!node || node.nodeType !== 1 /* ELEMENT_NODE */) {
      continue;
    }
    const el = node as Element;
    if (el.getClientRects().length > 0) {
      out.push(el);
    } else if (depth < MAX_DEPTH) {
      collectBoxElements(el.children, out, depth + 1);
    }
  }
}

/**
 * Derives item heights from item boxes in index order.
 *
 * The height of an item is the distance from its top to the top of the next item that has
 * layout boxes. This includes border spacing and collapsed borders, and items made of several
 * `<tr>`s. The last item uses its own bottom edge. Items without boxes have height 0.
 *
 * If that distance differs from the item's own height (`own`) only by a rounding error of the
 * positions (`tolerance`, see `positionTolerance`), the exact own height is used. Otherwise
 * the measured row heights would change by fractions of a pixel from one measurement to the
 * next, and every correction would move the content a little (visible as text jitter in
 * Firefox).
 */
export function computeItemHeights(boxes: readonly ItemBox[], tolerance = POSITION_TOLERANCE): number[] {
  const heights = new Array<number>(boxes.length);
  let nextTop = NaN;
  for (let k = boxes.length - 1; k >= 0; k--) {
    const box = boxes[k];
    if (!Number.isFinite(box.top)) {
      heights[k] = 0;
      continue;
    }
    const extent = Math.max(0, box.bottom - box.top);
    const exact = box.own != null && Math.abs(box.own - extent) < tolerance ? box.own : extent;
    // The last item has no next item: its own extent is all there is.
    const distance = Number.isNaN(nextTop) ? exact : nextTop - box.top;
    const isRoundingNoise = Math.abs(distance - exact) < tolerance;
    heights[k] = distance < 0 || isRoundingNoise ? exact : distance;
    nextTop = box.top;
  }
  return heights;
}

/**
 * Measures the items that `cdkVirtualFor` rendered, without any markup on the rows.
 *
 * It reads the embedded views straight from the `ViewContainerRef` of `cdkVirtualFor`.
 * `context.index` is the absolute data index, and `rootNodes` contains the DOM nodes of the
 * item, including nodes from nested `ngTemplateOutlet` / `ngComponentOutlet` views. This
 * works no matter where the row template is declared.
 *
 * A `ResizeObserver` (size changes of rendered rows) and a `MutationObserver` (rows that an
 * outlet adds or replaces later) call `onChange`.
 */
export class ItemMeasurer {
  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private observed = new Set<Element>();

  constructor(private readonly onChange: () => void) {}

  connect(contentWrapper: HTMLElement): void {
    this.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.onChange());
    }
    if (typeof MutationObserver !== 'undefined') {
      this.mutationObserver = new MutationObserver(() => this.onChange());
      this.mutationObserver.observe(contentWrapper, { childList: true, subtree: true });
    }
  }

  disconnect(): void {
    this.resizeObserver?.disconnect();
    this.mutationObserver?.disconnect();
    this.resizeObserver = null;
    this.mutationObserver = null;
    this.observed.clear();
  }

  /**
   * Calls `onChange` before the next paint even if no row changes its size: observing an
   * element again always reports it once.
   */
  requestMeasure(): void {
    for (const el of this.observed) {
      this.resizeObserver?.unobserve(el);
      this.resizeObserver?.observe(el);
    }
  }

  measure(views: ViewContainerRef, contentWrapper: HTMLElement): MeasureResult {
    const boxes: ItemBox[] = [];
    const seen = new Set<Element>();
    const elements: Element[] = [];

    // Read phase only: no writes in between, so layout is computed at most once.
    for (let k = 0; k < views.length; k++) {
      const view = views.get(k) as EmbeddedViewRef<{ index: number }> | null;
      if (!view || view.destroyed) {
        continue;
      }
      elements.length = 0;
      collectBoxElements(view.rootNodes, elements);
      let top = Infinity;
      let bottom = -Infinity;
      let own = 0;
      for (const el of elements) {
        const rect = el.getBoundingClientRect();
        if (rect.top < top) top = rect.top;
        if (rect.bottom > bottom) bottom = rect.bottom;
        own += rect.height;
        seen.add(el);
      }
      boxes.push({ index: view.context.index, top, bottom, first: elements[0] ?? null, own });
    }

    let leading: number | null = null;
    let trailing: number | null = null;
    let tolerance = POSITION_TOLERANCE;
    const firstBox = boxes.find((b) => Number.isFinite(b.top));
    if (firstBox) {
      const lastBox = findLast(boxes, (b) => Number.isFinite(b.top))!;
      const wrapperRect = contentWrapper.getBoundingClientRect();
      leading = Math.max(0, firstBox.top - wrapperRect.top);
      trailing = Math.max(0, wrapperRect.bottom - lastBox.bottom);
      // Depth in the scrolled content: in tables the wrapper starts at the top, in lists it is
      // moved down with a transform, so the scroll position of its container counts.
      const scroller = contentWrapper.parentElement;
      const scrolledDepth = scroller ? scroller.scrollTop + scroller.clientHeight : 0;
      tolerance = positionTolerance(Math.max(lastBox.bottom - wrapperRect.top, scrolledDepth));
    }
    const heights = computeItemHeights(boxes, tolerance);

    this.updateObserved(seen);

    return {
      items: boxes.map((b, k) => ({ index: b.index, height: heights[k] })),
      firstElements: boxes.map((b) => b.first),
      leading,
      trailing,
      tolerance,
    };
  }

  private updateObserved(seen: Set<Element>): void {
    const ro = this.resizeObserver;
    if (!ro) {
      return;
    }
    for (const el of this.observed) {
      if (!seen.has(el)) {
        ro.unobserve(el);
        this.observed.delete(el);
      }
    }
    for (const el of seen) {
      if (!this.observed.has(el)) {
        ro.observe(el);
        this.observed.add(el);
      }
    }
  }
}

function findLast<T>(items: readonly T[], predicate: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    if (predicate(items[i])) {
      return items[i];
    }
  }
  return undefined;
}
