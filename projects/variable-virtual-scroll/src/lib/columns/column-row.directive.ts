import {
  Directive,
  ElementRef,
  EmbeddedViewRef,
  OnDestroy,
  OnInit,
  TemplateRef,
  ViewContainerRef,
  inject,
  input,
} from '@angular/core';
import { ColumnsDirective, ColumnsRow, findColumns } from './columns.directive';

let warnedMissingColumns = false;

interface CellEntry {
  cell: ColumnCellDirective;
  key: string;
  /** Template order, keeps cells with the same rank in their declared order. */
  seq: number;
  /** Missing while the column is hidden. */
  view?: EmbeddedViewRef<ColumnCellContext>;
  detachHeader?: () => void;
}

/** Template context of a `*columnCell` template. */
export interface ColumnCellContext {
  $implicit: string;
}

/**
 * A row whose cells (`*columnCell="key"`) are rendered in the column order of the surrounding
 * `table[columns]`; cells of hidden columns are not rendered. Put it on the `<tr>` or on an `<ng-container>` inside it, e.g. in a
 * row component whose host is the `<tr>`. Inside `<thead>` the cells become header cells with
 * resize handle and drag & drop.
 *
 * The table is found through DI or, for rows declared in another template (ngTemplateOutlet,
 * ngComponentOutlet), through the DOM.
 */
@Directive({
  selector: '[columnRow]',
  exportAs: 'columnRow',
})
export class ColumnRowDirective implements OnInit, OnDestroy, ColumnsRow {
  private readonly host = inject(ElementRef).nativeElement as Node;
  private readonly injected = inject(ColumnsDirective, { optional: true });
  private columns: ColumnsDirective | null = null;
  private header = false;
  private resolved = false;
  /** All cell views live in the container of the first cell, so they share one parent. */
  private container: ViewContainerRef | null = null;
  private readonly entries: CellEntry[] = [];
  private seq = 0;

  ngOnInit(): void {
    this.resolve();
  }

  ngOnDestroy(): void {
    this.columns?.unregisterRow(this);
    for (const entry of this.entries) entry.detachHeader?.();
    this.entries.length = 0;
  }

  /** @internal Called by `ColumnCellDirective.ngOnInit` (its key is known from then on). */
  attach(cell: ColumnCellDirective): void {
    this.resolve();
    const key = cell.key();
    const seq = this.seq++;
    this.container ??= cell.viewContainer;
    const entry: CellEntry = { cell, key, seq };
    if (this.visible(key)) {
      this.render(entry, this.entries.filter((e) => e.view && this.compare(e, key, seq) < 0).length);
    }
    this.entries.push(entry);
  }

  private visible(key: string): boolean {
    return this.columns?.isColumnVisible(key) ?? true;
  }

  private render(entry: CellEntry, index: number): void {
    const { cell, key } = entry;
    const view = this.container!.createEmbeddedView(cell.template, { $implicit: key }, { index });
    entry.view = view;
    if (this.header && this.columns) {
      // nodeType instead of `instanceof`: no DOM globals on the server.
      const el = view.rootNodes.find((n): n is HTMLElement => (n as Node).nodeType === 1);
      if (el) entry.detachHeader = this.columns.attachHeader(key, el);
    }
  }

  /** @internal Called by `ColumnCellDirective.ngOnDestroy`. */
  detach(cell: ColumnCellDirective): void {
    const i = this.entries.findIndex((e) => e.cell === cell);
    if (i < 0) return;
    const [entry] = this.entries.splice(i, 1);
    this.remove(entry);
  }

  private remove(entry: CellEntry): void {
    const { view, detachHeader } = entry;
    entry.view = entry.detachHeader = undefined;
    detachHeader?.();
    // When the whole row is destroyed, Angular has already destroyed the cell views.
    if (view && !view.destroyed) view.destroy();
  }

  /** @internal Renders the cells of the visible columns in the current column order. */
  applyOrder(): void {
    const container = this.container;
    if (!container) return;
    for (const entry of this.entries) {
      if (entry.view && !this.visible(entry.key)) this.remove(entry);
    }
    const shown = this.entries.filter((e) => this.visible(e.key));
    const sorted = shown.sort((a, b) => this.compare(a, b.key, b.seq));
    sorted.forEach((entry, i) => {
      if (!entry.view) {
        this.render(entry, i);
        // Bindings in the cell: the header is measured, and the column shows without delay.
        entry.view!.detectChanges();
      } else if (container.indexOf(entry.view) !== i) {
        container.move(entry.view, i);
      }
    });
  }

  private compare(a: CellEntry, key: string, seq: number): number {
    const ra = this.columns?.rank(a.key) ?? Number.POSITIVE_INFINITY;
    const rb = this.columns?.rank(key) ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return a.seq - seq;
  }

  private resolve(): void {
    if (this.resolved) return;
    this.resolved = true;
    this.columns = this.injected ?? findColumns(this.host);
    const el = this.host.nodeType === 1 ? (this.host as Element) : this.host.parentElement;
    this.header = !!el?.closest('thead');
    this.columns?.registerRow(this, this.header);
    if (!this.columns && !warnedMissingColumns && typeof ngDevMode !== 'undefined' && ngDevMode) {
      warnedMissingColumns = true;
      console.warn(
        '[columnRow] No table[columns] found: the cells keep their template order. Add columns to the <table>.',
      );
    }
  }
}

/**
 * Marks a cell as belonging to the column `key`: `<td *columnCell="'name'">…</td>`. The
 * surrounding `columnRow` renders it in the column order. Without `columnRow` the cell renders in
 * place.
 */
@Directive({
  selector: 'ng-template[columnCell]',
})
export class ColumnCellDirective implements OnInit, OnDestroy {
  readonly key = input.required<string>({ alias: 'columnCell' });
  /** @internal */
  readonly template = inject<TemplateRef<ColumnCellContext>>(TemplateRef);
  /** @internal */
  readonly viewContainer = inject(ViewContainerRef);
  private readonly row = inject(ColumnRowDirective, { optional: true });

  ngOnInit(): void {
    if (this.row) this.row.attach(this);
    else this.viewContainer.createEmbeddedView(this.template, { $implicit: this.key() });
  }

  ngOnDestroy(): void {
    this.row?.detach(this);
  }

  static ngTemplateContextGuard(_dir: ColumnCellDirective, ctx: unknown): ctx is ColumnCellContext {
    return true;
  }
}

declare const ngDevMode: boolean | undefined;
