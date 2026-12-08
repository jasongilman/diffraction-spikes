import type { PsfOptions, PsfResult, TelescopeConfig } from '../config/types';
import { fftColumns, fftRows, isPowerOfTwo } from './fft';
import { rasterizePupil } from './pupil';

export const DEFAULT_PSF_OPTIONS: Required<PsfOptions> = {
  pupilSize: 256,
  pad: 4,
  cropSize: 512,
  supersample: 4,
};

/**
 * Fraunhofer (far-field) PSF: the image of a point source is |FT(pupil)|².
 *
 * The pupil (pupilSize pixels across the diameter D) is zero-padded to
 * N = pupilSize·pad, so one PSF pixel is λ/(pad·D). Because the raster row index
 * runs along −y in both the pupil and the PSF, and |F|² is centrosymmetric for a
 * real pupil, the PSF array needs no flips: a vane along u produces a spike
 * along its normal n (θ + 90°), as the tests verify.
 */
export function computePsf(config: TelescopeConfig, options?: PsfOptions): PsfResult {
  const opts = { ...DEFAULT_PSF_OPTIONS, ...options };
  const { pupilSize: p, pad, supersample } = opts;
  if (!isPowerOfTwo(p)) throw new Error(`pupilSize ${p} must be a power of two`);
  if (!isPowerOfTwo(pad)) throw new Error(`pad ${pad} must be a power of two`);
  const n = p * pad;
  const crop = Math.max(1, Math.min(Math.floor(opts.cropSize), n));

  const pupil = rasterizePupil(config, p, supersample);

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

  let peak = 0;
  if (sum > 0) {
    const s = 1 / sum;
    for (let i = 0; i < data.length; i++) {
      const v = data[i] * s;
      data[i] = v;
      if (v > peak) peak = v;
    }
  }

  return {
    size: crop,
    data,
    peak,
    pixelScale: 1 / pad,
    pupil,
    pupilSize: p,
    enclosedFraction: totalEnergy > 0 ? Math.min(1, sum / totalEnergy) : 0,
  };
}
