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
 */
import { BORDER, DAMP_MAX, DAMP_POWER, GRAB_MAX, GRAB_RELEASE_MAX, GRAB_TAU, PML_ALPHA, borderDepth, dampRate, gridSize, shearRatio } from './scheme';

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
}

export type PulseKind = 'push' | 'shake';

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
  /** Per-body kick factors for the current dt, trapezoidal in the damping γ = ζ1 + ζ2: v ← A·v + B·a. */
  private readonly kickA: Float64Array;
  private readonly kickB: Float64Array;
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
    for (let c = 0; c < this.kickA.length; c++) {
      const g = this.zx[c % nx] + this.zy[Math.floor(c / nx)];
      this.kickA[c] = (1 - g * h) / (1 + g * h);
      this.kickB[c] = dt / (1 + g * h);
    }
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
        if (mask[c]) {
          this.ux[c] = this.uy[c] = this.vx[c] = this.vy[c] = 0;
          if (c === this.grabbed) this.grabbed = -1;
        }
      }
    }
    // The PML memory belongs to the motion of the layer: with the layer cut off, or just switched back on
    // (at rest), there is none.
    if (fixed || was !== fixed) for (const a of [this.psiHX, this.psiHY, this.psiVX, this.psiVY]) a.fill(0);
    this.stale = true;
  }

  /** Stop every body and put it back on its grid point (the clamps stay). */
  calm(): void {
    for (const a of [this.ux, this.uy, this.vx, this.vy, this.psiHX, this.psiHY, this.psiVX, this.psiVY]) a.fill(0);
    this.grabbed = -1;
    this.stale = true;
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
    if (!this.fixed && this.border > 0) this.pmlForces();
    this.stale = false;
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
  }

  /**
   * One leapfrog step: velocities (which live half a step behind the
   * positions) are kicked by the forces at the current positions, then the
   * positions drift. In the visible field this is velocity Verlet; in the
   * absorbing layer the damping and the PML memory are trapezoidal, which
   * keeps the PML stable at every time step the net itself allows.
   */
  step(): void {
    const { ux, uy, vx, vy, ax, ay, mask, kickA, kickB } = this;
    const dt = this._dt;
    const N = ux.length;
    const g = this.grabbed;
    const pml = !this.fixed && this.border > 0;
    if (this.stale) this.forces();
    for (let c = 0; c < N; c++) {
      if (mask[c] || c === g) continue;
      const A = kickA[c];
      const B = kickB[c];
      vx[c] = A * vx[c] + B * ax[c];
      vy[c] = A * vy[c] + B * ay[c];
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
    this.forces();
    this.steps++;
    this.time += dt;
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
        px += kx;
        py += ky;
        wsum += w;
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
   * Total energy: ½Σ|v|² (v level with the positions) plus, for each spring, its energy above the
   * pre-tensioned rest (½(L − L0)² − ½(1 − L0)² for a real spring).
   * Conserved with Edges: Fixed and no grab (up to the integrator's small
   * bounded wobble).
   */
  energy(): number {
    const { nx, lo, n, ux, uy, vx, vy, mask } = this;
    const L0 = this._rest;
    const T = 1 - L0;
    const base = springEnergy(1, L0);
    const lin = !this.fixed && this.border > 0;
    const inside = (i: number, j: number) => i >= lo && i < lo + n && j >= lo && j < lo + n;
    // A spring from c with offset (ex, ey) to its other end, along (ox, oy) at rest.
    const spring = (ci: number, cj: number, ox: number, oy: number) => {
      const c = cj * nx + ci;
      const e = c + (ox ? 1 : nx);
      if (mask[c] && mask[e]) return 0;
      const dx = ox + ux[e] - ux[c];
      const dy = oy + uy[e] - uy[c];
      if (lin && !(inside(ci, cj) && inside(ci + ox, cj + oy))) {
        // Linearised: ½(stretch)² + (1 − L0)·stretch + ½(1 − L0)·(sideways)².
        const along = ox ? dx - 1 : dy - 1;
        const across = ox ? dy : dx;
        return 0.5 * along * along + T * along + 0.5 * T * across * across;
      }
      return springEnergy(Math.hypot(dx, dy), L0) - base;
    };
    // The velocities live half a step behind; bring them level with the positions (as velocity Verlet would).
    if (this.stale) this.forces();
    const h = this._dt / 2;
    let e = 0;
    for (let c = 0; c < ux.length; c++) {
      if (mask[c]) continue;
      const g = c === this.grabbed ? 0 : h;
      const sx = vx[c] + g * this.ax[c];
      const sy = vy[c] + g * this.ay[c];
      e += 0.5 * (sx * sx + sy * sy);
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
      px += this.vx[c];
      py += this.vy[c];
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
        ke += 0.5 * s;
      }
    }
    return { maxDisp: Math.sqrt(d2), maxSpeed: Math.sqrt(v2), kinetic: ke };
  }
}
