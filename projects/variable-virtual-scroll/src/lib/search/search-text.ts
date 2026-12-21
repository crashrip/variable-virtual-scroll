/**
 * Text matching shared by the highlighting in the DOM and by `countMatches` / `findHits` on the
 * app's data, so both count the same matches. Like the browser's find: whitespace runs count
 * as one space, and case is ignored unless `caseSensitive` is set.
 */

export interface SearchOptions {
  /** Distinguish upper and lower case. Default `false`. */
  caseSensitive?: boolean;
}

/** One entry with matches, as the app passes it to `[searchHits]`. */
export interface SearchHit {
  /** Data index of the entry. */
  index: number;
  /**
   * Number of matches in the entry, for the "3 of 57" counter. Default 1. Once the entry is
   * rendered, the count found in its DOM is used instead.
   */
  count?: number;
}

/** Normalized text and, for every character of it, its position in the original text. */
export interface NormalizedText {
  text: string;
  /** `map[i]` = index in the original text of normalized character `i`. */
  map: number[];
}

const WHITESPACE = /\s/;

/**
 * Collapses whitespace runs into one space and, unless `caseSensitive`, lowercases character by
 * character (keeping the length, so positions map back exactly).
 */
export function normalizeText(text: string, caseSensitive = false): NormalizedText {
  let out = '';
  const map: number[] = [];
  let inSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (WHITESPACE.test(ch)) {
      if (!inSpace) {
        out += ' ';
        map.push(i);
        inSpace = true;
      }
      continue;
    }
    inSpace = false;
    out += caseSensitive ? ch : foldChar(ch);
    map.push(i);
  }
  return { text: out, map };
}

/** The query as it is searched for: normalized, without leading and trailing whitespace. */
export function normalizeQuery(query: string, caseSensitive = false): string {
  return normalizeText(query.trim(), caseSensitive).text;
}

/**
 * Start and end (exclusive) of every match of the normalized `query` in the normalized `text`,
 * not overlapping, in order.
 */
export function matchPositions(text: string, query: string): [number, number][] {
  const result: [number, number][] = [];
  if (!query) {
    return result;
  }
  let from = 0;
  for (;;) {
    const at = text.indexOf(query, from);
    if (at < 0) {
      return result;
    }
    result.push([at, at + query.length]);
    from = at + query.length;
  }
}

/** Number of matches of `query` in `text`, counted like the highlighting does. */
export function countMatches(text: string | null | undefined, query: string, options: SearchOptions = {}): number {
  if (!text) {
    return 0;
  }
  const q = normalizeQuery(query, options.caseSensitive);
  return q ? matchPositions(normalizeText(text, options.caseSensitive).text, q).length : 0;
}

/**
 * Search hits for in-memory data: every item whose text (`getText`, e.g. the displayed fields
 * joined with a line break) contains `query`, with the number of matches. Works with arrays and
 * with array-like objects that have `length` and `at(i)` or `[i]`.
 *
 * For millions of items, call it debounced (it runs synchronously) or compute the hits on the
 * server.
 */
export function findHits<T>(
  items: ArrayLike<T> | { length: number; at(index: number): T | undefined },
  query: string,
  getText: (item: T, index: number) => string | null | undefined,
  options: SearchOptions = {},
): SearchHit[] {
  const q = normalizeQuery(query, options.caseSensitive);
  const hits: SearchHit[] = [];
  if (!q) {
    return hits;
  }
  const at =
    typeof (items as { at?: unknown }).at === 'function'
      ? (i: number) => (items as { at(index: number): T | undefined }).at(i)
      : (i: number) => (items as ArrayLike<T>)[i];
  for (let i = 0; i < items.length; i++) {
    const item = at(i);
    if (item === undefined) continue;
    const text = getText(item, i);
    if (!text) continue;
    const count = matchPositions(normalizeText(text, options.caseSensitive).text, q).length;
    if (count > 0) hits.push({ index: i, count });
  }
  return hits;
}

/** Lowercase of one UTF-16 unit, unless lowercasing changes the length (e.g. 'İ'). */
function foldChar(ch: string): string {
  const lower = ch.toLowerCase();
  return lower.length === 1 ? lower : ch;
}
