/**
 * The focal-plane reference: what an ideal lens (lens.ts, the exact
 * hyperbola) makes of the light that gets past the obstructions, on a screen
 * at x = screenX behind it. With the lens on, the Diffraction tab draws it
 * split into the star and the spike (lensSplit, below), and checks the
 * simulation against their sum.
 *
 * 1. The field at the lens's flat face: the plane wave past the obstructions
 *    treated as one flat cut-out (shadowReference's thin screen), carried to
 *    the face by the angular spectrum. With soft edges (lens.ts), times the
 *    stops' amplitude transmission t(η): the same t the tank's graded stops
 *    give, so the curves still match the simulation.
 * 2. Through the lens by rays: a ray entering at height η leaves the curved
 *    face aimed at the focus and crosses the vertex plane at
 *    y′ = η·f/(f + u(η)). There the field is a wave converging on the focus,
 *    exp(−ik(√(f² + y′²) − f)), carrying the light that entered at η (with
 *    the curved face's Fresnel transmission, and the amplitude changed so the
 *    power between two rays is kept).
 * 3. From the vertex plane to the screen by the angular spectrum: exact for
 *    any screen position, in front of the focus or behind it.
 *
 * Units: tank units, intensity relative to the unobstructed plane wave (1).
 * The wavenumber is the grid's along x (discreteK), as the simulation's.
 *
 * lensSplit splits the screen's light in two (Babinet): the field past a
 * strut is the open lens's field minus the field of a strip as wide as the
 * strut, standing alone. The open lens's pattern is the star; the strip's is
 * the light the strut spreads, the spike. Their difference (as waves, not as
 * intensities: they interfere) is the full reference.
 */
import { discreteK } from './scheme';
import { halfExtents, xExtent, type Shape } from './shapes';
import { faceTransmission, lensGeometry, sag, transmission, type Lens } from './lens';
import { angularPropagate, intensityRows, samplesFor, thinScreenField, type SampledField } from './shadowReference';

/** Window for the lens's exit field (tank units): wide enough that the focused light never wraps round. */
const EXIT_WINDOW = 4;
/** Points of the table inverting y′(η). */
const TABLE = 4096;

/** The last thin-screen fields at the lens (the obstructions, λ and lens they were made for), so dragging the screen reuses them. */
const cache = new Map<string, SampledField | null>();

/**
 * Field at the flat face, at heights η (complex, interpolated); null field
 * means a plain wave (1). 'past': the light past the obstructions. 'blocked':
 * the light they stop, as if they were the only openings, with the open
 * wave's phase over the gap to the lens taken off, so that 1 − blocked is
 * 'past' (up to that common phase).
 */
function faceField(shapes: readonly Shape[], l: Lens, k: number, step: number, part: 'past' | 'blocked'): SampledField | null {
  if (shapes.length === 0) return null;
  const key = JSON.stringify([shapes, l.x0, k, step, part]);
  if (cache.has(key)) return cache.get(key)!;
  const field = thinScreenField(shapes, k, l.x0, step, part === 'blocked');
  if (part === 'blocked') {
    const ext = xExtent(shapes);
    const ph = -k * (ext ? Math.max(l.x0 - ext[1], 0) : 0);
    const c = Math.cos(ph);
    const sn = Math.sin(ph);
    for (let m = 0; m < field.n; m++) {
      const a = field.re[m];
      const b = field.im[m];
      field.re[m] = a * c - b * sn;
      field.im[m] = a * sn + b * c;
    }
  }
  if (cache.size >= 2) cache.delete(cache.keys().next().value!);
  cache.set(key, field);
  return field;
}

function sampleComplex(f: SampledField, y: number): [number, number] {
  const pos = (y + f.half) / f.d - 0.5;
  const m0 = Math.max(0, Math.min(f.n - 2, Math.floor(pos)));
  const t = pos - m0;
  return [f.re[m0] * (1 - t) + f.re[m0 + 1] * t, f.im[m0] * (1 - t) + f.im[m0 + 1] * t];
}

/** True if the reference covers these shapes: all of them in front of the lens's flat face. */
export function inFrontOfLens(shapes: readonly Shape[], l: Lens): boolean {
  return !shapes.some((s) => s.x + halfExtents(s).hx > l.x0);
}

/**
 * Intensity at `rows` evenly spaced heights across the visible field (row k
 * at y = (k + 0.5)/rows − 0.5) on a screen at x = screenX, behind the lens,
 * for wavelength `lambda` on a grid `gridHeight` cells high. Null if a shape
 * reaches past the lens's flat face (the reference only covers obstructions
 * in front of the lens).
 */
