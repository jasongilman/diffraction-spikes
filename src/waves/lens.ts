/**
 * The Diffraction tab's lens: a plano-convex lens of glass (see scheme.ts),
 * flat side to the incoming waves, with a hyperbolic back face, which brings
 * a straight wave to a point without aberration. Stops (absorbing bars, like
 * the obstructions) fill the tank above and below it, so only as much light
 * as the lens is wide gets through, as in a telescope's tube.
 *
 * Tank units throughout (see shapes.ts) except where a name says cells. The
 * focal length f is measured from the vertex of the curved face: with the
 * flat side to the light it is both the effective and the back focal length.
 *
 * Exact hyperbola: a ray parallel to the axis at height y crosses the glass
 * and leaves the curved face at x = xv − u(y), where the sag
 *   u(y) = (−f + √(f² + (n+1)y²/(n−1))) / (n + 1)
 * makes every path to the focus F = (xv + f, 0) equally long.
 *
 * On the grid, waves travelling at an angle run slightly slower than along x,
 * which would bring the focus 7–17 cells short at 8 cells per wavelength. So
 * the face drawn into the grid (designSag) solves the same equal-path
 * condition with the grid's own wavenumbers; the glass's index is likewise
 * corrected (scheme.materialIndex) so its x-wavenumber is exactly n times the
 * free one.
 */
import { COURANT, OBSTACLE_SIGMA, coverage, discreteK, gridWavenumber, materialIndex } from './scheme';
import { BARRIER_DEPTH, BARRIER_REACH, type GridSpec, type RectShape } from './shapes';

export interface Lens {
  /** The flat face's x. */
  x0: number;
  /** Aperture: the opening between the stops, and the glass's height. */
  D: number;
  /** Focal length, from the vertex of the curved face. */
  f: number;
  /** Refractive index of the glass. */
  n: number;
  /** Glass thickness at the rim. */
  edge: number;
  /** Depth of the stops, which stand just in front of the flat face. */
  stopDepth: number;
  /**
   * Soft edges: the width of the band inside each edge of the opening over
   * which the stops fade in (0 or absent: hard edges). See transmission().
   */
  taper?: number;
}

/**
 * Aperture 0.6 of the tank's height with f = 0.6 (f/1): the focus lands at
 * the screen's default place (0.85 of the width), and the Strut preset's tube
 * (at x = 0.48, up to 6λ wide at the default wavelength) fits in front of the
 * stops at 0.61; with the lens on, a wider tube stands further left
 * (buildPreset's frontOf).
 */
export const LENS_DEFAULT: Lens = { x0: 0.63, D: 0.6, f: 0.6, n: 1.5, edge: 0.01, stopDepth: BARRIER_DEPTH };

/**
 * The soft edges' taper: the whole way from the axis to each edge, so the
 * light over angles is a full raised cosine (a Hann window, see
 * taperTarget). The default f/1 lens's dot then has no side lobe above 8e-4
 * of its peak, 1e-4 from 4 λ out and 2e-5 from 6 λ, where hard edges give
 * 1e-2 near the dot and 2–4e-3 out to the screen's ends; its first dark
 * fringe is 2.6 λ from the centre instead of 1.2 λ. A shorter fade keeps the
 * dot smaller but leaves a ring of side lobes that an overexposed photo
 * shows (fading over the outer 80%: 8e-3, a dot 2.2 λ; 70%: 1.5e-2, 2.0 λ).
 * See tests/lens.test.ts.
 */
export const SOFT_TAPER = LENS_DEFAULT.D / 2;

/** The focal-length slider's range: the focus stays inside the field, and the rim short of total internal reflection. */
export const FOCAL = { min: 0.45, max: 0.85 };

/** Sag of the exact hyperbola at height y (same units as y and f). */
export function sag(y: number, f: number, n: number): number {
  return (-f + Math.sqrt(f * f + ((n + 1) * y * y) / (n - 1))) / (n + 1);
}

/** du/dy of the hyperbola. */
export function sagSlope(y: number, f: number, n: number): number {
  return y / ((n - 1) * Math.sqrt(f * f + ((n + 1) * y * y) / (n - 1)));
}

