import { describe, expect, it } from 'vitest';
import { COURANT, PML_CELLS as P, coverage, discreteK, gridWavenumber, materialIndex } from '../src/waves/scheme';
import { CpuTank } from '../src/waves/stepper';
import { BARRIER_X, buildPreset, defaultParams, rasterize, type Shape } from '../src/waves/shapes';
import { LENS_DEFAULT, designSag, lensGeometry, lensStops, rasterizeGlass, type Lens } from '../src/waves/lens';
import { inFrontOfLens, lensReference, lensSplit } from '../src/waves/lensReference';

const rmsRel = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let se = 0;
  let sr = 0;
  for (let k = 0; k < a.length; k++) {
    se += (a[k] - b[k]) ** 2;
    sr += b[k] ** 2;
  }
  return Math.sqrt(se / sr);
};

// ---------------------------------------------------------------- the glass in the scheme

describe('glass', () => {
  it('corrects the index for the grid, and leaves n = 1 alone', () => {
    for (const lam of [8, 10, 20]) expect(materialIndex(1, lam)).toBe(1);
    const expected: [number, number][] = [
      [8, 1.4498],
      [10, 1.4683],
      [12, 1.4782],
      [20, 1.4922],
    ];
    for (const [lam, n] of expected) expect(Math.abs(materialIndex(1.5, lam) - n)).toBeLessThan(1e-3);
    for (const lam of [8, 12, 30]) expect(Math.abs(gridWavenumber(lam, 0) - discreteK(lam))).toBeLessThan(1e-9);
    // Slower along the diagonal than along x, on this grid.
    expect(gridWavenumber(8, Math.PI / 4)).toBeLessThan(discreteK(8));
  });

  it('glass of index barely above 1 barely changes anything', () => {
    // Every cell glass, with e = n − 1 tiny: the glass terms (and their corrections from the incident wave) all run,
    // and must leave the fields within round-off of the empty tank's, as an exact scheme gives with n = 1.
    const lam = 8;
    const W = 80;
    const H = 40;
    const make = (withGlass: boolean) => {
      const t = new CpuTank(W, H, lam);
      rasterize([{ kind: 'circle', x: 20 / H, y: 0.05, r: 4 / H }], { nx: t.nx, ny: t.ny, pml: P, height: H }, t.mask);
      if (withGlass) t.glass.fill(1e-9);
      return t;
    };
    const a = make(false);
    const b = make(true);
    for (let s = 0; s < 400; s++) {
      a.step();
      b.step();
    }
    const maxDiff = (u: ArrayLike<number>, v: ArrayLike<number>) => {
      let m = 0;
      for (let k = 0; k < u.length; k++) m = Math.max(m, Math.abs(u[k] - v[k]));
      return m;
    };
    const maxAbs = (u: ArrayLike<number>) => maxDiff(u, new Float32Array(u.length));
    expect(maxAbs(a.px)).toBeGreaterThan(0.1); // the circle scatters
    for (const key of ['px', 'py', 'vx', 'vy'] as const) {
      const d = maxDiff(b[key], a[key]);
      expect(d).toBeGreaterThan(0); // the glass terms ran
      expect(d).toBeLessThan(1e-6);
    }
  });

  it('a slab of glass reflects little and delays the wave by (n − 1)·k·thickness', () => {
    const lam = 10;
    const W = 200;
    const t = new CpuTank(W, 4, lam);
    const e = materialIndex(1.5, lam) - 1;
    const x0 = 60.3;
    const thick = 24;
    for (let j = 0; j < t.ny; j++) {
      for (let i = 0; i < t.nx; i++) {
        const x = i + 0.5 - P;
        t.glass[j * t.nx + i] = e * coverage(Math.max(x0 - x, x - x0 - thick));
      }
    }
    const settle = Math.ceil(((W + 2 * P + 6 * lam) * 1.6) / COURANT);
    for (let s = 0; s < settle; s++) t.step();
    // Lock in on the wave over 6 periods: amplitude and phase relative to the incident sin(ωt − kx).
    const omega = (2 * Math.PI) / lam;
    const k = discreteK(lam);
    const n = Math.round((lam / COURANT) * 6);
    const j = P + 2;
    const at = (col: number, f: (i: number) => number) => ({ col, f, re: 0, im: 0 });
    const probes = [at(P + 30, (i) => t.scattered(i, j)), at(P + 150, (i) => t.total(i, j))];
    for (let s = 0; s < n; s++) {
      t.step();
      for (const p of probes) {
        const ph = omega * t.time - k * (p.col + 0.5);
        const v = p.f(p.col);
        p.re += (2 * v * Math.sin(ph)) / n;
        p.im += (2 * v * Math.cos(ph)) / n;
      }
    }
    const [refl, trans] = probes;
    expect(Math.hypot(refl.re, refl.im)).toBeLessThan(0.06);
    expect(Math.abs(Math.hypot(trans.re, trans.im) - 1)).toBeLessThan(0.02);
    // The delay modulo a period: (n − 1)·k·24 ≈ 7.6 rad, so 1.35 rad.
    const delay = Math.atan2(-trans.im, trans.re);
    const diff = delay - 0.5 * k * thick;
    expect(Math.abs(diff - 2 * Math.PI * Math.round(diff / (2 * Math.PI)))).toBeLessThan(0.05);
  }, 60000);
});

