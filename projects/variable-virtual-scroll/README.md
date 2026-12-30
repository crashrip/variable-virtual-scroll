# variable-virtual-scroll

A virtual scroll strategy for the Angular CDK `cdk-virtual-scroll-viewport` (Angular 21, CDK 21) for items whose **heights differ and are not known in advance**. It is built for **native tables and lists (for example cards) with millions of rows**.

- Item heights are measured after rendering. Unmeasured items use an estimate that adapts to the measured average.
- Items need **no special markup**. They can come from `ng-template` + `ngTemplateOutlet` or from `ngComponentOutlet`, also from another template or component. One item may consist of several `<tr>`, for example a row with an expandable detail row.
- Offsets, lookups and updates are O(log n). There is no O(n) work per frame.
- **Scroll anchoring:** visible content does not jump when items above it are measured or change their height.
- **Beyond the browser limit:** browsers cap the height of an element (Chrome about 33.5M px, Firefox about 17.9M px). Taller content is compressed to at most 8M px and stays fully reachable. This also stays below the point where Firefox loses a sticky header (about 8.95M px scroll position). Mouse wheel, touch and keyboard still scroll 1:1; only the scrollbar is mapped proportionally.
- A **sticky header** that works, despite the CDK's `translateY`.
- Optional: **columns** that can be resized, reordered and sorted; **load more** shortly before the end, with a loading row; **search** with highlighting like the browser's Ctrl+F, including several matches inside one very tall item; a ready-made search bar.

