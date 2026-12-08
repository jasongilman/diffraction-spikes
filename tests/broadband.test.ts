import { describe, expect, it } from 'vitest';
import type { PsfOptions, PsfResult } from '../src/config/types';
import { PRESETS } from '../src/config/presets';
import { bandWavelengths, computePsf } from '../src/physics/psf';
import { LIGHTS } from '../src/config/light';

/** The page's PSF sampling: ±64 λ/D at 0.5 λ/D per pixel, from a ±128 λ/D field. */
const PAGE: PsfOptions = { pupilSize: 256, pad: 2, cropSize: 256 };
const roman = PRESETS.roman.config;

/**
 * Mean intensity along a spike at azimuth `az` (deg CCW from +x), over ±1 λ/D
 * along it and ±1 pixel across it, at radius r (λ/D).
 */
function along(psf: PsfResult, az: number, r: number): number {
  const { size, data, pixelScale } = psf;
  const c = size / 2;
  const th = (az * Math.PI) / 180;
  let s = 0;
  let k = 0;
  for (let t = -1; t <= 1; t += 0.25) {
    for (let a = -1; a <= 1; a += 0.5) {
      const rr = (r + t) / pixelScale;
      const x = Math.round(c + rr * Math.cos(th) - a * Math.sin(th));
      const y = Math.round(c - rr * Math.sin(th) - a * Math.cos(th));
      s += data[y * size + x];
      k++;
    }
  }
  return s / k;
}

const sum = (d: Float32Array) => d.reduce((a, v) => a + v, 0);

describe('bandWavelengths', () => {
  it('is [1] for a single wavelength', () => {
    expect(bandWavelengths(0, 15)).toEqual([1]);
  });
  it('samples the band evenly and averages to 1', () => {
    const qs = bandWavelengths(0.25, 15);
    expect(qs).toHaveLength(15);
    expect(qs.reduce((a, q) => a + q, 0) / 15).toBeCloseTo(1, 12);
    expect(Math.min(...qs)).toBeCloseTo(1 - 0.125 + 0.25 / 30, 12);
    expect(Math.max(...qs)).toBeCloseTo(1 + 0.125 - 0.25 / 30, 12);
  });
});

describe('single wavelength', () => {
  // Values recorded from computePsf before broadband light was added.
  const BEFORE = {
    roman: { peak: 0.1626083622403296, enc: 0.996732255449473, px: [0.16260835528373718, 0.00011644334153970703, 3.4058999176522775e-7, 1.0079806145313341e-7] },
    hubble: { peak: 0.17324795561481857, enc: 0.9975326455333262, px: [0.17324794828891754, 0.00009154009603662416, 2.3071982013789238e-7, 6.00132210593074e-8] },
    jwst: { peak: 0.15002613261618994, enc: 0.99671234988334, px: [0.1500261276960373, 0.000011402047675801441, 1.7179782929588328e-8, 3.406686044371554e-9] },
  };
  it.each(Object.keys(BEFORE) as (keyof typeof BEFORE)[])('%s is unchanged', (id) => {
    const r = computePsf(PRESETS[id].config, PAGE);
    const c = 128;
    const px = [[c, c], [c - 10, c + 3], [c + 60, c - 7], [20, 200]].map(([row, col]) => r.data[row * 256 + col]);
    expect(r.peak).toBe(BEFORE[id].peak);
    expect(r.enclosedFraction).toBe(BEFORE[id].enc);
    expect(px).toEqual(BEFORE[id].px);
  });
  it('bandwidth 0 is identical to no bandwidth', () => {
    const a = computePsf(roman, PAGE);
    const b = computePsf(roman, { ...PAGE, bandwidth: 0, bandSamples: 7 });
    expect(b.data).toEqual(a.data);
  });
});

describe('broadband Roman spike', () => {
  // The spike of the tube at 43.3°. Its two edges, 0.064 R = 0.032 D apart,
  // interfere: at one wavelength the spike nearly vanishes at D/w ≈ 31 λ/D
  // and 62 λ/D. Gap positions scale with λ, so a band fills them in.
  const az = 43.3 + 90;
  const profile = (bandwidth: number) => {
    const psf = computePsf(roman, { ...PAGE, bandwidth });
    return [24, 31, 48, 62].map((r) => along(psf, az, r));
  };
  const mono = profile(0);
  const filter = profile(LIGHTS.filter.bandwidth);
  const wide = profile(LIGHTS.wide.bandwidth);

  it('one wavelength has deep gaps at 31 and 62 λ/D', () => {
    expect(mono[1] / mono[0]).toBeLessThan(0.08);
    expect(mono[3] / mono[2]).toBeLessThan(0.05);
  });
  it('a 25% band partly fills the 31 λ/D gap', () => {
    expect(filter[1] / filter[0]).toBeGreaterThan(1.5 * (mono[1] / mono[0]));
    expect(filter[1] / filter[0]).toBeLessThan(0.2);
    expect(filter[3]).toBeGreaterThan(3 * mono[3]);
  });
  it('a 73% band leaves no gap: brightness falls smoothly', () => {
    expect(wide[1] / wide[0]).toBeGreaterThan(0.3);
    expect(wide[0]).toBeGreaterThan(wide[1]);
    expect(wide[1]).toBeGreaterThan(wide[2]);
    expect(wide[2]).toBeGreaterThan(wide[3]);
  });
  it('the band keeps the brightness near 24 λ/D (between the gaps)', () => {
    expect(filter[0] / mono[0]).toBeGreaterThan(0.9);
    expect(wide[0] / mono[0]).toBeGreaterThan(0.85);
  });
});

describe('broadband energy', () => {
  it.each([0.25, 0.73, 1.5])('bandwidth %f: sums to 1, keeps the enclosed energy', (bandwidth) => {
    const mono = computePsf(roman, PAGE);
    const r = computePsf(roman, { ...PAGE, bandwidth });
    expect(r.size).toBe(256);
    expect(r.pixelScale).toBe(0.5);
    expect(sum(r.data)).toBeCloseTo(1, 5);
    expect(r.peak).toBeCloseTo(Math.max(...r.data), 7);
    // Each wavelength's energy is kept by the resampling, so only light
    // falling outside ±64 λ/D is missing; it stays within 0.5% of one λ's.
    expect(r.enclosedFraction).toBeLessThanOrEqual(1);
    expect(Math.abs(r.enclosedFraction - mono.enclosedFraction)).toBeLessThan(0.005);
  });
  it('the optical axis stays at the centre pixel', () => {
    const r = computePsf(roman, { ...PAGE, bandwidth: 0.73 });
    const i = r.data.indexOf(Math.max(...r.data));
    expect([Math.floor(i / 256), i % 256]).toEqual([128, 128]);
  });
  it('a band keeps the image point-symmetric', () => {
    const r = computePsf(roman, { ...PAGE, bandwidth: 0.25 });
    let worst = 0;
    for (let y = 1; y < 256; y++) {
      for (let x = 1; x < 256; x++) {
        const a = r.data[y * 256 + x];
        const b = r.data[(256 - y) * 256 + (256 - x)];
        worst = Math.max(worst, Math.abs(a - b));
      }
    }
    expect(worst / r.peak).toBeLessThan(1e-5);
  });
});
