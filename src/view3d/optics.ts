/**
 * Geometric optics of a classical Cassegrain telescope (pure math, no three.js).
 *
 * Coordinates: z is the optical axis and starlight travels toward −z. The primary
 * vertex is at z = 0, the secondary sits in front of it at z = +s, and the final
 * (Cassegrain) focus lies behind the primary at z = −b. x and y are pupil
 * coordinates scaled by the aperture radius (see src/config/types.ts).
 *
 * Both mirrors are real conics, so on-axis rays meet at a single point:
 *   - the primary is a paraboloid: every ray parallel to the axis reflects
 *     through its focus F1 = (0, 0, f1);
 *   - the secondary is a hyperboloid whose two foci are F1 and F2 = (0, 0, −b):
 *     any ray heading for one focus of a hyperboloid reflects toward the other.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CassegrainDesign {
  apertureRadius: number; // primary radius (scene units), default 1
  primaryFocalLength: number; // f1 (paraboloid z = r^2/(4 f1)), default 1.6
  secondaryZ: number; // z of secondary vertex
  secondaryRadius: number; // = obstruction * apertureRadius
  secondaryConic: number; // hyperboloid conic constant K < -1
  secondaryVertexRadius: number; // R2 (radius of curvature, convex as seen from primary)
  focusZ: number; // z of final focus (negative: behind primary)
  holeRadius: number; // central hole in primary
}

export interface RayPath {
  /** star-side start → strut plane → primary → secondary → sensor (truncated if the ray is lost). */
  points: Vec3[];
  hitSensor: boolean;
}

/**
 * A rotationally symmetric conic surface with vertex at (0, 0, z0) and vertex
 * curvature c = 1/R. Its sag z − z0 = c r² / (1 + sqrt(1 − (1+K) c² r²)) is the
 * root through the vertex of the implicit quadric
 *     F(x, y, z) = c (x² + y²) − 2 s + (1 + K) c s² = 0,   s = z − z0.
 */
interface Conic {
  z0: number;
  c: number;
  k: number; // conic constant K (−1 paraboloid, < −1 hyperboloid)
}

/**
 * Obstruction ratios outside this range give a degenerate design (secondary at
 * F1, or a concave "hyperboloid"); the 3D model clamps to it.
 */
const MIN_OBSTRUCTION = 0.15;
const MAX_OBSTRUCTION = 0.6;
/** Height of the spider plane above the rim of the secondary (fraction of R). */
const SPIDER_GAP = 0.04;
const EPS = 1e-9;

const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3, t = 1): Vec3 => vec(a.x + b.x * t, a.y + b.y * t, a.z + b.z * t);
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export function normalize(a: Vec3): Vec3 {
  const l = Math.hypot(a.x, a.y, a.z);
  return vec(a.x / l, a.y / l, a.z / l);
}

/** Sag z − z0 of a conic at radius r (NaN beyond the surface's extent). */
export function conicSag(c: number, k: number, r: number): number {
  return (c * r * r) / (1 + Math.sqrt(1 - (1 + k) * c * c * r * r));
}

/** Specular reflection of direction d about surface normal n (n need not be unit). */
export function reflect(d: Vec3, n: Vec3): Vec3 {
  const u = normalize(n);
  const k = 2 * dot(d, u);
  return vec(d.x - k * u.x, d.y - k * u.y, d.z - k * u.z);
}

/** Gradient of the implicit quadric: a (non-unit) surface normal at p. */
function conicNormal(q: Conic, p: Vec3): Vec3 {
  const s = p.z - q.z0;
  return vec(2 * q.c * p.x, 2 * q.c * p.y, -2 + 2 * (1 + q.k) * q.c * s);
}

/**
 * Smallest t > 0 at which the ray p + t d meets the sheet of the conic that
 * contains the vertex (a hyperboloid has a second, unwanted sheet), or NaN.
 */
