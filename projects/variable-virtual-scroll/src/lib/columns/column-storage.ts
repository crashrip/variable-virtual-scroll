import { isPlatformBrowser } from '@angular/common';
import { InjectionToken, PLATFORM_ID, Provider, inject } from '@angular/core';
import { ColumnLayoutFormat, DEFAULT_COLUMN_LAYOUT_FORMAT } from './columns-state';

/**
 * Where `ColumnsDirective` keeps the layout of tables with a `storageKey`. Provide your own
 * implementation to use e.g. `sessionStorage` or a server.
 */
export interface ColumnStorage {
  load(key: string): string | null;
  save(key: string, value: string): void;
  remove(key: string): void;
}

/**
 * Prefix that entries had up to version 0.4. Now the entry is named exactly like the `storageKey`;
 * old entries are still read and replaced with the next change.
 */
export const COLUMN_STORAGE_PREFIX = 'dh-columns:';

export const COLUMN_STORAGE = new InjectionToken<ColumnStorage>('COLUMN_STORAGE', {
  providedIn: 'root',
  factory: () => {
    const browser = isPlatformBrowser(inject(PLATFORM_ID));
    return webStorage(browser ? () => globalThis.localStorage : () => undefined);
  },
});

/** How a layout looks in the storage, see `provideColumnLayoutFormat`. */
export const COLUMN_LAYOUT_FORMAT = new InjectionToken<ColumnLayoutFormat>('COLUMN_LAYOUT_FORMAT', {
  providedIn: 'root',
  factory: () => DEFAULT_COLUMN_LAYOUT_FORMAT,
});

/**
 * Defines what is stored for a table with a `storageKey`, for the whole app or in the `providers`
 * of a component. The value is stored as JSON.
 *
 * ```ts
 * provideColumnLayoutFormat({
 *   write: ({ columns }) => columns.map((c) => ({ name: c.id, hidden: !c.visible, px: c.width })),
 *   read: (data) => ({
 *     columns: (data as MyColumn[]).map((c) => ({ id: c.name, visible: !c.hidden, width: c.px })),
 *   }),
 * })
 * ```
 */
export function provideColumnLayoutFormat(format: ColumnLayoutFormat): Provider {
  return { provide: COLUMN_LAYOUT_FORMAT, useValue: format };
}

/**
 * Storage backed by a Web Storage object; errors (quota, privacy mode, SSR) are ignored.
 * `entryName` gives the name of the entry for a `storageKey` (default: exactly the `storageKey`).
 */
export function webStorage(
  getStorage: () => Storage | undefined,
  entryName?: (key: string) => string,
): ColumnStorage {
  const run = <T>(fn: (s: Storage) => T): T | null => {
    try {
      const storage = getStorage();
      return storage ? fn(storage) : null;
    } catch {
      return null;
    }
  };
  if (entryName) {
    return {
      load: (key) => run((s) => s.getItem(entryName(key))),
      save: (key, value) => void run((s) => s.setItem(entryName(key), value)),
      remove: (key) => void run((s) => s.removeItem(entryName(key))),
    };
  }
  const old = (key: string) => COLUMN_STORAGE_PREFIX + key;
  return {
    load: (key) => run((s) => s.getItem(key) ?? s.getItem(old(key))),
    save: (key, value) =>
      void run((s) => {
        s.setItem(key, value);
        s.removeItem(old(key));
      }),
    remove: (key) =>
      void run((s) => {
        s.removeItem(key);
        s.removeItem(old(key));
      }),
  };
}
