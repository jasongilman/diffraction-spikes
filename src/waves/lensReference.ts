/**
 * The focal-plane reference: what an ideal lens (lens.ts, the exact
 * hyperbola) makes of the light that gets past the obstructions, on a screen
 * at x = screenX behind it. The Diffraction tab's reference curve with the
 * lens on.
 *
 * 1. The field at the lens's flat face: the plane wave past the obstructions
 *    treated as one flat cut-out (shadowReference's thin screen), carried to
 *    the face by the angular spectrum.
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
 */
import { discreteK } from './scheme';
import { halfExtents, type Shape } from './shapes';
import { lensGeometry, sag, sagSlope, type Lens } from './lens';
import { angularPropagate, intensityRows, samplesFor, thinScreenField, type SampledField } from './shadowReference';

/** Window for the lens's exit field (tank units): wide enough that the focused light never wraps round. */
const EXIT_WINDOW = 4;
/** Points of the table inverting y′(η). */
const TABLE = 4096;

/** The last thin-screen field at the lens (the obstructions, λ and lens it was made for), so dragging the screen reuses it. */
let cache: { key: string; field: SampledField | null } | null = null;

/** Field at the flat face, at heights η (complex, interpolated); null field means a plain wave (1). */
function faceField(shapes: readonly Shape[], l: Lens, k: number, step: number): SampledField | null {
  const key = JSON.stringify([shapes, l.x0, k, step]);
  if (cache?.key === key) return cache.field;
  const field = shapes.length > 0 ? thinScreenField(shapes, k, l.x0, step) : null;
  cache = { key, field };
  return field;
}

function sampleComplex(f: SampledField, y: number): [number, number] {
  const pos = (y + f.half) / f.d - 0.5;
  const m0 = Math.max(0, Math.min(f.n - 2, Math.floor(pos)));
  const t = pos - m0;
  return [f.re[m0] * (1 - t) + f.re[m0 + 1] * t, f.im[m0] * (1 - t) + f.im[m0 + 1] * t];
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
  if (shapes.some((s) => s.x + halfExtents(s).hx > l.x0)) return null;
  const k = discreteK(lambda * gridHeight) * gridHeight;
  const step = Math.min(lambda / 8, 1 / rows);
  const face = faceField(shapes, l, k, step);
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
    const al = Math.atan(Math.abs(sagSlope(eta, f, n)));
    const sb = Math.min(n * Math.sin(al), 1);
    const ca = Math.cos(al);
    const cb = Math.sqrt(1 - sb * sb);
    const r = (ca - cb) / (ca + cb);
    const amp = Math.sqrt(((1 - r * r) * detaDy) / cosPsi);
    const ph = -k * (R - f);
    const [er, ei] = face ? sampleComplex(face, Math.sign(y) * eta) : [1, 0];
    const cr = amp * Math.cos(ph);
    const ci = amp * Math.sin(ph);
    re[m] = er * cr - ei * ci;
    im[m] = er * ci + ei * cr;
  }
  angularPropagate(re, im, k, Math.max(screenX - xv, 0), EXIT_WINDOW);
  return intensityRows({ re, im, d, n: N, half }, rows);
}
