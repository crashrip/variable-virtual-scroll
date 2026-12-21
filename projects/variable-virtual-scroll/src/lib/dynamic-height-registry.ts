import type { Signal } from '@angular/core';

/** What other parts of the library (columns, loading row) need from a `[dynamicHeight]` viewport. */
export interface DynamicHeightHandle {
  /** Whether the loading row (`*loadingRow`) should be shown. */
  readonly loadingRowVisible: Signal<boolean>;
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
