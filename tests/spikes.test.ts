import { describe, expect, it } from 'vitest';
import { PRESETS } from '../src/config/presets';
import type { Strut } from '../src/config/types';
import { rasterizePupil } from '../src/physics/pupil';
import { distinctDirections, expectedSpikeCount, spikeAngles, visibleStruts } from '../src/physics/spikes';

const radial = (...angles: number[]): Strut[] => angles.map((angle) => ({ angle, width: 0.02, offset: 0 }));

describe('spikes', () => {
  it('counts spikes for presets', () => {
    expect(expectedSpikeCount([])).toBe(0);
    expect(expectedSpikeCount(PRESETS.hubble.config.struts)).toBe(4);
    expect(expectedSpikeCount(PRESETS.tri.config.struts)).toBe(6);
    expect(expectedSpikeCount(PRESETS.roman.config.struts)).toBe(12);
    expect(expectedSpikeCount(PRESETS.none.config.struts)).toBe(0);
  });

  it('merges parallel and near-parallel vanes', () => {
    expect(expectedSpikeCount(radial(0, 180))).toBe(2);
    expect(
      expectedSpikeCount([
        { angle: 45, width: 0.02, offset: 0.1 },
        { angle: 45, width: 0.02, offset: -0.3 },
      ]),
    ).toBe(2);
    expect(expectedSpikeCount(radial(10, 10.3))).toBe(2);
    expect(expectedSpikeCount(radial(10, 11))).toBe(4);
  });

  it('merges circularly across 180°', () => {
    expect(expectedSpikeCount(radial(0.2, 179.9))).toBe(2);
    expect(expectedSpikeCount(radial(359.8, 0.1, 90))).toBe(4);
    const d = distinctDirections(radial(0.2, 179.9));
    expect(d).toHaveLength(1);
    expect(d[0] < 0.2 || d[0] > 179.9).toBe(true);
  });

  it('ignores zero-width vanes', () => {
    expect(expectedSpikeCount([{ angle: 10, width: 0, offset: 0 }])).toBe(0);
  });

  it('spike angles are perpendicular to the vane', () => {
    expect(spikeAngles(radial(30))).toEqual([120, 300]);
    expect(spikeAngles(radial(0, 90))).toEqual([0, 90, 180, 270]);
  });

  it('groups without chaining, so adding a vane never lowers the count', () => {
    expect(expectedSpikeCount(radial(10, 11))).toBe(4);
    expect(expectedSpikeCount(radial(10, 10.5, 11))).toBe(4);
    // Twelve vanes 0.45° apart span about 5°: they cannot collapse into one pair.
    const fan = radial(...Array.from({ length: 12 }, (_, i) => i * 0.45));
    expect(expectedSpikeCount(fan)).toBeGreaterThan(2);
    // Monotone under adding struts, for a range of random sets of thin vanes
    // (far enough apart at the rim that none hides another).
    const thin = (...angles: number[]): Strut[] => angles.map((angle) => ({ angle, width: 0.002, offset: 0 }));
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let trial = 0; trial < 200; trial++) {
      const angles = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => Math.round(rnd() * 16) / 4);
      const before = expectedSpikeCount(thin(...angles));
      const after = expectedSpikeCount(thin(...angles, Math.round(rnd() * 16) / 4));
      expect(after).toBeGreaterThanOrEqual(before);
    }
  });

  it('ignores a vane hidden under a wider vane of another direction', () => {
    const config = {
      obstruction: 0.33,
      struts: [
        { angle: 0, width: 0.2, offset: 0 },
        { angle: 3, width: 0.002, offset: 0 },
      ],
    };
    // The hidden vane leaves the pupil unchanged …
    const alone = { obstruction: 0.33, struts: [config.struts[0]] };
    const a = rasterizePupil(config, 128, 2);
    const b = rasterizePupil(alone, 128, 2);
    expect(a.every((v, i) => v === b[i])).toBe(true);
    // … so it adds no spikes.
    expect(visibleStruts(config)).toHaveLength(1);
    expect(expectedSpikeCount(config)).toBe(2);
    // A vane that pokes out of the wide one still counts.
    const poking = { ...config, struts: [config.struts[0], { angle: 20, width: 0.002, offset: 0 }] };
    expect(expectedSpikeCount(poking)).toBe(4);
    // Duplicates of the same direction do not hide each other.
    expect(expectedSpikeCount({ obstruction: 0.3, struts: radial(45, 45) })).toBe(2);
  });
});
