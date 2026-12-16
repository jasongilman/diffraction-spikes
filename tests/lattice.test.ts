import { describe, expect, it } from 'vitest';
import { CpuLattice } from '../src/lattice/stepper';
import { LEVELS, MAX_COURANT, PML, gridSize, hitKappa, hitKick, hitReach, lineKappa, lineKick } from '../src/lattice/scheme';
import { clampMask, countClamped, drawStroke, gridMask, line, presetMask, slitSizes, type Stroke } from '../src/lattice/clamps';

/**
 * The conserved energy of the leapfrog, ½Σ(pⁿ)² + ½Σ s^(n−½)·s^(n+½), for the
 * step it takes now (the plain ½Σp² + ½Σs² only oscillates around it).
 */
function stepEnergy(L: CpuLattice): number {
  const N = L.nx * L.ny;
  const p0 = new Float64Array(N);
  for (let k = 0; k < N; k++) p0[k] = L.px[k] + L.py[k];
  const sx0 = L.sx.slice();
  const sy0 = L.sy.slice();
  L.step();
  let e = 0;
  for (let k = 0; k < N; k++) e += 0.5 * (p0[k] * p0[k] + sx0[k] * L.sx[k] + sy0[k] * L.sy[k]);
  return e;
}

/** Largest |u| over the visible field. */
function maxU(L: CpuLattice): number {
  let m = 0;
  for (let j = 0; j < L.n; j++) for (let i = 0; i < L.n; i++) m = Math.max(m, Math.abs(L.u[L.at(i, j)]));
  return m;
}

describe('hit kernels', () => {
  it('are zero-mean on the nodes', () => {
    for (const sigma of [1, 1.5, 3]) {
      const R = hitReach(sigma);
      const k = hitKappa(sigma);
      let sum = 0;
      let peak = 0;
      for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
        sum += hitKick(x, y, sigma, k);
        peak = Math.max(peak, Math.abs(hitKick(x, y, sigma, k)));
      }
      expect(Math.abs(sum) / peak).toBeLessThan(1e-12);
      const kl = lineKappa(sigma);
      let s1 = 0;
      for (let x = -R; x <= R; x++) s1 += lineKick(x, sigma, kl);
      expect(Math.abs(s1)).toBeLessThan(1e-12);
    }
  });
});

