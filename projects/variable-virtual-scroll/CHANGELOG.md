# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Before 1.0.0, minor versions may contain breaking changes.

## [0.5.0] - 2026-12-30

### Added

- `<tr statusRow>` (`<div statusRow>` in lists) shows loading, no data and errors, in an empty list or
  below the last row, with a "try again" button. While loading, it shows a spinner or a progress bar
  (`indicator="bar"`, `[progress]`, or `LOADING_INDICATOR` for all tables). Texts: `[texts]` or `status` in
  `provideDynamicHeightLabels`; own content: `<ng-template statusTemplate="empty">`.
- `autoFitColumns()` and `autoFitColumn(key)` fit the columns to their content, like in Excel. `layoutChange`
  reports it with the reason `autofit`.
- `[dataLoading]` and `[dataError]` on the viewport for data the app loads itself, and the signal `status`.

### Changed

- A double click on a column border (or Enter on the handle) fits the column to its content. With Shift, it
  resets the width as before.
- The layout of a table is stored under exactly its `storageKey`, without the prefix `dh-columns:`. Entries
  with the prefix are still read and replaced with the next change.
- `loading`, `aria-busy` and `*loadingRow` also react to `[dataLoading]`.
- `.dh-viewport` is a CSS size container (`container-type: inline-size`).

### Fixed

- `loadError` kept the old error after `retryLoad()` had succeeded.

## [0.4.1] - 2026-12-30

### Fixed

- In tables with `[columns]` but without `table-layout: fixed`, the columns changed their widths while
  scrolling, depending on the rendered rows. They now keep the widths that fit the first rows; given
  widths are kept exactly.
- If the title of a sortable column is a binding (`{{ title }}`) or comes later, for example from a
  translation, the sort arrow could end up over the end of the title, often after coming back to a page.
- A word wider than its column wraps instead of running into the next column.

## [0.4.0] - 2026-12-30

### Added

- Columns can be hidden: `setColumnVisible(key, visible)`, `isColumnVisible(key)`, `visibleColumns()`,
  the binding `[(visibility)]` and `visible` in `ColumnDef`. `layoutChange` reports it with the reason
  `visibility`; `ColumnsLayout` has the new property `visibility`.
- `[defaultSort]` on `table[columns]`: the sorting at the start, to which `reset()` returns.
- `provideColumnLayoutFormat({ write, read })` defines what is stored for a table with a `storageKey`.
  The second parameter of `webStorage` gives the name of the entry.

### Changed

- The stored layout is `{ columns: [{ id, visible, width }] }`, with every column in the order of
  the table. Layouts stored by earlier versions are still read. Once the user has changed something, the
  widths of all columns are stored, so later changes to `width` in the definitions do not reach that user.
- The sorting is no longer stored. Use `[defaultSort]` or `[(sort)]` for the sorting at the start.

### Fixed

- In tables without `table-layout: fixed`, showing the sort arrow changed the column widths. The title
  still moves to the right, but the columns keep their widths; a title that no longer fits ends with an
  ellipsis, now also in narrower columns than before.

## [0.3.1] - 2026-12-29

### Changed

- The sort arrow is in front of the title, which moves to the right while the arrow shows (sorted,
  hovered or focused). Sortable header cells keep the app's own padding; `--dh-sort-space` is gone.

### Fixed

- The pointer cursor over the title of a sortable column was missing if the app sets a `cursor` on the
  header cell or on an element inside it.
- In columns narrower than their title, the sort arrow was drawn over the text. The title is now cut
  off with an ellipsis.

## [0.3.0] - 2026-12-29

### Changed

- The sort arrow looks like Angular Material's. `--dh-sort-icon` (an image, pointing up) replaces
  `--dh-sort-asc`, `--dh-sort-desc` and `--dh-sort-none`, which no longer have an effect.
- The drag symbol only shows if there is room for it next to the title and the sort arrow.
- Over the title or the arrow of a sortable column, the cursor is a pointer and the arrow appears;
  elsewhere in the header cell the cursor shows that the column can be dragged.
- Sortable header cells have a right padding of `--dh-sort-space` (default `24px`) for the arrow.

### Fixed

- In narrow columns the drag symbol pushed the column title down, and the sort arrow wrapped onto a
  line of its own. Neither takes space in the title's line any more.