function intersectConic(q: Conic, p: Vec3, d: Vec3): number {
  const kk = 1 + q.k;
  const s0 = p.z - q.z0;
  const a = q.c * (d.x * d.x + d.y * d.y) + kk * q.c * d.z * d.z;
  const b = 2 * q.c * (p.x * d.x + p.y * d.y) - 2 * d.z + 2 * kk * q.c * s0 * d.z;
  const cc = q.c * (p.x * p.x + p.y * p.y) - 2 * s0 + kk * q.c * s0 * s0;

  let roots: number[];
  if (Math.abs(a) < 1e-14) {
    roots = Math.abs(b) < 1e-14 ? [] : [-cc / b];
  } else {
    const disc = b * b - 4 * a * cc;
    if (disc < 0) return NaN;
    // Numerically stable form of the quadratic formula.
    const sq = Math.sqrt(disc);
    const qq = -0.5 * (b + (b >= 0 ? sq : -sq));
    roots = [qq / a, qq !== 0 ? cc / qq : NaN];
  }
  // For K ≠ −1 the quadric is symmetric about s = 1/((1+K)c); keep the vertex side.
  const centre = kk !== 0 ? 1 / (kk * q.c) : NaN;
  let best = NaN;
  for (const t of roots) {
    if (!(t > EPS)) continue;
    if (kk !== 0) {
      const s = s0 + t * d.z - centre;
      if (Math.sign(s) !== Math.sign(-centre)) continue;
    }
    if (!(t >= best)) best = t;
  }
  return best;
}

function primaryConic(d: CassegrainDesign): Conic {
  return { z0: 0, c: 1 / (2 * d.primaryFocalLength), k: -1 };
}

function secondaryConicOf(d: CassegrainDesign): Conic {
  return { z0: d.secondaryZ, c: 1 / d.secondaryVertexRadius, k: d.secondaryConic };
}

/**
 * Hyperboloid with foci F1 = (0,0,f1) and F2 = (0,0,focusZ) and vertex at z = v
 * on the branch nearer F1. With half focal separation e and semi-axis a:
 *   a = e − (f1 − v),  b² = e² − a²,  R2 = b²/a,  K = −(e/a)².
 */
function hyperboloid(f1: number, focusZ: number, v: number): { R2: number; K: number } {
  const e = (f1 - focusZ) / 2;
  const a = e - (f1 - v);
  return { R2: (e * e - a * a) / a, K: -((e / a) ** 2) };
}

/**
 * Design a classical Cassegrain whose secondary just intercepts the full beam:
 * the marginal ray (from the primary's rim toward F1) meets the secondary at
 * radius obstruction·R, so the secondary's shadow is exactly the obstruction.
 * The secondary's vertex height is found by bisection (the footprint radius
 * grows monotonically as the secondary moves away from F1).
 */
export function designCassegrain(opts: {
  apertureRadius?: number;
  primaryFocalLength?: number;
  obstruction: number;
  backFocus?: number;
}): CassegrainDesign {
  const R = opts.apertureRadius ?? 1;
  const f1 = opts.primaryFocalLength ?? 1.6 * R;
  const backFocus = opts.backFocus ?? 0.35 * R;
  const eps = Math.min(MAX_OBSTRUCTION, Math.max(MIN_OBSTRUCTION, opts.obstruction || 0));
  const focusZ = -backFocus;
  const target = eps * R;

  // Marginal ray from the primary rim toward F1.
  const rim = vec(R, 0, (R * R) / (4 * f1));
  const dir = normalize(vec(-rim.x, 0, f1 - rim.z));

  const footprint = (v: number): number => {
    const { R2, K } = hyperboloid(f1, focusZ, v);
    const t = intersectConic({ z0: v, c: 1 / R2, k: K }, rim, dir);
    return Number.isNaN(t) ? Infinity : Math.abs(rim.x + t * dir.x);
  };

  let lo = rim.z; // far from F1: large footprint
  let hi = f1 - 1e-9 * R; // at F1: zero footprint
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (footprint(mid) > target) lo = mid;
    else hi = mid;
  }
  const secondaryZ = (lo + hi) / 2;
  const { R2, K } = hyperboloid(f1, focusZ, secondaryZ);

  return {
    apertureRadius: R,
    primaryFocalLength: f1,
    secondaryZ,
    secondaryRadius: target,
    secondaryConic: K,
    secondaryVertexRadius: R2,
    focusZ,
    // The central zone r < eps·R of the primary lies in the secondary's shadow,
    // so a hole that size costs no light and lets off-axis beams through.
    holeRadius: target,
  };
}

