import { describe, expect, it } from 'vitest';
import type { IrisConfig, TelescopeConfig } from '../src/config/types';
import { sanitizeConfig } from '../src/config/parse';
import { irisFor } from '../src/physics/irisModels';
import { LENS_BLADES } from '../src/physics/lensIris';
import { pointInPolygon } from '../src/physics/polygonRaster';
import { rasterizePupil } from '../src/physics/pupil';
import { computePsf } from '../src/physics/psf';
import { expectedSpikeCount, spikeAngles } from '../src/physics/spikes';

const lens = (blades: number, curved: boolean) => irisFor({ model: 'lens', blades, curved, rotor: 0 });
const at = (blades: number, curved: boolean, N: number): TelescopeConfig => ({
  iris: { model: 'lens', blades, curved, rotor: lens(blades, curved).rotorForF(N) },
  obstruction: 0,
  struts: [],
});
const mod = (a: number, m: number) => ((a % m) + m) % m;
const BLADES = Array.from({ length: LENS_BLADES.max - LENS_BLADES.min + 1 }, (_, i) => LENS_BLADES.min + i);

describe('lens iris', () => {
  it('is the full round stop at f/2, straight or curved', () => {
    for (const curved of [false, true]) {
      const iris = lens(7, curved);
      const o = iris.opening(iris.rotorOpen);
      expect(o.area).toBeCloseTo(Math.PI, 6);
      expect(o.edges.every((e) => e.type === 'arc')).toBe(true);
      expect(expectedSpikeCount(at(7, curved, 2))).toBe(0);
    }
  });

  it('spans f/2 to f/8 for every blade count, and maps f-numbers to swings and back', () => {
    for (const curved of [false, true]) {
      for (const n of [3, 6, 9, 12]) {
        const iris = lens(n, curved);
        const [lo, hi] = iris.fRange();
        expect(lo).toBe(2);
        expect(Math.abs(hi - 8)).toBeLessThan(0.005);
        for (const N of [2.4, 4, 5.6, 7.5]) expect(Math.abs(iris.fNumber(iris.rotorForF(N)) - N)).toBeLessThan(1e-3);
      }
    }
  }, 30000);

  it('makes N spikes with an even number of straight blades and 2N with an odd number', () => {
    for (const n of BLADES) {
      for (const N of [2.8, 4, 8]) expect(expectedSpikeCount(at(n, false, N))).toBe(n % 2 === 0 ? n : 2 * n);
    }
  });

  it('is bounded only by the blades’ working edges (and the stop) at every setting', () => {
    for (const curved of [false, true]) {
      for (const n of [3, 5, 8, 12]) {
        const iris = lens(n, curved);
        for (const [r] of iris.table()) {
          for (const e of iris.opening(r).edges) if (e.type === 'straight') expect(e.kind).toBe('side');
        }
      }
    }
  }, 30000);

  it('lets light through exactly where no blade covers the stop: the blades leave no gaps', () => {
    const G = 80;
    for (const curved of [false, true]) {
      for (const n of BLADES) {
        const iris = lens(n, curved);
        for (const N of [2.1, 3, 5, 8]) {
          const r = iris.rotorForF(N);
          // Each blade with its bounding box, to skip most point-in-polygon tests.
          const blades = iris.blades(r).map((b) => {
            const xs = b.outer.map((p) => p[0]);
            const ys = b.outer.map((p) => p[1]);
            return { outer: b.outer, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
          });
          const o = iris.opening(r);
          let mismatch = 0;
          let tested = 0;
          for (let i = 0; i < G; i++) {
            for (let j = 0; j < G; j++) {
              const x = -1 + (2 * (i + 0.5)) / G;
              const y = -1 + (2 * (j + 0.5)) / G;
              if (x * x + y * y > 1) continue;
              const clear = !blades.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && pointInPolygon(x, y, b.outer));
              if (clear !== pointInPolygon(x, y, o.vertices)) mismatch++;
              tested++;
            }
          }
          // Only points within a hair of the outline may disagree.
          expect(mismatch / tested, `${n} ${curved ? 'curved' : 'straight'} blades at f/${N}`).toBeLessThan(0.002);
        }
      }
    }
  }, 30000);

  it('rasterises to the opening’s area', () => {
    const n = 256;
    for (const [b, curved, N] of [
      [7, false, 4],
      [9, true, 8],
    ] as const) {
      const m = rasterizePupil(at(b, curved, N), n, 4);
      const area = m.reduce((s, v) => s + v, 0) * (2 / n) ** 2;
      expect(Math.abs(area / (Math.PI * (2 / N) ** 2) - 1)).toBeLessThan(0.005);
    }
  });

  it('turns its spikes as the blades swing in', () => {
    const angle = (N: number) => spikeAngles(at(6, false, N))[0];
    const d = mod(angle(8) - angle(2.8), 60);
    expect(Math.min(d, 60 - d)).toBeGreaterThan(5);
  });

  it('fans the light of curved edges: a glow near the full stop, soft spikes stopped down', () => {
    const iris = lens(9, true);
    const cover = (N: number) => iris.fanCover(iris.opening(iris.rotorForF(N)));
    // The fans narrow, relative to the gaps between spikes, as the iris closes.
    expect(cover(2.8)).toBeGreaterThan(cover(4));
    expect(cover(4)).toBeGreaterThan(cover(8));
    expect(cover(2.8)).toBeGreaterThan(1);
    expect(expectedSpikeCount(at(9, true, 2.8))).toBe(0);
    expect(cover(8)).toBeLessThan(1);
    expect(expectedSpikeCount(at(9, true, 8))).toBe(18);
    const groups = iris.spikeGroups(iris.opening(iris.rotorForF(8)));
    expect(Math.min(...groups.map((g) => g.fan))).toBeGreaterThan(3);
    // Straight edges make no fan.
    const straight = lens(9, false);
    expect(straight.fanCover(straight.opening(straight.rotorForF(8)))).toBe(0);
  });

  it('puts the PSF’s spikes perpendicular to the edges, 2N of them for an odd number of blades', () => {
    const cfg = at(5, false, 4);
    const psf = computePsf(cfg, { pupilSize: 128, pad: 4, cropSize: 256, supersample: 4 });
    const { size, data } = psf;
    const c = size / 2;
    const bins = new Array<number>(360).fill(0);
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const dx = col - c;
        const dy = c - row; // y up
        const r = Math.hypot(dx, dy);
        if (r < 30 || r > 120) continue;
        bins[Math.floor(mod((Math.atan2(dy, dx) * 180) / Math.PI, 360)) % 360] += data[row * size + col];
      }
    }
    const window = (centre: number) => {
      let s = 0;
      for (let d = -2; d <= 2; d++) s += bins[mod(Math.round(centre) + d, 360)];
      return s;
    };
    const angles = spikeAngles(cfg);
    expect(angles).toHaveLength(10);
    // Each predicted spike holds far more light than the directions halfway to its neighbours (18° away).
    for (const e of angles) {
      expect(window(e)).toBeGreaterThan(5 * window(e + 18));
      expect(window(e)).toBeGreaterThan(5 * window(e - 18));
    }
  });

  it('survives sanitizeConfig, which clamps the blade count and the swing', () => {
    const c = sanitizeConfig({ iris: { model: 'lens', blades: 20, curved: true, rotor: 99 }, obstruction: 0.5, struts: [] });
    expect(c.iris).toEqual({ model: 'lens', blades: 12, curved: true, rotor: lens(12, true).rotorClosed });
    expect(c.obstruction).toBe(0);
    const d = sanitizeConfig({ iris: { model: 'lens', blades: 2.4, curved: 'yes', rotor: -5 } } as unknown as Partial<TelescopeConfig>);
    expect(d.iris).toEqual({ model: 'lens', blades: 3, curved: false, rotor: 0 });
    // A lens iris needs a blade count.
    expect(sanitizeConfig({ iris: { model: 'lens', rotor: 5 } } as unknown as Partial<TelescopeConfig>).iris).toBeUndefined();
  });

  it('builds each design once', () => {
    const cfg: IrisConfig = { model: 'lens', blades: 7, curved: false, rotor: 3 };
    expect(irisFor(cfg)).toBe(irisFor({ ...cfg, rotor: 10 }));
    expect(irisFor(cfg)).not.toBe(irisFor({ ...cfg, curved: true }));
  });
});
