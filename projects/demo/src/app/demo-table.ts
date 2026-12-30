import { ScrollingModule } from '@angular/cdk/scrolling';
import { NgTemplateOutlet } from '@angular/common';
import { Component, TemplateRef, TrackByFunction, input, model, output, signal, viewChild } from '@angular/core';
import { Observable } from 'rxjs';
import {
  type ColumnDef,
  type ColumnSort,
  ColumnsDirective,
  DYNAMIC_HEIGHT,
  DYNAMIC_HEIGHT_COLUMNS,
  DYNAMIC_HEIGHT_SEARCH,
  DynamicHeightDirective,
  type LoadMoreFn,
  type SearchHit,
} from 'variable-virtual-scroll';

export interface RowContext<T> {
  $implicit: T;
  index: number;
}

/**
 * Generic table: it owns the viewport and `cdkVirtualFor`, while header and rows come as
 * templates from the outside and are rendered with `ngTemplateOutlet`. Search bar, sorting
 * and loading on demand are passed through.
 */
@Component({
  selector: 'demo-table',
  imports: [ScrollingModule, NgTemplateOutlet, DYNAMIC_HEIGHT, DYNAMIC_HEIGHT_COLUMNS, DYNAMIC_HEIGHT_SEARCH],
  template: `
    <div class="search-row">
      <scroll-search-bar [search]="search" [(open)]="searchOpen" findShortcut="global" />
      @if (!searchOpen()) {
        <button type="button" (click)="searchOpen.set(true)">Suchen (Strg+F)</button>
      }
      <ng-content />
      <span class="column-menu">
        Spalten:
        @for (key of cols.effectiveOrder(); track key) {
          <label>
            <input
              type="checkbox"
              [checked]="cols.isColumnVisible(key)"
              (change)="cols.setColumnVisible(key, $any($event.target).checked)"
              [attr.data-test]="'column-' + key"
            />
            {{ key }}
          </label>
        }
      </span>
    </div>
    <cdk-virtual-scroll-viewport
      dynamicHeight
      [estimatedRowHeight]="estimatedRowHeight()"
      [loadMore]="loadMore()"
      [hasMore]="hasMore()"
      [(scrollSearch)]="query"
      [searchHits]="searchHits()"
      [searchPending]="searchPending()"
      #search="scrollSearch"
      class="viewport"
      (scrolledIndexChange)="firstVisibleIndexChange.emit($event)"
    >
      <table #cols="columns" class="grid" [columns]="columns()" [storageKey]="storageKey()" [(sort)]="sort">
        <thead class="dh-sticky">
          <ng-container *ngTemplateOutlet="headerTemplate()" />
        </thead>
        <tbody>
          <ng-container *cdkVirtualFor="let row of rows(); let i = index; trackBy: trackBy()">
            <ng-container
              *ngTemplateOutlet="rowTemplate(); context: { $implicit: row, index: i }"
            />
          </ng-container>
          <tr *loadingRow class="loading-row" data-test="loading-row">
            <td [attr.colspan]="cols.visibleColumns().length">
              <span class="spinner" aria-hidden="true"></span> Lade weitere Einträge …
            </td>
          </tr>
        </tbody>
      </table>
    </cdk-virtual-scroll-viewport>
  `,
})
export class DemoTable<T> {
  readonly rows = input.required<Observable<T[]> | readonly T[]>();
  readonly headerTemplate = input.required<TemplateRef<unknown>>();
  readonly rowTemplate = input.required<TemplateRef<RowContext<T>>>();
  readonly trackBy = input<TrackByFunction<T>>((_: number, row: T) => row);
  readonly estimatedRowHeight = input(48);
  readonly columns = input<readonly ColumnDef[]>([]);
  readonly storageKey = input<string>();
  readonly loadMore = input<LoadMoreFn | null>(null);
  readonly hasMore = input(true);
  readonly searchHits = input<readonly SearchHit[] | null>(null);
  readonly searchPending = input(false);
  readonly query = model('');
  readonly sort = model<ColumnSort | null>(null);
  readonly firstVisibleIndexChange = output<number>();

  protected readonly searchOpen = signal(true);

  readonly scroller = viewChild.required(DynamicHeightDirective);
  readonly columnState = viewChild.required(ColumnsDirective);
}
