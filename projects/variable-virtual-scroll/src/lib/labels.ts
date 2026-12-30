import { InjectionToken, Provider, inject } from '@angular/core';

/** Texts of the status row (`[statusRow]`). */
export interface StatusTexts {
  /** While loading, in a list without rows. */
  loading: string;
  /** While loading, below the last row. */
  loadingMore: string;
  /** No data. */
  empty: string;
  /** Second line under `empty`, e.g. what to do about it. */
  emptyHint: string;
  /** Loading failed; a function gets the error. */
  error: string | ((error: unknown) => string);
  /** Second line under `error`. */
  errorHint: string | ((error: unknown) => string);
  /** Button after an error. */
  retry: string;
}

export const DEFAULT_STATUS_TEXTS: Readonly<StatusTexts> = {
  loading: 'Loading…',
  loadingMore: 'Loading more…',
  empty: 'No data found',
  emptyHint: '',
  error: 'Loading failed',
  errorHint: '',
  retry: 'Try again',
};

/**
 * Texts for screen readers and the search bar. Override them with `provideDynamicHeightLabels`.
 * The texts are read when a header cell or the search bar is created; to switch the language at
 * runtime, re-create them (e.g. with `@if`).
 */
export interface DynamicHeightLabels {
  /** `aria-label` of the resize handle in a header cell; `column` is the header text. */
  resizeColumn: (column: string) => string;
  /** Description (`aria-description`) of a header cell that can be moved with the keyboard. */
  movableColumn: string;
  /** Announced after a column was moved with the keyboard (1-based `position`). */
  columnMoved: (column: string, position: number, total: number) => string;
  /** Placeholder and `aria-label` of the search input. */
  searchPlaceholder: string;
  /** Buttons of the search bar. */
  searchPrevious: string;
  searchNext: string;
  searchClose: string;
  /** Shown when the query has no matches. */
  searchNoMatches: string;
  /** Shown while the app still computes the hits (`searchPending`). */
  searchPending: string;
  /** Match counter, e.g. "3 of 57". */
  searchCount: (position: number, total: number) => string;
  /** Loading, no data, error (`[statusRow]`); missing ones keep their default. */
  status?: Partial<StatusTexts>;
}

export const DEFAULT_DYNAMIC_HEIGHT_LABELS: Readonly<DynamicHeightLabels> = {
  resizeColumn: (column) => `Resize column ${column}`,
  movableColumn: 'Alt+Left and Alt+Right move the column',
  columnMoved: (column, position, total) => `${column} moved to position ${position} of ${total}`,
  searchPlaceholder: 'Search',
  searchPrevious: 'Previous match',
  searchNext: 'Next match',
  searchClose: 'Close search',
  searchNoMatches: 'No matches',
  searchPending: 'Searching…',
  searchCount: (position, total) => `${position} of ${total}`,
};

export const DYNAMIC_HEIGHT_LABELS = new InjectionToken<DynamicHeightLabels>(
  'DYNAMIC_HEIGHT_LABELS',
  { providedIn: 'root', factory: () => DEFAULT_DYNAMIC_HEIGHT_LABELS },
);

/**
 * Replaces some or all texts, e.g. in `bootstrapApplication(App, { providers: [...] })`.
 * In a component's `providers`, the texts not given here come from the parent injector, so a
 * child can change one text without resetting the others.
 *
 * ```ts
 * provideDynamicHeightLabels({ searchPlaceholder: 'Suchen', searchCount: (p, t) => `${p} von ${t}` })
 * ```
 */
export function provideDynamicHeightLabels(labels: Partial<DynamicHeightLabels>): Provider {
  return {
    provide: DYNAMIC_HEIGHT_LABELS,
    useFactory: (): DynamicHeightLabels => {
      const parent =
        inject(DYNAMIC_HEIGHT_LABELS, { skipSelf: true, optional: true }) ?? DEFAULT_DYNAMIC_HEIGHT_LABELS;
      return { ...parent, ...labels, status: { ...parent.status, ...labels.status } };
    },
  };
}
