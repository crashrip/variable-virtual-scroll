/*
 * Public API Surface of variable-virtual-scroll
 *
 * Only what templates and components need. The building blocks behind the strategy
 * (HeightIndex, ScrollMapper, ItemMeasurer, column layout helpers, ...) are internal and can
 * change without notice.
 */
import { ColumnCellDirective, ColumnRowDirective } from './lib/columns/column-row.directive';
import { ColumnsDirective } from './lib/columns/columns.directive';
import { DynamicHeightDirective } from './lib/dynamic-height.directive';
import { LoadingRowDirective } from './lib/loading-row.directive';
import { ScrollSearchBar } from './lib/search/scroll-search-bar.component';
import { ScrollSearchDirective } from './lib/search/scroll-search.directive';
import { SearchHighlightDirective } from './lib/search/search-highlight.directive';
import { LOADING_INDICATOR, StatusRowComponent, StatusTemplateDirective } from './lib/status-row.component';
import { VirtualForObserver } from './lib/virtual-for-observer.directive';

// ------------------------------------------------------------------ virtual scrolling

export {
  type DynamicHeightMetrics,
  type RenderedItem,
  type DynamicHeightScrollOptions,
} from './lib/dynamic-height-strategy';
export { type LoadMoreFn } from './lib/load-more';
export { type ListStatus } from './lib/dynamic-height-registry';
export { type LoadingIndicator, type StatusTemplateContext } from './lib/status-row.component';
export { LOADING_INDICATOR };
export { DynamicHeightDirective, LoadingRowDirective, StatusRowComponent, StatusTemplateDirective, VirtualForObserver };

/**
 * Everything needed in a template: import it in the component that contains the viewport
 * and `*cdkVirtualFor` (together with `ScrollingModule`).
 */
export const DYNAMIC_HEIGHT = [
  DynamicHeightDirective,
  VirtualForObserver,
  LoadingRowDirective,
  StatusRowComponent,
  StatusTemplateDirective,
] as const;

// ------------------------------------------------------------------ texts

export {
  DEFAULT_DYNAMIC_HEIGHT_LABELS,
  DEFAULT_STATUS_TEXTS,
  DYNAMIC_HEIGHT_LABELS,
  provideDynamicHeightLabels,
  type DynamicHeightLabels,
  type StatusTexts,
} from './lib/labels';

// ------------------------------------------------------------------ columns

export {
  DEFAULT_COLUMN_LAYOUT_FORMAT,
  MIN_COLUMN_WIDTH,
  type ColumnDef,
  type ColumnLayoutFormat,
  type ColumnSort,
  type ColumnsLayout,
  type SortDirection,
  type StoredColumn,
  type StoredColumnsInput,
  type StoredColumnsLayout,
} from './lib/columns/columns-state';
export {
  COLUMN_LAYOUT_FORMAT,
  COLUMN_STORAGE,
  COLUMN_STORAGE_PREFIX,
  provideColumnLayoutFormat,
  webStorage,
  type ColumnStorage,
} from './lib/columns/column-storage';
export { type AutoFitOptions, type ColumnsLayoutChange } from './lib/columns/columns.directive';
export { type ColumnCellContext } from './lib/columns/column-row.directive';
export { ColumnsDirective, ColumnRowDirective, ColumnCellDirective };

/**
 * Column resize, drag & drop and sorting: `table[columns]`, `[columnRow]` and `*columnCell`.
 * Import it in every component whose template contains one of them (table, header or row
 * templates).
 */
export const DYNAMIC_HEIGHT_COLUMNS = [ColumnsDirective, ColumnRowDirective, ColumnCellDirective] as const;

// ------------------------------------------------------------------ search

export {
  countMatches,
  findHits,
  type SearchHit,
  type SearchOptions,
} from './lib/search/search-text';
export { type ActiveMatch } from './lib/search/search-navigator';
export { type FindShortcut } from './lib/search/scroll-search-bar.component';
export { type SearchController, type SearchQuery } from './lib/search/search-controller';
export { ScrollSearchDirective, SearchHighlightDirective, ScrollSearchBar };

/**
 * Find with highlighting: `[scrollSearch]` on a `[dynamicHeight]` viewport (all data),
 * `[searchHighlight]` on any other element, and the optional `<scroll-search-bar>`.
 */
export const DYNAMIC_HEIGHT_SEARCH = [ScrollSearchDirective, SearchHighlightDirective, ScrollSearchBar] as const;

// ------------------------------------------------------------------ NgModules

export { DynamicHeightColumnsModule, DynamicHeightModule, DynamicHeightSearchModule } from './lib/modules';
