import { describe, expect, it } from 'vitest';
import { LIMITS, expandPairs, normalizeAngle, parseStrutsAttribute, sanitizeConfig } from '../src/config/parse';
import { PRESETS, PRESET_IDS, getPreset } from '../src/config/presets';

describe('normalizeAngle', () => {
  it('maps to [0, 360)', () => {
    expect(normalizeAngle(-30)).toBe(330);
    expect(normalizeAngle(720)).toBe(0);
    expect(normalizeAngle(365)).toBe(5);
    const tiny = normalizeAngle(-1e-15);
    expect(tiny >= 0 && tiny < 360).toBe(true);
  });
});

describe('expandPairs', () => {
  it('expands the roman spec into 6 V-shaped vanes', () => {
    const s = expandPairs({ pairs: 3, splay: 16, separation: 0.2, rotation: 90, width: 0.025 });
    expect(s).toHaveLength(6);
    expect(s.map((v) => v.angle)).toEqual([98, 82, 218, 202, 338, 322]);
    expect(s.map((v) => v.offset)).toEqual([0.1, -0.1, 0.1, -0.1, 0.1, -0.1]);
    expect(s.every((v) => v.width === 0.025)).toBe(true);
  });

  it('normalises angles', () => {
    const s = expandPairs({ pairs: 1, splay: 20, separation: 0, rotation: 0, width: 0.02 });
    expect(s.map((v) => v.angle)).toEqual([10, 350]);
  });
});

describe('sanitizeConfig', () => {
  it('defaults obstruction and clamps ranges', () => {
    expect(sanitizeConfig({}).obstruction).toBe(0.33);
    expect(sanitizeConfig({ obstruction: NaN }).obstruction).toBe(0.33);
    expect(sanitizeConfig({ obstruction: 5 }).obstruction).toBe(LIMITS.obstruction.max);
    expect(sanitizeConfig({ obstruction: -1 }).obstruction).toBe(0);
    const c = sanitizeConfig({
      struts: [
        { angle: -90, width: 5, offset: -3 },
        { angle: 400, width: 0, offset: 3 },
      ],
    });
    expect(c.struts).toEqual([
      { angle: 270, width: LIMITS.width.max, offset: LIMITS.offset.min },
      { angle: 40, width: LIMITS.width.min, offset: LIMITS.offset.max },
    ]);
  });

  it('drops non-finite entries and caps at 12', () => {
    const bad = [
      { angle: NaN, width: 0.02, offset: 0 },
      { angle: 10, width: Infinity, offset: 0 },
      null,
      'x',
    ] as never[];
    expect(sanitizeConfig({ struts: bad }).struts).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => ({ angle: i, width: 0.02, offset: 0 }));
    expect(sanitizeConfig({ struts: many }).struts).toHaveLength(12);
  });
});

describe('parseStrutsAttribute', () => {
  it('accepts an array', () => {
    expect(parseStrutsAttribute('[{"angle": 45}]')).toEqual({ struts: [{ angle: 45, width: 0.02, offset: 0 }] });
  });

  it('accepts an object with obstruction', () => {
    const r = parseStrutsAttribute('{"obstruction": 0.4, "struts": [{"angle": 0, "width": 0.03, "offset": 0.1}]}');
    expect(r).toEqual({ obstruction: 0.4, struts: [{ angle: 0, width: 0.03, offset: 0.1 }] });
  });

  it('throws readable errors', () => {
    expect(() => parseStrutsAttribute('[{angle: 1}')).toThrow(/not valid JSON/);
    expect(() => parseStrutsAttribute('42')).toThrow(/must be an array/);
    expect(() => parseStrutsAttribute('{"foo": 1}')).toThrow(/"struts" array/);
    expect(() => parseStrutsAttribute('[{"width": 0.1}]')).toThrow(/struts\[0\]\.angle/);
    expect(() => parseStrutsAttribute('[1]')).toThrow(/struts\[0\] must be an object/);
    expect(() => parseStrutsAttribute('{"obstruction": "big", "struts": []}')).toThrow(/obstruction/);
  });
});

describe('presets', () => {
  it('are complete and in display order', () => {
    expect(PRESET_IDS).toEqual(['hubble', 'tri', 'roman', 'none']);
    for (const id of PRESET_IDS) expect(getPreset(id)?.id).toBe(id);
    expect(getPreset('toString')).toBeUndefined();
    expect(getPreset('nope')).toBeUndefined();
  });

  it('roman is flagged approximate and says so', () => {
    const r = PRESETS.roman;
    expect(r.approximate).toBe(true);
    expect(r.description).toMatch(/not taken from Roman's published pupil/);
    expect(r.description).toMatch(/approximation/);
    expect(r.config.struts).toEqual(expandPairs(r.pairs!));
  });
});
