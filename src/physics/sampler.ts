/** Seeded PRNG (mulberry32), returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Walker alias-method sampler over a non-negative weight array (Vose's
 * construction). O(n) build, O(1) per sample: pick a column uniformly, then
 * keep it with probability prob[i] or take its alias.
 * Negative or non-finite weights are treated as zero; zero-weight entries are
 * never returned.
 */
export class AliasSampler {
  readonly size: number;
  private readonly prob: Float64Array;
  private readonly alias: Uint32Array;

  constructor(weights: ArrayLike<number>) {
    const n = weights.length;
    if (n === 0) throw new Error('AliasSampler: empty weight array');
    let total = 0;
    let maxIdx = 0;
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const v = weights[i];
      w[i] = Number.isFinite(v) && v > 0 ? v : 0;
      total += w[i];
      if (w[i] > w[maxIdx]) maxIdx = i;
    }
    if (!(total > 0) || !Number.isFinite(total)) {
      throw new Error('AliasSampler: weights must have a positive finite sum');
    }

    this.size = n;
    const prob = new Float64Array(n);
    const alias = new Uint32Array(n);
    const scaled = new Float64Array(n);
    const small = new Uint32Array(n);
    const large = new Uint32Array(n);
    let ns = 0;
    let nl = 0;
    for (let i = 0; i < n; i++) {
      scaled[i] = (w[i] * n) / total;
      if (scaled[i] < 1) small[ns++] = i;
      else large[nl++] = i;
    }
    while (ns > 0 && nl > 0) {
      const s = small[--ns];
      const l = large[--nl];
      prob[s] = scaled[s];
      alias[s] = l;
      scaled[l] = scaled[l] + scaled[s] - 1;
      if (scaled[l] < 1) small[ns++] = l;
      else large[nl++] = l;
    }
    // Leftovers have scaled ≈ 1 up to rounding. A zero-weight leftover (only
    // possible through rounding) must never be returned, so alias it away.
    while (nl > 0) {
      const l = large[--nl];
      prob[l] = 1;
      alias[l] = l;
    }
    while (ns > 0) {
      const s = small[--ns];
      if (w[s] > 0) {
        prob[s] = 1;
        alias[s] = s;
      } else {
        prob[s] = 0;
        alias[s] = maxIdx;
      }
    }
    this.prob = prob;
    this.alias = alias;
  }

  /**
   * Fill `out` (or a new array) with `count` sampled indices. Returns `out`
   * itself when its length is exactly `count`, a view of its first `count`
   * entries when longer, and a new array when it is missing or too short.
   */
  sample(count: number, rng: () => number, out?: Uint32Array): Uint32Array {
    const res =
      out === undefined || out.length < count
        ? new Uint32Array(count)
        : out.length === count
          ? out
          : out.subarray(0, count);
    const n = this.size;
    const { prob, alias } = this;
    for (let k = 0; k < count; k++) {
      const u = rng() * n;
      let i = Math.floor(u);
      if (i >= n) i = n - 1;
      res[k] = u - i < prob[i] ? i : alias[i];
    }
    return res;
  }

  /**
   * Draw `count` samples and add one to `counts[index]` for each, without an
   * intermediate index buffer (the hot loop of the photon stream).
   * `counts` must have at least `size` entries.
   */
  accumulate(counts: Uint32Array, count: number, rng: () => number): void {
    const n = this.size;
    const { prob, alias } = this;
    for (let k = 0; k < count; k++) {
      const u = rng() * n;
      let i = u | 0;
      if (i >= n) i = n - 1;
      counts[u - i < prob[i] ? i : alias[i]]++;
    }
  }
}