/** z of the secondary's rim (its vertex plus the sag at the clear radius). */
export function secondaryRimZ(d: CassegrainDesign): number {
  return d.secondaryZ + conicSag(1 / d.secondaryVertexRadius, d.secondaryConic, d.secondaryRadius);
}

/** z of the spider plane: the vanes sit just behind (star-side of) the secondary. */
export function spiderPlaneZ(d: CassegrainDesign): number {
  return secondaryRimZ(d) + SPIDER_GAP * d.apertureRadius;
}

/** z of the primary surface at radius r. */
export function primarySag(d: CassegrainDesign, r: number): number {
  return (r * r) / (4 * d.primaryFocalLength);
}

/** z of the secondary surface at radius r. */
export function secondarySag(d: CassegrainDesign, r: number): number {
  return d.secondaryZ + conicSag(1 / d.secondaryVertexRadius, d.secondaryConic, r);
}

/** Effective focal length of the system (f1 × secondary magnification). */
export function effectiveFocalLength(d: CassegrainDesign): number {
  return (d.primaryFocalLength * (d.secondaryZ - d.focusZ)) / (d.primaryFocalLength - d.secondaryZ);
}

/** Point where the ray p + t·dir crosses the plane z = zPlane. */
function atZ(p: Vec3, dir: Vec3, zPlane: number): Vec3 {
  return add(p, dir, (zPlane - p.z) / dir.z);
}

/**
 * Trace a ray entering parallel to the axis at pupil position (x, y), tilted by
 * `tilt` (radians) toward unit direction (tx, ty) in the x-y plane. (x, y) is
 * where the ray crosses the spider plane, so diffracted rays can be launched
 * from points on a strut.
 */
export function traceRay(
  d: CassegrainDesign,
  x: number,
  y: number,
  tilt = 0,
  tx = 1,
  ty = 0,
  startZ = d.secondaryZ + 0.8 * d.apertureRadius,
): RayPath {
  const R = d.apertureRadius;
  const tl = Math.hypot(tx, ty) || 1;
  const sinA = Math.sin(tilt);
  let dir = vec((sinA * tx) / tl, (sinA * ty) / tl, -Math.cos(tilt));
  const pSpider = vec(x * R, y * R, spiderPlaneZ(d));
  const start = atZ(pSpider, dir, startZ);
  const points: Vec3[] = [start, pSpider];
  const lost = (): RayPath => ({ points, hitSensor: false });

  // Blocked by the back of the secondary (its shadow is the central obstruction).
  const pSec0 = atZ(pSpider, dir, secondaryRimZ(d));
  if (Math.hypot(pSec0.x, pSec0.y) < d.secondaryRadius) {
    points.push(pSec0);
    return lost();
  }

  const prim = primaryConic(d);
  let t = intersectConic(prim, pSpider, dir);
  if (Number.isNaN(t)) return lost();
  const pPrim = add(pSpider, dir, t);
  const rPrim = Math.hypot(pPrim.x, pPrim.y);
  if (rPrim > R) {
    // Misses the mirror: carry on to the plane of the rim.
    points.push(atZ(pSpider, dir, primarySag(d, R)));
    return lost();
  }
  if (rPrim < d.holeRadius) {
    // Falls straight through the central hole.
    points.push(atZ(pSpider, dir, d.focusZ));
    return lost();
  }
  points.push(pPrim);
  dir = reflect(dir, conicNormal(prim, pPrim));

  const sec = secondaryConicOf(d);
  t = intersectConic(sec, pPrim, dir);
  const pSec = Number.isNaN(t) ? null : add(pPrim, dir, t);
  if (!pSec || Math.hypot(pSec.x, pSec.y) > d.secondaryRadius * (1 + 1e-6)) {
    // Spills past the secondary toward the sky.
    points.push(atZ(pPrim, dir, startZ));
    return lost();
  }
  points.push(pSec);
  dir = reflect(dir, conicNormal(sec, pSec));

  // Must pass back through the primary's central hole.
  const pHole = atZ(pSec, dir, primarySag(d, d.holeRadius));
  if (Math.hypot(pHole.x, pHole.y) > d.holeRadius) {
    points.push(pHole);
    return lost();
  }
  points.push(atZ(pSec, dir, d.focusZ));
  return { points, hitSensor: true };
}
