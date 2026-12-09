import type { Strut, TelescopeConfig } from '../config/types';
import { apertureEdgeDirections, apertureSampler } from './aperture';
import { irisFor } from './irisModels';
import { pointInStrut } from './pupil';

/**
 * A straight vane diffracts light perpendicular to its length, and the
 * far-field pattern is centrosymmetric, so every distinct vane direction
 * (modulo 180°) gives one pair of opposite spikes. Parallel vanes (e.g. at 0°
 * and 180°, or offset copies) share the same pair.
 *
 * Only vanes that actually change the pupil count: a vane lying entirely
 * under a wider vane of another direction (or inside the obstruction, or
 * outside the mirror) leaves the pupil, and so the PSF, unchanged.
 *
 * The mirror's own straight edges (outline and segment gaps) diffract in the
 * same way, so their directions join the struts'. A round mirror has none.
 *
 * A camera iris (config.iris) has no struts: its directions are those of its
 * opening's straight edges, long enough to make a visible spike (see
 * Iris.spikeGroups), and count as the mirror's.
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
  const { obstruction, struts, aperture, iris } = toConfig(input);
  if (iris) return [];
  const mirror = apertureSampler(aperture);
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
        if (mirror.contains(x, y) && !others.some((o) => pointInStrut(o, x, y))) return true;
      }
    }
    return false;
  });
}

/** A diffracting direction and what makes it. */
export interface SpikeDirection {
  /** Direction of the edges, degrees in [0, 180). The spikes run at +90° and +270°. */
  angle: number;
  /** The mirror's outline or segment gaps run this way. */
  mirror: boolean;
  /** Indices (into config.struts) of the visible struts that run this way. */
  struts: number[];
}

/**
 * Distinct edge directions (modulo 180°) of the visible struts and the
 * mirror's edges. Directions are grouped so that no group spans more than
 * tolDeg (greedy from the smallest angle, which gives the fewest groups and
 * never decreases when a strut is added), with a circular merge across
 * 180° ≡ 0°. Sorted by angle; each angle is the group's mean.
 */
export function spikeDirections(input: SpikeInput, tolDeg = 0.5): SpikeDirection[] {
  const config = toConfig(input);
  if (config.iris) {
    const iris = irisFor(config.iris);
    return iris.spikeGroups(iris.opening(config.iris.rotor)).map((g) => ({ angle: g.angle, mirror: true, struts: [] }));
  }
  const visible = new Set(visibleStruts(config, tolDeg));
  const items: { d: number; strut: number }[] = [
    ...apertureEdgeDirections(config.aperture).map((d) => ({ d: mod(d, 180), strut: -1 })),
    ...config.struts.flatMap((s, i) => (visible.has(s) ? [{ d: mod(s.angle, 180), strut: i }] : [])),
  ].sort((a, b) => a.d - b.d);
  if (items.length === 0) return [];

  const groups: (typeof items)[] = [[items[0]]];
  for (let i = 1; i < items.length; i++) {
    const g = groups[groups.length - 1];
    if (items[i].d - g[0].d <= tolDeg) g.push(items[i]);
    else groups.push([items[i]]);
  }
  // Wrap-around: the last group may join the first across 180° ≡ 0° if the
  // combined group still spans no more than tolDeg.
  if (groups.length > 1) {
    const first = groups[0];
    const last = groups[groups.length - 1];
    if (first[first.length - 1].d - (last[0].d - 180) <= tolDeg) {
      groups[0] = [...last.map((it) => ({ ...it, d: it.d - 180 })), ...first];
      groups.pop();
    }
  }
  return groups
    .map((g) => ({
      angle: mod(g.reduce((a, it) => a + it.d, 0) / g.length, 180),
      mirror: g.some((it) => it.strut < 0),
      struts: g.filter((it) => it.strut >= 0).map((it) => it.strut),
    }))
    .sort((a, b) => a.angle - b.angle);
}

/** Representative angles of spikeDirections, in [0, 180). */
export function distinctDirections(input: SpikeInput, tolDeg = 0.5): number[] {
  return spikeDirections(input, tolDeg).map((d) => d.angle);
}

/** 2 × distinctDirections(input).length. */
export function expectedSpikeCount(input: SpikeInput, tolDeg?: number): number {
  return 2 * distinctDirections(input, tolDeg).length;
}

/** Directions (degrees, [0,360)) in which spikes appear: each distinct edge direction + 90 and + 270. */
export function spikeAngles(input: SpikeInput, tolDeg?: number): number[] {
  return distinctDirections(input, tolDeg)
    .flatMap((d) => [mod(d + 90, 360), mod(d + 270, 360)])
    .sort((a, b) => a - b);
}
