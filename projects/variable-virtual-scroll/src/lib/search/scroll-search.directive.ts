import {
  DestroyRef,
  Directive,
  ElementRef,
  Signal,
  booleanAttribute,
  effect,
  inject,
  input,
  model,
  signal,
  untracked,
} from '@angular/core';
import { DynamicHeightDirective } from '../dynamic-height.directive';
import type { RenderedItem } from '../dynamic-height-strategy';
import { collectBoxElements } from '../item-measurer';
import type { SearchController } from './search-controller';
import { findRanges, setHighlights } from './search-dom';
import { ActiveMatch, SearchNavigator } from './search-navigator';
import { SearchHit, normalizeQuery } from './search-text';

/** At most this many hits without a match in the DOM are skipped in a row. */
const MAX_SKIPPED_HITS = 50;

/**
 * Find in a `[dynamicHeight]` viewport, like the browser's Ctrl+F, but over all data instead
 * of the rendered rows only:
 *
 * ```html
 * <cdk-virtual-scroll-viewport dynamicHeight [(scrollSearch)]="query" [searchHits]="hits()"
 *     #search="scrollSearch">
 * <scroll-search-bar [search]="search" />
 * ```
 *
 * - The app says which entries contain the query (`searchHits`, e.g. from `findHits` or the
 *   server). Without `searchHits`, only the rendered entries are searched.
 * - Matches in the rendered entries are highlighted with the CSS Custom Highlight API
 *   (`::highlight(dh-search)`, the selected one `::highlight(dh-search-current)`); the DOM
 *   is not changed.
 * - `next()` / `previous()` go through every match of an entry before moving on, and scroll a
 *   match deep inside a long entry into the middle of the viewport.
 * - Implements `SearchController`, so your own search bar can drive it.
 *
 * For an element without virtual scrolling, use `[searchHighlight]`.
 */
@Directive({
  selector: 'cdk-virtual-scroll-viewport[dynamicHeight][scrollSearch]',
  exportAs: 'scrollSearch',
})
export class ScrollSearchDirective implements SearchController {
  /** The search text. Two-way: `[(scrollSearch)]="query"`. */
  readonly query = model('', { alias: 'scrollSearch' });
  /**
   * Entries that contain the query, sorted by index, with their number of matches. `null`:
   * search the rendered entries only.
   */
  readonly hits = input<readonly SearchHit[] | null | undefined>(null, { alias: 'searchHits' });
  /**
   * `true` while the app still computes `searchHits` for the current query (e.g. a server
   * request): the search bar shows "Searching…" instead of "No matches".
   */
  readonly pending = input(false, { alias: 'searchPending', transform: booleanAttribute });
  /** Distinguish upper and lower case. Use the same option when computing `searchHits`. */
  readonly caseSensitive = input(false, { alias: 'searchCaseSensitive', transform: booleanAttribute });

  private readonly totalState = signal(0);
  private readonly positionState = signal(0);
  private readonly activeState = signal<ActiveMatch | null>(null);
  /** Number of matches in all entries. */
  readonly total: Signal<number> = this.totalState.asReadonly();
  /** 1-based position of the selected match, 0 if none is selected. */
  readonly position: Signal<number> = this.positionState.asReadonly();
  /** The selected match (entry index and position within the entry). */
  readonly active: Signal<ActiveMatch | null> = this.activeState.asReadonly();

  /** The viewport element. */
  readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly scroller = inject(DynamicHeightDirective);
  private readonly navigator = new SearchNavigator();
  private normalized = '';
  private lastHits: readonly SearchHit[] | null | undefined = undefined;
  /** Query the current selection belongs to ('' = none): new hits for it keep the selection. */
  private selectionQuery = '';
  /** Direction of a selection that waits for its entry to be rendered (0: none). */
  private pendingReveal = 0;
  private frame = 0;

