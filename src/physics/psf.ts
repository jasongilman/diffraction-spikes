import type { PsfOptions, PsfResult, TelescopeConfig } from '../config/types';
import { fftColumns, fftRows, isPowerOfTwo } from './fft';
import { rasterizePupil } from './pupil';

export const DEFAULT_PSF_OPTIONS: Required<PsfOptions> = {
  pupilSize: 256,
  pad: 4,
  cropSize: 512,
  supersample: 4,
  bandwidth: 0,
  bandSamples: 15,
};

/** Largest fractional bandwidth accepted (the band then runs from 0.25 λ0 to 1.75 λ0). */
export const MAX_BANDWIDTH = 1.5;

/**
 * Relative wavelengths q = λ/λ0 sampled across a flat band of fractional
 * width `bandwidth`: the midpoints of `samples` equal sub-bands, so they
 * average to 1. A bandwidth of 0 gives [1].
 */
export function bandWavelengths(bandwidth: number, samples: number): number[] {
  if (!(bandwidth > 0)) return [1];
  const b = Math.min(bandwidth, MAX_BANDWIDTH);
  const n = Math.max(1, Math.floor(samples));
  return Array.from({ length: n }, (_, k) => 1 + b * ((k + 0.5) / n - 0.5));
}

/**
 * Fraunhofer (far-field) PSF: the image of a point source is |FT(pupil)|².
 *
 * The pupil (pupilSize pixels across the diameter D) is zero-padded to
 * N = pupilSize·pad, so one PSF pixel is λ/(pad·D). Because the raster row index
 * runs along −y in both the pupil and the PSF, and |F|² is centrosymmetric for a
 * real pupil, the PSF array needs no flips: a vane along u produces a spike
 * along its normal n (θ + 90°), as the tests verify.
 *
 * Broadband light (options.bandwidth > 0): the pupil is achromatic, so the PSF
 * at wavelength λ = q·λ0 is the λ0 PSF stretched outward by q in angle:
 * I_λ(θ) = I_λ0(θ/q) / q², with the 1/q² keeping each wavelength's energy the
 * same. The λ0 PSF is computed once, over a crop wide enough for the shortest
 * wavelength (which reads out to cropSize/2 / q_min pixels), and each
 * wavelength's copy is resampled bilinearly into the output crop and summed
 * (pulled for q ≥ 1, pushed for q < 1; both keep each wavelength's energy).
 * Pixels stay λ0/(pad·D). A single wavelength takes the original path
 * unchanged.
 */
export function computePsf(config: TelescopeConfig, options?: PsfOptions): PsfResult {
  const opts = { ...DEFAULT_PSF_OPTIONS, ...options };
  const { pupilSize: p, pad, supersample } = opts;
  if (!isPowerOfTwo(p)) throw new Error(`pupilSize ${p} must be a power of two`);
  if (!isPowerOfTwo(pad)) throw new Error(`pad ${pad} must be a power of two`);
  const n = p * pad;
  const crop = Math.max(1, Math.min(Math.floor(opts.cropSize), n));
  const qs = bandWavelengths(opts.bandwidth, opts.bandSamples);

  const pupil = rasterizePupil(config, p, supersample);

  if (qs.length === 1 && qs[0] === 1) {
    const { data, sum, totalEnergy } = monochromatic(pupil, p, n, crop);
    return finish(data, sum, totalEnergy > 0 ? Math.min(1, sum / totalEnergy) : 0, crop, pad, pupil, p);
  }

  // The λ0 PSF over a crop reaching cropSize/2 / q_min (+2 px for bilinear
  // interpolation), as a fraction of the total energy per pixel. Light from
  // outside it would land outside the output crop at every wavelength.
  const half = Math.floor(crop / 2);
  const qMin = Math.min(...qs);
  const inner = Math.min(n, 2 * Math.ceil(half / qMin + 2));
  const base = monochromatic(pupil, p, n, inner);
  const src = base.data;
  if (base.totalEnergy > 0) {
    const s = 1 / base.totalEnergy;
    for (let i = 0; i < src.length; i++) src[i] *= s;
  }

  // The PSF of a real pupil is point-symmetric about the axis, and so is each
  // resampled copy. Resample only rows 0..half of an odd m × m grid centred
  // on the axis, then fill the crop's lower rows from their mirror images.
  const m = 2 * half + 1;
  const rows = half + 1;
  const out = new Float64Array(m * rows);
  const w = 1 / qs.length;
  for (const q of qs) {
    if (q >= 1) pull(src, inner, out, m, rows, q, w);
    else push(src, inner, out, m, rows, q, w);
  }

  const data = new Float32Array(crop * crop);
  let sum = 0;
  for (let y = 0; y < crop; y++) {
    for (let x = 0; x < crop; x++) {
      const v = y <= half ? out[y * m + x] : out[(2 * half - y) * m + (2 * half - x)];
      data[y * crop + x] = v;
      sum += v;
    }
  }
  // Each wavelength carries 1/N of the energy and the resampling keeps it, so
  // the sum is the band-averaged fraction of the energy inside the crop.
  return finish(data, sum, Math.min(1, sum), crop, pad, pupil, p);
}

