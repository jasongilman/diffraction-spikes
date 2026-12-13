/**
 * Obstructions in the ripple tank: rectangles and circles, and the presets
 * that build them.
 *
 * Tank units: the visible field is 1 high and ASPECT wide; x runs 0..ASPECT
 * from the left edge (where the waves come in), y runs -0.5..0.5 from the
 * bottom, up. Angles are in degrees, counter-clockwise. Shapes keep their
 * place and size in tank units when the wavelength changes; the page shows
 * their sizes in wavelengths.
 */
import { coverage } from './scheme';

export const ASPECT = 1.6;
export const MAX_SHAPES = 24;

export interface RectShape {
  kind: 'rect';
  x: number;
  y: number;
  /** Extent along x (before rotation): the depth the waves travel through. */
  w: number;
  /** Extent along y (before rotation): the width that blocks the waves. */
  h: number;
  angle: number;
}

export interface CircleShape {
  kind: 'circle';
  x: number;
  y: number;
  r: number;
}

export type Shape = RectShape | CircleShape;

/** Smallest shape size, in tank units (about 1.5 cells on the finest grid). */
export const MIN_SIZE = 0.003;

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Signed distance (tank units) from (x, y) to the shape's outline: negative inside. */
export function signedDistance(s: Shape, x: number, y: number): number {
  const dx = x - s.x;
  const dy = y - s.y;
  if (s.kind === 'circle') return Math.hypot(dx, dy) - s.r;
  const a = rad(s.angle);
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const lx = Math.abs(dx * c + dy * sn) - s.w / 2;
  const ly = Math.abs(-dx * sn + dy * c) - s.h / 2;
  return Math.hypot(Math.max(lx, 0), Math.max(ly, 0)) + Math.min(Math.max(lx, ly), 0);
}

/** Half-extents of the shape's bounding box. */
export function halfExtents(s: Shape): { hx: number; hy: number } {
  if (s.kind === 'circle') return { hx: s.r, hy: s.r };
  const a = rad(s.angle);
  const c = Math.abs(Math.cos(a));
  const sn = Math.abs(Math.sin(a));
  return { hx: (s.w * c + s.h * sn) / 2, hy: (s.w * sn + s.h * c) / 2 };
}

/** The grid a mask is drawn on: `height` visible rows, `pml` cells of absorber on each side. */
export interface GridSpec {
  nx: number;
  ny: number;
  pml: number;
  height: number;
}

/** Cell (i, j) centre → tank coordinates. */
export function cellToTank(g: GridSpec, i: number, j: number): { x: number; y: number } {
  return { x: (i + 0.5 - g.pml) / g.height, y: (j + 0.5 - g.pml) / g.height - 0.5 };
}

/**
 * Coverage 0..1 of each cell by the union of the shapes, antialiased over
 * about one cell at the outlines, row-major from the bottom row.
 */
export function rasterize(shapes: readonly Shape[], g: GridSpec, out?: Float32Array): Float32Array {
  const mask = out && out.length === g.nx * g.ny ? out : new Float32Array(g.nx * g.ny);
  mask.fill(0);
  const H = g.height;
  for (const s of shapes) {
    const { hx, hy } = halfExtents(s);
    const i0 = Math.max(0, Math.floor((s.x - hx) * H + g.pml) - 1);
    const i1 = Math.min(g.nx - 1, Math.ceil((s.x + hx) * H + g.pml) + 1);
    const j0 = Math.max(0, Math.floor((s.y - hy + 0.5) * H + g.pml) - 1);
    const j1 = Math.min(g.ny - 1, Math.ceil((s.y + hy + 0.5) * H + g.pml) + 1);
    for (let j = j0; j <= j1; j++) {
      const y = (j + 0.5 - g.pml) / H - 0.5;
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5 - g.pml) / H;
        const cov = coverage(signedDistance(s, x, y) * H);
        const k = j * g.nx + i;
        if (cov > mask[k]) mask[k] = cov;
      }
    }
  }
  return mask;
}

/** Index of the topmost shape containing (x, y), within `tol` of its outline, or -1. */
export function hitTest(shapes: readonly Shape[], x: number, y: number, tol = 0): number {
  for (let k = shapes.length - 1; k >= 0; k--) {
    if (signedDistance(shapes[k], x, y) <= tol) return k;
  }
  return -1;
}

