/**
 * Strut-width slider scale. Widths span two decades (LIMITS.width: 0.002 to
 * 0.2 R, from Keck's 26 mm vanes to very thick ones), so the slider is
 * logarithmic: every step is the same factor wider.
 */
import { LIMITS } from '../config/parse';

/**
 * Slider positions 0..WIDTH_STEPS: about 2.3% wider per step, coarser than
 * the three-figure rounding, so every step (an arrow key press) changes the
 * width.
 */
export const WIDTH_STEPS = 200;

const LO = Math.log(LIMITS.width.min);
const HI = Math.log(LIMITS.width.max);

/** Round to three significant figures (0.03652 → 0.0365), inside LIMITS. */
export function roundWidth(w: number): number {
  const r = Number(w.toPrecision(3));
  return Math.min(LIMITS.width.max, Math.max(LIMITS.width.min, r));
}

export function sliderToWidth(pos: number): number {
  const t = Math.min(1, Math.max(0, pos / WIDTH_STEPS));
  return roundWidth(Math.exp(LO + t * (HI - LO)));
}

export function widthToSlider(w: number): number {
  const c = Math.min(LIMITS.width.max, Math.max(LIMITS.width.min, w));
  return Math.round(((Math.log(c) - LO) / (HI - LO)) * WIDTH_STEPS);
}

/** "0.036 R". */
export const formatWidth = (w: number) => `${Number(w.toPrecision(3))} R`;