/**
 * Add w × the λ0 PSF `src` (inner × inner, axis at inner/2) stretched by q ≥ 1
 * into the first `rows` rows of `out` (m wide, axis at floor(m/2) in both
 * directions): each output pixel at offset d
 * reads src at d/q by bilinear interpolation. The interpolation weights each
 * source pixel hands out are normalised to sum to 1 (about 1/q² per output
 * pixel), so its energy is kept exactly; plain 1/q² weights overcount the
 * core by a few percent when the output grid lands on its peak. The map is
 * separable, so weights are set once per column (rows use the same offsets).
 */
function pull(src: Float32Array, inner: number, out: Float64Array, m: number, rows: number, q: number, w: number): void {
  const half = Math.floor(m / 2);
  const ic = Math.floor(inner / 2);
  // Total weight each source index receives along one axis, over enough
  // output pixels beyond the crop that every contributing index is complete.
  const total = new Float64Array(inner);
  const margin = Math.ceil(q) + 2;
  for (let j = -margin; j < m + margin; j++) {
    const s = ic + (j - half) / q;
    const i = Math.floor(s);
    const f = s - i;
    if (i >= 0 && i < inner) total[i] += 1 - f;
    if (i + 1 >= 0 && i + 1 < inner) total[i + 1] += f;
  }
  const i0 = new Int32Array(m);
  const wa = new Float64Array(m);
  const wb = new Float64Array(m);
  const ok = new Uint8Array(m);
  for (let j = 0; j < m; j++) {
    const s = ic + (j - half) / q;
    const i = Math.floor(s);
    const f = s - i;
    i0[j] = i;
    ok[j] = i >= 0 && i + 1 < inner ? 1 : 0;
    if (!ok[j]) continue;
    wa[j] = (1 - f) / total[i];
    wb[j] = f / total[i + 1];
  }
  for (let y = 0; y < rows; y++) {
    if (!ok[y]) continue;
    const r0 = i0[y] * inner;
    const r1 = r0 + inner;
    const wy0 = w * wa[y];
    const wy1 = w * wb[y];
    const o = y * m;
    for (let x = 0; x < m; x++) {
      if (!ok[x]) continue;
      const c = i0[x];
      const a = src[r0 + c] * wa[x] + src[r0 + c + 1] * wb[x];
      const b = src[r1 + c] * wa[x] + src[r1 + c + 1] * wb[x];
      out[o + x] += wy0 * a + wy1 * b;
    }
  }
}

/**
 * Add w × the λ0 PSF shrunk by q < 1 into `out` (as pull): the same bilinear map, run
 * the other way. Each source pixel at offset d moves to d·q and its energy is
 * shared among the four output pixels around that point. Reading at d/q would
 * point-sample a core that is now narrower than a pixel and overcount its
 * energy (by about 4% for a 25% band and 9% for 73%); pushing keeps it exactly.
 */
