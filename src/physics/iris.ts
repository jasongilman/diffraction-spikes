/**
 * The iPhone 18 Pro main camera's six-blade iris, as a mechanism: turning the
 * ring swings every blade about its ring pin while its big curved slot slides
 * on a fixed pin. The opening is whatever the blades leave of the round stop.
 *
 * COORDINATES. The page's pupil convention (config/types.ts) with one choice
 * made for cameras: the iris is seen from BEHIND the lens, looking out through
 * it, which is how the photo is oriented. Then a spike is perpendicular to its
 * edge on screen, as on the telescope tab, and the simulated star matches an
 * upright portrait photo. The traced data (data/iphone18Iris.ts) looks at the
 * front of the phone with y down; turning it 180° (x, y) → (−x, −y) gives the
 * view from behind with y up. Units: the stop's radius = 1.
 *
 * Measured, estimated and assumed values are listed in data/iphone18Iris.ts.
 */
import { IPHONE18_BLADE, IPHONE18_CAMERA, IPHONE18_EDGES, IPHONE18_MECHANISM, type Pt } from '../data/iphone18Iris';

export type { Pt };

const DEG = Math.PI / 180;
const mod = (a: number, m: number) => ((a % m) + m) % m;

/** Which part of a blade an opening edge belongs to. */
export type EdgeKind = 'long' | 'nub' | 'tip' | 'other';

export interface BladePose {
  /** Ring pin (the blade's pivot), page coordinates. */
  pivot: Pt;
  /** Fixed pin, page coordinates. */
  fixedPin: Pt;
}

export interface Blade {
  pose: BladePose;
  /** Outline, page coordinates. */
  outer: Pt[];
  /** Holes and slots, page coordinates (all outside the stop). */
  holes: Pt[][];
}

export type OpeningEdge =
  | { type: 'arc'; from: Pt; to: Pt }
  | {
      type: 'straight';
      blade: number;
      /** Index of the edge in the blade outline. */
      edge: number;
      kind: EdgeKind;
      from: Pt;
      to: Pt;
      length: number;
      /** Direction, degrees in [0, 180), page coordinates. */
      dir: number;
    };

export interface Opening {
  /** Outline, counter-clockwise, page coordinates (arcs of the stop sampled every 2°). */
  vertices: Pt[];
  edges: OpeningEdge[];
  /** Area, in units of the stop radius squared (π when fully open). */
  area: number;
}

export const IRIS_LIMITS = { rotorOpen: IPHONE18_MECHANISM.rotorOpen, rotorClosed: IPHONE18_MECHANISM.rotorClosed } as const;
export const IRIS_CAMERA = IPHONE18_CAMERA;

export function clampRotor(rotor: number): number {
  const { rotorOpen: lo, rotorClosed: hi } = IRIS_LIMITS;
  return Number.isFinite(rotor) ? Math.min(hi, Math.max(lo, rotor)) : lo;
}

function edgeKind(i: number): EdgeKind {
  if (i === IPHONE18_EDGES.long) return 'long';
  if (i === IPHONE18_EDGES.nub) return 'nub';
  if (i >= IPHONE18_EDGES.tipFirst && i <= IPHONE18_EDGES.tipLast) return 'tip';
  return 'other';
}

