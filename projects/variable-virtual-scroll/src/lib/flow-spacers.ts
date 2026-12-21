/**
 * Largest height of one top placeholder element: 2^18 px is 2^24 layout units in Chrome
 * (1/64 px) and below that in Firefox (1/60 px), so the browser converts it without rounding.
 */
export const SPACER_CHUNK = 262144;

/** Element used as placeholder, matching the container of the items. */
export type SpacerKind = 'tr' | 'li' | 'div';

/** Display values of a container in which placeholder elements stack like the items. */
const BLOCK_DISPLAY = new Set(['block', 'flow-root', 'list-item']);

/**
 * The placeholder element for items rendered inside `parent`, or `null` if placeholders would
 * not stack like the items (flex or grid containers: `gap` or grid cells would distort them).
 * Then the strategy moves the content with a transform instead.
 */
export function spacerKindFor(parent: Element): SpacerKind | null {
  const tag = parent.tagName;
  if (tag === 'TBODY' || tag === 'THEAD' || tag === 'TFOOT' || tag === 'TABLE') {
    return tag === 'TBODY' ? 'tr' : null;
  }
  const view = parent.ownerDocument.defaultView;
  const display = view ? view.getComputedStyle(parent).display : 'block';
  if (!BLOCK_DISPLAY.has(display)) {
    return null;
  }
  return tag === 'UL' || tag === 'OL' ? 'li' : 'div';
}

/**
 * Invisible placeholders (`.dh-spacer`) right before the first and right after the last
 * rendered item: `<tr>` in a `<tbody>`, `<li>` in a list, `<div>` otherwise. They make the
 * container span the whole scroll height, so the content does not have to be moved with a
 * transform and a sticky header stays inside its container (see
 * `DynamicHeightVirtualScrollStrategy.placeRenderedRows`).
 *
 * The top height is split into elements of at most `SPACER_CHUNK` px. Browsers convert a CSS
 * length into layout units (Firefox 1/60 px, Chrome 1/64 px) with float precision: a height
 * of several million px ends up rounded by 0.25 to 1.5 px, a different amount for every
 * value. Every range change would then move all items by a different rounding error after
 * scrolling (visible as text jitter). Below the chunk size the conversion is exact, and the
 * browser adds up the elements in exact layout units. Only the last one changes on scrolling;
 * the full ones keep their height.
 */
export class FlowSpacers {
  private top: HTMLElement[] = [];
  private bottom: HTMLElement | null = null;
  private kind: SpacerKind | null = null;
  /** Height written to the top elements. Exact, unlike measuring them deep in the document. */
  private topHeight = 0;

  /** Height of the top elements, or 0 if they are not in the DOM. */
  get topHeightInDom(): number {
    return this.hasTopInDom ? this.topHeight : 0;
  }

  /** Measured height of the bottom element, or 0 if it is not in the DOM. */
  get bottomHeightInDom(): number {
    return this.bottom?.isConnected ? this.bottom.getBoundingClientRect().height : 0;
  }

  get hasTopInDom(): boolean {
    return !!this.top[0]?.isConnected;
  }

  /**
   * Puts the top elements right before `first` (the first node of the first rendered item, or
   * the anchor if nothing is rendered) and the bottom element right after `anchor` (the
   * comment node of `cdkVirtualFor`, which follows the rendered items), then sizes them. The
   * DOM is only touched where needed: every insertion is seen by the `MutationObserver` of
   * the `ItemMeasurer` and triggers another measurement.
   */
  write(
    kind: SpacerKind,
    first: Node,
    anchor: Node,
    topHeight: number,
    bottomHeight: number,
  ): void {
    const parent = anchor.parentNode;
    if (!parent || first.parentNode !== parent) {
      return;
    }
    if (kind !== this.kind) {
      this.remove();
      this.kind = kind;
    }
    const doc = anchor.ownerDocument!;
    const height = Math.max(0, topHeight);
    this.topHeight = height;
    const count = Math.max(1, Math.ceil(height / SPACER_CHUNK));
    const rows = this.top;
    while (rows.length > count) {
      rows.pop()!.remove();
    }
    while (rows.length < count) {
      rows.push(createSpacer(doc, kind));
    }
    let ref: Node = first;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (row.nextSibling !== ref || row.parentNode !== parent) {
        parent.insertBefore(row, ref);
      }
      ref = row;
    }
    const bottom = (this.bottom ??= createSpacer(doc, kind));
    if (bottom.parentNode !== parent || bottom.previousSibling !== anchor) {
      parent.insertBefore(bottom, anchor.nextSibling);
    }
    for (let i = 0; i < count - 1; i++) {
      setHeight(rows[i], SPACER_CHUNK);
    }
    setHeight(rows[count - 1], height - (count - 1) * SPACER_CHUNK);
    setHeight(bottom, Math.round(bottomHeight));
  }

  remove(): void {
    for (const row of this.top) {
      row.remove();
    }
    this.bottom?.remove();
    this.top = [];
    this.topHeight = 0;
    this.bottom = null;
    this.kind = null;
  }
}

function createSpacer(doc: Document, kind: SpacerKind): HTMLElement {
  const el = doc.createElement(kind);
  el.className = 'dh-spacer';
  el.setAttribute('aria-hidden', 'true');
  if (kind === 'li') {
    el.setAttribute('role', 'presentation');
  }
  const display = kind === 'tr' ? '' : 'display:block;list-style:none;';
  el.style.cssText = `${display}height:0;padding:0;border:0;margin:0;background:transparent`;
  return el;
}

function setHeight(el: HTMLElement, height: number): void {
  const value = `${Math.max(0, height)}px`;
  if (el.style.height !== value) {
    el.style.height = value;
  }
}
