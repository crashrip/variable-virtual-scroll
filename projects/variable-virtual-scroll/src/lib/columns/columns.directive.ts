import {
  DestroyRef,
  Directive,
  ElementRef,
  Injector,
  OnInit,
  PLATFORM_ID,
  afterNextRender,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { findDynamicHeight } from '../dynamic-height-registry';
import { DYNAMIC_HEIGHT_LABELS, DynamicHeightLabels } from '../labels';
import { limitWidths, naturalColumnWidths } from './auto-fit';
import { COLUMN_LAYOUT_FORMAT, COLUMN_STORAGE } from './column-storage';
import {
  ColumnDef,
  ColumnSort,
  ColumnsLayout,
  SortDirection,
  StoredColumnsLayout,
  clampWidth,
  fillLastColumn,
  insertionToIndex,
  moveItem,
  nextSort,
  parseLayout,
  pruneWidths,
  resolveOrder,
  sameSort,
  serializeLayout,
} from './columns-state';
import { HeaderCellBehavior } from './header-behavior';

/**
 * Emitted by `ColumnsDirective` (`layoutChange`) after a change by the user or through its API
 * (`reset`, `moveColumn`, `resizeColumn`, `autoFitColumns`, `setColumnVisible`, `sortBy`), not after loading or binding a layout.
 */
export interface ColumnsLayoutChange extends ColumnsLayout {
  reason: 'resize' | 'autofit' | 'move' | 'visibility' | 'sort' | 'reset';
  /** The column that was changed (missing for `reset` and for `autofit` of several columns). */
  key?: string;
}

/** Options of `ColumnsDirective.autoFitColumns`. */
export interface AutoFitOptions {
  /** Only these columns. Default: all shown columns that are not `resizable: false`. */
  keys?: readonly string[];
  /**
   * Columns with longer content stop at this width (px) and wrap, unless the table has free room.
   * Default 600. `maxWidth` in the column definition is never exceeded.
   */
  maxWidth?: number;
}

/** What `ColumnsDirective` needs from a `ColumnRowDirective` (interface to avoid an import cycle). */
export interface ColumnsRow {
  /** @internal Shows the visible cells in the column order. */
  applyOrder(): void;
}

/** Tables with a `ColumnsDirective`, so rows declared in other templates can find it (see `findColumns`). */
const registry = new WeakMap<Element, ColumnsDirective>();

/** The `ColumnsDirective` of the table that contains `node`, if any. */
export function findColumns(node: Node | null | undefined): ColumnsDirective | null {
  // nodeType instead of `instanceof Element`: no global Element on the server.
  const el = node?.nodeType === 1 ? (node as Element) : (node?.parentElement ?? null);
  const table = el?.closest('table');
  return (table && registry.get(table)) ?? null;
}

/** Measured widths of a table with automatic layout (see `ColumnsDirective.pinWidths`). */
interface PinnedWidths {
  /** Shown columns and their own widths when measured. */
  columns: string;
  /** `clientWidth` of the scroll container when measured. */
  container: number;
  widths: Record<string, number>;
  total: number;
}

/** Whether the app changed the content of a header cell, not the library its handles and symbols. */
function changesTitle(record: MutationRecord): boolean {
  if (record.type === 'characterData') return true;
  return [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(
    (node) =>
      node.nodeType === 3 ||
      (node.nodeType === 1 && !/(^|\s)dh-/.test((node as Element).getAttribute('class') ?? '')),
  );
}

/** Default of `AutoFitOptions.maxWidth`. */
const AUTO_FIT_MAX_WIDTH = 600;

/** Layout changes are saved this long (ms) after the last one. */
const SAVE_DELAY_MS = 250;

/**
 * Column state of a native table: order, widths and sorting of the columns whose cells are
 * marked with `*columnCell="key"` inside `columnRow` rows. Header cells (rows inside
 * `<thead>`) get a resize handle, can be dragged to another position and, if sortable, sort
 * on click; every row follows the order.
 *
 * ```html
 * <table [columns]="defs" storageKey="customers">
 *   <thead><tr columnRow><th *columnCell="'name'">Name</th>…</tr></thead>
 *   <tbody><tr *cdkVirtualFor="let r of rows" columnRow><td *columnCell="'name'">{{ r.name }}</td>…</tr></tbody>
 * </table>
 * ```
 */
@Directive({
  selector: 'table[columns]',
  exportAs: 'columns',
  host: { class: 'dh-columns' },
})
export class ColumnsDirective implements OnInit {
  /**
   * Optional definitions (initial width, limits, flags). Without them the header order applies.
   * Also the selector: `<table columns>` (no definitions) or `<table [columns]="defs">`.
   */
  readonly columns = input<readonly ColumnDef[], readonly ColumnDef[] | '' | null | undefined>(
    [],
    {
      transform: (v) => (Array.isArray(v) ? v : []),
    },
  );
  /** Saves order, widths and visibility under this key (default storage: `localStorage`). */
  readonly storageKey = input<string | null | undefined>(undefined);
  /** Whether columns without `sortable` in their definition can be sorted. Default `false`. */
  readonly sortable = input(false, { transform: booleanAttribute });
  /** Preferred column order; unknown keys are ignored, missing ones are appended. */
  readonly order = model<readonly string[]>([]);
  /** Widths in px (border box) that override `columns[].width`. */
  readonly widths = model<Readonly<Record<string, number>>>({});
  /** Shown (`true`) and hidden (`false`) columns; overrides `columns[].visible`. */
  readonly visibility = model<Readonly<Record<string, boolean>>>({});
  /**
   * The column the data is sorted by (`null`: unsorted). The table only manages this state:
   * sort the data yourself when it changes (`(sortChange)`).
   */
  readonly sort = model<ColumnSort | null>(null);
  /**
   * Sorting at the start (if `sort` is not bound to a value) and after `reset()`. The user can
   * still change or remove it.
   */
  readonly defaultSort = input<ColumnSort | null | undefined>(undefined);
  /**
   * After every resize, move, show, hide, sort or reset, by the user or through the API. Not named
   * `columnsChange`: together with the input `columns`, Angular would read that as `[(columns)]`.
   */
  readonly layoutChange = output<ColumnsLayoutChange>();

  /** @internal */
  readonly labels: DynamicHeightLabels = inject(DYNAMIC_HEIGHT_LABELS);
  private readonly table = inject<ElementRef<HTMLTableElement>>(ElementRef).nativeElement;
  private readonly storage = inject(COLUMN_STORAGE);
  private readonly format = inject(COLUMN_LAYOUT_FORMAT);
  /** On the server, header cells get no handles or grips (they would not match when hydrating). */
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  /** Visually hidden live region for keyboard moves (created on first use). */
  private liveRegion: HTMLElement | null = null;
  private readonly headers = new Map<string, HTMLElement>();
  private readonly behaviors = new Map<string, HeaderCellBehavior>();
  private readonly headerKeys = signal<readonly string[]>([]);
  private readonly rows = new Set<ColumnsRow>();
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Save waiting for `saveTimer`; run early on destroy. */
  private pendingSave: (() => void) | null = null;
  /** Set in `ngOnInit`, after the stored layout was loaded into `order` and `widths`. */
  private layoutLoaded = false;
  /** Last sort state the scroller was told about (see the sort effect). */
  private appliedSort: ColumnSort | null = null;
  /** Storage key the persistence effect last saw (`undefined`: not run yet). */
  private persistKey: string | null | undefined = undefined;
  /** Width of the scroll container the columns were last filled to. */
  private availableWidth = 0;
  private readonly injector = inject(Injector);
  /** Rows outside `<thead>`. */
  private readonly bodyRows = new Set<ColumnsRow>();
  /** The first body rows have their content, so automatic widths can be measured. */
  private bodyRendered = false;
  private pinned: PinnedWidths | null = null;
  /** Reports titles that change or get their text after the header was rendered (`{{ title }}`). */
  private titleObserver: MutationObserver | null = null;
  /** Rows show different columns until all are done: no widths can be measured. */
  private orderingRows = false;

  private readonly defs = computed(() => new Map(this.columns().map((d) => [d.key, d])));
  /** All known keys: definitions first, then keys that only appear in the header. */
  private readonly keys = computed(() =>
    resolveOrder(
      this.columns().map((d) => d.key),
      [...this.columns().map((d) => d.key), ...this.headerKeys()],
    ),
  );
  /** The order of all columns, including hidden ones. */
  readonly effectiveOrder = computed(() => resolveOrder(this.order(), this.keys()));
  /** Keys of the shown columns in their order, e.g. for the `colspan` of a detail row. */
  readonly visibleColumns = computed(() => this.effectiveOrder().filter((key) => this.isColumnVisible(key)));
  /** Width per key in px: user widths, then definition widths; keys without width are absent. */
  readonly effectiveWidths = computed(() => {
    const result: Record<string, number> = {};
    const own = this.widths();
    for (const key of this.keys()) {
      const def = this.defs().get(key);
      const w = own[key] ?? def?.width;
      if (typeof w === 'number' && w > 0) result[key] = clampWidth(w, def);
    }
    return result;
  });

  constructor() {
    registry.set(this.table, this);
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => {
      registry.delete(this.table);
      this.titleObserver?.disconnect();
      this.flushSave();
      for (const behavior of this.behaviors.values()) behavior.destroy();
      this.behaviors.clear();
      this.liveRegion?.remove();
    });

    // Order, widths or visibility changed through bindings or user actions: update the DOM.
    effect(() => {
      this.effectiveOrder();
      this.effectiveWidths();
      this.visibleColumns();
      untracked(() => this.applyLayout());
    });

    // Sort state or sortability changed: update the headers. A new sort order means new rows
    // at every index, so the scroller drops its measured heights once the sorted data arrives.
    effect(() => {
      const sort = this.sort();
      this.sortable();
      this.defs();
      untracked(() => {
        this.applySort();
        if (!sameSort(sort, this.appliedSort)) {
          this.appliedSort = sort;
          findDynamicHeight(this.table)?.expectReorder();
        }
      });
    });

    // Persist (debounced), as soon as the user changed something.
    effect(() => {
      const key = this.storageKey();
      // Read all of them first: the effect only runs again for signals it has read.
      const [order, widths, visibility] = [this.order(), this.widths(), this.visibility()];
      const changed =
        order.length > 0 || Object.keys(widths).length > 0 || Object.keys(visibility).length > 0;
      untracked(() => {
        if (key !== this.persistKey) {
          // A new key (e.g. another customer in the same component): write what is pending for
          // the old key, then show the layout stored under the new one instead of overwriting it.
          const first = this.persistKey === undefined;
          this.flushSave();
          this.persistKey = key;
          if (!first && this.layoutLoaded) this.loadLayout(key, true);
          return;
        }
        if (key) this.scheduleSave(key, changed ? this.storedLayout() : null);
      });
    });

    this.watchContainerWidth(destroyRef);
  }

  ngOnInit(): void {
    this.layoutLoaded = true;
    if (!this.sort()) this.sort.set(this.defaultSort() ?? null);
    // The sort state given by a binding is the one the data already has.
    this.appliedSort = this.sort();
    this.loadLayout(this.storageKey(), false);
  }

  /**
   * Applies the layout stored under `key`. `replace`: what is shown now is dropped (another key
   * at runtime); otherwise the stored values are merged into the bound ones (start).
   */
  private loadLayout(key: string | null | undefined, replace: boolean): void {
    const stored = key ? parseLayout(this.storage.load(key), this.format) : null;
    if (!stored && !replace) return;
    if (stored) this.dropDefaults(stored, replace);
    if (replace) {
      this.order.set(stored?.order ?? []);
      this.widths.set(stored?.widths ?? {});
      this.visibility.set(stored?.visibility ?? {});
      return;
    }
    if (stored!.order.length) this.order.set(stored!.order);
    this.widths.set({ ...this.widths(), ...stored!.widths });
    this.visibility.set({ ...this.visibility(), ...stored!.visibility });
  }

  /**
   * Every column is stored, also those the user never touched. Values that equal the definitions
   * are not user changes, unless they override a bound value.
   */
  private dropDefaults(stored: ColumnsLayout, replace: boolean): void {
    const widths = replace ? {} : this.widths();
    const visibility = replace ? {} : this.visibility();
    for (const [key, def] of this.defs()) {
      if (!(key in widths) && def.width != null && stored.widths[key] === clampWidth(def.width, def)) {
        delete stored.widths[key];
      }
    }
    for (const key of Object.keys(stored.visibility)) {
      if (!(key in visibility) && stored.visibility[key] === (this.defs().get(key)?.visible ?? true)) {
        delete stored.visibility[key];
      }
    }
    const keys = this.keys();
    const bound = !replace && this.order().length > 0;
    if (!bound && stored.order.length === keys.length && keys.every((k, i) => k === stored.order[i])) {
      stored.order = [];
    }
  }

  /**
   * The layout to save: every known column. Changed columns that are not there at the moment
   * (e.g. defined only for some users) keep their entry.
   */
  private storedLayout(): StoredColumnsLayout {
    const own = this.widths();
    const widths = this.effectiveWidths();
    const all = [...this.keys(), ...this.order(), ...Object.keys(own), ...Object.keys(this.visibility())];
    return {
      columns: resolveOrder(this.order(), all).map((id) => ({
        id,
        visible: this.isColumnVisible(id),
        width: widths[id] ?? own[id] ?? null,
      })),
    };
  }

  /** Current layout (order of all known columns, the effective widths, visibility and sorting). */
  getLayout(): ColumnsLayout {
    const order = [...this.effectiveOrder()];
    return {
      order,
      widths: { ...this.effectiveWidths() },
      visibility: Object.fromEntries(order.map((key) => [key, this.isColumnVisible(key)])),
      sort: this.sort(),
    };
  }

  /**
   * Back to the definitions: order, widths and visibility from `columns` (or the header and CSS),
   * sorted by `defaultSort`. Deletes the stored layout.
   */
  reset(): void {
    const key = this.storageKey();
    if (key) {
      // A save that is still waiting would write the old layout back.
      clearTimeout(this.saveTimer);
      this.pendingSave = null;
      this.storage.remove(key);
    }
    this.order.set([]);
    this.widths.set({});
    this.visibility.set({});
    this.sort.set(this.defaultSort() ?? null);
    this.pinned = null;
    this.applyLayout();
    this.layoutChange.emit({ reason: 'reset', ...this.getLayout() });
  }

  /** Moves the column `key` to position `index` of the effective order. */
  moveColumn(key: string, index: number): void {
    const order = this.effectiveOrder();
    const from = order.indexOf(key);
    if (from < 0) return;
    const next = moveItem(order, from, index);
    if (next.every((k, i) => k === order[i])) return;
    this.order.set(next);
    // Synchronously, so the moved header keeps focus and the drop shows without delay.
    this.applyLayout();
    this.layoutChange.emit({ reason: 'move', key, ...this.getLayout() });
  }

  /** Sets the width of `key` (clamped). `commit` emits `layoutChange`. */
  resizeColumn(key: string, px: number, commit = true): void {
    const width = clampWidth(px, this.defs().get(key));
    if (this.widths()[key] !== width) {
      this.widths.set({ ...this.widths(), [key]: width });
      this.applyWidths();
    }
    if (commit) this.layoutChange.emit({ reason: 'resize', key, ...this.getLayout() });
  }

  /** Removes the user width of `key` (back to `columns[].width` or the CSS). */
  resetColumnWidth(key: string): void {
    if (!(key in this.widths())) return;
    const { [key]: _removed, ...rest } = this.widths();
    this.widths.set(rest);
    this.applyWidths();
    this.layoutChange.emit({ reason: 'resize', key, ...this.getLayout() });
  }

  /**
   * Fits the columns to their content, like in Excel: as wide as the title and the longest cell of
   * the rows that are rendered now (rows further down are not in the DOM). The widths count as set
   * by the user, `reset()` goes back.
   */
  autoFitColumns(options: AutoFitOptions = {}): void {
    if (!this.isBrowser) return;
    const natural = naturalColumnWidths(this.table);
    const keys = this.orderedHeaders()
      .map((h) => h.key)
      .filter((key) => (options.keys ? options.keys.includes(key) : this.defs().get(key)?.resizable !== false));
    // No width: the table is not visible.
    if (!keys.length || !keys.every((key) => natural[key] > 0)) return;
    // The other columns stay as they are.
    this.freezeWidths();
    const wanted: Record<string, number> = {};
    for (const key of keys) wanted[key] = clampWidth(natural[key], this.defs().get(key));
    const effective = this.effectiveWidths();
    let others = 0;
    for (const { key } of this.orderedHeaders()) if (!(key in wanted)) others += effective[key] ?? 0;
    const available = this.measureAvailableWidth() - others;
    this.widths.set({ ...this.widths(), ...limitWidths(wanted, options.maxWidth ?? AUTO_FIT_MAX_WIDTH, available) });
    this.applyWidths();
    this.layoutChange.emit({
      reason: 'autofit',
      ...(keys.length === 1 ? { key: keys[0] } : {}),
      ...this.getLayout(),
    });
  }

  /** Fits one column to its content (double click on its border), see `autoFitColumns`. */
  autoFitColumn(key: string): void {
    this.autoFitColumns({ keys: [key] });
  }

  /** Shows or hides the column `key`. It keeps its position, width and sorting. */
  setColumnVisible(key: string, visible: boolean): void {
    if (this.isColumnVisible(key) === visible) return;
    this.visibility.set({ ...this.visibility(), [key]: visible });
    this.applyLayout();
    this.layoutChange.emit({ reason: 'visibility', key, ...this.getLayout() });
  }

  /** Whether the column `key` is shown. */
  isColumnVisible(key: string): boolean {
    return this.visibility()[key] ?? this.defs().get(key)?.visible ?? true;
  }

  /** Sorts by `key` in `direction`, or removes the sorting with `null` (also for a sortable key). */
  sortBy(key: string | null, direction: SortDirection | null = 'asc'): void {
    const next = key && direction ? { key, direction } : null;
    if (sameSort(next, this.sort())) return;
    this.sort.set(next);
    this.layoutChange.emit({ reason: 'sort', key: key ?? undefined, ...this.getLayout() });
  }

  /** Whether a click on the header of `key` sorts. */
  isSortable(key: string): boolean {
    return this.defs().get(key)?.sortable ?? this.sortable();
  }

  // ---------------------------------------------------------------- internal (ColumnRowDirective, header)

  /** @internal A click on a sortable header: next state of the cycle asc → desc → unsorted. */
  toggleSort(key: string): void {
    if (!this.isSortable(key)) return;
    const next = nextSort(this.sort(), key);
    this.sort.set(next);
    this.layoutChange.emit({ reason: 'sort', key, ...this.getLayout() });
  }

  /**
   * @internal Moves `key` to the gap `insertion` between the rendered header cells
   * (0 = before the first, `length` = after the last). The full order can also contain
   * columns without a rendered header cell, so the gap is mapped to an index in it.
   */
  moveColumnToHeaderGap(key: string, insertion: number): void {
    const order = this.effectiveOrder();
    const from = order.indexOf(key);
    const gapKey = this.orderedHeaders().map((h) => h.key)[insertion];
    const gap = gapKey != null ? order.indexOf(gapKey) : order.length;
    this.moveColumn(key, insertionToIndex(from, gap));
  }

  /** @internal Position of `key` in the rendered order (unknown keys last). */
  rank(key: string): number {
    const i = this.effectiveOrder().indexOf(key);
    return i < 0 ? Number.POSITIVE_INFINITY : i;
  }

  /** @internal */
  def(key: string): ColumnDef | undefined {
    return this.defs().get(key);
  }

  /** @internal */
  registerRow(row: ColumnsRow, header: boolean): void {
    this.rows.add(row);
    if (header) return;
    this.bodyRows.add(row);
    if (this.isBrowser && this.bodyRows.size === 1 && !this.bodyRendered) {
      afterNextRender(
        () => {
          this.bodyRendered = this.bodyRows.size > 0;
          if (this.bodyRendered && !this.pinned) this.applyWidths();
        },
        { injector: this.injector },
      );
    }
  }

  /** @internal */
  unregisterRow(row: ColumnsRow): void {
    this.rows.delete(row);
    this.bodyRows.delete(row);
    if (!this.bodyRows.size) this.bodyRendered = false;
  }

  /** @internal A header cell was rendered: remember it and add the resize/drag/sort behavior. */
  attachHeader(key: string, el: HTMLElement): () => void {
    this.behaviors.get(key)?.destroy();
    this.headers.set(key, el);
    if (this.isBrowser) {
      const behavior = new HeaderCellBehavior(this, key, el);
      this.behaviors.set(key, behavior);
      behavior.updateSort(this.isSortable(key), this.sortDirection(key));
      this.observeTitle(el);
    }
    if (!this.headerKeys().includes(key)) this.headerKeys.update((keys) => [...keys, key]);
    if (!this.orderingRows) this.applyWidths();
    this.updateEdges();
    return () => {
      if (this.headers.get(key) !== el) return;
      this.behaviors.get(key)?.destroy();
      this.behaviors.delete(key);
      this.headers.delete(key);
      if (!this.orderingRows) this.applyWidths();
      this.updateEdges();
    };
  }

  /**
   * The arrow is placed next to the title's text, which can come later than the cell: bindings are
   * only filled in after it was created, translations even later.
   */
  private observeTitle(el: HTMLElement): void {
    if (typeof MutationObserver === 'undefined') return;
    this.titleObserver ??= new MutationObserver((records) => {
      if (!records.some(changesTitle)) return;
      this.pinned = null;
      this.applyWidths();
    });
    this.titleObserver.observe(el, { childList: true, characterData: true, subtree: true });
  }

  /** @internal Tells screen readers about `message` (polite live region next to the table). */
  announce(message: string): void {
    let region = this.liveRegion;
    if (!region) {
      region = this.table.ownerDocument.createElement('span');
      region.className = 'dh-visually-hidden';
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('aria-atomic', 'true');
      this.table.insertAdjacentElement('afterend', region);
      this.liveRegion = region;
    }
    // Set after a short delay, so the region exists before its first content.
    const target = region;
    setTimeout(() => (target.textContent = message), 50);
  }

  /** @internal */
  behaviorOf(key: string): HeaderCellBehavior | undefined {
    return this.behaviors.get(key);
  }

  /** @internal Header cells in rendered order. */
  orderedHeaders(): { key: string; el: HTMLElement }[] {
    return this.effectiveOrder()
      .map((key) => ({ key, el: this.headers.get(key)! }))
      .filter((h) => h.el?.isConnected);
  }

  /**
   * @internal Before the first resize: fixes every column without a width at its current
   * width, so resizing one column does not redistribute the others.
   */
  freezeWidths(): void {
    const effective = this.effectiveWidths();
    const measured: Record<string, number> = {};
    for (const { key, el } of this.orderedHeaders()) {
      if (effective[key] == null) measured[key] = el.getBoundingClientRect().width;
    }
    if (Object.keys(measured).length) {
      this.widths.set({ ...this.widths(), ...pruneWidths(measured, this.keys(), this.defs()) });
      this.applyWidths();
    }
  }

  /** @internal The element that scrolls the table horizontally. */
  scrollContainer(): HTMLElement {
    return (
      (this.table.closest('cdk-virtual-scroll-viewport') as HTMLElement | null) ??
      this.table.parentElement ??
      this.table
    );
  }

  private sortDirection(key: string): SortDirection | null {
    const sort = this.sort();
    return sort?.key === key ? sort.direction : null;
  }

  private applySort(): void {
    for (const [key, behavior] of this.behaviors) {
      behavior.updateSort(this.isSortable(key), this.sortDirection(key));
    }
    this.placeHeaderSymbols();
  }

  /** Places sort arrows and drag symbols where the titles leave room. Reads and writes in batches. */
  private placeHeaderSymbols(): void {
    const behaviors = [...this.behaviors.values()];
    for (const b of behaviors) b.resetPlacement();
    const titles = behaviors.map((b) => b.measureTitle());
    behaviors.forEach((b, i) => b.showArrow(titles[i]));
    const symbols = behaviors.map((b) => b.measureSymbols());
    behaviors.forEach((b, i) => b.applySymbols(symbols[i]));
  }

  private applyLayout(): void {
    this.applyOrder();
    this.applyWidths();
  }

  private applyOrder(): void {
    this.orderingRows = true;
    try {
      for (const row of this.rows) row.applyOrder();
    } finally {
      this.orderingRows = false;
    }
    this.updateEdges();
  }

  /** Tells every header cell which column its left edge resizes (the one rendered before it). */
  private updateEdges(): void {
    let previous: string | null = null;
    for (const { key } of this.orderedHeaders()) {
      const behavior = this.behaviors.get(key);
      behavior?.setPreviousColumn(previous);
      previous = behavior?.resizable ? key : null;
    }
  }

  /**
   * Widths go onto the header cells: with `table-layout: fixed` the first row decides the
   * column widths. Once every column has a width, the table gets their sum as its width, so a
   * wider column makes the table scroll horizontally instead of squeezing the others. If the
   * sum is smaller than the visible width, the last column takes the rest (display only: the
   * stored widths stay as the user set them). Without a width for every column, see `pinWidths`.
   */
  private applyWidths(): void {
    const widths = this.effectiveWidths();
    const ordered = this.orderedHeaders().map((h) => h.key);
    let complete = this.headers.size > 0;
    for (const key of this.headers.keys()) {
      if (widths[key] == null) complete = false;
    }
    const pinned = complete ? null : this.pinWidths(widths, ordered);
    this.availableWidth = (complete || pinned) && this.isBrowser ? this.measureAvailableWidth() : 0;
    const display = complete ? fillLastColumn(widths, ordered, this.availableWidth) : pinned;
    for (const [key, el] of this.headers) {
      const w = display ? display.widths[key] : widths[key];
      if (w != null) {
        el.style.boxSizing = 'border-box';
        el.style.width = `${w}px`;
      } else {
        el.style.width = '';
        el.style.boxSizing = '';
      }
      this.behaviors.get(key)?.update(widths[key]);
    }
    const fixed = display && Number.isFinite(display.total);
    this.table.style.width = fixed ? `${display.total}px` : '';
    this.table.style.tableLayout = fixed ? 'fixed' : '';
    this.placeHeaderSymbols();
  }

  /**
   * With automatic table layout, the browser fits the columns to the rendered rows, so they would
   * change while scrolling. The widths it chose for the first rows are therefore kept (display
   * only: not in `widths`, not stored). They are measured again when the shown columns, their own
   * widths or the visible width change. `null`: nothing to keep.
   */
  private pinWidths(
    widths: Readonly<Record<string, number>>,
    ordered: readonly string[],
  ): PinnedWidths | null {
    if (!this.isBrowser) return null;
    const columns = JSON.stringify([...ordered].sort().map((key) => [key, widths[key] ?? null]));
    const container = this.scrollContainer().clientWidth;
    const old = this.pinned;
    // Without rows or while hidden (no width) there is nothing to measure.
    const measurable = this.bodyRendered && container > 0;
    if (old && old.columns === columns && (old.container === container || !measurable)) return old;
    this.pinned = null;
    if (!measurable) return null;

    for (const behavior of this.behaviors.values()) behavior.resetPlacement();
    this.table.style.width = this.table.style.tableLayout = '';
    for (const [key, el] of this.headers) {
      el.style.width = widths[key] != null ? `${widths[key]}px` : '';
      if (widths[key] != null) el.style.boxSizing = 'border-box';
    }
    // Fixed layout does not depend on the rows.
    if (getComputedStyle(this.table).tableLayout === 'fixed') return null;
    const measured: Record<string, number> = {};
    let total = 0;
    for (const { key, el } of this.orderedHeaders()) {
      measured[key] = el.getBoundingClientRect().width;
      total += measured[key];
    }
    if (total > 0) this.pinned = { columns, container, widths: measured, total };
    return this.pinned;
  }

  /** Width the table can take without horizontal scrolling. */
  private measureAvailableWidth(): number {
    const container = this.scrollContainer();
    if (container === this.table) return 0;
    // Space in front of the table inside the scrolled content (padding, margins).
    const inset =
      this.table.getBoundingClientRect().left -
      container.getBoundingClientRect().left -
      container.clientLeft +
      container.scrollLeft;
    return Math.max(0, container.clientWidth - Math.max(0, inset));
  }

  /** Refills the last column when the visible width changes (window or layout resize). */
  private watchContainerWidth(destroyRef: DestroyRef): void {
    const win = this.table.ownerDocument.defaultView;
    if (!win || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    let observed: Element | null = null;
    const ro = new ResizeObserver(() => {
      if (frame) return;
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        // Also when the container had no width before (e.g. shown after `display: none`).
        if (this.measureAvailableWidth() !== this.availableWidth) {
          this.applyWidths();
        }
      });
    });
    // The scroll container is only known once the table is in the DOM.
    const observe = () => {
      const container = this.scrollContainer();
      if (container !== observed && container !== this.table) {
        if (observed) ro.unobserve(observed);
        ro.observe(container);
        observed = container;
      }
    };
    let destroyed = false;
    queueMicrotask(() => {
      if (!destroyed) observe();
    });
    destroyRef.onDestroy(() => {
      destroyed = true;
      ro.disconnect();
      win.cancelAnimationFrame(frame);
    });
  }

  /**
   * Saves `layout` after `SAVE_DELAY_MS`. `null` (nothing changed by the user, e.g. after
   * `reset()`) removes the stored one instead, so the definitions apply on the next load. Before `ngOnInit` the stored layout is not loaded yet:
   * nothing to do.
   */
  private scheduleSave(key: string, layout: StoredColumnsLayout | null): void {
    clearTimeout(this.saveTimer);
    if (!layout && !this.layoutLoaded) {
      this.pendingSave = null;
      return;
    }
    this.pendingSave = layout
      ? () => this.storage.save(key, serializeLayout(layout, this.format))
      : () => this.storage.remove(key);
    this.saveTimer = setTimeout(() => this.flushSave(), SAVE_DELAY_MS);
  }

  private flushSave(): void {
    clearTimeout(this.saveTimer);
    const save = this.pendingSave;
    this.pendingSave = null;
    save?.();
  }
}
