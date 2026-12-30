import { ListRange } from '@angular/cdk/collections';
import { VIRTUAL_SCROLL_STRATEGY } from '@angular/cdk/scrolling';
import {
  DestroyRef,
  Directive,
  ElementRef,
  Signal,
  booleanAttribute,
  computed,
  effect,
  forwardRef,
  inject,
  input,
  numberAttribute,
  signal,
  untracked,
} from '@angular/core';
import { DynamicHeightHandle, ListStatus, registerDynamicHeight } from './dynamic-height-registry';
import {
  DYNAMIC_HEIGHT_DEFAULT_CONFIG,
  DynamicHeightConfig,
  DynamicHeightMetrics,
  DynamicHeightVirtualScrollStrategy,
  RenderedItem,
  DynamicHeightScrollOptions,
} from './dynamic-height-strategy';
import { LoadMoreController, LoadMoreFn } from './load-more';

/**
 * "No data" only shows once the list stays empty this long (ms): data from an Observable reaches
 * `cdkVirtualFor` a moment after the list was created.
 */
const EMPTY_DELAY_MS = 100;

function stickyAttribute(value: unknown): boolean | 'auto' {
  return value === 'auto' || value === undefined || value === null ? 'auto' : booleanAttribute(value);
}

/**
 * Activates `DynamicHeightVirtualScrollStrategy` on a `cdk-virtual-scroll-viewport`:
 *
 * ```html
 * <cdk-virtual-scroll-viewport dynamicHeight [estimatedRowHeight]="48">
 * ```
 *
 * The component whose template contains `*cdkVirtualFor` must also import
 * `VirtualForObserver` (both are in `DYNAMIC_HEIGHT`).
 */
@Directive({
  selector: 'cdk-virtual-scroll-viewport[dynamicHeight]',
  exportAs: 'dynamicHeight',
  host: {
    class: 'dh-viewport',
    // At the ends of the list, do not pass further scrolling on to the page.
    '[style.overscroll-behavior-y]': 'containOverscroll() ? "contain" : null',
    '[attr.aria-busy]': 'loading() ? "true" : null',
  },
  providers: [
    {
      provide: VIRTUAL_SCROLL_STRATEGY,
      useFactory: (d: DynamicHeightDirective) => d.strategy,
      deps: [forwardRef(() => DynamicHeightDirective)],
    },
  ],
})
export class DynamicHeightDirective implements DynamicHeightHandle {
  /** Height for rows that have not been measured yet. Adapts to the measured average. */
  readonly estimatedRowHeight = input(DYNAMIC_HEIGHT_DEFAULT_CONFIG.estimatedRowHeight, {
    transform: numberAttribute,
  });
  /** Re-render once less than this many px are rendered beyond the visible area. */
  readonly minBufferPx = input(DYNAMIC_HEIGHT_DEFAULT_CONFIG.minBufferPx, { transform: numberAttribute });
  /** When re-rendering, render this many px beyond the visible area. */
  readonly maxBufferPx = input(DYNAMIC_HEIGHT_DEFAULT_CONFIG.maxBufferPx, { transform: numberAttribute });
  /**
   * Maximum physical height of the scroll area; taller content is compressed. Keep it below
   * ~8.9M px, see `maxPhysicalHeight`.
   */
  readonly maxPhysicalHeight = input(DYNAMIC_HEIGHT_DEFAULT_CONFIG.maxPhysicalHeight, {
    transform: numberAttribute,
  });
  /** Whether a sticky header covers the top of the viewport (`'auto'`: looks for `.dh-sticky`). */
  readonly stickyHeader = input<boolean | 'auto', unknown>(DYNAMIC_HEIGHT_DEFAULT_CONFIG.stickyHeader, {
    transform: stickyAttribute,
  });
  /**
   * Keeps scrolling inside the viewport at the start and end of the list
   * (`overscroll-behavior-y: contain`). Without it, the browser scrolls the page instead,
   * which moves the whole table a little.
   */
  readonly containOverscroll = input(true, { transform: booleanAttribute });
  /** Sets `aria-rowindex` / `aria-rowcount` (tables) or `aria-posinset` / `aria-setsize` (lists). */
  readonly ariaRowIndex = input(DYNAMIC_HEIGHT_DEFAULT_CONFIG.ariaRowIndex, { transform: booleanAttribute });

