import { describe, expect, it } from 'vitest';
import type { ApertureId, PsfOptions, TelescopeConfig } from '../src/config/types';
import { PRESETS } from '../src/config/presets';
import { parseStrutsAttribute, sanitizeConfig } from '../src/config/parse';
import {
  APERTURE_IDS,
  apertureArea,
  apertureEdgeDirections,
  apertureOutlines,
  apertureSampler,
  segmentLattice,
} from '../src/physics/aperture';
import { computePsf } from '../src/physics/psf';
import { pupilTransmissionAt, rasterizePupil } from '../src/physics/pupil';
import { expectedSpikeCount, spikeAngles, spikeDirections } from '../src/physics/spikes';

const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
const rasterArea = (m: Float32Array, n: number) => sum(m) * (2 / n) ** 2;
const radial = (angles: number[], width = 0.02) => angles.map((angle) => ({ angle, width, offset: 0 }));
const bare = (aperture: ApertureId): TelescopeConfig => ({ aperture, obstruction: 0, struts: [] });

describe('aperture shapes', () => {
  it('every outline just fits in the unit disc', () => {
    for (const id of APERTURE_IDS) {
      const outlines = apertureOutlines(id);
      if (id === 'circle') {
        expect(outlines).toEqual([]);
        continue;
      }
      const far = Math.max(...outlines.flat().map(([x, y]) => Math.hypot(x, y)));
      expect(far).toBeCloseTo(1, 9);
    }
  });

  it('segment counts: JWST 18, Keck 36', () => {
    expect(apertureOutlines('jwst')).toHaveLength(18);
    expect(apertureOutlines('keck')).toHaveLength(36);
  });

  it('JWST segments have flat tops: the topmost points form a horizontal edge', () => {
    const pts = apertureOutlines('jwst').flat();
    const top = Math.max(...pts.map(([, y]) => y));
    const onTop = pts.filter(([, y]) => Math.abs(y - top) < 1e-9);
    expect(onTop.length).toBeGreaterThanOrEqual(2);
    // Segment flat-to-flat 1.32 m + 7 mm gap, scaled to the circumscribed radius.
    const L = segmentLattice({ kind: 'segmented', rings: 2, flatToFlat: 1.32, gap: 0.007, vertexAngle: 0 });
    expect(L.gap / L.flatToFlat).toBeCloseTo(0.007 / 1.32, 12);
    // About 3.3 m circumscribed radius (STPSF: 3.3017 m; nominal 1.32 m segments give 3.336 m).
    expect(1.32 / L.flatToFlat).toBeGreaterThan(3.29);
    expect(1.32 / L.flatToFlat).toBeLessThan(3.35);
  });

  it('edge directions', () => {
    expect(apertureEdgeDirections('circle')).toEqual([]);
    expect(apertureEdgeDirections('square')).toEqual([0, 90]);
    for (const id of ['hexagon', 'jwst', 'keck'] as const) {
      const d = apertureEdgeDirections(id);
      expect(d).toHaveLength(3);
      [0, 60, 120].forEach((v, i) => expect(d[i]).toBeCloseTo(v, 9));
    }
  });

  it('point tests: centre hole, gaps and outer edges', () => {
    const jw = apertureSampler('jwst');
    expect(jw.contains(0, 0)).toBe(false); // missing central segment
    const L = segmentLattice({ kind: 'segmented', rings: 2, flatToFlat: 1.32, gap: 0.007, vertexAngle: 0 });
    // The edge of the central hole: segment A1's glass starts g/2 above y = pitch/2.
    expect(jw.contains(0, L.pitch / 2 + L.gap / 4)).toBe(false);
    expect(jw.contains(0, L.pitch / 2 + L.gap)).toBe(true);
    // The gap between A1 and the B segment above it, centred on y = 1.5·pitch.
    expect(jw.contains(0, 1.5 * L.pitch)).toBe(false);
    expect(jw.contains(0, 1.5 * L.pitch + L.gap / 4)).toBe(false);
    expect(jw.contains(0, 1.5 * L.pitch - L.gap)).toBe(true);
    expect(jw.contains(0, 1.5 * L.pitch + L.gap)).toBe(true);
    expect(jw.contains(0, 0.99)).toBe(true); // the array's flat top is at about 0.993
    expect(jw.contains(0, 0.995)).toBe(false);
    const sq = apertureSampler('square');
    expect(sq.contains(0.7, 0.7)).toBe(true);
    expect(sq.contains(0.72, 0)).toBe(false);
    expect(pupilTransmissionAt({ ...bare('square'), obstruction: 0.1 }, 0.72, 0)).toBe(0);
    expect(pupilTransmissionAt({ ...bare('square'), obstruction: 0.1 }, 0.6, 0.6)).toBe(1);
  });

  it('gap coverage integrates to the gap width across a gap', () => {
    const jw = apertureSampler('jwst');
    const L = segmentLattice({ kind: 'segmented', rings: 2, flatToFlat: 1.32, gap: 0.007, vertexAngle: 0 });
    // Walk up the y axis across the gap between A1 and A... (ring 1 to ring 2): sample boxes larger than the gap.
    const y0 = 1.5 * L.pitch; // gap between the segment above the centre and the one above it
    for (const size of [0.004, 0.0078, 0.02]) {
      let blocked = 0;
      const steps = 2000;
      const span = 0.1;
      const dy = span / steps;
      for (let k = 0; k < steps; k++) {
        const y = y0 - span / 2 + (k + 0.5) * dy;
        blocked += (1 - jw.coverage(0.013, y, size)) * dy;
      }
      expect(blocked / L.gap).toBeGreaterThan(0.97);
      expect(blocked / L.gap).toBeLessThan(1.03);
    }
  });

  it('segmented rims are filtered from both sides: no inward bias even on a coarse grid', () => {
    for (const id of ['jwst', 'keck'] as const) {
      const n = 64;
      const area = rasterArea(rasterizePupil(bare(id), n, 4), n);
      expect(Math.abs(area / apertureArea(id) - 1)).toBeLessThan(0.0007);
    }
  });

  it('rasterized areas match the analytic mirror areas', () => {
    const n = 256;
    for (const id of APERTURE_IDS) {
      const area = rasterArea(rasterizePupil(bare(id), n, 4), n);
      expect(Math.abs(area / apertureArea(id) - 1)).toBeLessThan(0.004);
    }
    expect(apertureArea('square')).toBeCloseTo(2, 12);
    expect(apertureArea('hexagon')).toBeCloseTo((3 * Math.sqrt(3)) / 2, 12);
  });

  it('segmented rasterization is fast enough', () => {
    const t0 = performance.now();
    rasterizePupil(PRESETS.keck.config, 256, 4);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe('spike counts with mirror shapes', () => {
  it('bare mirrors', () => {
    expect(expectedSpikeCount(bare('circle'))).toBe(0);
    expect(expectedSpikeCount(bare('square'))).toBe(4);
    expect(expectedSpikeCount(bare('hexagon'))).toBe(6);
    expect(expectedSpikeCount(bare('jwst'))).toBe(6);
    expect(expectedSpikeCount(bare('keck'))).toBe(6);
  });

  it('struts along the mirror edges add nothing; others add their own', () => {
    const sq = (angles: number[]) => ({ aperture: 'square' as const, obstruction: 0.2, struts: radial(angles) });
    expect(expectedSpikeCount(sq([0, 90, 180, 270]))).toBe(4);
    expect(expectedSpikeCount(sq([45, 135, 225, 315]))).toBe(8);
    expect(expectedSpikeCount(sq([0, 45]))).toBe(6);
    const d = spikeDirections(sq([0, 45]));
    expect(d.map((x) => [x.angle, x.mirror, x.struts])).toEqual([
      [0, true, [0]],
      [45, false, [1]],
      [90, true, []],
    ]);
  });

  it('presets: JWST 8, Keck 6', () => {
    expect(expectedSpikeCount(PRESETS.jwst.config)).toBe(8);
    expect(expectedSpikeCount(PRESETS.keck.config)).toBe(6);
    // JWST: vertical and ±30° from horizontal (hexagons), plus horizontal (vertical strut).
    expect(spikeAngles(PRESETS.jwst.config).map((a) => Math.round(a))).toEqual([0, 30, 90, 150, 180, 210, 270, 330]);
  });

  it('a strut outside a hexagon mirror is still counted where it crosses the mirror', () => {
    expect(expectedSpikeCount({ aperture: 'hexagon', obstruction: 0.3, struts: radial([45]) })).toBe(8);
  });
});

describe('config with aperture', () => {
  it('sanitize keeps known shapes and drops circle and unknown ones', () => {
    expect(sanitizeConfig({ aperture: 'jwst', struts: [] }).aperture).toBe('jwst');
    expect('aperture' in sanitizeConfig({ aperture: 'circle', struts: [] })).toBe(false);
    expect('aperture' in sanitizeConfig({ aperture: 'nope' as ApertureId, struts: [] })).toBe(false);
  });

  it('parses an aperture from the struts attribute', () => {
    expect(parseStrutsAttribute('{"aperture":"square","struts":[]}').aperture).toBe('square');
    expect(() => parseStrutsAttribute('{"aperture":"triangle","struts":[]}')).toThrow(/aperture/);
  });
});

describe('PSF of mirror shapes', () => {
  const OPTS: PsfOptions = { pupilSize: 128, pad: 4, cropSize: 256, supersample: 4 };
  const BIN = 2;
  const NB = 360 / BIN;

  /** PSF energy binned by azimuth between 12 and 30 λ/D. */
  function azimuth(config: TelescopeConfig, opts = OPTS): number[] {
    const { size, pixelScale, data } = computePsf(config, opts);
    const c = size / 2;
    const bins = new Array<number>(NB).fill(0);
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const dx = col - c;
        const dy = c - row;
        const r = Math.hypot(dx, dy) * pixelScale;
        if (r < 12 || r > 30) continue;
        const az = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
        bins[Math.floor(az / BIN) % NB] += data[row * size + col];
      }
    }
    return bins;
  }
  const at = (bins: number[], deg: number) => bins[Math.floor((((deg % 360) + 360) % 360) / BIN) % NB];
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

  it('a bare square makes spikes perpendicular to its edges and none along its diagonals', () => {
    const b = azimuth(bare('square'));
    const m = median(b);
    for (const a of [0, 90, 180, 270]) expect(at(b, a + 0.5) / m).toBeGreaterThan(5);
    for (const a of [45, 135, 225, 315]) expect(at(b, a + 0.5) / m).toBeLessThan(2);
  });

  it('JWST: six spikes from the hexagons plus a horizontal pair from the vertical strut', () => {
    // Pupil 256 and ×2 padding, as on the page. The segment pattern puts broad
    // lobes around the spikes, so a spike is judged as a sharp ridge: its
    // strongest bin within ±2° against the bins 6–10° to either side.
    const opts = { pupilSize: 256, pad: 2, cropSize: 256 };
    const ridge = (b: number[], deg: number) => {
      const peak = Math.max(...[-2, 0, 2].map((d) => at(b, deg + d + 0.5)));
      const side = [-10, -8, -6, 6, 8, 10].map((d) => at(b, deg + d + 0.5));
      return peak / (side.reduce((s, v) => s + v, 0) / side.length);
    };
    const b = azimuth(PRESETS.jwst.config, opts);
    for (const a of [0, 30, 90, 150, 180, 210, 270, 330]) expect(ridge(b, a)).toBeGreaterThan(1.8);
    // Without the struts the horizontal pair is gone and the other six stay:
    // far more light near the hexagons' spike directions than between them.
    const bare = azimuth({ ...PRESETS.jwst.config, struts: [] }, opts);
    const near = (deg: number) => [-2, 0, 2].reduce((s, d) => s + at(bare, deg + d + 0.5), 0);
    for (const a of [30, 90, 150, 210, 270, 330]) {
      expect(near(a)).toBeGreaterThan(4 * near(a + 30));
      expect(near(a)).toBeGreaterThan(4 * near(a - 30));
    }
  });

});
