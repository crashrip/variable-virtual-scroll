import { NgModule } from '@angular/core';
import { ColumnCellDirective, ColumnRowDirective } from './columns/column-row.directive';
import { ColumnsDirective } from './columns/columns.directive';
import { DynamicHeightDirective } from './dynamic-height.directive';
import { LoadingRowDirective } from './loading-row.directive';
import { StatusRowComponent, StatusTemplateDirective } from './status-row.component';
import { ScrollSearchBar } from './search/scroll-search-bar.component';
import { ScrollSearchDirective } from './search/scroll-search.directive';
import { SearchHighlightDirective } from './search/search-highlight.directive';
import { VirtualForObserver } from './virtual-for-observer.directive';

/*
 * NgModules for apps that declare their components in modules. They contain the same
 * directives as `DYNAMIC_HEIGHT`, `DYNAMIC_HEIGHT_COLUMNS` and `DYNAMIC_HEIGHT_SEARCH`, which
 * an `@NgModule` cannot import directly (they are read-only arrays). Standalone components can
 * use either.
 */

/** `[dynamicHeight]`, the `*cdkVirtualFor` observer, `[statusRow]` and `*loadingRow`, for an `@NgModule`. */
@NgModule({
  imports: [DynamicHeightDirective, VirtualForObserver, LoadingRowDirective, StatusRowComponent, StatusTemplateDirective],
  exports: [DynamicHeightDirective, VirtualForObserver, LoadingRowDirective, StatusRowComponent, StatusTemplateDirective],
})
export class DynamicHeightModule {}

/** `table[columns]`, `[columnRow]` and `*columnCell`, for an `@NgModule`. */
@NgModule({
  imports: [ColumnsDirective, ColumnRowDirective, ColumnCellDirective],
  exports: [ColumnsDirective, ColumnRowDirective, ColumnCellDirective],
})
export class DynamicHeightColumnsModule {}

/** `[scrollSearch]`, `[searchHighlight]` and `<scroll-search-bar>`, for an `@NgModule`. */
@NgModule({
  imports: [ScrollSearchDirective, SearchHighlightDirective, ScrollSearchBar],
  exports: [ScrollSearchDirective, SearchHighlightDirective, ScrollSearchBar],
})
export class DynamicHeightSearchModule {}
