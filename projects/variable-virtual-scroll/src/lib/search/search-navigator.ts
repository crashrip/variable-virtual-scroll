import type { SearchHit } from './search-text';

/** The match that is currently selected. */
export interface ActiveMatch {
  /** Data index of the entry. */
  index: number;
  /** Position of the match within the entry (DOM order); `-1` = the last one (not known yet). */
  occurrence: number;
}

/** Placeholder occurrence: the last match of the entry, resolved once it is rendered. */
export const LAST_OCCURRENCE = -1;

/**
 * Moves through the matches like the browser's find: through every match of an entry, then on
 * to the next entry with hits, wrapping around at the end. Entries come from the app
 * (`SearchHit`), the matches within an entry are counted in the DOM once it is rendered
 * (`setDomCount`), which overrides the count the app gave.
 *
 * No DOM, no Angular: unit-testable.
 */
export class SearchNavigator {
  private hits: readonly SearchHit[] = [];
  /** `prefix[i]` = sum of the app's counts of hits `0..i-1`. */
  private prefix: number[] = [0];
  /** Counts found in the DOM, by data index (only for indices in `hits`). */
  private domCounts = new Map<number, number>();
  private hitPos = -1;
  private occurrence = 0;

  get hasHits(): boolean {
    return this.hits.length > 0;
  }

  /** New hits (sorted by index): the selection is cleared. */
  setHits(hits: readonly SearchHit[]): void {
    this.hits = [...hits].sort((a, b) => a.index - b.index);
    this.prefix = [0];
    for (const hit of this.hits) {
      this.prefix.push(this.prefix[this.prefix.length - 1] + baseCount(hit));
    }
    this.domCounts.clear();
    this.hitPos = -1;
    this.occurrence = 0;
  }

  /** Records the number of matches found in the DOM of entry `index`. */
  setDomCount(index: number, count: number): void {
    if (this.findHit(index) >= 0) this.domCounts.set(index, count);
  }

  /** Whether `index` is one of the hits. */
  isHit(index: number): boolean {
    return this.findHit(index) >= 0;
  }

  /** Number of matches of all hits (DOM counts where known). */
  get total(): number {
    let total = this.prefix[this.prefix.length - 1];
    for (const [index, count] of this.domCounts) total += count - baseCount(this.hits[this.findHit(index)]);
    return total;
  }

  /** 1-based position of the selected match in `total`, or 0 if nothing is selected. */
  get position(): number {
    if (this.hitPos < 0) return 0;
    const index = this.hits[this.hitPos].index;
    let before = this.prefix[this.hitPos];
    for (const [i, count] of this.domCounts) {
      if (i < index) before += count - baseCount(this.hits[this.findHit(i)]);
    }
    const occurrence =
      this.occurrence === LAST_OCCURRENCE ? this.countOf(this.hitPos) - 1 : this.occurrence;
    return before + Math.max(0, occurrence) + 1;
  }

  get active(): ActiveMatch | null {
    return this.hitPos < 0 ? null : { index: this.hits[this.hitPos].index, occurrence: this.occurrence };
  }

  /** Selects the first match at or after entry `index` (wraps around to the first hit). */
  selectFrom(index: number): void {
    if (!this.hits.length) return;
    let pos = this.hits.findIndex((h) => h.index >= index);
    if (pos < 0) pos = 0;
    this.hitPos = pos;
    this.occurrence = 0;
  }

  /** Selects match `occurrence` of entry `index`, if `index` is a hit. */
  select(index: number, occurrence: number): void {
    const pos = this.findHit(index);
    if (pos >= 0) {
      this.hitPos = pos;
      this.occurrence = occurrence;
    }
  }

  /** Next match: within the entry, then the first match of the next entry. */
  next(): void {
    if (!this.hits.length) return;
    if (this.hitPos < 0) {
      this.hitPos = 0;
      this.occurrence = 0;
      return;
    }
    const occurrence =
      this.occurrence === LAST_OCCURRENCE ? this.countOf(this.hitPos) - 1 : this.occurrence;
    if (occurrence + 1 < this.countOf(this.hitPos)) {
      this.occurrence = occurrence + 1;
    } else {
      this.hitPos = (this.hitPos + 1) % this.hits.length;
      this.occurrence = 0;
    }
  }

  /** Previous match: within the entry, then the last match of the previous entry. */
  previous(): void {
    if (!this.hits.length) return;
    if (this.hitPos < 0) {
      this.hitPos = this.hits.length - 1;
      this.occurrence = LAST_OCCURRENCE;
      return;
    }
    if (this.occurrence > 0) {
      this.occurrence--;
    } else if (this.occurrence === LAST_OCCURRENCE && this.countOf(this.hitPos) > 1) {
      this.occurrence = this.countOf(this.hitPos) - 2;
    } else {
      this.hitPos = (this.hitPos - 1 + this.hits.length) % this.hits.length;
      this.occurrence = LAST_OCCURRENCE;
    }
  }

  /** Replaces `LAST_OCCURRENCE` by a real position once the entry's matches are known. */
  resolveOccurrence(count: number): number {
    if (this.occurrence === LAST_OCCURRENCE || this.occurrence >= count) {
      this.occurrence = Math.max(0, count - 1);
    }
    return this.occurrence;
  }

  clear(): void {
    this.hitPos = -1;
    this.occurrence = 0;
  }

  private countOf(pos: number): number {
    const hit = this.hits[pos];
    return this.domCounts.get(hit.index) ?? baseCount(hit);
  }

  private findHit(index: number): number {
    let lo = 0;
    let hi = this.hits.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const value = this.hits[mid].index;
      if (value === index) return mid;
      if (value < index) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }
}

function baseCount(hit: SearchHit | undefined): number {
  return hit ? Math.max(1, hit.count ?? 1) : 0;
}
