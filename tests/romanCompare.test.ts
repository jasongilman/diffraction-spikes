import { describe, expect, it } from 'vitest';
import { compareStruts } from '../src/app/romanCompare';
import { PRESETS } from '../src/config/presets';
import { ROMAN_MODEL } from '../src/data/romanModel';

describe('compareStruts', () => {
  it('pairs each preset strut with the nearest model strut, across 0°', () => {
    const rows = compareStruts(
      [
        { angle: 359, width: 0.1, offset: 0 },
        { angle: 90, width: 0.1, offset: 0.2 },
      ],
      [
        { angle: 92, offset: 0.1 },
        { angle: 1, offset: -0.1 },
      ],
    );
    expect(rows.map((r) => [r.presetAngle, r.modelAngle, r.angleDiff])).toEqual([
      [90, 92, 2],
      [359, 1, 2],
    ]);
  });

  it('uses each model strut once', () => {
    const rows = compareStruts(
      [
        { angle: 10, width: 0.1, offset: 0 },
        { angle: 12, width: 0.1, offset: 0 },
      ],
      [
        { angle: 11, offset: 0 },
        { angle: 50, offset: 0 },
      ],
    );
    expect(rows.map((r) => r.modelAngle).sort((a, b) => a - b)).toEqual([11, 50]);
  });
});

describe("NASA's Roman model against the Roman preset", () => {
  const rows = compareStruts(PRESETS.roman.config.struts, ROMAN_MODEL.struts);

  it('has the same six strut directions, within about 1°', () => {
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(Math.abs(r.angleDiff)).toBeLessThan(1.2);
  });

  it('has each strut miss the axis by about 0.18 R, on the same side', () => {
    for (const r of rows) {
      expect(Math.sign(r.modelOffset)).toBe(Math.sign(r.presetOffset));
      expect(Math.abs(r.modelOffset - r.presetOffset)).toBeLessThan(0.01);
    }
  });
});
