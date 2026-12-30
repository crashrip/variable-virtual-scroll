import { CurrencyPipe, NgComponentOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Observable, map } from 'rxjs';
import {
  type ColumnDef,
  type ColumnSort,
  DYNAMIC_HEIGHT_COLUMNS,
  type DynamicHeightDirective,
  type DynamicHeightMetrics,
  type LoadingIndicator,
  type SearchHit,
  findHits,
} from 'variable-virtual-scroll';
import { DemoState, FakeServer, LazyRows, Row, type ServerAnswer, rowText, searchRows, sortOrder } from './data';
import { DemoCards } from './demo-cards';
import { DemoStatic } from './demo-static';
import { DemoTable } from './demo-table';
import { ContentsRowComponent, TrRowComponent } from './row-components';

type Variant = 'template' | 'component' | 'contents';
type View = 'table' | 'cards' | 'infinite' | 'static';

/** Rows the simulated server has in the "load on demand" view. */
const SERVER_TOTAL = 2_000;
const PAGE_SIZE = 100;

@Component({
  selector: 'app-root',
  imports: [DemoTable, DemoCards, DemoStatic, NgComponentOutlet, CurrencyPipe, FormsModule, DYNAMIC_HEIGHT_COLUMNS],
  templateUrl: './app.html',
})
export class App {
  protected readonly state = inject(DemoState);
  protected readonly views: { value: View; label: string }[] = [
    { value: 'table', label: 'Tabelle' },
    { value: 'cards', label: 'Karten-Liste' },
    { value: 'infinite', label: 'Nachladen' },
    { value: 'static', label: 'Ohne Virtual Scroll' },
  ];
  protected readonly view = signal<View>('table');
  protected readonly sizes = [1_000, 100_000, 1_000_000, 5_000_000];
  protected readonly size = signal(1_000_000);
  protected readonly reversed = signal(false);
  protected readonly variant = signal<Variant>('template');
  protected readonly jumpTo = signal(777_777);
  protected readonly smooth = signal(false);
  protected readonly firstVisible = signal(0);
  protected readonly metrics = signal<DynamicHeightMetrics | null>(null);

  /** Initial widths and limits; the "text" column takes the remaining space until resized. */
  protected readonly columns: ColumnDef[] = [
    { key: 'num', width: 90, minWidth: 60 },
    { key: 'name', width: 150, sortable: true },
    { key: 'text', minWidth: 120 },
    { key: 'amount', width: 130, sortable: true },
    { key: 'status', width: 100, sortable: true },
  ];

  /** The load-more view sorts nothing (its data comes page by page): no sortable columns. */
  protected readonly infiniteColumns: ColumnDef[] = this.columns.map((c) => ({ ...c, sortable: false }));

  protected readonly TrRowComponent = TrRowComponent;
  protected readonly ContentsRowComponent = ContentsRowComponent;

  // ------------------------------------------------------------------ table and cards

  /** Sort state of the table (the cards show the same order). */
  protected readonly sort = signal<ColumnSort | null>(null);
  private readonly order = computed(() => sortOrder(this.size(), this.sort()));
  private readonly data = computed(() => new LazyRows(this.size(), this.reversed(), this.order()));
  /** An Observable is passed to cdkVirtualFor as is (no Array.from copy of the rows). */
  protected readonly rows$: Observable<Row[]> = toObservable(this.data).pipe(
    map((rows) => rows as unknown as Row[]),
  );
  protected readonly trackById = (_: number, row: Row) => row.id;

  // ------------------------------------------------------------------ search

  protected readonly query = signal('');
  protected readonly hits = signal<SearchHit[] | null>([]);
  /** Share of the rows searched so far, `null` when no search runs. */
  protected readonly searchProgress = signal<number | null>(null);

  // ------------------------------------------------------------------ load on demand

  private readonly server = new FakeServer(SERVER_TOTAL);
  protected readonly delays = [0, 300, 1500];
  protected readonly delay = signal(1500);
  protected readonly indicator = signal<LoadingIndicator>('spinner');
  protected readonly answer = signal<ServerAnswer>('rows');
  /** The server had no rows for the current data set. */
  private readonly noRows = signal(false);
  protected readonly infiniteDisplay = signal<'table' | 'cards'>('table');
  protected readonly loaded = signal<Row[]>([]);
  protected readonly hasMore = computed(() => !this.noRows() && this.loaded().length < SERVER_TOTAL);
  private loaderGeneration = 0;
  /**
   * A new function per data set: after "Neu laden" the library drops a call of the old one that
   * is still running, and its rows are ignored here as well.
   */
  protected readonly loadMore = signal(this.createLoader());
  protected readonly loadedHits = computed(() =>
    findHits(this.loaded(), this.query(), (row, i) => rowText(row, i)),
  );

  private readonly table = viewChild(DemoTable<Row>);
  private readonly cards = viewChild(DemoCards);

  constructor() {
    setInterval(() => this.refreshMetrics(), 250);
    this.searchAllRows();
    effect(() => this.state.columnCount.set(this.table()?.columnState().visibleColumns().length || 1));
  }

  protected setView(value: string): void {
    this.view.set(value as View);
    this.query.set('');
  }

  protected jump(): void {
    this.scroller()?.scrollToIndex(this.jumpTo(), this.smooth() ? 'smooth' : 'instant');
  }

  protected reverse(): void {
    // Same length, different rows at each index: the cached heights no longer apply.
    this.scroller()?.expectReorder();
    this.reversed.update((r) => !r);
  }

  protected resetColumns(): void {
    this.table()?.columnState().reset();
  }

  protected autoFitColumns(): void {
    this.table()?.columnState().autoFitColumns();
  }

  protected resetLoaded(): void {
    this.loaded.set([]);
    this.noRows.set(false);
    this.loadMore.set(this.createLoader());
  }

  private createLoader(): () => Promise<void> {
    const generation = ++this.loaderGeneration;
    return () =>
      this.server.fetch(this.loaded().length, PAGE_SIZE, this.delay(), this.answer()).then((rows) => {
        // Rows of a data set that was reset meanwhile are dropped.
        if (generation !== this.loaderGeneration) return;
        this.loaded.update((list) => [...list, ...rows]);
        if (!rows.length) this.noRows.set(true);
      });
  }

  protected setSize(value: string): void {
    this.size.set(Number(value));
  }

  protected setVariant(value: string): void {
    this.variant.set(value as Variant);
  }

  /**
   * Hits over all rows for the table and the cards: debounced and in chunks, so typing stays
   * fluent with a million rows. A new query or a new order (sorting) restarts the search.
   */
  private searchAllRows(): void {
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const query = this.query().trim();
      const data = this.data();
      const view = this.view();
      untracked(() => {
        controller?.abort();
        clearTimeout(timer);
        // Old hits belong to the old query or order.
        this.hits.set([]);
        this.searchProgress.set(null);
        if (!query || view === 'infinite' || view === 'static') {
          return;
        }
        this.searchProgress.set(0);
        const current = (controller = new AbortController());
        timer = setTimeout(async () => {
          const hits = await searchRows(data, query, current.signal, (p) =>
            this.searchProgress.set(p),
          );
          if (hits) {
            this.searchProgress.set(null);
            this.hits.set(hits);
          }
        }, 250);
      });
    });
  }

  private scroller(): DynamicHeightDirective | undefined {
    return this.table()?.scroller() ?? this.cards()?.scroller();
  }

  private refreshMetrics(): void {
    this.metrics.set(this.scroller()?.getMetrics() ?? null);
  }
}
