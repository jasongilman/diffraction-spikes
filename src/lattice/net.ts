/**
 * The spring net of the Springs tab (see scheme.ts for the physics), on the
 * CPU: the page steps it and draws it, and the tests check it.
 *
 * Grid layout: bodies (i, j), i = 0..nx−1, j = 0..nx−1, row 0 at the bottom,
 * index c = j·nx + i. Body c rests at (i, j) and is displaced by (ux, uy). The
 * visible field is bodies [lo, lo + n) on each axis, lo = border + 1. Around
 * it is a hidden absorbing layer `border` bodies deep, and around that the
 * immovable frame: the outermost ring of bodies, clamped. With Edges: Fixed
 * every body outside the visible field is clamped as well, so the waves
 * reflect off the edge you see.
 *
 * Stepping: leapfrog, velocities half a step behind the positions (in the
 * visible field this is velocity Verlet), symplectic, so with no absorber in
 * play the energy stays within a small, bounded wobble of its start for ever.
 *
 * The absorbing layer is a perfectly matched layer (PML). For small motions
 * the net splits into two independent wave equations, one for ux and one for
 * uy, each with its own speeds along x and y (1 along a spring, √(1 − L0)
 * across it), and each gets the second-order PML of Grote & Sim (2010): a
 * damping ζ1 across x and ζ2 across y, growing from 0 at the field's edge to
 * DAMP_MAX at the frame, plus memory terms ψ on the springs that cancel the
 * reflection the damping alone would cause. (A plain graded damping, a
 * dashpot to the ground, was tried first: it sent back 5–15% of a ring, most
 * of it the slow, long-wavelength part.) So that the PML is exact, the
 * springs with an end in the layer are linearised about the rest state; the
 * visible field's springs are the real ones. The damping and the memory are
 * stepped trapezoidally: the first, simpler form grew slowly at every time
 * step. (A frequency shift α, the memory also decaying at α, is supported
 * but off: PML_ALPHA = 0, see scheme.ts.)
 *
 * Walls (the user's clamps) can absorb as well (absorb: matched dashpots on
 * the springs to them and half-mass bodies beside them), and a steady
 * straight wave can be driven from a column near the left edge (setWave: a
 * one-way soft source).
 */
import { BORDER, DAMP_MAX, DAMP_POWER, GRAB_MAX, GRAB_RELEASE_MAX, GRAB_TAU, PML_ALPHA, WALL_MASS_CUT, WAVE_RAMP_PERIODS, borderDepth, dampRate, gridSize, shearRatio } from './scheme';

export interface NetOptions {
  /** Absorbing layer depth, bodies (0: none; the frame sits right outside the visible field). */
  border?: number;
  dampMax?: number;
  dampPower?: number;
  /** The PML's frequency shift α (see scheme.ts). */
  pmlAlpha?: number;
  dt?: number;
  /** Spring rest length L0, in spacings (0 ≤ L0 < 1). */
  rest?: number;
  /** Edges: Fixed clamps every body outside the visible field. */
  fixed?: boolean;
  /** Wall absorption, 0..1 (see SpringNet.absorb). */
  absorb?: number;
}

export type PulseKind = 'push' | 'shake';

/** A steady (continuous) straight wave: see SpringNet.setWave. */
export interface WaveSpec {
  kind: PulseKind;
  /** Wavelength, in bodies (keep it ≥ about 8 so the lattice doesn't distort it). */
  wavelength: number;
  /** Displacement amplitude, spacings. */
  amp: number;
  /** Grid column of the source (the wave is launched between it and the column to its left). */
  col: number;
}

interface Drive extends WaveSpec {
  /** Switched on (ramping up or steady), or ramping down. */
  on: boolean;
  /** Ramp progress, 0..1 (the envelope is ½ − ½cos(π·ramp)). */
  ramp: number;
  /** The wave's phase, ∫ω dt (kept, so a change of ω doesn't jump). */
  phase: number;
  /** ∫ of the incident displacement at the source column and the one to its left (for the PML rows). */
  intS: number;
  intM: number;
}

/** Energy of a spring of length L and rest length L0: ½(L − L0)², and below L0/2 that of the held force (see forces()). */
function springEnergy(L: number, L0: number): number {
  const Lc = 0.5 * L0;
  if (L >= Lc) return 0.5 * (L - L0) ** 2;
  return 0.5 * (Lc - L0) ** 2 - 0.5 * (L * L - Lc * Lc);
}

/** Hits reach this many σ from their centre. */
const HIT_REACH = 4;
/** Straight pulses are cut off this many σ either side of their centre. */
const PULSE_REACH = 3;