function push(src: Float32Array, inner: number, out: Float64Array, m: number, rows: number, q: number, w: number): void {
  const half = Math.floor(m / 2);
  const ic = Math.floor(inner / 2);
  const t0 = new Int32Array(inner);
  const g0 = new Float64Array(inner);
  for (let j = 0; j < inner; j++) {
    const t = half + (j - ic) * q;
    const i = Math.floor(t);
    t0[j] = i;
    g0[j] = t - i;
  }
  // Source indices whose splat touches the grid; light from the rest (and
  // the out-of-range half of an edge splat) falls outside it and is dropped.
  let lo = 0;
  while (lo < inner && t0[lo] < -1) lo++;
  let hi = inner - 1;
  while (hi >= lo && t0[hi] >= m) hi--;
  let yHi = hi;
  while (yHi >= lo && t0[yHi] >= rows) yHi--;
  // Separable: splat each source row horizontally into `row`, then splat
  // that row vertically into `out`.
  const row = new Float64Array(m + 2); // index + 1, so -1 and m fit
  for (let y = lo; y <= yHi; y++) {
    row.fill(0);
    const srow = y * inner;
    let any = false;
    for (let x = lo; x <= hi; x++) {
      const v = src[srow + x];
      if (v === 0) continue;
      any = true;
      const t = t0[x] + 1;
      row[t] += v * (1 - g0[x]);
      row[t + 1] += v * g0[x];
    }
    if (!any) continue;
    const ty = t0[y];
    const gy = g0[y];
    for (let dy = 0; dy < 2; dy++) {
      const yy = ty + dy;
      if (yy < 0 || yy >= rows) continue;
      const wy = w * (dy ? gy : 1 - gy);
      const o = yy * m;
      for (let x = 0; x < m; x++) out[o + x] += wy * row[x + 1];
    }
  }
}

/** Normalise a crop to sum 1 and package it. */
function finish(
  data: Float32Array,
  sum: number,
  enclosedFraction: number,
  crop: number,
  pad: number,
  pupil: Float32Array,
  p: number,
): PsfResult {
  let peak = 0;
  if (sum > 0) {
    const s = 1 / sum;
    for (let i = 0; i < data.length; i++) {
      const v = data[i] * s;
      data[i] = v;
      if (v > peak) peak = v;
    }
  }
  return { size: crop, data, peak, pixelScale: 1 / pad, pupil, pupilSize: p, enclosedFraction };
}

/**
 * Unnormalised |F|² of the pupil embedded in an n × n field, cropped to the
 * central crop × crop pixels (optical axis at (crop/2, crop/2)), with its sum
 * and the total energy of the whole field.
 */
function monochromatic(
  pupil: Float32Array,
  p: number,
  n: number,
  crop: number,
): { data: Float32Array; sum: number; totalEnergy: number } {
  // Embed the pupil in the centre of the N x N field. Placement only adds a
  // phase ramp to F, so |F|² (and hence the peak position) is unaffected.
  const re = new Float64Array(n * n);
  const im = new Float64Array(n * n);
  const o = (n - p) / 2;
  let pupilPower = 0;
  for (let y = 0; y < p; y++) {
    const dst = (y + o) * n + o;
    for (let x = 0; x < p; x++) {
      const v = pupil[y * p + x];
      re[dst + x] = v;
      pupilPower += v * v;
    }
  }

  // Parseval: Σ|F|² = N² Σ|f|², so total energy is known without
  // transforming every column.
  const totalEnergy = n * n * pupilPower;

  // Row pass: only the pupil rows are non-zero.
  fftRows(re, im, n, o, o + p);

  // fftshift maps unshifted index k to (k + N/2) mod N. The crop covers
  // shifted indices [N/2 - crop/2, N/2 - crop/2 + crop), so the optical axis
  // (k = 0) lands at crop pixel (crop/2, crop/2).
  const half = n / 2;
  const start = half - Math.floor(crop / 2);
  const unshift = (j: number) => (j + half) % n; // shifted → unshifted (N even)
  const cols: number[] = [];
  for (let j = 0; j < crop; j++) cols.push(unshift(start + j));
  fftColumns(re, im, n, cols);

  const data = new Float32Array(crop * crop);
  let sum = 0;
  for (let cy = 0; cy < crop; cy++) {
    const row = unshift(start + cy) * n;
    for (let cx = 0; cx < crop; cx++) {
      const k = row + cols[cx];
      const v = re[k] * re[k] + im[k] * im[k];
      data[cy * crop + cx] = v;
      sum += v;
    }
  }
  return { data, sum, totalEnergy };
}
