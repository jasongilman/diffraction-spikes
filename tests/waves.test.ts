import { describe, expect, it } from 'vitest';
import { COURANT, IncidentWave, PML_CELLS as P, discreteK, geometricShadow, incidentAt } from '../src/waves/scheme';
import { CpuTank } from '../src/waves/stepper';
import {
  BARRIER_DEPTH,
  blockedIntervals,
  buildPreset,
  defaultParams,
  fitParams,
  hitTest,
  openIntervals,
  rasterize,
  sameShapes,
  signedDistance,
  type Shape,
} from '../src/waves/shapes';
import { shadowReference } from '../src/waves/shadowReference';
import { centralBand, fresnel } from '../src/waves/readout';

// ---------------------------------------------------------------- helpers

/** Run a CPU tank until the wave has crossed it and settled, then average p² over whole periods at a column. */
function settledIntensity(W: number, H: number, lambdaCells: number, shapes: Shape[], col: number): Float64Array {
  const t = new CpuTank(W, H, lambdaCells);
  rasterize(shapes, { nx: t.nx, ny: t.ny, pml: P, height: H }, t.mask);
  const settle = Math.ceil((W + 2 * P + 1.5 * H + 4 * lambdaCells) / COURANT);
  for (let s = 0; s < settle; s++) t.step();
  const per = lambdaCells / COURANT;
  const n = Math.round(per * 4);
  const I = new Float64Array(H);
  for (let s = 0; s < n; s++) {
    t.step();
    for (let j = 0; j < H; j++) I[j] += t.total(P + col, P + j) ** 2;
  }
  for (let j = 0; j < H; j++) I[j] /= n * 0.5;
  return I;
}

const rmsRel = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let se = 0;
  let sr = 0;
  for (let k = 0; k < a.length; k++) {
    se += (a[k] - b[k]) ** 2;
    sr += b[k] ** 2;
  }
  return Math.sqrt(se / sr);
};

// ---------------------------------------------------------------- scheme

describe('scheme', () => {
  it('uses the discrete wavenumber, slightly above 2π/λ', () => {
    const k = discreteK(10);
    expect(k).toBeGreaterThan((2 * Math.PI) / 10);
    expect(k).toBeLessThan((2 * Math.PI) / 10 * 1.02);
  });

  it('ramps the incident wave in behind a front moving at c', () => {
    const w = new IncidentWave(10);
    const u = w.uniforms(50);
    expect(incidentAt(u, 60)).toBe(0); // ahead of the front
    let peak = 0;
    for (let x = 0; x < 20; x += 0.25) peak = Math.max(peak, Math.abs(incidentAt(u, x)));
    expect(peak).toBeGreaterThan(0.99);
  });

  it('fades the old wave out behind the new one on a change of wavelength', () => {
    const w = new IncidentWave(10);
    expect(w.setLambda(20, 100, 200)).toBe(true);
    expect(w.components).toHaveLength(2);
    expect(w.lambda).toBe(20);
    w.prune(1000, 200);
    expect(w.components).toHaveLength(1);
  });

  it('leaves an unobstructed plane wave exactly flat', () => {
    const I = settledIntensity(60, 40, 8, [], 50);
    for (const v of I) expect(Math.abs(v - 1)).toBeLessThan(1e-6);
  });
});

// ---------------------------------------------------------------- physics on the CPU reference