export function lensReference(
  shapes: readonly Shape[],
  l: Lens,
  lambda: number,
  screenX: number,
  rows: number,
  gridHeight: number,
): Float64Array | null {
  if (!inFrontOfLens(shapes, l)) return null;
  return intensityRows(lensField(shapes, l, lambda, screenX, rows, gridHeight, 'past'), rows);
}

export interface LensSplit {
  /** The star: the open lens, nothing in the way. */
  star: Float64Array;
  /** The spike: the light the obstructions spread (the pattern of the strip they block, alone). */
  spike: Float64Array;
  /** Star minus spike as waves: the full reference, the same as lensReference. */
  total: Float64Array;
}

/**
 * The screen's light split into the star and the spike (see the top of this
 * file), as intensities on the same rows as lensReference. Null where
 * lensReference is.
 */
export function lensSplit(
  shapes: readonly Shape[],
  l: Lens,
  lambda: number,
  screenX: number,
  rows: number,
  gridHeight: number,
): LensSplit | null {
  if (!inFrontOfLens(shapes, l)) return null;
  const open = lensField([], l, lambda, screenX, rows, gridHeight, 'past');
  const strip = lensField(shapes, l, lambda, screenX, rows, gridHeight, 'blocked');
  const diff: SampledField = { ...open, re: new Float64Array(open.n), im: new Float64Array(open.n) };
  for (let m = 0; m < open.n; m++) {
    diff.re[m] = open.re[m] - strip.re[m];
    diff.im[m] = open.im[m] - strip.im[m];
  }
  return { star: intensityRows(open, rows), spike: intensityRows(strip, rows), total: intensityRows(diff, rows) };
}

/** The complex field on the screen (window EXIT_WINDOW tall) for the light past the shapes, or the light they block. */
function lensField(
  shapes: readonly Shape[],
  l: Lens,
  lambda: number,
  screenX: number,
  rows: number,
  gridHeight: number,
  part: 'past' | 'blocked',
): SampledField {
  const k = discreteK(lambda * gridHeight) * gridHeight;
  const lambdaCells = lambda * gridHeight;
  const soft = (l.taper ?? 0) > 0;
  const step = Math.min(lambda / 8, 1 / rows);
  const face = faceField(shapes, l, k, step, part);
  const nothing = part === 'blocked' && !face;
  const { f, n } = l;
  const { xv } = lensGeometry(l);
  const a = l.D / 2;

  // y′(η) on [0, D/2], monotone: invert it by table.
  const etaT = new Float64Array(TABLE);
  const ypT = new Float64Array(TABLE);
  for (let q = 0; q < TABLE; q++) {
    const eta = (q * a) / (TABLE - 1);
    etaT[q] = eta;
    ypT[q] = (eta * f) / (f + sag(eta, f, n));
  }
  const ypMax = ypT[TABLE - 1];

  const N = samplesFor(EXIT_WINDOW, step);
  const d = EXIT_WINDOW / N;
  const half = EXIT_WINDOW / 2;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let q = 0;
  for (let m = 0; m < N; m++) {
    const y = -half + (m + 0.5) * d;
    const ay = Math.abs(y);
    if (ay >= ypMax) continue;
    // Table lookup (search from the last place: |y| runs down then up).
    q = Math.max(0, Math.min(q, TABLE - 2));
    while (q > 0 && ypT[q] > ay) q--;
    while (q < TABLE - 2 && ypT[q + 1] < ay) q++;
    const t = (ay - ypT[q]) / (ypT[q + 1] - ypT[q]);
    const eta = etaT[q] + t * (etaT[q + 1] - etaT[q]);
    const detaDy = (etaT[q + 1] - etaT[q]) / (ypT[q + 1] - ypT[q]);
    const R = Math.hypot(f, y);
    const cosPsi = f / R;
    // Fresnel transmission through the curved face (impedance-matched glass: only the angles differ).
    const amp = Math.sqrt((faceTransmission(eta, f, n) * detaDy) / cosPsi);
    const ph = -k * (R - f);
    if (nothing) continue;
    const [er, ei] = face ? sampleComplex(face, Math.sign(y) * eta) : [1, 0];
    // The soft edges' stops, just in front of the flat face, dim the light that entered at η.
    const tr = soft ? transmission(l, eta, gridHeight, lambdaCells) : 1;
    const cr = tr * amp * Math.cos(ph);
    const ci = tr * amp * Math.sin(ph);
    re[m] = er * cr - ei * ci;
    im[m] = er * ci + ei * cr;
  }
  angularPropagate(re, im, k, Math.max(screenX - xv, 0), EXIT_WINDOW);
  return { re, im, d, n: N, half };
}