export interface LensGeometry {
  /** Centre thickness. */
  T: number;
  /** Vertex of the curved face, and the focus. */
  xv: number;
  xF: number;
  /** Half-height of the glass: half the aperture (in the grid it reaches 2 cells further, behind the stops). */
  yGlass: number;
  /** Sine of the steepest ray into the focus. */
  sinMax: number;
}

export function lensGeometry(l: Lens): LensGeometry {
  const uEdge = sag(l.D / 2, l.f, l.n);
  const T = uEdge + l.edge;
  const xv = l.x0 + T;
  return { T, xv, xF: xv + l.f, yGlass: l.D / 2, sinMax: l.D / 2 / Math.hypot(l.f + uEdge, l.D / 2) };
}

/** The stops above and below the lens: absorbing bars from the aperture's edge out through the absorbing layers. */
export function lensStops(l: Lens): RectShape[] {
  const h = BARRIER_REACH - l.D / 2;
  const y = (BARRIER_REACH + l.D / 2) / 2;
  const x = l.x0 - l.stopDepth / 2;
  return [
    { kind: 'rect', x, y, w: l.stopDepth, h, angle: 0 },
    { kind: 'rect', x, y: -y, w: l.stopDepth, h, angle: 0 },
  ];
}

/**
 * Fresnel power transmission through the curved face for the ray entering
 * at height η (impedance-matched glass: only the angles differ).
 */
export function faceTransmission(eta: number, f: number, n: number): number {
  const al = Math.atan(Math.abs(sagSlope(eta, f, n)));
  const sb = Math.min(n * Math.sin(al), 1);
  const ca = Math.cos(al);
  const cb = Math.sqrt(1 - sb * sb);
  const r = (ca - cb) / (ca + cb);
  return 1 - r * r;
}

/** Sine of the angle at which the ray entering at height η ≥ 0 heads for the focus. */
export function raySine(eta: number, f: number, n: number): number {
  const yp = (eta * f) / (f + sag(eta, f, n));
  return yp / Math.hypot(f, yp);
}

/**
 * The soft edges' target amplitude transmission at height y (tank units).
 *
 * The screen at the focus sees the light arriving at each angle: its pattern
 * is the transform of the light's amplitude over the sine of that angle, s.
 * A raised cosine over s (flat in the middle, fading to 0 over the outer
 * `taper / (D/2)` of the range) gives a dot with small side lobes. But this
 * fast lens bends the edges' rays least per unit height (s grows more slowly
 * than η toward the edge), so the power of an even beam crowds into fewer
 * angles there: the amplitude over s rises toward the edges by
 * √(dη/ds · T) (T: the curved face's transmission), up to 1.4× at f/1. A
 * plain fade over η would leave that rise in, and side lobes ten times
 * higher. So the stops divide it out: t(η) = cosine(s(η)) · g(0)/g(η),
 * g = √(T · dη/ds), which is 1 on the axis and falls gently outward, then
 * fades to 0 at the opening's edge. Beyond the edge, 0 (the stops).
 */
export function taperTarget(l: Lens, y: number): number {
  const a = l.D / 2;
  const ay = Math.abs(y);
  if (ay >= a) return 0;
  const w = l.taper ?? 0;
  if (w <= 0) return 1;
  const { f, n } = l;
  const smax = raySine(a, f, n);
  const frac = Math.min(w / a, 1);
  const s = raySine(ay, f, n);
  const s0 = (1 - frac) * smax;
  const cosine = s <= s0 ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (s - s0)) / (smax - s0));
  // ds/dη here and on the axis, by central differences (one-sided at the axis).
  const h = 1e-5 * a;
  const slope = (raySine(Math.min(ay + h, a), f, n) - raySine(Math.max(ay - h, 0), f, n)) / (Math.min(ay + h, a) - Math.max(ay - h, 0));
  const slope0 = raySine(h, f, n) / h;
  const comp = Math.sqrt(slope / (slope0 * faceTransmission(ay, f, n)));
  return Math.min(cosine * comp, 1);
}