describe('ripple tank physics', () => {
  it('obstructions absorb: little reflection, and almost nothing through a barrier', () => {
    const W = 120;
    const H = 40;
    const lam = 10;
    // A barrier across the whole height, as deep as the presets' barrier on the coarsest grid (300 rows).
    const depth = BARRIER_DEPTH;
    const tank = new CpuTank(W, H, lam);
    const x = 40 / H;
    // Tall enough to reach through the absorbing layers (32 cells is 0.8 of this small tank's height).
    const shapes: Shape[] = [{ kind: 'rect', x, y: 0, w: (depth * 300) / H, h: 4, angle: 0 }];
    rasterize(shapes, { nx: tank.nx, ny: tank.ny, pml: P, height: H }, tank.mask);
    const settle = Math.ceil((W + 2 * P + 4 * lam) / COURANT);
    for (let s = 0; s < settle; s++) tank.step();
    let refl = 0;
    let trans = 0;
    const n = Math.round((lam / COURANT) * 2);
    for (let s = 0; s < n; s++) {
      tank.step();
      refl += tank.scattered(P + 15, P + H / 2) ** 2;
      trans += tank.total(P + 80, P + H / 2) ** 2;
    }
    // Amplitudes relative to the incident wave (mean square 1/2).
    expect(Math.sqrt((2 * refl) / n)).toBeLessThan(0.15);
    expect(Math.sqrt((2 * trans) / n)).toBeLessThan(0.05);
  }, 60000);

  it('the absorbing edges reflect little: a small tank matches a larger one', () => {
    const lam = 8;
    const H = 60;
    const slit: Shape[] = [
      { kind: 'rect', x: 30 / H, y: 0.35, w: 6 / H, h: 0.5, angle: 0 },
      { kind: 'rect', x: 30 / H, y: -0.35, w: 6 / H, h: 0.5, angle: 0 },
    ];
    const small = settledIntensity(110, H, lam, slit, 90);
    const large = settledIntensity(200, H, lam, slit, 90);
    expect(rmsRel(small, large)).toBeLessThan(0.05);
  }, 120000);

  it('a single slit settles to the shadow-only reference', () => {
    const lam = 8;
    const H = 80;
    const W = 150;
    // Barrier 6 cells deep with a 4λ slit.
    const shapes: Shape[] = [
      { kind: 'rect', x: 30 / H, y: (16 / H + 1.6) / 2, w: 6 / H, h: 1.6 - 16 / H, angle: 0 },
      { kind: 'rect', x: 30 / H, y: -(16 / H + 1.6) / 2, w: 6 / H, h: 1.6 - 16 / H, angle: 0 },
    ];
    const col = 140;
    const I = settledIntensity(W, H, lam, shapes, col);
    const ref = shadowReference(shapes, lam / H, (col + 0.5) / H, H);
    expect(rmsRel(I, ref)).toBeLessThan(0.15);
    // Both peak on the axis.
    const peak = (a: ArrayLike<number>) => Array.from(a).indexOf(Math.max(...Array.from(a)));
    expect(Math.abs(peak(I) - H / 2)).toBeLessThanOrEqual(3);
  }, 120000);
});

// ---------------------------------------------------------------- shapes

describe('shapes', () => {
  it('measures signed distance to circles and turned rectangles', () => {
    expect(signedDistance({ kind: 'circle', x: 0, y: 0, r: 1 }, 2, 0)).toBeCloseTo(1);
    expect(signedDistance({ kind: 'circle', x: 0, y: 0, r: 1 }, 0, 0)).toBeCloseTo(-1);
    const r: Shape = { kind: 'rect', x: 0, y: 0, w: 2, h: 0.2, angle: 90 };
    expect(signedDistance(r, 0, 0.9)).toBeLessThan(0);
    expect(signedDistance(r, 0.9, 0)).toBeGreaterThan(0);
    expect(hitTest([r], 0, 0.5)).toBe(0);
    expect(hitTest([r], 0.5, 0)).toBe(-1);
  });

  it('builds each preset as its sliders say', () => {
    const lam = 0.04;
    const p = defaultParams(lam);
    const open = (id: Parameters<typeof buildPreset>[0], q = p) =>
      openIntervals(buildPreset(id, q)).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
    expect(open('slit')).toHaveLength(1);
    expect(open('slit')[0][1] - open('slit')[0][0]).toBeCloseTo(p.gap);
    expect(open('double')).toHaveLength(2);
    const d = open('double');
    expect((d[1][0] + d[1][1]) / 2 - (d[0][0] + d[0][1]) / 2).toBeCloseTo(p.spacing);
    for (const q of [{ ...p, count: 7 }, { ...p, count: 10, gratingGap: 0.2, gratingSpacing: 0.4 }]) {
      const g = open('grating', q);
      expect(g).toHaveLength(q.count);
      expect(g[0][0]).toBeGreaterThan(-0.5);
      expect(g[g.length - 1][1]).toBeLessThan(0.5);
      const f = fitParams('grating', q);
      expect(g[1][0] - g[0][0]).toBeCloseTo(f.gratingSpacing);
    }
    expect(buildPreset('strut', p)).toEqual([{ kind: 'circle', x: expect.any(Number), y: 0, r: p.tube / 2 }]);
    expect(buildPreset('open', p)).toEqual([]);
    expect(blockedIntervals(buildPreset('edge', p))[0][1]).toBeCloseTo(0);
  });

  it('notices an edit', () => {
    const p = defaultParams(0.04);
    const a = buildPreset('slit', p);
    expect(sameShapes(a, buildPreset('slit', p))).toBe(true);
    expect(sameShapes(a, buildPreset('slit', { ...p, gap: p.gap * 1.1 }))).toBe(false);
  });

  it('rasterizes with antialiased edges', () => {
    const g = { nx: 40, ny: 40, pml: 0, height: 40 };
    const m = rasterize([{ kind: 'circle', x: 0.5, y: 0, r: 0.25 }], g);
    expect(m[20 * 40 + 20]).toBe(1);
    expect(m[0]).toBe(0);
    expect(Array.from(m).some((v) => v > 0 && v < 1)).toBe(true);
  });
});

