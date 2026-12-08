import type { Strut } from '../config/types';

/**
 * A straight vane diffracts light perpendicular to its length, and the
 * far-field pattern is centrosymmetric, so every distinct vane direction
 * (modulo 180°) gives one pair of opposite spikes. Parallel vanes (e.g. at 0°
 * and 180°, or offset copies) share the same pair.
 */

const mod = (a: number, m: number) => ((a % m) + m) % m;

/** Distinct strut directions modulo 180°, merged within tolDeg (circularly, so 179.8 ≈ 0.1). Ignores struts with width <= 0. Returns sorted representative angles in [0,180). */
export function distinctDirections(struts: Strut[], tolDeg = 0.5): number[] {
  const dirs = struts
    .filter((s) => s.width > 0 && Number.isFinite(s.angle))
    .map((s) => mod(s.angle, 180))
    .sort((a, b) => a - b);
  if (dirs.length === 0) return [];

  // Chain neighbours closer than tol into groups.
  const groups: number[][] = [[dirs[0]]];
  for (let i = 1; i < dirs.length; i++) {
    const g = groups[groups.length - 1];
    if (dirs[i] - g[g.length - 1] <= tolDeg) g.push(dirs[i]);
    else groups.push([dirs[i]]);
  }
  // Wrap-around: the last group may join the first across 180° ≡ 0°.
  if (groups.length > 1) {
    const first = groups[0];
    const last = groups[groups.length - 1];
    if (first[0] + 180 - last[last.length - 1] <= tolDeg) {
      groups[0] = [...last.map((d) => d - 180), ...first];
      groups.pop();
    }
  }
  return groups
    .map((g) => mod(g.reduce((a, b) => a + b, 0) / g.length, 180))
    .sort((a, b) => a - b);
}

/** 2 × distinctDirections(struts).length. */
export function expectedSpikeCount(struts: Strut[], tolDeg?: number): number {
  return 2 * distinctDirections(struts, tolDeg).length;
}

/** Directions (degrees, [0,360)) in which spikes appear: each distinct strut direction + 90 and + 270. */
export function spikeAngles(struts: Strut[], tolDeg?: number): number[] {
  return distinctDirections(struts, tolDeg)
    .flatMap((d) => [mod(d + 90, 360), mod(d + 270, 360)])
    .sort((a, b) => a - b);
}
