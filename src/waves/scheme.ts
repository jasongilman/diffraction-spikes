/**
 * The ripple tank's numerical scheme, shared by the GPU simulation
 * (gpuSim.ts) and the CPU reference (stepper.ts) so the two stay identical.
 *
 * The scalar 2D wave equation as a first-order system on a staggered grid
 * (Yee): pressure-like field p at cell centres, velocity vx at (i+½, j) and
 * vy at (i, j+½), leapfrogged in time (v at half steps). Units: Δx = 1 cell,
 * c = 1 cell per unit time, Δt = COURANT.
 *
 * Absorbing edges: a split-field PML (p = px + py) on every side. A y-PML
 * leaves a wave with no y-variation untouched, so the incident plane wave
 * runs through the top and bottom layers without loss.
 *
 * Scattered-field formulation: the incident plane wave is known in closed
 * form everywhere (incident()), and only the scattered field is stepped.
 * Obstructions are a matched absorber: the same damping σ on p and on v, so
 * their wave impedance matches free space and a wave entering one head-on is
 * absorbed instead of reflected. Damping applies to the total field, which
 * gives the scattered field a source -σ·(incident) inside obstructions.
 *
 * Glass: an impedance-matched material with ρ = n and κ = 1/n, so waves run
 * at 1/n inside it and its wave impedance is still 1: a wave crossing its
 * surface head-on is not reflected. It is stored per cell as the excess
 * e = n − 1 (0 = no glass), antialiased like the obstructions. The scattered
 * field's update is the material's update of the scattered field plus the
 * difference between the material's and free space's updates of the known
 * incident field, so e = 0 is exactly the old scheme (the incident wave
 * solves free space's scheme exactly). As for the obstructions' source, the
 * incident ramp's own residual is dropped.
 *
 * Grid layout: cells i = 0..nx-1, j = 0..ny-1, row j = 0 at the bottom. The
 * visible field is cells [pml, pml + width) × [pml, pml + height); outside it
 * are the PML layers. The outermost faces are rigid (v = 0), so a field that
 * does not vary across a face (the incident wave at the top and bottom) is
 * untouched by it.
 *
 * Measured with the CPU reference (tests/waves.test.ts): an obstruction's
 * matched absorber reflects about 6% of the amplitude of a wave hitting it
 * head-on, where a hard wall would reflect all of it, and lets e^(-0.8·d)
 * through d cells.
 */

/** c·Δt/Δx. Stable up to 1/√2 in 2D. */
export const COURANT = 0.5;
/** Thickness of the absorbing layers, in cells. */
export const PML_CELLS = 32;
/** Peak PML damping (per unit time) and the power of its profile. */
export const PML_SIGMA_MAX = 0.35;
export const PML_POWER = 3;
/** Damping inside an obstruction (per unit time), at full coverage. */
export const OBSTACLE_SIGMA = 0.8;
/** Incident waves ramp up over this many periods. */
export const RAMP_PERIODS = 2;
/** Most incident components alive at once (a λ change fades one out as the next comes in). */
export const MAX_COMPONENTS = 4;

/** PML damping at a distance d (cells, may be fractional) into a layer of PML_CELLS. */
export function pmlSigma(d: number): number {
  if (d <= 0) return 0;
  const f = Math.min(d / PML_CELLS, 1);
  return PML_SIGMA_MAX * f ** PML_POWER;
}

/** Depth into the x-PML of a position x (in cells, cell centres at i + 0.5). */
export function pmlDepth(pos: number, n: number): number {
  return Math.max(PML_CELLS - pos, pos - (n - PML_CELLS), 0);
}

/**
 * Wavenumber (radians per cell) of the scheme's plane wave along x at
 * wavelength λ0 cells in the continuum: ω = 2π/λ0 (c = 1), and the discrete
 * dispersion relation sin(ωΔt/2)/Δt = sin(kΔx/2)/Δx gives k, slightly above
 * 2π/λ0. With this k the plane wave is an exact solution of the scheme.
 */
export function discreteK(lambdaCells: number): number {
  const omega = (2 * Math.PI) / lambdaCells;
  const s = Math.sin((omega * COURANT) / 2) / COURANT;
  return 2 * Math.asin(Math.min(s, 1));
}

/**
 * Index to store in glass so that its x-wavenumber on the grid is exactly
 * nTarget · discreteK(λ): sin(kg/2) = n·sin(k0/2). Without this the grid's
 * dispersion makes glass at 8 cells per λ act as n = 1.56 instead of 1.5.
 */
export function materialIndex(nTarget: number, lambdaCells: number): number {
  if (nTarget === 1) return 1;
  const h = discreteK(lambdaCells) / 2;
  return Math.sin(nTarget * h) / Math.sin(h);
}

/**
 * Free-space wavenumber (radians per cell) of the 2D scheme for a plane wave
 * travelling at angle θ to x: sin²(k cosθ/2) + sin²(k sinθ/2) =
 * (sin(πC/λ)/C)², by bisection on [0, π]. Equals discreteK(λ) at θ = 0.
 */
