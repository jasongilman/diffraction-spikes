/**
 * Numbers read off the screen's intensity curve, and the near/far label for
 * the screen's distance. Pure functions, for the tab and the tests.
 */
import { blockedIntervals, openIntervals, type Shape } from './shapes';

export interface CentralBand {
  /** Row of the band's brightest point, and its intensity. */
  peakRow: number;
  peak: number;
  /** Rows of the dark fringes either side, or null where the band runs off the screen. */
  leftRow: number | null;
  rightRow: number | null;
}

/**
 * The bright band nearest a row: climb from `row` to the nearest local
 * maximum, then walk down each side to the first local minimum (the dark
 * fringes). Wiggles smaller than `tolerance` (relative to the peak) are
 * ignored, so averaging noise doesn't count as a fringe.
 */
export function centralBand(data: ArrayLike<number>, row: number, tolerance = 0.02): CentralBand {
  const n = data.length;
  let k = Math.max(0, Math.min(n - 1, Math.round(row)));
  // Climb: look a little either side for the direction of the rise.
  for (let guard = 0; guard < n; guard++) {
    const up = k + 1 < n && data[k + 1] > data[k] ? data[k + 1] : -Infinity;
    const down = k > 0 && data[k - 1] > data[k] ? data[k - 1] : -Infinity;
    if (up === -Infinity && down === -Infinity) break;
    k = up >= down ? k + 1 : k - 1;
  }
  const peak = data[k];
  const tol = tolerance * peak;
  const walk = (dir: 1 | -1): number | null => {
    let lowRow = k;
    let low = peak;
    for (let j = k + dir; j >= 0 && j < n; j += dir) {
      const v = data[j];
      if (v < low) {
        low = v;
        lowRow = j;
      } else if (v > low + tol) {
        return lowRow;
      }
    }
    return null;
  };
  return { peakRow: k, peak, leftRow: walk(-1), rightRow: walk(1) };
}

export type FieldZone = 'near' | 'between' | 'far';

export interface FresnelInfo {
  /** Size a used: the widest opening between obstructions, or the widest obstruction. */
  size: number;
  /** a² / (λ·L). */
  number: number;
  zone: FieldZone;
}

/**
 * The Fresnel number a²/(λL) for a screen L from the obstructions: a is the
 * widest opening bounded on both sides, or failing that the widest
 * obstruction that ends within the visible height. Null if neither exists (an
 * edge has no size to compare with) or L is 0.
 */
export function fresnel(shapes: readonly Shape[], lambda: number, distance: number): FresnelInfo | null {
  if (distance <= 0) return null;
  const finite = (iv: [number, number][]) => iv.filter(([a, b]) => a > -0.55 && b < 0.55).map(([a, b]) => b - a);
  let sizes = finite(openIntervals(shapes));
  if (sizes.length === 0) sizes = finite(blockedIntervals(shapes));
  if (sizes.length === 0) return null;
  const size = Math.max(...sizes);
  const number = (size * size) / (lambda * distance);
  return { size, number, zone: number > 1 ? 'near' : number < 0.1 ? 'far' : 'between' };
}
