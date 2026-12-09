import type { PsfResult, StretchMode } from '../config/types';
import { AliasSampler, mulberry32 } from '../physics/sampler';
import { STAR_LUT } from './colormap';
import { stretch } from './stretch';

export interface SensorViewOptions {
  seed?: number;
}

/**
 * Default white level, as a fraction of the expected peak (core) count. A real
 * long exposure of a bright star saturates the core: that is what lets the
 * faint spike wings, at around 1e-4 of the peak per pixel, show at all. The
 * display does the same: counts at or above whiteLevel × peak are white.
 */
export const DEFAULT_WHITE_LEVEL = 2.5e-4;
export const WHITE_LEVEL_LIMITS = { min: 1e-5, max: 1 } as const;
/** The white point never drops below this many photons, so single photons are not saturated. */
const MIN_WHITE_COUNT = 2;
/**
 * The stretch's softening never drops below white / DISPLAY_RANGE, so the
 * displayed dynamic range stays fixed as the exposure deepens: the image
 * converges to the expected PSF's look instead of the faint halo creeping up
 * toward the spikes. Early on, the `softening` floor (in photons) applies.
 */
const DISPLAY_RANGE = 60;

/**
 * The expected (noise-free) image is the PSF times an exposure in photons; it
 * is shown at the current exposure but at least this deep, so the converged
 * spike pattern is visible even before many photons have arrived.
 */
export const EXPECTED_MIN_PHOTONS = 1e7;

/** Largest white point for which photon mode uses a count → colour-index table. */
const MAX_COUNT_LUT = 1 << 16;

/** Candidate scale-bar lengths, in the scale unit. */
const NICE_LENGTHS = [1, 2, 5, 10, 20, 50, 100, 200, 500];

/**
 * Simulated sensor: photons are drawn one at a time from the PSF (which is the
 * probability distribution of where each photon lands) and accumulated into a
 * per-pixel count histogram, so the image builds up with real shot noise.
 */
export class SensorView {
  stretchMode: StretchMode = 'asinh';
  /** Minimum asinh/log softening, in photon counts (see DISPLAY_RANGE). */
  softening = 1;
  /** White point as a fraction of the expected peak count (see DEFAULT_WHITE_LEVEL). */
  whiteLevel = DEFAULT_WHITE_LEVEL;
  showExpected = false;
  /**
   * Directions (degrees CCW from +x, image up = +y) to mark with ticks at the
   * image edge, e.g. where the highlighted vane's spike points. Only the
   * outermost few pixels are covered, never the spike itself.
   */
  markerAngles: number[] = [];
  markerColor = '#ff5c9d';
  /** Per-marker colours (markerAngles[i] uses markerColors[i]); markerColor where absent. */
  markerColors: string[] = [];
  /**
   * Scale bar unit and its size per λ/D. The default is λ/D itself; the
   * camera tab shows µm on the sensor (λ·N per λ/D).
   */
  scaleUnit = 'λ/D';
  scalePerLambdaOverD = 1;

  private readonly canvas: HTMLCanvasElement;
  private readonly rng: () => number;
  private ctx: CanvasRenderingContext2D | null | undefined;
  private psf: PsfResult | null = null;
  private sampler: AliasSampler | null = null;
  private counts = new Uint32Array(0);
  private count = 0;
  private image: ImageData | null = null;
  /** Colour index (0..255) per count value 0..white point, for photon mode. */
  private countLut = new Uint8Array(0);
  private countLutKey = '';

  constructor(canvas: HTMLCanvasElement, options: SensorViewOptions = {}) {
    this.canvas = canvas;
    this.rng = mulberry32(options.seed ?? 1);
  }

  get photonCount(): number {
    return this.count;
  }

  /** True once a PSF has been installed. */
  get hasPsf(): boolean {
    return this.psf !== null;
  }

  /** Exposure (photons) the expected image is shown at. */
  get expectedExposure(): number {
    return Math.max(this.count, EXPECTED_MIN_PHOTONS);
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
    sampler.accumulate(this.counts, n, this.rng);
    this.count += n;
  }