Contents: [Installation](#installation) · [Usage](#usage) · [Lists and cards](#lists-and-cards) · [Columns](#columns-width-order-sorting) · [Load more](#load-more) · [Search](#search) · [Texts and language](#texts-and-language) · [Inputs](#inputs-cdk-virtual-scroll-viewportdynamicheight) · [API](#api-exportas-dynamicheight-or-viewchilddynamicheightdirective) · [Notes and limits](#notes-and-limits)

German documentation: [README.de.md](https://github.com/crashrip/variable-virtual-scroll/blob/main/projects/variable-virtual-scroll/README.de.md)

## Installation

```bash
npm install variable-virtual-scroll
```

Peer dependencies: `@angular/core`, `@angular/common` and `@angular/cdk` 21, `rxjs` 7.

Add the stylesheet (sticky header, column handles, sort indicator, search bar and highlighting) in `angular.json`:

```json
"styles": ["node_modules/variable-virtual-scroll/styles/dynamic-height.css", "src/styles.css"]
```

or in a global stylesheet: `@import 'variable-virtual-scroll/styles/dynamic-height.css';`

## Usage

```ts
import { ScrollingModule } from '@angular/cdk/scrolling';
import { NgTemplateOutlet } from '@angular/common';
import { DYNAMIC_HEIGHT } from 'variable-virtual-scroll';

@Component({
  selector: 'app-table',
  imports: [ScrollingModule, NgTemplateOutlet, DYNAMIC_HEIGHT],
  template: `
    <cdk-virtual-scroll-viewport dynamicHeight [estimatedRowHeight]="48" class="viewport">
      <table class="grid">
        <thead class="dh-sticky">
          <ng-container *ngTemplateOutlet="headerTemplate()" />
        </thead>
        <tbody>
          <ng-container *cdkVirtualFor="let row of rows(); let i = index; trackBy: trackById">
            <ng-container *ngTemplateOutlet="rowTemplate(); context: { $implicit: row, index: i }" />
          </ng-container>
        </tbody>
      </table>
    </cdk-virtual-scroll-viewport>
  `,
})
export class AppTable { /* … */ }
```

Important:

1. **Import `DYNAMIC_HEIGHT` in the component whose template contains `*cdkVirtualFor`.** It contains the viewport directive `dynamicHeight`, `VirtualForObserver`, `statusRow` (see [Loading, no data, error](#loading-no-data-error)) and `*loadingRow`. `VirtualForObserver` attaches itself to every `*cdkVirtualFor` and reads the rendered views directly. If it is missing, a warning appears in the console in dev mode.
2. The same rule as for `cdkVirtualFor` itself applies: `*cdkVirtualFor` must be **inside** the viewport in the template. Where the row templates are declared does not matter.
3. The viewport needs a fixed height (CSS), as usual with the CDK.

### Apps with NgModules

An `@NgModule` cannot import the arrays `DYNAMIC_HEIGHT`, `DYNAMIC_HEIGHT_COLUMNS` and `DYNAMIC_HEIGHT_SEARCH` (TypeScript reports `… is 'readonly' and cannot be assigned to the mutable type 'any[]'`). Import the matching modules instead; they contain the same directives:

```ts
import { ScrollingModule } from '@angular/cdk/scrolling';
import { DynamicHeightColumnsModule, DynamicHeightModule, DynamicHeightSearchModule } from 'variable-virtual-scroll';

@NgModule({
  declarations: [CustomerListComponent],
  imports: [ScrollingModule, DynamicHeightModule, DynamicHeightColumnsModule, DynamicHeightSearchModule],
})
export class CustomersModule {}
```

| Array (standalone) | Module (`@NgModule`) |
|---|---|
| `DYNAMIC_HEIGHT` | `DynamicHeightModule` |
| `DYNAMIC_HEIGHT_COLUMNS` | `DynamicHeightColumnsModule` |
| `DYNAMIC_HEIGHT_SEARCH` | `DynamicHeightSearchModule` |

The rules above apply per module: the module that declares the component with `*cdkVirtualFor` needs `DynamicHeightModule`, and every module with column templates needs `DynamicHeightColumnsModule`.

### Supported row shapes

| Shape | Example |
|---|---|
| direct | `<tr *cdkVirtualFor="let row of rows">` |
| template outlet with several `<tr>` | `<ng-template #row let-row><tr>…</tr>@if (open) {<tr class="detail">…</tr>}</ng-template>` |
| component as `<tr>` | `@Component({ selector: 'tr[appRow]' })` via `ngComponentOutlet` |
| component with `display: contents` | host with `style: 'display: contents'`, the component renders `<tr>`s |

### Sticky header

Give the `<thead>` the class `dh-sticky` and include the stylesheet (see [Installation](#installation)). Alternatively in your own CSS: `th { position: sticky; top: var(--dh-sticky-offset, 0); }`.

If `*cdkVirtualFor` is inside a `<tbody>`, the strategy inserts invisible placeholder rows `<tr class="dh-spacer" aria-hidden="true">` before and after the rendered rows. That way the table always spans the full scroll height. Deep in the list the top placeholder consists of several rows of at most 262,144 px each, because browsers convert larger CSS heights inaccurately.

This is needed because a sticky header can only stick within its table. When you drag the scrollbar or spin the wheel fast, Chrome scrolls on the compositor thread and paints frames before any script runs. If the table only covered the rendered rows, the header would disappear with it in those frames. With placeholders, the browser itself holds the header in place.

Consequence for your CSS: the placeholders sit at the start and the end of the `<tbody>`. Selectors such as `tr:nth-child(even)` or `tr:first-child` count them. Color rows by index instead, for example `[class.odd]="i % 2"`, or exclude the placeholders: `tr:nth-child(even of :not(.dh-spacer))`.

Lists get the same with `<div>` or `<li>` placeholders, see [Lists and cards](#lists-and-cards).

### Recommended table CSS

```css
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
```

With `table-layout: fixed` the column widths stay stable no matter which rows are rendered. With `auto`, widths and therefore row heights would keep changing while scrolling; tables with `[columns]` prevent that themselves (see [Limits](#limits)).

## Lists and cards

Everything works the same without a table: `*cdkVirtualFor` sits in a block container, such as a `<div>` with cards or a `<ul>`. An item may be any height and may change its height later (expand).

```html
<cdk-virtual-scroll-viewport dynamicHeight [estimatedRowHeight]="120" class="viewport">
  <div class="list-head dh-sticky">Customers</div>
  <div class="cards" role="list">
    <article *cdkVirtualFor="let c of customers; trackBy: trackById" class="card" role="listitem">
      <h3>{{ c.name }}</h3>
      <p>{{ c.notes }}</p>
    </article>
  </div>
</cdk-virtual-scroll-viewport>
```

- **Placeholders instead of `translateY`:** if the container has `display: block`, `flow-root` or `list-item`, the strategy puts invisible placeholders before and after the rendered items: `<div class="dh-spacer">`, or `<li class="dh-spacer" role="presentation">` in a `<ul>`/`<ol>`. Positions then stay pixel-exact even deep in compressed lists, and a sticky element in front of the list sticks natively.
- **Flex and grid containers** (`display: flex | grid`) get no placeholders, because `gap` and grid cells would distort them. There the strategy moves the content with `translateY` like the CDK and compensates the sticky header through `--dh-sticky-offset`.
- **Space between items only through `padding` or `margin-bottom`**, not `margin-top` or `gap`. The first rendered item directly follows the top placeholder, so a `margin-top` would apply at a different place after every range change. `padding` on the container is fine.
- **Sticky head:** every element in front of the list with the class `dh-sticky` sticks to the top (`position: sticky` comes from `dynamic-height.css`). Everything before the first item (the head and the container's `padding-top`) counts as covered area. `scrollToIndex` therefore puts an item exactly where item 0 sits at the very top.
- **ARIA:** if the container is a `<ul>`/`<ol>` or has `role="list"` or `role="feed"`, the strategy sets `aria-setsize` (total count) and `aria-posinset` on the first element of each item instead of `aria-rowindex`.
- Selectors such as `:nth-child` count the placeholders. Style items by index or with `:nth-child(even of :not(.dh-spacer))`.

## Columns: width, order, sorting

Optional for tables: resize columns by dragging, reorder them by drag and drop, hide them, and sort by one column. In the template you only mark **which cell belongs to which column**. The library handles order, widths, visibility, handles and persistence.

```html
<table [columns]="columns" storageKey="customers">
  <thead class="dh-sticky">
    <tr columnRow>
      <th *columnCell="'id'">ID</th>
      <th *columnCell="'name'">Name</th>
      <th *columnCell="'text'">Text</th>
    </tr>
  </thead>
  <tbody>
    <tr *cdkVirtualFor="let r of rows" columnRow>
      <td *columnCell="'id'">{{ r.id }}</td>
      <td *columnCell="'name'">{{ r.name }}</td>
      <td *columnCell="'text'">{{ r.text }}</td>
    </tr>
  </tbody>
</table>
```

```ts
import { DYNAMIC_HEIGHT_COLUMNS, ColumnDef } from 'variable-virtual-scroll';

@Component({ imports: [ScrollingModule, DYNAMIC_HEIGHT, DYNAMIC_HEIGHT_COLUMNS], /* … */ })
export class AppTable {
  columns: ColumnDef[] = [
    { key: 'id', width: 90, minWidth: 60 },
    { key: 'name', width: 160, sortable: true },
    { key: 'text', minWidth: 120 }, // no width: takes the remaining space until it is resized
  ];
}
```

- **Import `DYNAMIC_HEIGHT_COLUMNS` in every component whose template contains `columns`, `columnRow` or `*columnCell`.** That includes components that only declare header or row templates.
- **`columnRow`** goes on the `<tr>`. For a row component whose host is the `<tr>` (`tr[appRow]`), put it on an `<ng-container columnRow>` in the component template that wraps the cells.
- **Header:** a `columnRow` inside `<thead>` automatically becomes the header row. Every cell gets a resize handle at its right edge and a grip symbol ⠿ on its right (only if there is room next to the title), and can be dragged.
- **No `columnRow`, no reordering:** rows without `columnRow`, such as detail rows with `colspan`, stay as they are.
- **Rows from other templates:** rows that come from another template via `ngTemplateOutlet` or `ngComponentOutlet` find their table through the DOM. Nothing else to do.

### Interaction

| Action | Mouse | Keyboard |
|---|---|---|
| Change width | drag the divider between two header cells (cursor `↔`, the grip area sits centered on the border) | focus the handle, `←`/`→` (±10 px), with `Shift` ±50 px |
| Fit width to the content | double-click the border | focus the handle, `Enter` |
| Reset width | `Shift` + double-click the border | focus the handle, `Shift+Enter` |
| Move column | drag the header cell: grip symbol ⠿ on the right if there is room, cursor "move" next to the title, "grabbing" while dragging; the drop line shows the target, `Esc` cancels | focus the header cell, `Alt` + `←`/`→` |
| Sort (sortable columns) | click the header cell (over the title and the arrow, the pointer cursor and the sort arrow appear): ascending ▲ → descending ▼ → unsorted. A click after a drag does not sort. | focus the header cell, `Enter` or `Space` |

On the first resize, all columns without a width are fixed at their current width. The table then gets the sum as its width: a wider column widens the table (horizontal scrolling) instead of squeezing the other columns. If rows get taller because a column got narrower, the strategy re-measures them automatically and the visible row stays in place.

**No empty space on the right:** if the columns add up to less than the visible width (a column dragged narrower, a wider window), the **rightmost column** is widened so the table reaches exactly to the right edge. The extra width is display only: `widths`, `layoutChange` and the stored layout keep the width the user set. After a move, the new rightmost column fills up. If the sum is wider, the table scrolls horizontally as before.

### Showing and hiding columns

The library has no menu for this; the app calls `setColumnVisible`:

```html
<table [columns]="columns" storageKey="customers" #cols="columns">…</table>

@for (key of cols.effectiveOrder(); track key) {
  <label>
    <input type="checkbox" [checked]="cols.isColumnVisible(key)" (change)="cols.setColumnVisible(key, $any($event.target).checked)" />
    {{ key }}
  </label>
}
```

- Cells of hidden columns are not rendered. The column keeps its position, width and sorting.
- `visible: false` in the `ColumnDef` hides a column until the user shows it.
- Rows with `colspan` should span the visible columns: `[attr.colspan]="cols.visibleColumns().length"`.

### Sorting

The library only switches and shows the state. **The app sorts the data itself**, because only the app knows it (server, millions of rows, its own comparison rules).

```html
<table [columns]="columns" sortable [(sort)]="sort" storageKey="customers">…</table>
```

```ts
readonly sort = signal<ColumnSort | null>(null); // { key: 'name', direction: 'asc' | 'desc' } or null
readonly rows = computed(() => sortRows(this.allRows(), this.sort()));
```

- A column is sortable with `sortable: true` in its `ColumnDef`. The `sortable` attribute on the `<table>` makes all columns sortable that do not have `sortable: false`.
- At most **one column** is sorted at a time, with three states: ascending → descending → unsorted.
- The header cell gets `aria-sort` (`ascending`/`descending`/`none`) and an indicator `.dh-sort-indicator` in front of the title.
- When the sort changes, the strategy drops the measured heights with the next data from `cdkVirtualFor` and scrolls to the top. This also applies when the app sets `sort` from outside. For other reorderings (filters, a "reverse" button) the app calls `expectReorder()` on the viewport first.
- **Initial sorting:** `[defaultSort]="{ key: 'name', direction: 'asc' }"`. It applies at the start (unless `[(sort)]` already has a value), and `reset()` returns to it. With `[(sort)]`, the app gets it like a sorting by the user. The sorting is not stored.

### Inputs and outputs (`table[columns]`)

| Name | Type | Meaning |
|---|---|---|
| `columns` | `ColumnDef[]` | Optional. `key`, `width`, `minWidth` (default 40), `maxWidth`, `resizable` and `reorderable` (default `true`), `sortable` (default: value of the `sortable` attribute), `visible` (default `true`). Without definitions the header order applies and the widths come from CSS. |
| `sortable` | `boolean` | All columns sortable, unless they have `sortable: false`. Default `false`. |
| `storageKey` | `string` | Stores order, widths and visibility in `localStorage` under exactly this key (no prefix; it must not be used for anything else) once the user changed something, and loads them on start (see [Stored layout](#stored-layout)). Without changes (for example after `reset()`) nothing is stored and the definitions apply. |
| `[(order)]` | `string[]` | Two-way binding of the order. Unknown keys are ignored, missing ones appended. |
| `[(widths)]` | `Record<string, number>` | Two-way binding of the widths the user set (px, border box). They take precedence over `columns[].width`. |
| `[(visibility)]` | `Record<string, boolean>` | Two-way binding of the columns the user showed or hid. Takes precedence over `columns[].visible`. |
| `[(sort)]` | `ColumnSort \| null` | Two-way binding of the sort: `{ key, direction: 'asc' \| 'desc' }` or `null`. |
| `defaultSort` | `ColumnSort \| null` | Sorting at the start and after `reset()`. Default: unsorted. |
| `(layoutChange)` | `ColumnsLayoutChange` | After every change by the user or through the API (`reset`, `moveColumn`, `resizeColumn`, `setColumnVisible`, `sortBy`), not after loading or binding: `{ reason: 'resize' \| 'autofit' \| 'move' \| 'visibility' \| 'sort' \| 'reset', key?, order, widths, visibility, sort }`. |

API (`exportAs: 'columns'` or `viewChild(ColumnsDirective)`): `reset()` (order, widths and visibility back to the definitions, sorting back to `defaultSort`; deletes the stored layout), `getLayout()`, `moveColumn(key, index)`, `resizeColumn(key, px)`, `resetColumnWidth(key)`, `autoFitColumns({ keys?, maxWidth? })` and `autoFitColumn(key)` (see [Fit to content](#fit-to-content)), `setColumnVisible(key, visible)`, `isColumnVisible(key)`, `visibleColumns()`, `sortBy(key, direction)` (`sortBy(null)` clears the sort), `isSortable(key)`.

#### Fit to content

`autoFitColumns()` makes every column as wide as its title and its longest cell, like in Excel; a double click on a border does it for one column.

```html
<table #cols="columns" …>
<button (click)="cols.autoFitColumns()">Fit columns</button>
<button (click)="cols.reset()">Reset</button>
```

- Only the **rendered rows** count, because the others are not in the DOM. Further down there can be longer content, which wraps; fit again there if needed.
- Long text stops at `maxWidth` (default 600 px) and wraps. If the table has free room, these columns get it. `maxWidth` and `minWidth` of the definition always apply, and columns with `resizable: false` stay as they are.
- The widths are stored like widths set by hand. `reset()` or `resetColumnWidth(key)` goes back.

#### Stored layout

Every column is stored, in the order of the table. `width` is `null` if the CSS decides:

```json
{
  "columns": [
    { "id": "name", "visible": true, "width": 160 },
    { "id": "id", "visible": false, "width": 90 }
  ]
}
```

**Your own format:** `provideColumnLayoutFormat` defines the stored JSON value, `webStorage` the name of the entry. Both go into the `providers` of the app or of a component:

```ts
interface MyColumn { name: string; hidden: boolean; px: number | null }

providers: [
  { provide: COLUMN_STORAGE, useValue: webStorage(() => localStorage, (key) => `my-app.${key}`) },
  provideColumnLayoutFormat({
    write: ({ columns }) => ({
      cols: columns.map((c): MyColumn => ({ name: c.id, hidden: !c.visible, px: c.width })),
    }),
    read: (data) => {
      const { cols } = data as { cols: MyColumn[] };
      return { columns: cols.map((c) => ({ id: c.name, visible: !c.hidden, width: c.px })) };
    },
  }),
]
```

The order of `columns` returned by `read` is the order in the table. `visible` and `width` may be missing; then the definitions apply. If `read` throws or returns `null`, for example for an entry in an older format, the entry is ignored.

**Custom storage:** override the `COLUMN_STORAGE` token with `{ load, save, remove }`, for example `{ provide: COLUMN_STORAGE, useValue: webStorage(() => sessionStorage) }`. `load` is synchronous, because the layout must be known before the first render. For a server, load the layout before the table renders and bind it with `[(order)]`, `[(widths)]`, `[(visibility)]` and `[(sort)]` instead of `storageKey`; `save` may send it asynchronously.

**Styling:** the width of the grip area on each side of the border is set with `--dh-resize-grip` (default `6px`). The cursors can be changed with `--dh-drag-cursor` (default `move`) and `--dh-dragging-cursor` (default `grabbing`). The grip symbol has the class `.dh-drag-grip` (hide it with `display: none`). The classes `.dh-resize-handle`, `.dh-resize-handle-start`, `.dh-col-ghost`, `.dh-drop-indicator` and `.dh-col-source` are defined in `dynamic-height.css`. The accent color is `--dh-accent`. The sort arrow looks like Angular Material's. Set your own icon (pointing up, turned for descending) with `--dh-sort-icon: url(…)`. Sortable header cells have the class `.dh-col-sortable`. While the arrow shows, the title moves to the right; if it no longer fits, it ends with an ellipsis.

### Limits

- Only columns can be moved, not rows.
- Without `table-layout: fixed`, columns without a `width` get the width that fits the first rendered rows and keep it while scrolling. It is measured again when columns are shown or hidden, after `reset()`, and when the visible width changes. Longer content further down wraps. If the first rows are not typical, set `width`. The first rows need `columnRow`. With `table-layout: fixed`, the table also needs a `width`, for example `100%`.
- The `*columnCell` cells of a row should be static. Cells inside `@if` work, but the first cell of a row must not be conditional, because the other cells are rendered in its container.
- `reorderable: false` only prevents dragging this column. Other columns can still be moved past it.
- Column keys are static: a `*columnCell` reads its key once. To change the set of columns, change `[columns]`; do not rebind the key of an existing cell.
- Do not create cells with `@for`; write one `*columnCell` per column.
- Left-to-right layouts only. In `dir="rtl"`, resizing and moving work the wrong way round.

## Load more

If not all data is there from the start, the library calls a function as soon as the user is close to the end. The app appends the new items to its data.

```html
<cdk-virtual-scroll-viewport dynamicHeight [loadMore]="loadMore" [hasMore]="hasMore()">
  <table>
    <tbody>
      <tr *cdkVirtualFor="let row of rows()">…</tr>
      <tr statusRow></tr> <!-- loading, no data, error -->
    </tbody>
  </table>
</cdk-virtual-scroll-viewport>
```

```ts
readonly rows = signal<Row[]>([]);
readonly hasMore = signal(true);
readonly loadMore = () =>
  this.api.fetch(this.rows().length, 100).then((page) => {
    this.rows.update((rows) => [...rows, ...page.rows]);
    this.hasMore.set(page.hasMore);
  });
```

- **`loadMore`** is called when the end of the rendered range is at most `loadMoreThreshold` items (default 20) before the end of the data. For an empty list, that means right away. The function may return a `Promise`, an `Observable` or nothing. It is called without `this`: use an arrow function or a bound method.
- While a call is running there is **no second call**. A call counts as finished once the promise settles or the observable completes, and the new data has arrived (the data length changed, or at most 100 ms later). A call without a return value ends when the data length changes.
- **Errors:** a failed call is logged with `console.error` and is available as the `loadError` signal. The library tries again after 1 s, then with pauses that double up to 30 s, also without scrolling. `retryLoad()` tries again right away (e.g. from a "retry" button in the loading row). A successful call resets `loadError` to `null`.
- **New data set:** pass a new `loadMore` function when the data starts over (filter, search, reload). The result of a call of the old function that is still running is then ignored by the library. Your callback should still drop rows that belong to an old data set, because a promise cannot be cancelled.
- Set **`hasMore`** to `false` when everything is loaded.
- **The position stays:** when the list grows, the visible item stays in place. There is no jump to the new end, even if the user was at the very bottom.
- **Loading row `*loadingRow`:** put it after the `*cdkVirtualFor` in the same container (`<tr>`, `<li>`, `<div>`). It appears only when loading takes longer than `loadingIndicatorDelay` (default 300 ms) **and** the end of the list is rendered. Its height counts toward the scroll height automatically. A fast server therefore never shows it.
- For your own markup without texts and error handling. Use either `*loadingRow` or `statusRow` (next section).
- While loading, the viewport has `aria-busy="true"`. The state is also available as the `loading` signal on the directive.

## Loading, no data, error

`<tr statusRow></tr>` shows what is going on: in an empty list large and centered, below existing rows as one line with a spinner or progress bar. Put it right after `*cdkVirtualFor` in the same container, in lists as `<div statusRow></div>` or `<li statusRow></li>`. It needs `dynamic-height.css`.

```html
<cdk-virtual-scroll-viewport dynamicHeight [dataLoading]="loading()" [dataError]="error()">
  <table>
    <tbody>
      <tr *cdkVirtualFor="let row of rows()">…</tr>
      <tr statusRow [retry]="reload" [texts]="{ empty: 'No customers', emptyHint: 'Try a wider filter.' }"></tr>
    </tbody>
  </table>
</cdk-virtual-scroll-viewport>
```

| Status | When |
|---|---|
| `loading` | `loadMore` is running or `[dataLoading]` is `true`, for longer than `loadingIndicatorDelay` (300 ms) |
| `error` | `loadMore` failed or `[dataError]` is set |
| `empty` | No rows, nothing is loading, and `loadMore` has nothing left (`hasMore` is `false` or there is no `loadMore`) |

- **With `loadMore`**, everything comes by itself; set `hasMore` to `false` when the server has no rows. **If the app loads the data itself**, bind `[dataLoading]` (otherwise "no data" shows until the data is there) and `[dataError]`. `loadMore` is not called while `dataLoading` is `true`.
- **Texts for all tables:** `provideDynamicHeightLabels({ status: { loading, loadingMore, empty, emptyHint, error, errorHint, retry } })`, any subset. **For one table:** `[texts]`, also for switching the language at runtime. `error` and `errorHint` can be functions that get the error: `error: (e) => …`.
- **Spinner or progress bar:** `<tr statusRow indicator="bar">`; `spinner` is the default, `none` shows only the text. For all tables: `{ provide: LOADING_INDICATOR, useValue: 'bar' }`. If the progress is known, bind it in percent with `[progress]="40"`; without it, the bar just moves.
- **"Try again" button:** after an error of `loadMore` it calls `retryLoad()`. For `dataError` it appears if you bind a function to `[retry]` (called without `this`: use an arrow function).
- **Own content** per status: `<tr statusRow><ng-template statusTemplate="empty" let-text let-hint="hint">…</ng-template></tr>`. Also available: `empty` (no rows at all), `error` and `retry`.
- **Styling:** `--dh-status-color`, `--dh-accent` (spinner and bar), `--dh-progress-height` (default `4px`) and the classes `.dh-status`, `.dh-status-text`, `.dh-status-hint`, `.dh-status-retry`, `.dh-spinner`, `.dh-progress`; `.dh-status-empty` on the row in an empty list.
- The row spans the shown columns or the header cells; `[colspan]` sets another number. The status is also available as the signal `status` on the viewport directive.

## Search

The search has two parts. The **app** says which items contain matches, because only it knows all the data, including items that are not rendered, loaded later or on a server. The **library** jumps there, highlights the matches in the rendered DOM like Ctrl+F, and also steps through several matches inside one item. If an item is taller than the viewport, it scrolls within the item to the next match.

```ts
import { DYNAMIC_HEIGHT_SEARCH, findHits, type SearchHit } from 'variable-virtual-scroll';

readonly query = signal('');
// For in-memory data: matches per item, with the same normalization as the highlighting.
readonly hits = computed(() => findHits(this.rows(), this.query(), (row) => `${row.name}\n${row.text}`));
```

```html
<scroll-search-bar [search]="search" [(open)]="searchOpen" />

<cdk-virtual-scroll-viewport
  dynamicHeight
  [(scrollSearch)]="query"
  [searchHits]="hits()"
  #search="scrollSearch"
>
  …
</cdk-virtual-scroll-viewport>
```

- **`searchHits`**: `SearchHit[]` with `{ index, count? }`, sorted by index, only items with matches. `count` is the number of matches in the item (missing: 1) and feeds the counter ("3 of 57"). As soon as an item is rendered, the library counts in the DOM and corrects it. The displayed text is what counts, for example after currency formatting or column reordering.
- **`searchPending`**: `true` while the app is still searching (for example millions of rows in chunks, or on a server). The bar then shows "Searching…" instead of "No matches".
- Without `searchHits` (`null`) the library only searches the rendered items.
- Case is ignored unless `searchCaseSensitive` is set; pass the same option to `findHits(…, { caseSensitive })`. Runs of spaces and line breaks count as one space. Matches span inline elements (`<b>`) but not cell or block boundaries.
- Elements with the attribute **`data-search-ignore`** (buttons, icons) are not searched, nor is text the user cannot see (`display: none`, `visibility: hidden`, a closed `<details>`).
- A new query starts at the first match from the first visible item. A jump centers the match and only scrolls if it is not visible already.
- New `searchHits` for the same query (more data loaded, hits arriving in chunks) keep the selected match and do not scroll. Hits beyond the loaded data are skipped while navigating.

**Search bar `<scroll-search-bar>`:** input, counter, ↑/↓ buttons, close button. `Enter`/`Shift+Enter` and `F3` jump forward/back, `Esc` closes and removes the highlighting. Inputs: `[search]` (a `[scrollSearch]` or `[searchHighlight]`), `[(open)]`, and `findShortcut`: `'viewport'` (default; Ctrl/Cmd+F opens the bar when focus is in the searched element or the bar), `'global'` (takes over Ctrl/Cmd+F for the whole page) or `'off'`.

**Your own search bar:** both searches (`[scrollSearch]` and `[searchHighlight]`, see below) implement `SearchController`: the signals `query` (settable), `total`, `position` and `pending`, the methods `next()`, `previous()` and `clear()`, and `host` (the searched element). Link your bar to a table through the template reference; each table can have its own bar:

```html
<div role="search">
  <input [value]="s.query()" (input)="s.query.set($any($event.target).value)"
         (keydown.enter)="s.next()" (keydown.shift.enter)="s.previous()" (keydown.escape)="s.clear()" />
  @if (s.total()) { {{ s.position() }} of {{ s.total() }} } @else if (s.query()) { No matches }
  <button (click)="s.previous()">Previous</button>
  <button (click)="s.next()">Next</button>
</div>
<cdk-virtual-scroll-viewport dynamicHeight scrollSearch #s="scrollSearch">…</cdk-virtual-scroll-viewport>
```

`[scrollSearch]` also offers `active` (`{ index, occurrence }`). Put a component that takes a `SearchController` input in front of several tables to reuse your bar.

### Search in any element (`[searchHighlight]`)

For content without virtual scrolling (a normal table, a list, a block of text), `searchHighlight` does the same in the browser DOM. It only searches and highlights text **inside its element**; other parts of the page are not touched, and several elements can be searched independently at the same time.

```html
<scroll-search-bar [search]="tableSearch" [(open)]="searchOpen" />
<table searchHighlight #tableSearch="searchHighlight">…</table>

<!-- or with your own query signal -->
<section [(searchHighlight)]="query" #notes="searchHighlight">…</section>
```

- Write `searchHighlight` without brackets when a search bar sets the query; `[(searchHighlight)]="query"` binds it to your own signal.
- Ignores upper and lower case (`searchCaseSensitive` to change that).
- Skips text the user cannot see: `display: none`, `visibility: hidden`, `hidden`, the content of a closed `<details>`, form fields and `data-search-ignore`.
- `next()`/`previous()` select a match and scroll it into view, centered, in every scroll container around it and in the window. A new query selects the first match from the visible area on.
- Text that changes later (new rows, an opened `<details>`, changed bindings) is searched again; the selected match stays.
- All data must be in the DOM. For a `[dynamicHeight]` viewport, use `[scrollSearch]`, which also finds items that are not rendered.

**Highlighting** uses the [CSS Custom Highlight API](https://developer.mozilla.org/docs/Web/API/CSS_Custom_Highlight_API) (Chrome/Edge 105+, Safari 17.2+, Firefox 140+) and does not change the DOM. Older browsers still jump and count, just without highlighting. Colors: `--dh-search-bg`, `--dh-search-color`, `--dh-search-current-bg`, `--dh-search-current-color`. The highlights are named `dh-search` and `dh-search-current`; style them yourself with `::highlight(dh-search)`. The bar can be adjusted with `--dh-search-bar-bg`, `--dh-search-bar-border`, `--dh-search-bar-color` and `--dh-search-input-width`.

## Texts and language

All texts for screen readers and the search bar default to English. Set your own with `provideDynamicHeightLabels` (any subset of fields):

```ts
providers: [
  provideDynamicHeightLabels({
    resizeColumn: (column) => `Breite der Spalte ${column} ändern`,
    movableColumn: 'Alt+Links und Alt+Rechts verschieben die Spalte',
    columnMoved: (column, position, total) => `${column} an Position ${position} von ${total} verschoben`,
    searchPlaceholder: 'Suchen',
    searchPrevious: 'Vorheriger Treffer',
    searchNext: 'Nächster Treffer',
    searchClose: 'Suche schließen',
    searchNoMatches: 'Keine Treffer',
    searchPending: 'Suche läuft …',
    searchCount: (position, total) => `${position} von ${total.toLocaleString('de-DE')}`,
  }),
];
```

The labels are read when a component is created. To switch the language at runtime, re-create the tables and search bars (for example with `@if` or a `@for` keyed by the language).

Texts that only screen readers hear sit in elements with the class `.dh-visually-hidden` (defined in `dynamic-height.css`).

## Inputs (`cdk-virtual-scroll-viewport[dynamicHeight]`)

| Input | Default | Meaning |
|---|---|---|
| `estimatedRowHeight` | `48` | Height of unmeasured items until the first measurement. After that the measured average is used. |
| `minBufferPx` | `300` | Render again as soon as fewer than this many px are rendered above or below the visible area. |
| `maxBufferPx` | `700` | When rendering again, render this many px above and below the visible area. |
| `maxPhysicalHeight` | `8000000` | Maximum physical scroll height; above it, content is compressed. Do not raise it above about 8.9M, or the sticky header disappears in Firefox in the back part of the list. |
| `stickyHeader` | `'auto'` | Whether a sticky header covers the top edge (affects `scrollToIndex` and `scrolledIndexChange`). `'auto'` looks for `.dh-sticky`. |
| `containOverscroll` | `true` | Sets `overscroll-behavior-y: contain`: at the start and end of the list the page does not scroll on. Without it, the whole table moves slightly as soon as the surrounding page is scrollable. |
| `ariaRowIndex` | `true` | Sets `aria-rowindex` on the first `<tr>` of each item and `aria-rowcount` on the `<table>`; in lists `aria-posinset`/`aria-setsize`. While `loadMore` is set and `hasMore` is `true`, the total is unknown and `aria-rowcount`/`aria-setsize` are `-1`. |
| `loadMore` | `null` | Function that loads more data, see [Load more](#load-more). |
| `loadMoreThreshold` | `20` | Load more when the end of the rendered range is at most this many items before the end of the data. |
| `hasMore` | `true` | `false`: everything is loaded, `loadMore` is no longer called. |
| `loadingIndicatorDelay` | `300` | After this many ms of loading, `statusRow` or `*loadingRow` shows it. |
| `dataLoading` | `false` | The app itself is loading the data. |
| `dataError` | `null` | Error of the app's own loading. |

`(scrolledIndexChange)` on the viewport emits the first visible item (below the sticky header).

## API (`exportAs: 'dynamicHeight'` or `viewChild(DynamicHeightDirective)`)

| Method | Purpose |
|---|---|
| `scrollToIndex(index, behavior?)` | Scrolls the item to the top edge (below the sticky header) and corrects once the items around the target are measured. Instead of `behavior` you can pass `{ behavior, offset, height, align: 'start' \| 'center' }`: the target is then the point `offset` px below the item's top edge (for example a match in a tall item), centered with `align: 'center'` and `height`. |
| `expectReorder()` | Call before a reorder or filter that changes which item is at an index: with the next data, the measured heights are dropped and the list jumps to the top. For the columns' `[(sort)]` this happens automatically. It waits up to 10 s for the reordered data; rows that are only appended (load more) do not count. |
| `invalidateHeights(from = 0)` | Drops measured heights from `from` on, without scrolling. |
| `firstVisibleIndex()` | Index of the first visible item (below the sticky header). |
| `getRenderedRange()` / `getRenderedItems()` | The rendered range, or the rendered items with index and DOM nodes. |
| `retryLoad()` | Calls `loadMore` again right away after a failure, without waiting for the pause. |
| `getOffsetOfIndex(index)` | Logical offset of an item. |
| `getMetrics()` | State for debugging: rendered range, measured items, estimate, logical and physical height, compression ratio. |

Signals: `status` (`'loading'`, `'empty'`, `'error'` or `null`, see [Loading, no data, error](#loading-no-data-error)), `loading` (a `loadMore` call is running or `dataLoading` is set), `loadingRowVisible` (the loading row is shown), `loadError` (error of the last failed `loadMore` call, otherwise `null`).

## Notes and limits

- Measured heights are stored **by index**. When the length changes they are kept, which fits data that is loaded later. Before sorting or filtering, call `expectReorder()` (automatic for the columns' `[(sort)]`).
- For an array, `cdkVirtualFor` internally calls `Array.from(...)`, an O(n) copy, but only when the data changes. With an `Observable<T[]>` or a `DataSource` there is no copy. `cdkVirtualFor` only uses `length` and `slice()`, so an array-like object is enough too.
- In compressed mode the scrollbar position realigns 150 ms after scrolling; the content does not move while it does. `scrollToIndex(…, 'smooth')` jumps directly there.
- When the scrollbar is dragged very fast, the row area can be empty for one frame in Chrome. The compositor shows the new position before script can deliver rows. This affects every virtual scroll solution with a native scrollbar. The header stays in place.
- New items are rendered **in the same frame** while scrolling, not in the next change detection as with the standard CDK. For this the strategy calls `detectChanges()` on the view that contains `*cdkVirtualFor`. That is why there are no empty frames when dragging the scrollbar and why the sticky header stays put. Keep this view lean, because it is checked on every range change.
- **Focus:** when the user scrolls a focused row out of the rendered range, the row is removed and focus moves to `<body>`. Keyboard navigation between rows is up to the app.
- **Selectors without a prefix:** the directives use short names (`dynamicHeight`, `columns`, `columnRow`, `scrollSearch`). `*loadingRow` and `*columnCell` match only `<ng-template>` (the `*` form), `scrollSearch` only on a viewport that also has `dynamicHeight`, and `columns` only on `<table>`. If another library in your app uses the same attribute on the same element, both directives apply; import only the parts you need (`DYNAMIC_HEIGHT`, `DYNAMIC_HEIGHT_COLUMNS`, `DYNAMIC_HEIGHT_SEARCH`) in components where names collide.
- Not supported: horizontal orientation, `appendOnly`, external scroll containers (`cdkVirtualScrollingElement`, window scrolling).
- Tested automatically in Chrome, Edge and Firefox (Playwright build). Safari has only been checked manually so far.

## How it works (short)

- **`HeightIndex`:** two Fenwick trees for the sum and the count of measured heights. `offset(i) = measuredSum + (i − measuredCount) · estimate`. A new estimate is O(1), and `findIndex` uses binary lifting in O(log n).
- **`ScrollMapper`:** separates the logical position (real pixels) from the physical position (`scrollTop`). Small movements are relative (1:1), scrollbar drags proportional. The resulting drift is reduced while idle.
- **`ItemMeasurer`:** reads `rootNodes` and `context.index` of the `cdkVirtualFor` views, descends into child elements for `display: contents`, and measures the height as the distance to the top of the next item. A ResizeObserver and a MutationObserver detect later changes.
- **`FlowSpacers`:** placeholders before and after the rendered items (`<tr>`, `<li>` or `<div>`, depending on the container), in chunks of at most 262,144 px.
- **Anchor:** before every height change, the first visible item that is already measured is remembered. Afterwards the scroll position is corrected so that this item stays at the same screen position.

## License

[MIT](https://github.com/crashrip/variable-virtual-scroll/blob/main/LICENSE)
