/**
 * The Springs tab's net: unit masses on a square grid (spacing a = 1), each
 * free to move in the plane of the grid, joined to its 4 neighbours by real
 * springs (stiffness k = 1, rest length L0 < 1). The outermost ring of bodies
 * is an immovable frame, so every spring starts stretched to length 1: the
 * net is pre-tensioned, and at rest every body sits on its grid point with
 * the pulls on it in balance.
 *
 * The force of a spring from body i to body j, d = x_j − x_i, is the exact
 * nonlinear one, k·(|d| − L0)·d/|d|. Two cases to know:
 *
 *   - L0 = 0 (zero-length springs): the force is k·d, linear, so
 *       ẍ_i = k·Σ(x_j − x_i) = 4k·(average of the neighbours − x_i),
 *     each body accelerates toward the average position of its neighbours,
 *     and x and y both obey the wave equation with one speed, c = a·√(k/m).
 *   - L0 > 0: for small motions, a spring resists stretching along its length
 *     with stiffness k, and sideways motion of one end with the tension over
 *     the length, k·(1 − L0/a). So compression (P) waves travel at
 *     c_P = a·√(k/m) = 1 and shear (S) waves at c_S = c_P·√(1 − L0/a):
 *     two kinds of wave, two speeds. The pre-tension is what gives the net
 *     its shear stiffness: no diagonal springs are needed.
 *
 * Shared by the page and the tests: both run the same CPU net (net.ts).
 */

/**
 * Leapfrog (velocity Verlet) is stable for dt < 2/ω_max. The stiffest mode
 * of the linear net (L0 = 0, neighbours moving opposite ways) has
 * ω² = 8k/m, so dt < 1/√2. With L0 > 0 the sideways stiffness is lower and
 * every spring's stiffness along its length stays k, so the limit is no
 * lower. MAX_DT keeps a factor of 2 for large, nonlinear motions; the tests
 * check that it holds.
 */
export const STABLE_DT = Math.SQRT1_2;
export const MAX_DT = 0.35;

/** Depth of the hidden absorbing layer (a PML, see net.ts) around the visible field, in bodies. */
export const BORDER = 24;
/** Peak PML damping (per unit time) at the frame, and the power of its profile. */
export const DAMP_MAX = 0.8;
export const DAMP_POWER = 2;
/**
 * The PML's frequency shift α (per unit time): its memory terms would also
 * decay at α. Off. A nonzero α makes the layer stop behaving like open space
 * at low frequencies: at 0.01 it sent back 5–16% of a released grab and
 * 2–6% of a straight pulse along the field's top and bottom rows. With α = 0,
 * a long-held grab's leftover dent settles slowly (about as 1/t), exactly as
 * it does in an open net.
 */
export const PML_ALPHA = 0;

/** Spring rest length (L0/a): the default, and the range of the Tension control. */
export const REST_DEFAULT = 0.5;
export const REST_MAX = 0.9;

/** The farthest a grabbed body can be pulled from its grid point, in spacings. */
export const GRAB_MAX = 3;
/** A grabbed body follows the pointer with this time constant (time units), so a jump of the pointer is not a shock. */
export const GRAB_TAU = 0.4;
/** The fastest a released body keeps moving (bodies per time unit). */
export const GRAB_RELEASE_MAX = 0.6;

export type LevelId = 'few' | 'many' | 'lots';

export interface Level {
  id: LevelId;
  label: string;
  /** Visible bodies per side. */
  n: number;
  /** Time step. Small enough to take one or more steps a frame at ×1, and at most MAX_DT. */
  dt: number;
  /** Width (σ, bodies) of a hit and of a straight pulse. */
  sigma: number;
  /** Peak outward speed of a hit (bodies per time unit). */
  hitAmp: number;
  /** Peak displacement of a straight pulse (spacings). */
  pulseAmp: number;
}

/**
 * The grid sizes. Every body and spring is drawn, so these are set by what
 * shows on a ~700 px field: Few has bodies about 29 px apart, Many 15 px,
 * Lots 7 px. A hit is about 1.2–2 bodies wide; the amplitudes push the
 * bodies near the source about 0.4 (Few), 0.5 (Many) and 0.6 (Lots) of a
 * spacing, more where the bodies are closer together on screen, so the
 * wobble shows on every level (see the tests).
 */
export const LEVELS: Record<LevelId, Level> = {
  few: { id: 'few', label: 'Few', n: 24, dt: 0.025, sigma: 1.2, hitAmp: 0.47, pulseAmp: 0.3 },
  many: { id: 'many', label: 'Many', n: 48, dt: 0.05, sigma: 1.5, hitAmp: 0.5, pulseAmp: 0.3 },
  lots: { id: 'lots', label: 'Lots', n: 96, dt: 0.15, sigma: 2, hitAmp: 0.45, pulseAmp: 0.3 },
};
export const LEVEL_IDS: LevelId[] = ['few', 'many', 'lots'];
export const DEFAULT_LEVEL: LevelId = 'many';

/** Bodies per side of the simulated grid for n visible: the absorbing layer and the frame on each side. */
export function gridSize(n: number, border = BORDER): number {
  return n + 2 * (border + 1);
}

/** Damping rate at depth d (bodies) into a layer `border` deep. */
export function dampRate(d: number, border = BORDER, max = DAMP_MAX, power = DAMP_POWER): number {
  if (d <= 0 || border <= 0) return 0;
  return max * Math.min(d / border, 1) ** power;
}

/** Depth into the absorbing layer of grid index i on a grid of nx bodies (0 inside the visible field). */
export function borderDepth(i: number, nx: number, border = BORDER): number {
  const lo = border + 1;
  const hi = nx - border - 2;
  return Math.max(lo - i, i - hi, 0);
}

/** Shear-wave speed over compression-wave speed for a rest length L0 (spacings): √(1 − L0). */
export function shearRatio(rest: number): number {
  return Math.sqrt(Math.max(0, 1 - rest));
}