## [0.2.4] - 2026-12-28

### Fixed

- Rows of very different heights (one line up to several screens): when dragging the scrollbar, the
  content raced towards the end of the list, most of all when many tall rows follow each other. The
  height of the rows not rendered yet is now estimated anew during the drag.
- After `expectReorder()` and `invalidateHeights()`, the estimate came only from the few rows rendered
  next. The previous average now counts as well until enough rows are measured.

## [0.2.3] - 2026-12-28

### Fixed

- The content jumped while dragging the scrollbar through a short list (e.g. after filtering) with
  very different row heights: each newly measured row changed the mapping from the scrollbar to the
  content. The drag now continues from the current position.
- After `expectReorder()`, rows that stayed rendered (e.g. a filter that keeps the first rows) were
  not measured again until the next range change, which then corrected all heights at once.
- Rendered rows near the end could still change the scroll height during a scrollbar drag, so the
  thumb fell behind the cursor in Chrome.

## [0.2.2] - 2026-12-22

### Fixed

- Chrome: when dragging the scrollbar in a list that is not compressed (below about 8M px, e.g.
  1,000 or 100,000 rows), the thumb fell far behind the cursor. Chrome drops the pointer movement
  of every drag step in which the scroll height changes, and newly measured rows change it. The
  scroll height is now held fixed while dragging and applied when the scrollbar is released.

## [0.2.1] - 2026-12-22

### Added

- `DynamicHeightModule`, `DynamicHeightColumnsModule` and `DynamicHeightSearchModule` for apps
  that declare their components in an `@NgModule`, which cannot import the read-only arrays
  `DYNAMIC_HEIGHT`, `DYNAMIC_HEIGHT_COLUMNS` and `DYNAMIC_HEIGHT_SEARCH`.

## [0.2.0] - 2026-12-21

### Added

- `[searchHighlight]`: find and highlight in any element without virtual scrolling (a normal
  table, a list, text). Searches only inside its element, skips invisible text, scrolls the
  selected match into view in scroll containers and the window.
- `SearchController`: the common API of `[scrollSearch]` and `[searchHighlight]` for your own
  search bar. `<scroll-search-bar>` accepts either.

### Changed

- The search skips text the user cannot see (`display: none`, `visibility: hidden`, the content of
  a closed `<details>`), also in `[scrollSearch]`.
- `<scroll-search-bar>` has `data-search-ignore`, so a bar inside the searched element does not
  find its own text.

## [0.1.0] - 2026-12-21

First public release.

### Added

- `cdk-virtual-scroll-viewport[dynamicHeight]`: virtual scroll strategy for items of unknown, varying
  height. Measures items after rendering, keeps the visible item anchored, compresses content above
  8M px, renders new items in the same frame and keeps a sticky header in place.
- Tables and block lists (`<div>`, `<ul>`/`<ol>`): placeholder elements before and after the rendered
  items; `aria-rowindex`/`aria-rowcount` for tables, `aria-posinset`/`aria-setsize` for lists.
- `table[columns]` with `columnRow` and `*columnCell`: resizable and reorderable columns (mouse and
  keyboard), persistence in `localStorage` or custom storage, the rightmost column fills leftover width.
- Sorting by one column (ascending, descending, none) with `sortable` and `[(sort)]`; the strategy drops
  measured heights and scrolls to the top when the sort changes. `expectReorder()` for other reorderings.
- Load more: `[loadMore]`, `[hasMore]`, `loadMoreThreshold`, and a `*loadingRow` that appears only when
  loading takes longer than `loadingIndicatorDelay`. Automatic retry with backoff after errors,
  `loadError` signal and `retryLoad()`.
- Search: `[scrollSearch]` with `searchHits`, navigation through several matches inside one item,
  highlighting with the CSS Custom Highlight API, `<scroll-search-bar>`, `findHits` and `countMatches`.
- `provideDynamicHeightLabels` for all texts (English defaults); labels that name a column are functions.
- `(layoutChange)` on `table[columns]` reports width, order and sort changes, also from API calls.
- Accessibility: resize handles are ARIA separators with value, range and column name; moved columns
  and search results are announced in live regions; `aria-rowcount`/`aria-setsize` are `-1` while more
  data can be loaded.
- Server-side rendering: no DOM access outside the browser.
