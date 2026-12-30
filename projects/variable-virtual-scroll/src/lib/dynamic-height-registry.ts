import type { Signal } from '@angular/core';

/** What a list shows instead of rows or below the last one (see `[statusRow]`). */
export type ListStatus = 'loading' | 'empty' | 'error';

/** What other parts of the library (columns, loading row) need from a `[dynamicHeight]` viewport. */
export interface DynamicHeightHandle {
  /** Whether the loading row (`*loadingRow`) should be shown. */
  readonly loadingRowVisible: Signal<boolean>;
  /** What the status row shows, `null` for nothing. */
  readonly status: Signal<ListStatus | null>;
  /** Whether the list has no rows. */
  readonly empty: Signal<boolean>;
  /** The error behind the status `error`. */
  readonly error: Signal<unknown>;
  readonly loadError: Signal<unknown>;
  retryLoad(): void;
  /**
   * The data is about to be reordered (e.g. sorted): drop the measured heights and scroll to
   * the top once the next data arrives.
   */
  expectReorder(): void;
}

/** Viewports with `[dynamicHeight]`, by host element. */
const registry = new WeakMap<Element, DynamicHeightHandle>();

/** @internal */
export function registerDynamicHeight(host: Element, handle: DynamicHeightHandle): () => void {
  registry.set(host, handle);
  return () => {
    if (registry.get(host) === handle) registry.delete(host);
  };
}

/** The `[dynamicHeight]` viewport that contains `node`, if any. */
export function findDynamicHeight(node: Node | null | undefined): DynamicHeightHandle | null {
  // nodeType instead of `instanceof Element`: no global Element on the server.
  const el = node?.nodeType === 1 ? (node as Element) : (node?.parentElement ?? null);
  const host = el?.closest('cdk-virtual-scroll-viewport');
  return (host && registry.get(host)) ?? null;
}