describe('lattice stepper', () => {
  it('keeps every level within the stable time step', () => {
    expect(MAX_COURANT).toBeLessThanOrEqual(Math.SQRT1_2);
    for (const level of Object.values(LEVELS)) expect(level.dt).toBeLessThanOrEqual(MAX_COURANT);
  });

  it('puts bodies clamped while they move at rest: no frozen bump (Edges switched to Fixed mid-ring)', () => {
    // A ring reaches the edge of the visible field, then the edge ring is clamped. Without pinning the
    // clamped bodies at u = 0, the closed box sways for ever around the heights they were caught at.
    const n = 64;
    for (const tSwitch of [30, 33, 36]) {
      const L = new CpuLattice(n, { dt: 0.25 });
      L.hit(L.lo + n / 2, L.lo + n / 2, 1, 3);
      let A = 0;
      while (L.time < tSwitch) {
        L.step();
        A = Math.max(A, maxU(L));
      }
      L.setFrame(true);
      for (let c = 0; c < L.nx * L.ny; c++) if (L.mask[c]) expect(L.u[c]).toBe(0);
      const avg = new Float64Array(L.nx * L.ny);
      let k = 0;
      while (L.time < tSwitch + 512) {
        L.step();
        for (let c = 0; c < avg.length; c++) avg[c] += L.u[c];
        k++;
      }
      let worst = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(avg[L.at(i, j)] / k));
      expect(worst).toBeLessThan(0.02 * A);
      // Switching back to Absorbing frees the ring again and the field drains away.
      L.setFrame(false);
      while (L.time < tSwitch + 1024) L.step();
      expect(maxU(L)).toBeLessThan(0.02 * A);
    }
  });

  it('conserves the discrete energy in a closed fixed-edge box (10k steps)', () => {
    const L = new CpuLattice(40, { pml: 0, fixed: true });
    L.hit(L.lo + 13, L.lo + 21, 1, 2);
    // Some clamps inside too: they must not leak or add energy.
    for (let j = 5; j < 30; j++) L.mask[L.at(28, j)] = 1;
    const e0 = stepEnergy(L);
    let worst = 0;
    for (let s = 0; s < 10000; s++) worst = Math.max(worst, Math.abs(stepEnergy(L) / e0 - 1));
    expect(worst).toBeLessThan(1e-4);
  });

  it('sends a ring out at 1 node per time unit, the same along the axis and the diagonal', () => {
    const n = 200;
    const c = n / 2;
    const L = new CpuLattice(n, { pml: 0 });
    L.hit(L.lo + c, L.lo + c, 1, 4);
    // Energy-weighted radius of the ring along a ray.
    const radius = (diag: boolean) => {
      let w = 0;
      let wr = 0;
      for (let k = 10; k < c - 1; k++) {
        const v = L.p(diag ? L.at(c + k, c + k) : L.at(c + k, c)) ** 2;
        const r = diag ? k * Math.SQRT2 : k;
        w += v;
        wr += v * r;
      }
      return wr / w;
    };
    while (L.time < 30) L.step();
    const a0 = radius(false);
    const d0 = radius(true);
    while (L.time < 80) L.step();
    const axis = (radius(false) - a0) / 50;
    const diag = (radius(true) - d0) / 50;
    expect(Math.abs(axis - 1)).toBeLessThan(0.03);
    expect(Math.abs(diag - 1)).toBeLessThan(0.03);
    expect(Math.abs(axis / diag - 1)).toBeLessThan(0.02);
  });

  it('absorbs the ring at the edges: reflected energy < 1e-6 (σ = 2 to 4)', () => {
    for (const sigma of [2, 3, 4]) {
      const n = 48;
      const off = 80;
      const S = new CpuLattice(n);
      // A reference field so big that nothing comes back from its edges in time.
      const R = new CpuLattice(n + 2 * off, { pml: 0 });
      const c = n / 2;
      S.hit(S.lo + c, S.lo + c, 1, sigma);
      R.hit(R.lo + off + c, R.lo + off + c, 1, sigma);
      const e0 = S.energy();
      let worst = 0;
      for (let s = 0; s < 4 * n; s++) {
        S.step();
        R.step();
        if (S.time < n / 2 + 8) continue;
        let e = 0;
        for (let j = 0; j < n; j++) {
          for (let i = 0; i < n; i++) {
            const a = S.at(i, j);
            const b = R.at(i + off, j + off);
            e += 0.5 * ((S.p(a) - R.p(b)) ** 2 + (S.sx[a] - R.sx[b]) ** 2 + (S.sy[a] - R.sy[b]) ** 2);
          }
        }
        worst = Math.max(worst, e / e0);
      }
      expect(worst).toBeLessThan(1e-6);
    }
  });

  it('reflects off a clamped wall with R = −1 and lets nothing through', () => {
    // A straight pulse runs into a wall of clamped bodies. The reflection, 10 nodes in front of the
    // wall, is compared with the free pulse (no wall) 10 nodes behind where the wall would be: the
    // same distance travelled, so the lattice's dispersion cancels.
    const n = 96;
    const run = (withWall: boolean) => {
      const L = new CpuLattice(n);
      const wall = L.lo + 60;
      if (withWall) for (let j = 0; j < L.ny; j++) L.mask[j * L.nx + wall] = 1;
      L.lineSource(L.lo + 20, 1, 3);
      const row = (n / 2 + L.lo) * L.nx;
      const front = row + wall - 10;
      const behind = row + wall + 10;
      let ref = 0;
      let free = 0;
      let through = 0;
      while (L.time < 75) {
        L.step();
        // The pulse passes the front probe around t = 30 and comes back around t = 50.
        const v = L.p(front);
        if (L.time > 40 && Math.abs(v) > Math.abs(ref)) ref = v;
        const w = L.p(behind);
        if (Math.abs(w) > Math.abs(free)) free = w;
        through = Math.max(through, Math.abs(w), Math.abs(L.u[behind]));
      }
      return { ref, free, through };
    };
    const walled = run(true);
    const open = run(false);
    expect(Math.abs(walled.ref / open.free + 1)).toBeLessThan(0.02);
    expect(walled.through).toBeLessThan(1e-6);
  });

  it('leaves no dent after a hit: u returns to 0', () => {
    for (const level of [LEVELS.few, LEVELS.many, LEVELS.lots]) {
      const n = 64;
      const L = new CpuLattice(n, { dt: level.dt });
      L.hit(L.lo + 30, L.lo + 34, 1, level.sigma);
      let A = 0;
      while (L.time < 20) {
        L.step();
        A = Math.max(A, maxU(L));
      }
      while (L.time < 3 * n) L.step();
      expect(maxU(L)).toBeLessThan(1e-2 * A);
    }
  });

  it('keeps a random field bounded (20k steps)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const L = new CpuLattice(24, { pml: 0, fixed: true });
    for (let j = 0; j < 24; j++) for (let i = 0; i < 24; i++) L.px[L.at(i, j)] = rnd();
    for (let k = 0; k < 30; k++) L.mask[L.at(Math.floor(((rnd() + 1) / 2) * 24), Math.floor(((rnd() + 1) / 2) * 24))] = 1;
    const e0 = L.energy();
    let worstE = 0;
    let worstU = 0;
    for (let s = 0; s < 20000; s++) {
      L.step();
      if (s % 100 === 0) {
        worstE = Math.max(worstE, L.energy());
        worstU = Math.max(worstU, maxU(L));
      }
    }
    expect(Number.isFinite(worstE) && worstE < 2 * e0).toBe(true);
    expect(worstU).toBeLessThan(50);
  });

  it('stays bounded for 200k steps with the absorbing edges', { timeout: 60000 }, () => {
    const L = new CpuLattice(8);
    L.hit(L.lo + 4, L.lo + 4, 1, 1.5);
    let e0 = 0;
    for (let s = 0; s < 20; s++) L.step();
    e0 = L.energy();
    let late = 0;
    for (let s = 0; s < 200_000; s++) {
      L.step();
      if (s % 10000 === 0 && s > 50000) late = Math.max(late, L.energy());
    }
    expect(Number.isFinite(late)).toBe(true);
    expect(late / e0).toBeLessThan(1e-6);
  });
});