function pointInPoly(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Pose of blade k at ring angle `rotor` (degrees), in the traced frame: its
 * pivot hole sits on ring pin k and its big curved slot passes through fixed
 * pin k. Returns the rotation and translation that place the blade outline,
 * or null if the fixed pin would leave the slot.
 */
function tracedPose(k: number, rotor: number): { angle: number; P: Pt; F: Pt } | null {
  const m = IPHONE18_MECHANISM;
  const psi = m.orientationDeg * DEG + (k * 2 * Math.PI) / m.blades;
  const phi = psi + rotor * DEG;
  const P: Pt = [m.rotorPinRadius * Math.cos(phi), m.rotorPinRadius * Math.sin(phi)];
  const F: Pt = [m.fixedPinRadius * Math.cos(psi), m.fixedPinRadius * Math.sin(psi)];
  const d: Pt = [F[0] - P[0], F[1] - P[1]];
  const D = Math.hypot(d[0], d[1]);
  // In the blade's frame the fixed pin is at distance D from the pivot and on
  // the slot's centre-line circle: intersect the two circles.
  const s = m.bladeScale;
  const C: Pt = [IPHONE18_BLADE.slotCenter[0] * s, IPHONE18_BLADE.slotCenter[1] * s];
  const R = IPHONE18_BLADE.slotRadius * s;
  const dc = Math.hypot(C[0], C[1]);
  if (D > dc + R || D < Math.abs(dc - R)) return null;
  const a = (D * D - R * R + dc * dc) / (2 * dc);
  const h = Math.sqrt(Math.max(D * D - a * a, 0));
  const u: Pt = [C[0] / dc, C[1] / dc];
  const n: Pt = [-u[1], u[0]];
  for (const sg of [1, -1]) {
    const Fb: Pt = [a * u[0] + sg * h * n[0], a * u[1] + sg * h * n[1]];
    if (!pointInPoly(Fb[0] / s, Fb[1] / s, IPHONE18_BLADE.holes.bigCurvedSlot)) continue;
    return { angle: Math.atan2(d[1], d[0]) - Math.atan2(Fb[1], Fb[0]), P, F };
  }
  return null;
}

/** Traced coordinates (front view, y down) → page coordinates (behind view, y up). */
const toPage = ([x, y]: Pt): Pt => [-x, -y];

/**
 * All six blades at ring angle `rotor` (degrees; clamped to the iris's
 * travel), page coordinates.
 */
export function irisBlades(rotor: number): Blade[] {
  const r = clampRotor(rotor);
  const s = IPHONE18_MECHANISM.bladeScale;
  const blades: Blade[] = [];
  for (let k = 0; k < IPHONE18_MECHANISM.blades; k++) {
    const pose = tracedPose(k, r);
    if (!pose) throw new Error(`iris blade ${k} has no pose at ring angle ${r}°`);
    const c = Math.cos(pose.angle);
    const sn = Math.sin(pose.angle);
    const place = ([x, y]: Pt): Pt => toPage([x * s * c - y * s * sn + pose.P[0], x * s * sn + y * s * c + pose.P[1]]);
    blades.push({
      pose: { pivot: toPage(pose.P), fixedPin: toPage(pose.F) },
      outer: IPHONE18_BLADE.outer.map(place),
      holes: Object.values(IPHONE18_BLADE.holes).map((h) => h.map(place)),
    });
  }
  return blades;
}

/** Rays cast from the axis to find the opening's outline. */
const RAYS = 2048;
const ARC_STEP_DEG = 2;

const openingCache = new Map<number, Opening>();

/**
 * The opening at ring angle `rotor`: the part of the stop (the unit disc) that
 * no blade covers, found by casting rays from the axis (the opening is
 * star-shaped about it). Each run of rays that first meet the same blade edge
 * (or the stop) becomes one edge of the outline; corners are the exact
 * intersections of neighbouring edges, so only facets narrower than the ray
 * spacing (about 0.003 of the radius at the stop) can be missed.
 */
export function irisOpening(rotor: number): Opening {
  const r = clampRotor(rotor);
  const key = Math.round(r * 1e6) / 1e6;
  const hit = openingCache.get(key);
  if (hit) return hit;
  const result = computeOpening(irisBlades(r));
  if (openingCache.size > 512) openingCache.clear();
  openingCache.set(key, result);
  return result;
}

/** Distance from the axis to the segment ab. */
function segmentDistance(a: Pt, b: Pt): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const L2 = ex * ex + ey * ey;
  const t = L2 > 0 ? Math.min(1, Math.max(0, -(a[0] * ex + a[1] * ey) / L2)) : 0;
  return Math.hypot(a[0] + t * ex, a[1] + t * ey);
}