export class SpringNet {
  readonly nx: number;
  /** First visible body on each axis. */
  readonly lo: number;
  readonly border: number;
  readonly ux: Float64Array;
  readonly uy: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  private readonly ax: Float64Array;
  private readonly ay: Float64Array;
  /** Nonzero where a body is clamped (the frame included). */
  readonly mask: Uint8Array;
  /** PML damping along x and y, by grid column and row (ζ1(i), ζ2(j)), and at half-integers (the springs). */
  private readonly zx: Float64Array;
  private readonly zy: Float64Array;
  private readonly zxh: Float64Array;
  private readonly zyh: Float64Array;
  /** Per-body kick factors for the current dt, trapezoidal in the PML's damping γ = ζ1 + ζ2: v ← A·v + B·a. */
  private readonly kickA: Float64Array;
  private readonly kickB: Float64Array;
  /**
   * The bodies next to absorbing walls, whose kick is redone with their own
   * factors (the PML's damping plus the walls' dashpots, per component, and
   * their mass): Ax, Bx, Ay, By for each, and room to keep their velocities.
   */
  private wallBodies = new Int32Array(0);
  private wallKick = new Float64Array(0);
  private wallV = new Float64Array(0);
  /** Nonzero where a body is a wall: clamped by the user (not the frame or Edges: Fixed). */
  readonly wall: Uint8Array;
  /** The walls' damping rates of each body's x and y motion (their dashpots over its mass; 0 with no absorption). */
  private readonly wallDampX: Float64Array;
  private readonly wallDampY: Float64Array;
  private _absorb = 0;
  /** Each body's mass (1; less next to an absorbing wall). */
  readonly mass: Float64Array;
  /** Nonzero for the bodies of the absorbing layer. */
  private readonly inLayer: Uint8Array;
  /**
   * Springs from a free body to a wall, as 2·c (along x from c) or 2·c + 1 (along y from c), c the
   * spring's left or lower end: all of them, and those in the absorbing layer (whose PML memory is matched).
   */
  private wallSpringsAll = new Int32Array(0);
  private wallSprings = new Int32Array(0);
  /** Bodies in the absorbing layer (the PML terms are only worked out for these), and their columns and rows. */
  private readonly layer: Int32Array;
  private readonly layerI: Int32Array;
  private readonly layerJ: Int32Array;
  /**
   * Trapezoidal factors for the PML memory, ψ ← P·ψ + Q·(source), with the
   * spring's own damping ζ: along x by column, along y by row.
   */
  private readonly pH: Float64Array;
  private readonly qH: Float64Array;
  private readonly pV: Float64Array;
  private readonly qV: Float64Array;
  /**
   * PML memory on the springs (Grote–Sim): ψ for the x and y displacement,
   * on the springs to the right (h) and above (v).
   */
  private readonly psiHX: Float64Array;
  private readonly psiHY: Float64Array;
  private readonly psiVX: Float64Array;
  private readonly psiVY: Float64Array;
  private _dt = 0.05;
  private readonly alpha: number;
  private _rest = 0.5;
  private fixed = false;
  /** The forces need recomputing before the next step (positions or springs changed outside step()). */
  private stale = true;
  steps = 0;
  time = 0;
  /** Steady waves running (at most one switched on; others ramping down). */
  private drives: Drive[] = [];
  /** The grabbed body (−1: none) and the displacement it is pulled toward. */
  private grabbed = -1;
  private gx = 0;
  private gy = 0;

  constructor(
    readonly n: number,
    opts: NetOptions = {},
  ) {
    this.border = opts.border ?? BORDER;
    this.nx = gridSize(n, this.border);
    this.lo = this.border + 1;
    const N = this.nx * this.nx;
    this.ux = new Float64Array(N);
    this.uy = new Float64Array(N);
    this.vx = new Float64Array(N);
    this.vy = new Float64Array(N);
    this.ax = new Float64Array(N);
    this.ay = new Float64Array(N);
    this.mask = new Uint8Array(N);
    this.kickA = new Float64Array(N);
    this.kickB = new Float64Array(N);
    this.wall = new Uint8Array(N);
    this.wallDampX = new Float64Array(N);
    this.wallDampY = new Float64Array(N);
    this.mass = new Float64Array(N).fill(1);
    this._absorb = Math.min(Math.max(opts.absorb ?? 0, 0), 1);
    this.psiHX = new Float64Array(N);
    this.psiHY = new Float64Array(N);
    this.psiVX = new Float64Array(N);
    this.psiVY = new Float64Array(N);
    this.alpha = opts.pmlAlpha ?? PML_ALPHA;
    const max = opts.dampMax ?? DAMP_MAX;
    const power = opts.dampPower ?? DAMP_POWER;
    const g = (x: number) => dampRate(borderDepth(x, this.nx, this.border), this.border, max, power);
    this.zx = Float64Array.from({ length: this.nx }, (_, i) => g(i));
    this.zy = this.zx;
    this.zxh = Float64Array.from({ length: this.nx }, (_, i) => g(i + 0.5));
    this.zyh = this.zxh;
    const layer: number[] = [];
    for (let j = 0; j < this.nx; j++) for (let i = 0; i < this.nx; i++) if (g(i) + g(j) + g(i + 0.5) + g(j + 0.5) + g(i - 0.5) + g(j - 0.5) > 0) layer.push(j * this.nx + i);
    this.layer = Int32Array.from(layer);
    this.layerI = this.layer.map((c) => c % this.nx);
    this.layerJ = this.layer.map((c) => Math.floor(c / this.nx));
    this.inLayer = new Uint8Array(N);
    for (const c of this.layer) this.inLayer[c] = 1;
    this.pH = new Float64Array(this.nx);
    this.qH = new Float64Array(this.nx);
    this.pV = new Float64Array(this.nx);
    this.qV = new Float64Array(this.nx);
    this._rest = opts.rest ?? 0.5;
    this.dt = opts.dt ?? 0.05;
    this.fixed = opts.fixed ?? false;
    this.setMask(null);
  }

  get dt(): number {
    return this._dt;
  }