  constructor() {
    effect(() => {
      const normalized = normalizeQuery(this.query(), this.caseSensitive());
      const hits = this.hits();
      untracked(() => this.update(normalized, hits));
    });

    const subscription = this.scroller.strategy.renderedChange.subscribe(() => this.onRendered());
    const win = this.host.ownerDocument.defaultView;
    // Text that changes without a size change (bindings) is not seen by the scroller.
    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => this.scheduleRefresh())
        : null;
    mo?.observe(this.host, { characterData: true, childList: true, subtree: true });

    inject(DestroyRef).onDestroy(() => {
      subscription.unsubscribe();
      mo?.disconnect();
      if (this.frame) win?.cancelAnimationFrame(this.frame);
      setHighlights(this, [], null);
    });
  }

  /** Selects and shows the next match (wraps around at the end). */
  next(): void {
    this.step(1);
  }

  /** Selects and shows the previous match (wraps around at the start). */
  previous(): void {
    this.step(-1);
  }

  /** Empties the query and removes the highlights. */
  clear(): void {
    this.query.set('');
  }

  // ------------------------------------------------------------------------------ internal

  private update(normalized: string, hits: readonly SearchHit[] | null | undefined): void {
    const queryChanged = normalized !== this.normalized;
    const hitsChanged = hits !== this.lastHits;
    this.normalized = normalized;
    this.lastHits = hits;
    if (!normalized) {
      this.navigator.setHits([]);
      this.pendingReveal = 0;
      this.selectionQuery = '';
      this.refresh();
      return;
    }
    if (hits) {
      if (!hitsChanged) {
        // Query changed, hits not (yet): the old selection belongs to the old query. Only the
        // highlights follow the new query until the app delivers its hits.
        if (queryChanged) {
          this.navigator.clear();
          this.pendingReveal = 0;
          this.selectionQuery = '';
        }
        this.refresh();
        return;
      }
      const previous = this.navigator.active;
      this.navigator.setHits(hits);
      if (!queryChanged && previous && this.selectionQuery === normalized) {
        // New hits for the same query (more data loaded, hits arriving in chunks): keep the
        // selected match and do not scroll.
        this.navigator.select(previous.index, previous.occurrence);
        if (this.navigator.active) {
          this.refresh();
          return;
        }
      }
    } else if (queryChanged || hitsChanged) {
      this.navigator.setHits(this.renderedHits());
    }
    // Like the browser: start at the first match from the current position on.
    this.navigator.selectFrom(this.scroller.firstVisibleIndex());
    this.selectionQuery = normalized;
    this.reveal(1, 0);
  }

  private step(direction: 1 | -1): void {
    if (!this.normalized) return;
    if (!this.lastHits) {
      // Rendered entries only: refresh the list, keep the selection.
      const active = this.navigator.active;
      this.navigator.setHits(this.renderedHits());
      if (active) this.navigator.select(active.index, active.occurrence);
    }
    if (!this.navigator.hasHits) return;
    if (direction > 0) this.navigator.next();
    else this.navigator.previous();
    this.reveal(direction, 0);
  }

  /** Shows the selected match: renders its entry if needed, then scrolls the match into view. */
  private reveal(direction: 1 | -1, skipped: number): void {
    const active = this.navigator.active;
    if (!active) {
      this.refresh();
      return;
    }
    let item = this.renderedItem(active.index);
    if (!item && active.index >= this.scroller.getMetrics().dataLength) {
      // A hit beyond the loaded data (e.g. from a server search): it cannot be shown yet.
      this.pendingReveal = 0;
      this.skip(direction, skipped);
      return;
    }
    if (!item) {
      this.scroller.scrollToIndex(active.index, 'instant');
      item = this.renderedItem(active.index);
      if (!item) {
        // Rendered with the next change detection: continue in `onRendered`.
        this.pendingReveal = direction;
        this.refresh();
        return;
      }
    }
    this.pendingReveal = 0;
    const ranges = findRanges(item.nodes, this.normalized, this.caseSensitive(), true);
    this.navigator.setDomCount(active.index, ranges.length);
    if (ranges.length === 0) {
      // The app reported a hit the DOM does not show (e.g. collapsed text): skip it.
      this.skip(direction, skipped);
      return;
    }
    const range = ranges[this.navigator.resolveOccurrence(ranges.length)];
    this.refresh();
    this.scrollIntoView(item, range);
  }

  /** Moves on from a hit that cannot be shown, at most `MAX_SKIPPED_HITS` times in a row. */
  private skip(direction: 1 | -1, skipped: number): void {
    if (skipped < MAX_SKIPPED_HITS && this.navigator.hasHits) {
      if (direction > 0) this.navigator.next();
      else this.navigator.previous();
      this.reveal(direction, skipped + 1);
    } else {
      this.refresh();
    }
  }

  /** Scrolls so that `range` is visible: centered if it is not fully visible yet. */
  private scrollIntoView(item: RenderedItem, range: Range): void {
    const host = this.host;
    const box = host.getBoundingClientRect();
    const rect = range.getBoundingClientRect();
    const top = box.top + host.clientTop + this.scroller.strategy.getStickyInset();
    const bottom = box.top + host.clientTop + host.clientHeight;
    if (rect.top < top || rect.bottom > bottom) {
      const itemTop = itemTopOf(item);
      if (itemTop !== null) {
        this.scroller.scrollToIndex(item.index, {
          behavior: 'instant',
          offset: rect.top - itemTop,
          height: rect.height,
          align: 'center',
        });
      }
    }
    const left = box.left + host.clientLeft;
    const right = left + host.clientWidth;
    if (rect.left < left || rect.right > right) {
      host.scrollLeft += rect.left - left - (host.clientWidth - rect.width) / 2;
    }
  }

  private onRendered(): void {
    if (this.pendingReveal) {
      const active = this.navigator.active;
      if (active && this.renderedItem(active.index)) {
        this.reveal(this.pendingReveal > 0 ? 1 : -1, 0);
        return;
      }
    }
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    const win = this.host.ownerDocument.defaultView;
    if (this.frame || !win) return;
    this.frame = win.requestAnimationFrame(() => {
      this.frame = 0;
      this.refresh();
    });
  }

  /** Highlights the matches in the rendered entries and updates counter and selection. */
  private refresh(): void {
    const query = this.normalized;
    const all: Range[] = [];
    let current: Range | null = null;
    if (query) {
      const active = this.navigator.active;
      const caseSensitive = this.caseSensitive();
      for (const item of this.scroller.getRenderedItems()) {
        const ranges = findRanges(item.nodes, query, caseSensitive, true);
        if (this.navigator.isHit(item.index)) this.navigator.setDomCount(item.index, ranges.length);
        if (active && item.index === active.index && ranges.length) {
          const occurrence =
            active.occurrence < 0 ? ranges.length - 1 : Math.min(active.occurrence, ranges.length - 1);
          current = ranges[occurrence];
        }
        all.push(...ranges);
      }
    }
    setHighlights(this, all, current);
    this.totalState.set(query ? this.navigator.total : 0);
    this.positionState.set(query ? this.navigator.position : 0);
    const active = this.navigator.active;
    const previous = this.activeState();
    if (active?.index !== previous?.index || active?.occurrence !== previous?.occurrence) {
      this.activeState.set(active);
    }
  }

  /** Hits from the rendered entries (when the app gives no `searchHits`). */
  private renderedHits(): SearchHit[] {
    const hits: SearchHit[] = [];
    for (const item of this.scroller.getRenderedItems()) {
      const count = findRanges(item.nodes, this.normalized, this.caseSensitive(), true).length;
      if (count) hits.push({ index: item.index, count });
    }
    return hits;
  }

  private renderedItem(index: number): RenderedItem | null {
    return this.scroller.getRenderedItems().find((item) => item.index === index) ?? null;
  }
}

/** Top edge (client coordinates) of the first element of an entry that has a layout box. */
function itemTopOf(item: RenderedItem): number | null {
  const elements: Element[] = [];
  collectBoxElements(item.nodes, elements);
  let top = Infinity;
  for (const el of elements) top = Math.min(top, el.getBoundingClientRect().top);
  return Number.isFinite(top) ? top : null;
}
