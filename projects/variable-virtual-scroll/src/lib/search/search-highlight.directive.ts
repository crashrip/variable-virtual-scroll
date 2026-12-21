import {
  DestroyRef,
  Directive,
  ElementRef,
  PLATFORM_ID,
  Signal,
  afterRenderEffect,
  booleanAttribute,
  inject,
  input,
  model,
  signal,
  untracked,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import type { SearchController } from './search-controller';
import { findRanges, scrollRangeIntoView, setHighlights } from './search-dom';
import { normalizeQuery } from './search-text';

/** Attributes whose change can show or hide text (collapsing, `hidden`, `<details open>`). */
const VISIBILITY_ATTRIBUTES = ['hidden', 'class', 'style', 'open'];

/**
 * Find with highlighting in any element, like the browser's Ctrl+F, but only inside this
 * element and its descendants:
 *
 * ```html
 * <scroll-search-bar [search]="search" />
 * <table [searchHighlight]="query" #search="searchHighlight">…</table>
 * ```
 *
 * - Searches the text in the element, ignoring upper and lower case (`searchCaseSensitive` to
 *   change that). A match may span inline elements (`<b>`, `<a>`), not cells or blocks.
 * - Skips text the user cannot see (`display: none`, `visibility: hidden`, `hidden`, a closed
 *   `<details>`), form fields and elements with `data-search-ignore`.
 * - Highlights with the CSS Custom Highlight API (`::highlight(dh-search)`, the selected match
 *   `::highlight(dh-search-current)`); the DOM is not changed.
 * - `next()` / `previous()` select a match and scroll it into view, in scroll containers and in
 *   the window. Text that changes later is searched again automatically.
 *
 * Implements `SearchController`, so `<scroll-search-bar>` or your own bar can drive it. For a
 * `[dynamicHeight]` viewport, use `[scrollSearch]`, which also finds entries that are not
 * rendered.
 */
@Directive({
  selector: '[searchHighlight]',
  exportAs: 'searchHighlight',
})
export class SearchHighlightDirective implements SearchController {
  /** The search text. Two-way: `[(searchHighlight)]="query"`; `searchHighlight` alone starts empty. */
  readonly query = model('', { alias: 'searchHighlight' });
  /** Distinguish upper and lower case. */
  readonly caseSensitive = input(false, { alias: 'searchCaseSensitive', transform: booleanAttribute });

  private readonly totalState = signal(0);
  private readonly positionState = signal(0);
  /** Number of matches. */
  readonly total: Signal<number> = this.totalState.asReadonly();
  /** 1-based position of the selected match, 0 if none is selected. */
  readonly position: Signal<number> = this.positionState.asReadonly();
  /** Always `false`: the matches are found synchronously. */
  readonly pending: Signal<boolean> = signal(false).asReadonly();
  /** The searched element. */
  readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  private ranges: Range[] = [];
  private current = -1;
  /** Normalized query and case option the ranges belong to. */
  private key = '';
  private normalized = '';
  private caseSensitiveNow = false;
  private frame = 0;

  constructor() {
    // Runs after rendering, so the text of the current change detection is searched.
    afterRenderEffect(() => {
      const caseSensitive = this.caseSensitive();
      const normalized = normalizeQuery(this.query(), caseSensitive);
      untracked(() => this.update(normalized, caseSensitive));
    });

    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    const win = this.host.ownerDocument.defaultView;
    const mo =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(() => this.scheduleRefresh()) : null;
    mo?.observe(this.host, {
      characterData: true,
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: VISIBILITY_ATTRIBUTES,
    });
    inject(DestroyRef).onDestroy(() => {
      mo?.disconnect();
      if (this.frame) win?.cancelAnimationFrame(this.frame);
      setHighlights(this, [], null);
    });
  }

  next(): void {
    this.step(1);
  }

  previous(): void {
    this.step(-1);
  }

  clear(): void {
    this.query.set('');
  }

  // ------------------------------------------------------------------------------ internal

  private update(normalized: string, caseSensitive: boolean): void {
    const key = `${caseSensitive ? 1 : 0}|${normalized}`;
    if (key === this.key) return;
    this.key = key;
    this.normalized = normalized;
    this.caseSensitiveNow = caseSensitive;
    this.ranges = this.collect();
    // Like the browser: while typing, select the first match from the visible area on.
    this.current = this.ranges.length ? this.firstVisible() : -1;
    this.publish();
    this.reveal();
  }

  private step(direction: 1 | -1): void {
    if (!this.normalized) return;
    this.recollect();
    const n = this.ranges.length;
    if (!n) return;
    if (this.current < 0) {
      const first = this.firstVisible();
      this.current = direction > 0 ? first : (first - 1 + n) % n;
    } else {
      this.current = (this.current + direction + n) % n;
    }
    this.publish();
    this.reveal();
  }

  private scheduleRefresh(): void {
    const win = this.host.ownerDocument.defaultView;
    if (this.frame || !win || !this.normalized) return;
    this.frame = win.requestAnimationFrame(() => {
      this.frame = 0;
      this.recollect();
      this.publish();
    });
  }

  /** Searches again after the text changed, keeping the selected match where possible. */
  private recollect(): void {
    const previous = this.current >= 0 ? this.ranges[this.current] : null;
    this.ranges = this.collect();
    if (!previous || !this.ranges.length) {
      this.current = this.ranges.length && this.current >= 0 ? Math.min(this.current, this.ranges.length - 1) : -1;
      return;
    }
    // Ranges are live and follow DOM changes: select the first match at or after the old one.
    let next = -1;
    try {
      next = this.ranges.findIndex(
        (range) => range.compareBoundaryPoints(Range.START_TO_START, previous) >= 0,
      );
    } catch {
      next = -1; // the old match was removed from the document
    }
    this.current = next >= 0 ? next : Math.min(this.current, this.ranges.length - 1);
  }

  private collect(): Range[] {
    if (!this.normalized) return [];
    return findRanges([this.host], this.normalized, this.caseSensitiveNow, true);
  }

  private publish(): void {
    const current = this.current >= 0 ? (this.ranges[this.current] ?? null) : null;
    setHighlights(this, this.ranges, current);
    this.totalState.set(this.ranges.length);
    this.positionState.set(current ? this.current + 1 : 0);
  }

  private reveal(): void {
    const range = this.current >= 0 ? this.ranges[this.current] : null;
    if (range) scrollRangeIntoView(range);
  }

  /**
   * Index of the first match whose bottom is below the top of the visible area (window and
   * scroll containers around the element), or 0.
   */
  private firstVisible(): number {
    const first = this.ranges[0];
    if (!first || typeof first.getBoundingClientRect !== 'function') return 0;
    const doc = this.host.ownerDocument;
    const win = doc.defaultView;
    let top = 0;
    for (let el: Element | null = this.host; el && el !== doc.body && win; el = el.parentElement) {
      const style = win.getComputedStyle(el);
      if (/auto|scroll|overlay/.test(style.overflowY) && el.scrollHeight > el.clientHeight) {
        top = Math.max(top, el.getBoundingClientRect().top + el.clientTop);
      }
    }
    const index = this.ranges.findIndex((range) => range.getBoundingClientRect().bottom > top);
    return index >= 0 ? index : 0;
  }
}
