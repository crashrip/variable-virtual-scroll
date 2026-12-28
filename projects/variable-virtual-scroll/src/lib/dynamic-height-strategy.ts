import type { ListRange } from '@angular/cdk/collections';
import type { CdkVirtualScrollViewport, VirtualScrollStrategy } from '@angular/cdk/scrolling';
import type { ChangeDetectorRef, EmbeddedViewRef, ViewContainerRef } from '@angular/core';
import { Observable, Subject, distinctUntilChanged } from 'rxjs';
import { writeAriaRowIndex } from './aria-row-index';
import { ignoreNoise, pixelStep } from './browser-rounding';
import { HeightIndex } from './height-index';
import { ItemMeasurer } from './item-measurer';
import { ScrollInputTracker } from './scroll-input';
import { ScrollMapper } from './scroll-mapper';
import { FlowSpacers, SpacerKind, spacerKindFor } from './flow-spacers';

/** Configuration of `DynamicHeightVirtualScrollStrategy`. */
export interface DynamicHeightConfig {
  /** Height for rows that have not been measured yet. Adapts to the measured average. */
  estimatedRowHeight: number;
  /** Re-render once less than this many px are rendered beyond the visible area. */
  minBufferPx: number;
  /** When re-rendering, render this many px beyond the visible area. */
  maxBufferPx: number;
  /**
   * Maximum physical height of the scroll area. Taller content is compressed (see
   * `ScrollMapper`). Browsers cap element heights at about 17.9M px (Firefox) and 33.5M px
   * (Chrome). Firefox loses `position: sticky` even earlier: beyond a scroll position of
   * 2^29 app units (about 8.95M px) the sticky header leaves the viewport. The default of 8M px
   * stays below both limits.
   */
  maxPhysicalHeight: number;
  /**
   * Whether a sticky header covers the top of the viewport. Affects `scrollToIndex` and
   * `scrolledIndexChange`. `'auto'` looks for an element with the class `dh-sticky`.
   */
  stickyHeader: boolean | 'auto';
  /**
   * Sets `aria-rowindex` / `aria-rowcount` in tables and `aria-posinset` / `aria-setsize` in
   * lists (`<ul>`, `<ol>`, `role="list"` or `role="feed"`).
   */
  ariaRowIndex: boolean;
  /**
   * More rows can still be loaded (`loadMore` with `hasMore`): the total is unknown, so
   * `aria-rowcount` / `aria-setsize` are `-1`.
   */
  totalUnknown?: boolean;
}

/** Where `scrollToIndex` puts the target (row or a part of it) in the visible area. */
export interface DynamicHeightScrollOptions {
  behavior?: ScrollBehavior;
  /** Distance (px) from the top of the row to the part that should be shown. Default 0. */
  offset?: number;
  /** Height (px) of that part, for `align: 'center'`. Default 0. */
  height?: number;
  /** `'start'` (default): at the top, below a sticky header. `'center'`: vertically centered. */
  align?: 'start' | 'center';
}

/** One rendered item: its data index and its DOM nodes. */
export interface RenderedItem {
  index: number;
  nodes: readonly Node[];
}

export const DYNAMIC_HEIGHT_DEFAULT_CONFIG: Readonly<DynamicHeightConfig> = {
  estimatedRowHeight: 48,
  minBufferPx: 300,
  maxBufferPx: 700,
  maxPhysicalHeight: 8_000_000,
  stickyHeader: 'auto',
  ariaRowIndex: true,
};

/**
 * Snapshot of the internal state, e.g. for debugging and demos.
 * @experimental The fields can change in minor versions.
 */
export interface DynamicHeightMetrics {
  dataLength: number;
  renderedRange: ListRange;
  firstVisibleIndex: number;
  measuredCount: number;
  estimatedRowHeight: number;
  logicalScrollOffset: number;
  physicalScrollOffset: number;
  logicalSize: number;
  physicalSize: number;
  ratio: number;
}

/**
 * A row that `scrollToIndex` should bring to the top. Its offset is only an estimate until the
 * rows around it are measured, so it stays active and every height change re-aims at it (see
 * `withAnchor`). It ends when the position no longer changes, after `MAX_TARGET_PASSES`, when
 * the user scrolls away, or (for smooth scrolling) in `onIdle`, which lands on it exactly.
 */
interface ScrollTarget {
  index: number;
  /** Distance (px) from the top of the row; stays valid when rows above change their height. */
  offset: number;
  height: number;
  align: 'start' | 'center';
  smooth: boolean;
  /** Number of height changes that re-aimed at the target so far. */
  passes: number;
}

/** Time without scroll input before idle work runs (ms). */
const IDLE_MS = 150;
/** Dropped heights count at most like this many measured rows (see `priorHeights`). */
const MAX_PRIOR_ROWS = 20;
/** Weight (as a number of rows) of the moving average when estimating during a scrollbar drag (see `dragEstimate`). */
const RECENT_ROWS = 10;
/** At most this many re-aims at a `scrollToIndex` target. */
const MAX_TARGET_PASSES = 8;
/** The estimate is replaced by the measured average once they differ by more than this share. */
const ESTIMATE_TOLERANCE = 0.1;
/**
 * Largest difference (px) between the known height of a row and its height as the first
 * rendered row that is treated as a border effect (see `firstRowCompensation`).
 */
const FIRST_ROW_TOLERANCE = 2;
/** Nesting limit of `renderNow`: measuring can request more rows, which are measured again. */
const MAX_RENDER_DEPTH = 3;
/** Scroll position differences below this (px) are not worth writing or re-aiming. */
const SUBPIXEL = 0.5;
/** Within this distance (px) of the end, the list counts as scrolled to the end. */
const END_SNAP_PX = 1;
/**
 * The bottom placeholder row stays this much (px) short, so estimation errors never enlarge
 * the scroll area.
 */
const BOTTOM_SPACER_MARGIN = 2;
/** Drift (physical px) below this is left alone in compressed mode. */
const MIN_DRIFT = 1;