  /**
   * Loads more data when the rendered rows come close to the end (see `loadMoreThreshold`).
   * Return a Promise or an Observable; while it runs, no further call is made and `loading()`
   * is `true`. Append the new rows to the data you pass to `cdkVirtualFor`. After a failure
   * (`loadError()`), it is retried after 1 s, then with growing pauses up to 30 s. A new function
   * (e.g. after a filter change) drops the result of a call that is still running.
   */
  readonly loadMore = input<LoadMoreFn | null>(null);
  /** Call `loadMore` once the rendered rows reach this many rows before the end. Default 20. */
  readonly loadMoreThreshold = input(20, { transform: (v: unknown) => numberAttribute(v, 20) });
  /** Set to `false` once all data is loaded: `loadMore` is not called any more. */
  readonly hasMore = input(true, { transform: booleanAttribute });
  /**
   * Set to `true` while the app itself loads the data (without `loadMore`, or a whole new data
   * set). Shows the loading status; `loadMore` is not called meanwhile.
   */
  readonly dataLoading = input(false, { transform: booleanAttribute });
  /** An error of the app's own loading, for the status `error`. `null`: none. */
  readonly dataError = input<unknown>(null);
  /**
   * The loading status (`[statusRow]`, `*loadingRow`) only appears when loading takes longer than this (ms), so
   * fast loads do not flicker. Default 300.
   */
  readonly loadingIndicatorDelay = input(300, { transform: (v: unknown) => numberAttribute(v, 300) });

  /** @internal */
  readonly strategy = new DynamicHeightVirtualScrollStrategy(() => this.readConfig());

  private readonly loadMoreRunning = signal(false);
  private readonly loadErrorState = signal<unknown>(null);
  private readonly loadingDelayed = signal(false);
  private readonly endRendered = signal(false);
  /** Whether data is loading: a `loadMore` call is running or `dataLoading` is set. */
  readonly loading: Signal<boolean> = computed(() => this.loadMoreRunning() || this.dataLoading());
  /** Error of the last failed `loadMore` call, `null` once a call succeeds. */
  readonly loadError: Signal<unknown> = this.loadErrorState.asReadonly();
  /** Whether the loading row should show: loading takes a while and the end is rendered. */
  readonly loadingRowVisible: Signal<boolean> = computed(
    () => this.loadingDelayed() && this.endRendered(),
  );
  /** Error of the last failed `loadMore` call or `dataError`, otherwise `null`. */
  readonly error: Signal<unknown> = computed(() => this.loadErrorState() ?? (this.dataError() || null));
  /** Whether the list has no rows. */
  readonly empty: Signal<boolean> = computed(() => this.dataLength() === 0);
  /**
   * What `[statusRow]` shows, `null` for nothing: `loading` (longer than `loadingIndicatorDelay`),
   * `error` or `empty` (no rows, and none to come). Only while the end of the list is rendered.
   */
  readonly status: Signal<ListStatus | null> = computed(() => {
    if (!this.endRendered()) return null;
    if (this.loadingDelayed()) return 'loading';
    if (this.error() !== null) return 'error';
    return this.noData() && this.staysEmpty() ? 'empty' : null;
  });
  private readonly dataLength = signal(-1);
  private readonly noData = computed(
    () => this.empty() && !this.loading() && !(this.loadMore() && this.hasMore()),
  );
  private readonly staysEmpty = signal(false);

  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly loader = new LoadMoreController(
    (loading) => {
      this.loadMoreRunning.set(loading);
      // Right away, not only in the effect: a new load directly after a dropped one waits again.
      this.updateLoadingDelay(untracked(this.loading));
    },
    undefined,
    {
      requestCheck: () => this.checkLoadNow(),
      onError: (error) => this.loadErrorState.set(error),
    },
  );

