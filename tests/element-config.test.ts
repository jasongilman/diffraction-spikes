import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PHOTON_RATE,
  PHOTON_RATE_LIMITS,
  parseBoolAttr,
  parsePhotonRate,
  parseStretch,
  parseTheme,
  parseViews,
  resolveGeometry,
} from '../src/element/resolveConfig';
import { PRESETS } from '../src/config/presets';
import { expectedSpikeCount } from '../src/physics/spikes';

const attrs = (a: Record<string, string>) => (name: string) => (name in a ? a[name] : null);

describe('resolveGeometry precedence', () => {
  it('defaults to the hubble preset', () => {
    const r = resolveGeometry(attrs({}));
    expect(r.source).toBe('preset');
    expect(r.presetId).toBe('hubble');
    expect(r.config).toEqual(PRESETS.hubble.config);
    expect(r.mode).toBe('struts');
    expect(r.errors).toEqual([]);
  });

  it('uses the named preset; roman is pairs mode, approximate, 12 spikes', () => {
    const r = resolveGeometry(attrs({ preset: 'roman' }));
    expect(r.presetId).toBe('roman');
    expect(r.mode).toBe('pairs');
    expect(r.approximate).toBe(true);
    expect(r.pairs).toEqual(PRESETS.roman.pairs);
    expect(r.config).toEqual(PRESETS.roman.config);
    expect(expectedSpikeCount(r.config.struts)).toBe(12);
  });

  it('reports unknown presets and falls back to hubble', () => {
    const r = resolveGeometry(attrs({ preset: 'jwst' }));
    expect(r.presetId).toBe('hubble');
    expect(r.errors[0]).toMatch(/jwst/);
  });

  it('pairs attributes beat the preset', () => {
    const r = resolveGeometry(attrs({ preset: 'tri', pairs: '2', splay: '20' }));
    expect(r.source).toBe('pairs');
    expect(r.mode).toBe('pairs');
    expect(r.presetId).toBeNull();
    expect(r.config.struts).toHaveLength(4);
    expect(r.config.struts.map((s) => s.angle)).toEqual([100, 80, 280, 260]);
    expect(r.config.obstruction).toBe(PRESETS.tri.config.obstruction);
  });

  it('a single pair attribute is enough to select pairs mode, and values are clamped', () => {
    const r = resolveGeometry(attrs({ 'pair-rotation': '0', pairs: '40', 'pair-separation': '5' }));
    expect(r.source).toBe('pairs');
    expect(r.pairs.pairs).toBe(6);
    expect(r.pairs.separation).toBe(0.9);
    expect(r.config.struts).toHaveLength(12);
  });

  it('struts JSON beats pairs attributes and preset', () => {
    const r = resolveGeometry(
      attrs({ preset: 'roman', pairs: '3', struts: '[{"angle": 45}, {"angle": 135, "width": 0.05}]' }),
    );
    expect(r.source).toBe('struts');
    expect(r.mode).toBe('struts');
    expect(r.approximate).toBe(false);
    expect(r.config.struts).toEqual([
      { angle: 45, width: 0.02, offset: 0 },
      { angle: 135, width: 0.05, offset: 0 },
    ]);
    expect(r.config.obstruction).toBe(PRESETS.roman.config.obstruction);
  });

  it('struts JSON object form carries its own obstruction', () => {
    const r = resolveGeometry(attrs({ struts: '{"obstruction": 0.5, "struts": [{"angle": 10}]}' }));
    expect(r.config.obstruction).toBe(0.5);
    expect(r.config.struts).toHaveLength(1);
  });

  it('invalid struts JSON is reported and the next source is used', () => {
    const r = resolveGeometry(attrs({ preset: 'tri', struts: '[{"angle": "north"}]' }));
    expect(r.source).toBe('preset');
    expect(r.presetId).toBe('tri');
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/angle/);
    const bad = resolveGeometry(attrs({ struts: '{not json' }));
    expect(bad.errors[0]).toMatch(/JSON/);
  });

  it('obstruction attribute overrides every source and is clamped', () => {
    expect(resolveGeometry(attrs({ obstruction: '0.1' })).config.obstruction).toBe(0.1);
    expect(resolveGeometry(attrs({ obstruction: '0.1', pairs: '2' })).config.obstruction).toBe(0.1);
    expect(
      resolveGeometry(attrs({ obstruction: '0.1', struts: '{"obstruction": 0.5, "struts": []}' })).config.obstruction,
    ).toBe(0.1);
    expect(resolveGeometry(attrs({ obstruction: '3' })).config.obstruction).toBe(0.9);
    const r = resolveGeometry(attrs({ obstruction: '0.2' }));
    expect(r.presetId).toBeNull(); // customised preset
  });

  it('strut-width applies to presets and pairs but not to struts JSON', () => {
    expect(resolveGeometry(attrs({ 'strut-width': '0.05' })).config.struts.every((s) => s.width === 0.05)).toBe(true);
    expect(
      resolveGeometry(attrs({ 'strut-width': '0.05', pairs: '2' })).config.struts.every((s) => s.width === 0.05),
    ).toBe(true);
    expect(
      resolveGeometry(attrs({ 'strut-width': '0.05', struts: '[{"angle": 0, "width": 0.01}]' })).config.struts[0].width,
    ).toBe(0.01);
  });

  it('non-numeric numbers are reported and ignored', () => {
    const r = resolveGeometry(attrs({ obstruction: 'big', pairs: 'many' }));
    expect(r.errors).toHaveLength(2);
    expect(r.source).toBe('preset');
    expect(r.config).toEqual(PRESETS.hubble.config);
  });

  it('none preset gives 0 spikes', () => {
    const r = resolveGeometry(attrs({ preset: 'none' }));
    expect(r.config.struts).toEqual([]);
    expect(expectedSpikeCount(r.config.struts)).toBe(0);
  });
});

describe('option attributes', () => {
  it('parseBoolAttr', () => {
    expect(parseBoolAttr(null)).toBe(true);
    expect(parseBoolAttr('')).toBe(true);
    expect(parseBoolAttr('false')).toBe(false);
    expect(parseBoolAttr('FALSE')).toBe(false);
    expect(parseBoolAttr('0')).toBe(false);
    expect(parseBoolAttr('true')).toBe(true);
  });
  it('parseViews / parseStretch / parseTheme', () => {
    expect(parseViews(null)).toBe('both');
    expect(parseViews('3d')).toBe('3d');
    expect(parseViews('sensor')).toBe('sensor');
    expect(parseViews('nonsense')).toBe('both');
    expect(parseStretch('log')).toBe('log');
    expect(parseStretch('linear')).toBe('asinh');
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme(null)).toBe('auto');
  });
  it('parsePhotonRate', () => {
    expect(parsePhotonRate(null)).toBe(DEFAULT_PHOTON_RATE);
    expect(parsePhotonRate('5000')).toBe(5000);
    expect(parsePhotonRate('abc')).toBe(DEFAULT_PHOTON_RATE);
    expect(parsePhotonRate('1')).toBe(PHOTON_RATE_LIMITS.min);
    expect(parsePhotonRate('1e12')).toBe(PHOTON_RATE_LIMITS.max);
  });
});