/**
 * Virtual scroll strategy for items of different, unknown heights. Designed for very large
 * data sets (millions of rows):
 *
 * - offsets, lookups and updates in O(log n) through `HeightIndex`,
 * - row heights measured after rendering, straight from the views of `cdkVirtualFor`, so
 *   rows from `ngTemplateOutlet` / `ngComponentOutlet` work too (see `ItemMeasurer`),
 * - scroll anchoring: content in view does not jump when rows above it get measured,
 * - content taller than the browser's height limit stays fully scrollable
 *   (see `ScrollMapper`).
 *
 * ## Update cycle
 *
 * Everything that changes heights runs through `withAnchor`: it keeps the anchor row in place
 * by correcting the scroll position, then places the rendered rows and picks the range.
 * Entry points:
 *
 * - scroll event (`onContentScrolled`): map the new scroll position, pick the range, render,
 * - rows rendered by the viewport (`onContentRendered`) or changed later (`ResizeObserver` /
 *   `MutationObserver` of the `ItemMeasurer`): `measureRenderedRows`,
 * - data length, configuration, `invalidateHeights`, `scrollToIndex`,
 * - `onIdle`, `IDLE_MS` after the last input: work that would disturb a scroll gesture.
 *
 * The cycle is re-entrant: `measureRenderedRows` → `withAnchor` → `updateRange` can request
 * a new range, and `renderNow` renders it right away and measures again. Writing the
 * placeholder rows triggers the `MutationObserver`, which measures once more later. Guards:
 * `measuring` (no nested measurement), `renderDepth` (at most `MAX_RENDER_DEPTH` nested
 * renders) and `isRenderPending()` (never measure a DOM that still shows the old range).
 */
export class DynamicHeightVirtualScrollStrategy implements VirtualScrollStrategy {
  private readonly indexChange = new Subject<number>();
  readonly scrolledIndexChange: Observable<number> = this.indexChange.pipe(distinctUntilChanged());
  private readonly rendered = new Subject<void>();
  /** After the rendered items were measured (new range, new rows or size changes). */
  readonly renderedChange: Observable<void> = this.rendered.asObservable();
  /**
   * Called after every range check with the requested range and the data length, e.g. to load
   * more data near the end (see `DynamicHeightDirective.loadMore`).
   */
  onRangeChecked: ((range: ListRange, length: number) => void) | null = null;

  private readonly heights: HeightIndex;
  private readonly mapper = new ScrollMapper();
  private readonly measurer = new ItemMeasurer(() => this.measureRenderedRows());
  private readonly input = new ScrollInputTracker(IDLE_MS);
  private readonly spacers = new FlowSpacers();
  /** Container of the items for which `spacerKind` was determined. */
  private spacerParent: Element | null = null;
  private spacerKind: SpacerKind | null = null;

  // --- Connection to the viewport and to `cdkVirtualFor`
  private viewport: CdkVirtualScrollViewport | null = null;
  private host: HTMLElement | null = null;
  private wrapper: HTMLElement | null = null;
  private spacer: HTMLElement | null = null;
  private scrollElement: HTMLElement | null = null;
  /** View container of `cdkVirtualFor` (see `VirtualForObserver`). */
  private views: ViewContainerRef | null = null;
  /** Change detector of the view that contains `cdkVirtualFor`, for same-frame rendering. */
  private changeDetector: ChangeDetectorRef | null = null;
  /** Cleanup of listeners and observers registered in `attach`. */
  private teardown: (() => void)[] = [];

  // --- Layout
  /** Height in front of the first item (e.g. `<thead>`). */
  private leadingHeight = 0;
  /** Height after the last item (e.g. `<tfoot>`). */
  private trailingHeight = 0;
  /** Range last requested from the viewport. */
  private range: ListRange = { start: 0, end: 0 };
  /**
   * Physical scroll height held fixed while the scrollbar is dragged, `null` otherwise. Chrome
   * drops the pointer movement of every drag step in which the scroll height changes (rows
   * measured at a different height than estimated), so the thumb would fall far behind the
   * cursor. Applied when the drag ends (`onScrollbarReleased`).
   */
  private frozenPhysicalSize: number | null = null;
  /** Whether a sticky header (`.dh-sticky`) was found during the last measurement. */
  private hasStickyHeader = false;
  /** Last offset written to the wrapper transform, to skip identical writes. */
  private writtenOffset = NaN;
  /**
   * With `border-collapse: collapse` the border between two rows belongs half to each of them.
   * The first rendered row follows the placeholder row, which has no border, so it is about
   * half a border shorter than the same row further down. Instead of storing that height (and
   * shifting every row by half a pixel each time the range changes), the known height is kept
   * and the difference is added to the top placeholder row.
   */
  private firstRowCompensation = 0;
  /** Whether the configured estimate was replaced by the first measured average. */
  private estimateAdapted = false;
  /**
   * Average height of rows whose heights were dropped (new order, filter), and for how many rows
   * it counts. The few rows rendered next say little about the others if heights differ a lot;
   * the old average keeps the estimate sensible until enough new rows are measured.
   */
  private priorHeights: { average: number; rows: number } | null = null;
  /** Moving average of the rows measured for the first time during the current scrollbar drag. */
  private recentHeight: number | null = null;

  // --- Scrolling
  private target: ScrollTarget | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  // --- Re-entrancy guards (see "Update cycle")
  /** Fallback for `isRenderPending` while no view container is registered. */
  private awaitingRender = false;
  private measuring = false;
  private renderDepth = 0;

