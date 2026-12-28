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

  it('keeps a fixed physical size and maps proportionally in both directions', () => {
    const m = new ScrollMapper();
    m.setSizes(100_000, 1000, 8_000_000);
    expect(m.scaled).toBe(false);
    // Content shrank while dragging: physical stays 100k, ratio below 1.
    expect(m.setSizes(90_000, 1000, 8_000_000, 100_000)).toBe(100_000);
    expect(m.scaled).toBe(true);
    expect(m.ratio).toBeCloseTo(89_000 / 99_000, 9);
    expect(m.onScroll(49_500, 'absolute')).toBeCloseTo(44_500, 6);
    expect(m.onScroll(99_000, 'absolute')).toBe(89_000); // the end stays reachable
    // Grew instead: ratio above 1. The drag continues from where the content is.
    m.setSizes(110_000, 1000, 8_000_000, 100_000);
    expect(m.onScroll(49_500, 'absolute')).toBeCloseTo(44_500, 6);
    expect(m.onScroll(74_250, 'absolute')).toBeCloseTo((44_500 + 109_000) / 2, 6);
    // Released: back to the identity, the logical position is kept.
    const logical = m.logical;
    expect(m.setSizes(110_000, 1000, 8_000_000)).toBe(110_000);
    expect(m.scaled).toBe(false);
    expect(m.logical).toBe(logical);
    expect(m.physicalTarget()).toBe(logical);
  });

  it('does not jump when the content grows during a scrollbar drag', () => {
    const m = new ScrollMapper();
    m.setSizes(3000, 500, 8_000_000);
    m.setSizes(3000, 500, 8_000_000, 3000);
    expect(m.scaled).toBe(true); // held fixed, even while the sizes are still equal
    m.onScroll(1000, 'absolute');
    m.setSizes(6000, 500, 8_000_000, 3000); // a tall row was measured
    expect(m.onScroll(1010, 'absolute')).toBeCloseTo(1000 + (10 * 4500) / 1500, 6);
    expect(m.onScroll(2500, 'absolute')).toBe(5500);
    expect(m.onScroll(0, 'absolute')).toBe(0);
  });

  it('clamps when the content shrinks', () => {
    const m = new ScrollMapper();
    m.setSizes(10_000, 500, 1_000_000);
    m.onScroll(9000);
    m.setSizes(5000, 500, 1_000_000);
    expect(m.logical).toBe(4500);
  });
});
