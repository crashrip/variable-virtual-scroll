import { isPlatformBrowser } from '@angular/common';
import { InjectionToken, PLATFORM_ID, inject } from '@angular/core';

/**
 * Where `ColumnsDirective` keeps the layout of tables with a `storageKey`. Provide your own
 * implementation to use e.g. `sessionStorage` or a server.
 */
export interface ColumnStorage {
  load(key: string): string | null;
  save(key: string, value: string): void;
  remove(key: string): void;
}

/** Prefix of the `localStorage` keys used by the default storage. */
export const COLUMN_STORAGE_PREFIX = 'dh-columns:';

export const COLUMN_STORAGE = new InjectionToken<ColumnStorage>('COLUMN_STORAGE', {
  providedIn: 'root',
  factory: () => {
    const browser = isPlatformBrowser(inject(PLATFORM_ID));
    return webStorage(browser ? () => globalThis.localStorage : () => undefined);
  },
});

/** Storage backed by a Web Storage object; errors (quota, privacy mode, SSR) are ignored. */
export function webStorage(getStorage: () => Storage | undefined): ColumnStorage {
  const run = <T>(fn: (s: Storage) => T): T | null => {
    try {
      const storage = getStorage();
      return storage ? fn(storage) : null;
    } catch {
      return null;
    }
  };
  return {
    load: (key) => run((s) => s.getItem(COLUMN_STORAGE_PREFIX + key)),
    save: (key, value) => void run((s) => s.setItem(COLUMN_STORAGE_PREFIX + key, value)),
    remove: (key) => void run((s) => s.removeItem(COLUMN_STORAGE_PREFIX + key)),
  };
}
