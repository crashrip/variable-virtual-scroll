import { HeightIndex } from './height-index';

/** Naive O(n) reference implementation. */
class NaiveIndex {
  heights: (number | undefined)[];
  constructor(n: number, public estimate: number) {
    this.heights = new Array(n).fill(undefined);
  }
  h(i: number) {
    return this.heights[i] ?? this.estimate;
  }
  offset(i: number) {
    let s = 0;
    for (let k = 0; k < Math.min(i, this.heights.length); k++) s += this.h(k);
    return s;
  }
  findIndex(px: number) {
    if (this.heights.length === 0 || px <= 0) return 0;
    let s = 0;
    for (let k = 0; k < this.heights.length; k++) {
      s += this.h(k);
      if (s > px) return k;
    }
    return this.heights.length - 1;
  }
}

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('HeightIndex', () => {
  it('uses the estimate for unmeasured items', () => {
    const idx = new HeightIndex(10, 20);
    expect(idx.total).toBe(200);
    expect(idx.offset(0)).toBe(0);
    expect(idx.offset(3)).toBe(60);
    expect(idx.offset(10)).toBe(200);
    expect(idx.offset(99)).toBe(200);
    expect(idx.findIndex(0)).toBe(0);
    expect(idx.findIndex(19.9)).toBe(0);
    expect(idx.findIndex(20)).toBe(1);
    expect(idx.findIndex(10_000)).toBe(9);
    expect(idx.findIndex(-5)).toBe(0);
  });

  it('matches the naive reference with random measurements', () => {
    const r = rng(42);
    for (const n of [1, 2, 3, 7, 64, 100, 1000]) {
      const idx = new HeightIndex(n, 30);
      const ref = new NaiveIndex(n, 30);
      for (let step = 0; step < 300; step++) {
        const i = Math.floor(r() * n);
        const action = r();
        if (action < 0.7) {
          const h = Math.round(r() * 200);
          idx.set(i, h);
          ref.heights[i] = h;
        } else if (action < 0.85) {
          idx.unset(i);
          ref.heights[i] = undefined;
        } else {
          const e = 5 + Math.round(r() * 100);
          idx.estimate = e;
          ref.estimate = e;
        }
        const probe = Math.floor(r() * (n + 1));
        expect(idx.offset(probe)).toBeCloseTo(ref.offset(probe), 6);
        const px = r() * (ref.offset(n) + 50);
        expect(idx.findIndex(px)).toBe(ref.findIndex(px));
      }
      expect(idx.total).toBeCloseTo(ref.offset(n), 6);
    }
  });

  it('returns the containing item for exact boundaries and zero heights', () => {
    const idx = new HeightIndex(5, 10);
    idx.set(1, 0);
    idx.set(2, 0);
    // offsets: 0, 10, 10, 10, 20
    expect(idx.offset(4)).toBe(20);
    expect(idx.findIndex(10)).toBe(3);
    expect(idx.findIndex(9.99)).toBe(0);
    expect(idx.findIndex(25)).toBe(4);
  });

  it('reports the change in total height from set()', () => {
    const idx = new HeightIndex(3, 10);
    expect(idx.set(0, 25)).toBe(15);
    expect(idx.set(0, 20)).toBe(-5);
    expect(idx.set(0, 20)).toBe(0);
    expect(idx.measured).toBe(1);
    expect(idx.measuredAverage).toBe(20);
  });

  it('keeps measurements when resized', () => {
    const idx = new HeightIndex(4, 10);
    idx.set(0, 1);
    idx.set(3, 100);
    idx.resize(6);
    expect(idx.getMeasured(0)).toBe(1);
    expect(idx.getMeasured(3)).toBe(100);
    expect(idx.getMeasured(5)).toBeUndefined();
    expect(idx.total).toBe(1 + 10 + 10 + 100 + 10 + 10);
    idx.resize(2);
    expect(idx.total).toBe(11);
    expect(idx.measured).toBe(1);
    idx.resize(0);
    expect(idx.total).toBe(0);
    expect(idx.findIndex(100)).toBe(0);
  });

  it('invalidates from an index on', () => {
    const idx = new HeightIndex(4, 10);
    [5, 6, 7, 8].forEach((h, i) => idx.set(i, h));
    idx.invalidate(2);
    expect(idx.measured).toBe(2);
    expect(idx.total).toBe(5 + 6 + 10 + 10);
  });

  it('handles millions of items quickly', () => {
    const n = 5_000_000;
    const t0 = performance.now();
    const idx = new HeightIndex(n, 40);
    const r = rng(7);
    for (let k = 0; k < 100_000; k++) {
      idx.set(Math.floor(r() * n), 20 + r() * 100);
    }
    for (let k = 0; k < 100_000; k++) {
      idx.findIndex(r() * idx.total);
      idx.offset(Math.floor(r() * n));
    }
    idx.estimate = 55;
    const elapsed = performance.now() - t0;
    expect(idx.findIndex(idx.total - 1)).toBe(n - 1);
    expect(idx.offset(n)).toBeCloseTo(idx.total, 3);
    expect(elapsed).toBeLessThan(3000);
  });
});

describe('HeightIndex resize', () => {
  /** Offsets and lookups of `index` equal those of a fresh index with the same heights. */
  function expectSameAsFresh(index: HeightIndex, heights: (number | undefined)[]): void {
    const fresh = new HeightIndex(heights.length, index.estimate);
    heights.forEach((h, i) => h !== undefined && fresh.set(i, h));
    expect(index.length).toBe(fresh.length);
    expect(index.total).toBeCloseTo(fresh.total, 6);
    expect(index.measured).toBe(fresh.measured);
    for (let i = 0; i <= heights.length; i++) {
      expect(index.offset(i)).toBeCloseTo(fresh.offset(i), 6);
    }
    for (let px = 0; px < fresh.total; px += 7) {
      expect(index.findIndex(px)).toBe(fresh.findIndex(px));
    }
  }

  it('grows one item at a time like a fresh index', () => {
    const index = new HeightIndex(0, 20);
    const heights: (number | undefined)[] = [];
    for (let n = 1; n <= 70; n++) {
      index.resize(n);
      heights.push(n % 3 === 0 ? undefined : 10 + (n % 7));
      if (heights[n - 1] !== undefined) index.set(n - 1, heights[n - 1]!);
      expectSameAsFresh(index, heights);
    }
  });

  it('forgets measurements beyond a shrink and grows again unmeasured', () => {
    const index = new HeightIndex(40, 20);
    for (let i = 0; i < 40; i++) index.set(i, 5 + i);
    index.resize(13);
    index.resize(30);
    const heights = Array.from({ length: 30 }, (_, i) => (i < 13 ? 5 + i : undefined));
    expectSameAsFresh(index, heights);
    index.resize(2); // far below the capacity: reallocated
    index.resize(9);
    expectSameAsFresh(index, [5, 6, ...Array(7).fill(undefined)]);
  });
});