  set dt(dt: number) {
    this._dt = dt;
    const nx = this.nx;
    const h = dt / 2;
    this.updateKicks();
    for (let i = 0; i < nx; i++) {
      // The memory decays at ζ + α (ψ is only nonzero in the layer).
      const a = this.alpha;
      this.pH[i] = (1 - (this.zxh[i] + a) * h) / (1 + (this.zxh[i] + a) * h);
      this.qH[i] = dt / (1 + (this.zxh[i] + a) * h);
      this.pV[i] = (1 - (this.zyh[i] + a) * h) / (1 + (this.zyh[i] + a) * h);
      this.qV[i] = dt / (1 + (this.zyh[i] + a) * h);
    }
    this.stale = true;
  }

  /** Spring rest length L0 (spacings). The net stays in balance at rest for any L0; only the waves change. */
  get rest(): number {
    return this._rest;
  }

  set rest(L0: number) {
    this._rest = Math.min(Math.max(L0, 0), 0.99);
    // The walls' sideways dashpots match the shear impedance, √(1 − L0).
    if (this._absorb > 0) this.updateWallDamping();
    this.stale = true;
  }

  /**
   * Wall absorption, 0..1: how much of a wave reaching a wall (a clamp the
   * user made, not the frame or the Edges: Fixed ring) the wall soaks up
   * instead of reflecting. At 0 a wall is a hard pin. Above 0 the wall
   * bodies stay pinned, so a wall still blocks every wave, but its face is
   * lined with damped material, scaled by `a = absorb`:
   *
   *   - each spring from a free body to a wall keeps its pull at rest (so
   *     the net stays in balance) but trades the fraction a of its
   *     stiffness for a dashpot matched to the net, √(k·m) = 1 along the
   *     spring and √(k·(1 − L0)) across it: the drag the rest of an endless
   *     net would put on that body if the wave went on into it (a "viscous
   *     boundary", Lysmer & Kuhlemeyer 1969);
   *   - that body's mass drops to 1 − a/2: the bodies next to the wall are
   *     the last half-cell of the net. With the full mass the dashpot sends
   *     back about k/4 of a wave of wavenumber k (10% of the straight push
   *     wave); with half, about k²/16 (2%), measured head-on for push and
   *     shake waves alike (see the tests). Oblique waves come back more.
   *   - where a wall runs on through the hidden border to the frame, the
   *     PML memory on its springs is set to what a wave leaving through the
   *     wall would have there, so the border's damping doesn't reflect off it.
   *
   * Dashpots and the trapezoidal kick only take energy out. (Changing a
   * mid-run is not a damping: making the walls harder while the bodies by
   * them are displaced gives their springs back stiffness, and so energy,
   * up to about 10% of the field's in one jump from 1 to 0.)
   */
  get absorb(): number {
    return this._absorb;
  }

  set absorb(a: number) {
    const v = Math.min(Math.max(a, 0), 1);
    if (v === this._absorb) return;
    this._absorb = v;
    this.updateWallDamping();
    this.stale = true;
  }

  /** Compression and shear wave speeds (bodies per time unit), for small motions. */
  get speeds(): { p: number; s: number } {
    return { p: 1, s: shearRatio(this._rest) };
  }

  /** Index of visible body (i, j) (0-based within the visible field). */
  at(i: number, j: number): number {
    return (j + this.lo) * this.nx + i + this.lo;
  }

