import { DynamicHeightVirtualScrollStrategy, isAppend } from './dynamic-height-strategy';

describe('isAppend', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  const c = { id: 'c' };

  it('is true when rows are added at the end and the rendered rows are the same objects', () => {
    expect(isAppend([a, b], [a, b, c], { start: 0, end: 2 })).toBe(true);
  });

  it('is false for the same length or when a rendered row changed', () => {
    expect(isAppend([a, b], [b, a], { start: 0, end: 2 })).toBe(false);
    expect(isAppend([a, b], [b, a, c], { start: 0, end: 2 })).toBe(false);
    expect(isAppend([a, b], [a], { start: 0, end: 1 })).toBe(false);
  });

  it('compares only the rendered range and works with array-likes', () => {
    const lazy = (rows: object[]) => ({ length: rows.length, slice: (s: number, e: number) => rows.slice(s, e) });
    expect(isAppend(lazy([a, b]), lazy([c, b, a]), { start: 1, end: 2 })).toBe(true);
    expect(isAppend(null, [a], { start: 0, end: 0 })).toBe(false);
  });
});

describe('DynamicHeightVirtualScrollStrategy reorder', () => {
  let strategy: DynamicHeightVirtualScrollStrategy;
  let applied: ReturnType<typeof vi.fn<() => void>>;
  const rows = [{ id: 1 }, { id: 2 }];

  beforeEach(() => {
    vi.useFakeTimers();
    strategy = new DynamicHeightVirtualScrollStrategy();
    applied = vi.fn<() => void>();
    (strategy as unknown as { applyReorder: () => void }).applyReorder = applied;
    strategy.dataChanged(rows);
    vi.runAllTimers(); // the initial data is old news
  });
  afterEach(() => vi.useRealTimers());

  it('applies with the next data after expectReorder', () => {
    strategy.expectReorder();
    expect(applied).not.toHaveBeenCalled();
    strategy.dataChanged([...rows].reverse());
    expect(applied).toHaveBeenCalledTimes(1);
    strategy.dataChanged([...rows]);
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('applies to data that arrived just before expectReorder (same task)', () => {
    strategy.dataChanged([...rows].reverse());
    strategy.expectReorder();
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('does not apply data from an earlier task', () => {
    strategy.dataChanged([...rows].reverse());
    vi.runAllTimers();
    strategy.expectReorder();
    expect(applied).not.toHaveBeenCalled();
  });

  it('ignores a second expectReorder for the same data', () => {
    strategy.expectReorder();
    strategy.dataChanged([...rows].reverse());
    strategy.expectReorder();
    vi.runAllTimers();
    strategy.dataChanged([...rows]);
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('is not consumed by appended rows', () => {
    strategy.expectReorder();
    strategy.dataChanged([...rows, { id: 3 }]);
    expect(applied).not.toHaveBeenCalled();
  });

  it('expires when no reordered data arrives', () => {
    strategy.expectReorder();
    vi.advanceTimersByTime(10_000);
    strategy.dataChanged([...rows].reverse());
    expect(applied).not.toHaveBeenCalled();
  });

  it('invalidateHeights works before attach', () => {
    expect(() => strategy.invalidateHeights()).not.toThrow();
  });
});
