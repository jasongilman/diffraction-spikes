/**
 * Primary-mirror outlines. Every aperture is scaled so that it just fits in
 * the unit disc (its farthest point is at radius 1), so the pupil grid, the
 * struts (which run out to radius 1 and are clipped by the mirror) and the
 * sensor's λ/D scale need no change between shapes. D is therefore the
 * circumscribed diameter.
 *
 * Shapes:
 *   - circle:    the unit disc.
 *   - polygon:   a regular N-gon with circumradius 1 (square, hexagon).
 *   - segmented: hexagonal segments on a hexagonal lattice, `rings` rings
 *                around a missing central segment, separated by thin gaps
 *                (JWST: 2 rings, 18 segments; Keck: 3 rings, 36 segments).
 *
 * Coordinates as in config/types.ts: x right, y up, seen from the star.
 */
import type { ApertureId } from '../config/types';

const DEG = Math.PI / 180;
const SQRT3 = Math.sqrt(3);
const mod = (a: number, m: number) => ((a % m) + m) % m;

export interface CircleSpec {
  kind: 'circle';
}

export interface PolygonSpec {
  kind: 'polygon';
  sides: number;
  /** Polar angle of the first vertex, degrees. */
  vertexAngle: number;
}

export interface SegmentedSpec {
  kind: 'segmented';
  /** Rings of segments around the (missing) central one. */
  rings: number;
  /** Segment size, flat to flat, in metres (only the ratio to gap matters). */
  flatToFlat: number;
  /** Gap between neighbouring segments, metres. */
  gap: number;
  /**
   * Polar angle of one segment vertex, degrees. 0 puts vertices at 0° and
   * 180° (flat top and bottom, as on JWST); 30 puts them at ±90°.
   */
  vertexAngle: number;
}

export type ApertureSpec = CircleSpec | PolygonSpec | SegmentedSpec;

export interface ApertureInfo {
  id: ApertureId;
  label: string;
  /** Shown under the mirror buttons. */
  description: string;
  spec: ApertureSpec;
}

export const APERTURES: Record<ApertureId, ApertureInfo> = {
  circle: {
    id: 'circle',
    label: 'Circle',
    description:
      'A round mirror has no straight edges, so on its own it makes no spikes: only the rings of the ' +
      'Airy pattern. Every spike comes from the struts.',
    spec: { kind: 'circle' },
  },
  square: {
    id: 'square',
    label: 'Square',
    description:
      'A square mirror has two edge directions, so even with no struts it makes 4 spikes, each at ' +
      'right angles to a pair of edges. NASA uses it, beside a circle and a hexagon, to show how ' +
      'the mirror\'s shape sets the spikes; remove all struts to see the mirror on its own.',
    spec: { kind: 'polygon', sides: 4, vertexAngle: 45 },
  },
  hexagon: {
    id: 'hexagon',
    label: 'Hexagon',
    description:
      'A single hexagonal mirror has three edge directions, so it makes 6 spikes with no struts at all.',
    spec: { kind: 'polygon', sides: 6, vertexAngle: 0 },
  },
  jwst: {
    id: 'jwst',
    label: 'JWST (18 segments)',
    description:
      'Eighteen hexagonal segments, 1.32 m flat to flat with gaps of about 7 mm, in two rings around a ' +
      'missing centre. The outline and the gaps between segments all run in the same three ' +
      'directions, so together they make 6 bright spikes. The regular segment grid also spreads ' +
      'light into a faint hexagonal pattern around the core.',
    spec: { kind: 'segmented', rings: 2, flatToFlat: 1.32, gap: 0.007, vertexAngle: 0 },
  },
  keck: {
    id: 'keck',
    label: 'Keck (36 segments)',
    description:
      'Thirty-six hexagonal segments, 1.8 m across the corners with gaps of about 3 mm, in three ' +
      'rings around a missing centre. Like JWST, its edges run in three directions and make 6 spikes.',
    spec: { kind: 'segmented', rings: 3, flatToFlat: 1.8 * (SQRT3 / 2), gap: 0.003, vertexAngle: 0 },
  },
};

/** Display order. */
export const APERTURE_IDS: ApertureId[] = ['circle', 'square', 'hexagon', 'jwst', 'keck'];

export function isApertureId(v: unknown): v is ApertureId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(APERTURES, v);
}

// ---------------------------------------------------------------- geometry

/** A point-sampler for one aperture: open fraction of a sample of width `size` centred on (x, y). */
export interface ApertureSampler {
  /**
   * Open fraction (0..1) of a square sample of side `size` centred on (x, y).
   * Segmented mirrors are box-filtered across the nearest cell edge (gaps,
   * rim and central hole alike); round and polygonal outlines are
   * point-sampled (callers supersample those).
   */
  coverage(x: number, y: number, size: number): number;
  /** Exact point test (gaps included). */
  contains(x: number, y: number): boolean;
}

interface Polygon {
  /** Inward unit normals and apothems: inside iff x·n_k ≤ apothem for all k (outward normals). */
  nx: Float64Array;
  ny: Float64Array;
  apothem: number;
}

