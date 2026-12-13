/**
 * The "shadow only" reference curve: what the screen would show if every
 * obstruction were a flat cut-out with no depth (a thin screen), at the
 * shapes' right-hand edge.
 *
 * The shapes are projected onto the y axis (shapes.blockedIntervals): a
 * height is blocked if any shape covers it at any x, open otherwise. The
 * plane wave passes the open heights, and the angular-spectrum method
 * carries it to the screen exactly (Rayleigh–Sommerfeld): Fourier-transform
 * the field across the plane, advance each plane-wave component by
 * exp(i·kx·L) with kx = √(k² − ky²) (decaying where ky > k), and transform
 * back.
 *
 * Lengths are in tank units. The field is sampled over a window 8 tank
 * heights tall; beyond the visible height the transmission is continued from
 * its value just outside it (a barrier reaching past the edge goes on, open
 * space stays open), and far out it blends smoothly to the same value at both
 * ends of the window so the periodic transform sees no jump.
 */
import { fft1d } from '../physics/fft';
import { blockedIntervals, xExtent, type Shape } from './shapes';

const WINDOW = 8;
/** Transmission is continued from here outward (just past the absorbing layers' start). */
const CONTINUE_FROM = 0.6;
/** Blend toward a common value over |y| in [BLEND_FROM, WINDOW/2]. */
const BLEND_FROM = 2.5;
const MAX_N = 16384;

/** Fraction of [a, b] covered by the intervals. */
function blockedFraction(iv: [number, number][], a: number, b: number): number {
  let covered = 0;
  for (const [u, v] of iv) {
    if (v <= a) continue;
    if (u >= b) break;
    covered += Math.min(v, b) - Math.max(u, a);
  }
  return covered / (b - a);
}

/**
 * Carry a field sampled across a window `window` tall (n = re.length points)
 * a distance L along x, in place: each plane-wave component advances by
 * exp(i·kx·L), kx = √(k² − ky²), and decays where ky > k.
 */
export function angularPropagate(re: Float64Array, im: Float64Array, k: number, L: number, window: number): void {
  const n = re.length;
  fft1d(re, im, false);
  for (let m = 0; m < n; m++) {
    const ky = (2 * Math.PI * (m < n / 2 ? m : m - n)) / window;
    const s = k * k - ky * ky;
    let pr: number;
    let pi: number;
    if (s >= 0) {
      const ph = Math.sqrt(s) * L;
      pr = Math.cos(ph);
      pi = Math.sin(ph);
    } else {
      pr = Math.exp(-Math.sqrt(-s) * L);
      pi = 0;
    }
    const a = re[m];
    const b = im[m];
    re[m] = a * pr - b * pi;
    im[m] = a * pi + b * pr;
  }
  fft1d(re, im, true);
}

/** A field sampled at y = −half + (m + 0.5)·d, m = 0..n−1. */
export interface SampledField {
  re: Float64Array;
  im: Float64Array;
  d: number;
  n: number;
  half: number;
}

/** Number of samples for a step: a power of two from 1024 up to MAX_N, covering the window. */
export function samplesFor(window: number, step: number): number {
  let n = 1024;
  while (n < window / step && n < MAX_N) n *= 2;
  return n;
}

/**
 * The plane wave just past the shapes treated as one flat cut-out (see the
 * top of this file), carried from their right-hand edge to x = toX, on a
 * window WINDOW tall sampled about every `step`. Wavenumber k per tank unit.
 *
 * With `blocked`, the complement instead: the light the cut-out stops, as if
 * the shapes were the only openings (Babinet). Everything here is linear in
 * the transmission, so the open wave carried to toX, exp(ikL), minus the
 * blocked field is the field past the shapes.
 */
export function thinScreenField(shapes: readonly Shape[], k: number, toX: number, step: number, blocked = false): SampledField {
  const ext = xExtent(shapes);
  const L = ext ? Math.max(toX - ext[1], 0) : 0;
  const iv = blockedIntervals(shapes);
  const n = samplesFor(WINDOW, step);
  const d = WINDOW / n;
  const half = WINDOW / 2;

  const trans = (y: number) => {
    const yc = Math.max(-CONTINUE_FROM, Math.min(CONTINUE_FROM, y));
    const a = yc - d / 2;
    const open = 1 - blockedFraction(iv, a, a + d);
    return blocked ? 1 - open : open;
  };
  const top = trans(CONTINUE_FROM + d);
  const bottom = trans(-CONTINUE_FROM - d);
  const mid = (top + bottom) / 2;

  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let m = 0; m < n; m++) {
    const y = -half + (m + 0.5) * d;
    let t = trans(y);
    const ay = Math.abs(y);
    if (ay > BLEND_FROM) {
      const f = 0.5 - 0.5 * Math.cos((Math.PI * (ay - BLEND_FROM)) / (half - BLEND_FROM));
      t = t * (1 - f) + mid * f;
    }
    re[m] = t;
  }
  angularPropagate(re, im, k, L, WINDOW);
  return { re, im, d, n, half };
}

/** |field|² at `rows` evenly spaced heights across the visible field (row k at y = (k + 0.5)/rows − 0.5). */
export function intensityRows(f: SampledField, rows: number, out = new Float64Array(rows)): Float64Array {
  for (let r = 0; r < rows; r++) {
    const y = (r + 0.5) / rows - 0.5;
    const pos = (y + f.half) / f.d - 0.5;
    const m0 = Math.floor(pos);
    const t = pos - m0;
    const i0 = f.re[m0] ** 2 + f.im[m0] ** 2;
    const i1 = f.re[m0 + 1] ** 2 + f.im[m0 + 1] ** 2;
    out[r] = i0 * (1 - t) + i1 * t;
  }
  return out;
}

/**
 * Intensity at `rows` evenly spaced heights across the visible field (row k
 * at y = (k + 0.5)/rows − 0.5), relative to the unobstructed wave, on a
 * screen at x = screenX, for wavelength `lambda`.
 */
export function shadowReference(shapes: readonly Shape[], lambda: number, screenX: number, rows: number): Float64Array {
  const out = new Float64Array(rows);
  if (!xExtent(shapes)) return out.fill(1);
  const step = Math.min(lambda / 8, 1 / rows);
  return intensityRows(thinScreenField(shapes, (2 * Math.PI) / lambda, screenX, step), rows, out);
}