// ---------------------------------------------------------------- shadow-only reference

describe('shadow-only reference', () => {
  const lam = 0.02;
  const slitShapes = (gaps: [number, number][]) => {
    const out: Shape[] = [];
    let y = -0.8;
    for (const [a, b] of gaps) {
      out.push({ kind: 'rect', x: 0.2, y: (y + a) / 2, w: 0.001, h: a - y, angle: 0 });
      y = b;
    }
    out.push({ kind: 'rect', x: 0.2, y: (y + 0.8) / 2, w: 0.001, h: 0.8 - y, angle: 0 });
    return out;
  };
  const minima = (I: Float64Array) => {
    const out: number[] = [];
    for (let k = 1; k < I.length - 1; k++) if (I[k] < I[k - 1] && I[k] <= I[k + 1]) out.push((k + 0.5) / I.length - 0.5);
    return out;
  };

  it('is 1 everywhere with nothing in the way', () => {
    for (const v of shadowReference([], lam, 1, 100)) expect(v).toBe(1);
  });

  it('puts a far-field single slit’s first dark fringe at sin θ = λ/a', () => {
    const a = 3 * lam;
    const L = 1.2;
    const I = shadowReference(slitShapes([[-a / 2, a / 2]]), lam, 0.2 + 0.0005 + L, 1000);
    const y1 = minima(I).filter((y) => y > 0.05)[0];
    const expected = L * Math.tan(Math.asin(lam / a));
    expect(Math.abs(y1 - expected) / expected).toBeLessThan(0.05);
  });

  it('spaces double-slit fringes at sin θ = λ/d', () => {
    const a = lam;
    const dsp = 10 * lam;
    const L = 1.3;
    const I = shadowReference(slitShapes([[-dsp / 2 - a / 2, -dsp / 2 + a / 2], [dsp / 2 - a / 2, dsp / 2 + a / 2]]), lam, 0.2 + 0.0005 + L, 2000);
    const m = minima(I).filter((y) => Math.abs(y) < 0.1);
    const spacing = (m[m.length - 1] - m[0]) / (m.length - 1);
    const expected = (L * lam) / dsp;
    expect(Math.abs(spacing - expected) / expected).toBeLessThan(0.05);
  });

  it('lights the middle of a circle’s shadow (the 2D Arago spot)', () => {
    const I = shadowReference([{ kind: 'circle', x: 0.3, y: 0, r: 0.05 }], lam, 1.4, 500);
    const mid = I[250];
    const nearby = Math.min(...Array.from(I.slice(235, 245)));
    expect(mid).toBeGreaterThan(nearby);
  });
});

// ---------------------------------------------------------------- readout