  private warnedMissingObserver = false;
  /**
   * Set by `expectReorder`: the next data that is not a pure append drops the measured heights and
   * scrolls to the top. Expires after `REORDER_WAIT_MS` (a sort the app did not apply, e.g. a
   * failed server request, must not hit an unrelated data change much later).
   */
  private reorderPending = false;
  private reorderTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Data arrived without `expectReorder` (`'data'`), or a reorder was just applied (`'applied'`),
   * until the next macrotask. Inside one change detection the new data can reach `cdkVirtualFor`
   * before the code that calls `expectReorder` runs (effects have no fixed order), so a late
   * `expectReorder` still applies to that data; and a second `expectReorder` for the same data
   * (app and columns) does not stay pending.
   */
  private recent: 'data' | 'applied' | null = null;
  private recentTimer: ReturnType<typeof setTimeout> | null = null;
  /** The data `cdkVirtualFor` rendered last, to tell an append from a reorder. */
  private lastData: unknown = null;

  constructor(private readonly getConfig: () => DynamicHeightConfig = () => DYNAMIC_HEIGHT_DEFAULT_CONFIG) {
    this.heights = new HeightIndex(0, getConfig().estimatedRowHeight);
  }

  private get config(): DynamicHeightConfig {
    return this.getConfig();
  }

  // ---------------------------------------------------------------------------------------
  // VirtualScrollStrategy
  // ---------------------------------------------------------------------------------------

  attach(viewport: CdkVirtualScrollViewport): void {
    this.viewport = viewport;
    const host = viewport.elementRef.nativeElement;
    this.host = host;
    this.wrapper =
      viewport._contentWrapper?.nativeElement ??
      host.querySelector<HTMLElement>(':scope > .cdk-virtual-scroll-content-wrapper');
    this.spacer = host.querySelector<HTMLElement>(':scope > .cdk-virtual-scroll-spacer');
    this.scrollElement =
      (viewport.scrollable as unknown) === viewport
        ? host
        : viewport.scrollable.getElementRef().nativeElement;

    // The browser's own scroll anchoring would correct a second time.
    host.style.setProperty('overflow-anchor', 'none');
    if (this.scrollElement) {
      this.input.connect(this.scrollElement, () => this.onScrollbarReleased());
    }
    this.watchHostHeight();
    if (this.wrapper) {
      this.measurer.connect(this.wrapper);
    }
    this.mapper.syncPhysical(viewport.measureScrollOffset('top'));
    this.withAnchor(() => this.heights.resize(viewport.getDataLength()));
  }

  detach(): void {
    this.input.disconnect();
    for (const fn of this.teardown) {
      fn();
    }
    this.teardown = [];
    this.measurer.disconnect();
    this.removeSpacers();
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.clearReorder();
    if (this.recentTimer !== null) {
      clearTimeout(this.recentTimer);
      this.recentTimer = null;
      this.recent = null;
    }
    this.viewport = null;
    this.host = this.wrapper = this.spacer = this.scrollElement = null;
  }

  onContentScrolled(): void {
    if (!this.viewport || this.isHidden()) {
      return;
    }
    this.syncScrollPosition();
    this.updateRange();
    this.emitIndex();
    this.renderNow();
  }

  onDataLengthChanged(): void {
    const vp = this.viewport;
    if (!vp) {
      return;
    }
    const n = vp.getDataLength();
    // Appended data (e.g. loaded on demand) keeps the visible rows in place: staying at the end
    // would jump to the new end and request the next page right away.
    const grows = n > this.heights.length;
    if (n === 0) {
      this.rememberAverage();
    }
    this.withAnchor(() => {
      if (n !== this.heights.length) {
        this.heights.resize(n);
      }
    }, !grows);
  }

  onContentRendered(): void {
    this.awaitingRender = false;
    if (this.wrapper) {
      this.hasStickyHeader = !!this.wrapper.querySelector('.dh-sticky');
    }
    if (!this.views && this.viewport && this.viewport.getDataLength() > 0) {
      this.warnMissingObserver();
    }
    this.measureRenderedRows();
  }

  onRenderedOffsetChanged(): void {
    // The viewport wrote the transform itself (during change detection): sync the sticky offset.
    const offset = this.viewport?.getOffsetToRenderedContentStart();
    if (offset != null && this.wrapper) {
      this.writtenOffset = offset;
      this.wrapper.style.setProperty('--dh-sticky-offset', `${-offset}px`);
    }
  }

  scrollToIndex(index: number, behavior: ScrollBehavior | DynamicHeightScrollOptions = 'auto'): void {
    const vp = this.viewport;
    const n = this.heights.length;
    if (!vp || n === 0) {
      return;
    }
    const options: DynamicHeightScrollOptions = typeof behavior === 'string' ? { behavior } : behavior;
    const target: ScrollTarget = {
      index: Math.max(0, Math.min(n - 1, Math.floor(index))),
      offset: options.offset ?? 0,
      height: options.height ?? 0,
      align: options.align ?? 'start',
      // Smooth scrolling over a compressed scroll area cannot land precisely.
      smooth: options.behavior === 'smooth' && !this.mapper.scaled,
      passes: 0,
    };
    this.target = target;
    this.mapper.setLogical(this.targetOffset(target));
    const p = this.mapper.physicalTarget();
    if (target.smooth) {
      vp.scrollToOffset(p, 'smooth');
      this.scheduleIdle();
      return;
    }
    this.writeScrollTop(p);
    this.updateRange();
    this.emitIndex();
    this.scheduleIdle();
  }

  // ---------------------------------------------------------------------------------------
  // Public API (via the directive)
  // ---------------------------------------------------------------------------------------

  /**
   * Called by `VirtualForObserver` with the view container of `cdkVirtualFor` and the
   * change detector of the view that contains it.
   */
  registerViews(views: ViewContainerRef, changeDetector?: ChangeDetectorRef): void {
    this.views = views;
    this.changeDetector = changeDetector ?? null;
  }

  unregisterViews(views: ViewContainerRef): void {
    if (this.views === views) {
      this.removeSpacers();
      this.views = null;
      this.changeDetector = null;
    }
  }

  /**
   * Discards measured heights from `from` on, e.g. after sorting or filtering with the same
   * number of rows. Rendered rows are measured again right away.
   */
  invalidateHeights(from = 0): void {
    if (!this.viewport) {
      this.rememberAverage(from);
      this.heights.invalidate(from);
      return;
    }
    this.rememberAverage(from);
    this.withAnchor(() => this.heights.invalidate(from));
    this.measureRenderedRows();
  }

