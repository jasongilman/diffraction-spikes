/**
 * The light a single strut spreads, on its own (pure, DOM-free, unit-tested).
 *
 * Babinet's principle: the field through the opening with the strut in it is
 * the clear opening's field minus the field of the strip the strut blocks.
 * So the strut's own contribution is the far-field pattern of that strip,
 * treated as an opening: the part of the unit disc with |y| ≤ w/2 (a strut
 * along 0°, through the centre). Away from the star's core, where the clear
 * opening's light has faded, this is the whole spike.
 *
 * The strip's Fourier transform is computed exactly in x (it spans
 * |x| ≤ √(1 − y²) at height y) and by the midpoint rule in y:
 *   F(θx, θy) = ∫ cos(π θy y) · 2 sin(π θx X(y)) / (π θx) dy,  X(y) = √(1 − y²),
 * with angles θ in λ/D and pupil lengths in units of the radius R (so the
 * phase 2π θ x / D is π θ x). It is real because the strip is symmetric.
 */

/** Samples across the strip: enough for cos(π θy y) at |θy| ≤ 64 λ/D and w ≤ 0.3. */
const Y_SAMPLES = 96;

/**
 * Intensity of the light a strut spreads on a size × size grid in the raster
 * convention (row 0 = top, axis at (size/2, size/2)), `pixelScale` λ/D per
 * pixel, for a strut along 0° of width `width` (units of R). Normalised so
 * the clear opening's peak (π², its area squared) is 1: values compare
 * directly with an image of the whole opening divided by its peak.
 */
export function strutLight(width: number, size: number, pixelScale: number): Float32Array {
  const w = Math.min(Math.max(width, 0), 2);
  const c = size / 2;
  const dy = w / Y_SAMPLES;
  // G[k][col]: the strip's row at y_k, transformed in x. C[k][row]: the phase across it.
  const G = new Float64Array(Y_SAMPLES * size);
  const C = new Float64Array(Y_SAMPLES * size);
  for (let k = 0; k < Y_SAMPLES; k++) {
    const y = -w / 2 + (k + 0.5) * dy;
    const X = Math.sqrt(Math.max(0, 1 - y * y));
    for (let i = 0; i < size; i++) {
      const tx = (i - c) * pixelScale;
      G[k * size + i] = tx === 0 ? 2 * X : (2 * Math.sin(Math.PI * tx * X)) / (Math.PI * tx);
      const ty = (c - i) * pixelScale;
      C[k * size + i] = Math.cos(Math.PI * ty * y) * dy;
    }
  }
  const out = new Float32Array(size * size);
  const norm = 1 / (Math.PI * Math.PI);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      let f = 0;
      for (let k = 0; k < Y_SAMPLES; k++) f += C[k * size + row] * G[k * size + col];
      out[row * size + col] = f * f * norm;
    }
  }
  return out;
}
