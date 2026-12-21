import { CdkVirtualForOf, VIRTUAL_SCROLL_STRATEGY } from '@angular/cdk/scrolling';
import { ChangeDetectorRef, DestroyRef, Directive, ViewContainerRef, inject } from '@angular/core';
import { DynamicHeightVirtualScrollStrategy } from './dynamic-height-strategy';

/**
 * Attaches itself to every `*cdkVirtualFor` in the importing template (same selector) and
 * hands its `ViewContainerRef` to the dynamic height strategy of the surrounding viewport.
 * The rows are measured from those views, so they need no markup and can come from
 * `ngTemplateOutlet` or `ngComponentOutlet`. It also tells the strategy about new data, so a
 * sorted list can drop its measured heights (see `expectReorder`).
 *
 * Inside viewports with a different strategy (e.g. `itemSize`) it does nothing.
 */
@Directive({
  selector: '[cdkVirtualFor][cdkVirtualForOf]',
})
export class VirtualForObserver {
  constructor() {
    const strategy = inject(VIRTUAL_SCROLL_STRATEGY, { optional: true });
    if (!(strategy instanceof DynamicHeightVirtualScrollStrategy)) {
      return;
    }
    const views = inject(ViewContainerRef);
    strategy.registerViews(views, inject(ChangeDetectorRef));
    const forOf = inject(CdkVirtualForOf, { optional: true, self: true });
    const subscription = forOf?.dataStream.subscribe((data) => strategy.dataChanged(data));
    inject(DestroyRef).onDestroy(() => {
      subscription?.unsubscribe();
      strategy.unregisterViews(views);
    });
  }
}