  /**
   * The data is about to be reordered (e.g. sorted): with the next data from `cdkVirtualFor`
   * (see `dataChanged`), the measured heights are dropped and the list scrolls to the top.
   */
  expectReorder(): void {
    if (this.recent === 'applied') {
      return;
    }
    if (this.recent === 'data') {
      this.markRecent('applied');
      this.applyReorder();
      return;
    }
    this.reorderPending = true;
    if (this.reorderTimer !== null) clearTimeout(this.reorderTimer);
    this.reorderTimer = setTimeout(() => {
      this.reorderTimer = null;
      this.reorderPending = false;
    }, REORDER_WAIT_MS);
  }

  /** Called by `VirtualForObserver` whenever `cdkVirtualFor` gets new data. */
  dataChanged(data?: unknown): void {
    const previous = this.lastData;
    this.lastData = data ?? null;
    if (!this.reorderPending) {
      if (this.recent === null) this.markRecent('data');
      return;
    }
    if (isAppend(previous, data, this.renderedRange)) {
      // More rows at the end (load more), the rendered rows unchanged: not the reorder.
      return;
    }
    this.clearReorder();
    this.markRecent('applied');
    this.applyReorder();
  }

  private markRecent(kind: 'data' | 'applied'): void {
    this.recent = kind;
    if (this.recentTimer !== null) clearTimeout(this.recentTimer);
    this.recentTimer = setTimeout(() => {
      this.recentTimer = null;
      this.recent = null;
    });
  }

  private clearReorder(): void {
    this.reorderPending = false;
    if (this.reorderTimer !== null) {
      clearTimeout(this.reorderTimer);
      this.reorderTimer = null;
    }
  }

  private applyReorder(): void {
    if (!this.viewport) {
      return;
    }
    this.target = null;
    this.rememberAverage();
    this.withAnchor(() => this.heights.invalidate(0), false);
    this.scrollToIndex(0, 'instant');
    // Rows that stay rendered (e.g. a filter that keeps the first rows) change neither the DOM
    // nor their size, so nothing else would measure them again.
    this.measurer.requestMeasure();
  }

  /** Rendered items in index order, with their DOM nodes (for search highlighting). */
  renderedItems(): RenderedItem[] {
    const views = this.views;
    const result: RenderedItem[] = [];
    if (!views || this.isRenderPending()) {
      return result;
    }
    for (let k = 0; k < views.length; k++) {
      const view = views.get(k) as EmbeddedViewRef<{ index: number }> | null;
      if (view && !view.destroyed) {
        result.push({ index: view.context.index, nodes: view.rootNodes as Node[] });
      }
    }
    return result;
  }

  /** Height of the area a sticky header covers at the top of the viewport. */
  getStickyInset(): number {
    return this.stickyHeaderInset();
  }

  /** Logical top offset of a row, relative to the start of the scroll content. */
  getOffsetOfIndex(index: number): number {
    return this.leadingHeight + this.heights.offset(index);
  }

  /** Re-reads the configuration (call it after inputs changed). */
  configChanged(): void {
    if (!this.estimateAdapted) {
      this.heights.estimate = this.config.estimatedRowHeight;
    }
    if (this.viewport) {
      this.refreshLayout();
    }
  }

  /** Whether the strategy is attached to a viewport. */
  get isAttached(): boolean {
    return this.viewport !== null;
  }

  /** Range last requested from the viewport. */
  get renderedRange(): ListRange {
    return { ...this.range };
  }

  getMetrics(): DynamicHeightMetrics {
    return {
      dataLength: this.heights.length,
      renderedRange: this.renderedRange,
      firstVisibleIndex: this.firstVisibleIndex(),
      measuredCount: this.heights.measured,
      estimatedRowHeight: this.heights.estimate,
      logicalScrollOffset: this.mapper.logical,
      physicalScrollOffset: this.mapper.physical,
      logicalSize: this.leadingHeight + this.heights.total + this.trailingHeight,
      physicalSize: this.mapper.physicalSize,
      ratio: this.mapper.ratio,
    };
  }

  // ---------------------------------------------------------------------------------------
  // Measurement and anchoring
  // ---------------------------------------------------------------------------------------

  /**
   * Reads the physical scroll position and updates the logical one. `onContentScrolled` only
   * runs once per frame, so measurements in between must sync first, or a correction would be
   * based on a stale position and undo the user's scrolling.
   */
  private syncScrollPosition(): void {
    const p = this.viewport!.measureScrollOffset('top');
    if (p === this.mapper.physical) {
      return;
    }
    const mode = this.input.onScroll(performance.now());
    this.mapper.onScroll(p, mode);
    // The user scrolled away from the target. A smooth target moves by itself; wheel, touch,
    // keys or the scrollbar (mode other than 'auto') end it too.
    if (this.target && (!this.target.smooth || mode !== 'auto')) {
      this.target = null;
    }
    this.scheduleIdle();
  }

