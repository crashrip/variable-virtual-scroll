/** How a physical scroll movement is translated into a logical one. */
export type ScrollInputMode =
  /** Wheel, touch or keyboard: move the content 1:1. */
  | 'relative'
  /** Scrollbar drag: move proportionally, from the current position to the start or end. */
  | 'absolute'
  /** Unknown: small steps are relative, jumps larger than the viewport are absolute. */
  | 'auto';

/**
 * Maps between the logical scroll position (real pixels in data space) and the physical
 * `scrollTop` of the scroll container.
 *
 * Browsers cap the height of an element (Chrome ~33.5M px, Firefox ~17.9M px). If the
 * content is taller than `maxPhysicalSize`, the scroll area is compressed by the factor
 * `ratio`. To keep wheel scrolling at normal speed, small movements are applied 1:1 to the
 * logical position, while scrollbar drags map proportionally. The drift this creates is
 * removed by calling `physicalTarget()` while idle and writing the result to `scrollTop`.
 *
 * If no compression is needed (`ratio === 1`), the logical position equals the physical one.
 *
 * While the scrollbar is dragged, the physical size can be held fixed (`fixedPhysicalSize`):
 * Chrome drops the pointer movement of every drag step in which the scroll height changes,
 * so the thumb would fall behind the cursor. The ratio then follows the logical size and may
 * also be below 1.
 */
export class ScrollMapper {
  /** Logical scroll position (source of truth for rendering). */
  logical = 0;
  /** Last known physical scroll position. */
  physical = 0;

  private logicalSize = 0;
  private _physicalSize = 0;
  private viewportSize = 0;
  private _ratio = 1;
  /** Whether the physical size is held fixed (scrollbar drag). */
  private held = false;

  /** Physical size of the scroll content (the spacer height). */
  get physicalSize(): number {
    return this._physicalSize;
  }

  get ratio(): number {
    return this._ratio;
  }

  /** Whether logical and physical positions differ (compressed, or a fixed physical size). */
  get scaled(): boolean {
    return this.held || this._ratio !== 1;
  }

  get maxLogical(): number {
    return Math.max(0, this.logicalSize - this.viewportSize);
  }

  get maxPhysical(): number {
    return Math.max(0, this._physicalSize - this.viewportSize);
  }

  /**
   * Updates the sizes and recomputes the ratio.
   * @param fixedPhysicalSize keep this physical size instead of deriving it (scrollbar drag)
   * @returns the physical content size to apply to the spacer
   */
  setSizes(
    logicalSize: number,
    viewportSize: number,
    maxPhysicalSize: number,
    fixedPhysicalSize: number | null = null,
  ): number {
    this.logicalSize = Math.max(0, logicalSize);
    this.viewportSize = Math.max(0, viewportSize);
    const cap = Math.max(maxPhysicalSize, this.viewportSize * 2);
    this._physicalSize = fixedPhysicalSize ?? Math.min(this.logicalSize, cap);
    this.held = fixedPhysicalSize !== null;
    const maxP = this.maxPhysical;
    this._ratio = maxP > 0 && this.logicalSize !== this._physicalSize ? this.maxLogical / maxP : 1;
    // The logical position is kept; callers sync the physical one afterwards (setLogical).
    this.logical = clamp(this.logical, 0, this.maxLogical);
    return this._physicalSize;
  }

  /**
   * Handles a scroll event at physical position `p`.
   * @returns the new logical position
   */
  onScroll(p: number, mode: ScrollInputMode = 'auto'): number {
    const from = this.physical;
    const d = p - from;
    this.physical = p;
    if (!this.scaled) {
      this.logical = clamp(p, 0, this.maxLogical);
      return this.logical;
    }
    if (d === 0) {
      return this.logical;
    }
    const maxP = this.maxPhysical;
    if (p <= 0) {
      this.logical = 0;
    } else if (p >= maxP - 0.5) {
      this.logical = this.maxLogical;
    } else if (mode === 'absolute') {
      // Continue from the current position instead of `p * ratio`: newly measured rows change
      // the ratio during the drag, and in a short list the content would jump by a lot. Without
      // such changes both give the same result.
      this.logical =
        d > 0
          ? this.logical + (d * (this.maxLogical - this.logical)) / (maxP - from)
          : (this.logical * p) / from;
    } else if (mode === 'auto' && Math.abs(d) > this.viewportSize) {
      this.logical = p * this._ratio;
    } else {
      this.logical = clamp(this.logical + d, 0, this.maxLogical);
    }
    return this.logical;
  }

  /**
   * Sets the logical position programmatically (scroll anchoring, scroll to index).
   * @returns the physical position that should be written to `scrollTop`, or `null` if the
   *   physical position can stay as it is (scaled mode: drift is reduced while idle)
   */
  setLogical(value: number): number | null {
    this.logical = clamp(value, 0, this.maxLogical);
    if (!this.scaled) {
      return this.logical;
    }
    return null;
  }

  /** Physical position that matches the current logical position without drift. */
  physicalTarget(): number {
    if (!this.scaled) {
      return this.logical;
    }
    if (this.logical >= this.maxLogical) {
      return this.maxPhysical;
    }
    return clamp(this.logical / this._ratio, 0, this.maxPhysical);
  }

  /** Difference between the physical position and the drift-free one, in physical px. */
  get drift(): number {
    return this.physical - this.physicalTarget();
  }

  /** Registers a physical position that was written programmatically. */
  syncPhysical(p: number): void {
    this.physical = p;
    if (!this.scaled) {
      this.logical = clamp(p, 0, this.maxLogical);
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
