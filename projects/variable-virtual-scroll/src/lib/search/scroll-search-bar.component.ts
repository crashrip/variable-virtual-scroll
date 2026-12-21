import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  model,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DYNAMIC_HEIGHT_LABELS } from '../labels';
import type { SearchController } from './search-controller';

/** When Ctrl/Cmd+F opens the search bar instead of the browser's find. */
export type FindShortcut = 'viewport' | 'global' | 'off';

/**
 * Search bar: input, "3 of 57", previous / next, close. Works with any `SearchController`:
 * a `[scrollSearch]` viewport or an element with `[searchHighlight]`. Each bar belongs to the
 * search it is given, so several tables can each have their own bar.
 *
 * ```html
 * <scroll-search-bar [search]="search" [(open)]="searchOpen" />
 * <cdk-virtual-scroll-viewport dynamicHeight scrollSearch #search="scrollSearch">…
 * ```
 *
 * Keys: Enter / Shift+Enter (also F3 / Shift+F3) = next / previous, Escape = close. With
 * `findShortcut` (default `'viewport'`), Ctrl/Cmd+F opens and focuses it when the last click
 * or focus was in the searched element or the bar; `'global'` takes over Ctrl/Cmd+F on the whole page.
 * Styles: `.dh-search-bar` in `dynamic-height.css`, colors via `--dh-*` variables.
 */
@Component({
  selector: 'scroll-search-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // data-search-ignore: a bar placed inside the searched element does not find its own text.
  host: { class: 'dh-search-bar-host', 'data-search-ignore': '' },
  template: `
    @if (open()) {
      <div class="dh-search-bar" role="search">
        <input
          #input
          class="dh-search-input"
          type="search"
          autocomplete="off"
          spellcheck="false"
          [value]="search().query()"
          [attr.placeholder]="labels.searchPlaceholder"
          [attr.aria-label]="labels.searchPlaceholder"
          (input)="search().query.set($any($event.target).value)"
          (keydown)="onKeydown($event)"
        />
        <span class="dh-search-count" aria-hidden="true">{{ countText() }}</span>
        <button
          type="button"
          class="dh-search-button dh-search-previous"
          [disabled]="!search().total()"
          [attr.aria-label]="labels.searchPrevious"
          [attr.title]="labels.searchPrevious"
          (click)="search().previous()"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 10l4.5-4.5 4.5 4.5" /></svg>
        </button>
        <button
          type="button"
          class="dh-search-button dh-search-next"
          [disabled]="!search().total()"
          [attr.aria-label]="labels.searchNext"
          [attr.title]="labels.searchNext"
          (click)="search().next()"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6l4.5 4.5 4.5-4.5" /></svg>
        </button>
        <button
          type="button"
          class="dh-search-button dh-search-close"
          [attr.aria-label]="labels.searchClose"
          [attr.title]="labels.searchClose"
          (click)="close()"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
    }
    <!-- Always present, so the first announcement is not lost; see liveText. -->
    <span class="dh-visually-hidden" aria-live="polite" aria-atomic="true">{{ liveText() }}</span>
  `,
})
export class ScrollSearchBar {
  /**
   * The search this bar controls: `#search="scrollSearch"` on a viewport or
   * `#search="searchHighlight"` on any element.
   */
  readonly search = input.required<SearchController>();
  /** Whether the bar is shown. Ctrl/Cmd+F opens it, Escape and the close button close it. */
  readonly open = model(false);
  /** When Ctrl/Cmd+F opens the bar (see the class description). */
  readonly findShortcut = input<FindShortcut>('viewport');

  protected readonly labels = inject(DYNAMIC_HEIGHT_LABELS);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');
  /** Whether the last pointer press or focus was inside the searched element or the bar. */
  private interactedInside = false;
  /** Element that had the focus before Ctrl+F, focused again on close. */
  private returnFocus: HTMLElement | null = null;
  private focusOnOpen = false;

  protected readonly countText = computed(() => {
    const search = this.search();
    if (!search.query().trim()) return '';
    const total = search.total();
    if (total) return this.labels.searchCount(search.position(), total);
    return search.pending() ? this.labels.searchPending : this.labels.searchNoMatches;
  });

