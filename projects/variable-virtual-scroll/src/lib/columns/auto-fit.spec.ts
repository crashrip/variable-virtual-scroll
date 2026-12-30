import { limitWidths } from './auto-fit';

describe('limitWidths', () => {
  it('keeps natural widths and limits long columns', () => {
    expect(limitWidths({ a: 80, b: 2000 }, 600, 500)).toEqual({ a: 80, b: 600 });
  });
  it('gives free room to the columns that were cut off', () => {
    expect(limitWidths({ a: 100, b: 2000 }, 600, 1000)).toEqual({ a: 100, b: 900 });
    expect(limitWidths({ a: 100, b: 650, c: 3000 }, 600, 2000)).toEqual({ a: 100, b: 650, c: 1250 });
  });
  it('makes no column wider than its content', () => {
    expect(limitWidths({ a: 100, b: 700 }, 600, 2000)).toEqual({ a: 100, b: 700 });
  });
});