// ---------------------------------------------------------------- the lens

describe('lens', () => {
  const lam = 8;
  const W = 180;
  const H = 120;
  // In tank units of this small grid: flat face 40 cells in, 88 cells across, f = 80 cells; stops 6 cells deep, so they leak < 1% here.
  const lens: Lens = { x0: 40 / H, D: 88 / H, f: 80 / H, n: 1.5, edge: 0.01, stopDepth: 6 / H };
  const geo = lensGeometry(lens);
  const xF = geo.xF * H; // cells, about 140
  const first = Math.round(xF - 70);

  /** Settle, then average p² over 4 periods for every visible row of columns first..W−1. */
  function run(shapes: Shape[]): Float64Array[] {
    const t = new CpuTank(W, H, lam);
    const g = { nx: t.nx, ny: t.ny, pml: P, height: H };
    rasterize([...lensStops(lens), ...shapes], g, t.mask);
    rasterizeGlass(lens, g, lam, t.glass);
    const settle = Math.ceil((W + 2 * P + 1.5 * H + 6 * lam) / COURANT);
    for (let s = 0; s < settle; s++) t.step();
    const n = Math.round((lam / COURANT) * 4);
    const I = Array.from({ length: W - first }, () => new Float64Array(H));
    for (let s = 0; s < n; s++) {
      t.step();
      for (let c = first; c < W; c++) for (let j = 0; j < H; j++) I[c - first][j] += t.total(P + c, P + j) ** 2;
    }
    for (const col of I) for (let j = 0; j < H; j++) col[j] /= n * 0.5;
    return I;
  }
  const axis = (col: ArrayLike<number>) => (col[H / 2 - 1] + col[H / 2]) / 2;
  const argmax = (v: number[]) => v.indexOf(Math.max(...v));
  const ref = (shapes: Shape[], col: number) => lensReference(shapes, lens, lam / H, (col + 0.5) / H, H, H)!;
  // The open lens's run, shared by the tests that need it (it is the slowest part of the suite).
  let openRun: Float64Array[] | null = null;
  const runOpen = () => (openRun ??= run([]));

  it('draws the glass with the corrected face and antialiased edges', () => {
    const g = { nx: W + 2 * P, ny: H + 2 * P, pml: P, height: H };
    const glass = rasterizeGlass(lens, g, lam);
    const e = materialIndex(1.5, lam) - 1;
    const row = P + H / 2; // 0.5 cells above the axis
    const at = (i: number) => glass[row * g.nx + i];
    expect(at(P + 35)).toBe(0);
    expect(at(P + 50)).toBeCloseTo(e, 6);
    expect(at(Math.round(P + geo.xv * H + 3))).toBe(0);
    expect(Array.from(glass).some((v) => v > 0 && v < e - 1e-6)).toBe(true);
    // A row near the rim: its last full cell is within a cell of the designed face.
    const eta = 40.5;
    const r = P + H / 2 + 40;
    const u = designSag(lens, H, lam, [eta])[0];
    let last = 0;
    for (let i = 0; i < g.nx; i++) if (glass[r * g.nx + i] >= e - 1e-6) last = i;
    expect(Math.abs(last + 0.5 - (P + geo.xv * H - u))).toBeLessThan(1.5);
  });

  it('brings a straight wave to a focus where it was designed to', () => {
    const I = runOpen();
    const cols = I.map(axis);
    const refCols = I.map((_, k) => axis(ref([], first + k)));
    const peak = argmax(cols);
    const refPeak = argmax(refCols);
    expect(Math.abs(peak - refPeak)).toBeLessThanOrEqual(5);
    expect(cols[peak]).toBeGreaterThan(0.8 * refCols[refPeak]);
    expect(cols[peak]).toBeGreaterThan(5);
    const fc = Math.round(xF - 0.5);
    expect(rmsRel(I[fc - first], ref([], fc))).toBeLessThan(0.15);
  }, 120000);

  it('a strut in front of the lens throws light beside the focus: the spike', () => {
    const strut: Shape[] = [{ kind: 'circle', x: lens.x0 - 20 / H, y: 0, r: 6 / H }];
    const fc = Math.round(xF - 0.5);
    const open = runOpen()[fc - first];
    const withStrut = run(strut)[fc - first];
    const wing = (c: Float64Array) => {
      let s = 0;
      for (let j = 0; j < H; j++) {
        const d = Math.abs(j - (H / 2 - 0.5));
        if (d > 15 && d < 45) s += c[j];
      }
      return s;
    };
    expect(wing(withStrut)).toBeGreaterThan(1.5 * wing(open));
    expect(axis(withStrut)).toBeLessThan(axis(open));
    expect(rmsRel(withStrut, ref(strut, fc))).toBeLessThan(0.2);
  }, 120000);
});