  /** Measures the rendered rows, stores their heights (anchored) and renders more if needed. */
  private measureRenderedRows(): void {
    const vp = this.viewport;
    const views = this.views;
    const wrapper = this.wrapper;
    // While a new range is pending, the DOM still shows the old one. A hidden viewport
    // (`display: none`, e.g. an inactive tab) has no layout: every row would measure 0.
    if (!vp || !views || !wrapper || this.isRenderPending() || this.measuring || this.isHidden()) {
      return;
    }
    this.measuring = true;
    try {
      const result = this.measurer.measure(views, wrapper);
      // Our placeholder rows sit between the header and the first row, and after the last row.
      // The top ones render exactly at their written height (see `FlowSpacers`). Measuring
      // them would add the rounding of positions deep down in the document.
      const topSpacer = this.spacers.topHeightInDom;
      const bottomSpacer = this.spacers.bottomHeightInDom;
      const n = this.heights.length;
      this.withAnchor(() => {
        let compensation = 0;
        for (const item of result.items) {
          if (item.index < 0 || item.index >= n) {
            continue;
          }
          const borderEffect = this.firstRowBorderEffect(item.index, item.height);
          if (borderEffect !== null) {
            compensation = borderEffect;
            continue;
          }
          if (this.input.isDragging && this.heights.getMeasured(item.index) === undefined) {
            this.recentHeight ??= this.averageHeight() ?? item.height;
            this.recentHeight += (item.height - this.recentHeight) / RECENT_ROWS;
          }
          this.heights.set(item.index, item.height);
        }
        this.firstRowCompensation = compensation;
        if (result.leading !== null && result.trailing !== null) {
          // Measured against the wrapper top, which is far away deep in the document: ignore
          // rounding noise (see positionTolerance), take real changes.
          const leading = Math.max(0, result.leading - topSpacer);
          const trailing = Math.max(0, result.trailing - bottomSpacer);
          this.leadingHeight = ignoreNoise(this.leadingHeight, leading, result.tolerance);
          // The wrapper is cut off during a scrollbar drag (see `limitWrapperHeight`).
          if (this.frozenPhysicalSize === null) {
            this.trailingHeight = ignoreNoise(this.trailingHeight, trailing, result.tolerance);
          }
        }
        if (!this.estimateAdapted && this.heights.measured > 0) {
          // First measurement: replace the configured guess with reality right away.
          this.heights.estimate = this.heights.measuredAverage!;
          this.estimateAdapted = true;
        } else if (this.input.isDragging) {
          // Learn during the drag: otherwise the whole estimation error of the rows below is
          // left for the last pixels of the scrollbar, and the content races there.
          this.heights.estimate = this.dragEstimate();
        }
      });
      if (this.config.ariaRowIndex) {
        const container = (views.element.nativeElement as Node).parentElement;
        writeAriaRowIndex(
          container,
          this.heights.length,
          result.items,
          result.firstElements,
          this.config.totalUnknown ?? false,
        );
      }
    } finally {
      this.measuring = false;
    }
    // Measuring can reveal that more rows are needed (rows smaller than estimated).
    this.renderNow();
    if (!this.isRenderPending()) {
      this.rendered.next();
    }
  }

  /**
   * For the first rendered row below the top placeholder: the difference between its known
   * height and the measured one, if it is only the border effect described at
   * `firstRowCompensation`. `null` if the measured height should be stored.
   */
  private firstRowBorderEffect(index: number, measured: number): number | null {
    const start = this.range.start;
    if (index !== start || start === 0 || !this.spacers.hasTopInDom) {
      return null;
    }
    const known = this.heights.getMeasured(start);
    if (known !== undefined && Math.abs(known - measured) < FIRST_ROW_TOLERANCE) {
      return known - measured;
    }
    return null;
  }

  /**
   * Renders a requested range right away instead of in the viewport's next change detection.
   * The viewport would show the new rows one frame late at the earliest; while dragging the
   * scrollbar the position moves by thousands of rows per frame, so every painted frame would
   * be empty (including the sticky header, which lives inside the table). Running change
   * detection on the view with `cdkVirtualFor` here (during the scroll frame, before paint)
   * puts rows, transform and measurement into the same frame.
   */
  private renderNow(): void {
    const cdr = this.changeDetector;
    if (!cdr || !this.viewport || this.renderDepth >= MAX_RENDER_DEPTH || !this.isRenderPending()) {
      return;
    }
    this.renderDepth++;
    try {
      cdr.detectChanges();
      if (!this.isRenderPending()) {
        this.placeRenderedRows();
        this.measureRenderedRows();
      }
    } finally {
      this.renderDepth--;
    }
  }

  /** Recomputes size, scroll position and range without changing heights. */
  private refreshLayout(): void {
    this.withAnchor(() => {});
  }

  /**
   * Runs `mutate` (which changes heights) and keeps the first visible row at the same screen
   * position. Afterwards the total size, the scroll position, the content offset and the
   * rendered range are updated.
   */
  private withAnchor(mutate: () => void, keepEnd = true): void {
    this.syncScrollPosition();
    const prevLogical = this.mapper.logical;
    const wasAtEnd = keepEnd && prevLogical > 0 && prevLogical >= this.mapper.maxLogical - END_SNAP_PX;
    const anchor = this.captureAnchor(prevLogical);

    mutate();
    this.updateTotalSize();

    this.applyLogicalOffset(this.correctedLogicalOffset(prevLogical, wasAtEnd, anchor));

    // Fix the position of what is in the DOM now, then render more if needed.
    this.placeRenderedRows();
    this.updateRange();
    this.emitIndex();
  }

  /** The anchor row (see `findAnchor`) and its logical top before a height change. */
  private captureAnchor(logical: number): { index: number; top: number } | null {
    const visibleTop = logical - this.leadingHeight + this.stickyHeaderInset();
    if (!(visibleTop > 0) || this.heights.length === 0) {
      return null;
    }
    const index = this.findAnchor(visibleTop);
    return { index, top: this.getOffsetOfIndex(index) };
  }

  /**
   * Logical scroll position after a height change: on the `scrollToIndex` target if there is
   * one (re-aimed until it converges), at the end if the list was at the end, otherwise moved
   * by as much as the anchor row moved.
   */
  private correctedLogicalOffset(
    prevLogical: number,
    wasAtEnd: boolean,
    anchor: { index: number; top: number } | null,
  ): number {
    const target = this.target;
    if (target?.smooth) {
      // The browser animates towards the target: writing scrollTop now would cut the animation
      // short. `onIdle` lands exactly once it is over.
      return prevLogical;
    }
    if (target) {
      const logical = this.targetOffset(target);
      target.passes++;
      const converged = target.passes > 1 && Math.abs(logical - prevLogical) < SUBPIXEL;
      if (target.passes >= MAX_TARGET_PASSES || converged) {
        this.target = null;
      }
      return logical;
    }
    if (wasAtEnd) {
      return this.mapper.maxLogical;
    }
    if (anchor) {
      return prevLogical + (this.getOffsetOfIndex(anchor.index) - anchor.top);
    }
    return prevLogical;
  }

