import type { PsfResult, StretchMode } from '../config/types';
import { AliasSampler, mulberry32 } from '../physics/sampler';
import { STAR_LUT } from './colormap';
import { stretch } from './stretch';

export interface SensorViewOptions {
  seed?: number;
}

/**
 * Photon count used to scale the expected image before any photons have
 * arrived. The expected image is the PSF times the number of photons, so it
 * depends on exposure depth through the stretch; with zero photons we show it
 * as a deep exposure (a million photons) so the converged spike pattern is
 * visible, rather than a near-linear view where only the core shows.
 */
const EXPECTED_REFERENCE_PHOTONS = 1e6;

/** Largest maxCount for which photon mode uses a count → colour-index table. */
const MAX_COUNT_LUT = 1 << 16;

/** Candidate scale-bar lengths, in λ/D. */
const NICE_LENGTHS = [1, 2, 5, 10, 20, 50, 100, 200, 500];

/**
 * Simulated sensor: photons are drawn one at a time from the PSF (which is the
 * probability distribution of where each photon lands) and accumulated into a
 * per-pixel count histogram, so the image builds up with real shot noise.
 */
export class SensorView {
  stretchMode: StretchMode = 'asinh';
  softening = 1;
  showExpected = false;

  private readonly canvas: HTMLCanvasElement;
  private readonly rng: () => number;
  private ctx: CanvasRenderingContext2D | null | undefined;
  private psf: PsfResult | null = null;
  private sampler: AliasSampler | null = null;
  private counts = new Uint32Array(0);
  private maxCount = 0;
  private count = 0;
  private sampleBuf = new Uint32Array(0);
  private image: ImageData | null = null;
  /** Colour index (0..255) per count value 0..maxCount, for photon mode. */
  private countLut = new Uint8Array(0);
  private countLutKey = '';

  constructor(canvas: HTMLCanvasElement, options: SensorViewOptions = {}) {
    this.canvas = canvas;
    this.rng = mulberry32(options.seed ?? 1);
  }

  get photonCount(): number {
    return this.count;
  }

  /** Install a new PSF: builds alias sampler, clears histogram. */
  setPsf(psf: PsfResult): void {
    this.psf = psf;
    this.sampler = new AliasSampler(psf.data);
    const n = psf.size * psf.size;
    if (this.counts.length !== n) this.counts = new Uint32Array(n);
    if (this.canvas.width !== psf.size) this.canvas.width = psf.size;
    if (this.canvas.height !== psf.size) this.canvas.height = psf.size;
    if (this.image && this.image.width !== psf.size) this.image = null;
    this.reset();
  }

  /** Sample n photons into the histogram (no-op until a PSF is set). */
  addPhotons(n: number): void {
    const sampler = this.sampler;
    n = Math.floor(n);
    if (!sampler || !(n > 0)) return;
    if (this.sampleBuf.length < n) this.sampleBuf = new Uint32Array(Math.max(n, this.sampleBuf.length * 2));
    const idx = sampler.sample(n, this.rng, this.sampleBuf);
    const counts = this.counts;
    let max = this.maxCount;
    for (let i = 0; i < n; i++) {
      const c = ++counts[idx[i]];
      if (c > max) max = c;
    }
    this.maxCount = max;
    this.count += n;
  }

  /** Clear the histogram, keep the PSF. */
  reset(): void {
    this.counts.fill(0);
    this.maxCount = 0;
    this.count = 0;
  }

  /** Draw to the canvas (backing store is the PSF crop size; CSS scales it). */
  render(): void {
    if (this.ctx === undefined) this.ctx = this.canvas.getContext('2d');
    const ctx = this.ctx;
    if (!ctx) return;
    const psf = this.psf;
    if (!psf) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    const size = psf.size;
    if (!this.image || this.image.width !== size) this.image = ctx.createImageData(size, size);
    const px = this.image.data;

    if (this.showExpected) this.fillExpected(psf, px);
    else this.fillPhotons(px);

    ctx.putImageData(this.image, 0, 0);
    this.drawScaleBar(ctx, size, psf.pixelScale);
  }

  /** Photon mode: v = count, vmax = maxCount, softening in photon counts. */
  private fillPhotons(px: Uint8ClampedArray): void {
    const counts = this.counts;
    const max = this.maxCount;
    const mode = this.stretchMode;
    const s = this.softening;
    if (max <= MAX_COUNT_LUT) {
      const lut = this.ensureCountLut(max, mode, s);
      for (let i = 0, n = counts.length; i < n; i++) writeColor(px, i, lut[counts[i]]);
    } else {
      for (let i = 0, n = counts.length; i < n; i++) {
        writeColor(px, i, toIndex(stretch(counts[i], max, mode, s)));
      }
    }
  }

  /**
   * Expected mode: the mean image after N photons, v = psf·N, vmax = peak·N,
   * with the same softening in photon units, so it is directly comparable to
   * the photon histogram at the same exposure (N = photonCount, or a deep
   * reference exposure when no photons have been collected yet).
   */
  private fillExpected(psf: PsfResult, px: Uint8ClampedArray): void {
    const N = this.count > 0 ? this.count : EXPECTED_REFERENCE_PHOTONS;
    const data = psf.data;
    const vmax = psf.peak * N;
    const mode = this.stretchMode;
    const s = this.softening;
    for (let i = 0, n = data.length; i < n; i++) {
      writeColor(px, i, toIndex(stretch(data[i] * N, vmax, mode, s)));
    }
  }

  private ensureCountLut(max: number, mode: StretchMode, s: number): Uint8Array {
    const key = `${max}|${mode}|${s}`;
    if (key !== this.countLutKey) {
      if (this.countLut.length < max + 1) {
        this.countLut = new Uint8Array(Math.min(MAX_COUNT_LUT + 1, Math.max(max + 1, this.countLut.length * 2, 256)));
      }
      for (let c = 0; c <= max; c++) this.countLut[c] = toIndex(stretch(c, max, mode, s));
      this.countLutKey = key;
    }
    return this.countLut;
  }

  /** Scale bar in the bottom-left, a "nice" length about 20% of the image width. */
  private drawScaleBar(ctx: CanvasRenderingContext2D, size: number, pixelScale: number): void {
    if (!(pixelScale > 0)) return;
    const target = 0.2 * size;
    let bestLen = NICE_LENGTHS[0];
    let bestErr = Infinity;
    for (const len of NICE_LENGTHS) {
      const err = Math.abs(Math.log(len / pixelScale / target));
      if (err < bestErr) {
        bestErr = err;
        bestLen = len;
      }
    }
    const barPx = bestLen / pixelScale;
    const margin = Math.round(size * 0.05);
    const x0 = margin;
    const y0 = size - margin;
    const fontPx = Math.max(10, Math.round(size * 0.04));

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = Math.max(2, size * 0.006);
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    ctx.lineWidth = Math.max(1.5, size * 0.005);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + barPx, y0);
    ctx.stroke();
    ctx.font = `${fontPx}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${bestLen} λ/D`, x0, y0 - ctx.lineWidth - fontPx * 0.25);
    ctx.restore();
  }
}

function toIndex(t: number): number {
  const i = (t * 255 + 0.5) | 0;
  return i > 255 ? 255 : i < 0 ? 0 : i;
}

function writeColor(px: Uint8ClampedArray, i: number, ci: number): void {
  const o = i << 2;
  const l = ci * 3;
  px[o] = STAR_LUT[l];
  px[o + 1] = STAR_LUT[l + 1];
  px[o + 2] = STAR_LUT[l + 2];
  px[o + 3] = 255;
}
