import { Subject } from 'rxjs';
import {
  LoadMoreController,
  LoadMoreOptions,
  MAX_RETRY_DELAY_MS,
  RETRY_DELAY_MS,
  SETTLE_GRACE_MS,
} from './load-more';

describe('LoadMoreController', () => {
  let now = 0;
  let states: boolean[];
  let controller: LoadMoreController;
  let requestCheck: ReturnType<typeof vi.fn<() => void>>;
  let errors: unknown[];
  const options = (loadMore: LoadMoreOptions['loadMore'], hasMore = true): LoadMoreOptions => ({
    loadMore,
    threshold: 10,
    hasMore,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    states = [];
    errors = [];
    requestCheck = vi.fn<() => void>();
    controller = new LoadMoreController(
      (loading) => states.push(loading),
      () => now,
      { requestCheck, onError: (e) => errors.push(e) },
    );
  });
  afterEach(() => vi.useRealTimers());

  it('loads once the range comes within the threshold of the end', () => {
    const fn = vi.fn(() => new Promise<void>(() => {}));
    controller.check(80, 100, options(fn));
    expect(fn).not.toHaveBeenCalled();
    controller.check(90, 100, options(fn));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(controller.loading).toBe(true);
    // Only one load at a time.
    controller.check(100, 100, options(fn));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('loads an empty list right away and never without hasMore or callback', () => {
    const fn = vi.fn();
    controller.check(0, 0, options(fn, false));
    controller.check(0, 0, options(null));
    expect(fn).not.toHaveBeenCalled();
    controller.check(0, 0, options(fn));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('ends when the data length changes after a load without return value', () => {
    controller.check(95, 100, options(() => undefined));
    expect(controller.loading).toBe(true);
    controller.check(95, 200, options(() => undefined));
    expect(controller.loading).toBe(false);
    expect(states).toEqual([true, false]);
  });

  it('keeps a pending load running when the length changes meanwhile (no second load)', async () => {
    let resolve!: () => void;
    const fn = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    controller.check(95, 100, options(fn));
    controller.check(0, 0, options(fn)); // e.g. the data was reset
    controller.check(0, 0, options(fn));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(controller.loading).toBe(true);
    resolve();
    await Promise.resolve();
    controller.check(95, 200, options(fn)); // settled and the length changed: done
    expect(controller.loading).toBe(false);
  });

  it('treats a threshold that is not a number as 0', () => {
    const fn = vi.fn(() => new Promise<void>(() => {}));
    controller.check(50, 100, { loadMore: fn, threshold: NaN, hasMore: true });
    expect(fn).not.toHaveBeenCalled();
    controller.check(100, 100, { loadMore: fn, threshold: NaN, hasMore: true });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('ends shortly after a promise settled without new data', async () => {
    let resolve!: () => void;
    controller.check(95, 100, options(() => new Promise<void>((r) => (resolve = r))));
    resolve();
    await Promise.resolve();
    expect(controller.loading).toBe(true);
    vi.advanceTimersByTime(SETTLE_GRACE_MS);
    expect(controller.loading).toBe(false);
  });

  it('ends when an observable completes', () => {
    const subject = new Subject<void>();
    controller.check(95, 100, options(() => subject));
    subject.next();
    expect(controller.loading).toBe(true);
    subject.complete();
    vi.advanceTimersByTime(SETTLE_GRACE_MS);
    expect(controller.loading).toBe(false);
  });

  it('pauses after a failed load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fn = vi.fn(() => Promise.reject(new Error('offline')));
    controller.check(95, 100, options(fn));
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.loading).toBe(false);
    controller.check(95, 100, options(fn));
    expect(fn).toHaveBeenCalledTimes(1);
    now += RETRY_DELAY_MS;
    controller.check(95, 100, options(fn));
    expect(fn).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('asks for a new check after a failure, with growing pauses, and reports the error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('offline');
    controller.check(0, 0, options(() => Promise.reject(failure)));
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toEqual([failure]);
    vi.advanceTimersByTime(RETRY_DELAY_MS - 1);
    expect(requestCheck).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(requestCheck).toHaveBeenCalledTimes(1);

    // Second failure in a row: twice the pause.
    now += RETRY_DELAY_MS;
    controller.check(0, 0, options(() => Promise.reject(failure)));
    await Promise.resolve();
    await Promise.resolve();
    vi.advanceTimersByTime(RETRY_DELAY_MS);
    expect(requestCheck).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(RETRY_DELAY_MS);
    expect(requestCheck).toHaveBeenCalledTimes(2);

    // Success clears the error.
    now += 2 * RETRY_DELAY_MS;
    controller.check(0, 0, options(() => Promise.resolve()));
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toEqual([failure, failure, null]);
    expect(MAX_RETRY_DELAY_MS).toBeGreaterThan(RETRY_DELAY_MS);
    error.mockRestore();
  });

  it('retry() ends the pause after a failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fn = vi.fn(() => Promise.reject(new Error('offline')));
    controller.check(95, 100, options(fn));
    await Promise.resolve();
    await Promise.resolve();
    controller.retry();
    controller.check(95, 100, options(fn));
    expect(fn).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('replaceLoader drops a load of another function only', () => {
    const first = vi.fn(() => new Promise<void>(() => {}));
    const second = vi.fn(() => new Promise<void>(() => {}));
    controller.check(95, 100, options(first));
    controller.replaceLoader(first);
    expect(controller.loading).toBe(true);
    controller.replaceLoader(second);
    expect(controller.loading).toBe(false);
    controller.check(95, 100, options(second));
    controller.replaceLoader(second);
    expect(controller.loading).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('ignores the result of a load after reset', async () => {
    let resolve!: () => void;
    controller.check(95, 100, options(() => new Promise<void>((r) => (resolve = r))));
    controller.reset();
    expect(controller.loading).toBe(false);
    resolve();
    await Promise.resolve();
    vi.advanceTimersByTime(SETTLE_GRACE_MS);
    expect(states).toEqual([true, false]);
  });
});
