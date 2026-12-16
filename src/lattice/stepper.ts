/**
 * CPU twin of the Springs lattice (see scheme.ts for the scheme). The page
 * runs the same steps on the GPU (latticeGpu.ts); this one exists for the
 * tests, which check the physics on small grids without WebGL.
 */
import { PML, PML_SIGMA_MAX, gridSize, hitKappa, hitKick, hitReach, lineKappa, lineKick, pmlDepth, pmlSigma } from './scheme';

export interface LatticeOptions {
  /** Absorbing layer depth (0: none; the frame sits right outside the visible field). */
  pml?: number;
  sigmaMax?: number;
  dt?: number;
  /** Edges: Fixed clamps the ring just outside the visible field. */
  fixed?: boolean;
}

export class CpuLattice {
  readonly nx: number;
  readonly ny: number;
  /** First visible node on each axis. */
  readonly lo: number;
  readonly pml: number;
  readonly sigmaMax: number;
  readonly dt: number;
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly sx: Float64Array;
  readonly sy: Float64Array;
  readonly u: Float64Array;
  /** 1 where a node is clamped (the frame included). */
  readonly mask: Uint8Array;
  steps = 0;
  private readonly sxAt: Float64Array;
  private readonly sxSpring: Float64Array;
  private readonly syAt: Float64Array;
  private readonly sySpring: Float64Array;

  constructor(
    readonly n: number,
    opts: LatticeOptions = {},
  ) {
    this.pml = opts.pml ?? PML;
    this.sigmaMax = opts.sigmaMax ?? PML_SIGMA_MAX;
    this.dt = opts.dt ?? 0.5;
    this.nx = this.ny = gridSize(n, this.pml);
    this.lo = this.pml + 1;
    const N = this.nx * this.ny;
    this.px = new Float64Array(N);
    this.py = new Float64Array(N);
    this.sx = new Float64Array(N);
    this.sy = new Float64Array(N);
    this.u = new Float64Array(N);
    this.mask = new Uint8Array(N);
    const sig = (x: number) => pmlSigma(pmlDepth(x, this.nx, this.pml), this.pml, this.sigmaMax);
    this.sxAt = Float64Array.from({ length: this.nx }, (_, i) => sig(i));
    this.sxSpring = Float64Array.from({ length: this.nx }, (_, i) => sig(i + 0.5));
    this.syAt = Float64Array.from({ length: this.ny }, (_, j) => sig(j));
    this.sySpring = Float64Array.from({ length: this.ny }, (_, j) => sig(j + 0.5));
    this.setFrame(opts.fixed ?? false);
  }

  get time(): number {
    return this.steps * this.dt;
  }

