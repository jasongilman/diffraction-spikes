/**
 * The Springs tab's lattice: unit masses on a square grid, each holding one
 * transverse displacement u and joined to its 4 neighbours by tensioned
 * springs, so each body accelerates toward the average of its neighbours:
 *
 *   ü = (u_left + u_right + u_up + u_down − 4u)      (k/m = 1, spacing 1)
 *
 * In the continuum this is the wave equation with c = 1 node per time unit.
 * Shared by the GPU simulation (latticeGpu.ts) and the CPU twin (stepper.ts),
 * so the two stay identical.
 *
 * Stepped as a first-order system, leapfrogged in time (the Yee scheme of
 * waves/scheme.ts, which is exactly this lattice):
 *   p  = body velocity u̇, at the nodes, split p = px + py for the PML;
 *   sx = u(i+1, j) − u(i, j), the stretch of the spring to the right;
 *   sy = u(i, j+1) − u(i, j), the stretch of the spring above;
 *   ṡ = (difference of p across the spring), ṗ = (net pull of the springs).
 * The displacement is integrated alongside, u += dt · p, using p from
 * BEFORE the step's p update: that keeps s = (difference of u) exact. (With
 * the updated p every hit leaves a permanent dent of −dt times the kick.)
 *
 * Grid layout: nodes i = 0..nx−1, j = 0..ny−1, row 0 at the bottom. The
 * visible field is nodes [lo, lo + n) on each axis, lo = PML + 1. Around it
 * is a hidden absorbing layer (a split-field PML) PML nodes deep, and around
 * that the immovable frame: one ring of clamped nodes (u = 0). With the
 * Edges set to Fixed, the frame moves in to the ring just outside the
 * visible field, so the waves reflect off the edge you see.
 *
 * A clamped node has p = 0 always: a hard reflector (R = −1), and the nodes
 * behind a 1-node wall (8-connected) feel nothing through it.
 */

/**
 * The scheme is stable up to a Courant number (dt here) of 1/√2 in 2D; the
 * levels stay at or below this, for margin (checked by the tests).
 */
export const MAX_COURANT = 0.5;
/** Depth of the absorbing layer, in nodes. */
export const PML = 16;
/** Peak PML damping (per unit time) and the power of its profile. */
export const PML_SIGMA_MAX = 1.2;
export const PML_POWER = 3;

export type LevelId = 'few' | 'many' | 'lots';

export interface Level {
  id: LevelId;
  label: string;
  /** Visible bodies per side. */
  n: number;
  /** Time step (a Courant number, since c = spacing = 1). */
  dt: number;
  /** Width of a hit (Mexican hat σ, nodes). */
  sigma: number;
  /** Bodies and springs drawn one by one, or the field as an image. */
  bodies: boolean;
  /**
   * Kick amplitudes of a hit and of a line source. The colour scale is fixed
   * (DISPLAY_SCALE); these set a ring a quarter of the way across, and a
   * straight pulse, to about 0.8 and 0.6 of full colour.
   */
  hitAmp: number;
  lineAmp: number;
}

/** Displacement drawn at full colour. */
export const DISPLAY_SCALE = 1;

/**
 * The grid sizes. Few runs a smaller step so that it still takes about one
 * step per frame (any dt ≤ 1/√2 is stable); Many a smaller one than Lots for
 * the same reason. A hit is σ = 3 nodes wide (its main wavelength is about
 * 4.4σ, and the lattice carries waves of 12 nodes or more cleanly); on Few,
 * 1.5 (σ = 1 is mostly lattice ripples, which linger: 5% of the hit is
 * still there after the ring has gone).
 */
export const LEVELS: Record<LevelId, Level> = {
  few: { id: 'few', label: 'Few', n: 32, dt: 0.05, sigma: 1.5, bodies: true, hitAmp: 5, lineAmp: 1.4 },
  many: { id: 'many', label: 'Many', n: 128, dt: 0.25, sigma: 3, bodies: false, hitAmp: 4, lineAmp: 0.7 },
  lots: { id: 'lots', label: 'Lots', n: 512, dt: 0.5, sigma: 3, bodies: false, hitAmp: 8, lineAmp: 0.7 },
};
export const LEVEL_IDS: LevelId[] = ['few', 'many', 'lots'];

/** Nodes per side of the simulated grid for n visible, with a PML of `pml` nodes and the frame. */
export function gridSize(n: number, pml = PML): number {
  return n + 2 * (pml + 1);
}

/** PML damping at depth d (nodes, may be fractional) into a layer `pml` deep. */
export function pmlSigma(d: number, pml = PML, sigmaMax = PML_SIGMA_MAX): number {
  if (d <= 0 || pml <= 0) return 0;
  return sigmaMax * Math.min(d / pml, 1) ** PML_POWER;
}

/** Depth into the PML of position x (nodes; springs sit at half-integers) on a grid of nx nodes. */
export function pmlDepth(x: number, nx: number, pml = PML): number {
  const lo = pml + 1;
  const hi = nx - pml - 2;
  return Math.max(lo - x, x - hi, 0);
}

/**
 * The hit: a zero-mean ("Mexican hat") velocity kick,
 *   Δp = A · [(1 − q) − κ] · e^(−q),  q = r² / (2σ²),
 * over nodes within HIT_RADIUS·σ. (1 − q)·e^(−q) has zero integral in 2D;
 * κ makes the sum over the discrete nodes exactly zero too. A plain kick
 * would leave a raised disc behind the ring (the real 2D wake); a zero-mean
 * one leaves a clean ring.
 */
export const HIT_RADIUS = 4;

export function hitReach(sigma: number): number {
  return Math.ceil(HIT_RADIUS * sigma);
}

/** κ for a 2D hit of width σ (see above). */
export function hitKappa(sigma: number): number {
  const R = hitReach(sigma);
  let a = 0;
  let b = 0;
  for (let y = -R; y <= R; y++) {
    for (let x = -R; x <= R; x++) {
      const q = (x * x + y * y) / (2 * sigma * sigma);
      const g = Math.exp(-q);
      a += (1 - q) * g;
      b += g;
    }
  }
  return a / b;
}

/** κ for the 1D kick of a line source, (1 − x²/σ²) · e^(−x²/2σ²), zero-mean in 1D. */
export function lineKappa(sigma: number): number {
  const R = hitReach(sigma);
  let a = 0;
  let b = 0;
  for (let x = -R; x <= R; x++) {
    const g = Math.exp(-(x * x) / (2 * sigma * sigma));
    a += (1 - (x * x) / (sigma * sigma)) * g;
    b += g;
  }
  return a / b;
}

/** The 2D hit's kick at offset (x, y) nodes from its centre, for amplitude 1. */
export function hitKick(x: number, y: number, sigma: number, kappa: number): number {
  const R = hitReach(sigma);
  if (Math.abs(x) > R || Math.abs(y) > R) return 0;
  const q = (x * x + y * y) / (2 * sigma * sigma);
  return (1 - q - kappa) * Math.exp(-q);
}

/** The line source's kick at offset x nodes from its column, for amplitude 1. */
export function lineKick(x: number, sigma: number, kappa: number): number {
  if (Math.abs(x) > hitReach(sigma)) return 0;
  const g = Math.exp(-(x * x) / (2 * sigma * sigma));
  return (1 - (x * x) / (sigma * sigma) - kappa) * g;
}