  /** Sets the logical scroll position and writes `scrollTop` if that is needed and worth it. */
  private applyLogicalOffset(logical: number): void {
    const physical = this.mapper.setLogical(logical);
    if (physical === null) {
      // Compressed: the scrollbar is brought in line while idle (`correctDrift`).
      return;
    }
    if (Math.abs(physical - this.mapper.physical) > SUBPIXEL) {
      this.writeScrollTop(physical);
    } else {
      // Too small to write: stay at the real scroll position. Otherwise the content would be
      // offset by the difference until the next scroll event resets it (visible as a jitter).
      this.mapper.syncPhysical(this.mapper.physical);
    }
  }

  /**
   * Row whose screen position must not change: the first visible row that was already
   * measured, because the user has seen it at its position. Rows that were just rendered for
   * the first time were only placed by the estimate, so anchoring them would turn the
   * estimation error of the rows in between into a visible jump. Falls back to the first
   * visible row.
   */
  private findAnchor(visibleTop: number): number {
    const first = this.heights.findIndex(visibleTop);
    const bottom = visibleTop + (this.viewport?.getViewportSize() ?? 0);
    const n = this.heights.length;
    for (let i = first; i < n; i++) {
      if (this.heights.getMeasured(i) !== undefined) {
        return i;
      }
      if (this.heights.offset(i + 1) >= bottom) {
        break;
      }
    }
    return first;
  }

  // ---------------------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------------------

  /** Requests a new range from the viewport once the rendered rows no longer cover the buffer. */
  private updateRange(): void {
    const vp = this.viewport;
    if (!vp) {
      return;
    }
    const n = this.heights.length;
    if (n === 0) {
      this.setRange({ start: 0, end: 0 });
      this.placeRenderedRows();
      this.onRangeChecked?.(this.range, 0);
      return;
    }
    const viewportSize = vp.getViewportSize();
    const top = this.mapper.logical - this.leadingHeight;
    const { minBufferPx } = this.config;
    const maxBufferPx = Math.max(this.config.maxBufferPx, minBufferPx);
    const { start, end } = this.range;
    const covered =
      end > start &&
      end <= n &&
      (start === 0 || this.heights.offset(start) <= top - minBufferPx) &&
      (end === n || this.heights.offset(end) >= top + viewportSize + minBufferPx);
    if (!covered) {
      const newStart = this.heights.findIndex(top - maxBufferPx);
      const newEnd = Math.min(n, this.heights.findIndex(top + viewportSize + maxBufferPx) + 1);
      this.setRange({ start: newStart, end: Math.max(newEnd, newStart + 1) });
    }
    this.placeRenderedRows();
    this.onRangeChecked?.(this.range, n);
  }

  private setRange(range: ListRange): void {
    const vp = this.viewport!;
    const current = vp.getRenderedRange();
    if (current.start !== range.start || current.end !== range.end) {
      this.awaitingRender = true;
      vp.setRenderedRange(range);
    }
    this.range = range;
  }

  /**
   * Places the rendered block so that row `range.start` is at its logical position,
   * translated into the physical scroll space.
   *
   * Items in a `<tbody>` or in a block container (`<div>`, `<ul>`, ...): placeholder elements
   * before and after the rendered items (see `FlowSpacers`) make the container span the whole
   * scroll height, and the wrapper stays at 0. A sticky header can only stick inside its
   * container. When Chrome scrolls on the compositor thread (scrollbar drag, fast wheel), it
   * paints frames before any script runs. With a container that only covers the rendered
   * items, the header would leave the viewport together with it in those frames. With a
   * full-height container, the compositor keeps the header in place by itself. Placeholders
   * also avoid huge transforms, which browsers round deep down in the list.
   *
   * Items in a flex or grid container: the content wrapper is moved with `translateY`, like
   * the CDK does it.
   */
  private placeRenderedRows(): void {
    const vp = this.viewport;
    if (!vp) {
      return;
    }
    // Row `start` belongs `offset(start) - logical` below the visible top; the content is
    // scrolled by `physical`. Without compression `physical === logical`.
    const rowsTop = this.mapper.physical + this.heights.offset(this.range.start) - this.mapper.logical;
    const host = this.spacerHost();
    // A placeholder cannot be negative: the rest moves the wrapper up.
    const shift = host ? Math.min(0, rowsTop) : rowsTop;
    // Keeps the viewport's own state in sync; it applies the transform together with the rows.
    vp.setRenderedContentOffset(shift);
    this.limitWrapperHeight(!!host);
    if (!this.isRenderPending()) {
      this.writeOffset(shift);
      if (host) {
        const topHeight = rowsTop - shift + this.firstRowCompensation;
        const first = this.firstRenderedNode(host.anchor) ?? host.anchor;
        this.spacers.write(host.kind, first, host.anchor, topHeight, this.bottomSpacerHeight(rowsTop));
      } else if (this.spacers.hasTopInDom) {
        this.removeSpacers();
      }
    }
  }

  /**
   * While the scroll height is held fixed (scrollbar drag), rendered rows close to the end can
   * reach beyond it and would make the scroll area taller after all. The wrapper clips its
   * content (`contain: content` from the CDK), so limiting its height prevents that. Only rows
   * below the visible area are cut off.
   */
  private limitWrapperHeight(hasPlaceholders: boolean): void {
    const wrapper = this.wrapper;
    if (!wrapper) {
      return;
    }
    const limit =
      hasPlaceholders && this.frozenPhysicalSize !== null ? `${this.frozenPhysicalSize}px` : '';
    if (wrapper.style.maxHeight !== limit) {
      wrapper.style.maxHeight = limit;
    }
  }