/**
 * The shapes projected onto the y axis: sorted, merged [y0, y1] intervals
 * where some shape blocks the line y at some x. The thin-screen ("shadow
 * only") reference treats these heights as blocked and the rest as open.
 */
export function blockedIntervals(shapes: readonly Shape[]): [number, number][] {
  const iv = shapes
    .map((s) => {
      const { hy } = halfExtents(s);
      return [s.y - hy, s.y + hy] as [number, number];
    })
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of iv) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The x-extent [left, right] of all shapes, or null without shapes. */
export function xExtent(shapes: readonly Shape[]): [number, number] | null {
  if (shapes.length === 0) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of shapes) {
    const { hx } = halfExtents(s);
    lo = Math.min(lo, s.x - hx);
    hi = Math.max(hi, s.x + hx);
  }
  return [lo, hi];
}

/** Open gaps between blocked intervals, within the visible height. */
export function openIntervals(shapes: readonly Shape[]): [number, number][] {
  const out: [number, number][] = [];
  let y = -Infinity;
  for (const [a, b] of blockedIntervals(shapes)) {
    if (a > y) out.push([y, a]);
    y = Math.max(y, b);
  }
  out.push([y, Infinity]);
  return out;
}

// ---------------------------------------------------------------- presets

export type PresetId = 'strut' | 'slit' | 'double' | 'grating' | 'edge' | 'block' | 'open';

export const PRESET_IDS: PresetId[] = ['strut', 'slit', 'double', 'grating', 'edge', 'block', 'open'];

/** Preset parameters. Lengths in tank units; count is a number of gaps. */
export interface PresetParams {
  gap: number;
  spacing: number;
  /** The grating's own slit width and spacing (narrower than the double slit's), and its number of slits. */
  gratingGap: number;
  gratingSpacing: number;
  count: number;
  side: number;
  /** The strut's width: the diameter of a round tube seen end-on. */
  tube: number;
}

export type ParamKey = keyof PresetParams;

export interface SliderSpec {
  key: ParamKey;
  label: string;
  /** Range in wavelengths (or plain numbers for a count). */
  min: number;
  max: number;
  /** A count, not a length. */
  integer?: boolean;
}

export interface PresetSpec {
  id: PresetId;
  label: string;
  sliders: SliderSpec[];
}

/** Where barriers stand, and how deep they are (tank units). */
export const BARRIER_X = 0.3 * ASPECT;
export const BARRIER_DEPTH = 0.02;
/** Barriers reach past the top and bottom, through the absorbing layers. */
export const BARRIER_REACH = 0.8;

export const PRESET_SPECS: Record<PresetId, PresetSpec> = {
  strut: { id: 'strut', label: 'Strut', sliders: [{ key: 'tube', label: 'Tube width', min: 0.5, max: 20 }] },
  slit: { id: 'slit', label: 'Single slit', sliders: [{ key: 'gap', label: 'Slit width', min: 0.5, max: 20 }] },
  double: {
    id: 'double',
    label: 'Double slit',
    sliders: [
      { key: 'gap', label: 'Slit width', min: 0.5, max: 10 },
      { key: 'spacing', label: 'Spacing', min: 2, max: 30 },
    ],
  },
  grating: {
    id: 'grating',
    label: 'Grating',
    sliders: [
      { key: 'count', label: 'Slits', min: 2, max: 10, integer: true },
      { key: 'gratingGap', label: 'Slit width', min: 0.5, max: 5 },
      { key: 'gratingSpacing', label: 'Spacing', min: 1, max: 10 },
    ],
  },
  edge: { id: 'edge', label: 'Edge', sliders: [] },
  block: { id: 'block', label: 'Block', sliders: [{ key: 'side', label: 'Side', min: 1, max: 20 }] },
  open: { id: 'open', label: 'Open', sliders: [] },
};

/** Default parameters for a wavelength λ (tank units). */
export function defaultParams(lambda: number): PresetParams {
  return {
    gap: 4 * lambda,
    spacing: 8 * lambda,
    gratingGap: lambda,
    gratingSpacing: 3 * lambda,
    count: 5,
    side: 6 * lambda,
    tube: 4 * lambda,
  };
}

