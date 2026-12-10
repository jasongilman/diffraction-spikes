/**
 * A camera iris, of any design: blades that close a round stop. A mechanism
 * (an IrisMechanism: the iPhone 18 Pro's traced iris in iphone18Iris.ts, or
 * a parametric lens iris in lensIris.ts) says where its blades are at each
 * setting of its control angle; the Iris class around it finds the opening
 * the blades leave, its f-number, and the spikes its edges make.
 *
 * COORDINATES. The page's pupil convention (config/types.ts) with one choice
 * made for cameras: the iris is seen from BEHIND the lens, looking out through
 * it, which is how the photo is oriented. Then a spike is perpendicular to its
 * edge on screen, as on the telescope tab, and the simulated star matches an
 * upright photo. Units: the stop's radius = 1.
 */

export type Pt = [number, number];

const DEG = Math.PI / 180;
const mod = (a: number, m: number) => ((a % m) + m) % m;

/**
 * Which part of a blade an opening edge belongs to. iPhone: the long inner
 * edge, the nub edge and the rounded tip. Lens iris: each blade's one working
 * edge, straight or curved ('side').
 */
export type EdgeKind = 'long' | 'nub' | 'tip' | 'side' | 'other';

export interface Pin {
  at: Pt;
  /** 'ring': on the ring that turns; 'fixed': on the base plate. */
  kind: 'ring' | 'fixed';
}

export interface Blade {
  /** The blade's pins, page coordinates. */
  pins: Pin[];
  /** Outline, page coordinates. */
  outer: Pt[];
  /** Kind of each outline edge: edge i runs from outer[i] to outer[i + 1]. */
  kinds: EdgeKind[];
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

/** The camera around an iris. */
export interface IrisCamera {
  /** f-number with the opening at the full round stop. */
  fullOpenF: number;
  /** The camera's marked apertures, from the full stop to the most closed. */
  stops: readonly number[];
  /** Diameter of the stop at fullOpenF, mm. */
  stopDiameterMm: number;
}

/** How the iris diagram draws the mechanism (stop radii). */
export interface IrisDiagram {
  /** Half-width of the view. */
  view: number;
  /** Radius of the base plate. */
  plateR: number;
  /** The turning ring's inner and outer radii. */
  ringIn: number;
  ringOut: number;
  /** Key entries for the two kinds of pin. */
  pinNames: Record<Pin['kind'], string>;
  /** One sentence for screen readers: how the mechanism closes the opening. */
  description: string;
}

/** A kind of edge that makes spikes, as the tab names and colours it. */
export interface EdgeKindInfo {
  kind: EdgeKind;
  /** Plural, capitalised: "Long edges". */
  name: string;
  /** For the legend: "Long inner edges". */
  legend: string;
}

/**
 * One design of iris: where its blades are at each setting of its control
 * angle (the "rotor": the ring angle for the iPhone, the blades' swing for a
 * lens iris), from rotorOpen (the full round stop) to rotorClosed.
 */
export interface IrisMechanism {
  /** Identifies the design (cache key). */
  readonly key: string;
  readonly bladeCount: number;
  readonly rotorOpen: number;
  readonly rotorClosed: number;
  /** Spacing of the f-number table, degrees of rotor. */
  readonly tableStep: number;
  readonly camera: IrisCamera;
  readonly diagram: IrisDiagram;
  /** The kinds of edge that make spikes, in display order. */
  readonly edgeKinds: readonly EdgeKindInfo[];
  /**
   * Kinds of edge traced as a curve of short facets: on one blade, a run of
   * them is one curved edge, which spreads its light into a fan (see
   * Iris.spikeGroups). The iPhone's rounded tip is not here: it is left out
   * altogether.
   */
  readonly curvedKinds: readonly EdgeKind[];
  /** All the blades at control angle `rotor` (already clamped), page coordinates. */
  blades(rotor: number): Blade[];
  /** Angle the ring has turned at `rotor`, degrees CCW (page coordinates). */
  ringAngle(rotor: number): number;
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
  /**
   * Width of the fan the group's light spreads into, degrees: 0 for straight
   * edges, the angle a curved edge turns through otherwise.
   */
  fan: number;
}

/** Rays cast from the axis to find the opening's outline. */
const RAYS = 2048;
const RAY_STEP = (2 * Math.PI) / RAYS;
const ARC_STEP_DEG = 2;

/** Edges within this angle (degrees) count as parallel. */
const MERGE_DEG = 4;
/** Groups shorter than this fraction of the longest make no visible spike. */
const MIN_STRENGTH = 0.05;
/**
 * Curved edges make spikes only while each one's fan is narrower than the
 * gap between neighbouring spikes (see Iris.spikeGroups).
 */
export const MAX_FAN_COVER = 1;

/** Distance from the axis to the segment ab. */
function segmentDistance(a: Pt, b: Pt): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const L2 = ex * ex + ey * ey;
  const t = L2 > 0 ? Math.min(1, Math.max(0, -(a[0] * ex + a[1] * ey) / L2)) : 0;
  return Math.hypot(a[0] + t * ex, a[1] + t * ey);
}

