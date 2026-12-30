import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  InjectionToken,
  OnInit,
  TemplateRef,
  computed,
  contentChildren,
  inject,
  input,
  numberAttribute,
  signal,
} from '@angular/core';
import { findColumns } from './columns/columns.directive';
import { DynamicHeightHandle, ListStatus, findDynamicHeight } from './dynamic-height-registry';
import { DynamicHeightDirective } from './dynamic-height.directive';
import { DEFAULT_STATUS_TEXTS, DYNAMIC_HEIGHT_LABELS, StatusTexts } from './labels';

/** How `[statusRow]` shows that data is loading, next to the text. */
export type LoadingIndicator = 'spinner' | 'bar' | 'none';

/**
 * Default for `[indicator]` of all status rows:
 * `{ provide: LOADING_INDICATOR, useValue: 'bar' }`.
 */
export const LOADING_INDICATOR = new InjectionToken<LoadingIndicator>('LOADING_INDICATOR', {
  providedIn: 'root',
  factory: () => 'spinner',
});

/** What a `statusTemplate` gets. */
export interface StatusTemplateContext {
  /** The text for the status, from `texts` or `provideDynamicHeightLabels`. */
  $implicit: string;
  /** Second line, empty if there is none. */
  hint: string;
  /** Whether the list has no rows at all; otherwise the status is below the last row. */
  empty: boolean;
  /** The error, for the status `error`. */
  error: unknown;
  /** Tries again, `null` if there is nothing to call. */
  retry: (() => void) | null;
}

/** Own content for one status inside `[statusRow]`: `<ng-template statusTemplate="empty" let-text>`. */
@Directive({ selector: 'ng-template[statusTemplate]' })
export class StatusTemplateDirective {
  readonly status = input.required<ListStatus>({ alias: 'statusTemplate' });
  /** @internal */
  readonly template = inject<TemplateRef<StatusTemplateContext>>(TemplateRef);

  static ngTemplateContextGuard(_dir: StatusTemplateDirective, ctx: unknown): ctx is StatusTemplateContext {
    return true;
  }
}

/**
 * Shows that the list is loading, has no data or could not be loaded: over the free space of an
 * empty list, or as a row below the last one. Put it right after `*cdkVirtualFor`, in the same
 * container, on a `<tr>` in tables and on a `<div>` or `<li>` in lists:
 *
 * ```html
 * <tbody>
 *   <tr *cdkVirtualFor="let row of rows">…</tr>
 *   <tr statusRow [texts]="{ empty: 'No customers' }"></tr>
 * </tbody>
 * ```
 *
 * The status comes from the viewport: `loadMore` / `hasMore`, `dataLoading` and `dataError`.
 */