export function gridWavenumber(lambdaCells: number, theta: number): number {
  const s = Math.sin((Math.PI * COURANT) / lambdaCells) / COURANT;
  const s2 = s * s;
  const c = Math.cos(theta);
  const sn = Math.sin(theta);
  let lo = 0;
  let hi = Math.PI;
  for (let it = 0; it < 60; it++) {
    const m = (lo + hi) / 2;
    const v = Math.sin((m * c) / 2) ** 2 + Math.sin((m * sn) / 2) ** 2;
    if (v < s2) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/**
 * Smallest box [i0, j0, i1, j1] (inclusive) holding every nonzero cell of an
 * nx × ny array, widened by one cell (faces next to glass see it), or the
 * empty box [1, 1, 0, 0] if there is none.
 */
export function nonzeroBox(a: ArrayLike<number>, nx: number, ny: number): [number, number, number, number] {
  let i0 = nx;
  let j0 = ny;
  let i1 = -1;
  let j1 = -1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (a[j * nx + i] !== 0) {
        if (i < i0) i0 = i;
        if (i > i1) i1 = i;
        if (j < j0) j0 = j;
        if (j > j1) j1 = j;
      }
    }
  }
  if (i1 < 0) return [1, 1, 0, 0];
  return [Math.max(i0 - 1, 0), Math.max(j0 - 1, 0), Math.min(i1 + 1, nx - 1), Math.min(j1 + 1, ny - 1)];
}

/** One incident plane wave: switched on at tOn, and off at tOff (Infinity: stays on). */
export interface IncidentComponent {
  lambda: number; // cells
  omega: number;
  k: number;
  tOn: number;
  tOff: number;
}

export function makeComponent(lambdaCells: number, tOn: number): IncidentComponent {
  return { lambda: lambdaCells, omega: (2 * Math.PI) / lambdaCells, k: discreteK(lambdaCells), tOn, tOff: Infinity };
}

/** Smooth 0 → 1 ramp over [0, tr]. */
export function ramp(s: number, tr: number): number {
  if (s <= 0) return 0;
  if (s >= tr) return 1;
  return 0.5 - 0.5 * Math.cos((Math.PI * s) / tr);
}

/**
 * Per-component values the shader needs at time t, computed in double
 * precision on the CPU (the phase stays small however long it runs):
 * phase0 = ω(t - tOn) mod 2π, sOn = t - tOn, sOff = t - tOff, tr.
 * The wave at x (cells from the grid's left edge) is
 *   envelope · sin(phase0 - k·x), envelope = ramp(sOn - x) - ramp(sOff - x).
 */
export interface ComponentUniform {
  phase0: number;
  k: number;
  sOn: number;
  sOff: number;
  tr: number;
}

/** A finite stand-in for "long ago" / "never" that float32 handles. */
const FAR = 1e7;

export function componentUniform(c: IncidentComponent, t: number): ComponentUniform {
  const sOn = t - c.tOn;
  const tr = RAMP_PERIODS * c.lambda;
  return {
    phase0: (c.omega * sOn) % (2 * Math.PI),
    k: c.k,
    sOn: Math.min(sOn, FAR),
    sOff: Number.isFinite(c.tOff) ? Math.max(Math.min(t - c.tOff, FAR), -FAR) : -FAR,
    tr,
  };
}

/** The incident p at x (cells from the grid's left edge); the incident vx is this over c (= 1). */
export function incidentAt(us: ComponentUniform[], x: number): number {
  let p = 0;
  for (const u of us) {
    const env = ramp(u.sOn - x, u.tr) - ramp(u.sOff - x, u.tr);
    if (env !== 0) p += env * Math.sin(u.phase0 - u.k * x);
  }
  return p;
}

/** Whether a component switched off at tOff has left a grid nx cells wide by time t. */
export function componentGone(c: IncidentComponent, t: number, nx: number): boolean {
  return Number.isFinite(c.tOff) && t - c.tOff > nx + RAMP_PERIODS * c.lambda;
}

/** Signed distance (cells) → coverage 0..1 of a cell, for antialiased edges. */
export function coverage(signedDistance: number): number {
  return Math.min(Math.max(0.5 - signedDistance, 0), 1);
}

/**
 * The incident plane wave over time: a list of components, so that a change
 * of wavelength fades the old wave out behind a front that sweeps in from the
 * left while the new one fades in. Shared by the GPU and CPU simulations.
 */
export class IncidentWave {
  components: IncidentComponent[] = [];
  constructor(lambdaCells: number) {
    this.components = [makeComponent(lambdaCells, 0)];
  }

  get lambda(): number {
    return this.components[this.components.length - 1].lambda;
  }

  /** Switch to a new wavelength at time t. Returns false if too many components are alive (restart instead). */
  setLambda(lambdaCells: number, t: number, nx: number): boolean {
    this.prune(t, nx);
    if (this.components.length >= MAX_COMPONENTS) return false;
    for (const c of this.components) if (!Number.isFinite(c.tOff)) c.tOff = t;
    this.components.push(makeComponent(lambdaCells, t));
    return true;
  }

  /** Start again from nothing at t = 0 with the current wavelength. */
  restart(): void {
    this.components = [makeComponent(this.lambda, 0)];
  }

  prune(t: number, nx: number): void {
    this.components = this.components.filter((c) => !componentGone(c, t, nx));
  }

  uniforms(t: number): ComponentUniform[] {
    return this.components.map((c) => componentUniform(c, t));
  }
}
