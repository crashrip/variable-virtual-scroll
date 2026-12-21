import { resizedWidth } from './header-behavior';

describe('resizedWidth', () => {
  it('follows the pointer for a column without fill', () => {
    expect(resizedWidth(150, 150, 180)).toBe(180);
    expect(resizedWidth(150, 150, 120)).toBe(120);
  });

  it('never stores the fill of the last column when it is dragged narrower', () => {
    // Own width 100, shown 700 because it fills the rest of the row.
    expect(resizedWidth(700, 100, 680)).toBe(100);
    expect(resizedWidth(700, 100, 80)).toBe(80);
  });

  it('stores what is shown when the last column is dragged wider', () => {
    expect(resizedWidth(700, 100, 750)).toBe(750);
  });
});
