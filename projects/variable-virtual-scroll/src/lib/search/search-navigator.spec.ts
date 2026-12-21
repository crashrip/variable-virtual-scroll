import { LAST_OCCURRENCE, SearchNavigator } from './search-navigator';

describe('SearchNavigator', () => {
  const create = () => {
    const nav = new SearchNavigator();
    nav.setHits([
      { index: 5, count: 1 },
      { index: 20, count: 3 },
      { index: 900, count: 2 },
    ]);
    return nav;
  };

  it('counts all matches and starts at the first hit from a position on', () => {
    const nav = create();
    expect(nav.total).toBe(6);
    expect(nav.position).toBe(0);
    nav.selectFrom(10);
    expect(nav.active).toEqual({ index: 20, occurrence: 0 });
    expect(nav.position).toBe(2);
    nav.selectFrom(1000);
    expect(nav.active).toEqual({ index: 5, occurrence: 0 });
  });

  it('goes through every match of an entry before moving on, and wraps around', () => {
    const nav = create();
    const seen: string[] = [];
    for (let i = 0; i < 7; i++) {
      nav.next();
      seen.push(`${nav.active!.index}:${nav.active!.occurrence}`);
    }
    expect(seen).toEqual(['5:0', '20:0', '20:1', '20:2', '900:0', '900:1', '5:0']);
  });

  it('goes backwards to the last match of the previous entry', () => {
    const nav = create();
    nav.selectFrom(900);
    nav.previous();
    expect(nav.active).toEqual({ index: 20, occurrence: LAST_OCCURRENCE });
    expect(nav.position).toBe(4);
    expect(nav.resolveOccurrence(3)).toBe(2);
    nav.previous();
    expect(nav.active).toEqual({ index: 20, occurrence: 1 });
    nav.previous();
    nav.previous();
    expect(nav.active).toEqual({ index: 5, occurrence: LAST_OCCURRENCE });
    nav.previous();
    expect(nav.active).toEqual({ index: 900, occurrence: LAST_OCCURRENCE });
  });

  it('uses the count found in the DOM instead of the given one', () => {
    const nav = create();
    nav.setDomCount(20, 5);
    expect(nav.total).toBe(8);
    nav.selectFrom(900);
    expect(nav.position).toBe(7);
    nav.selectFrom(20);
    for (let i = 0; i < 4; i++) nav.next();
    expect(nav.active).toEqual({ index: 20, occurrence: 4 });
    nav.next();
    expect(nav.active).toEqual({ index: 900, occurrence: 0 });
  });

  it('ignores DOM counts of entries that are not hits', () => {
    const nav = create();
    nav.setDomCount(7, 3);
    expect(nav.total).toBe(6);
  });

  it('does nothing without hits', () => {
    const nav = new SearchNavigator();
    nav.next();
    nav.previous();
    expect(nav.active).toBeNull();
    expect(nav.total).toBe(0);
  });
});