function computeOpening(blades: Blade[]): Opening {
  // Segments that reach inside the stop: flat [ax, ay, ex, ey] and their labels "blade:edge".
  const segs: number[] = [];
  const segLabels: string[] = [];
  blades.forEach((b, bi) =>
    b.outer.forEach((a, ei) => {
      const c = b.outer[(ei + 1) % b.outer.length];
      if (segmentDistance(a, c) >= 1) return;
      segs.push(a[0], a[1], c[0] - a[0], c[1] - a[1]);
      segLabels.push(`${bi}:${ei}`);
    }),
  );
  const sg = Float64Array.from(segs);
  const nSeg = segLabels.length;
  const labels: string[] = new Array(RAYS);
  for (let i = 0; i < RAYS; i++) {
    const t = (2 * Math.PI * i) / RAYS;
    const dx = Math.cos(t);
    const dy = Math.sin(t);
    let best = 1;
    let hit = -1;
    for (let k = 0; k < nSeg; k++) {
      const o = 4 * k;
      const ax = sg[o];
      const ay = sg[o + 1];
      const ex = sg[o + 2];
      const ey = sg[o + 3];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const rr = (ax * ey - ay * ex) / den;
      const s = (ax * dy - ay * dx) / den;
      if (rr > 0 && rr < best && s >= 0 && s <= 1) {
        best = rr;
        hit = k;
      }
    }
    labels[i] = hit < 0 ? 'stop' : segLabels[hit];
  }
  if (labels.every((l) => l === 'stop')) {
    const v: Pt[] = [];
    for (let a = 0; a < 360; a += ARC_STEP_DEG) v.push([Math.cos(a * DEG), Math.sin(a * DEG)]);
    return { vertices: v, edges: [{ type: 'arc', from: [1, 0], to: [1, 0] }], area: Math.PI };
  }

  // Runs of identical labels, starting at a label change.
  const start = labels.findIndex((l, i) => l !== labels[(i - 1 + RAYS) % RAYS]);
  const runs: { label: string; i0: number }[] = [];
  for (let i = 0; i < RAYS; i++) {
    const l = labels[(start + i) % RAYS];
    if (runs.length === 0 || runs[runs.length - 1].label !== l) runs.push({ label: l, i0: start + i });
  }
  const lineOf = (label: string): [Pt, Pt] => {
    const [bi, ei] = label.split(':').map(Number);
    const o = blades[bi].outer;
    return [o[ei], o[(ei + 1) % o.length]];
  };
  /** The corner between run A and run B, near ray index i. */
  const corner = (A: string, B: string, i: number): Pt => {
    const t = (2 * Math.PI * i) / RAYS;
    const ray: Pt = [Math.cos(t), Math.sin(t)];
    if (A !== 'stop' && B !== 'stop') {
      const [a1, a2] = lineOf(A);
      const [b1, b2] = lineOf(B);
      const d1 = [a2[0] - a1[0], a2[1] - a1[1]];
      const d2 = [b2[0] - b1[0], b2[1] - b1[1]];
      const den = d1[0] * d2[1] - d1[1] * d2[0];
      if (Math.abs(den) > 1e-12) {
        const s = ((b1[0] - a1[0]) * d2[1] - (b1[1] - a1[1]) * d2[0]) / den;
        return [a1[0] + s * d1[0], a1[1] + s * d1[1]];
      }
    }
    const L = A !== 'stop' ? A : B;
    if (L === 'stop') return ray;
    // Where the edge's line crosses the stop, nearest the ray.
    const [q1, q2] = lineOf(L);
    const d = [q2[0] - q1[0], q2[1] - q1[1]];
    const aa = d[0] * d[0] + d[1] * d[1];
    const bb = 2 * (q1[0] * d[0] + q1[1] * d[1]);
    const cc = q1[0] * q1[0] + q1[1] * q1[1] - 1;
    const disc = Math.sqrt(Math.max(bb * bb - 4 * aa * cc, 0));
    const pts = [(-bb + disc) / (2 * aa), (-bb - disc) / (2 * aa)].map((s): Pt => [q1[0] + s * d[0], q1[1] + s * d[1]]);
    const dist = (p: Pt) => Math.hypot(p[0] - ray[0], p[1] - ray[1]);
    return dist(pts[0]) <= dist(pts[1]) ? pts[0] : pts[1];
  };

  const vertices: Pt[] = [];
  const edges: OpeningEdge[] = [];
  for (let k = 0; k < runs.length; k++) {
    const prev = runs[(k - 1 + runs.length) % runs.length];
    const A = runs[k];
    const B = runs[(k + 1) % runs.length];
    const v0 = corner(prev.label, A.label, A.i0);
    const v1 = corner(A.label, B.label, B.i0);
    vertices.push(v0);
    if (A.label === 'stop') {
      const a0 = Math.atan2(v0[1], v0[0]);
      let a1 = Math.atan2(v1[1], v1[0]);
      while (a1 <= a0) a1 += 2 * Math.PI;
      for (let a = a0 + ARC_STEP_DEG * DEG; a < a1; a += ARC_STEP_DEG * DEG) vertices.push([Math.cos(a), Math.sin(a)]);
      edges.push({ type: 'arc', from: v0, to: v1 });
    } else {
      const [bi, ei] = A.label.split(':').map(Number);
      edges.push({
        type: 'straight',
        blade: bi,
        edge: ei,
        kind: edgeKind(ei),
        from: v0,
        to: v1,
        length: Math.hypot(v1[0] - v0[0], v1[1] - v0[1]),
        dir: mod(Math.atan2(v1[1] - v0[1], v1[0] - v0[0]) / DEG, 180),
      });
    }
  }
  let area = 0;
  for (let i = 0; i < vertices.length; i++) {
    const [x1, y1] = vertices[i];
    const [x2, y2] = vertices[(i + 1) % vertices.length];
    area += x1 * y2 - x2 * y1;
  }
  // Ray order is counter-clockwise, so the outline is too.
  return { vertices, edges, area: Math.abs(area) / 2 };
}

