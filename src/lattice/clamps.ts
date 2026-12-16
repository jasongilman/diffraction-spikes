/**
 * Which bodies are clamped: a preset's walls plus the strokes drawn with the
 * clamp brush, rasterised onto the visible field of whatever grid is in use.
 *
 * Strokes are stored normalised (x and y in [0, 1], y up), so they survive a
 * change of grid size; the brush width stays in nodes, so a 1-node wall is a
 * wall at every size. Lines are rasterised 8-connected (Bresenham): a
 * diagonal line of clamped bodies has no gap a 4-neighbour lattice can leak
 * through.
 */
import { BORDER, gridSize } from './scheme';

export type PresetId = 'empty' | 'slit' | 'double';
export const PRESET_IDS: PresetId[] = ['empty', 'slit', 'double'];
export const PRESET_LABELS: Record<PresetId, string> = { empty: 'Empty', slit: 'Single slit', double: 'Double slit' };

export type Tool = 'hit' | 'grab' | 'clamp' | 'unclamp';
export const BRUSHES = [1, 3, 7] as const;
export type Brush = (typeof BRUSHES)[number];

export interface Stroke {
  clamp: boolean;
  brush: number;
  /** Normalised points, x right and y up, in [0, 1]. */
  points: [number, number][];
}

/** Where the preset walls stand, as a fraction of the width. */
const WALL_X = 0.4;

/**
 * Where a straight pulse starts: column 3σ in from the left edge (a pulse is
 * cut off 3σ either side of its centre, and only the visible field is set).
 */
export const sourceCol = (sigma: number) => Math.ceil(3 * sigma);

/** Slit sizes in bodies for a field n bodies wide: gap, and the double slit's gap and centre spacing. */
export function slitSizes(n: number): { gap: number; dGap: number; dSep: number } {
  if (n <= 32) return { gap: 6, dGap: 4, dSep: 10 };
  if (n <= 64) return { gap: 9, dGap: 6, dSep: 18 };
  return { gap: 14, dGap: 10, dSep: 34 };
}

/** Column of a normalised x on a field n wide. */
export const colOf = (x: number, n: number) => Math.min(Math.max(Math.floor(x * n), 0), n - 1);

/** The preset's clamps on an n × n visible field (1 = clamped), row-major from the bottom. */
export function presetMask(id: PresetId, n: number, out = new Uint8Array(n * n)): Uint8Array {
  out.fill(0);
  if (id === 'empty') return out;
  const x = colOf(WALL_X, n);
  const { gap, dGap, dSep } = slitSizes(n);
  // Openings as [first row, last row], centred on the middle of the field.
  const open: [number, number][] = [];
  const mid = n / 2;
  const opening = (centre: number, w: number) => {
    const a = Math.round(centre - w / 2);
    open.push([a, a + w - 1]);
  };
  if (id === 'slit') opening(mid, gap);
  else {
    opening(mid - dSep / 2, dGap);
    opening(mid + dSep / 2, dGap);
  }
  for (let j = 0; j < n; j++) {
    if (open.some(([a, b]) => j >= a && j <= b)) continue;
    out[j * n + x] = 1;
  }
  return out;
}

/** Visit the nodes of an 8-connected line from (i0, j0) to (i1, j1). */
export function line(i0: number, j0: number, i1: number, j1: number, visit: (i: number, j: number) => void): void {
  const dx = Math.abs(i1 - i0);
  const dy = -Math.abs(j1 - j0);
  const sx = i0 < i1 ? 1 : -1;
  const sy = j0 < j1 ? 1 : -1;
  let err = dx + dy;
  let i = i0;
  let j = j0;
  for (;;) {
    visit(i, j);
    if (i === i1 && j === j1) return;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      i += sx;
    }
    if (e2 <= dx) {
      err += dx;
      j += sy;
    }
  }
}

/** Stamp a square brush (side `brush` nodes) at (i, j). */
export function stamp(mask: Uint8Array, n: number, i: number, j: number, brush: number, value: number): void {
  const r0 = -Math.floor((brush - 1) / 2);
  for (let y = r0; y < r0 + brush; y++) {
    for (let x = r0; x < r0 + brush; x++) {
      const a = i + x;
      const b = j + y;
      if (a >= 0 && b >= 0 && a < n && b < n) mask[b * n + a] = value;
    }
  }
}

/** Draw one stroke onto an n × n mask. */
export function drawStroke(mask: Uint8Array, n: number, s: Stroke): void {
  const v = s.clamp ? 1 : 0;
  const pts = s.points.map(([x, y]) => [colOf(x, n), colOf(y, n)] as const);
  if (pts.length === 0) return;
  let [pi, pj] = pts[0];
  stamp(mask, n, pi, pj, s.brush, v);
  for (let k = 1; k < pts.length; k++) {
    const [i, j] = pts[k];
    line(pi, pj, i, j, (a, b) => stamp(mask, n, a, b, s.brush, v));
    pi = i;
    pj = j;
  }
}

/** The preset's clamps with every stroke drawn over them, on an n × n field. */
export function clampMask(preset: PresetId, strokes: Stroke[], n: number): Uint8Array {
  const mask = presetMask(preset, n);
  for (const s of strokes) drawStroke(mask, n, s);
  return mask;
}

export function countClamped(mask: Uint8Array): number {
  let k = 0;
  for (const v of mask) k += v ? 1 : 0;
  return k;
}

/**
 * The whole simulated grid's mask (255 = clamped), gridSize(n) per side, row-major from the bottom: the immovable
 * frame, with Edges: Fixed also every body outside the visible field, and
 * the visible clamps `vis` (n × n). A clamp touching the field's edge runs on
 * through the hidden border to the frame, so a wall drawn to the edge seals
 * it: no wave sneaks round its end through the border. (The net adds the
 * frame and the Fixed clamps itself, too; see SpringNet.setMask.)
 */
export function gridMask(vis: Uint8Array, n: number, fixed: boolean, pml = BORDER): Uint8Array {
  const nx = gridSize(n, pml);
  const lo = pml + 1;
  const m = new Uint8Array(nx * nx);
  const ring = (a: number, b: number) => {
    for (let k = a; k <= b; k++) {
      m[a * nx + k] = m[b * nx + k] = m[k * nx + a] = m[k * nx + b] = 255;
    }
  };
  ring(0, nx - 1);
  // Edges: Fixed clamps every body outside the visible field (the absorbing layer is cut off).
  if (fixed) for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) if (i < lo || j < lo || i >= lo + n || j >= lo + n) m[j * nx + i] = 255;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (vis[j * n + i]) m[(j + lo) * nx + i + lo] = 255;
  for (let k = 0; k < n; k++) {
    for (let d = 1; d < lo; d++) {
      if (vis[k]) m[(lo - d) * nx + k + lo] = 255;
      if (vis[(n - 1) * n + k]) m[(lo + n - 1 + d) * nx + k + lo] = 255;
      if (vis[k * n]) m[(k + lo) * nx + lo - d] = 255;
      if (vis[k * n + n - 1]) m[(k + lo) * nx + lo + n - 1 + d] = 255;
    }
  }
  return m;
}
