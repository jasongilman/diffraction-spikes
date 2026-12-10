/**
 * CPU reference of the ripple tank (see scheme.ts for the scheme). The page
 * runs the same steps on the GPU (gpuSim.ts); this one exists for the tests,
 * which check the physics on small grids without WebGL.
 */
import { COURANT, IncidentWave, OBSTACLE_SIGMA, PML_CELLS, incidentAt, pmlDepth, pmlSigma } from './scheme';

export class CpuTank {
  readonly nx: number;
  readonly ny: number;
  /** Scattered fields. */
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  /** Obstruction coverage 0..1 per cell. */
  mask: Float32Array;
  readonly incident: IncidentWave;
  steps = 0;

  constructor(
    readonly width: number,
    readonly height: number,
    lambdaCells: number,
  ) {
    this.nx = width + 2 * PML_CELLS;
    this.ny = height + 2 * PML_CELLS;
    const n = this.nx * this.ny;
    this.px = new Float64Array(n);
    this.py = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.mask = new Float32Array(n);
    this.incident = new IncidentWave(lambdaCells);
  }

  get time(): number {
    return this.steps * COURANT;
  }

  /** One full step: v from n-½ to n+½, then p from n to n+1. */
  step(): void {
    const { nx, ny, px, py, vx, vy, mask } = this;
    const dt = COURANT;
    const t = this.time;
    const uv = this.incident.uniforms(t);
    const up = this.incident.uniforms(t + dt / 2);
    // Velocity.
    for (let j = 0; j < ny; j++) {
      const sy = pmlSigma(pmlDepth(j + 1, ny));
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        const pc = px[c] + py[c];
        const mc = mask[c];
        // vx at (i+1, j+0.5) in edge coordinates.
        const pr = i + 1 < nx ? px[c + 1] + py[c + 1] : 0;
        const mr = i + 1 < nx ? mask[c + 1] : 0;
        const sox = (OBSTACLE_SIGMA * (mc + mr)) / 2;
        const ax = ((pmlSigma(pmlDepth(i + 1, nx)) + sox) * dt) / 2;
        const src = sox !== 0 ? sox * incidentAt(uv, i + 1) : 0;
        // The outermost faces are rigid walls (v = 0): a field with no variation across them is untouched.
        vx[c] = i + 1 < nx ? ((1 - ax) * vx[c] - dt * (pr - pc + src)) / (1 + ax) : 0;
        // vy at (i+0.5, j+1).
        const pu = j + 1 < ny ? px[c + nx] + py[c + nx] : 0;
        const mu = j + 1 < ny ? mask[c + nx] : 0;
        const soy = (OBSTACLE_SIGMA * (mc + mu)) / 2;
        const ay = ((sy + soy) * dt) / 2;
        vy[c] = j + 1 < ny ? ((1 - ay) * vy[c] - dt * (pu - pc)) / (1 + ay) : 0;
      }
    }
    // Pressure.
    for (let j = 0; j < ny; j++) {
      const sy = pmlSigma(pmlDepth(j + 0.5, ny));
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        const so = OBSTACLE_SIGMA * mask[c];
        const ax = ((pmlSigma(pmlDepth(i + 0.5, nx)) + so) * dt) / 2;
        const ay = ((sy + so) * dt) / 2;
        const dvx = vx[c] - (i > 0 ? vx[c - 1] : 0);
        const dvy = vy[c] - (j > 0 ? vy[c - nx] : 0);
        const src = so !== 0 ? so * incidentAt(up, i + 0.5) : 0;
        px[c] = ((1 - ax) * px[c] - dt * (dvx + src)) / (1 + ax);
        py[c] = ((1 - ay) * py[c] - dt * dvy) / (1 + ay);
      }
    }
    this.steps++;
  }

  /** Total field at cell (i, j) now. */
  total(i: number, j: number): number {
    const c = j * this.nx + i;
    return incidentAt(this.incident.uniforms(this.time), i + 0.5) + this.px[c] + this.py[c];
  }

  /** Scattered field at cell (i, j). */
  scattered(i: number, j: number): number {
    const c = j * this.nx + i;
    return this.px[c] + this.py[c];
  }
}