/**
 * f-number at ring angle `rotor`: the entrance pupil scales with the opening,
 * so N = 1.48 · sqrt(π / area). (For a non-round opening this is the f-number
 * of a round one that lets in the same light.)
 */
export function irisFNumber(rotor: number): number {
  return IPHONE18_CAMERA.fullOpenF * Math.sqrt(Math.PI / irisOpening(rotor).area);
}

/** (ring angle, f-number) every 0.05° across the iris's travel. */
let fTable: [number, number][] | null = null;
function table(): [number, number][] {
  if (fTable) return fTable;
  const { rotorOpen, rotorClosed } = IRIS_LIMITS;
  const steps = Math.ceil((rotorClosed - rotorOpen) / 0.05);
  fTable = [];
  for (let i = 0; i <= steps; i++) {
    const r = i === steps ? rotorClosed : rotorOpen + i * 0.05;
    fTable.push([r, irisFNumber(r)]);
  }
  return fTable;
}

/** (ring angle, f-number) pairs every 0.05° from the open end to the closed end. */
export function irisTable(): readonly (readonly [number, number])[] {
  return table();
}

/** The iris's f-number range: [f/1.48, f-number at the closed end]. */
export function irisFRange(): [number, number] {
  const t = table();
  return [IPHONE18_CAMERA.fullOpenF, t[t.length - 1][1]];
}

/**
 * Ring angle that gives f-number N (clamped to the iris's range). The
 * blades reach the stop only a little before f/1.48 turns into f/1.49, so
 * f/1.48 and below give the fully open end of the travel, with the blades
 * well clear of the stop.
 */
