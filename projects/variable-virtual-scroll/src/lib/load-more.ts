/** Something with `subscribe`, e.g. an RxJS Observable (an HTTP request). */
interface SubscribableLike {
  subscribe(observer: {
    next?: (value: unknown) => void;
    error?: (error: unknown) => void;
    complete?: () => void;
  }): { unsubscribe(): void };
}

/**
 * Loads the next part of the data. Return a Promise or an Observable: loading counts as running
 * until it settles (Promise) or completes or fails (Observable), and then until the data length
 * changes (at most `SETTLE_GRACE_MS` longer). Without a return value, loading ends once the data
 * length changes. Called without `this`: use an arrow function or a bound method.
 */
export type LoadMoreFn = () => PromiseLike<unknown> | SubscribableLike | void | null | undefined;

export interface LoadMoreOptions {
  loadMore: LoadMoreFn | null;
  /** Load once the rendered range reaches this many items before the end. */
  threshold: number;
  /** `false` once all data is there. */
  hasMore: boolean;
}

/**
 * If the data length did not change after loading settled, loading still counts as running for
 * this long (ms): the new data usually reaches `cdkVirtualFor` in the next change detection,
 * and a range check in between would request the same part again.
 */
export const SETTLE_GRACE_MS = 100;
/** After a failed load, the next attempt waits this long (ms); doubled per further failure. */
export const RETRY_DELAY_MS = 1000;
/** Longest wait between two attempts after repeated failures (ms). */
export const MAX_RETRY_DELAY_MS = 30_000;

export interface LoadMoreHooks {
  /**
   * Asks for a new range check (which calls `check`), e.g. when the pause after a failure is
   * over: without scrolling, nothing else would try again.
   */
  requestCheck?: () => void;
  /** The last error, or `null` once a load succeeds. */
  onError?: (error: unknown) => void;
}

/**
 * Decides when to call `loadMore` (see `DynamicHeightDirective.loadMore`): when the rendered
 * range comes within `threshold` items of the end, at most one load at a time, never while
 * `hasMore` is `false`, and with a pause after a failed load.
 */
export class LoadMoreController {
  private running = false;
  /** The function of the running load. */
  private runningFn: LoadMoreFn | null = null;
  private lengthAtStart = -1;
  private settled = false;
  private retryAt = 0;
  private failures = 0;
  /** An error was reported and no load has succeeded since (also after `retry()`). */
  private failed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private subscription: { unsubscribe(): void } | null = null;
  /** Incremented per load, so callbacks of an older load are ignored. */
  private generation = 0;

  constructor(
    private readonly onLoadingChange: (loading: boolean) => void,
    private readonly now: () => number = () => Date.now(),
    private readonly hooks: LoadMoreHooks = {},
  ) {}

  get loading(): boolean {
    return this.running;
  }

  /** Called after every range check. */
  check(rangeEnd: number, length: number, options: LoadMoreOptions): void {
    if (this.running) {
      // A load that is still pending keeps running even if the length changes in between (e.g.
      // other data arrived): ending it here would start a second load of the same part.
      if (this.settled && length !== this.lengthAtStart) {
        this.finish();
      }
      return;
    }
    const { loadMore, threshold, hasMore } = options;
    if (!loadMore || !hasMore || this.now() < this.retryAt) {
      return;
    }
    const items = Number.isFinite(threshold) ? Math.max(0, threshold) : 0;
    if (rangeEnd < length - items) {
      return;
    }
    this.start(loadMore, length);
  }

  /**
   * Ends the pause after failed loads, so the next check loads right away (e.g. a "retry"
   * button).
   */
  retry(): void {
    this.retryAt = 0;
    this.failures = 0;
    this.clearRetry();
  }

  /**
   * The app passes a new `loadMore` (e.g. after a filter change): a load of an older function
   * is dropped. A load that already runs with `fn` stays.
   */
  replaceLoader(fn: LoadMoreFn | null): void {
    if (this.running && this.runningFn !== fn) {
      this.reset();
    }
  }

  /** Stops waiting for a running load (e.g. on destroy); its result is ignored. */
  reset(): void {
    this.generation++;
    this.retryAt = 0;
    this.failures = 0;
    this.clearRetry();
    this.subscription?.unsubscribe();
    this.subscription = null;
    this.clearGrace();
    if (this.running) {
      this.running = false;
      this.onLoadingChange(false);
    }
  }

  private start(loadMore: LoadMoreFn, length: number): void {
    const generation = ++this.generation;
    this.running = true;
    this.runningFn = loadMore;
    this.settled = false;
    this.lengthAtStart = length;
    this.onLoadingChange(true);
    const settle = (failed: boolean, error?: unknown) => {
      if (generation !== this.generation || this.settled) {
        return;
      }
      this.settled = true;
      if (failed) {
        this.reportError(error);
        const delay = Math.min(MAX_RETRY_DELAY_MS, RETRY_DELAY_MS * 2 ** this.failures);
        this.failures++;
        this.retryAt = this.now() + delay;
        this.finish();
        this.clearRetry();
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.hooks.requestCheck?.();
        }, delay);
        return;
      }
      this.failures = 0;
      if (this.failed) {
        this.failed = false;
        this.hooks.onError?.(null);
      }
      this.clearGrace();
      this.graceTimer = setTimeout(() => {
        if (generation === this.generation) {
          this.finish();
        }
      }, SETTLE_GRACE_MS);
    };
    let result: ReturnType<LoadMoreFn>;
    try {
      result = loadMore();
    } catch (error) {
      settle(true, error);
      return;
    }
    if (isPromiseLike(result)) {
      result.then(
        () => settle(false),
        (error: unknown) => {
          settle(true, error);
        },
      );
    } else if (isSubscribable(result)) {
      this.subscription = result.subscribe({
        error: (error) => {
          settle(true, error);
        },
        complete: () => settle(false),
      });
    } else {
      settle(false);
    }
  }

  private finish(): void {
    this.generation++;
    this.clearGrace();
    this.subscription?.unsubscribe();
    this.subscription = null;
    if (this.running) {
      this.running = false;
      this.onLoadingChange(false);
    }
  }

  private reportError(error: unknown): void {
    console.error('dynamicHeight: loadMore failed', error);
    this.failed = true;
    this.hooks.onError?.(error);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearGrace(): void {
    if (this.graceTimer !== null) {
      clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return !!value && typeof (value as PromiseLike<unknown>).then === 'function';
}

function isSubscribable(value: unknown): value is SubscribableLike {
  return !!value && typeof (value as SubscribableLike).subscribe === 'function';
}
