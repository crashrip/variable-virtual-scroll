import { ScrollingModule } from '@angular/cdk/scrolling';
import { CurrencyPipe } from '@angular/common';
import { Component, inject, input, model, output, signal, viewChild } from '@angular/core';
import { Observable } from 'rxjs';
import {
  DYNAMIC_HEIGHT,
  DYNAMIC_HEIGHT_SEARCH,
  DynamicHeightDirective,
  type LoadMoreFn,
  type SearchHit,
} from 'variable-virtual-scroll';
import { DemoState, Row } from './data';

/**
 * List of cards (no table): `<div role="list">` with `<article role="listitem">`. The strategy
 * puts placeholder divs before and after the rendered cards, like the placeholder rows in a
 * table, so the sticky header stays in place and deep positions are exact.
 */
@Component({
  selector: 'demo-cards',
  imports: [ScrollingModule, CurrencyPipe, DYNAMIC_HEIGHT, DYNAMIC_HEIGHT_SEARCH],
  template: `
    <div class="search-row">
      <scroll-search-bar [search]="search" [(open)]="searchOpen" findShortcut="global" />
      @if (!searchOpen()) {
        <button type="button" (click)="searchOpen.set(true)">Suchen (Strg+F)</button>
      }
      <ng-content />
    </div>
    <cdk-virtual-scroll-viewport
      dynamicHeight
      [estimatedRowHeight]="120"
      [loadMore]="loadMore()"
      [hasMore]="hasMore()"
      [(scrollSearch)]="query"
      [searchHits]="searchHits()"
      [searchPending]="searchPending()"
      #search="scrollSearch"
      class="viewport cards-viewport"
      (scrolledIndexChange)="firstVisibleIndexChange.emit($event)"
    >
      <div class="cards-head dh-sticky">Karten-Liste · Klick auf eine Karte klappt sie auf</div>
      <div class="cards" role="list">
        <article
          *cdkVirtualFor="let row of rows(); let i = index; trackBy: trackById"
          class="card"
          role="listitem"
          [attr.data-index]="i"
          (click)="state.toggle(row.id)"
        >
          <header class="card-head">
            <span class="card-index">#{{ i }}</span>
            <strong class="card-name">{{ row.name }}</strong>
            <span class="status" [class]="row.status">{{ row.status }}</span>
            <span class="card-amount">{{ row.amount | currency: 'EUR' }}</span>
          </header>
          <p class="card-text">{{ row.text }}</p>
          @if (state.isExpanded(row.id)) {
            <p class="card-detail">Aufgeklappt: {{ row.text }} {{ row.text }}</p>
          }
        </article>
        <div *loadingRow class="card loading-card" data-test="loading-row">
          <span class="spinner" aria-hidden="true"></span> Lade weitere Einträge …
        </div>
      </div>
    </cdk-virtual-scroll-viewport>
  `,
})
export class DemoCards {
  readonly rows = input.required<Observable<Row[]> | readonly Row[]>();
  readonly loadMore = input<LoadMoreFn | null>(null);
  readonly hasMore = input(true);
  readonly searchHits = input<readonly SearchHit[] | null>(null);
  readonly searchPending = input(false);
  readonly query = model('');
  readonly firstVisibleIndexChange = output<number>();

  protected readonly state = inject(DemoState);
  protected readonly searchOpen = signal(true);
  protected readonly trackById = (_: number, row: Row) => row.id;

  readonly scroller = viewChild.required(DynamicHeightDirective);
}
