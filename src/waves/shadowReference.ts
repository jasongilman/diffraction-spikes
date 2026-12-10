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
 * Intensity at `rows` evenly spaced heights across the visible field (row k
 * at y = (k + 0.5)/rows − 0.5), relative to the unobstructed wave, on a
 * screen at x = screenX, for wavelength `lambda`.
 */
export function shadowReference(shapes: readonly Shape[], lambda: number, screenX: number, rows: number): Float64Array {
  const out = new Float64Array(rows);
  const ext = xExtent(shapes);
  if (!ext) return out.fill(1);
  const L = Math.max(screenX - ext[1], 0);
  const iv = blockedIntervals(shapes);

  const step = Math.min(lambda / 8, 1 / rows);
  let n = 1024;
  while (n < WINDOW / step && n < MAX_N) n *= 2;
  const d = WINDOW / n;
  const half = WINDOW / 2;

  const trans = (y: number) => {
    const yc = Math.max(-CONTINUE_FROM, Math.min(CONTINUE_FROM, y));
    const a = yc - d / 2;
    return 1 - blockedFraction(iv, a, a + d);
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

  fft1d(re, im, false);
  const k = (2 * Math.PI) / lambda;
  for (let m = 0; m < n; m++) {
    const ky = (2 * Math.PI * (m < n / 2 ? m : m - n)) / WINDOW;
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

  for (let r = 0; r < rows; r++) {
    const y = (r + 0.5) / rows - 0.5;
    const pos = (y + half) / d - 0.5;
    const m0 = Math.floor(pos);
    const f = pos - m0;
    const i0 = re[m0] ** 2 + im[m0] ** 2;
    const i1 = re[m0 + 1] ** 2 + im[m0 + 1] ** 2;
    out[r] = i0 * (1 - f) + i1 * f;
  }
  return out;
}