  /**
   * What screen readers hear: the counter after a jump or a new query, but not every time the
   * total is corrected from the DOM while scrolling.
   */
  protected readonly liveText = signal('');

  constructor() {
    effect(() => {
      const search = this.search();
      search.position();
      search.query();
      search.pending();
      const open = this.open();
      untracked(() => this.liveText.set(open ? this.countText() : ''));
    });

    const doc = this.host.ownerDocument;
    const track = (e: Event) => {
      const target = e.target as Node | null;
      this.interactedInside =
        !!target && (this.host.contains(target) || this.search().host.contains(target));
    };
    const onKey = (e: KeyboardEvent) => this.onDocumentKeydown(e);
    doc.addEventListener('pointerdown', track, true);
    doc.addEventListener('focusin', track, true);
    doc.addEventListener('keydown', onKey, true);
    inject(DestroyRef).onDestroy(() => {
      doc.removeEventListener('pointerdown', track, true);
      doc.removeEventListener('focusin', track, true);
      doc.removeEventListener('keydown', onKey, true);
    });

    // Opening and closing, also through `[(open)]` from outside: on open, remember where the
    // focus was and focus the input; on close, clear the search and give the focus back.
    let wasOpen: boolean | null = null;
    effect(() => {
      const open = this.open();
      untracked(() => {
        if (wasOpen === null) {
          wasOpen = open; // initial state: do not steal the focus on page load
          return;
        }
        if (open === wasOpen) return;
        wasOpen = open;
        if (open) {
          this.rememberFocus();
          this.focusOnOpen = true;
        } else {
          this.search().clear();
          this.restoreFocus();
        }
      });
    });

    // Focus the input once it is rendered after opening.
    effect(() => {
      const input = this.input()?.nativeElement;
      if (input && untracked(() => this.focusOnOpen)) {
        this.focusOnOpen = false;
        input.focus();
        input.select();
      }
    });
  }

  /** Opens the bar and focuses the input. */
  focus(): void {
    this.rememberFocus();
    const input = this.input()?.nativeElement;
    if (this.open() && input) {
      input.focus();
      input.select();
      return;
    }
    this.focusOnOpen = true;
    this.open.set(true);
  }

  /** Closes the bar and clears the search (removes the highlights). */
  close(): void {
    this.open.set(false);
    this.search().clear();
    this.restoreFocus();
  }

  private rememberFocus(): void {
    const active = this.host.ownerDocument.activeElement as HTMLElement | null;
    if (active && active !== this.host.ownerDocument.body && !this.host.contains(active)) {
      this.returnFocus = active;
    }
  }

  /**
   * Gives the focus back after closing, but only if it was in the bar (or got lost with it).
   * Falls back to the searched element when the element that had the focus is gone.
   */
  private restoreFocus(): void {
    const doc = this.host.ownerDocument;
    const active = doc.activeElement;
    const target = this.returnFocus;
    this.returnFocus = null;
    if (active && active !== doc.body && !this.host.contains(active)) return;
    if (target?.isConnected) {
      target.focus({ preventScroll: true });
      return;
    }
    const searched = this.search().host;
    if (!searched.hasAttribute('tabindex')) searched.setAttribute('tabindex', '-1');
    searched.focus({ preventScroll: true });
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (e.isComposing) return; // Enter confirms an IME composition
    if (e.key === 'Enter' || e.key === 'F3') {
      e.preventDefault();
      if (e.shiftKey) this.search().previous();
      else this.search().next();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  }

  private onDocumentKeydown(e: KeyboardEvent): void {
    const isFind = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'f' || e.code === 'KeyF');
    if (isFind) {
      const mode = this.findShortcut();
      if (mode === 'off' || (mode === 'viewport' && !this.interactedInside)) return;
      e.preventDefault();
      this.focus();
      return;
    }
    // F3 outside the input, while the bar is open and was used last.
    if (e.key === 'F3' && this.open() && this.interactedInside && e.target !== this.input()?.nativeElement) {
      e.preventDefault();
      if (e.shiftKey) this.search().previous();
      else this.search().next();
    }
  }
}
