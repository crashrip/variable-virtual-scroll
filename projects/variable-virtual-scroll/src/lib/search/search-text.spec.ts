import { countMatches, findHits, matchPositions, normalizeQuery, normalizeText } from './search-text';

describe('search-text', () => {
  it('collapses whitespace and lowercases while keeping the positions', () => {
    const n = normalizeText('  Foo\n\t BAR ');
    expect(n.text).toBe(' foo bar ');
    // "b" of "bar" is at index 8 in the original text.
    expect(n.map[5]).toBe(8);
  });

  it('keeps the length for characters whose lowercase is longer', () => {
    const n = normalizeText('İx');
    expect(n.text.length).toBe(2);
  });

  it('normalizes the query and trims it', () => {
    expect(normalizeQuery('  Lorem   Ipsum ')).toBe('lorem ipsum');
    expect(normalizeQuery('Lorem', true)).toBe('Lorem');
  });

  it('finds non-overlapping matches in order', () => {
    expect(matchPositions('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(matchPositions('abc', '')).toEqual([]);
  });

  it('counts like the browser: case and whitespace insensitive', () => {
    expect(countMatches('Lorem ipsum\n  LOREM  ipsum lorem', 'lorem ipsum')).toBe(2);
    expect(countMatches('Lorem lorem', 'Lorem', { caseSensitive: true })).toBe(1);
    expect(countMatches(null, 'x')).toBe(0);
    expect(countMatches('x', '   ')).toBe(0);
  });

  it('finds hits in arrays and array-like objects', () => {
    const items = ['foo', 'bar', 'foo foo'];
    expect(findHits(items, 'foo', (s) => s)).toEqual([
      { index: 0, count: 1 },
      { index: 2, count: 2 },
    ]);
    const lazy = { length: 3, at: (i: number) => items[i] };
    expect(findHits(lazy, 'BAR', (s) => s)).toEqual([{ index: 1, count: 1 }]);
    expect(findHits(items, '', (s) => s)).toEqual([]);
  });
});
