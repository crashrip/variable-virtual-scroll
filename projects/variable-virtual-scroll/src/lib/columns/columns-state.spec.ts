import {
  MIN_COLUMN_WIDTH,
  clampWidth,
  fillLastColumn,
  insertionToIndex,
  nextSort,
  sameSort,
  moveItem,
  parseLayout,
  pruneWidths,
  resolveOrder,
  serializeLayout,
} from './columns-state';

describe('columns-state', () => {
  describe('resolveOrder', () => {
    it('keeps the preferred order of known keys and appends new ones', () => {
      expect(resolveOrder(['c', 'a'], ['a', 'b', 'c', 'd'])).toEqual(['c', 'a', 'b', 'd']);
    });

    it('drops unknown and duplicate keys', () => {
      expect(resolveOrder(['x', 'b', 'b', 'a'], ['a', 'b'])).toEqual(['b', 'a']);
    });

    it('falls back to the known order', () => {
      expect(resolveOrder([], ['a', 'b'])).toEqual(['a', 'b']);
      expect(resolveOrder(['a'], [])).toEqual([]);
    });
  });

  describe('moveItem', () => {
    it('moves forwards and backwards', () => {
      expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
      expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    });

    it('clamps indices and does not mutate the input', () => {
      const order = ['a', 'b', 'c'];
      expect(moveItem(order, 0, 99)).toEqual(['b', 'c', 'a']);
      expect(moveItem(order, 99, -5)).toEqual(['c', 'a', 'b']);
      expect(order).toEqual(['a', 'b', 'c']);
      expect(moveItem([], 0, 1)).toEqual([]);
    });
  });

  describe('insertionToIndex', () => {
    it('converts a drop gap into a target index', () => {
      // a b c d: drag "a" (0) into the gap after "c" (3) -> index 2
      expect(insertionToIndex(0, 3)).toBe(2);
      expect(moveItem(['a', 'b', 'c', 'd'], 0, insertionToIndex(0, 3))).toEqual([
        'b',
        'c',
        'a',
        'd',
      ]);
      // drag "d" (3) into the gap before "b" (1) -> index 1
      expect(insertionToIndex(3, 1)).toBe(1);
      // the gaps directly around the item keep its position
      expect(insertionToIndex(2, 2)).toBe(2);
      expect(insertionToIndex(2, 3)).toBe(2);
    });
  });

  describe('clampWidth', () => {
    it('applies min, max and rounding', () => {
      expect(clampWidth(10)).toBe(MIN_COLUMN_WIDTH);
      expect(clampWidth(10, { key: 'a', minWidth: 20 })).toBe(20);
      expect(clampWidth(500, { key: 'a', maxWidth: 300 })).toBe(300);
      expect(clampWidth(123.6)).toBe(124);
      expect(clampWidth(Number.NaN, { key: 'a', minWidth: 60 })).toBe(60);
    });

    it('never lets max fall below min', () => {
      expect(clampWidth(10, { key: 'a', minWidth: 100, maxWidth: 50 })).toBe(100);
    });
  });

  describe('pruneWidths', () => {
    it('keeps valid widths of known keys and clamps them', () => {
      const defs = new Map([['a', { key: 'a', maxWidth: 200 }]]);
      expect(pruneWidths({ a: 500, b: 80, gone: 100, c: -1 }, ['a', 'b', 'c'], defs)).toEqual({
        a: 200,
        b: 80,
      });
    });
  });

  describe('serialize / parse', () => {
    it('round-trips a layout', () => {
      const layout = { order: ['b', 'a'], widths: { a: 120, b: 90 }, sort: null };
      expect(parseLayout(serializeLayout(layout))).toEqual(layout);
    });

    it('round-trips the sort state and drops an invalid one', () => {
      const layout = { order: [], widths: {}, sort: { key: 'a', direction: 'desc' as const } };
      expect(parseLayout(serializeLayout(layout))).toEqual(layout);
      expect(parseLayout('{"v":1,"order":[],"widths":{},"sort":{"key":"a","direction":"up"}}')?.sort).toBeNull();
      expect(parseLayout('{"v":1,"order":[],"widths":{},"sort":"a"}')?.sort).toBeNull();
    });

    it('rejects broken or foreign content', () => {
      expect(parseLayout(null)).toBeNull();
      expect(parseLayout('')).toBeNull();
      expect(parseLayout('{not json')).toBeNull();
      expect(parseLayout('42')).toBeNull();
      expect(parseLayout('{"v":2,"order":["a"],"widths":{}}')).toBeNull();
    });

    it('drops invalid entries', () => {
      expect(
        parseLayout('{"v":1,"order":["a",3,null,"b"],"widths":{"a":"x","b":80,"c":0}}'),
      ).toEqual({
        order: ['a', 'b'],
        widths: { b: 80 },
        sort: null,
      });
      expect(parseLayout('{"v":1,"order":"a","widths":[1]}')).toEqual({
        order: [],
        widths: {},
        sort: null,
      });
    });
  });

  describe('nextSort', () => {
    it('cycles ascending → descending → unsorted', () => {
      const asc = nextSort(null, 'a');
      expect(asc).toEqual({ key: 'a', direction: 'asc' });
      const desc = nextSort(asc, 'a');
      expect(desc).toEqual({ key: 'a', direction: 'desc' });
      expect(nextSort(desc, 'a')).toBeNull();
    });

    it('starts ascending on another column', () => {
      expect(nextSort({ key: 'a', direction: 'desc' }, 'b')).toEqual({ key: 'b', direction: 'asc' });
    });

    it('compares sort states', () => {
      expect(sameSort(null, undefined)).toBe(true);
      expect(sameSort(null, { key: 'a', direction: 'asc' })).toBe(false);
      expect(sameSort({ key: 'a', direction: 'asc' }, { key: 'a', direction: 'asc' })).toBe(true);
      expect(sameSort({ key: 'a', direction: 'asc' }, { key: 'a', direction: 'desc' })).toBe(false);
    });
  });

  describe('fillLastColumn', () => {
    it('gives the rest of the available width to the last column in order', () => {
      expect(fillLastColumn({ a: 100, b: 50, c: 80 }, ['c', 'a', 'b'], 400)).toEqual({
        widths: { a: 100, b: 220, c: 80 },
        total: 400,
      });
    });

    it('leaves the widths alone when they are wider than the available width', () => {
      expect(fillLastColumn({ a: 300, b: 200 }, ['a', 'b'], 400)).toEqual({
        widths: { a: 300, b: 200 },
        total: 500,
      });
    });

    it('rounds the available width down, so no horizontal scrollbar appears', () => {
      expect(fillLastColumn({ a: 100 }, ['a'], 250.7).widths).toEqual({ a: 250 });
    });

    it('does nothing while a column has no width', () => {
      const result = fillLastColumn({ a: 100 }, ['a', 'b'], 400);
      expect(result.widths).toEqual({ a: 100 });
      expect(result.total).toBeNaN();
    });
  });
});
