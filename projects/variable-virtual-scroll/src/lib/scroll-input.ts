import type { ScrollInputMode } from './scroll-mapper';

/** After wheel, touch or key input, scroll events count as relative for this long (ms). */
const RELATIVE_INPUT_MS = 400;

/**
 * Tracks which input moves the scroll container, so that `ScrollMapper` can tell wheel, touch
 * and keyboard scrolling (relative, 1:1) from scrollbar drags (absolute, proportional), and
 * so that idle work waits until the user has stopped scrolling.
 *
 * All listeners are passive and only record timestamps and flags.
 */
export class ScrollInputTracker {
  /** The pointer went down on the scrollbar and is not released yet. */
  private dragging = false;
  /** Until this time (`performance.now()`), scroll events count as relative input. */
  private relativeUntil = 0;
  /** Time of the last scroll event. */
  private lastScrollTime = 0;
  private teardown: (() => void)[] = [];

  /** @param quietMs time without input after which the user counts as idle */
  constructor(private readonly quietMs: number) {}

  /**
   * Starts listening on the scroll container. `onRelease` runs when a scrollbar drag ends.
   */
  connect(el: HTMLElement, onRelease: () => void): void {
    this.disconnect();
    const markRelative = () => (this.relativeUntil = performance.now() + RELATIVE_INPUT_MS);
    const pointerDown = (e: PointerEvent) => {
      // A pointer on the scroll container itself, beyond its client area, is on a scrollbar.
      if (e.target === el && (e.offsetX > el.clientWidth || e.offsetY > el.clientHeight)) {
        this.dragging = true;
      }
    };
    const pointerUp = () => {
      if (this.dragging) {
        this.dragging = false;
        onRelease();
      }
    };
    const opts: AddEventListenerOptions = { passive: true };
    const win = el.ownerDocument.defaultView;
    const listeners: [EventTarget, string, EventListener][] = [
      [el, 'wheel', markRelative],
      [el, 'touchstart', markRelative],
      [el, 'touchmove', markRelative],
      [el, 'keydown', markRelative],
      [el, 'pointerdown', pointerDown as EventListener],
    ];
    if (win) {
      // A pointerup outside the window can get lost: losing the focus ends a drag as well.
      listeners.push([win, 'pointerup', pointerUp], [win, 'pointercancel', pointerUp], [win, 'blur', pointerUp]);
    }
    for (const [target, type, fn] of listeners) {
      target.addEventListener(type, fn, opts);
      this.teardown.push(() => target.removeEventListener(type, fn, opts));
    }
  }

  disconnect(): void {
    for (const fn of this.teardown) {
      fn();
    }
    this.teardown = [];
  }

  /** Whether the scrollbar is being dragged right now. */
  get isDragging(): boolean {
    return this.dragging;
  }

  /** Records a scroll event at `now` and returns how to map it. */
  onScroll(now: number): ScrollInputMode {
    const mode: ScrollInputMode = this.dragging
      ? 'absolute'
      : now < this.relativeUntil
        ? 'relative'
        : 'auto';
    if (mode === 'relative') {
      // Momentum and smooth wheel scrolling keep sending events after the last input.
      this.relativeUntil = Math.max(this.relativeUntil, now + this.quietMs);
    }
    this.lastScrollTime = now;
    return mode;
  }

  /**
   * Whether the user is still scrolling. Recent input counts as well, not only scroll events:
   * Firefox applies a wheel step some time after the wheel event (longer with smooth
   * scrolling). Writing `scrollTop` in that window overrides the pending scroll, so the step is
   * lost or the content jumps by it.
   */
  isBusy(now: number): boolean {
    return this.dragging || now - this.lastScrollTime < this.quietMs || now < this.relativeUntil;
  }
}
