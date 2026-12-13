/**
 * The Diffraction tab's camera image: the star as a sensor at the lens's
 * focus would see it, face-on.
 *
 * The tank is a slice across the strut: its screen is one line across the
 * star's image, the line along the spike. Across the strut (the image's
 * vertical) the brightness is the screen's measured curve. Along the strut
 * (the horizontal) a long strut spreads no light, so there the light is the
 * lens's own pattern: the open lens's focal-plane curve, at its peak 1. For a
 * square opening with a strut right across it the opening is a product of
 * the two directions, and so is the image: I(x, y) = across(y) · along(x),
 * exactly.
 *
 * Both curves are sampled on the screen's rows (row k at
 * y = (k + 0.5)/n − 0.5, tank units); the image spans heights −half..half
 * (the middle of the screen) in both directions.
 *
 * Exposed like a photo: the brightness times the exposure, clipped at white
 * (the sensor saturates), linear below that. At ×1 the
 * star's centre is just white; a photo that shows faint stars overexposes a
 * bright one a hundred times or more, so its dot saturates and the spike, a
 * few hundredths as bright, shows as a line through it. The default ×100
 * keeps the soft-edged lens's own side lobes (under 1e-3) dark.
 */
import { expose, sampleAt } from './waveGraph';

/** The exposure slider's range and default (a photo's overexposure of a bright star). */
export const EXPOSURE = { min: 1, max: 10000, start: 100 };

/**
 * Draw the image into `canvas` (its own pixel size); `along` is normalised
 * here to its peak. `peak` is the brightness that is just white at ×1 (by
 * default the image's own peak): give two images the same one to compare
 * them.
 */
export function drawCameraImage(
  canvas: HTMLCanvasElement,
  across: ArrayLike<number>,
  along: ArrayLike<number>,
  settled: boolean,
  peak?: number,
  half = 0.5,
  exposure = 1,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const img = ctx.createImageData(W, H);
  const row = new Float64Array(H);
  const col = new Float64Array(W);
  let alongPeak = 0;
  for (let k = 0; k < along.length; k++) alongPeak = Math.max(alongPeak, along[k]);
  let acrossPeak = 0;
  for (let j = 0; j < H; j++) {
    // Canvas rows from the top; heights from the bottom.
    row[j] = Math.max(sampleAt(across, half * (1 - (2 * (j + 0.5)) / H)), 0);
    acrossPeak = Math.max(acrossPeak, row[j]);
  }
  for (let i = 0; i < W; i++) col[i] = alongPeak > 0 ? Math.max(sampleAt(along, half * ((2 * (i + 0.5)) / W - 1)), 0) / alongPeak : 0;
  const a = settled ? 1 : 0.6;
  const top = peak ?? acrossPeak;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const v = top > 0 ? expose((row[j] * col[i]) / top, exposure) * a : 0;
      const o = 4 * (j * W + i);
      img.data[o] = Math.round(255 * v);
      img.data[o + 1] = Math.round(236 * v);
      img.data[o + 2] = Math.round(200 * v);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