// ---------------------------------------------------------------- the focal-plane reference

describe('focal-plane reference', () => {
  const H = 10000; // a fine grid: the grid's wavenumber is the continuum's
  const focus = (l: Lens) => lensGeometry(l).xF;
  const rowsY = (rows: number) => Array.from({ length: rows }, (_, r) => (r + 0.5) / rows - 0.5);

  it('is the aperture’s Fraunhofer pattern for a slow lens', () => {
    const l: Lens = { x0: 0.2, D: 0.1, f: 3, n: 1.5, edge: 0.001, stopDepth: 0.01 };
    const lam = 0.01;
    const rows = 1000;
    const I = lensReference([], l, lam, focus(l), rows, H)!;
    const peak = (l.D * l.D) / (lam * l.f);
    expect(Math.abs(I[rows / 2] / peak - 1)).toBeLessThan(0.05);
    // First dark fringes at y = ±λf/D.
    const ys = rowsY(rows);
    const minima: number[] = [];
    for (let r = 1; r < rows - 1; r++) if (I[r] < I[r - 1] && I[r] <= I[r + 1]) minima.push(ys[r]);
    const z = (lam * l.f) / l.D;
    const near = (target: number) => Math.min(...minima.map((y) => Math.abs(y - target)));
    expect(near(z)).toBeLessThanOrEqual(1 / rows);
    expect(near(-z)).toBeLessThanOrEqual(1 / rows);
  });

  const l: Lens = { x0: 0.3, D: 0.4, f: 1, n: 1.5, edge: 0.005, stopDepth: 0.01 };
  const lam = 0.01;
  const rows = 1000;
  const bar = (d: number): Shape[] => [{ kind: 'rect', x: l.x0 - 0.001, y: 0, w: 0.001, h: d, angle: 0 }];

  it('a strut across the middle dims the centre by (1 − d/D)²', () => {
    const open = lensReference([], l, lam, focus(l), rows, H)!;
    const d = 0.1 * l.D;
    const strut = lensReference(bar(d), l, lam, focus(l), rows, H)!;
    expect(Math.abs(strut[rows / 2] / open[rows / 2] - (1 - d / l.D) ** 2)).toBeLessThan(0.05);
  });

  it('the strut’s light lands beside the dot, out to λf/d', () => {
    const d = 0.1 * l.D;
    const open = lensReference([], l, lam, focus(l), rows, H)!;
    const strut = lensReference(bar(d), l, lam, focus(l), rows, H)!;
    const reach = (lam * l.f) / d;
    const band = (I: Float64Array) => {
      let s = 0;
      let c = 0;
      rowsY(rows).forEach((y, r) => {
        if (Math.abs(y) >= 0.3 * reach && Math.abs(y) <= 0.6 * reach) {
          s += I[r];
          c++;
        }
      });
      return s / c;
    };
    // Measured 3.2: the open aperture's own fringes are there too, and the strut's light interferes with them.
    expect(band(strut)).toBeGreaterThan(2.5 * band(open));
  });

  it('only covers obstructions in front of the lens', () => {
    expect(lensReference([{ kind: 'circle', x: l.x0, y: 0, r: 0.01 }], l, lam, focus(l), rows, H)).toBeNull();
  });

  // ---- the star and the spike
  const halfWidth = (I: Float64Array) => {
    // Half-width at half the peak, outward from the centre.
    const c = rows / 2;
    let r = c;
    while (r < rows - 1 && I[r] > I[c] / 2) r++;
    return (r - c) / rows;
  };

  it('splits the screen’s light: open lens minus the strut’s strip is the light past the strut (Babinet)', () => {
    const d = 0.1 * l.D;
    for (const shapes of [bar(d), [{ kind: 'circle', x: l.x0 - 0.05, y: 0.02, r: d / 2 } as Shape]]) {
      const split = lensSplit(shapes, l, lam, focus(l), rows, H)!;
      const direct = lensReference(shapes, l, lam, focus(l), rows, H)!;
      expect(rmsRel(split.total, direct)).toBeLessThan(1e-6);
    }
  });

  it('the star is the open lens’s dot, D²/(λf) at its centre; the spike is the strip’s, (d/D)² of that and wider', () => {
    const d = 0.1 * l.D;
    const split = lensSplit(bar(d), l, lam, focus(l), rows, H)!;
    const open = lensReference([], l, lam, focus(l), rows, H)!;
    expect(rmsRel(split.star, open)).toBeLessThan(1e-9);
    // The paraxial D²/(λf): this f/2.5 lens's dot comes within about 5% of it (exactly so for a slow lens, as above).
    const peak = (l.D * l.D) / (lam * l.f);
    expect(Math.abs(split.star[rows / 2] / peak - 1)).toBeLessThan(0.08);
    expect(Math.abs(split.spike[rows / 2] / split.star[rows / 2] - (d / l.D) ** 2)).toBeLessThan(0.1 * (d / l.D) ** 2);
    // The spike is about D/d times wider than the star.
    const ratio = halfWidth(split.spike) / halfWidth(split.star);
    expect(ratio).toBeGreaterThan(0.8 * (l.D / d));
    expect(ratio).toBeLessThan(1.2 * (l.D / d));
  });

  it('with nothing in the way there is no spike', () => {
    const split = lensSplit([], l, lam, focus(l), rows, H)!;
    expect(Math.max(...split.spike)).toBe(0);
    expect(rmsRel(split.total, split.star)).toBeLessThan(1e-12);
  });

  it('with the lens on, a wide preset strut stands further left, still in front of the lens', () => {
    const L = LENS_DEFAULT;
    const front = L.x0 - L.stopDepth;
    const p = { ...defaultParams(0.04), tube: 20 * 0.04 * 0.7 };
    const off = buildPreset('strut', p);
    const on = buildPreset('strut', p, front);
    expect(off[0].x).toBe(BARRIER_X);
    expect(inFrontOfLens(off, L)).toBe(false);
    expect(inFrontOfLens(on, L)).toBe(true);
    // A thin one stays where it was.
    expect(buildPreset('strut', defaultParams(0.04), front)[0].x).toBe(BARRIER_X);
  });
});