  constructor() {
    effect(() => {
      const loading = this.loading();
      untracked(() => this.updateLoadingDelay(loading));
    });
    effect((onCleanup) => {
      this.staysEmpty.set(false);
      if (!this.noData()) return;
      const timer = setTimeout(() => this.staysEmpty.set(true), EMPTY_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      this.readConfig();
      untracked(() => this.strategy.configChanged());
    });
    // A new callback or `hasMore` can mean that loading is due right away. A new callback also
    // drops a call of the old one that is still running (its data belongs to the old context).
    let lastLoadMore: LoadMoreFn | null | undefined;
    effect(() => {
      const loadMore = this.loadMore();
      this.hasMore();
      this.dataLoading();
      this.loadMoreThreshold();
      untracked(() => {
        if (lastLoadMore !== undefined && loadMore !== lastLoadMore) {
          this.loader.replaceLoader(loadMore);
          this.loader.retry();
          this.loadErrorState.set(null);
        }
        lastLoadMore = loadMore;
        this.checkLoadNow();
      });
    });
    this.strategy.onRangeChecked = (range, length) => this.checkLoad(range, length);

    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const unregister = registerDynamicHeight(host, this);
    inject(DestroyRef).onDestroy(() => {
      unregister();
      this.loader.reset();
      this.strategy.onRangeChecked = null;
      if (this.delayTimer !== null) clearTimeout(this.delayTimer);
    });
  }

  /**
   * Scrolls so that the row with `index` is at the top of the visible area. With options, a
   * part of the row (`offset`, `height`) can be centered, e.g. a search match deep inside a
   * long row; the position is corrected while the rows around it get measured.
   */
  scrollToIndex(index: number, behavior: ScrollBehavior | DynamicHeightScrollOptions = 'auto'): void {
    this.strategy.scrollToIndex(index, behavior);
  }

  /**
   * Discards measured heights from `from` on, e.g. after sorting or filtering that keeps the
   * number of rows the same.
   */
  invalidateHeights(from = 0): void {
    this.strategy.invalidateHeights(from);
  }

  /**
   * The data is about to be reordered (e.g. sorted outside of `table[columns]`): with the next
   * data, the measured heights are dropped and the list scrolls to the top. Sorting through
   * `table[columns]` calls this by itself.
   */
  expectReorder(): void {
    this.strategy.expectReorder();
  }

  /** Logical top offset of a row within the scroll content. */
  getOffsetOfIndex(index: number): number {
    return this.strategy.getOffsetOfIndex(index);
  }

  /** Currently rendered range. */
  getRenderedRange(): ListRange {
    return this.strategy.renderedRange;
  }

  /** Rendered items with their DOM nodes. */
  getRenderedItems(): RenderedItem[] {
    return this.strategy.renderedItems();
  }

  /** Index of the first row that is visible (below a sticky header). */
  firstVisibleIndex(): number {
    return this.strategy.getMetrics().firstVisibleIndex;
  }

  /**
   * Snapshot of the internal state, for debugging.
   * @experimental The fields can change in minor versions.
   */
  getMetrics(): DynamicHeightMetrics {
    return this.strategy.getMetrics();
  }

  /**
   * Tries `loadMore` again right away after a failure, without waiting for the pause to end
   * (e.g. from a "retry" button in the loading row).
   */
  retryLoad(): void {
    this.loader.retry();
    this.checkLoadNow();
  }

  private checkLoadNow(): void {
    if (this.strategy.isAttached) {
      this.checkLoad(this.strategy.renderedRange, this.strategy.getMetrics().dataLength);
    }
  }

  private checkLoad(range: ListRange, length: number): void {
    this.endRendered.set(range.end >= length);
    this.dataLength.set(length);
    this.loader.check(range.end, length, {
      loadMore: this.loadMore(),
      threshold: this.loadMoreThreshold(),
      hasMore: this.hasMore() && !this.dataLoading(),
    });
  }

  private updateLoadingDelay(loading: boolean): void {
    if (this.delayTimer !== null) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
    if (!loading) {
      this.loadingDelayed.set(false);
      return;
    }
    const delay = this.loadingIndicatorDelay();
    if (delay <= 0) {
      this.loadingDelayed.set(true);
    } else {
      this.delayTimer = setTimeout(() => {
        this.delayTimer = null;
        this.loadingDelayed.set(this.loading());
      }, delay);
    }
  }

  private readConfig(): DynamicHeightConfig {
    return {
      estimatedRowHeight: this.estimatedRowHeight(),
      minBufferPx: this.minBufferPx(),
      maxBufferPx: this.maxBufferPx(),
      maxPhysicalHeight: this.maxPhysicalHeight(),
      stickyHeader: this.stickyHeader(),
      ariaRowIndex: this.ariaRowIndex(),
      totalUnknown: !!this.loadMore() && this.hasMore(),
    };
  }
}
