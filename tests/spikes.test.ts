import { describe, expect, it } from 'vitest';
import { PRESETS } from '../src/config/presets';
import type { Strut } from '../src/config/types';
import { distinctDirections, expectedSpikeCount, spikeAngles } from '../src/physics/spikes';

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
});