@Component({
  selector: '[statusRow]',
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'dh-status-row',
    '[class.dh-status-empty]': 'empty()',
    '[style.display]': 'status() ? null : "none"',
    '[attr.data-status]': 'status()',
  },
  template: `
    @if (isTableRow) {
      <td class="dh-status-cell" [attr.colspan]="span()"><ng-container [ngTemplateOutlet]="content" /></td>
    } @else {
      <ng-container [ngTemplateOutlet]="content" />
    }
    <ng-template #content>
      <div class="dh-status" [attr.role]="status() === 'error' ? 'alert' : 'status'">
        @if (status(); as s) {
          @if (custom(); as template) {
            <ng-container [ngTemplateOutlet]="template" [ngTemplateOutletContext]="context()" />
          } @else {
            <div class="dh-status-text">
              @if (s === 'loading' && indicatorType() === 'spinner') {
                <span class="dh-spinner" aria-hidden="true"></span>
              }
              {{ context().$implicit }}
            </div>
            @if (s === 'loading' && indicatorType() === 'bar') {
              @if (percent(); as p) {
                <div
                  class="dh-progress"
                  role="progressbar"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  [attr.aria-valuenow]="p.value"
                  [attr.aria-label]="context().$implicit"
                >
                  <div class="dh-progress-value" [style.width.%]="p.value"></div>
                </div>
              } @else {
                <div class="dh-progress dh-progress-indeterminate" aria-hidden="true">
                  <div class="dh-progress-value"></div>
                </div>
              }
            }
            @if (context().hint; as hint) {
              <div class="dh-status-hint">{{ hint }}</div>
            }
            @if (context().retry; as retry) {
              <button type="button" class="dh-status-retry" (click)="retry()">{{ allTexts().retry }}</button>
            }
          }
        }
      </div>
    </ng-template>
  `,
})
export class StatusRowComponent implements OnInit {
  /** Texts for this list; the ones not given come from `provideDynamicHeightLabels`. */
  readonly texts = input<Partial<StatusTexts>>({});
  /**
   * Called by the "try again" button after an error from `dataError`. Errors of `loadMore` are
   * retried without it. Called without `this`: use an arrow function.
   */
  readonly retry = input<(() => void) | null>(null);
  /** Spinner, progress bar or only the text while loading. Default: `LOADING_INDICATOR` (`spinner`). */
  readonly indicator = input<LoadingIndicator | null | undefined>(undefined);
  /** Progress of the bar in percent (0–100). `null`: unknown, the bar just moves. */
  readonly progress = input<number | null | undefined>(null);
  /** Cells the row spans in a table. Default: the shown columns or the cells of the header. */
  readonly colspan = input(undefined, {
    transform: (v: unknown) => (v == null || v === '' ? undefined : numberAttribute(v)),
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly labels = inject(DYNAMIC_HEIGHT_LABELS);
  private readonly defaultIndicator = inject(LOADING_INDICATOR);
  private readonly templates = contentChildren(StatusTemplateDirective);
  private readonly viewport = signal<DynamicHeightHandle | null>(
    inject(DynamicHeightDirective, { optional: true }),
  );

  protected readonly isTableRow = this.host.nodeName.toLowerCase() === 'tr';
  protected readonly status = computed(() => this.viewport()?.status() ?? null);
  protected readonly empty = computed(() => this.viewport()?.empty() ?? false);
  protected readonly allTexts = computed<StatusTexts>(() => ({
    ...DEFAULT_STATUS_TEXTS,
    ...this.labels.status,
    ...this.texts(),
  }));
  protected readonly indicatorType = computed(() => this.indicator() ?? this.defaultIndicator);
  /** An object, so that 0 % counts as known in the template. */
  protected readonly percent = computed(() => {
    const value = this.progress();
    return value == null || !Number.isFinite(value) ? null : { value: Math.min(100, Math.max(0, value)) };
  });
  protected readonly custom = computed(
    () => this.templates().find((t) => t.status() === this.status())?.template ?? null,
  );
  protected readonly context = computed<StatusTemplateContext>(() => {
    const texts = this.allTexts();
    const status = this.status();
    const empty = this.empty();
    const error = status === 'error' ? this.viewport()!.error() : null;
    const resolve = (text: StatusTexts['error']) => (typeof text === 'function' ? text(error) : text);
    const [text, hint] =
      status === 'error'
        ? [resolve(texts.error), resolve(texts.errorHint)]
        : status === 'empty'
          ? [texts.empty, texts.emptyHint]
          : [empty ? texts.loading : texts.loadingMore, ''];
    return { $implicit: text, hint, empty, error, retry: status === 'error' ? this.retryFn() : null };
  });
  /** The columns can change while the row is shown; without `[columns]`, the header is read per status. */
  protected readonly span = computed(() => {
    const own = this.colspan();
    if (own) return own;
    this.status();
    const columns = findColumns(this.host)?.visibleColumns().length;
    if (columns) return columns;
    const header = this.host.closest?.('table')?.tHead?.rows[0];
    return Array.from(header?.cells ?? []).reduce((sum, cell) => sum + cell.colSpan, 0) || null;
  });

  ngOnInit(): void {
    if (!this.viewport()) {
      // Declared in another template (ngTemplateOutlet): find the viewport through the DOM.
      queueMicrotask(() => this.viewport.set(findDynamicHeight(this.host)));
    }
  }

  private retryFn(): (() => void) | null {
    const viewport = this.viewport()!;
    if (viewport.loadError() != null) return () => viewport.retryLoad();
    const retry = this.retry();
    return retry && (() => retry());
  }
}
