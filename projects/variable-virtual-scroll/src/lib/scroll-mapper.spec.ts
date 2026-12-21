import { ScrollMapper } from './scroll-mapper';

describe('ScrollMapper', () => {
  it('is the identity when the content fits', () => {
    const m = new ScrollMapper();
    expect(m.setSizes(10_000, 500, 1_000_000)).toBe(10_000);
    expect(m.scaled).toBe(false);
    expect(m.onScroll(1234)).toBe(1234);
    expect(m.setLogical(2000)).toBe(2000);
    expect(m.onScroll(9999)).toBe(9500);
  });

  it('compresses content beyond the maximum physical size', () => {
    const m = new ScrollMapper();
    // 50M px of content, 10M px physical, viewport 1000.
    expect(m.setSizes(50_000_000, 1000, 10_000_000)).toBe(10_000_000);
    expect(m.scaled).toBe(true);
    expect(m.ratio).toBeCloseTo(49_999_000 / 9_999_000, 9);
  });

  it('maps small movements 1:1 and jumps proportionally', () => {
    const m = new ScrollMapper();
    m.setSizes(50_000_000, 1000, 10_000_000);
    expect(m.onScroll(100, 'relative')).toBe(100);
    expect(m.onScroll(150, 'auto')).toBe(150); // small step: relative
    const jumped = m.onScroll(5_000_000, 'auto');
    expect(jumped).toBeCloseTo(5_000_000 * m.ratio, 3);
    expect(m.onScroll(5_000_010, 'absolute')).toBeCloseTo(5_000_010 * m.ratio, 3);
    expect(m.onScroll(5_000_050, 'relative')).toBeCloseTo(5_000_010 * m.ratio + 40, 3);
  });

  it('snaps to the start and the end', () => {
    const m = new ScrollMapper();
    m.setSizes(50_000_000, 1000, 10_000_000);
    m.onScroll(500, 'relative');
    m.onScroll(0, 'relative');
    expect(m.logical).toBe(0);
    m.onScroll(m.maxPhysical, 'relative');
    expect(m.logical).toBe(m.maxLogical);
  });

  it('reduces drift through physicalTarget()', () => {
    const m = new ScrollMapper();
    m.setSizes(50_000_000, 1000, 10_000_000);
    m.onScroll(1_000_000, 'absolute');
    m.onScroll(1_000_500, 'relative');
    expect(Math.abs(m.drift)).toBeGreaterThan(1);
    const target = m.physicalTarget();
    m.syncPhysical(target);
    expect(Math.abs(m.drift)).toBeLessThan(1e-6);
    expect(m.logical).toBeCloseTo(1_000_000 * m.ratio + 500, 3);
  });

  it('keeps the physical position for programmatic changes in scaled mode', () => {
    const m = new ScrollMapper();
    m.setSizes(50_000_000, 1000, 10_000_000);
    m.onScroll(2_000_000, 'absolute');
    expect(m.setLogical(m.logical + 300)).toBeNull();
    expect(m.physical).toBe(2_000_000);
  });

  it('clamps when the content shrinks', () => {
    const m = new ScrollMapper();
    m.setSizes(10_000, 500, 1_000_000);
    m.onScroll(9000);
    m.setSizes(5000, 500, 1_000_000);
    expect(m.logical).toBe(4500);
  });
});