/**
 * The opening the blades leave: the part of the stop (the unit disc) that no
 * blade covers, found by casting rays from the axis (the opening must be
 * star-shaped about it). Each run of rays that first meet the same blade edge
 * (or the stop) becomes one edge of the outline; corners are the exact
 * intersections of neighbouring edges, so only facets narrower than the ray
 * spacing (about 0.003 of the radius at the stop) can be missed.
 */
export function computeOpening(blades: Blade[]): Opening {
  // Segments that reach inside the stop.
  const segs: { a: Pt; e: Pt; label: string }[] = [];
  blades.forEach((b, bi) =>
    b.outer.forEach((a, ei) => {
      const c = b.outer[(ei + 1) % b.outer.length];
      if (segmentDistance(a, c) >= 1) return;
      segs.push({ a, e: [c[0] - a[0], c[1] - a[1]], label: `${bi}:${ei}` });
    }),
  );
  const best = new Float64Array(RAYS).fill(1);
  const hitOf = new Int32Array(RAYS).fill(-1);
  segs.forEach(({ a, e }, k) => {
    const [ax, ay] = a;
    const [ex, ey] = e;
    // Only the rays between the segment's ends (seen from the axis, the short
    // way round: no segment passes through the axis), with one to spare.
    const t0 = Math.atan2(ay, ax);
    let dt = Math.atan2(ay + ey, ax + ex) - t0;
    if (dt > Math.PI) dt -= 2 * Math.PI;
    if (dt < -Math.PI) dt += 2 * Math.PI;
    const lo = Math.floor(Math.min(t0, t0 + dt) / RAY_STEP) - 1;
    const hi = Math.ceil(Math.max(t0, t0 + dt) / RAY_STEP) + 1;
    for (let j = lo; j <= hi; j++) {
      const i = mod(j, RAYS);
      const t = i * RAY_STEP;
      const dx = Math.cos(t);
      const dy = Math.sin(t);
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const rr = (ax * ey - ay * ex) / den;
      const s = (ax * dy - ay * dx) / den;
      if (rr > 0 && rr < best[i] && s >= 0 && s <= 1) {
        best[i] = rr;
        hitOf[i] = k;
      }
    }
  });
  const labels: string[] = Array.from(hitOf, (k) => (k < 0 ? 'stop' : segs[k].label));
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
    const t = i * RAY_STEP;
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
        kind: blades[bi].kinds[ei] ?? 'other',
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

/** An edge of the opening as one piece: a straight edge, or a run of facets tracing a curve. */
interface WholeEdge {
  kind: EdgeKind;
  /** Direction of its chord, degrees in [0, 180). */
  dir: number;
  length: number;
  /** Angle it turns through, degrees (0 if straight). */
  fan: number;
}

/** Signed difference b − a of two directions modulo 180°, in (−90°, 90°]. */
function dirDiff(a: number, b: number): number {
  const d = mod(b - a, 180);
  return d > 90 ? d - 180 : d;
}

/**
 * An iris mechanism with what the page needs from it: the opening at each
 * setting, its f-number and spikes, cached per setting.
 */
export class Iris {
  private readonly cache = new Map<number, Opening>();
  private fTable: [number, number][] | null = null;

  constructor(readonly mech: IrisMechanism) {}

  get camera(): IrisCamera {
    return this.mech.camera;
  }
  get rotorOpen(): number {
    return this.mech.rotorOpen;
  }
  get rotorClosed(): number {
    return this.mech.rotorClosed;
  }

  clampRotor(rotor: number): number {
    const { rotorOpen: lo, rotorClosed: hi } = this.mech;
    return Number.isFinite(rotor) ? Math.min(hi, Math.max(lo, rotor)) : lo;
  }

  /** All the blades at `rotor` (clamped to the travel), page coordinates. */
  blades(rotor: number): Blade[] {
    return this.mech.blades(this.clampRotor(rotor));
  }

  /** The opening at `rotor` (clamped to the travel). */
  opening(rotor: number): Opening {
    const r = this.clampRotor(rotor);
    const key = Math.round(r * 1e6) / 1e6;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const result = computeOpening(this.mech.blades(r));
    if (this.cache.size > 512) this.cache.clear();
    this.cache.set(key, result);
    return result;
  }

  /**
   * f-number at `rotor`: the entrance pupil scales with the opening, so
   * N = N_open · sqrt(π / area). (For a non-round opening this is the
   * f-number of a round one that lets in the same light.)
   */
  fNumber(rotor: number): number {
    return this.mech.camera.fullOpenF * Math.sqrt(Math.PI / this.opening(rotor).area);
  }

  /** (rotor, f-number) pairs every tableStep from the open end to the closed end. */
  table(): readonly (readonly [number, number])[] {
    if (this.fTable) return this.fTable;
    const { rotorOpen, rotorClosed, tableStep } = this.mech;
    const steps = Math.ceil((rotorClosed - rotorOpen) / tableStep - 1e-9);
    const t: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const r = i === steps ? rotorClosed : rotorOpen + i * tableStep;
      t.push([r, this.fNumber(r)]);
    }
    this.fTable = t;
    return t;
  }

  /** The iris's f-number range: [the full stop's, the f-number at the closed end]. */
  fRange(): [number, number] {
    const t = this.table();
    return [this.mech.camera.fullOpenF, t[t.length - 1][1]];
  }

  /**
   * Rotor that gives f-number N (clamped to the iris's range). The f-number
   * of the full stop and below give the fully open end of the travel, with
   * the blades clear of the stop.
   */
  rotorForF(N: number): number {
    const t = this.table();
    if (!(N > this.mech.camera.fullOpenF + 1e-6)) return this.mech.rotorOpen;
    for (let i = 1; i < t.length; i++) {
      if (t[i][1] >= N) {
        const [r0, n0] = t[i - 1];
        const [r1, n1] = t[i];
        const r = n1 > n0 ? r0 + ((N - n0) / (n1 - n0)) * (r1 - r0) : r1;
        // Refine with two secant steps on the exact f-number.
        let a = r0;
        let fa = n0 - N;
        let b = r;
        let fb = this.fNumber(b) - N;
        for (let k = 0; k < 2 && Math.abs(fb) > 1e-6 && fb !== fa; k++) {
          const c = b - (fb * (b - a)) / (fb - fa);
          a = b;
          fa = fb;
          b = Math.min(r1, Math.max(r0, c));
          fb = this.fNumber(b) - N;
        }
        return b;
      }
    }
    return this.mech.rotorClosed;
  }

  /**
   * The opening's edges as whole pieces: straight edges as they are, and
   * each run of curved facets from one blade as one curved edge. The
   * iPhone's rounded tip is left out: its facets trace a curve, which
   * spreads its light into a faint fan, not spikes.
   */
  private wholeEdges(opening: Opening): WholeEdge[] {
    const out: WholeEdge[] = [];
    const curved = new Set(this.mech.curvedKinds);
    let run: { blade: number; kind: EdgeKind; from: Pt; to: Pt; length: number; dirs: number[] } | null = null;
    const flush = () => {
      if (!run) return;
      const [x0, y0] = run.from;
      const [x1, y1] = run.to;
      const n = run.dirs.length;
      // Turning across the run, plus one facet's share (each facet stands
      // for that much of the curve).
      let turn = 0;
      for (let i = 1; i < n; i++) turn += dirDiff(run.dirs[i - 1], run.dirs[i]);
      const fan = n > 1 ? (Math.abs(turn) * n) / (n - 1) : 0;
      out.push({ kind: run.kind, dir: mod(Math.atan2(y1 - y0, x1 - x0) / DEG, 180), length: run.length, fan });
      run = null;
    };
    for (const e of opening.edges) {
      if (e.type !== 'straight' || e.kind === 'tip' || !(e.length > 0)) {
        flush();
        continue;
      }
      if (!curved.has(e.kind)) {
        flush();
        out.push({ kind: e.kind, dir: e.dir, length: e.length, fan: 0 });
        continue;
      }
      if (run && run.blade === e.blade && run.kind === e.kind) {
        run.to = e.to;
        run.length += e.length;
        run.dirs.push(e.dir);
      } else {
        flush();
        run = { blade: e.blade, kind: e.kind, from: e.from, to: e.to, length: e.length, dirs: [e.dir] };
      }
    }
    flush();
    // A curved run may wrap past the start of the outline: join it up.
    const edges = opening.edges;
    if (out.length > 1 && edges.length > 1) {
      const first = edges[0];
      const last = edges[edges.length - 1];
      if (
        first.type === 'straight' &&
        last.type === 'straight' &&
        first.blade === last.blade &&
        first.kind === last.kind &&
        curved.has(first.kind)
      ) {
        const a = out.pop()!;
        const b = out[0];
        out[0] = { kind: a.kind, dir: dirAverage(a.dir, a.length, b.dir, b.length), length: a.length + b.length, fan: a.fan + b.fan };
      }
    }
    return out;
  }

  /**
   * The opening's edge directions modulo 180° that make spikes, each with
   * the total length of its edges. Light diffracted by a straight edge
   * spreads at right angles to it, and the spike's share of the light grows
   * with the edge's length.
   *
   * - Edges within 4° count as parallel and share a pair of spikes.
   * - A kind of edge whose total length is under 5% of the longest kind's
   *   makes no visible spikes, and its directions are left out together
   *   (deciding direction by direction would let them drop out one at a
   *   time). Any group shorter than 5% of the longest is left out too.
   * - A curved edge spreads its light into a fan as wide as the angle it
   *   turns through. Neighbouring spikes are 180° / (number of directions)
   *   apart; while each fan is narrower than that (MAX_FAN_COVER), dark gaps
   *   are left between them and they read as soft spikes. Wider, the fans
   *   overlap and fill every direction, a soft glow, and that kind of edge
   *   makes no spikes.
   *
   * Sorted by angle.
   */
  spikeGroups(opening: Opening): IrisSpikeGroup[] {
    const groups: { angle: number; length: number; fan: number; byKind: Map<EdgeKind, number> }[] = [];
    for (const e of this.wholeEdges(opening)) {
      const g = groups.find((g) => Math.abs(dirDiff(g.angle, e.dir)) < MERGE_DEG);
      if (g) {
        g.length += e.length;
        g.fan = Math.max(g.fan, e.fan);
        g.byKind.set(e.kind, (g.byKind.get(e.kind) ?? 0) + e.length);
      } else {
        groups.push({ angle: e.dir, length: e.length, fan: e.fan, byKind: new Map([[e.kind, e.length]]) });
      }
    }
    const max = Math.max(0, ...groups.map((g) => g.length));
    const kindOf = (g: (typeof groups)[number]) => [...g.byKind.entries()].sort((a, b) => b[1] - a[1])[0][0];
    // Decide by kind as well as by group: the directions of one kind fade
    // together, so their spikes come and go together too.
    const families = new Set(this.mech.edgeKinds.map((k) => k.kind));
    const kindTotal = new Map<EdgeKind, number>();
    const kindFan = new Map<EdgeKind, number>();
    for (const g of groups) {
      const k = kindOf(g);
      kindTotal.set(k, (kindTotal.get(k) ?? 0) + g.length);
      kindFan.set(k, Math.max(kindFan.get(k) ?? 0, g.fan));
    }
    const maxKind = Math.max(0, ...kindTotal.values());
    const gap = groups.length ? 180 / groups.length : 180;
    return groups
      .filter((g) => {
        const k = kindOf(g);
        if (kindFan.get(k)! >= MAX_FAN_COVER * gap) return false;
        return families.has(k) ? kindTotal.get(k)! >= MIN_STRENGTH * maxKind : g.length >= MIN_STRENGTH * max;
      })
      .map((g) => ({
        angle: mod(g.angle, 180),
        length: g.length,
        strength: g.length / max,
        kind: kindOf(g),
        fan: g.fan,
      }))
      .sort((a, b) => a.angle - b.angle);
  }

  /**
   * The widest fan of the opening's curved edges, as a share of the gap
   * between neighbouring spikes (0 without curved edges). Spikes merge into
   * a glow from MAX_FAN_COVER.
   */
  fanCover(opening: Opening): number {
    const edges = this.wholeEdges(opening);
    const dirs: number[] = [];
    for (const e of edges) if (!dirs.some((d) => Math.abs(dirDiff(d, e.dir)) < MERGE_DEG)) dirs.push(e.dir);
    if (dirs.length === 0) return 0;
    const fan = Math.max(0, ...edges.map((e) => e.fan));
    return fan / (180 / dirs.length);
  }
}

/** Length-weighted mean of two directions modulo 180°. */
function dirAverage(a: number, wa: number, b: number, wb: number): number {
  return mod(a + (dirDiff(a, b) * wb) / (wa + wb), 180);
}

/** Total length of the opening's edges of one kind (stop radii). */
export function irisEdgeLength(opening: Opening, kind: EdgeKind): number {
  let sum = 0;
  for (const e of opening.edges) if (e.type === 'straight' && e.kind === kind) sum += e.length;
  return sum;
}