describe('readout', () => {
  it('finds the central band between its dark fringes', () => {
    const n = 201;
    const data = Array.from({ length: n }, (_, k) => {
      const x = (k - 100) / 20;
      return x === 0 ? 1 : (Math.sin(Math.PI * x) / (Math.PI * x)) ** 2;
    });
    const b = centralBand(data, 95);
    expect(b.peakRow).toBe(100);
    expect(b.leftRow).toBe(80);
    expect(b.rightRow).toBe(120);
  });

  it('gives the Fresnel number of the widest opening', () => {
    const lam = 0.04;
    const shapes = buildPreset('slit', { ...defaultParams(lam), gap: 4 * lam });
    const f = fresnel(shapes, lam, 20 * lam)!;
    expect(f.size).toBeCloseTo(4 * lam);
    expect(f.number).toBeCloseTo(16 / 20);
    expect(f.zone).toBe('between');
    expect(fresnel(buildPreset('edge', defaultParams(lam)), lam, 1)).toBeNull();
    expect(fresnel(buildPreset('strut', defaultParams(lam)), lam, 0.4)!.size).toBeCloseTo(4 * lam);
  });
});

describe('boundary diffraction wave', () => {
  it('the geometric shadow is the largest coverage met along each row from the left', () => {
    const mask = Float32Array.from([0, 0.5, 0, 1, 0, /* row 2 */ 0, 0, 0, 0, 0.3]);
    expect(Array.from(geometricShadow(mask, 5, 2))).toEqual([0, 0.5, 0.5, 1, 1, 0, 0, 0, 0, Math.fround(0.3)]);
  });

  it('is small away from the edge on both sides of the shadow line, where the total field is not', () => {
    const W = 200;
    const H = 100;
    const lam = 10;
    const tank = new CpuTank(W, H, lam);
    // A thin barrier filling the lower half (reaching through the absorbing layer); its edge is at row H/2.
    const shapes: Shape[] = [{ kind: 'rect', x: 40 / H, y: -0.5, w: 4 / H, h: 1, angle: 0 }];
    rasterize(shapes, { nx: tank.nx, ny: tank.ny, pml: P, height: H }, tank.mask);
    const shadow = geometricShadow(tank.mask, tank.nx, tank.ny);
    const settle = Math.ceil((W + 2 * P + 1.5 * H + 4 * lam) / COURANT);
    for (let s = 0; s < settle; s++) tank.step();
    const i = P + 150;
    const lit = P + H / 2 + 30;
    const dark = P + H / 2 - 30;
    expect(shadow[lit * tank.nx + i]).toBe(0);
    expect(shadow[dark * tank.nx + i]).toBe(1);
    const rms = { litTotal: 0, litBdw: 0, darkTotal: 0, darkBdw: 0 };
    const n = Math.round((lam / COURANT) * 4);
    for (let s = 0; s < n; s++) {
      tank.step();
      const inc = tank.total(i, lit) - tank.scattered(i, lit);
      const bdw = (j: number) => tank.total(i, j) - inc * (1 - shadow[j * tank.nx + i]);
      rms.litTotal += tank.total(i, lit) ** 2;
      rms.litBdw += bdw(lit) ** 2;
      rms.darkTotal += tank.total(i, dark) ** 2;
      rms.darkBdw += bdw(dark) ** 2;
    }
    for (const k of Object.keys(rms) as (keyof typeof rms)[]) rms[k] = Math.sqrt((2 * rms[k]) / n);
    // Lit: the total is about the incident wave, and the boundary wave is a small ripple on it.
    expect(rms.litTotal).toBeGreaterThan(0.8);
    expect(rms.litBdw).toBeLessThan(0.3);
    // Shadow: the boundary wave is all of the (small) total field.
    expect(rms.darkBdw).toBeCloseTo(rms.darkTotal, 6);
    expect(rms.darkBdw).toBeLessThan(0.3);
    // On both sides at the same distance from the shadow line, the boundary wave has about the same strength.
    expect(rms.litBdw / rms.darkBdw).toBeGreaterThan(0.5);
    expect(rms.litBdw / rms.darkBdw).toBeLessThan(2);
  }, 60000);
});