/** Vertical barrier pieces covering [y0, y1]. */
function barrier(y0: number, y1: number): RectShape {
  return { kind: 'rect', x: BARRIER_X, y: (y0 + y1) / 2, w: BARRIER_DEPTH, h: y1 - y0, angle: 0 };
}

/** A barrier across the whole height with the given open gaps (sorted, non-overlapping). */
function barrierWithGaps(gaps: [number, number][]): RectShape[] {
  const out: RectShape[] = [];
  let y = -BARRIER_REACH;
  for (const [a, b] of gaps) {
    if (a - y >= MIN_SIZE) out.push(barrier(y, a));
    y = b;
  }
  if (BARRIER_REACH - y >= MIN_SIZE) out.push(barrier(y, BARRIER_REACH));
  return out;
}

/** The span the slits of a preset may take up: most of the visible height. */
const SLIT_SPAN = 0.9;

/** Thinnest bar left between two slits. */
const MIN_BAR = 2 * MIN_SIZE;

/**
 * Slit width and spacing adjusted so `count` slits fit within SLIT_SPAN with
 * a bar between each pair: the width shrinks only if it must, then the
 * spacing is capped.
 */
export function fitSlits(count: number, gap: number, spacing: number): { gap: number; spacing: number } {
  const n = Math.max(1, Math.round(count));
  const g = Math.max(MIN_SIZE, Math.min(gap, (SLIT_SPAN - (n - 1) * MIN_BAR) / n));
  if (n === 1) return { gap: g, spacing };
  const maxSpacing = (SLIT_SPAN - g) / (n - 1);
  return { gap: g, spacing: Math.min(Math.max(spacing, g + MIN_BAR), maxSpacing) };
}

/** The preset's parameters as built: the double slit's and grating's slits fitted to the field. */
export function fitParams(id: PresetId, p: PresetParams): PresetParams {
  if (id === 'double') return { ...p, ...fitSlits(2, p.gap, p.spacing) };
  if (id === 'grating') {
    const f = fitSlits(p.count, p.gratingGap, p.gratingSpacing);
    return { ...p, count: Math.round(p.count), gratingGap: f.gap, gratingSpacing: f.spacing };
  }
  if (id === 'slit') return { ...p, gap: fitSlits(1, p.gap, 0).gap };
  return p;
}

/** Gaps of width `gap`, `count` of them `spacing` apart, centred on y = 0. */
function gapsFor(count: number, gap: number, spacing: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < count; k++) {
    const c = (k - (count - 1) / 2) * spacing;
    out.push([c - gap / 2, c + gap / 2]);
  }
  return out;
}

/**
 * The preset's shapes. `frontOf`: a lens's front (x); the strut and the block
 * stand at BARRIER_X, or further left if they are too wide to fit in front of it.
 */
export function buildPreset(id: PresetId, params: PresetParams, frontOf = Infinity): Shape[] {
  const p = fitParams(id, params);
  switch (id) {
    case 'slit':
      return barrierWithGaps(gapsFor(1, p.gap, 0));
    case 'double':
      return barrierWithGaps(gapsFor(2, p.gap, p.spacing));
    case 'grating':
      return barrierWithGaps(gapsFor(p.count, p.gratingGap, p.gratingSpacing));
    case 'edge':
      return [barrier(-BARRIER_REACH, 0)];
    case 'strut':
      // A round tube, like Roman's, seen end-on.
      return [{ kind: 'circle', x: Math.min(BARRIER_X, frontOf - p.tube / 2), y: 0, r: p.tube / 2 }];
    case 'block':
      return [{ kind: 'rect', x: Math.min(BARRIER_X, frontOf - p.side / 2), y: 0, w: p.side, h: p.side, angle: 0 }];
    case 'open':
      return [];
  }
}

/** Shapes equal to within float noise. */
export function sameShapes(a: readonly Shape[], b: readonly Shape[]): boolean {
  if (a.length !== b.length) return false;
  const near = (u: number, v: number) => Math.abs(u - v) < 1e-9;
  return a.every((s, k) => {
    const t = b[k];
    if (s.kind !== t.kind || !near(s.x, t.x) || !near(s.y, t.y)) return false;
    if (s.kind === 'circle' && t.kind === 'circle') return near(s.r, t.r);
    if (s.kind === 'rect' && t.kind === 'rect') return near(s.w, t.w) && near(s.h, t.h) && near(s.angle, t.angle);
    return false;
  });
}
