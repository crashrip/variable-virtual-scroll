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
}

/** Sort direction of a column. */
export type SortDirection = 'asc' | 'desc';

/** The column the table is sorted by. */
export interface ColumnSort {
  key: string;
  direction: SortDirection;
}

/** Column order, widths (px, border box) and sorting of a table. */
export interface ColumnsLayout {
  order: string[];
  widths: Record<string, number>;
  /** Missing or `null`: not sorted. */
  sort?: ColumnSort | null;
}

export const MIN_COLUMN_WIDTH = 40;
const LAYOUT_VERSION = 1;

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

export function serializeLayout(layout: ColumnsLayout): string {
  const data: Record<string, unknown> = { v: LAYOUT_VERSION, order: layout.order, widths: layout.widths };
  if (layout.sort) data['sort'] = { key: layout.sort.key, direction: layout.sort.direction };
  return JSON.stringify(data);
}

/** Parses a stored layout. Anything invalid or from another version yields `null`. */
export function parseLayout(raw: string | null | undefined): ColumnsLayout | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const { v, order, widths, sort } = data as Record<string, unknown>;
  if (v !== LAYOUT_VERSION) return null;
  const cleanOrder = Array.isArray(order)
    ? order.filter((k): k is string => typeof k === 'string')
    : [];
  const cleanWidths: Record<string, number> = {};
  if (widths && typeof widths === 'object' && !Array.isArray(widths)) {
    for (const [key, w] of Object.entries(widths as Record<string, unknown>)) {
      if (typeof w === 'number' && Number.isFinite(w) && w > 0) cleanWidths[key] = w;
    }
  }
  return { order: cleanOrder, widths: cleanWidths, sort: parseSort(sort) };
}

function parseSort(raw: unknown): ColumnSort | null {
  if (!raw || typeof raw !== 'object') return null;
  const { key, direction } = raw as Record<string, unknown>;
  return typeof key === 'string' && (direction === 'asc' || direction === 'desc')
    ? { key, direction }
    : null;
}

function clampIndex(i: number, length: number): number {
  return Math.min(length - 1, Math.max(0, Math.trunc(i)));
}
