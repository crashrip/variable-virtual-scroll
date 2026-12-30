/**
 * Pure column layout logic (no Angular): order, widths, merging with stored layouts and
 * (de)serialization. Used by `ColumnsDirective`.
 */

/** Definition of one column, matched to cells by `key` (`*columnCell="key"`). */
export interface ColumnDef {
  key: string;
  /** Initial width in px (border box). Without it the CSS decides until the first resize. */
  width?: number;
  /** Lower limit when resizing. Default `MIN_COLUMN_WIDTH`. */
  minWidth?: number;
  /** Upper limit when resizing. Default: none. */
  maxWidth?: number;
  /** Shows a resize handle in the header cell. Default `true`. */
  resizable?: boolean;
  /** The header cell can be dragged to another position. Default `true`. */
  reorderable?: boolean;
  /** A click on the header cell sorts by this column. Default: the table's `sortable` input. */
  sortable?: boolean;
  /** Whether the column is shown until the user changes it. Default `true`. */
  visible?: boolean;
}

/** Sort direction of a column. */
export type SortDirection = 'asc' | 'desc';

/** The column the table is sorted by. */
export interface ColumnSort {
  key: string;
  direction: SortDirection;
}

/** Column order, widths (px, border box), visibility and sorting of a table. */
export interface ColumnsLayout {
  order: string[];
  widths: Record<string, number>;
  /** Per key: `false` for hidden columns. */
  visibility: Record<string, boolean>;
  /** Missing or `null`: not sorted. */
  sort?: ColumnSort | null;
}

export const MIN_COLUMN_WIDTH = 40;

/**
 * The known keys in the preferred order: preferred keys that are known come first (without
 * duplicates), known keys missing in `preferred` follow in their own order.
 */
