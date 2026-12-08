import type { Strut, TelescopeConfig } from '../config/types';
import { pointInStrut } from './pupil';

/**
 * A straight vane diffracts light perpendicular to its length, and the
 * far-field pattern is centrosymmetric, so every distinct vane direction
 * (modulo 180°) gives one pair of opposite spikes. Parallel vanes (e.g. at 0°
 * and 180°, or offset copies) share the same pair.
 *
 * Only vanes that actually change the pupil count: a vane lying entirely
 * under a wider vane of another direction (or inside the obstruction) leaves
 * the pupil, and so the PSF, unchanged.
 */

const mod = (a: number, m: number) => ((a % m) + m) % m;

/** Struts or a whole config; with bare struts the obstruction is taken as 0. */
export type SpikeInput = Strut[] | TelescopeConfig;

function toConfig(input: SpikeInput): TelescopeConfig {
  return Array.isArray(input) ? { obstruction: 0, struts: input } : input;
}

/** Circular distance between two directions modulo 180°. */
function dirDistance(a: number, b: number): number {
  const d = mod(a - b, 180);
  return Math.min(d, 180 - d);
}

/** Samples across a vane (fractions of its width) and along it (between the obstruction and the rim). */
const ACROSS = [-0.45, -0.15, 0.15, 0.45];
const ALONG = 48;

/**
 * Struts that are visible in the pupil: some part of the vane lies inside the
 * aperture annulus and outside every vane of a *different* direction (vanes
 * of the same direction cannot hide a direction, they share it). Zero-width
 * and non-finite vanes are dropped.
 */
export function visibleStruts(input: SpikeInput, tolDeg = 0.5): Strut[] {
  const { obstruction, struts } = toConfig(input);
  const valid = struts.filter((s) => s.width > 0 && Number.isFinite(s.angle) && Number.isFinite(s.offset));
  const eps = Math.max(0, obstruction);
  return valid.filter((s, i) => {
    const a = (s.angle * Math.PI) / 180;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const others = valid.filter((o, j) => j !== i && dirDistance(o.angle, s.angle) > tolDeg);
    for (const f of ACROSS) {
      const c = s.offset + f * s.width; // signed distance from the axis along n
      if (Math.abs(c) >= 1) continue;
      // Along the centreline p = c·n + t·u, |p|² = c² + t²; keep eps ≤ |p| ≤ 1 and t ≥ 0.
      const t0 = Math.sqrt(Math.max(0, eps * eps - c * c));
      const t1 = Math.sqrt(1 - c * c);
      if (t1 <= t0) continue;
      for (let k = 0; k < ALONG; k++) {
        const t = t0 + ((k + 0.5) / ALONG) * (t1 - t0);
        const x = -c * uy + t * ux;
        const y = c * ux + t * uy;
        if (!others.some((o) => pointInStrut(o, x, y))) return true;
      }
    }
    return false;
  });
}

/**
 * Distinct directions (modulo 180°) of the visible struts. Directions are
 * grouped so that no group spans more than tolDeg (greedy from the smallest
 * angle, which gives the fewest groups and never decreases when a strut is
 * added), with a circular merge across 180° ≡ 0°. Returns sorted
 * representative (mean) angles in [0, 180).
 */
export function distinctDirections(input: SpikeInput, tolDeg = 0.5): number[] {
  const dirs = visibleStruts(input, tolDeg)
    .map((s) => mod(s.angle, 180))
    .sort((a, b) => a - b);
  if (dirs.length === 0) return [];

  const groups: number[][] = [[dirs[0]]];
  for (let i = 1; i < dirs.length; i++) {
    const g = groups[groups.length - 1];
    if (dirs[i] - g[0] <= tolDeg) g.push(dirs[i]);
    else groups.push([dirs[i]]);
  }
  // Wrap-around: the last group may join the first across 180° ≡ 0° if the
  // combined group still spans no more than tolDeg.
  if (groups.length > 1) {
    const first = groups[0];
    const last = groups[groups.length - 1];
    if (first[first.length - 1] - (last[0] - 180) <= tolDeg) {
      groups[0] = [...last.map((d) => d - 180), ...first];
      groups.pop();
    }
  }
  return groups
    .map((g) => mod(g.reduce((a, b) => a + b, 0) / g.length, 180))
    .sort((a, b) => a - b);
}

/** 2 × distinctDirections(input).length. */
export function expectedSpikeCount(input: SpikeInput, tolDeg?: number): number {
  return 2 * distinctDirections(input, tolDeg).length;
}

/** Directions (degrees, [0,360)) in which spikes appear: each distinct strut direction + 90 and + 270. */
export function spikeAngles(input: SpikeInput, tolDeg?: number): number[] {
  return distinctDirections(input, tolDeg)
    .flatMap((d) => [mod(d + 90, 360), mod(d + 270, 360)])
    .sort((a, b) => a - b);
}
