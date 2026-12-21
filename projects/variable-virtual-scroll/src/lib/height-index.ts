/**
 * Offset index for items with individual heights.
 *
 * Measured heights live in a Fenwick tree (binary indexed tree), so prefix sums, updates and
 * offset lookups run in O(log n). Unmeasured items count with `estimate`. Because the
 * measured sum and the measured count sit in two separate trees, changing the estimate is
 * O(1) and needs no rebuild:
 *
 *   offset(i) = sumMeasured(0..i-1) + (i - countMeasured(0..i-1)) * estimate
 *
 * Memory: about 20 bytes per item (1M items take about 20 MB).
 */
export class HeightIndex {
  private n = 0;
  /** Allocated length of `heights` (and trees minus one): grows geometrically, see `resize`. */
  private capacity = 0;
  /** Raw heights by item index; NaN = not measured yet (also everything from `n` on). */
  private heights = new Float64Array(0);
  /** Fenwick tree (1-based) of the measured heights. */
  private sumTree = new Float64Array(1);
  /** Fenwick tree (1-based) of the number of measured items. */
  private cntTree = new Int32Array(1);
  /** Highest power of two <= n, for binary lifting. */
  private topBit = 0;
  private measuredSum = 0;
  private measuredCount = 0;
  private _estimate: number;

  constructor(length = 0, estimate = 50) {
    this._estimate = HeightIndex.sanitizeEstimate(estimate);
    this.resize(length);
  }

  get length(): number {
    return this.n;
  }

  get estimate(): number {
    return this._estimate;
  }

  /** O(1): applies to all unmeasured items at once. */
  set estimate(value: number) {
    this._estimate = HeightIndex.sanitizeEstimate(value);
  }

  /** Number of items with a measured height. */
  get measured(): number {
    return this.measuredCount;
  }

  /** Average of all measured heights, or `null` if nothing is measured yet. */
  get measuredAverage(): number | null {
    return this.measuredCount > 0 ? this.measuredSum / this.measuredCount : null;
  }

  /** Total height of all items. */
  get total(): number {
    return this.measuredSum + (this.n - this.measuredCount) * this._estimate;
  }

  /** Measured height of `index`, or `undefined` if it has not been measured. */
  getMeasured(index: number): number | undefined {
    const h = this.heights[index];
    return Number.isNaN(h) || h === undefined ? undefined : h;
  }

  /**
   * Sets the measured height of an item. O(log n).
   * @returns the change in total height
   */
  set(index: number, height: number): number {
    if (index < 0 || index >= this.n) {
      return 0;
    }
    const h = height > 0 ? height : 0;
    const old = this.heights[index];
    if (old === h) {
      return 0;
    }
    let dSum: number;
    let dCnt = 0;
    let dTotal: number;
    if (Number.isNaN(old)) {
      dSum = h;
      dCnt = 1;
      dTotal = h - this._estimate;
    } else {
      dSum = h - old;
      dTotal = dSum;
    }
    this.heights[index] = h;
    this.measuredSum += dSum;
    this.measuredCount += dCnt;
    for (let i = index + 1; i <= this.n; i += i & -i) {
      this.sumTree[i] += dSum;
      if (dCnt) {
        this.cntTree[i] += dCnt;
      }
    }
    return dTotal;
  }

  /** Discards the measurement of an item, so it counts with the estimate again. O(log n). */
  unset(index: number): void {
    if (index < 0 || index >= this.n) {
      return;
    }
    const old = this.heights[index];
    if (Number.isNaN(old)) {
      return;
    }
    this.heights[index] = NaN;
    this.measuredSum -= old;
    this.measuredCount -= 1;
    for (let i = index + 1; i <= this.n; i += i & -i) {
      this.sumTree[i] -= old;
      this.cntTree[i] -= 1;
    }
  }

  /** Discards all measurements from `from` on. O(n). */
  invalidate(from = 0): void {
    const start = Math.max(0, from);
    if (start >= this.n) {
      return;
    }
    this.heights.fill(NaN, start, this.n);
    this.rebuild();
  }

  /** Top offset of item `index` (= sum of the heights of all items before it). O(log n). */
  offset(index: number): number {
    if (index <= 0) {
      return 0;
    }
    const pos = index >= this.n ? this.n : index;
    let sum = 0;
    let cnt = 0;
    for (let i = pos; i > 0; i -= i & -i) {
      sum += this.sumTree[i];
      cnt += this.cntTree[i];
    }
    return sum + (pos - cnt) * this._estimate;
  }

