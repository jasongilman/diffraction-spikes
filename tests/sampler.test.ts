import { describe, expect, it } from 'vitest';
import { AliasSampler, mulberry32 } from '../src/physics/sampler';

describe('mulberry32', () => {
  it('is deterministic per seed and in [0,1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);
    const sa = Array.from({ length: 1000 }, a);
    expect(Array.from({ length: 1000 }, b)).toEqual(sa);
    expect(Array.from({ length: 1000 }, c)).not.toEqual(sa);
    expect(sa.every((v) => v >= 0 && v < 1)).toBe(true);
  });
});

describe('AliasSampler', () => {
  it('reproduces the weight distribution', () => {
    const weights = [1, 0, 5, 2.5, 0, 0.1, 10, 3, 0, 7];
    const total = weights.reduce((a, b) => a + b, 0);
    const s = new AliasSampler(weights);
    expect(s.size).toBe(weights.length);
    const N = 1_000_000;
    const idx = s.sample(N, mulberry32(1));
    const counts = new Array(weights.length).fill(0);
    for (const i of idx) counts[i]++;
    let chi2 = 0;
    weights.forEach((w, i) => {
      if (w === 0) {
        expect(counts[i]).toBe(0);
        return;
      }
      const expected = (N * w) / total;
      chi2 += (counts[i] - expected) ** 2 / expected;
      expect(Math.abs(counts[i] / expected - 1)).toBeLessThan(0.05);
    });
    // 6 degrees of freedom; P(χ² > 22.5) ≈ 0.001.
    expect(chi2).toBeLessThan(22.5);
  });

  it('never samples zero-weight bins in a large sparse array', () => {
    const w = new Float32Array(10_000);
    for (let i = 0; i < w.length; i += 7) w[i] = 1e-6 + (i % 13);
    const s = new AliasSampler(w);
    const out = new Uint32Array(200_000);
    const idx = s.sample(out.length, mulberry32(9), out);
    expect(idx).toBe(out);
    for (const i of idx) expect(w[i]).toBeGreaterThan(0);
  });

  it('accumulate() matches sample() for the same random stream', () => {
    const w = [3, 0, 1, 6, 0.5];
    const s = new AliasSampler(w);
    const direct = new Uint32Array(w.length);
    s.accumulate(direct, 50_000, mulberry32(5));
    const viaIdx = new Uint32Array(w.length);
    for (const i of s.sample(50_000, mulberry32(5))) viaIdx[i]++;
    expect(Array.from(direct)).toEqual(Array.from(viaIdx));
    expect(direct[1]).toBe(0);
  });

  it('rejects all-zero weights', () => {
    expect(() => new AliasSampler([0, 0])).toThrow();
  });
});
