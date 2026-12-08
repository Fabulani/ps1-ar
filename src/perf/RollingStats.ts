/**
 * Percentile of an ascending-sorted sample list by the NEAREST-RANK method: the value at rank ceil(p/100 * n) (1-based),
 * clamped to 1..n. The result is always one of the measured samples, there is no interpolation, and p0 is the minimum.
 * Chosen over interpolated percentiles because a frame time that nobody measured would be misleading, and because it is
 * the definition people reproduce by hand from the CSV. NaN for no samples.
 */
export function percentileNearestRank(sortedAscending: ArrayLike<number>, p: number): number {
  const n = sortedAscending.length;
  if (n === 0) return Number.NaN;
  const rank = Math.min(n, Math.max(1, Math.ceil((p / 100) * n)));
  return sortedAscending[rank - 1]!;
}

/** p-th percentile (nearest rank) of unsorted samples; the input is not modified. */
export function percentile(values: ArrayLike<number>, p: number): number {
  return percentileNearestRank(Float64Array.from(values).sort(), p);
}

/**
 * Fixed-capacity ring buffer of the newest `capacity` samples with nearest-rank percentiles (see
 * {@link percentileNearestRank}) and the mean. Pushing never allocates; a query sorts a reused scratch copy, so the
 * ring stays in arrival order. Non-finite values are ignored. Statistics of an empty window are NaN.
 */
export class RollingStats {
  private readonly ring: Float64Array;
  private readonly scratch: Float64Array;
  private head = 0;
  private n = 0;

  constructor(readonly capacity = 300) {
    if (!(capacity >= 1) || !Number.isInteger(capacity)) throw new RangeError(`capacity must be an integer >= 1, got ${capacity}`);
    this.ring = new Float64Array(capacity);
    this.scratch = new Float64Array(capacity);
  }

  get count(): number {
    return this.n;
  }

  push(value: number): void {
    if (!Number.isFinite(value)) return;
    this.ring[this.head] = value;
    this.head = (this.head + 1) % this.capacity;
    if (this.n < this.capacity) this.n++;
  }

  percentile(p: number): number {
    if (this.n === 0) return Number.NaN;
    const s = this.scratch.subarray(0, this.n);
    s.set(this.n < this.capacity ? this.ring.subarray(0, this.n) : this.ring);
    s.sort();
    return percentileNearestRank(s, p);
  }

  p50(): number {
    return this.percentile(50);
  }

  p95(): number {
    return this.percentile(95);
  }

  sum(): number {
    let s = 0;
    for (let i = 0; i < this.n; i++) s += this.ring[i]!;
    return s;
  }

  mean(): number {
    return this.n === 0 ? Number.NaN : this.sum() / this.n;
  }

  clear(): void {
    this.head = 0;
    this.n = 0;
  }
}