export function irisRotorForF(N: number): number {
  const t = table();
  if (!(N > IPHONE18_CAMERA.fullOpenF + 1e-6)) return IRIS_LIMITS.rotorOpen;
  for (let i = 1; i < t.length; i++) {
    if (t[i][1] >= N) {
      const [r0, n0] = t[i - 1];
      const [r1, n1] = t[i];
      const r = n1 > n0 ? r0 + ((N - n0) / (n1 - n0)) * (r1 - r0) : r1;
      // Refine with two secant steps on the exact f-number.
      let a = r0;
      let fa = n0 - N;
      let b = r;
      let fb = irisFNumber(b) - N;
      for (let k = 0; k < 2 && Math.abs(fb) > 1e-6 && fb !== fa; k++) {
        const c = b - (fb * (b - a)) / (fb - fa);
        a = b;
        fa = fb;
        b = Math.min(r1, Math.max(r0, c));
        fb = irisFNumber(b) - N;
      }
      return b;
    }
  }
  return IRIS_LIMITS.rotorClosed;
}

/** A family of parallel opening edges: one pair of opposite spikes. */
export interface IrisSpikeGroup {
  /** Edge direction, degrees in [0, 180). The spikes run at +90° and +270°. */
  angle: number;
  /** Total length of the edges in the group (stop radii). */
  length: number;
  /** length / the longest group's length. */
  strength: number;
  /** The blade part most of the length comes from. */
  kind: EdgeKind;
}

/** Edges within this angle (degrees) count as parallel. */
const MERGE_DEG = 4;
/** Groups shorter than this fraction of the longest make no visible spike. */
const MIN_STRENGTH = 0.05;

/**
 * The opening's straight-edge directions modulo 180°, each with the total
 * length of its edges. Light diffracted by a straight edge spreads at right
 * angles to it, and the spike's share of the light grows with the edge's
 * length. A kind of edge (long or nub) whose total length is under 5% of
 * the other kind's makes no visible spikes, and its three directions are
 * left out together (deciding direction by direction would let them drop out
 * one at a time, for a moment of 10 spikes). Any other group shorter than 5%
 * of the longest is left out too. The facets of the blades' rounded tips are left out too (they
 * trace a curve, which makes a faint fan).
 * Sorted by angle.
 */
export function irisSpikeGroups(opening: Opening): IrisSpikeGroup[] {
  const groups: { angle: number; length: number; byKind: Map<EdgeKind, number> }[] = [];
  for (const e of opening.edges) {
    // The rounded tip's facets trace a curve: it spreads its light into a
    // faint fan, not spikes.
    if (e.type !== 'straight' || e.kind === 'tip' || !(e.length > 0)) continue;
    const g = groups.find((g) => {
      const d = mod(g.angle - e.dir, 180);
      return Math.min(d, 180 - d) < MERGE_DEG;
    });
    if (g) {
      g.length += e.length;
      g.byKind.set(e.kind, (g.byKind.get(e.kind) ?? 0) + e.length);
    } else {
      groups.push({ angle: e.dir, length: e.length, byKind: new Map([[e.kind, e.length]]) });
    }
  }
  const max = Math.max(0, ...groups.map((g) => g.length));
  const kindOf = (g: (typeof groups)[number]) => [...g.byKind.entries()].sort((a, b) => b[1] - a[1])[0][0];
  // Decide by kind as well as by group: the three directions of one kind
  // fade together, so their spikes come and go together too.
  const kindTotal = new Map<EdgeKind, number>();
  for (const g of groups) kindTotal.set(kindOf(g), (kindTotal.get(kindOf(g)) ?? 0) + g.length);
  const maxKind = Math.max(0, ...kindTotal.values());
  return groups
    .filter((g) => {
      const k = kindOf(g);
      return k === 'long' || k === 'nub' ? kindTotal.get(k)! >= MIN_STRENGTH * maxKind : g.length >= MIN_STRENGTH * max;
    })
    .map((g) => ({
      angle: g.angle,
      length: g.length,
      strength: g.length / max,
      kind: kindOf(g),
    }))
    .sort((a, b) => a.angle - b.angle);
}

/** Total length of the opening's edges of one kind (stop radii). */
export function irisEdgeLength(opening: Opening, kind: EdgeKind): number {
  let sum = 0;
  for (const e of opening.edges) if (e.type === 'straight' && e.kind === kind) sum += e.length;
  return sum;
}
