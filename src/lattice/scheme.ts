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
  /** Peak displacement of a straight pulse, and the amplitude of a continuous wave (spacings). */
  pulseAmp: number;
  /** Continuous waves' wavelength range, and the value the slider is set to on this level, bodies. */
  wavelength: { min: number; max: number; start: number };
}

/**
 * The grid sizes. Every body and spring is drawn, so these are set by what
 * shows on a ~700 px field: Few has bodies about 29 px apart, Many 15 px,
 * Lots 7 px. A hit is about 1.2–2 bodies wide; the amplitudes push the
 * bodies near the source about 0.4 (Few), 0.5 (Many) and 0.6 (Lots) of a
 * spacing, more where the bodies are closer together on screen, so the
 * wobble shows on every level (see the tests). Straight waves, one pulse or
 * continuous, move the bodies 0.15 of a spacing: a whole column moves, so it
 * shows at half a hit's size (halved from 0.3, so a straight wave doesn't swamp the field).
 * Continuous waves stay at least 8 bodies long, where the lattice bends them
 * by under 3% (its waves of wavelength λ run at sin(π/λ)/(π/λ) of the speed
 * of long ones).
 */
export const LEVELS: Record<LevelId, Level> = {
  few: { id: 'few', label: 'Few', n: 24, dt: 0.025, sigma: 1.2, hitAmp: 0.47, pulseAmp: 0.15, wavelength: { min: 8, max: 16, start: 8 } },
  many: { id: 'many', label: 'Many', n: 48, dt: 0.05, sigma: 1.5, hitAmp: 0.5, pulseAmp: 0.15, wavelength: { min: 8, max: 24, start: 12 } },
  lots: { id: 'lots', label: 'Lots', n: 96, dt: 0.15, sigma: 2, hitAmp: 0.45, pulseAmp: 0.15, wavelength: { min: 8, max: 48, start: 12 } },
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

/**
 * At full wall absorption, the bodies next to a wall lose this fraction of
 * their mass: they are the last half-cell of the net, and with half the mass
 * the wall's matched dashpots send back about k²/16 of a wave of
 * wavenumber k head-on instead of k/4 (see SpringNet.absorb).
 */
export const WALL_MASS_CUT = 0.5;
/** Wall absorption: the default (full: the walls soak up the waves, so the field behind a slit is clean), as 0..1. */
export const ABSORB_DEFAULT = 1;

/**
 * How much of a straight wave meeting a wall head-on comes back, against the
 * net's absorption a (SpringNet.absorb), as a fraction of what a hard wall
 * sends back: measured (push and shake within 0.3%, L0 = 0.5, a pulse of
 * σ = 1.5 on a 64-wide field). Far from linear: the springs a wall keeps,
 * (1 − a) of each, bounce the long waves back, so half of a still sends back
 * 72%, and most of the change is in the last 10%.
 */
export const WALL_REFLECTION: readonly [a: number, r: number][] = [
  [0, 1],
  [0.2, 0.914],
  [0.4, 0.794],
  [0.5, 0.716],
  [0.6, 0.623],
  [0.7, 0.509],
  [0.75, 0.444],
  [0.8, 0.374],
  [0.85, 0.296],
  [0.9, 0.207],
  [0.93, 0.148],
  [0.95, 0.107],
  [0.97, 0.075],
  [0.98, 0.057],
  [0.99, 0.038],
  [1, 0.023],
];

/** The fraction of a head-on straight wave a wall of absorption a sends back (1: a hard wall), from WALL_REFLECTION. */
export function wallReflection(a: number): number {
  const t = WALL_REFLECTION;
  const x = Math.min(Math.max(a, 0), 1);
  for (let k = 1; k < t.length; k++) {
    const [a0, r0] = t[k - 1];
    const [a1, r1] = t[k];
    if (x <= a1) return r0 + ((r1 - r0) * (x - a0)) / (a1 - a0);
  }
  return t[t.length - 1][1];
}

/**
 * The Wall absorption control, s in 0..1, to the net's absorption a: chosen
 * so that what comes back falls evenly as s goes up, from all of it (s = 0,
 * a hard wall) to about 2% (s = 1, a = 1). So at 50% about half comes back.
 */
export function absorbFromControl(s: number): number {
  const t = WALL_REFLECTION;
  const x = Math.min(Math.max(s, 0), 1);
  const rMin = t[t.length - 1][1];
  const want = 1 - x * (1 - rMin);
  for (let k = 1; k < t.length; k++) {
    const [a0, r0] = t[k - 1];
    const [a1, r1] = t[k];
    if (want >= r1) return a0 + ((a1 - a0) * (r0 - want)) / (r0 - r1);
  }
  return 1;
}

/** A steady wave ramps on and off over this many of its periods (no click). */
export const WAVE_RAMP_PERIODS = 2;
