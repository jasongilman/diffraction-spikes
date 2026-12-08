import { describe, expect, it } from 'vitest';
import { LIMITS, expandPairs, normalizeAngle, parseStrutsAttribute, sanitizeConfig } from '../src/config/parse';
import { PRESETS, PRESET_IDS, getPreset } from '../src/config/presets';

describe('normalizeAngle', () => {
  it('maps to [0, 360)', () => {
    expect(normalizeAngle(-30)).toBe(330);
    expect(normalizeAngle(720)).toBe(0);
    expect(normalizeAngle(365)).toBe(5);
    expect(normalizeAngle(43.3)).toBe(43.3);
    expect(normalizeAngle(403.3 - 360)).toBe(403.3 - 360);
    expect(Object.is(normalizeAngle(-0), 0)).toBe(true);
    const tiny = normalizeAngle(-1e-15);
    expect(tiny >= 0 && tiny < 360).toBe(true);
  });
});

describe('expandPairs', () => {
  it('expands a 3-pair spec into 6 V-shaped vanes', () => {
    const s = expandPairs({ pairs: 3, splay: 16, separation: 0.2, rotation: 90, width: 0.025 });
    expect(s).toHaveLength(6);
    expect(s.map((v) => v.angle)).toEqual([98, 82, 218, 202, 338, 322]);
    expect(s.map((v) => v.offset)).toEqual([0.1, -0.1, 0.1, -0.1, 0.1, -0.1]);
    expect(s.every((v) => v.width === 0.025)).toBe(true);
  });

  it('negative separation makes each V cross out along its spoke', () => {
    const [a, b] = expandPairs({ pairs: 1, splay: 90, separation: -0.36, rotation: 90, width: 0.05 });
    expect(a.angle).toBe(135);
    expect(b.angle).toBe(45);
    // Both lines pass through the point on the spoke at |sep/2| / sin(splay/2).
    const r = 0.18 / Math.sin(Math.PI / 4);
    for (const s of [a, b]) {
      const t = (s.angle * Math.PI) / 180;
      const n = { x: -Math.sin(t), y: Math.cos(t) };
      expect(0 * n.x + r * n.y).toBeCloseTo(s.offset, 10);
    }
    expect(sanitizeConfig({ struts: [a] }).struts[0].offset).toBeCloseTo(-0.18, 10);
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
    expect(PRESET_IDS).toEqual(['hubble', 'tri', 'roman', 'jwst', 'keck', 'none']);
    for (const id of PRESET_IDS) expect(getPreset(id)?.id).toBe(id);
    expect(getPreset('toString')).toBeUndefined();
    expect(getPreset('nope')).toBeUndefined();
  });

  it('roman uses the measured bipod geometry and cites its sources', () => {
    const r = PRESETS.roman;
    expect(r.approximate).toBe(true);
    expect(r.pairs).toBeUndefined();
    expect(r.description).toMatch(/Riggs\/JPL 2020/);
    expect(r.description).toMatch(/STPSF/);
    expect(r.description).toMatch(/Krist et al\. 2023/);
    expect(r.config.obstruction).toBe(0.3);
    expect(r.config.struts).toHaveLength(6);
    for (const s of r.config.struts) {
      expect(s.width).toBe(0.064);
      expect(Math.abs(s.offset)).toBe(0.18);
    }
    expect(r.config.struts.map((s) => s.angle)).toEqual([136.7, 43.3, 257.5, 161.4, 18.6, 282.5]);
    // Measured spike gaps: loose pairs, 24.7/34.2/25.0/34.2/24.7/37.2°.
    const dirs = r.config.struts.map((s) => s.angle % 180).sort((a, b) => a - b);
    const gaps = dirs.map((d, i) => (i === dirs.length - 1 ? dirs[0] + 180 : dirs[i + 1]) - d);
    gaps.forEach((g, i) => expect(g).toBeCloseTo([24.7, 34.2, 25.0, 34.2, 24.7, 37.2][i], 1));
  });

  it('roman pairs match the measured projections (V point, emergence, rim spacing)', () => {
    const struts = PRESETS.roman.config.struts;
    // Point on vane s at distance t along it from the foot point.
    const at = (s: { angle: number; offset: number }, t: number) => {
      const a = (s.angle * Math.PI) / 180;
      return { x: -Math.sin(a) * s.offset + Math.cos(a) * t, y: Math.cos(a) * s.offset + Math.sin(a) * t };
    };
    const atRadius = (s: { angle: number; offset: number }, r: number) => at(s, Math.sqrt(r * r - s.offset * s.offset));
    for (let k = 0; k < 3; k++) {
      const [a, b] = [struts[2 * k], struts[2 * k + 1]];
      // 0.60 D (1.2 R) apart at the rim; 0.05-0.07 D (0.10-0.14 R) apart at r = 0.15 D (0.3 R).
      const gap = (r: number) => {
        const p = atRadius(a, r), q = atRadius(b, r);
        return Math.hypot(p.x - q.x, p.y - q.y);
      };
      expect(gap(1)).toBeCloseTo(1.2, 1);
      expect(gap(0.3)).toBeGreaterThan(0.1);
      expect(gap(0.3)).toBeLessThan(0.14);
    }
  });
});