  /** Height of the bottom placeholder row: from the rendered rows to the end of the scroll area. */
  private bottomSpacerHeight(rowsTop: number): number {
    const { start, end } = this.range;
    const rowsHeight = this.heights.offset(end) - this.heights.offset(start);
    const contentEnd = rowsTop + this.leadingHeight + rowsHeight + this.trailingHeight;
    return Math.max(0, this.mapper.physicalSize - contentEnd - BOTTOM_SPACER_MARGIN);
  }

  /**
   * The container of the items if it takes placeholders (see `spacerKindFor`), with the
   * anchor comment of `cdkVirtualFor`. The display check reads computed styles, so its result
   * is cached per container.
   */
  private spacerHost(): { anchor: Node; kind: SpacerKind } | null {
    const anchor = this.views?.element.nativeElement as Node | undefined;
    const parent = anchor?.parentElement;
    if (!anchor || !parent) {
      return null;
    }
    if (parent !== this.spacerParent) {
      this.spacerParent = parent;
      this.spacerKind = spacerKindFor(parent);
    }
    return this.spacerKind ? { anchor, kind: this.spacerKind } : null;
  }

  /** The first DOM node of the first rendered item that sits in the same container as `anchor`. */
  private firstRenderedNode(anchor: Node): Node | null {
    const view = this.views?.get(0) as EmbeddedViewRef<unknown> | null | undefined;
    if (!view) {
      return null;
    }
    let first: Node | null = null;
    for (const node of view.rootNodes as Node[]) {
      if (node.parentNode !== anchor.parentNode) {
        continue;
      }
      if (!first || node.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) {
        first = node;
      }
    }
    return first;
  }

  private removeSpacers(): void {
    this.spacers.remove();
    this.firstRowCompensation = 0;
  }

  /** Writes the transform right away (same frame), when the DOM matches `range`. */
  private writeOffset(offset: number): void {
    const wrapper = this.wrapper;
    if (!wrapper || offset === this.writtenOffset) {
      return;
    }
    this.writtenOffset = offset;
    wrapper.style.transform = `translateY(${offset}px)`;
    wrapper.style.setProperty('--dh-sticky-offset', `${-offset}px`);
  }

  private updateTotalSize(): void {
    const vp = this.viewport;
    if (!vp) {
      return;
    }
    const logicalSize = this.leadingHeight + this.heights.total + this.trailingHeight;
    // While the scrollbar is dragged, the scroll height stays as it was (see `frozenPhysicalSize`).
    if (this.input.isDragging) {
      this.frozenPhysicalSize ??= this.mapper.physicalSize;
    } else {
      this.frozenPhysicalSize = null;
    }
    const physicalSize = this.mapper.setSizes(
      logicalSize,
      vp.getViewportSize(),
      this.config.maxPhysicalHeight,
      this.frozenPhysicalSize,
    );
    vp.setTotalContentSize(physicalSize);
    // The viewport applies the size during the next change detection. Writing it now lets a
    // scroll position correction in this frame use the new height.
    const height = `${physicalSize}px`;
    if (this.spacer && this.spacer.style.height !== height) {
      this.spacer.style.height = height;
    }
  }

  /**
   * The scrollbar drag ended: apply the real scroll height again. The content stays where it
   * is; only the scrollbar moves to the matching position.
   */
  private onScrollbarReleased(): void {
    this.recentHeight = null;
    if (this.frozenPhysicalSize !== null && this.viewport && !this.isHidden()) {
      this.frozenPhysicalSize = null;
      this.syncScrollPosition();
      this.updateTotalSize();
      this.applyLogicalOffset(this.mapper.logical);
      this.placeRenderedRows();
    }
    this.scheduleIdle();
  }

  private writeScrollTop(physical: number): void {
    const vp = this.viewport;
    if (!vp) {
      return;
    }
    vp.scrollToOffset(physical, 'instant');
    this.mapper.syncPhysical(vp.measureScrollOffset('top'));
  }

  // ---------------------------------------------------------------------------------------
  // Idle work
  // ---------------------------------------------------------------------------------------

