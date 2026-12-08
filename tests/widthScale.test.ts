import { describe, expect, it } from 'vitest';
import { PRESETS, PRESET_IDS } from '../src/config/presets';
import { LIMITS } from '../src/config/parse';
import { WIDTH_STEPS, formatWidth, sliderToWidth, widthToSlider } from '../src/app/widthScale';

describe('strut width slider', () => {
  it('spans the width limits', () => {
    expect(sliderToWidth(0)).toBe(LIMITS.width.min);
    expect(sliderToWidth(WIDTH_STEPS)).toBe(LIMITS.width.max);
    expect(sliderToWidth(-5)).toBe(LIMITS.width.min);
    expect(sliderToWidth(WIDTH_STEPS + 5)).toBe(LIMITS.width.max);
  });

  it('puts every preset width at a position within half a step of it', () => {
    for (const id of PRESET_IDS) {
      for (const s of PRESETS[id].config.struts) {
        expect(Math.abs(sliderToWidth(widthToSlider(s.width)) / s.width - 1)).toBeLessThan(0.013);
      }
    }
  });

  it('every step changes the width', () => {
    let prev = 0;
    for (let p = 0; p <= WIDTH_STEPS; p++) {
      const w = sliderToWidth(p);
      expect(w).toBeGreaterThan(prev);
      prev = w;
    }
    expect(sliderToWidth(widthToSlider(0.036) + 1)).toBeGreaterThan(0.036);
    expect(sliderToWidth(widthToSlider(0.036) - 1)).toBeLessThan(0.036);
  });

  it('formats', () => {
    expect(formatWidth(0.036)).toBe('0.036 R');
    expect(formatWidth(0.0047)).toBe('0.0047 R');
    expect(formatWidth(0.2)).toBe('0.2 R');
    expect(formatWidth(0.03652)).toBe('0.0365 R');
  });
});
