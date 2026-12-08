import type { StretchMode } from '../config/types';

/**
 * Map a value v >= 0 with maximum vmax to [0, 1] with a compressive stretch,
 * so faint spikes and the bright core are visible at once.
 *   asinh: asinh(v/s) / asinh(vmax/s)   (linear for v << s, logarithmic for v >> s)
 *   log:   log1p(v/s) / log1p(vmax/s)
 * s is the softening (> 0): the level below which the response is ~linear.
 * Returns 0 when vmax <= 0; the result is clamped to [0, 1].
 */
export function stretch(v: number, vmax: number, mode: StretchMode, softening: number): number {
  if (!(vmax > 0) || !(v > 0)) return 0;
  const s = softening > 0 ? softening : 1e-12;
  const f = mode === 'log' ? Math.log1p : Math.asinh;
  const t = f(v / s) / f(vmax / s);
  return t >= 1 ? 1 : t;
}
