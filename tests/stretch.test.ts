import { describe, expect, it } from 'vitest';
import { stretch } from '../src/view2d/stretch';
import { STAR_LUT } from '../src/view2d/colormap';

describe('stretch', () => {
  for (const mode of ['asinh', 'log'] as const) {
    it(`${mode}: endpoints and clamping`, () => {
      expect(stretch(0, 100, mode, 1)).toBe(0);
      expect(stretch(100, 100, mode, 1)).toBeCloseTo(1, 12);
      expect(stretch(1000, 100, mode, 1)).toBe(1);
      expect(stretch(-5, 100, mode, 1)).toBe(0);
    });

    it(`${mode}: vmax <= 0 returns 0`, () => {
      expect(stretch(5, 0, mode, 1)).toBe(0);
      expect(stretch(5, -1, mode, 1)).toBe(0);
    });

    it(`${mode}: monotone non-decreasing`, () => {
      let prev = -1;
      for (let v = 0; v <= 1000; v += 0.5) {
        const t = stretch(v, 1000, mode, 2);
        expect(t).toBeGreaterThanOrEqual(prev);
        expect(t).toBeLessThanOrEqual(1);
        prev = t;
      }
    });
  }

  it('compresses dynamic range: faint values lifted far above linear', () => {
    const vmax = 1e5;
    expect(stretch(10, vmax, 'asinh', 1)).toBeGreaterThan(50 * (10 / vmax));
    expect(stretch(10, vmax, 'log', 1)).toBeGreaterThan(50 * (10 / vmax));
  });

  it('asinh vs log ordering: asinh sits slightly above log for v >> s', () => {
    // For x = v/s >> 1, asinh(x) ≈ ln(2x) = ln2 + ln x while log1p(x) ≈ ln x.
    // Normalised, (ln2 + ln x)/(ln2 + ln X) > ln x / ln X for x < X, so asinh
    // lifts mid levels a little more, and both agree at the endpoints.
    const vmax = 1e4;
    for (const v of [10, 100, 1000]) {
      const a = stretch(v, vmax, 'asinh', 1);
      const l = stretch(v, vmax, 'log', 1);
      expect(a).toBeGreaterThan(l);
      expect(a - l).toBeLessThan(0.1);
    }
  });

  it('larger softening gives a more linear (darker faint end) response', () => {
    expect(stretch(10, 1e4, 'asinh', 100)).toBeLessThan(stretch(10, 1e4, 'asinh', 1));
  });
});

describe('STAR_LUT', () => {
  const lum = (i: number) => 0.2126 * STAR_LUT[i * 3] + 0.7152 * STAR_LUT[i * 3 + 1] + 0.0722 * STAR_LUT[i * 3 + 2];

  it('has 256 RGB entries, black at 0, pale yellow-white at 255', () => {
    expect(STAR_LUT.length).toBe(768);
    expect([STAR_LUT[0], STAR_LUT[1], STAR_LUT[2]]).toEqual([0, 0, 0]);
    expect(STAR_LUT[765]).toBeGreaterThan(240);
    expect(STAR_LUT[766]).toBeGreaterThan(230);
    expect(STAR_LUT[767]).toBeGreaterThan(200);
  });

  it('is red-dominated in the lower-middle range', () => {
    const i = 60;
    expect(STAR_LUT[i * 3]).toBeGreaterThan(STAR_LUT[i * 3 + 1] * 2);
  });

  it('luminance is monotone non-decreasing', () => {
    for (let i = 1; i < 256; i++) expect(lum(i)).toBeGreaterThanOrEqual(lum(i - 1));
  });
});