  /** Clear the histogram, keep the PSF. */
  reset(): void {
    this.counts.fill(0);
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
    else this.fillPhotons(psf, px);

    ctx.putImageData(this.image, 0, 0);
    this.drawMarkers(ctx, size);
    this.drawScaleBar(ctx, size, psf.pixelScale * this.scalePerLambdaOverD, this.scaleUnit);
  }

  /** Count (photons) shown as white for an exposure of `photons`. */
  private whitePoint(psf: PsfResult, photons: number): number {
    return Math.max(MIN_WHITE_COUNT, psf.peak * photons * this.whiteLevel);
  }

  private softeningFor(white: number): number {
    return Math.max(this.softening, white / DISPLAY_RANGE);
  }

  /** Photon mode: v = count, vmax = white point, softening in photon counts. */
  private fillPhotons(psf: PsfResult, px: Uint8ClampedArray): void {
    const counts = this.counts;
    const white = this.whitePoint(psf, this.count);
    const mode = this.stretchMode;
    const s = this.softeningFor(white);
    if (white <= MAX_COUNT_LUT) {
      const lut = this.ensureCountLut(Math.ceil(white), white, mode, s);
      const top = lut.length - 1;
      for (let i = 0, n = counts.length; i < n; i++) {
        const c = counts[i];
        writeColor(px, i, lut[c < top ? c : top]);
      }
    } else {
      for (let i = 0, n = counts.length; i < n; i++) {
        writeColor(px, i, toIndex(stretch(counts[i], white, mode, s)));
      }
    }
  }

  /**
   * Expected mode: the mean image after N photons, v = psf·N, with the same
   * white point and softening in photon units as the photon histogram, so the
   * two are directly comparable at the same exposure (N = expectedExposure).
   */
  private fillExpected(psf: PsfResult, px: Uint8ClampedArray): void {
    const N = this.expectedExposure;
    const data = psf.data;
    const white = this.whitePoint(psf, N);
    const mode = this.stretchMode;
    const s = this.softeningFor(white);
    for (let i = 0, n = data.length; i < n; i++) {
      writeColor(px, i, toIndex(stretch(data[i] * N, white, mode, s)));
    }
  }

  /** Colour index per count 0..top (top ≥ white is saturated). */
  private ensureCountLut(top: number, white: number, mode: StretchMode, s: number): Uint8Array {
    const key = `${top}|${white}|${mode}|${s}`;
    if (key !== this.countLutKey) {
      if (this.countLut.length !== top + 1) this.countLut = new Uint8Array(top + 1);
      for (let c = 0; c <= top; c++) this.countLut[c] = toIndex(stretch(c, white, mode, s));
      this.countLutKey = key;
    }
    return this.countLut;
  }

  /** Short ticks just inside the image edge, pointing at the centre, for each marker angle. */
  private drawMarkers(ctx: CanvasRenderingContext2D, size: number): void {
    if (this.markerAngles.length === 0) return;
    const c = size / 2;
    const r1 = size / 2 - 2;
    const r0 = r1 - size * 0.06;
    ctx.save();
    ctx.lineWidth = Math.max(2, size * 0.012);
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 3;
    for (const [i, deg] of this.markerAngles.entries()) {
      ctx.strokeStyle = this.markerColors[i] ?? this.markerColor;
      const a = (deg * Math.PI) / 180;
      // Image y runs down; pupil/PSF y runs up.
      const dx = Math.cos(a);
      const dy = -Math.sin(a);
      // Clip the tick to the square edge so diagonal ticks stay inside.
      const k = 1 / Math.max(Math.abs(dx), Math.abs(dy));
      ctx.beginPath();
      ctx.moveTo(c + dx * r0 * k, c + dy * r0 * k);
      ctx.lineTo(c + dx * r1 * k, c + dy * r1 * k);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Scale bar in the bottom-left, a "nice" length about 20% of the image width; pixelScale is in `unit` per pixel. */
  private drawScaleBar(ctx: CanvasRenderingContext2D, size: number, pixelScale: number, unit: string): void {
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
    ctx.fillText(`${bestLen} ${unit}`, x0, y0 - ctx.lineWidth - fontPx * 0.25);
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
