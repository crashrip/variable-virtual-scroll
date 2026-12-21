import type { Signal } from '@angular/core';

/** The search text: readable and settable, e.g. a `model()` or `signal()`. */
export interface SearchQuery {
  (): string;
  set(value: string): void;
}

/**
 * What a search bar needs from a search. `[scrollSearch]` (virtual scroll viewport) and
 * `[searchHighlight]` (any element) both provide it, so `<scroll-search-bar [search]="…">` and
 * your own search bar work with either:
 *
 * ```html
 * <input [value]="s.query()" (input)="s.query.set($any($event.target).value)"
 *        (keydown.enter)="s.next()" (keydown.shift.enter)="s.previous()" />
 * {{ s.position() }} / {{ s.total() }}
 * <table searchHighlight #s="searchHighlight">…</table>
 * ```
 */
export interface SearchController {
  /** The search text. Matching ignores upper and lower case unless `searchCaseSensitive` is set. */
  readonly query: SearchQuery;
  /** Number of matches. */
  readonly total: Signal<number>;
  /** 1-based position of the selected match, 0 if none is selected. */
  readonly position: Signal<number>;
  /** `true` while the matches are still being computed (e.g. a server search). */
  readonly pending: Signal<boolean>;
  /**
   * The searched element. A click or focus inside it lets Ctrl/Cmd+F open the bar
   * (`findShortcut="viewport"`); it gets the focus back when the bar closes.
   */
  readonly host: HTMLElement;
  /** Selects and shows the next match (wraps around at the end). */
  next(): void;
  /** Selects and shows the previous match (wraps around at the start). */
  previous(): void;
  /** Empties the query and removes the highlights. */
  clear(): void;
}
