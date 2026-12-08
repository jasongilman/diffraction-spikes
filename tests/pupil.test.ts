import { describe, expect, it } from 'vitest';
import type { TelescopeConfig } from '../src/config/types';
import { approxOpenArea, pointInStrut, pupilTransmissionAt, rasterizePupil } from '../src/physics/pupil';

const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
/** Rasterized open area in units of R² (each pixel is (2/n)²). */
const rasterArea = (m: Float32Array, n: number) => sum(m) * (2 / n) ** 2;

describe('pupil', () => {
  const eps = 0.3;
  const n = 256;

  it('open fraction of the [-1,1]² grid with no struts is π(1-ε²)/4', () => {
    const m = rasterizePupil({ obstruction: eps, struts: [] }, n, 4);
    const frac = sum(m) / (n * n);
    const expected = (Math.PI * (1 - eps * eps)) / 4;
    expect(Math.abs(frac / expected - 1)).toBeLessThan(0.005);
  });

  it('centre pixel is obstructed and far corners are blocked', () => {
    const m = rasterizePupil({ obstruction: eps, struts: [] }, n, 4);
    expect(m[(n / 2) * n + n / 2]).toBe(0);
    expect(m[0]).toBe(0);
    expect(m[n * n - 1]).toBe(0);
    expect(pupilTransmissionAt({ obstruction: eps, struts: [] }, 0.9, 0.9)).toBe(0);
    expect(pupilTransmissionAt({ obstruction: eps, struts: [] }, 0.6, 0)).toBe(1);
  });

  it('a radial strut removes about width·(1-ε) of area', () => {
    const base = rasterArea(rasterizePupil({ obstruction: eps, struts: [] }, n, 4), n);
    const w = 0.04;
    const withStrut = rasterArea(
      rasterizePupil({ obstruction: eps, struts: [{ angle: 37, width: w, offset: 0 }] }, n, 4),
      n,
    );
    const removed = base - withStrut;
    expect(Math.abs(removed / (w * (1 - eps)) - 1)).toBeLessThan(0.1);
  });

  it('offset strut sits on the +n side', () => {
    const s = { angle: 30, width: 0.02, offset: 0.2 };
    const a = (s.angle * Math.PI) / 180;
    const u = [Math.cos(a), Math.sin(a)];
    const nn = [-Math.sin(a), Math.cos(a)];
    const t = 0.6;
    expect(pointInStrut(s, s.offset * nn[0] + t * u[0], s.offset * nn[1] + t * u[1])).toBe(true);
    expect(pointInStrut(s, -s.offset * nn[0] + t * u[0], -s.offset * nn[1] + t * u[1])).toBe(false);
    // Half-strip: nothing behind the foot point.
    expect(pointInStrut(s, s.offset * nn[0] - t * u[0], s.offset * nn[1] - t * u[1])).toBe(false);
  });

  it('raster orientation: a vane at 90° blocks the top half (small row index)', () => {
    const cfg: TelescopeConfig = { obstruction: 0.2, struts: [{ angle: 90, width: 0.1, offset: 0 }] };
    const m = rasterizePupil(cfg, 64, 4);
    const col = 32; // pixels 31 and 32 straddle x = 0; both are fully on the vane
    expect(m[8 * 64 + col]).toBe(0); // y ≈ +0.73
    expect(m[55 * 64 + col]).toBe(1); // y ≈ -0.73
    // And x increases with column index: a vane at 0° blocks the right half.
    const m0 = rasterizePupil({ obstruction: 0.2, struts: [{ angle: 0, width: 0.1, offset: 0 }] }, 64, 4);
    expect(m0[32 * 64 + 55]).toBe(0);
    expect(m0[32 * 64 + 8]).toBe(1);
  });

  it('approxOpenArea agrees with the rasterized area', () => {
    const cases: TelescopeConfig[] = [
      { obstruction: 0.33, struts: [] },
      { obstruction: 0.33, struts: [0, 90, 180, 270].map((angle) => ({ angle, width: 0.02, offset: 0 })) },
      { obstruction: 0.32, struts: [{ angle: 98, width: 0.025, offset: 0.1 }, { angle: 82, width: 0.025, offset: -0.1 }] },
      { obstruction: 0.1, struts: [{ angle: 200, width: 0.1, offset: 0.3 }] },
    ];
    for (const cfg of cases) {
      const area = rasterArea(rasterizePupil(cfg, n, 4), n);
      expect(Math.abs(area / approxOpenArea(cfg) - 1)).toBeLessThan(0.005);
    }
    expect(approxOpenArea({ obstruction: 0, struts: [] })).toBeCloseTo(Math.PI, 12);
  });

  it('is fast enough for n=256, ss=4', () => {
    const cfg: TelescopeConfig = {
      obstruction: 0.33,
      struts: Array.from({ length: 12 }, (_, i) => ({ angle: i * 30 + 5, width: 0.02, offset: 0.05 })),
    };
    const t0 = performance.now();
    rasterizePupil(cfg, 256, 4);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