  /**
   * Set the clamps: `vis` is the whole grid's mask (nonzero = clamped, as
   * clamps.ts gridMask makes it) or null for none; the frame, and with
   * Edges: Fixed the ring just outside the visible field, are always added.
   * Every clamped body is put at rest on its grid point.
   */
  setMask(vis: Uint8Array | null, fixed = this.fixed): void {
    const was = this.fixed;
    this.fixed = fixed;
    const { nx, lo, n, mask } = this;
    const hi = lo + n;
    for (let j = 0; j < nx; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        const outer = i === 0 || j === 0 || i === nx - 1 || j === nx - 1;
        // Edges: Fixed cuts the absorbing layer off: every body outside the visible field is clamped,
        // so hits and pulses can't reach it and the box inside conserves energy exactly.
        const behind = fixed && (i < lo || j < lo || i >= hi || j >= hi);
        mask[c] = outer || behind || (vis !== null && vis[c] !== 0) ? 1 : 0;
        // Walls: the user's clamps, not the frame or the ring Edges: Fixed adds.
        this.wall[c] = mask[c] && !outer && !behind ? 1 : 0;
        if (mask[c]) {
          this.ux[c] = this.uy[c] = this.vx[c] = this.vy[c] = 0;
          if (c === this.grabbed) this.grabbed = -1;
        }
      }
    }
    // The PML memory belongs to the motion of the layer: with the layer cut off, or just switched back on
    // (at rest), there is none.
    if (fixed || was !== fixed) for (const a of [this.psiHX, this.psiHY, this.psiVX, this.psiVY]) a.fill(0);
    this.updateWallDamping();
    this.stale = true;
  }

  /**
   * Work out the walls' dashpots and masses for the current absorption and
   * rest length (see absorb), and list the springs to walls in the layer.
   */
  private updateWallDamping(): void {
    const { nx, wall, mask, wallDampX, wallDampY, mass } = this;
    wallDampX.fill(0);
    wallDampY.fill(0);
    mass.fill(1);
    const a = this._absorb;
    const zs = shearRatio(this._rest);
    const all: number[] = [];
    if (a > 0) {
      for (let j = 1; j < nx - 1; j++) {
        for (let i = 1; i < nx - 1; i++) {
          const c = j * nx + i;
          if (mask[c]) continue;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            if (!wall[c + di + dj * nx]) continue;
            wallDampX[c] += a * (di ? 1 : zs);
            wallDampY[c] += a * (di ? zs : 1);
            mass[c] = 1 - a * WALL_MASS_CUT;
            // The spring's code: from its left or lower end.
            all.push(di ? 2 * (di > 0 ? c : c - 1) : 2 * (dj > 0 ? c : c - nx) + 1);
          }
          // Damping rates: per unit mass.
          wallDampX[c] /= mass[c];
          wallDampY[c] /= mass[c];
        }
      }
    }
    this.wallSpringsAll = Int32Array.from(all);
    // The PML memory is kept on the spring's left or lower body: match it where that is in the layer.
    this.wallSprings = this.wallSpringsAll.filter((code) => this.inLayer[code >> 1] === 1);
    this.updateKicks();
  }

  /** The kick factors: trapezoidal in each body's damping (the PML's, and for the bodies by walls theirs too). */
  private updateKicks(): void {
    const { nx, kickA, kickB, wallDampX, wallDampY, mass } = this;
    const dt = this._dt;
    const h = dt / 2;
    const pml = (c: number) => this.zx[c % nx] + this.zy[Math.floor(c / nx)];
    for (let c = 0; c < kickA.length; c++) {
      const g = pml(c);
      kickA[c] = (1 - g * h) / (1 + g * h);
      kickB[c] = dt / (1 + g * h);
    }
    const list: number[] = [];
    for (let c = 0; c < mass.length; c++) if (mass[c] !== 1 || wallDampX[c] || wallDampY[c]) list.push(c);
    this.wallBodies = Int32Array.from(list);
    this.wallKick = new Float64Array(4 * list.length);
    this.wallV = new Float64Array(2 * list.length);
    list.forEach((c, k) => {
      const gx = pml(c) + wallDampX[c];
      const gy = pml(c) + wallDampY[c];
      this.wallKick[4 * k] = (1 - gx * h) / (1 + gx * h);
      this.wallKick[4 * k + 1] = dt / mass[c] / (1 + gx * h);
      this.wallKick[4 * k + 2] = (1 - gy * h) / (1 + gy * h);
      this.wallKick[4 * k + 3] = dt / mass[c] / (1 + gy * h);
    });
  }

  /** Stop every body and put it back on its grid point (the clamps stay). */
  calm(): void {
    for (const a of [this.ux, this.uy, this.vx, this.vy, this.psiHX, this.psiHY, this.psiVX, this.psiVY]) a.fill(0);
    this.grabbed = -1;
    // A steady wave that is on starts again from nothing (ramping up); one ramping down is dropped.
    this.drives = this.drives.filter((d) => d.on);
    for (const d of this.drives) d.ramp = d.phase = d.intS = d.intM = 0;
    this.stale = true;
  }

  /**
   * A steady straight wave, running right across every row (the hidden
   * border's too, so its front stays straight and the side borders absorb
   * its ends), or null to switch it off. It ramps on and off smoothly over
   * WAVE_RAMP_PERIODS periods. A new kind or source column ramps the old
   * wave off while the new one ramps on; a new wavelength or amplitude
   * retunes the running wave in place.
   *
   * The source is soft: it only adds forces, so waves coming back pass
   * through it and leave through the left border. It is a one-way source
   * (the lattice form of a total-field / scattered-field boundary): with
   * u_inc(x, t) = A·cos(k(x − s) − φ(t)) the wave wanted from column s on,
   * body s is pushed by K·u_inc(s − 1) and body s − 1 by −K·u_inc(s)
   * (K the spring's stiffness for that motion: 1 for push, 1 − L0 for
   * shake). The waves the two forces send left cancel exactly on the
   * lattice, and right of s the net carries u_inc. φ advances at the
   * lattice's own frequency for that wavelength, ω = 2√K·sin(π/λ), so the
   * wavelength in bodies is what was asked whatever the rest length (the
   * continuum's c/λ would be 2.6% off at λ = 8). In the rows of the
   * absorbing layer the force also gets ζ2·∫force dt, as the PML's
   * stretched equations require of a source.
   */
  setWave(spec: WaveSpec | null): void {
    const cur = this.drives.find((d) => d.on);
    if (spec && cur && cur.kind === spec.kind && cur.col === spec.col) {
      cur.wavelength = spec.wavelength;
      cur.amp = spec.amp;
      return;
    }
    if (cur) cur.on = false;
    if (spec) this.drives.push({ ...spec, on: true, ramp: 0, phase: 0, intS: 0, intM: 0 });
  }

  /** Stop any steady wave at once (with Calm: the bodies stop too). */
  stopWave(): void {
    this.drives = [];
    this.stale = true;
  }

  /** The steady wave switched on (null: none, or only one ramping down). */
  get wave(): WaveSpec | null {
    const d = this.drives.find((x) => x.on);
    return d ? { kind: d.kind, wavelength: d.wavelength, amp: d.amp, col: d.col } : null;
  }

  /** A steady wave is still driving the net (on, or ramping down). */
  get driving(): boolean {
    return this.drives.length > 0;
  }

  /** Spring stiffness for a steady wave's motion, and its angular frequency on the lattice. */
  private driveK(d: Drive): number {
    return d.kind === 'push' ? 1 : 1 - this._rest;
  }

  private driveOmega(d: Drive): number {
    return 2 * Math.sqrt(this.driveK(d)) * Math.sin(Math.PI / d.wavelength);
  }

  /** The incident displacement at the source column (s) and the one to its left (m), now. */
  private driveU(d: Drive): [number, number] {
    const r = d.amp * (0.5 - 0.5 * Math.cos(Math.PI * d.ramp));
    const k = (2 * Math.PI) / d.wavelength;
    return [r * Math.cos(d.phase), r * Math.cos(k + d.phase)];
  }

  /** Move the steady waves on by dt (after the drift, before the forces). */
  private advanceDrives(dt: number): void {
    if (this.drives.length === 0) return;
    for (const d of this.drives) {
      const w = this.driveOmega(d);
      const [s0, m0] = this.driveU(d);
      d.phase += w * dt;
      const dr = (dt * w) / (2 * Math.PI * WAVE_RAMP_PERIODS);
      d.ramp = Math.min(Math.max(d.ramp + (d.on ? dr : -dr), 0), 1);
      const [s1, m1] = this.driveU(d);
      d.intS += 0.5 * dt * (s0 + s1);
      d.intM += 0.5 * dt * (m0 + m1);
    }
    this.drives = this.drives.filter((d) => d.on || d.ramp > 0);
  }

  /** Add the steady waves' forces (see setWave). */
  private driveForces(): void {
    const { nx, mask, zy } = this;
    const pml = !this.fixed && this.border > 0;
    for (const d of this.drives) {
      const a = d.kind === 'push' ? this.ax : this.ay;
      const K = this.driveK(d);
      const [uS, uM] = this.driveU(d);
      for (let j = 1; j < nx - 1; j++) {
        const c = j * nx + d.col;
        if (mask[c] || mask[c - 1]) continue;
        const z = pml ? zy[j] : 0;
        a[c] += K * (uM + z * d.intM);
        a[c - 1] -= K * (uS + z * d.intS);
      }
    }
  }

  /** Accelerations of every body from its springs (unit masses, k = 1). */
  private forces(): void {
    const { nx, lo, n, ax, ay } = this;
    ax.fill(0);
    ay.fill(0);
    // Springs along x (body c to c + 1), then along y (c to c + nx). The
    // springs of the visible field are the real, nonlinear ones; those with an
    // end in the absorbing layer are linearised, so the PML there is exact
    // (with Edges: Fixed the layer is cut off and every spring is real).
    const lin = !this.fixed && this.border > 0;
    const hi = lo + n;
    for (let j = 0; j < nx; j++) {
      const row = j * nx;
      if (lin && (j < lo || j >= hi)) this.springs(row, row + nx - 1, 1, true);
      else if (lin) {
        this.springs(row, row + lo, 1, true);
        this.springs(row + lo, row + hi - 1, 1, false);
        this.springs(row + hi - 1, row + nx - 1, 1, true);
      } else this.springs(row, row + nx - 1, 1, false);
      if (j + 1 >= nx) continue;
      if (lin && (j < lo || j >= hi - 1)) this.springs(row, row + nx, nx, true);
      else if (lin) {
        this.springs(row, row + lo, nx, true);
        this.springs(row + lo, row + hi, nx, false);
        this.springs(row + hi, row + nx, nx, true);
      } else this.springs(row, row + nx, nx, false);
    }
    if (this._absorb > 0) this.softenWallSprings(lin);
    if (!this.fixed && this.border > 0) this.pmlForces();
    if (this.drives.length) this.driveForces();
    this.stale = false;
  }

  /**
   * Springs to absorbing walls keep their pull at rest, (1 − L0) along their rest direction, and
   * the fraction `absorb` of the rest of their force is a dashpot instead (see absorb): take that
   * part back off the forces springs() added. (Done here, over the few such springs, rather than
   * tested for in the loop over every spring.)
   */
  private softenWallSprings(lin: boolean): void {
    const { nx, lo, n, ux, uy, ax, ay, wallSpringsAll } = this;
    const L0 = this._rest;
    const T = 1 - L0;
    const a = this._absorb;
    const inside = (c: number) => {
      const i = c % nx;
      const j = (c - i) / nx;
      return i >= lo && j >= lo && i < lo + n && j < lo + n;
    };
    for (const code of wallSpringsAll) {
      const c = code >> 1;
      const ox = code & 1 ? 0 : 1;
      const oy = 1 - ox;
      const e = c + (ox ? 1 : nx);
      const dx = ox + ux[e] - ux[c];
      const dy = oy + uy[e] - uy[c];
      let fx = dx;
      let fy = dy;
      if (L0 > 0) {
        if (lin && !(inside(c) && inside(e))) {
          fx = ox ? dx - L0 : T * dx;
          fy = oy ? dy - L0 : T * dy;
        } else {
          const f = 1 - L0 / Math.max(Math.sqrt(dx * dx + dy * dy), 0.5 * L0);
          fx *= f;
          fy *= f;
        }
      }
      const gx = a * (fx - T * ox);
      const gy = a * (fy - T * oy);
      ax[c] -= gx;
      ay[c] -= gy;
      ax[e] += gx;
      ay[e] += gy;
    }
  }

  /**
   * Add the forces of the springs from bodies c0..c1−1 to their neighbour
   * `step` on (1: along x, nx: along y). Springs between two clamped bodies
   * never change and are skipped.
   *
   * Real springs: k·(|d| − L0)·d/|d|. Squeezed below half its rest length, a
   * spring's sideways stiffness (tension / length) would run off to −∞ and
   * blow up any time step, so the factor (1 − L0/|d|) is held at its value
   * there (−1) instead.
   *
   * Linearised springs, about the rest state: along the spring the stretch
   * times k plus the pre-tension 1 − L0, across it the sideways offset times
   * the tension 1 − L0. For L0 = 0 the two are the same.
   */
  private springs(c0: number, c1: number, step: number, linear: boolean): void {
    const { ux, uy, ax, ay, mask } = this;
    const L0 = this._rest;
    const T = 1 - L0;
    const ox = step === 1 ? 1 : 0;
    const oy = 1 - ox;
    for (let c = c0; c < c1; c++) {
      const e = c + step;
      if (mask[c] & mask[e]) continue;
      const dx = ox + ux[e] - ux[c];
      const dy = oy + uy[e] - uy[c];
      let fx = dx;
      let fy = dy;
      if (L0 > 0) {
        if (linear) {
          fx = ox ? dx - L0 : T * dx;
          fy = oy ? dy - L0 : T * dy;
        } else {
          const L = Math.max(Math.sqrt(dx * dx + dy * dy), 0.5 * L0);
          const f = 1 - L0 / L;
          fx *= f;
          fy *= f;
        }
      }
      ax[c] += fx;
      ay[c] += fy;
      ax[e] -= fx;
      ay[e] -= fy;
    }
  }

  /**
   * The PML's extra accelerations on the bodies of the absorbing layer
   * (Grote & Sim's second-order PML, for each displacement component):
   *   ü = F − (ζ1 + ζ2)·u̇ − ζ1ζ2·u + ∇·ψ,
   *   ψ̇_x = −ζ1·ψ_x + K_x·(ζ2 − ζ1)·∂u/∂x,  ψ̇_y = −ζ2·ψ_y + K_y·(ζ1 − ζ2)·∂u/∂y,
   * ζ1 and ζ2 the damping across x and y, K the small-motion stiffness of a
   * spring for that component (1 along the spring, 1 − L0 across it). The
   * −(ζ1 + ζ2)·u̇ term is the velocity factor in step(). In a linear net this
   * is the wave equation in stretched coordinates: a wave goes in without
   * reflecting at any frequency (on the lattice, nearly) and dies away.
   */
  private pmlForces(): void {
    const { nx, ux, uy, ax, ay, layer, layerI, layerJ, zx, zy, psiHX, psiHY, psiVX, psiVY } = this;
    for (let k = 0; k < layer.length; k++) {
      const c = layer[k];
      const i = layerI[k];
      const j = layerJ[k];
      const zz = zx[i] * zy[j];
      ax[c] += -zz * ux[c] + psiHX[c] - (i > 0 ? psiHX[c - 1] : 0) + psiVX[c] - (j > 0 ? psiVX[c - nx] : 0);
      ay[c] += -zz * uy[c] + psiHY[c] - (i > 0 ? psiHY[c - 1] : 0) + psiVY[c] - (j > 0 ? psiVY[c - nx] : 0);
    }
  }

  /**
   * Advance the PML memory ψ by one step (trapezoidal: the source is the
   * average of the displacements before and after the step). Called twice a
   * step: `first` before the drift (decay, and half the source from the old
   * displacements), then after it (the other half, from the new ones).
   */
  private pmlMemory(first: boolean): void {
    const { nx, ux, uy, layer, layerI, layerJ, zx, zy, zxh, zyh, pH, qH, pV, qV, psiHX, psiHY, psiVX, psiVY } = this;
    const T = 1 - this._rest;
    for (let k = 0; k < layer.length; k++) {
      const c = layer[k];
      const i = layerI[k];
      const j = layerJ[k];
      if (i + 1 < nx) {
        const w = 0.5 * qH[i] * (zy[j] - zxh[i]);
        const p = first ? pH[i] : 1;
        psiHX[c] = psiHX[c] * p + w * (ux[c + 1] - ux[c]);
        psiHY[c] = psiHY[c] * p + w * T * (uy[c + 1] - uy[c]);
      }
      if (j + 1 < nx) {
        const w = 0.5 * qV[j] * (zx[i] - zyh[j]);
        const p = first ? pV[j] : 1;
        psiVX[c] = psiVX[c] * p + w * T * (ux[c + nx] - ux[c]);
        psiVY[c] = psiVY[c] * p + w * (uy[c + nx] - uy[c]);
      }
    }
    if (first) return;
    // On a spring to an absorbing wall, the memory a wave leaving through the wall would give it:
    // ψ = ζt·Z·(u_e − u_c), ζt the layer's damping along the wall, Z the impedance of that component.
    const a = this._absorb;
    const zs = shearRatio(this._rest);
    for (const code of this.wallSprings) {
      const c = code >> 1;
      const i = c % nx;
      const j = (c - i) / nx;
      if (code & 1) {
        const e = c + nx;
        const g = a * zx[i];
        psiVX[c] = (1 - a) * psiVX[c] + g * zs * (ux[e] - ux[c]);
        psiVY[c] = (1 - a) * psiVY[c] + g * (uy[e] - uy[c]);
      } else {
        const e = c + 1;
        const g = a * zy[j];
        psiHX[c] = (1 - a) * psiHX[c] + g * (ux[e] - ux[c]);
        psiHY[c] = (1 - a) * psiHY[c] + g * zs * (uy[e] - uy[c]);
      }
    }
  }

  /**
   * One leapfrog step: velocities (which live half a step behind the
   * positions) are kicked by the forces at the current positions, then the
   * positions drift. In the visible field this is velocity Verlet; in the
   * absorbing layer the damping and the PML memory are trapezoidal, which
   * keeps the PML stable at every time step the net itself allows.
   */
  step(): void {
    const { ux, uy, vx, vy, ax, ay, mask, kickA, kickB, wallBodies, wallKick, wallV } = this;
    const dt = this._dt;
    const N = ux.length;
    const g = this.grabbed;
    const pml = !this.fixed && this.border > 0;
    if (this.stale) this.forces();
    for (let k = 0; k < wallBodies.length; k++) {
      wallV[2 * k] = vx[wallBodies[k]];
      wallV[2 * k + 1] = vy[wallBodies[k]];
    }
    for (let c = 0; c < N; c++) {
      if (mask[c] || c === g) continue;
      const A = kickA[c];
      const B = kickB[c];
      vx[c] = A * vx[c] + B * ax[c];
      vy[c] = A * vy[c] + B * ay[c];
    }
    // The bodies by absorbing walls: their own damping and mass.
    for (let k = 0; k < wallBodies.length; k++) {
      const c = wallBodies[k];
      if (c === g) continue;
      vx[c] = wallKick[4 * k] * wallV[2 * k] + wallKick[4 * k + 1] * ax[c];
      vy[c] = wallKick[4 * k + 2] * wallV[2 * k + 1] + wallKick[4 * k + 3] * ay[c];
    }
    if (pml) this.pmlMemory(true);
    for (let c = 0; c < N; c++) {
      if (mask[c] || c === g) continue;
      ux[c] += dt * vx[c];
      uy[c] += dt * vy[c];
    }
    if (g >= 0) {
      // Move toward the target with time constant GRAB_TAU; its velocity is what it moved.
      const k = 1 - Math.exp(-dt / GRAB_TAU);
      const dx = (this.gx - ux[g]) * k;
      const dy = (this.gy - uy[g]) * k;
      ux[g] += dx;
      uy[g] += dy;
      vx[g] = dx / dt;
      vy[g] = dy / dt;
    }
    if (pml) this.pmlMemory(false);
    this.steps++;
    this.time += dt;
    this.advanceDrives(dt);
    this.forces();
  }

  /**
   * Hit body (gi, gj) (grid indices): every free body within HIT_REACH·σ
   * gets an outward kick, peak speed `amp` at radius σ,
   *   v = amp·√e·(r/σ)·e^(−r²/2σ²)·r̂,
   * which squeezes the bodies around it outward: a compression ring. A
   * symmetric kick has no net momentum; next to clamps or the edge some of
   * it is missing, so what is left over is taken back from the kicked bodies
   * in proportion to e^(−r²/2σ²): the net momentum is always exactly zero.
   * `twist` kicks sideways (around the centre) instead: a shear ring.
   */
  hit(gi: number, gj: number, amp: number, sigma: number, twist = false): void {
    const R = Math.ceil(HIT_REACH * sigma);
    const s = amp * Math.sqrt(Math.E);
    const kicked: [number, number, number, number][] = [];
    let px = 0;
    let py = 0;
    let wsum = 0;
    for (let y = -R; y <= R; y++) {
      for (let x = -R; x <= R; x++) {
        const i = gi + x;
        const j = gj + y;
        if (i < 0 || j < 0 || i >= this.nx || j >= this.nx) continue;
        const c = j * this.nx + i;
        if (this.mask[c] || c === this.grabbed) continue;
        const w = Math.exp(-(x * x + y * y) / (2 * sigma * sigma));
        const kx = (s * (twist ? -y : x) * w) / sigma;
        const ky = (s * (twist ? x : y) * w) / sigma;
        kicked.push([c, kx, ky, w]);
        const m = this.mass[c];
        px += m * kx;
        py += m * ky;
        wsum += m * w;
      }
    }
    if (wsum === 0) return;
    for (const [c, kx, ky, w] of kicked) {
      this.vx[c] += kx - (px * w) / wsum;
      this.vy[c] += ky - (py * w) / wsum;
    }
  }

  /**
   * A straight pulse travelling right, centred on grid column gi, across
   * every row: a Gaussian bump of displacement (peak `amp`, width σ) with the
   * velocity of a wave moving right, u = f(x − ct), v = −c·f′. 'push' moves
   * the bodies along x (a compression wave, c = c_P); 'shake' along y (a
   * shear wave, c = c_S). Only the visible field's columns are set, out to
   * PULSE_REACH·σ (so keep gi that far inside it). In the rows of the absorbing layer above and
   * below the field, the PML memory is set to what that travelling wave has
   * there (ψ = −c·ζ2·u on the springs along x), so the pulse runs on along the
   * layer as it does in the field, and its ends don't start ripples.
   */
  pulse(gi: number, amp: number, sigma: number, kind: PulseKind = 'push'): void {
    const c0 = kind === 'push' ? 1 : shearRatio(this._rest);
    const R = Math.ceil(PULSE_REACH * sigma);
    const u = kind === 'push' ? this.ux : this.uy;
    const v = kind === 'push' ? this.vx : this.vy;
    const psi = kind === 'push' ? this.psiHX : this.psiHY;
    const { nx, lo, n } = this;
    const f = (x: number) => amp * Math.exp(-(x * x) / (2 * sigma * sigma));
    for (let x = -R; x <= R; x++) {
      const i = gi + x;
      if (i < lo || i >= lo + n) continue;
      const g = f(x);
      const gh = f(x + 0.5);
      for (let j = 0; j < nx; j++) {
        const c = j * nx + i;
        if (this.mask[c] || c === this.grabbed) continue;
        u[c] += g;
        v[c] += (c0 * x * g) / (sigma * sigma);
        psi[c] -= c0 * this.zy[j] * gh;
      }
    }
    this.stale = true;
  }

  /** Grab body c (grid index): from the next step it follows the target set by drag(). False if it is clamped. */
  grab(c: number): boolean {
    if (c < 0 || c >= this.mask.length || this.mask[c]) return false;
    this.grabbed = c;
    this.gx = this.ux[c];
    this.gy = this.uy[c];
    return true;
  }

  /** Pull the grabbed body toward displacement (dx, dy) from its grid point (at most GRAB_MAX). */
  drag(dx: number, dy: number): void {
    const r = Math.hypot(dx, dy);
    const k = r > GRAB_MAX ? GRAB_MAX / r : 1;
    this.gx = dx * k;
    this.gy = dy * k;
  }

  /** Put the grabbed body on its target at once, at rest (while paused, so it still follows the pointer). */
  snapGrabbed(): void {
    const c = this.grabbed;
    if (c < 0) return;
    this.ux[c] = this.gx;
    this.uy[c] = this.gy;
    this.vx[c] = this.vy[c] = 0;
    this.stale = true;
  }

  /** Pull body c (grid index) to displacement (dx, dy) from its grid point at once, at rest: a pluck (the keyboard's grab). */
  pluck(c: number, dx: number, dy: number): void {
    if (c < 0 || c >= this.mask.length || this.mask[c]) return;
    this.ux[c] = dx;
    this.uy[c] = dy;
    this.vx[c] = this.vy[c] = 0;
    this.stale = true;
  }

  /** Let go: the body keeps its velocity, up to GRAB_RELEASE_MAX. */
  release(): void {
    const c = this.grabbed;
    if (c < 0) return;
    this.grabbed = -1;
    const v = Math.hypot(this.vx[c], this.vy[c]);
    if (v > GRAB_RELEASE_MAX) {
      this.vx[c] *= GRAB_RELEASE_MAX / v;
      this.vy[c] *= GRAB_RELEASE_MAX / v;
    }
  }

  get grabbedBody(): number {
    return this.grabbed;
  }

  /**
   * Total energy: ½Σm|v|² (v level with the positions) plus, for each spring, its energy above the
   * pre-tensioned rest (½(L − L0)² − ½(1 − L0)² for a real spring).
   * Conserved with Edges: Fixed and no grab (up to the integrator's small
   * bounded wobble).
   */
  energy(): number {
    const { nx, lo, n, ux, uy, vx, vy, mask, wall, mass } = this;
    const L0 = this._rest;
    const T = 1 - L0;
    const base = springEnergy(1, L0);
    const soft = this._absorb;
    const lin = !this.fixed && this.border > 0;
    const inside = (i: number, j: number) => i >= lo && i < lo + n && j >= lo && j < lo + n;
    // A spring from c with offset (ex, ey) to its other end, along (ox, oy) at rest.
    const spring = (ci: number, cj: number, ox: number, oy: number) => {
      const c = cj * nx + ci;
      const e = c + (ox ? 1 : nx);
      if (mask[c] && mask[e]) return 0;
      const dx = ox + ux[e] - ux[c];
      const dy = oy + uy[e] - uy[c];
      const along = ox ? dx - 1 : dy - 1;
      let v: number;
      // Linearised: ½(stretch)² + (1 − L0)·stretch + ½(1 − L0)·(sideways)².
      if (lin && !(inside(ci, cj) && inside(ci + ox, cj + oy))) v = 0.5 * along * along + T * along + 0.5 * T * (ox ? dy : dx) ** 2;
      else v = springEnergy(Math.hypot(dx, dy), L0) - base;
      // A spring to an absorbing wall: the pull at rest in full, the fraction `soft` of the rest is a dashpot (no energy).
      return soft > 0 && wall[c] | wall[e] ? T * along + (1 - soft) * (v - T * along) : v;
    };
    // The velocities live half a step behind; bring them level with the positions (as velocity Verlet would).
    if (this.stale) this.forces();
    const h = this._dt / 2;
    let e = 0;
    for (let c = 0; c < ux.length; c++) {
      if (mask[c]) continue;
      const g = c === this.grabbed ? 0 : h / mass[c];
      const sx = vx[c] + g * this.ax[c];
      const sy = vy[c] + g * this.ay[c];
      e += 0.5 * mass[c] * (sx * sx + sy * sy);
    }
    for (let j = 0; j < nx; j++) {
      for (let i = 0; i < nx; i++) {
        if (i + 1 < nx) e += spring(i, j, 1, 0);
        if (j + 1 < nx) e += spring(i, j, 0, 1);
      }
    }
    return e;
  }

  /** Net momentum of every body. */
  momentum(): [number, number] {
    let px = 0;
    let py = 0;
    for (let c = 0; c < this.vx.length; c++) {
      px += this.mass[c] * this.vx[c];
      py += this.mass[c] * this.vy[c];
    }
    return [px, py];
  }

  /** Largest displacement and largest speed over the visible field, and its kinetic energy. */
  visibleStats(): { maxDisp: number; maxSpeed: number; kinetic: number } {
    let d2 = 0;
    let v2 = 0;
    let ke = 0;
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        const c = this.at(i, j);
        d2 = Math.max(d2, this.ux[c] ** 2 + this.uy[c] ** 2);
        const s = this.vx[c] ** 2 + this.vy[c] ** 2;
        v2 = Math.max(v2, s);
        ke += 0.5 * this.mass[c] * s;
      }
    }
    return { maxDisp: Math.sqrt(d2), maxSpeed: Math.sqrt(v2), kinetic: ke };
  }
}