  /**
   * Index of the item that contains `px`, i.e. the largest `i` with `offset(i) <= px`,
   * clamped to `[0, length - 1]`. Returns 0 for an empty index. O(log n), via binary lifting
   * over both trees at the same time.
   */
  findIndex(px: number): number {
    if (this.n === 0 || px <= 0) {
      return 0;
    }
    const e = this._estimate;
    let pos = 0;
    let accSum = 0;
    let accCnt = 0;
    for (let step = this.topBit; step > 0; step >>= 1) {
      const next = pos + step;
      if (next > this.n) {
        continue;
      }
      const s = accSum + this.sumTree[next];
      const c = accCnt + this.cntTree[next];
      if (s + (next - c) * e <= px) {
        pos = next;
        accSum = s;
        accCnt = c;
      }
    }
    // offset(pos) <= px < offset(pos + 1): `pos` is the item that contains px.
    return pos >= this.n ? this.n - 1 : pos;
  }

  /**
   * Changes the number of items. Existing measurements are kept. Growing within the allocated
   * capacity costs O(k log n) for k new items, so appending rows one page (or one row) at a time
   * stays cheap; the capacity grows by half when it runs out. Shrinking is O(n).
   */
  resize(length: number): void {
    const n = Math.max(0, Math.floor(length));
    const old = this.n;
    if (n === old) {
      return;
    }
    if (n > old && n <= this.capacity) {
      this.growInPlace(n);
    } else if (n > old) {
      this.allocate(old === 0 ? n : Math.max(n, Math.floor(this.capacity * 1.5)), old);
      this.n = n;
      this.rebuild();
    } else {
      // Shrink: forget the measurements beyond the end (everything from `n` on is NaN).
      this.heights.fill(NaN, n, old);
      if (n < this.capacity / 4) this.allocate(n, n);
      this.n = n;
      this.rebuild();
    }
    let top = 1;
    while (top * 2 <= n) {
      top *= 2;
    }
    this.topBit = n > 0 ? top : 0;
  }

  /** New arrays with room for `capacity` items; keeps the first `keep` heights. */
  private allocate(capacity: number, keep: number): void {
    const heights = new Float64Array(capacity).fill(NaN);
    heights.set(this.heights.subarray(0, Math.min(keep, capacity)));
    this.heights = heights;
    this.sumTree = new Float64Array(capacity + 1);
    this.cntTree = new Int32Array(capacity + 1);
    this.capacity = capacity;
  }

  /**
   * Grows to `n` items within the capacity. The new items are unmeasured (their heights are
   * already NaN); only the tree nodes above the old length are filled in: node `j` holds the
   * items `(j - lowbit(j), j]`, of which only those up to the old length can be measured.
   */
  private growInPlace(n: number): void {
    const old = this.n;
    const [sumOld, cntOld] = this.prefix(old);
    for (let j = old + 1; j <= n; j++) {
      const lo = j - (j & -j);
      const [sumLo, cntLo] = lo < old ? this.prefix(lo) : [sumOld, cntOld];
      this.sumTree[j] = sumOld - sumLo;
      this.cntTree[j] = cntOld - cntLo;
    }
    this.n = n;
  }

  /** Sum and count of the measured heights of the items `[0, pos)`, from the trees. */
  private prefix(pos: number): [number, number] {
    let sum = 0;
    let cnt = 0;
    for (let i = pos; i > 0; i -= i & -i) {
      sum += this.sumTree[i];
      cnt += this.cntTree[i];
    }
    return [sum, cnt];
  }

  /** Rebuilds both trees from `heights` in O(n). */
  private rebuild(): void {
    const n = this.n;
    const sumTree = this.sumTree;
    const cntTree = this.cntTree;
    sumTree.fill(0);
    cntTree.fill(0);
    let measuredSum = 0;
    let measuredCount = 0;
    for (let i = 0; i < n; i++) {
      const h = this.heights[i];
      if (!Number.isNaN(h)) {
        sumTree[i + 1] = h;
        cntTree[i + 1] = 1;
        measuredSum += h;
        measuredCount++;
      }
    }
    for (let i = 1; i <= n; i++) {
      const parent = i + (i & -i);
      if (parent <= n) {
        sumTree[parent] += sumTree[i];
        cntTree[parent] += cntTree[i];
      }
    }
    this.measuredSum = measuredSum;
    this.measuredCount = measuredCount;
  }

  private static sanitizeEstimate(value: number): number {
    return Number.isFinite(value) && value > 0 ? value : 1;
  }
}
