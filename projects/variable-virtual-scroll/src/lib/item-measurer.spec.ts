import { positionTolerance } from './browser-rounding';
import { ItemBox, computeItemHeights } from './item-measurer';

const box = (index: number, top: number, bottom: number): ItemBox => ({ index, top, bottom, first: null });
const empty = (index: number): ItemBox => ({ index, top: Infinity, bottom: -Infinity, first: null });

describe('computeItemHeights', () => {
  it('uses the distance to the next item, including spacing', () => {
    expect(computeItemHeights([box(0, 0, 40), box(1, 42, 100), box(2, 102, 130)])).toEqual([42, 60, 28]);
  });

  it('gives items without layout boxes height 0 and skips them', () => {
    expect(computeItemHeights([box(0, 0, 40), empty(1), box(2, 40, 90)])).toEqual([40, 0, 50]);
  });

  it('uses the exact own heights when positions only differ by rounding', () => {
    // Positions rounded to 0.25 px (Firefox deep in the document), heights exact.
    const rounded = (index: number, top: number, bottom: number, own: number): ItemBox => ({
      index,
      top,
      bottom,
      first: null,
      own,
    });
    expect(
      computeItemHeights([rounded(0, 0, 32.5, 32.6), rounded(1, 32.5, 143.75, 111), rounded(2, 143.75, 176.25, 32.6)]),
    ).toEqual([32.6, 111, 32.6]);
  });

  it('keeps real spacing between items even with own heights', () => {
    const spaced = (index: number, top: number, bottom: number): ItemBox => ({
      index,
      top,
      bottom,
      first: null,
      own: bottom - top,
    });
    expect(computeItemHeights([spaced(0, 0, 40), spaced(1, 42, 100), spaced(2, 102, 130)])).toEqual([42, 60, 28]);
  });

  it('accepts larger rounding errors with a larger tolerance', () => {
    // Firefox at 5M px: positions in steps of 0.53 px, the first row is 0.8 px off.
    const deep = [
      { index: 0, top: -659.2, bottom: -587.9, first: null, own: 71.3 },
      { index: 1, top: -588.7, bottom: -556.1, first: null, own: 32.6 },
    ];
    expect(computeItemHeights(deep)).toEqual([70.5, 32.6]);
    expect(computeItemHeights(deep, positionTolerance(5_100_000))).toEqual([71.3, 32.6]);
  });

  it('falls back to the own height on inverted layouts', () => {
    expect(computeItemHeights([box(0, 100, 150), box(1, 0, 30)])).toEqual([50, 30]);
  });
});