function polygon(spec: PolygonSpec): Polygon {
  const n = spec.sides;
  const nx = new Float64Array(n);
  const ny = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    // Outward normal of the edge between vertices k and k+1 points midway between them.
    const a = (spec.vertexAngle + (360 * k) / n + 180 / n) * DEG;
    nx[k] = Math.cos(a);
    ny[k] = Math.sin(a);
  }
  return { nx, ny, apothem: Math.cos(Math.PI / n) };
}

/**
 * Hexagonal lattice in normalised units. Cells are the Voronoi cells of the
 * lattice (flat-to-flat = pitch); a segment is its cell shrunk by gap/2 on
 * every side. Lattice basis a1, a2 at vertexAngle+30° and vertexAngle+90°
 * (the directions of the cell's edge normals).
 */
export interface SegmentLattice {
  /** Centre-to-centre spacing (cell flat-to-flat), units of R. */
  pitch: number;
  /** Gap between segments, units of R. */
  gap: number;
  /** Segment flat-to-flat, units of R. */
  flatToFlat: number;
  /** Rotation of the lattice frame: the angle of the first edge normal, radians. */
  phi: number;
  rings: number;
  /** Segment centres, units of R. */
  centres: [number, number][];
}

/** Axial hex distance of lattice index (i, j) with neighbours (±1,0), (0,±1), ±(-1,1). */
const hexDist = (i: number, j: number) => (Math.abs(i) + Math.abs(j) + Math.abs(i + j)) / 2;

export function segmentLattice(spec: SegmentedSpec): SegmentLattice {
  const pitchM = spec.flatToFlat + spec.gap;
  const phi = (spec.vertexAngle + 30) * DEG;
  const a1 = [Math.cos(phi), Math.sin(phi)];
  const a2 = [Math.cos(phi + 60 * DEG), Math.sin(phi + 60 * DEG)];
  const centresM: [number, number][] = [];
  const R = spec.rings;
  for (let i = -R; i <= R; i++) {
    for (let j = -R; j <= R; j++) {
      const d = hexDist(i, j);
      if (d < 1 || d > R) continue;
      centresM.push([pitchM * (i * a1[0] + j * a2[0]), pitchM * (i * a1[1] + j * a2[1])]);
    }
  }
  // Farthest segment vertex sets the scale.
  const circum = spec.flatToFlat / SQRT3;
  let far = 0;
  for (const [cx, cy] of centresM) {
    for (let k = 0; k < 6; k++) {
      const a = spec.vertexAngle * DEG + (k * Math.PI) / 3;
      far = Math.max(far, Math.hypot(cx + circum * Math.cos(a), cy + circum * Math.sin(a)));
    }
  }
  const s = 1 / far;
  return {
    pitch: pitchM * s,
    gap: spec.gap * s,
    flatToFlat: spec.flatToFlat * s,
    phi,
    rings: R,
    centres: centresM.map(([x, y]) => [x * s, y * s]),
  };
}

/** Length of [lo, hi] ∩ [a, b]. */
const overlap = (lo: number, hi: number, a: number, b: number) => Math.max(0, Math.min(hi, b) - Math.max(lo, a));

