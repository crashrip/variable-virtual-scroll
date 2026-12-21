/**
 * Knowledge about how browsers round layout positions, in one place.
 *
 * Browsers keep positions in layout units (Firefox 1/60 px, Chrome 1/64 px) and convert them
 * with float32 precision (24 bit). Deep down in a tall document, positions are therefore only
 * known in steps of a fraction of a pixel, while heights stay exact. Treating that noise as
 * real changes makes text jitter, most visibly in Firefox.
 */

/**
 * Smallest rounding error of a position that is always ignored. Firefox reports `top` at
 * 3.4M px in steps of 0.27 px, at 5M px in steps of 0.53 px, while `height` stays exact. A
 * difference between the distance of two items and their own heights below the tolerance is
 * such a rounding error, not spacing.
 */
export const POSITION_TOLERANCE = 0.75;

/**
 * Largest rounding error of the distance between two positions at `depth` px from the top of
 * the scrolled content. At 5M px a float32 step is 32 layout units, i.e. 0.53 px per position.
 * A distance can be off by two steps.
 */
export function positionTolerance(depth: number): number {
  const units = Math.abs(depth) * 64;
  if (!(units >= 2 ** 24)) {
    return POSITION_TOLERANCE;
  }
  const step = 2 ** (Math.ceil(Math.log2(units)) - 24) / 60;
  return Math.max(POSITION_TOLERANCE, 2 * step + 0.1);
}

/** `next`, unless it differs from `current` only by the rounding noise of positions. */
export function ignoreNoise(current: number, next: number, noise: number): number {
  return Math.abs(next - current) < noise ? current : next;
}

/**
 * Smallest distance in CSS px that is a whole number of CSS pixels and of device pixels, e.g.
 * 1 at 100 % and 200 %, 2 at 150 %, 4 at 125 % and 175 %. For unusual ratios (browser zoom on
 * top of display scaling) a whole device pixel.
 *
 * Browsers keep the scroll position on device pixels and in layout units. A programmatic
 * scroll by any other distance draws the text at a different sub-pixel position afterwards.
 */
export function pixelStep(dpr: number): number {
  for (let n = 1; n <= 8; n++) {
    if (Math.abs(n * dpr - Math.round(n * dpr)) < 1e-3) {
      return n;
    }
  }
  return 1 / dpr;
}
