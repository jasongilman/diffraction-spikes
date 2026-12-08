import { describe, expect, it } from 'vitest';
import { fft1d, fft2d, isPowerOfTwo } from '../src/physics/fft';
import { mulberry32 } from '../src/physics/sampler';

function naiveDft(re: Float64Array, im: Float64Array): [Float64Array, Float64Array] {
  const n = re.length;
  const or = new Float64Array(n);
  const oi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < n; j++) {
      const a = (-2 * Math.PI * j * k) / n;
      or[k] += re[j] * Math.cos(a) - im[j] * Math.sin(a);
      oi[k] += re[j] * Math.sin(a) + im[j] * Math.cos(a);
    }
  }
  return [or, oi];
}

function randomComplex(n: number, seed: number): [Float64Array, Float64Array] {
  const rng = mulberry32(seed);
  const re = Float64Array.from({ length: n }, () => rng() * 2 - 1);
  const im = Float64Array.from({ length: n }, () => rng() * 2 - 1);
  return [re, im];
}

function maxDiff(a: Float64Array, b: Float64Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

describe('fft', () => {
  it('isPowerOfTwo', () => {
    expect([1, 2, 4, 1024].every(isPowerOfTwo)).toBe(true);
    expect([0, 3, 6, -4, 2.5].some(isPowerOfTwo)).toBe(false);
  });

  it.each([8, 16, 64])('matches a naive DFT for n=%i', (n) => {
    const [re, im] = randomComplex(n, n);
    const [er, ei] = naiveDft(re, im);
    fft1d(re, im);
    expect(maxDiff(re, er)).toBeLessThan(1e-10);
    expect(maxDiff(im, ei)).toBeLessThan(1e-10);
  });

  it('inverse round-trips', () => {
    const [re, im] = randomComplex(256, 7);
    const r0 = re.slice();
    const i0 = im.slice();
    fft1d(re, im);
    fft1d(re, im, true);
    expect(maxDiff(re, r0)).toBeLessThan(1e-12);
    expect(maxDiff(im, i0)).toBeLessThan(1e-12);
  });

  it('satisfies Parseval (Σ|X|² = n Σ|x|²)', () => {
    const n = 512;
    const [re, im] = randomComplex(n, 3);
    let e0 = 0;
    for (let i = 0; i < n; i++) e0 += re[i] ** 2 + im[i] ** 2;
    fft1d(re, im);
    let e1 = 0;
    for (let i = 0; i < n; i++) e1 += re[i] ** 2 + im[i] ** 2;
    expect(e1 / (n * e0)).toBeCloseTo(1, 12);
  });

  it('rejects non-power-of-two lengths', () => {
    expect(() => fft1d(new Float64Array(6), new Float64Array(6))).toThrow();
  });

  it('2D matches a naive 2D DFT for n=8', () => {
    const n = 8;
    const [re, im] = randomComplex(n * n, 11);
    const er = new Float64Array(n * n);
    const ei = new Float64Array(n * n);
    for (let ky = 0; ky < n; ky++) {
      for (let kx = 0; kx < n; kx++) {
        let sr = 0;
        let si = 0;
        for (let y = 0; y < n; y++) {
          for (let x = 0; x < n; x++) {
            const a = (-2 * Math.PI * (kx * x + ky * y)) / n;
            const c = Math.cos(a);
            const s = Math.sin(a);
            sr += re[y * n + x] * c - im[y * n + x] * s;
            si += re[y * n + x] * s + im[y * n + x] * c;
          }
        }
        er[ky * n + kx] = sr;
        ei[ky * n + kx] = si;
      }
    }
    const r0 = re.slice();
    fft2d(re, im, n);
    expect(maxDiff(re, er)).toBeLessThan(1e-10);
    expect(maxDiff(im, ei)).toBeLessThan(1e-10);
    fft2d(re, im, n, true);
    expect(maxDiff(re, r0)).toBeLessThan(1e-12);
  });
});
