import { describe, expect, it } from 'vitest';
import type { TelescopeConfig } from '../src/config/types';
import { sanitizeConfig } from '../src/config/parse';
import {
  IRIS_LIMITS,
  irisBlades,
  irisEdgeLength,
  irisFNumber,
  irisFRange,
  irisOpening,
  irisRotorForF,
  irisSpikeGroups,
  irisTable,
} from '../src/physics/iris';
import { pupilTransmissionAt, rasterizePupil } from '../src/physics/pupil';
import { expectedSpikeCount, spikeAngles } from '../src/physics/spikes';
import { computePsf } from '../src/physics/psf';

const at = (N: number): TelescopeConfig => ({ iris: { model: 'iphone18', rotor: irisRotorForF(N) }, obstruction: 0, struts: [] });
const mod = (a: number, m: number) => ((a % m) + m) % m;
/** Distance between two directions that repeat every `period` degrees. */
const dist = (a: number, b: number, period: number) => {
  const d = mod(a - b, period);
  return Math.min(d, period - d);
};

describe('iPhone 18 Pro iris', () => {
  it('is round, the full stop, at f/1.48', () => {
    const o = irisOpening(IRIS_LIMITS.rotorOpen);
    expect(o.area).toBeCloseTo(Math.PI, 6);
    expect(o.edges.every((e) => e.type === 'arc')).toBe(true);
    expect(irisFNumber(IRIS_LIMITS.rotorOpen)).toBeCloseTo(1.48, 6);
    expect(expectedSpikeCount(at(1.48))).toBe(0);
  });

  it('spans the Camera app’s f/1.48 to f/4', () => {
    const [lo, hi] = irisFRange();
    expect(lo).toBe(1.48);
    expect(Math.abs(hi - 4)).toBeLessThan(0.005);
  });

  it('maps f-numbers to ring angles and back', () => {
    for (const N of [1.5, 1.8, 2.2, 2.8, 3.5, 4]) {
      expect(Math.abs(irisFNumber(irisRotorForF(N)) - N)).toBeLessThan(1e-3);
    }
    // Closing the iris raises the f-number.
    const rs = [1.5, 1.8, 2.8, 4].map(irisRotorForF);
    for (let i = 1; i < rs.length; i++) expect(rs[i]).toBeGreaterThan(rs[i - 1]);
  });

  it('makes 12 even spikes at f/1.8, from two edges per blade', () => {
    const groups = irisSpikeGroups(irisOpening(irisRotorForF(1.8)));
    expect(groups).toHaveLength(6);
    expect(Math.min(...groups.map((g) => g.strength))).toBeGreaterThan(0.9);
    const kinds = groups.map((g) => g.kind).sort();
    expect(kinds).toEqual(['long', 'long', 'long', 'nub', 'nub', 'nub']);
    // Each blade's two edges meet at about 150°, so the directions are about 30° apart.
    const angles = groups.map((g) => g.angle).sort((a, b) => a - b);
    for (let i = 1; i < angles.length; i++) expect(Math.abs(angles[i] - angles[i - 1] - 30)).toBeLessThan(2);
    expect(expectedSpikeCount(at(1.8))).toBe(12);
  });

  it('fades the long edges out between f/1.8 and f/2.8, leaving a hexagon of 6 spikes', () => {
    const long = (N: number) => irisEdgeLength(irisOpening(irisRotorForF(N)), 'long');
    const nub = (N: number) => irisEdgeLength(irisOpening(irisRotorForF(N)), 'nub');
    expect(long(2.2) / nub(2.2)).toBeLessThan(0.5);
    expect(long(2.2) / nub(2.2)).toBeGreaterThan(0.1);
    expect(expectedSpikeCount(at(2.2))).toBe(12);
    for (const N of [2.8, 3.2, 4]) expect(expectedSpikeCount(at(N))).toBe(6);
    expect(long(3.2)).toBe(0);
  });

  it('only ever shows 0, 6 or 12 spikes: a kind of edge fades out all at once', () => {
    const seen = new Set<number>();
    for (const [r] of irisTable()) seen.add(2 * irisSpikeGroups(irisOpening(r)).length);
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 6, 12]);
  });

  it('matches the photo of the sun at f/4: spikes at 4°, 64° and 124° (± 2°)', () => {
    const angles = spikeAngles(at(4));
    expect(angles).toHaveLength(6);
    for (const a of angles) expect(Math.min(...[4.4, 64.4, 124.4].map((p) => dist(a, p, 60)))).toBeLessThan(2);
  });

  it('turns its spikes as the blades pivot', () => {
    const nubAngle = (N: number) => irisSpikeGroups(irisOpening(irisRotorForF(N))).find((g) => g.kind === 'nub')!.angle;
    const turn = dist(nubAngle(4), nubAngle(1.8), 60);
    expect(turn).toBeGreaterThan(12);
    expect(turn).toBeLessThan(25);
  });

  it('never lets light through a blade’s slots: they stay outside the stop', () => {
    let closest = Infinity;
    for (let r = IRIS_LIMITS.rotorOpen; r <= IRIS_LIMITS.rotorClosed; r += 0.25) {
      for (const b of irisBlades(r)) for (const h of b.holes) for (const [x, y] of h) closest = Math.min(closest, Math.hypot(x, y));
    }
    expect(closest).toBeGreaterThan(1.05);
  });

  it('is star-shaped about the axis and inside the stop', () => {
    for (const N of [1.5, 1.8, 2.8, 4]) {
      const o = irisOpening(irisRotorForF(N));
      for (const [x, y] of o.vertices) expect(Math.hypot(x, y)).toBeLessThanOrEqual(1 + 1e-9);
      expect(pupilTransmissionAt(at(N), 0, 0)).toBe(1);
    }
  });

  it('rasterises to the opening’s area', () => {
    const n = 256;
    for (const N of [1.48, 1.8, 2.8, 4]) {
      const m = rasterizePupil(at(N), n, 4);
      const area = m.reduce((s, v) => s + v, 0) * (2 / n) ** 2;
      const expected = Math.PI * (1.48 / N) ** 2;
      expect(Math.abs(area / expected - 1)).toBeLessThan(0.003);
    }
  });

  it('puts the PSF’s spikes perpendicular to the edges (raster convention)', () => {
    // f/4, one wavelength: the energy outside the core gathers along the 6 predicted spikes.
    const psf = computePsf(at(4), { pupilSize: 128, pad: 4, cropSize: 256, supersample: 4 });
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
    // Each predicted spike holds far more light than the directions halfway to its neighbours.
    for (const e of spikeAngles(at(4))) {
      expect(window(e)).toBeGreaterThan(5 * window(e + 30));
      expect(window(e)).toBeGreaterThan(5 * window(e - 30));
    }
  });

  it('survives sanitizeConfig, which clamps the ring angle and drops the telescope parts', () => {
    const c = sanitizeConfig({ iris: { model: 'iphone18', rotor: -40 }, obstruction: 0.5, struts: [{ angle: 0, width: 0.02, offset: 0 }], aperture: 'square' });
    expect(c).toEqual({ iris: { model: 'iphone18', rotor: IRIS_LIMITS.rotorOpen }, obstruction: 0, struts: [] });
    expect(sanitizeConfig({ iris: { model: 'iphone18', rotor: 99 } } as Partial<TelescopeConfig>).iris?.rotor).toBe(IRIS_LIMITS.rotorClosed);
    // An unknown model is not an iris.
    expect(sanitizeConfig({ iris: { model: 'other', rotor: -20 } } as unknown as Partial<TelescopeConfig>).iris).toBeUndefined();
  });
});
