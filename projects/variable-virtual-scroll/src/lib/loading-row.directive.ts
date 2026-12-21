import {
  Directive,
  EmbeddedViewRef,
  OnInit,
  TemplateRef,
  ViewContainerRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { DynamicHeightHandle, findDynamicHeight } from './dynamic-height-registry';
import { DynamicHeightDirective } from './dynamic-height.directive';

/**
 * A row (or list item) that is shown at the end of the list while `loadMore` of the
 * surrounding `[dynamicHeight]` viewport takes longer than `loadingIndicatorDelay`. Put it
 * right after `*cdkVirtualFor`, in the same container:
 *
 * ```html
 * <tbody>
 *   <tr *cdkVirtualFor="let row of rows">…</tr>
 *   <tr *loadingRow><td colspan="5">Loading …</td></tr>
 * </tbody>
 * ```
 *
 * It only renders while the end of the list is rendered, so it never shows up in the middle.
 * Its height counts into the scroll height like any content after the rows.
 */
@Directive({
  selector: 'ng-template[loadingRow]',
})
export class LoadingRowDirective implements OnInit {
  private readonly template = inject(TemplateRef);
  private readonly container = inject(ViewContainerRef);
  private readonly viewport = signal<DynamicHeightHandle | null>(
    inject(DynamicHeightDirective, { optional: true }),
  );
  private view: EmbeddedViewRef<unknown> | null = null;

  constructor() {
    effect(() => {
      const visible = this.viewport()?.loadingRowVisible() ?? false;
      untracked(() => this.render(visible));
    });
  }

  ngOnInit(): void {
    if (!this.viewport()) {
      // Declared in another template (ngTemplateOutlet): find the viewport through the DOM once
      // the anchor is attached.
      queueMicrotask(() => {
        this.viewport.set(findDynamicHeight(this.container.element.nativeElement as Node));
      });
    }
  }

  private render(visible: boolean): void {
    if (visible && !this.view) {
      this.view = this.container.createEmbeddedView(this.template);
      this.view.detectChanges();
    } else if (!visible && this.view) {
      this.container.clear();
      this.view = null;
    }
  }
}