function segmentedSampler(spec: SegmentedSpec): ApertureSampler {
  const L = segmentLattice(spec);
  const { pitch, gap, phi, rings } = L;
  const half = pitch / 2;
  const hg = gap / 2;
  // Edge normals n_k at phi + 60°k (k = 0, 1, 2); the neighbour across the
  // +n_k edge has lattice offset NB[k].
  const NX = [0, 1, 2].map((k) => Math.cos(phi + (k * Math.PI) / 3));
  const NY = [0, 1, 2].map((k) => Math.sin(phi + (k * Math.PI) / 3));
  const NB: [number, number][] = [
    [1, 0],
    [0, 1],
    [-1, 1],
  ];
  const a1x = pitch * NX[0], a1y = pitch * NY[0];
  const a2x = pitch * NX[1], a2y = pitch * NY[1];
  const det = a1x * a2y - a2x * a1y;
  const inSet = (i: number, j: number) => {
    const d = hexDist(i, j);
    return d >= 1 && d <= rings;
  };

  /** Lattice cell containing (x, y): the nearest lattice point (one of the four corners of its rhombus). */
  function cell(x: number, y: number): [number, number, number, number] {
    const u = (x * a2y - y * a2x) / det;
    const v = (a1x * y - a1y * x) / det;
    const i0 = Math.floor(u);
    const j0 = Math.floor(v);
    let bi = i0, bj = j0, bx = 0, by = 0, best = Infinity;
    for (let di = 0; di <= 1; di++) {
      for (let dj = 0; dj <= 1; dj++) {
        const i = i0 + di, j = j0 + dj;
        const lx = x - (i * a1x + j * a2x);
        const ly = y - (i * a1y + j * a2y);
        const d2 = lx * lx + ly * ly;
        if (d2 < best) {
          best = d2;
          bi = i; bj = j; bx = lx; by = ly;
        }
      }
    }
    return [bi, bj, bx, by];
  }

  /** Distance to the nearest edge of the cell, and that edge's neighbour index. */
  function nearestEdge(lx: number, ly: number): [number, number, number] {
    let d = Infinity, ni = 0, nj = 0;
    for (let k = 0; k < 3; k++) {
      const p = lx * NX[k] + ly * NY[k];
      const dk = half - Math.abs(p);
      if (dk < d) {
        d = dk;
        const sgn = p >= 0 ? 1 : -1;
        ni = sgn * NB[k][0];
        nj = sgn * NB[k][1];
      }
    }
    return [Math.max(0, d), ni, nj];
  }

  return {
    contains(x, y) {
      const [i, j, lx, ly] = cell(x, y);
      if (!inSet(i, j)) return false;
      return nearestEdge(lx, ly)[0] >= hg;
    },
    coverage(x, y, size) {
      const [i, j, lx, ly] = cell(x, y);
      const [d, ni, nj] = nearestEdge(lx, ly);
      // Box-filter the sample across the nearest cell edge; d is its
      // distance from the sample centre, positive into this cell.
      const lo = d - size / 2;
      const hi = d + size / 2;
      const neighbour = inSet(i + ni, j + nj);
      if (!inSet(i, j)) {
        // Outside the mirror (beyond the rim or in the missing centre): the
        // sample may still reach into a segment across the edge, whose glass
        // starts g/2 beyond it.
        return neighbour ? overlap(lo, hi, -Infinity, -hg) / size : 0;
      }
      // Blocked: the gap [-g/2, g/2] about the edge if the neighbour is a
      // segment, or everything beyond g/2 inside this cell if it is not.
      const blocked = neighbour ? overlap(lo, hi, -hg, hg) : overlap(lo, hi, -Infinity, hg);
      return 1 - blocked / size;
    },
  };
}

export function apertureSampler(id: ApertureId | undefined): ApertureSampler {
  const spec = APERTURES[id ?? 'circle']?.spec ?? APERTURES.circle.spec;
  if (spec.kind === 'circle') {
    const contains = (x: number, y: number) => x * x + y * y <= 1;
    return { contains, coverage: (x, y) => (contains(x, y) ? 1 : 0) };
  }
  if (spec.kind === 'polygon') {
    const P = polygon(spec);
    const contains = (x: number, y: number) => {
      for (let k = 0; k < P.nx.length; k++) if (x * P.nx[k] + y * P.ny[k] > P.apothem) return false;
      return true;
    };
    return { contains, coverage: (x, y) => (contains(x, y) ? 1 : 0) };
  }
  return segmentedSampler(spec);
}

/**
 * Directions (degrees, [0, 180)) of the straight edges in the mirror's
 * outline and segment gaps. Each diffracts like a strut along it.
 */
export function apertureEdgeDirections(id: ApertureId | undefined): number[] {
  const spec = APERTURES[id ?? 'circle']?.spec ?? APERTURES.circle.spec;
  if (spec.kind === 'circle') return [];
  const n = spec.kind === 'polygon' ? spec.sides : 6;
  const dirs = new Set<number>();
  for (let k = 0; k < n; k++) {
    // An edge runs perpendicular to its normal, which sits between two vertices.
    const d = mod(spec.vertexAngle + (360 * k) / n + 180 / n + 90, 180);
    dirs.add(Math.round(d * 1e9) / 1e9);
  }
  return [...dirs].map((d) => (d >= 180 - 1e-9 ? 0 : d)).sort((a, b) => a - b);
}

/** Closed outlines of the mirror (one per segment), for drawing. Empty for the circle. */
export function apertureOutlines(id: ApertureId | undefined): [number, number][][] {
  const spec = APERTURES[id ?? 'circle']?.spec ?? APERTURES.circle.spec;
  const ngon = (cx: number, cy: number, r: number, n: number, a0: number): [number, number][] =>
    Array.from({ length: n }, (_, k) => {
      const a = (a0 + (360 * k) / n) * DEG;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    });
  if (spec.kind === 'circle') return [];
  if (spec.kind === 'polygon') return [ngon(0, 0, 1, spec.sides, spec.vertexAngle)];
  const L = segmentLattice(spec);
  return L.centres.map(([cx, cy]) => ngon(cx, cy, L.flatToFlat / SQRT3, 6, spec.vertexAngle));
}

/** Open area of the mirror alone, units of R² (π for the circle). */
export function apertureArea(id: ApertureId | undefined): number {
  const spec = APERTURES[id ?? 'circle']?.spec ?? APERTURES.circle.spec;
  if (spec.kind === 'circle') return Math.PI;
  if (spec.kind === 'polygon') return (spec.sides / 2) * Math.sin((2 * Math.PI) / spec.sides);
  const L = segmentLattice(spec);
  return L.centres.length * (SQRT3 / 2) * L.flatToFlat ** 2;
}
