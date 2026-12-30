import {
  MIN_COLUMN_WIDTH,
  clampWidth,
  fillLastColumn,
  insertionToIndex,
  nextSort,
  sameSort,
  moveItem,
  parseLayout,
  type ColumnLayoutFormat,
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
    const stored = {
      columns: [
        { id: 'b', visible: true, width: 90 },
        { id: 'a', visible: false, width: null },
      ],
    };
    const layout = {
      order: ['b', 'a'],
      widths: { b: 90 },
      visibility: { b: true, a: false },
    };

    it('stores the columns in their order and reads them back', () => {
      expect(JSON.parse(serializeLayout(stored))).toEqual(stored);
      expect(parseLayout(serializeLayout(stored))).toEqual(layout);
    });

    it('uses the format of the app', () => {
      const format: ColumnLayoutFormat = {
        write: ({ columns }) => ({ cols: columns.map((c) => `${c.id}:${c.width ?? ''}`) }),
        read: (data) => ({
          columns: (data as { cols: string[] }).cols.map((c) => {
            const [id, width] = c.split(':');
            return { id, width: +width };
          }),
        }),
      };
      expect(serializeLayout(stored, format)).toBe('{"cols":["b:90","a:"]}');
      expect(parseLayout('{"cols":["b:90","a:"]}', format)).toEqual({
        order: ['b', 'a'],
        widths: { b: 90 },
        visibility: {},
      });
      // Content the format does not expect.
      expect(parseLayout('{"columns":[]}', format)).toBeNull();
    });

    it('reads layouts stored up to 0.3.1', () => {
      expect(
        parseLayout('{"v":1,"order":["b","a"],"widths":{"a":120},"sort":{"key":"a","direction":"asc"}}'),
      ).toEqual({
        order: ['b', 'a'],
        widths: { a: 120 },
        visibility: {},
      });
    });

    it('keeps the default order for old layouts in which only widths changed', () => {
      expect(parseLayout('{"v":1,"order":[],"widths":{"c":120,"a":"x"}}')).toEqual({
        order: [],
        widths: { c: 120 },
        visibility: {},
      });
    });

    it('rejects broken or foreign content', () => {
      for (const raw of [null, '', '{not json', '42', 'null', '[]', '{"v":2,"order":["a"],"widths":{}}']) {
        expect(parseLayout(raw)).toBeNull();
      }
    });

    it('drops invalid entries', () => {
      const raw =
        '{"columns":[{"id":"a","width":"x","visible":1},null,3,{"id":"b","width":80},{"id":"a"},{"id":"c","width":0}]}';
      expect(parseLayout(raw)).toEqual({
        order: ['a', 'b', 'c'],
        widths: { b: 80 },
        visibility: {},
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