export function resolveOrder(preferred: readonly string[], known: readonly string[]): string[] {
  const knownSet = new Set(known);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const key of preferred) {
    if (knownSet.has(key) && !seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  for (const key of known) {
    if (!seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  return result;
}

/** Copy of `order` with the item at `from` moved to index `to` (both clamped). */
export function moveItem(order: readonly string[], from: number, to: number): string[] {
  const result = [...order];
  if (result.length === 0) return result;
  const f = clampIndex(from, result.length);
  const t = clampIndex(to, result.length);
  const [item] = result.splice(f, 1);
  result.splice(t, 0, item);
  return result;
}

/**
 * Target index for `moveItem` when an item at `from` is dropped at the gap `insertion`
 * (0 = before the first item, `length` = after the last one).
 */
export function insertionToIndex(from: number, insertion: number): number {
  return insertion > from ? insertion - 1 : insertion;
}

/** Width limited to the column's min/max, rounded to whole px. */
export function clampWidth(px: number, def?: ColumnDef): number {
  const min = Math.max(1, def?.minWidth ?? MIN_COLUMN_WIDTH);
  const max = Math.max(min, def?.maxWidth ?? Number.POSITIVE_INFINITY);
  if (!Number.isFinite(px)) return min;
  return Math.round(Math.min(max, Math.max(min, px)));
}

/** Widths of known keys only, each clamped to its definition. */
export function pruneWidths(
  widths: Readonly<Record<string, number>>,
  known: readonly string[],
  defs: ReadonlyMap<string, ColumnDef> = new Map(),
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of known) {
    const w = widths[key];
    if (typeof w === 'number' && Number.isFinite(w) && w > 0) {
      result[key] = clampWidth(w, defs.get(key));
    }
  }
  return result;
}

/**
 * Sort state after a click on the header of `key`: a new column starts ascending, then
 * descending, then unsorted.
 */
export function nextSort(current: ColumnSort | null | undefined, key: string): ColumnSort | null {
  if (!current || current.key !== key) return { key, direction: 'asc' };
  return current.direction === 'asc' ? { key, direction: 'desc' } : null;
}

/** Whether two sort states are equal (`null` and `undefined` count as unsorted). */
export function sameSort(a: ColumnSort | null | undefined, b: ColumnSort | null | undefined): boolean {
  return a == null || b == null ? a == null && b == null : a.key === b.key && a.direction === b.direction;
}

/**
 * Widths to display so that the columns fill `available` px: if all columns in `order` have a
 * width and their sum is smaller, the last one gets the rest. Only for display: the widths the
 * user set stay unchanged.
 */
export function fillLastColumn(
  widths: Readonly<Record<string, number>>,
  order: readonly string[],
  available: number,
): { widths: Record<string, number>; total: number } {
  const result: Record<string, number> = { ...widths };
  let total = 0;
  for (const key of order) {
    const w = widths[key];
    if (w == null) return { widths: result, total: NaN };
    total += w;
  }
  const last = order[order.length - 1];
  const rest = Math.floor(available) - total;
  if (last != null && rest > 0) {
    result[last] = widths[last] + rest;
    total += rest;
  }
  return { widths: result, total };
}

/** One column in a stored layout. */
export interface StoredColumn {
  /** `key` of the column. */
  id: string;
  visible: boolean;
  /** Width in px (border box), `null` if the CSS decides. */
  width: number | null;
}

/** The layout as it is stored: every column, in the order of the table. */
export interface StoredColumnsLayout {
  columns: StoredColumn[];
}

/** What `ColumnLayoutFormat.read` returns; missing values follow the column definitions. */
export interface StoredColumnsInput {
  columns: readonly (Pick<StoredColumn, 'id'> & Partial<StoredColumn>)[];
}

/** Converts between the stored layout and the JSON value the app wants to store. */
export interface ColumnLayoutFormat {
  /** The JSON value to store. */
  write(layout: StoredColumnsLayout): unknown;
  /** The layout in a stored JSON value, `null` if it is not usable. */
  read(data: unknown): StoredColumnsInput | null;
}

export const DEFAULT_COLUMN_LAYOUT_FORMAT: ColumnLayoutFormat = {
  write: (layout) => layout,
  read: (data) => data as StoredColumnsInput | null,
};

/** Up to 0.3.1: `{ v: 1, order, widths, sort }`, `order` empty if no column was moved. The sorting is
 * no longer stored. */
function parseVersion1(data: unknown): ColumnsLayout | null {
  const { v, order, widths } = (data ?? {}) as Record<string, unknown>;
  if (v !== 1) return null;
  return {
    order: Array.isArray(order) ? order.filter((k): k is string => typeof k === 'string') : [],
    widths: Object.fromEntries(
      Object.entries(widths ?? {}).filter(([, w]) => typeof w === 'number' && Number.isFinite(w) && w > 0),
    ),
    visibility: {},
  };
}

export function serializeLayout(
  layout: StoredColumnsLayout,
  format: ColumnLayoutFormat = DEFAULT_COLUMN_LAYOUT_FORMAT,
): string {
  return JSON.stringify(format.write(layout));
}

/** Parses a stored layout; missing values are absent in the result. Unusable content yields `null`. */
export function parseLayout(
  raw: string | null | undefined,
  format: ColumnLayoutFormat = DEFAULT_COLUMN_LAYOUT_FORMAT,
): ColumnsLayout | null {
  if (!raw) return null;
  let data: StoredColumnsInput | null;
  try {
    const json: unknown = JSON.parse(raw);
    const old = format === DEFAULT_COLUMN_LAYOUT_FORMAT ? parseVersion1(json) : null;
    if (old) return old;
    data = format.read(json);
  } catch {
    // Not JSON, or something the app's format does not know.
    return null;
  }
  if (!data || !Array.isArray(data.columns)) return null;
  const order: string[] = [];
  const widths: Record<string, number> = {};
  const visibility: Record<string, boolean> = {};
  for (const column of data.columns as readonly (Partial<StoredColumn> | null)[]) {
    const id = column?.id;
    if (typeof id !== 'string' || order.includes(id)) continue;
    order.push(id);
    const { width, visible } = column!;
    if (typeof width === 'number' && Number.isFinite(width) && width > 0) widths[id] = width;
    if (typeof visible === 'boolean') visibility[id] = visible;
  }
  return { order, widths, visibility };
}

function clampIndex(i: number, length: number): number {
  return Math.min(length - 1, Math.max(0, Math.trunc(i)));
}
