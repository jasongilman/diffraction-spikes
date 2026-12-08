import { describe, expect, it } from 'vitest';
import type { PsfOptions, PsfResult, Strut, TelescopeConfig } from '../src/config/types';
import { DEFAULT_PSF_OPTIONS, computePsf } from '../src/physics/psf';
import { PRESETS } from '../src/config/presets';
import { spikeAngles } from '../src/physics/spikes';

/**
 * End-to-end check of the raster/FFT orientation convention: a vane at angle
 * θ must put its spike at θ + 90° and θ + 270° in the displayed PSF
 * (row 0 = top, angles CCW from +x).
 */

const OPTS: PsfOptions = { pupilSize: 128, pad: 4, cropSize: 256, supersample: 4 };
const OBSTRUCTION = 0.3;
const BIN_DEG = 2;
const NBINS = 360 / BIN_DEG;

const vane = (angle: number): Strut => ({ angle, width: 0.04, offset: 0 });

/** Energy of |PSF_struts − PSF_open| binned by azimuth in an annulus outside the core. */
function azimuthProfile(struts: Strut[]): number[] {
  const withStruts = computePsf({ obstruction: OBSTRUCTION, struts }, OPTS);
  const open = computePsf({ obstruction: OBSTRUCTION, struts: [] }, OPTS);
  const { size, pixelScale, data } = withStruts;
  const c = size / 2;
  const rMin = 6 / pixelScale; // 6 λ/D, in pixels
  const rMax = 30 / pixelScale; // 30 λ/D (crop half-width is 32 λ/D)
  const bins = new Array<number>(NBINS).fill(0);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const dx = col - c;
      const dy = c - row; // y up
      const r = Math.hypot(dx, dy);
      if (r < rMin || r > rMax) continue;
      const az = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const i = data[row * size + col] - open.data[row * size + col];
      bins[Math.floor(az / BIN_DEG) % NBINS] += Math.abs(i);
    }
  }
  return bins;
}

const binCentre = (i: number) => (i + 0.5) * BIN_DEG;
const angDist = (a: number, b: number) => {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return Math.min(d, 360 - d);
};
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** Bin indices sorted by descending energy. */
const ranked = (bins: number[]) => bins.map((_, i) => i).sort((a, b) => bins[b] - bins[a]);
/** Strongest bin per local peak: drop bins within 4° of a stronger one. */
function peaks(bins: number[], count: number): number[] {
  const out: number[] = [];
  for (const i of ranked(bins)) {
    if (out.every((j) => angDist(binCentre(i), binCentre(j)) > 4)) out.push(i);
    if (out.length === count) break;
  }
  return out;
}

describe('single strut PSF orientation', () => {
  it.each([0, 30, 73, 135])('vane at %i° gives spikes at θ+90° and θ+270°', (theta) => {
    const bins = azimuthProfile([vane(theta)]);
    const targets = [theta + 90, theta + 270];
    const top = peaks(bins, 2);
    for (const i of top) {
      expect(Math.min(...targets.map((t) => angDist(binCentre(i), t)))).toBeLessThanOrEqual(2);
    }
    // Both spikes are found, not one of them twice.
    expect(angDist(binCentre(top[0]), binCentre(top[1]))).toBeGreaterThan(170);
    const peak = bins[top[0]];
    expect(peak / median(bins)).toBeGreaterThan(5);
    // No spike along the vane itself.
    for (const t of [theta, theta + 180]) {
      const near = bins.filter((_, i) => angDist(binCentre(i), t) <= 3);
      expect(Math.max(...near)).toBeLessThan(0.2 * peak);
    }
  });

  it('a cross of vanes at 0° and 90° peaks at 0/90/180/270', () => {
    const bins = azimuthProfile([vane(0), vane(90)]);
    const top = peaks(bins, 4);
    const found = top.map(binCentre).sort((a, b) => a - b);
    const targets = [0, 90, 180, 270];
    for (const f of found) {
      expect(Math.min(...targets.map((t) => angDist(f, t)))).toBeLessThanOrEqual(2);
    }
    for (const t of targets) {
      expect(Math.min(...found.map((f) => angDist(f, t)))).toBeLessThanOrEqual(2);
    }
  });
  it('the measured Roman spider gives 12 spikes, each perpendicular to a tube', () => {
    // Offset bipods: six distinct tube directions. Spikes come in loose pairs
    // (smallest gap about 21°), which 2° bins resolve easily.
    const roman = PRESETS.roman.config;
    expect(roman.obstruction).toBe(OBSTRUCTION);
    const bins = azimuthProfile(roman.struts);
    const targets = spikeAngles(roman.struts);
    expect(targets).toHaveLength(12);
    const found = peaks(bins, 12).map(binCentre);
    for (const t of targets) {
      expect(Math.min(...found.map((f) => angDist(f, t)))).toBeLessThanOrEqual(2);
    }
    // The weakest of the 12 peaks still stands well clear of the background,
    // taken from bins at least 6° from every spike.
    const background = bins.filter((_, i) => targets.every((t) => angDist(binCentre(i), t) >= 6));
    expect(bins[peaks(bins, 12)[11]] / median(background)).toBeGreaterThan(3);
  });
});