  private scheduleIdle(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.onIdle();
    }, IDLE_MS);
  }

  /** Work that would disturb an ongoing scroll gesture. */
  private onIdle(): void {
    if (!this.viewport) {
      return;
    }
    if (this.input.isBusy(performance.now())) {
      this.scheduleIdle();
      return;
    }
    if (this.target?.smooth) {
      // Smooth scrolling ended: land exactly on rows that have been measured meanwhile.
      const { index, offset, height, align } = this.target;
      this.scrollToIndex(index, { behavior: 'instant', offset, height, align });
      return;
    }
    // Later size changes (e.g. an expanded row) are anchored normally again.
    this.target = null;
    this.adaptEstimate();
    this.correctDrift();
  }

  /** Average of the measured rows and of the rows whose heights were dropped before. */
  private averageHeight(): number | null {
    const measured = this.heights.measuredAverage;
    const prior = this.priorHeights;
    if (measured === null || !prior) {
      return measured;
    }
    const n = this.heights.measured;
    return (measured * n + prior.average * prior.rows) / (n + prior.rows);
  }

  /**
   * Estimate during a scrollbar drag: from the rows measured last. Tall rows often follow each
   * other, and then the average of all rows stays too low until the end.
   */
  private dragEstimate(): number {
    return this.recentHeight ?? this.averageHeight() ?? this.heights.estimate;
  }

  /** Before all heights are dropped: keeps their average for the estimate. */
  private rememberAverage(from = 0): void {
    const average = this.averageHeight();
    if (from <= 0 && average !== null) {
      const rows = this.heights.measured + (this.priorHeights?.rows ?? 0);
      this.priorHeights = { average, rows: Math.min(rows, MAX_PRIOR_ROWS) };
    }
  }

  /** Replaces the estimate with the measured average once they differ noticeably. */
  private adaptEstimate(): void {
    const avg = this.averageHeight();
    if (avg !== null && Math.abs(avg - this.heights.estimate) > this.heights.estimate * ESTIMATE_TOLERANCE) {
      this.withAnchor(() => (this.heights.estimate = avg));
    }
  }

  /**
   * Compressed mode: brings the scrollbar back in line with the logical position. Content does
   * not move: the placeholder rows change by the same amount.
   *
   * Only in steps that are whole CSS pixels and whole device pixels (see `pixelStep`):
   * browsers keep the scroll position on device pixels and in layout units. Any other
   * correction would draw the text at a different sub-pixel position afterwards (visible as a
   * small jerk of the text after every wheel step in Firefox). At the end the scrollbar must
   * reach the bottom exactly.
   */
  private correctDrift(): void {
    if (!this.mapper.scaled || Math.abs(this.mapper.drift) <= MIN_DRIFT) {
      return;
    }
    const atEnd = this.mapper.logical >= this.mapper.maxLogical;
    const step = pixelStep(this.devicePixelRatio());
    const correction = Math.round(this.mapper.drift / step) * step;
    if (atEnd || correction !== 0) {
      this.writeScrollTop(atEnd ? this.mapper.physicalTarget() : this.mapper.physical - correction);
      this.placeRenderedRows();
    }
  }

  // ---------------------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------------------

  /**
   * The viewport only re-measures itself on window resize; react to layout changes as well.
   * Compares with the size the viewport has cached, so a change between its first measurement
   * and the observer's first callback (e.g. a toolbar above it that renders later) counts too.
   */
  private watchHostHeight(): void {
    const host = this.host;
    if (typeof ResizeObserver === 'undefined' || !host) {
      return;
    }
    let hidden = false;
    const ro = new ResizeObserver(() => {
      const vp = this.viewport;
      if (!vp) return;
      if (this.isHidden()) {
        hidden = true;
        return;
      }
      if (hidden) {
        // Shown again: the browser dropped the scroll position while there was no layout.
        hidden = false;
        if (vp.measureScrollOffset('top') !== this.mapper.physical) this.writeScrollTop(this.mapper.physical);
        this.measureRenderedRows();
      }
      if (host.clientHeight !== vp.getViewportSize()) {
        vp.checkViewportSize();
      }
    });
    ro.observe(host);
    this.teardown.push(() => ro.disconnect());
  }

  /** Whether the viewport has no layout (`display: none` on it or an ancestor, or detached). */
  private isHidden(): boolean {
    const host = this.host;
    return !host || !host.isConnected || host.getClientRects().length === 0;
  }

  private devicePixelRatio(): number {
    return this.scrollElement?.ownerDocument.defaultView?.devicePixelRatio || 1;
  }

  /**
   * Height at the top of the viewport that a sticky header covers. Assumes that everything in
   * front of the first row (`leadingHeight`, e.g. the `<thead>`) is the sticky header.
   */
  private stickyHeaderInset(): number {
    const sticky = this.config.stickyHeader;
    return (sticky === 'auto' ? this.hasStickyHeader : sticky) ? this.leadingHeight : 0;
  }

  /**
   * Whether the requested range is not in the DOM yet. Read from the views themselves, because
   * several `onContentRendered` callbacks can run after one change detection.
   */
  private isRenderPending(): boolean {
    const views = this.views;
    if (!views) {
      return this.awaitingRender;
    }
    const length = this.range.end - this.range.start;
    if (views.length !== length) {
      return true;
    }
    if (length === 0) {
      return false;
    }
    const first = views.get(0) as EmbeddedViewRef<{ index: number }> | null;
    return first?.context.index !== this.range.start;
  }

  /** Logical scroll offset that puts the target (row, or a part of it) where it should be. */
  private targetOffset(target: ScrollTarget): number {
    const inset = this.stickyHeaderInset();
    const top = this.getOffsetOfIndex(target.index) + target.offset;
    let logical = top - inset;
    if (target.align === 'center') {
      const visible = (this.viewport?.getViewportSize() ?? 0) - inset;
      logical = top + target.height / 2 - inset - visible / 2;
    }
    return Math.max(0, Math.min(this.mapper.maxLogical, logical));
  }

  private firstVisibleIndex(): number {
    const visibleTop = this.mapper.logical - this.leadingHeight + this.stickyHeaderInset();
    return this.heights.findIndex(visibleTop);
  }

  private emitIndex(): void {
    if (this.heights.length > 0) {
      this.indexChange.next(this.firstVisibleIndex());
    }
  }

  private warnMissingObserver(): void {
    if (this.warnedMissingObserver || (typeof ngDevMode !== 'undefined' && !ngDevMode)) {
      return;
    }
    this.warnedMissingObserver = true;
    console.warn(
      'dynamicHeight: no cdkVirtualFor is registered, so rows cannot be measured. Import ' +
        'DYNAMIC_HEIGHT (or VirtualForObserver) in the component whose template ' +
        'contains *cdkVirtualFor.',
    );
  }
}

declare const ngDevMode: boolean | undefined;

/** How long `expectReorder` waits for the reordered data (ms). */
const REORDER_WAIT_MS = 10_000;

type Sliceable = { length: number; slice(start: number, end: number): ArrayLike<unknown> };

function isSliceable(value: unknown): value is Sliceable {
  return (
    !!value &&
    typeof (value as Sliceable).length === 'number' &&
    typeof (value as Sliceable).slice === 'function'
  );
}

/**
 * Whether `next` only adds rows at the end of `previous`: it is longer, and the rows in the
 * rendered range are the same objects. Works for arrays and array-likes with `slice()` (what
 * `cdkVirtualFor` itself uses).
 */
export function isAppend(previous: unknown, next: unknown, range: ListRange): boolean {
  if (!isSliceable(previous) || !isSliceable(next) || next.length <= previous.length) {
    return false;
  }
  const end = Math.min(range.end, previous.length);
  if (end <= range.start) {
    return true; // nothing of the old data rendered (e.g. it was empty)
  }
  const before = previous.slice(range.start, end);
  const after = next.slice(range.start, end);
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== after[i]) return false;
  }
  return true;
}
