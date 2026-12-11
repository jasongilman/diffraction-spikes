import { describe, expect, it } from 'vitest';
import { strutLight } from '../src/physics/strutLight';
import { computePsf } from '../src/physics/psf';
import type { TelescopeConfig } from '../src/config/types';

const OPTS = { pupilSize: 256, pad: 2, cropSize: 256, supersample: 4, bandwidth: 0 } as const;
const strut = (w: number): TelescopeConfig => ({
  obstruction: 0,
  struts: [
    { angle: 0, width: w, offset: 0 },
    { angle: 180, width: w, offset: 0 },
  ],
});

describe("a strut's own light (Babinet)", () => {
  it('peaks at the centre at (area of the strip / area of the opening)²', () => {
    const w = 0.05;
    const img = strutLight(w, 256, 0.5);
    const c = 128;
    // The strip's area is about 2w (a w × 2 rectangle, less a sliver at its ends).
    expect(img[c * 256 + c]).toBeCloseTo((2 * w / Math.PI) ** 2, 4);
  });

  it('is a vertical line for a strut along 0°, ending near λ/w', () => {
    const w = 0.1;
    const img = strutLight(w, 256, 0.5);
    const c = 128;
    const at = (dx: number, dy: number) => img[(c - dy) * 256 + c + dx];
    expect(at(0, 20)).toBeGreaterThan(100 * at(20, 0));
    const zero = 40; // λ/w = 20 λ/D = 40 px
    expect(at(0, zero)).toBeLessThan(0.02 * at(0, 30));
  });

  for (const w of [0.05, 0.1, 0.2]) {
    it(`matches the spike of the full image away from the core (w = ${w})`, () => {
      const full = computePsf(strut(w), OPTS);
      const clear = computePsf({ obstruction: 0, struts: [] }, OPTS);
      // Back to the raw |FT|² (total energy ∝ open area), relative to the clear opening's peak.
      const area = (r: typeof full) => r.pupil.reduce((s, v) => s + v, 0);
      const raw = (r: typeof full, i: number) => r.data[i] * r.enclosedFraction * area(r);
      const clearPeak = raw(clear, 128 * 256 + 128);
      const own = strutLight(w, 256, 0.5);
      let a = 0;
      let b = 0;
      // Along the spike, 15 to 50 λ/D out, three columns wide: well past the star's core.
      for (let d = 30; d <= 100 && d < 128; d++) {
        for (const dx of [-1, 0, 1]) {
          for (const row of [128 - d, 128 + d]) {
            const i = row * 256 + 128 + dx;
            a += raw(full, i) / clearPeak;
            b += own[i];
          }
        }
      }
      expect(b / a).toBeGreaterThan(0.85);
      expect(b / a).toBeLessThan(1.15);
    });
  }
});
