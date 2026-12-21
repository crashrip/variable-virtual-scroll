import { ignoreNoise, pixelStep, positionTolerance } from './browser-rounding';

describe('positionTolerance', () => {
  it('stays at the default near the top', () => {
    expect(positionTolerance(0)).toBe(0.75);
    expect(positionTolerance(200_000)).toBe(0.75);
  });

  it('grows with the depth', () => {
    expect(positionTolerance(5_100_000)).toBeCloseTo(2 * (32 / 60) + 0.1);
    expect(positionTolerance(8_000_000)).toBeCloseTo(2 * (32 / 60) + 0.1);
    expect(positionTolerance(9_000_000)).toBeCloseTo(2 * (64 / 60) + 0.1);
  });
});

describe('ignoreNoise', () => {
  it('keeps the current value for changes below the noise', () => {
    expect(ignoreNoise(10, 10.5, 0.75)).toBe(10);
  });

  it('takes real changes', () => {
    expect(ignoreNoise(10, 11, 0.75)).toBe(11);
  });
});

describe('pixelStep', () => {
  it('is 1 CSS px when device pixels are whole CSS pixels', () => {
    expect(pixelStep(1)).toBe(1);
    expect(pixelStep(2)).toBe(1);
    expect(pixelStep(3)).toBe(1);
  });

  it('is the smallest whole CSS distance that is also whole in device pixels', () => {
    expect(pixelStep(1.5)).toBe(2);
    expect(pixelStep(1.25)).toBe(4);
    expect(pixelStep(1.75)).toBe(4);
  });

  it('falls back to one device pixel for unusual ratios', () => {
    expect(pixelStep(1.1 * 1.75)).toBeCloseTo(1 / (1.1 * 1.75));
  });
});