  /**
   * Clamp the frame: the outermost ring, and (fixed) also the ring just
   * outside the visible field; unfixing frees that ring again. Bodies that
   * become clamped are pinned at rest (see pin).
   */
  setFrame(fixed: boolean): void {
    const { nx, ny, mask, lo, n } = this;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const outer = i === 0 || j === 0 || i === nx - 1 || j === ny - 1;
        const inner = (i === lo - 1 || i === lo + n) && j >= lo - 1 && j <= lo + n;
        const inner2 = (j === lo - 1 || j === lo + n) && i >= lo - 1 && i <= lo + n;
        if (outer) mask[j * nx + i] = 1;
        else if (inner || inner2) mask[j * nx + i] = fixed ? 1 : 0;
      }
    }
    this.pin();
  }

  /**
   * Put every clamped body at rest at u = 0 (call after the mask changes).
   * A body clamped while it moves would otherwise be held wherever it was,
   * and the field would sway around that bump for ever. Moving body c to 0
   * changes the stretch of its four springs by ±u(c); the rest of each
   * spring's stretch is kept, so this is exact in the absorbing layer too.
   */
  pin(): void {
    const { nx, ny, px, py, sx, sy, u, mask } = this;
    const z = (c: number) => (mask[c] ? u[c] : 0);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (i + 1 < nx) sx[c] += z(c) - z(c + 1);
        if (j + 1 < ny) sy[c] += z(c) - z(c + nx);
      }
    }
    for (let c = 0; c < nx * ny; c++) {
      if (!mask[c]) continue;
      u[c] = px[c] = py[c] = 0;
    }
  }

  /** Index of visible node (i, j) (0-based within the visible field). */
  at(i: number, j: number): number {
    return (j + this.lo) * this.nx + i + this.lo;
  }

  p(c: number): number {
    return this.px[c] + this.py[c];
  }

  /** One full step: u from p (before it changes), the springs from p, then p from the springs. */
  step(): void {
    const { nx, ny, px, py, sx, sy, u, mask, dt } = this;
    for (let c = 0; c < nx * ny; c++) u[c] += dt * (px[c] + py[c]);
    for (let j = 0; j < ny; j++) {
      const ay = (this.sySpring[j] * dt) / 2;
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        const pc = px[c] + py[c];
        if (i + 1 < nx) {
          const ax = (this.sxSpring[i] * dt) / 2;
          sx[c] = ((1 - ax) * sx[c] + dt * (px[c + 1] + py[c + 1] - pc)) / (1 + ax);
        }
        if (j + 1 < ny) sy[c] = ((1 - ay) * sy[c] + dt * (px[c + nx] + py[c + nx] - pc)) / (1 + ay);
      }
    }
    for (let j = 0; j < ny; j++) {
      const ay = (this.syAt[j] * dt) / 2;
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (mask[c]) {
          px[c] = py[c] = 0;
          continue;
        }
        const ax = (this.sxAt[i] * dt) / 2;
        const dsx = sx[c] - (i > 0 ? sx[c - 1] : 0);
        const dsy = sy[c] - (j > 0 ? sy[c - nx] : 0);
        px[c] = ((1 - ax) * px[c] + dt * dsx) / (1 + ax);
        py[c] = ((1 - ay) * py[c] + dt * dsy) / (1 + ay);
      }
    }
    this.steps++;
  }

  /** Hit grid node (gi, gj) with a zero-mean kick of amplitude a and width σ. */
  hit(gi: number, gj: number, a: number, sigma: number): void {
    const R = hitReach(sigma);
    const kappa = hitKappa(sigma);
    for (let y = -R; y <= R; y++) {
      for (let x = -R; x <= R; x++) {
        const i = gi + x;
        const j = gj + y;
        if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) continue;
        const c = j * this.nx + i;
        if (this.mask[c]) continue;
        const k = a * hitKick(x, y, sigma, kappa);
        this.px[c] += k / 2;
        this.py[c] += k / 2;
      }
    }
  }

  /** A line source along grid column gi, spanning every row (through the PML): a straight pulse each way. */
  lineSource(gi: number, a: number, sigma: number): void {
    const R = hitReach(sigma);
    const kappa = lineKappa(sigma);
    for (let x = -R; x <= R; x++) {
      const i = gi + x;
      if (i < 0 || i >= this.nx) continue;
      const k = a * lineKick(x, sigma, kappa);
      for (let j = 0; j < this.ny; j++) {
        const c = j * this.nx + i;
        if (!this.mask[c]) this.px[c] += k;
      }
    }
  }

  /** Discrete energy of the current state, ½Σp² + ½Σs² (conserved only on average; see the tests). */
  energy(): number {
    let e = 0;
    for (let c = 0; c < this.nx * this.ny; c++) {
      const p = this.px[c] + this.py[c];
      e += 0.5 * (p * p + this.sx[c] ** 2 + this.sy[c] ** 2);
    }
    return e;
  }

  /** Zero every field (the clamps stay). */
  calm(): void {
    for (const a of [this.px, this.py, this.sx, this.sy, this.u]) a.fill(0);
  }
}
