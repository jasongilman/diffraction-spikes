/**
 * Star-like colormap: black → deep red → orange → pale yellow-white.
 *
 * Built procedurally by linear interpolation in sRGB between a few control
 * points. Because luminance is a linear function of (r, g, b), it varies
 * linearly between control points, so choosing control points with strictly
 * increasing luminance makes the whole map monotone in luminance.
 */

/** [position 0..1, r, g, b] control points, luminance strictly increasing. */
const CONTROL_POINTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.0, 0, 0, 0],
  [0.22, 92, 6, 4], // deep red
  [0.48, 196, 52, 10], // red-orange
  [0.7, 250, 138, 34], // orange
  [0.87, 255, 208, 120], // warm yellow
  [1.0, 255, 250, 236], // pale yellow-white
];

function buildLut(): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  let k = 0;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    while (k < CONTROL_POINTS.length - 2 && t > CONTROL_POINTS[k + 1][0]) k++;
    const [t0, r0, g0, b0] = CONTROL_POINTS[k];
    const [t1, r1, g1, b1] = CONTROL_POINTS[k + 1];
    const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    lut[i * 3] = Math.round(r0 + (r1 - r0) * f);
    lut[i * 3 + 1] = Math.round(g0 + (g1 - g0) * f);
    lut[i * 3 + 2] = Math.round(b0 + (b1 - b0) * f);
  }
  return lut;
}

/** 256-entry RGB LUT (length 768), black → deep red → orange → yellow-white. */
export const STAR_LUT: Uint8Array = buildLut();