/**
 * Amplitude decay per cell through an obstruction at full coverage, for a
 * wave of λ cells: the damping over the grid's group velocity along x. In
 * the continuum it is 0.8 (OBSTACLE_SIGMA); on the grid waves run a little
 * slower, so it is 0.81 at 20 cells per λ and 0.82 at 12, as measured
 * (tests/lens.test.ts).
 */
export function absorberDecay(lambdaCells: number): number {
  const k = discreteK(lambdaCells);
  const w = (2 * Math.PI) / lambdaCells;
  return OBSTACLE_SIGMA * (Math.cos((w * COURANT) / 2) / Math.cos(k / 2));
}

/**
 * The amplitude transmission the soft stops give at height y: the target,
 * except that the stops' depth sets a floor (all of it absorbing lets
 * exp(−decay·depth) through); 1 inside the opening and 0 beyond it for hard
 * edges. The focal-plane reference (lensReference.ts) multiplies the field
 * at the flat face by this.
 */
export function transmission(l: Lens, y: number, gridHeight: number, lambdaCells: number): number {
  const t = taperTarget(l, y);
  if (!(l.taper && l.taper > 0) || t === 0) return t;
  return Math.max(t, Math.exp(-absorberDecay(lambdaCells) * l.stopDepth * gridHeight));
}

/**
 * Draw the soft edges into a grid's mask (obstruction coverage, combined with
 * what is there by taking the larger): a slab as deep as the stops, just in
 * front of the flat face, whose coverage m(y) grows toward the edges so that
 * the light through it, exp(−decay·depth·m), follows taperTarget. Nothing
 * for hard edges.
 */
export function rasterizeTaper(l: Lens, g: GridSpec, lambdaCells: number, mask: Float32Array): Float32Array {
  const w = l.taper ?? 0;
  if (w <= 0) return mask;
  const H = g.height;
  const a = l.D / 2;
  const depth = l.stopDepth * H; // cells
  const kd = absorberDecay(lambdaCells) * depth;
  const xr = l.x0 * H + g.pml; // the slab's right face, cells
  const xl = xr - depth;
  const i0 = Math.max(0, Math.floor(xl) - 1);
  const i1 = Math.min(g.nx - 1, Math.ceil(xr) + 1);
  for (let j = 0; j < g.ny; j++) {
    const y = (j + 0.5 - g.pml) / H - 0.5;
    const ay = Math.abs(y);
    if (ay >= a + 2 / H) continue;
    const t = taperTarget(l, y);
    if (t >= 1) continue;
    const m = t <= 0 ? 1 : Math.min(1, -Math.log(t) / kd);
    if (m <= 0) continue;
    for (let i = i0; i <= i1; i++) {
      const x = i + 0.5;
      const cov = m * coverage(Math.max(xl - x, x - xr));
      const k = j * g.nx + i;
      if (cov > mask[k]) mask[k] = cov;
    }
  }
  return mask;
}