describe('clamps', () => {
  it('builds the grid mask: the frame, the Fixed ring, and clamps at the edge run on to the frame', () => {
    const n = 32;
    const nx = gridSize(n);
    const lo = PML + 1;
    const vis = new Uint8Array(n * n);
    vis[5] = 1; // bottom row, column 5
    vis[10 * n + 10] = 1; // inside
    const free = gridMask(vis, n, false);
    const fixed = gridMask(vis, n, true);
    expect(free.length).toBe(nx * nx);
    for (let k = 0; k < nx; k++) {
      expect(free[k]).toBe(255);
      expect(free[k * nx + nx - 1]).toBe(255);
    }
    // Below the bottom-row clamp, every border node down to the frame is clamped.
    for (let j = 0; j < lo; j++) expect(free[j * nx + lo + 5]).toBe(255);
    expect(free[(lo - 1) * nx + lo + 6]).toBe(0);
    expect(free[(lo + 10) * nx + lo + 10]).toBe(255);
    // Fixed: the ring just outside the visible field.
    expect(fixed[(lo - 1) * nx + lo + 6]).toBe(255);
    expect(fixed[(lo + 3) * nx + lo + n]).toBe(255);
    expect(free[(lo + 3) * nx + lo + n]).toBe(0);
    expect(countClamped(fixed) - countClamped(free)).toBe(4 * (n + 1) - 1);
  });

  it('seals a wall drawn to the edge: no wave sneaks round its ends through the border', () => {
    const n = 48;
    const wall: Stroke = { clamp: true, brush: 1, points: [[0.5, 0], [0.5, 0.99999]] };
    const L = new CpuLattice(n);
    L.mask.set(gridMask(clampMask('empty', [wall], n), n, false));
    L.lineSource(L.lo + 8, 1, 3);
    const wx = L.lo + Math.floor(0.5 * n);
    let behind = 0;
    while (L.time < 120) {
      L.step();
      for (let j = 0; j < L.ny; j++) for (let i = wx + 1; i < L.nx; i++) behind = Math.max(behind, Math.abs(L.u[j * L.nx + i]));
    }
    expect(behind).toBe(0);
  });

  it('draws 8-connected lines a 4-neighbour wave cannot leak through', () => {
    const n = 20;
    const mask = new Uint8Array(n * n);
    line(0, 0, 19, 13, (i, j) => (mask[j * n + i] = 1));
    // Flood fill from the top-left corner over 4-neighbours: it must not reach the bottom-right.
    const seen = new Uint8Array(n * n);
    const stack = [(n - 1) * n];
    while (stack.length) {
      const c = stack.pop()!;
      if (seen[c] || mask[c]) continue;
      seen[c] = 1;
      const i = c % n;
      const j = Math.floor(c / n);
      if (i > 0) stack.push(c - 1);
      if (i < n - 1) stack.push(c + 1);
      if (j > 0) stack.push(c - n);
      if (j < n - 1) stack.push(c + n);
    }
    expect(seen[n - 1]).toBe(0);
  });

  it('keeps strokes across grid sizes, with the brush in nodes', () => {
    const s: Stroke = { clamp: true, brush: 3, points: [[0.2, 0.5], [0.8, 0.5]] };
    for (const n of [32, 128, 512]) {
      const m = new Uint8Array(n * n);
      drawStroke(m, n, s);
      const len = Math.floor(0.8 * n) - Math.floor(0.2 * n) + 3;
      expect(countClamped(m)).toBe(3 * len);
    }
    const open: Stroke = { clamp: false, brush: 1, points: [[0.5, 0.5]] };
    expect(countClamped(clampMask('empty', [s, open], 32))).toBe(3 * (Math.floor(0.8 * 32) - Math.floor(0.2 * 32) + 3) - 1);
  });

  it('builds the slit presets with openings of the stated size', () => {
    for (const n of [32, 128, 512]) {
      const { gap, dGap } = slitSizes(n);
      expect(gap).toBeGreaterThanOrEqual(7);
      expect(countClamped(presetMask('slit', n))).toBe(n - gap);
      expect(countClamped(presetMask('double', n))).toBe(n - 2 * dGap);
      expect(countClamped(presetMask('empty', n))).toBe(0);
    }
  });
});