describe('computePsf', () => {
  const argmax = (r: PsfResult) => {
    let best = 0;
    for (let i = 1; i < r.data.length; i++) if (r.data[i] > r.data[best]) best = i;
    return { row: Math.floor(best / r.size), col: best % r.size };
  };

  it('puts the optical axis at (size/2, size/2) and normalises the crop', () => {
    const cfg: TelescopeConfig = { obstruction: 0.33, struts: [vane(20), vane(200)] };
    for (const opts of [OPTS, { pupilSize: 64, pad: 2, cropSize: 64, supersample: 2 }]) {
      const r = computePsf(cfg, opts);
      expect(argmax(r)).toEqual({ row: r.size / 2, col: r.size / 2 });
      const s = r.data.reduce((a, b) => a + b, 0);
      expect(s).toBeCloseTo(1, 5);
      expect(r.peak).toBeCloseTo(r.data[(r.size / 2) * r.size + r.size / 2], 7);
      expect(r.pixelScale).toBe(1 / (opts.pad ?? 4));
      expect(r.enclosedFraction).toBeGreaterThan(0.8);
      expect(r.enclosedFraction).toBeLessThanOrEqual(1);
      expect(r.pupil.length).toBe((opts.pupilSize ?? 0) ** 2);
    }
  });

  it('is centrosymmetric (real pupil)', () => {
    const r = computePsf({ obstruction: 0.3, struts: [{ angle: 37, width: 0.05, offset: 0.2 }] }, OPTS);
    const n = r.size;
    let maxRel = 0;
    for (let row = 1; row < n; row++) {
      for (let col = 1; col < n; col++) {
        const a = r.data[row * n + col];
        const b = r.data[(n - row) * n + (n - col)];
        maxRel = Math.max(maxRel, Math.abs(a - b) / r.peak);
      }
    }
    expect(maxRel).toBeLessThan(1e-6);
  });

  it('full-field crop captures all energy', () => {
    const r = computePsf({ obstruction: 0.3, struts: [vane(10)] }, { pupilSize: 32, pad: 2, cropSize: 64, supersample: 2 });
    expect(r.size).toBe(64);
    expect(r.enclosedFraction).toBeCloseTo(1, 6);
  });

  it('runs the default options in reasonable time', () => {
    const t0 = performance.now();
    const r = computePsf({ obstruction: 0.33, struts: [0, 90, 180, 270].map(vane) });
    const ms = performance.now() - t0;
    console.log(`computePsf default options (${DEFAULT_PSF_OPTIONS.pupilSize}² pupil, ${DEFAULT_PSF_OPTIONS.pupilSize * DEFAULT_PSF_OPTIONS.pad}² FFT): ${ms.toFixed(0)} ms`);
    expect(r.size).toBe(512);
    expect(ms).toBeLessThan(5000);
  });
});