/** Height where the soft edges' fade begins (where taperTarget's raised cosine starts), or D/2 for hard edges. */
export function taperStart(l: Lens): number {
  const a = l.D / 2;
  const w = l.taper ?? 0;
  if (w <= 0) return a;
  const s0 = (1 - Math.min(w / a, 1)) * raySine(a, l.f, l.n);
  let lo = 0;
  let hi = a;
  for (let it = 0; it < 50; it++) {
    const m = (lo + hi) / 2;
    if (raySine(m, l.f, l.n) < s0) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** The soft edges' bands (for drawing): from where the fade starts to the opening's edge, top then bottom; none for hard edges. */
export function taperBands(l: Lens): RectShape[] {
  if ((l.taper ?? 0) <= 0) return [];
  const a = l.D / 2;
  const w = a - taperStart(l);
  const x = l.x0 - l.stopDepth / 2;
  return [
    { kind: 'rect', x, y: a - w / 2, w: l.stopDepth, h: w, angle: 0 },
    { kind: 'rect', x, y: -(a - w / 2), w: l.stopDepth, h: w, angle: 0 },
  ];
}

/** The glass's outline in tank coordinates: the flat face, then the hyperbola from top to bottom. */
export function lensOutline(l: Lens, samples = 64): [number, number][] {
  const { xv } = lensGeometry(l);
  const out: [number, number][] = [
    [l.x0, -l.D / 2],
    [l.x0, l.D / 2],
  ];
  for (let k = 0; k <= samples; k++) {
    const y = l.D / 2 - (k * l.D) / samples;
    out.push([xv - sag(Math.abs(y), l.f, l.n), y]);
  }
  return out;
}

/**
 * The curved face's sag (cells) at heights |η| (cells), corrected for the
 * grid: the phase from the face to the focus along the ray, with the grid's
 * wavenumber in the ray's direction, equals the on-axis phase, with glass of
 * phase n·k0 per cell (true with the corrected index):
 *   k(θ)·√((fc + u)² + η²) − n·k0·u − k0·fc = 0,  θ = atan(|η| / (fc + u)),
 * solved for u in [0, fc] by bisection.
 */
export function designSag(l: Lens, H: number, lambdaCells: number, etas: ArrayLike<number>): Float64Array {
  const fc = l.f * H;
  const k0 = discreteK(lambdaCells);
  const out = new Float64Array(etas.length);
  for (let q = 0; q < etas.length; q++) {
    const eta = Math.abs(etas[q]);
    if (eta === 0) continue;
    let lo = 0;
    let hi = fc;
    for (let it = 0; it < 50; it++) {
      const u = (lo + hi) / 2;
      const g = gridWavenumber(lambdaCells, Math.atan2(eta, fc + u)) * Math.hypot(fc + u, eta) - l.n * k0 * u - k0 * fc;
      if (g > 0) lo = u;
      else hi = u;
    }
    out[q] = (lo + hi) / 2;
  }
  return out;
}

/**
 * The glass for a grid: the excess index (corrected, see materialIndex) times
 * each cell's coverage, antialiased over about one cell like the mask. The
 * index is linear in coverage, which keeps the optical path right across the
 * antialiased edges. The vertex stays at lensGeometry's xv (so the focus is
 * where the page says) and the face follows designSag.
 */
export function rasterizeGlass(l: Lens, g: GridSpec, lambdaCells: number, out?: Float32Array): Float32Array {
  const glass = out && out.length === g.nx * g.ny ? out : new Float32Array(g.nx * g.ny);
  glass.fill(0);
  const H = g.height;
  const e = materialIndex(l.n, lambdaCells) - 1;
  if (e === 0) return glass;
  const { xv, yGlass } = lensGeometry(l);
  const yg = yGlass * H + 2; // cells
  const xf = l.x0 * H + g.pml;
  const xs0 = xv * H + g.pml;
  // Rows that may hold glass, and their heights from the axis (cells).
  const j0 = Math.max(0, Math.floor(g.pml + H / 2 - yg) - 1);
  const j1 = Math.min(g.ny - 1, Math.ceil(g.pml + H / 2 + yg) + 1);
  const etas: number[] = [];
  for (let j = j0; j <= j1; j++) etas.push(j + 0.5 - g.pml - H / 2);
  const u = designSag(l, H, lambdaCells, etas);
  const i0 = Math.max(0, Math.floor(xf) - 2);
  for (let q = 0; q < etas.length; q++) {
    const j = j0 + q;
    const ay = Math.abs(etas[q]);
    // Slope of the face from the neighbouring rows (one cell apart).
    const up = q + 1 < etas.length ? u[q + 1] : u[q];
    const dn = q > 0 ? u[q - 1] : u[q];
    const span = (q + 1 < etas.length ? 1 : 0) + (q > 0 ? 1 : 0);
    const slope = span > 0 ? (up - dn) / span : 0;
    const norm = Math.sqrt(1 + slope * slope);
    const xs = Math.max(xs0 - u[q], xf);
    const i1 = Math.min(g.nx - 1, Math.ceil(xs) + 2);
    for (let i = i0; i <= i1; i++) {
      const x = i + 0.5;
      const sd = Math.max(xf - x, (x - xs) / norm, ay - yg);
      const cov = coverage(sd);
      if (cov > 0) glass[j * g.nx + i] = e * cov;
    }
  }
  return glass;
}
