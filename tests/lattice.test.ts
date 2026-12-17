import { describe, expect, it } from 'vitest';
import { SpringNet, type PulseKind } from '../src/lattice/net';
import {
  BORDER,
  GRAB_MAX,
  LEVELS,
  MAX_DT,
  REST_DEFAULT,
  STABLE_DT,
  WAVE_RAMP_PERIODS,
  absorbFromControl,
  gridSize,
  shearRatio,
  wallReflection as reflectionTable,
} from '../src/lattice/scheme';
import { clampMask, countClamped, drawStroke, gridMask, line, presetMask, slitSizes, sourceCol, type Stroke } from '../src/lattice/clamps';

/** Largest displacement over the visible field. */
const maxDisp = (N: SpringNet) => N.visibleStats().maxDisp;

/** Time at which body c moves fastest, over `steps` steps (the net is stepped). */
function peakTimes(N: SpringNet, bodies: number[], until: number): number[] {
  const best = bodies.map(() => 0);
  const when = bodies.map(() => 0);
  while (N.time < until) {
    N.step();
    bodies.forEach((c, k) => {
      const v = Math.hypot(N.vx[c], N.vy[c]);
      if (v > best[k]) {
        best[k] = v;
        when[k] = N.time;
      }
    });
  }
  return when;
}

/**
 * Reflection off the absorbing border: the net with its border against a
 * reference so large that nothing comes back from its frame in the time
 * compared. `setup` starts the same motion in both (given the reference's
 * offset), `during` runs each step (for a grab), and the result is the
 * largest difference in displacement anywhere in the visible field, over the
 * largest displacement the reference has at the field's edge (the incoming
 * wave). The reference's margin defaults to T/2 + 6 (a wave from the middle
 * there and back); nothing moves faster than 1.
 */
function reflection(o: {
  n: number;
  rest: number;
  dt: number;
  T: number;
  margin?: number;
  setup: (N: SpringNet, off: number) => void;
  during?: (N: SpringNet, off: number) => void;
}): number {
  const extra = Math.ceil(o.margin ?? o.T / 2 + 6);
  const A = new SpringNet(o.n, { rest: o.rest, dt: o.dt });
  const B = new SpringNet(o.n + 2 * extra, { border: 0, rest: o.rest, dt: o.dt });
  o.setup(A, 0);
  o.setup(B, extra);
  let incoming = 0;
  let err = 0;
  while (A.time < o.T) {
    o.during?.(A, 0);
    o.during?.(B, extra);
    A.step();
    B.step();
    for (let j = 0; j < o.n; j++) {
      for (let i = 0; i < o.n; i++) {
        const a = A.at(i, j);
        const b = B.at(i + extra, j + extra);
        err = Math.max(err, Math.hypot(A.ux[a] - B.ux[b], A.uy[a] - B.uy[b]));
        if (i === 0 || j === 0 || i === o.n - 1 || j === o.n - 1) incoming = Math.max(incoming, Math.hypot(B.ux[b], B.uy[b]));
      }
    }
  }
  return err / incoming;
}

/** Long enough for a wave from the middle of an n-field to reach the far corner, cross the layer and come back. */
const roundTrip = (n: number, c: number) => ((n / 2) * Math.SQRT2 + 2 * BORDER) / c + 8;

function ringReflection(o: { n: number; rest: number; twist: boolean; amp: number; sigma: number; dt: number }): number {
  const m = o.n / 2;
  return reflection({
    ...o,
    T: roundTrip(o.n, o.twist ? shearRatio(o.rest) : 1),
    setup: (N, off) => N.hit(N.lo + off + m, N.lo + off + m, o.amp, o.sigma, o.twist),
  });
}

/** The same for a straight pulse (push or shake) running right into the border, compared over the whole field. */
function pulseReflection(kind: PulseKind, rest: number, amp: number): number {
  const n = 24;
  const sigma = 1.5;
  const c = kind === 'push' ? 1 : shearRatio(rest);
  // Across the field and the layer and back; and along the top and bottom rows of the layer.
  const T = (n + 2 * BORDER) / c + 4;
  // The pulse touches the reference's own frame at the top and bottom: that must stay out of the field (waves move at up to 1).
  return reflection({
    n,
    rest,
    dt: 0.1,
    T,
    margin: T + 4,
    setup: (N, off) => N.pulse(N.lo + off + sourceCol(sigma), amp, sigma, kind),
  });
}

/** The same for a grab: body in the middle pulled 2 spacings right for `hold` time units, then let go. */
function grabReflection(rest: number, hold: number): number {
  const n = 40;
  const m = n / 2;
  return reflection({
    n,
    rest,
    dt: 0.1,
    T: hold + roundTrip(n, shearRatio(rest)),
    setup: (N, off) => {
      N.grab(N.at(off + m, off + m));
      N.drag(2, 0);
    },
    during: (N) => {
      if (N.grabbedBody >= 0 && N.time >= hold) N.release();
    },
  });
}

describe('spring net: time step', () => {
  it('keeps every level within MAX_DT, half the stability limit', () => {
    expect(MAX_DT).toBeLessThanOrEqual(STABLE_DT / 2);
    for (const level of Object.values(LEVELS)) expect(level.dt).toBeLessThanOrEqual(MAX_DT);
  });

  it('has its stability limit where theory puts it: 1/√2 for the linear net', () => {
    const run = (dt: number) => {
      const N = new SpringNet(16, { border: 0, rest: 0, dt, fixed: true });
      // Every mode a little: a checkerboard kick (the stiffest mode) plus some noise.
      for (let j = 0; j < 16; j++) {
        for (let i = 0; i < 16; i++) {
          const c = N.at(i, j);
          N.vx[c] = 1e-3 * ((i + j) % 2 ? 1 : -1) + 1e-4 * Math.sin(7 * i + 3 * j);
          N.vy[c] = 1e-3 * ((i + j) % 2 ? -1 : 1);
        }
      }
      let worst = 0;
      for (let s = 0; s < 3000; s++) {
        N.step();
        worst = Math.max(worst, maxDisp(N));
      }
      return worst / 1e-3;
    };
    expect(run(0.97 * STABLE_DT)).toBeLessThan(20);
    // Blown up: huge, or past Infinity to NaN.
    expect(run(1.03 * STABLE_DT) < 1e6).toBe(false);
  });

  it('stays stable at MAX_DT with large motions and stiff, nonlinear springs', { timeout: 30000 }, () => {
    for (const rest of [0, 0.5, 0.9]) {
      const N = new SpringNet(24, { rest, dt: MAX_DT });
      for (let k = 0; k < 4; k++) N.hit(N.lo + 6 + 4 * k, N.lo + 12, 1.2, 1.2);
      let worst = 0;
      for (let s = 0; s < 4000; s++) {
        N.step();
        if (s % 50 === 0) worst = Math.max(worst, maxDisp(N));
      }
      expect(Number.isFinite(worst)).toBe(true);
      expect(worst).toBeLessThan(2);
      expect(N.energy()).toBeLessThan(1e-3);
    }
  });
});

describe('spring net: physics', () => {
  it('sits still at rest for any rest length (the frame’s pull is in balance)', () => {
    for (const rest of [0, 0.5, 0.9]) {
      const N = new SpringNet(12, { rest, dt: 0.1 });
      for (let s = 0; s < 100; s++) N.step();
      expect(maxDisp(N)).toBe(0);
    }
  });

  it('conserves energy in a closed box (Edges: Fixed, no absorber in play)', () => {
    for (const rest of [0, 0.5]) {
      const N = new SpringNet(24, { rest, dt: LEVELS.few.dt * 2, fixed: true });
      N.hit(N.lo + 9, N.lo + 13, LEVELS.few.hitAmp, LEVELS.few.sigma);
      N.hit(N.lo + 15, N.lo + 6, LEVELS.few.hitAmp, LEVELS.few.sigma, true);
      const e0 = N.energy();
      let drift = 0;
      for (let s = 0; s < 8000; s++) {
        N.step();
        if (s % 20 === 0) drift = Math.max(drift, Math.abs(N.energy() / e0 - 1));
      }
      expect(drift).toBeLessThan(2e-3);
    }
  });

  it('with zero-length springs, sends a ring out at 1 body per time unit, along the axis and the diagonal alike', () => {
    const n = 96;
    const N = new SpringNet(n, { rest: 0, dt: 0.1 });
    const c = n / 2;
    N.hit(N.lo + c, N.lo + c, 0.01, 3.5);
    // Two distances along the axis, and about the same along the diagonal.
    const bodies = [N.at(c + 18, c), N.at(c + 42, c), N.at(c + 13, c + 13), N.at(c + 30, c + 30)];
    const [a1, a2, d1, d2] = peakTimes(N, bodies, 60);
    const axis = (42 - 18) / (a2 - a1);
    const diag = ((30 - 13) * Math.SQRT2) / (d2 - d1);
    expect(Math.abs(axis - 1)).toBeLessThan(0.03);
    expect(Math.abs(diag - 1)).toBeLessThan(0.03);
  });

  it('with rest length 0.5, sends sideways (shear) waves at √(1 − 0.5) of the squeezing (compression) speed', () => {
    const speed = (kind: PulseKind) => {
      const N = new SpringNet(64, { rest: 0.5, dt: 0.1 });
      N.pulse(N.lo + 12, 0.01, 3, kind);
      const [t1, t2] = peakTimes(N, [N.at(20, 32), N.at(50, 32)], 70);
      return 30 / (t2 - t1);
    };
    const p = speed('push');
    const s = speed('shake');
    expect(Math.abs(p - 1)).toBeLessThan(0.03);
    expect(Math.abs(s / p / Math.SQRT1_2 - 1)).toBeLessThan(0.05);
  });

  it('gives each level a hit that moves the bodies near it by about 0.4–0.6 of a spacing', () => {
    for (const level of Object.values(LEVELS)) {
      const N = new SpringNet(level.n, { rest: REST_DEFAULT, dt: level.dt });
      const c = level.n / 2;
      N.hit(N.lo + c, N.lo + c, level.hitAmp, level.sigma);
      let peak = 0;
      while (N.time < 12) {
        N.step();
        peak = Math.max(peak, maxDisp(N));
      }
      expect(peak).toBeGreaterThan(0.35);
      expect(peak).toBeLessThan(0.65);
    }
  });

  it('hits with zero net momentum, next to clamps, in a corner, and over the visible field alone at a Fixed edge', () => {
    const n = 24;
    const visible = (N: SpringNet) => {
      let px = 0;
      let py = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          px += N.vx[N.at(i, j)];
          py += N.vy[N.at(i, j)];
        }
      }
      return Math.abs(px) + Math.abs(py);
    };
    for (const fixed of [false, true]) {
      const N = new SpringNet(n, { rest: 0.5 });
      N.setMask(gridMask(presetMask('slit', n), n, fixed), fixed);
      const wall = Math.floor(0.4 * n);
      for (const [i, j, twist] of [
        [n / 2, n / 2, false],
        [wall + 1, 2, false],
        [wall - 1, 3, true],
        [0, 0, false],
        [0, n / 2, false],
      ] as const) {
        N.calm();
        N.hit(N.lo + i, N.lo + j, 0.5, 1.5, twist);
        expect(Math.hypot(...N.momentum())).toBeLessThan(1e-12);
        // At a Fixed edge nothing outside the visible field is kicked, so the field itself has no net push.
        // (With the absorbing border, a hit by the edge kicks hidden bodies too: the net just goes on there.)
        if (fixed) expect(visible(N)).toBeLessThan(1e-12);
        expect(N.energy()).toBeGreaterThan(0.1);
      }
    }
  });

  it('with Edges: Fixed, keeps hits and straight waves in the visible field and conserves their energy', () => {
    const n = 24;
    const N = new SpringNet(n, { rest: 0.5, dt: 0.1, fixed: true });
    N.pulse(N.lo + 5, 0.3, 1.5, 'push');
    N.pulse(N.lo + 8, 0.3, 1.5, 'shake');
    N.hit(N.lo, N.lo + 4, 0.5, 1.5);
    const e0 = N.energy();
    let hidden = 0;
    let drift = 0;
    for (let s = 0; s < 2000; s++) {
      N.step();
      if (s % 20 === 0) drift = Math.max(drift, Math.abs(N.energy() / e0 - 1));
      for (let j = 0; j < N.nx; j++) {
        for (let i = 0; i < N.nx; i++) {
          if (i >= N.lo && i < N.lo + n && j >= N.lo && j < N.lo + n) continue;
          const c = j * N.nx + i;
          hidden = Math.max(hidden, Math.abs(N.ux[c]) + Math.abs(N.uy[c]) + Math.abs(N.vx[c]) + Math.abs(N.vy[c]));
        }
      }
    }
    expect(hidden).toBe(0);
    expect(drift).toBeLessThan(2e-3);
  });

  it('switching Edges from Fixed back to Absorbing leaves nothing behind in the border', () => {
    const n = 24;
    const N = new SpringNet(n, { rest: 0.5, dt: 0.1, fixed: true });
    N.pulse(N.lo + 5, 0.3, 1.5, 'push');
    for (let s = 0; s < 50; s++) N.step();
    N.calm();
    N.setMask(null, false);
    for (let s = 0; s < 800; s++) N.step();
    expect(maxDisp(N)).toBe(0);
  });

  it('changing the rest length on a moving net keeps it bounded (one change; repeated fast toggling pumps energy in)', () => {
    const N = new SpringNet(48, { rest: 0.5, dt: LEVELS.many.dt });
    N.hit(N.lo + 24, N.lo + 24, LEVELS.many.hitAmp, LEVELS.many.sigma);
    for (let s = 0; s < 200; s++) N.step();
    N.rest = 0.9;
    let worst = 0;
    for (let s = 0; s < 3000; s++) {
      N.step();
      worst = Math.max(worst, maxDisp(N));
    }
    expect(worst).toBeLessThan(0.6);
  });
});

describe('spring net: the absorbing border', () => {
  it('sends back under 2% of a compression (P) ring and of a shear (S) ring', { timeout: 60000 }, () => {
    const lv = LEVELS.many;
    for (const rest of [0.5, 0]) {
      for (const twist of rest === 0 ? [false] : [false, true]) {
        for (const amp of [0.01, lv.hitAmp]) {
          const r = ringReflection({ n: 40, rest, twist, amp, sigma: lv.sigma, dt: 0.1 });
          expect(r, `rest ${rest} ${twist ? 'S' : 'P'} amp ${amp}`).toBeLessThan(0.02);
        }
      }
    }
  });

  it('sends back under 2% of a straight push wave or a small shake wave over the whole field (3% of a full-size shake)', { timeout: 120000 }, () => {
    // At full size the field's real springs shake a little along as well as across; the layer's are linear.
    for (const [kind, rest, amp, limit] of [
      ['push', 0.5, 0.3, 0.02],
      ['push', 0, 0.3, 0.02],
      ['shake', 0.5, 0.01, 0.02],
      ['shake', 0.5, 0.3, 0.03],
    ] as const) {
      const r = pulseReflection(kind, rest, amp);
      expect(r, `${kind} rest ${rest} amp ${amp}`).toBeLessThan(limit);
    }
  });

  it('sends back under 2% of the waves from a grab let go (shear and compression together)', { timeout: 120000 }, () => {
    for (const [rest, hold] of [
      [0.5, 5],
      [0.5, 40],
      [0, 5],
    ] as const) {
      const r = grabReflection(rest, hold);
      expect(r, `rest ${rest} hold ${hold}`).toBeLessThan(0.02);
    }
  });

  it('with Edges: Fixed, reflects the ring instead (and a body clamped mid-ring is put at rest)', () => {
    const n = 32;
    const N = new SpringNet(n, { rest: 0.5, dt: 0.1 });
    N.hit(N.lo + n / 2, N.lo + n / 2, 0.5, 1.5);
    while (N.time < 13) N.step();
    N.setMask(null, true);
    const ring = N.at(-1, 5);
    expect(N.ux[ring]).toBe(0);
    expect(N.vx[ring]).toBe(0);
    const e = N.energy();
    while (N.time < 80) N.step();
    expect(N.ux[ring]).toBe(0);
    // Nothing leaves: the energy stays, and the field keeps moving.
    expect(Math.abs(N.energy() / e - 1)).toBeLessThan(0.01);
    expect(N.visibleStats().kinetic).toBeGreaterThan(0.05 * e);
  });
});

describe('spring net: clamps and grabbing', () => {
  it('never moves a clamped body', () => {
    const n = 48;
    const N = new SpringNet(n, { rest: 0.5, dt: 0.1 });
    N.setMask(gridMask(presetMask('double', n), n, false));
    N.pulse(N.lo + 5, 0.3, 1.5, 'push');
    N.pulse(N.lo + 9, 0.3, 1.5, 'shake');
    const wall = N.lo + Math.floor(0.4 * n);
    N.hit(wall + 2, N.lo + 10, 0.8, 1.5);
    N.hit(wall - 2, N.lo + 30, 0.8, 1.5, true);
    expect(N.grab(N.at(Math.floor(0.4 * n), 0))).toBe(false);
    let moved = 0;
    let clamped = 0;
    for (let s = 0; s < 600; s++) {
      N.step();
      for (let c = 0; c < N.mask.length; c++) {
        if (!N.mask[c]) continue;
        if (s === 0) clamped++;
        moved = Math.max(moved, Math.abs(N.ux[c]) + Math.abs(N.uy[c]) + Math.abs(N.vx[c]) + Math.abs(N.vy[c]));
      }
    }
    expect(clamped).toBeGreaterThan(n);
    expect(moved).toBe(0);
  });

  it('seals a wall drawn to the edge: no wave gets round its ends through the border', () => {
    const n = 32;
    const wall: Stroke = { clamp: true, brush: 1, points: [[0.5, 0], [0.5, 0.99999]] };
    const N = new SpringNet(n, { rest: 0.5, dt: 0.1 });
    N.setMask(gridMask(clampMask('empty', [wall], n), n, false));
    N.pulse(N.lo + 6, 0.3, 1.5, 'push');
    N.hit(N.lo + 8, N.lo + 2, 0.5, 1.5);
    const wx = N.lo + Math.floor(0.5 * n);
    let behind = 0;
    while (N.time < 80) {
      N.step();
      for (let j = 0; j < N.nx; j++) for (let i = wx + 1; i < N.nx; i++) behind = Math.max(behind, Math.abs(N.ux[j * N.nx + i]) + Math.abs(N.uy[j * N.nx + i]));
    }
    expect(behind).toBe(0);
  });

  it('holds a grabbed body where it is pulled (at most GRAB_MAX), and stays bounded after letting go', { timeout: 60000 }, () => {
    for (const rest of [0, 0.5, 0.9]) {
      const n = 32;
      const N = new SpringNet(n, { rest, dt: 0.05 });
      const c = N.at(16, 16);
      expect(N.grab(c)).toBe(true);
      N.drag(10, 4);
      for (let s = 0; s < 400; s++) N.step();
      expect(Math.hypot(N.ux[c], N.uy[c])).toBeCloseTo(GRAB_MAX, 2);
      N.release();
      expect(N.grabbedBody).toBe(-1);
      let worst = 0;
      let peakKe = 0;
      for (let s = 0; s < 6000; s++) {
        N.step();
        if (s % 20 === 0) {
          worst = Math.max(worst, maxDisp(N));
          peakKe = Math.max(peakKe, N.visibleStats().kinetic);
        }
      }
      expect(Number.isFinite(worst)).toBe(true);
      expect(worst).toBeLessThan(GRAB_MAX + 0.5);
      // The wobble leaves through the absorbing border.
      expect(N.visibleStats().kinetic).toBeLessThan(0.01 * peakKe);
    }
  });

  it('stays bounded over a long run of hits, pulses and grabs (40k steps), and calms down', { timeout: 60000 }, () => {
    for (const rest of [0, 0.9]) {
      const N = new SpringNet(24, { rest, dt: LEVELS.few.dt * 2 });
      let worst = 0;
      let input = 0;
      let e35 = 0;
      for (let s = 0; s < 40_000; s++) {
        if (s % 4000 === 0 && s < 30_000) {
          const e = N.energy();
          N.hit(N.lo + ((s / 100) % 24), N.lo + 12, 1, 1.2, s % 8000 === 0);
          N.pulse(N.lo + 4, 0.3, 1.2, s % 8000 === 0 ? 'shake' : 'push');
          input += N.energy() - e;
        }
        if (s === 10_000) {
          N.grab(N.at(5, 5));
          N.drag(-3, 2);
        }
        if (s === 11_000) N.release();
        N.step();
        if (s % 100 === 0) worst = Math.max(worst, maxDisp(N));
        if (s === 35_000) e35 = N.energy();
      }
      expect(Number.isFinite(worst)).toBe(true);
      expect(worst).toBeLessThan(GRAB_MAX + 0.5);
      // What is left is a slow tail (slow lattice ripples, and a long-held grab relaxing in an open net),
      // a small part of what went in, and still going.
      expect(N.energy()).toBeLessThan(1e-3 * input);
      expect(N.energy()).toBeLessThan(e35);
    }
  });
});

describe('clamps', () => {
  it('builds the grid mask: the frame, Fixed clamping all outside the field, and clamps at the edge run on to the frame', () => {
    const n = 32;
    const nx = gridSize(n);
    const lo = BORDER + 1;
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
    // Below the bottom-row clamp, every border body down to the frame is clamped.
    for (let j = 0; j < lo; j++) expect(free[j * nx + lo + 5]).toBe(255);
    expect(free[(lo - 1) * nx + lo + 6]).toBe(0);
    expect(free[(lo + 10) * nx + lo + 10]).toBe(255);
    // Fixed: every body outside the visible field.
    expect(fixed[(lo - 1) * nx + lo + 6]).toBe(255);
    expect(fixed[(lo + 3) * nx + lo + n]).toBe(255);
    expect(fixed[5 * nx + 7]).toBe(255);
    expect(free[(lo + 3) * nx + lo + n]).toBe(0);
    expect(countClamped(fixed)).toBe(nx * nx - n * n + 2);
    // The net clamps the same bodies.
    const N = new SpringNet(n);
    N.setMask(fixed, true);
    expect(countClamped(N.mask)).toBe(countClamped(fixed));
  });

  it('draws 8-connected lines that no spring crosses', () => {
    const n = 20;
    const mask = new Uint8Array(n * n);
    line(0, 0, 19, 13, (i, j) => (mask[j * n + i] = 1));
    // Flood fill from the top-left corner over the springs (4 neighbours): it must not reach the bottom-right.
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

  it('keeps strokes across grid sizes, with the brush in bodies', () => {
    const s: Stroke = { clamp: true, brush: 3, points: [[0.2, 0.5], [0.8, 0.5]] };
    for (const n of [24, 48, 96]) {
      const m = new Uint8Array(n * n);
      drawStroke(m, n, s);
      const len = Math.floor(0.8 * n) - Math.floor(0.2 * n) + 3;
      expect(countClamped(m)).toBe(3 * len);
    }
    const open: Stroke = { clamp: false, brush: 1, points: [[0.5, 0.5]] };
    expect(countClamped(clampMask('empty', [s, open], 24))).toBe(3 * (Math.floor(0.8 * 24) - Math.floor(0.2 * 24) + 3) - 1);
  });

  it('builds the slit presets with openings of the stated size, clear of the pulse source', () => {
    for (const level of Object.values(LEVELS)) {
      const n = level.n;
      const { gap, dGap } = slitSizes(n);
      expect(gap).toBeGreaterThanOrEqual(6);
      expect(countClamped(presetMask('slit', n))).toBe(n - gap);
      expect(countClamped(presetMask('double', n))).toBe(n - 2 * dGap);
      expect(countClamped(presetMask('empty', n))).toBe(0);
      // The straight pulse (cut off 3σ either side of its centre) starts clear of the wall.
      expect(sourceCol(level.sigma) + Math.ceil(3 * level.sigma)).toBeLessThan(Math.floor(0.4 * n));
    }
  });
});

/** A wall of clamped bodies `thick` wide at column wx, top to bottom (through the border to the frame), on an n-field. */
function wallMask(n: number, wx: number, thick = 1): Uint8Array {
  const vis = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let t = 0; t < thick; t++) vis[j * n + wx + t] = 1;
  return gridMask(vis, n, false);
}

/**
 * How much of a straight pulse a full-height wall sends back: the net with the wall against the
 * same net without it, the largest difference anywhere left of the wall (3 columns clear of it,
 * every row) until the reflection has crossed back to the source, over the incoming wave's largest
 * displacement there.
 */
function wallReflection(kind: PulseKind, rest: number, absorb: number): number {
  const n = 64;
  const wx = 40;
  const sigma = 1.5;
  const src = sourceCol(sigma);
  const A = new SpringNet(n, { rest, dt: 0.1, absorb });
  const B = new SpringNet(n, { rest, dt: 0.1 });
  A.setMask(wallMask(n, wx), false);
  A.pulse(A.lo + src, 0.15, sigma, kind);
  B.pulse(B.lo + src, 0.15, sigma, kind);
  const T = (2 * wx + 10) / (kind === 'push' ? 1 : shearRatio(rest));
  let err = 0;
  let inc = 0;
  while (A.time < T) {
    A.step();
    B.step();
    for (let j = 0; j < n; j++) {
      for (let i = src + 6; i < wx - 3; i++) {
        const c = A.at(i, j);
        err = Math.max(err, Math.hypot(A.ux[c] - B.ux[c], A.uy[c] - B.uy[c]));
        inc = Math.max(inc, Math.hypot(B.ux[c], B.uy[c]));
      }
    }
  }
  return err / inc;
}

/**
 * The steady wave's complex amplitude along row j (every visible column), by demodulating over
 * `periods` periods from now at the drive's frequency; and the largest displacement meanwhile.
 */
function demodulate(N: SpringNet, j: number, periods: number): { amp: number[]; phase: number[]; peak: number } {
  const w = N.wave!;
  const K = w.kind === 'push' ? 1 : 1 - N.rest;
  const omega = 2 * Math.sqrt(K) * Math.sin(Math.PI / w.wavelength);
  const re = new Float64Array(N.n);
  const im = new Float64Array(N.n);
  const T = ((2 * Math.PI) / omega) * periods;
  const t0 = N.time;
  let peak = 0;
  while (N.time < t0 + T - 1e-9) {
    N.step();
    for (let i = 0; i < N.n; i++) {
      const c = N.at(i, j);
      const u = w.kind === 'push' ? N.ux[c] : N.uy[c];
      re[i] += u * Math.cos(omega * N.time) * N.dt;
      im[i] += u * Math.sin(omega * N.time) * N.dt;
    }
    peak = Math.max(peak, maxDisp(N));
  }
  return { amp: [...re].map((r, i) => (2 * Math.hypot(r, im[i])) / T), phase: [...re].map((r, i) => Math.atan2(im[i], r)), peak };
}

/** Wavelength (bodies) from the phase slope of a demodulated wave over columns a..b. */
function measuredWavelength(phase: number[], a: number, b: number): number {
  const p = phase.slice();
  for (let i = 1; i < p.length; i++) {
    while (p[i] - p[i - 1] > Math.PI) p[i] -= 2 * Math.PI;
    while (p[i] - p[i - 1] < -Math.PI) p[i] += 2 * Math.PI;
  }
  return (2 * Math.PI * (b - a)) / Math.abs(p[b] - p[a]);
}

describe('spring net: wall absorption', () => {
  it('at 0 is the hard, pinned wall: the same motion to the last bit as a net never given absorption', () => {
    const n = 32;
    const run = (absorbFirst: boolean) => {
      const N = new SpringNet(n, { rest: 0.5, dt: 0.1, absorb: absorbFirst ? 1 : undefined });
      N.setMask(gridMask(presetMask('double', n), n, false));
      if (absorbFirst) N.absorb = 0;
      N.pulse(N.lo + 5, 0.15, 1.5, 'push');
      N.hit(N.lo + 20, N.lo + 6, 0.5, 1.5);
      for (let s = 0; s < 600; s++) N.step();
      return N;
    };
    const a = run(false);
    const b = run(true);
    expect(a.absorb).toBe(0);
    expect(Array.from(b.ux)).toEqual(Array.from(a.ux));
    expect(Array.from(b.vy)).toEqual(Array.from(a.vy));
    expect(Math.min(...a.mass)).toBe(1);
  });

  it('at 0 moves exactly as the net did before wall absorption existed (checksums from that code)', () => {
    // Weighted sums of ux and vy, and the energy, after 600 steps of a double slit with a shake and a push
    // pulse, a hit and a grab let go, from the net as it was before absorption and continuous waves were added.
    const golden: Record<string, [number, number, number]> = {
      'false 0': [-1989.8008849192506, 15.498760920844779, 0.0706575835550909],
      'false 0.5': [-1291.6722432659762, -27.407020677306956, 0.14546375359624222],
      'true 0': [-77.4668193300641, 18.640987956619522, 3.874261445489969],
      'true 0.5': [1363.1377882735642, 154.92648579444295, 3.508427050196464],
    };
    const n = 32;
    for (const fixed of [false, true]) {
      for (const rest of [0, 0.5]) {
        const N = new SpringNet(n, { rest, dt: 0.1, fixed });
        N.setMask(gridMask(presetMask('double', n), n, fixed), fixed);
        N.pulse(N.lo + 5, 0.15, 1.5, 'shake');
        N.pulse(N.lo + 4, 0.15, 1.5, 'push');
        N.hit(N.lo + 20, N.lo + 6, 0.5, 1.5);
        N.grab(N.at(25, 25));
        N.drag(0.5, 0.2);
        for (let s = 0; s < 600; s++) {
          N.step();
          if (s === 200) N.release();
        }
        let sx = 0;
        let sy = 0;
        for (let c = 0; c < N.ux.length; c++) {
          sx += N.ux[c] * ((c % 97) + 1);
          sy += N.vy[c] * ((c % 89) + 1);
        }
        const g = golden[`${fixed} ${rest}`];
        [sx, sy, N.energy()].forEach((v, k) => expect(Math.abs(v - g[k]), `fixed ${fixed} rest ${rest} #${k}`).toBeLessThan(1e-10 * Math.abs(g[k])));
      }
    }
  });

  it('the Wall absorption control is even: at s about 1 − s of a head-on wave bounces back', { timeout: 120000 }, () => {
    for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      const r = reflectionTable(absorbFromControl(s));
      expect(Math.abs(r - (1 - s * (1 - 0.023))), `s ${s}`).toBeLessThan(1e-9);
    }
    expect(absorbFromControl(0)).toBe(0);
    expect(absorbFromControl(1)).toBe(1);
    // Measured against the table: a quarter, half and three quarters of the way.
    for (const s of [0.25, 0.5, 0.75]) {
      const hard = wallReflection('push', 0.5, 0);
      const r = wallReflection('push', 0.5, absorbFromControl(s)) / hard;
      expect(Math.abs(r - (1 - s)), `s ${s}: ${r}`).toBeLessThan(0.06);
    }
  });

  it('at full absorption sends back under 3% of a push or shake wave meeting a wall head-on (hard: over 70%)', { timeout: 120000 }, () => {
    for (const [kind, rest] of [
      ['push', 0.5],
      ['shake', 0.5],
      ['push', 0],
      ['shake', 0.9],
    ] as const) {
      const r = wallReflection(kind, rest, 1);
      expect(r, `${kind} rest ${rest}`).toBeLessThan(0.03);
    }
    expect(wallReflection('push', 0.5, 0)).toBeGreaterThan(0.7);
    expect(wallReflection('shake', 0.5, 0)).toBeGreaterThan(0.7);
  });

  it('still blocks: nothing gets through a 1- or 3-body wall, and a slit still passes about as much as a hard one', () => {
    const n = 32;
    for (const thick of [1, 3]) {
      const N = new SpringNet(n, { rest: 0.5, dt: 0.1, absorb: 1 });
      N.setMask(wallMask(n, 16, thick));
      N.pulse(N.lo + 5, 0.15, 1.5, 'push');
      N.pulse(N.lo + 8, 0.15, 1.5, 'shake');
      // (A hit reaches 4σ: 6 bodies here, so keep it that far from the wall.)
      N.hit(N.lo + 9, N.lo + 4, 0.5, 1.5);
      let behind = 0;
      while (N.time < 80) {
        N.step();
        for (let j = 0; j < N.nx; j++) for (let i = N.lo + 16 + thick; i < N.nx; i++) behind = Math.max(behind, Math.abs(N.ux[j * N.nx + i]) + Math.abs(N.uy[j * N.nx + i]));
      }
      expect(behind).toBe(0);
    }
    // Kinetic energy that came through a single slit, hard and soft.
    const through = (absorb: number) => {
      const m = 48;
      const N = new SpringNet(m, { rest: 0.5, dt: 0.05, absorb });
      N.setMask(gridMask(presetMask('slit', m), m, false));
      N.pulse(N.lo + 5, 0.15, 1.5, 'push');
      let best = 0;
      while (N.time < 30) {
        N.step();
        let ke = 0;
        for (let j = 0; j < m; j++) for (let i = 21; i < m; i++) ke += N.mass[N.at(i, j)] * (N.vx[N.at(i, j)] ** 2 + N.vy[N.at(i, j)] ** 2);
        best = Math.max(best, ke);
      }
      return best;
    };
    const ratio = through(1) / through(0);
    expect(ratio).toBeGreaterThan(0.75);
    expect(ratio).toBeLessThan(1.05);
  });

  it('only takes energy out: in a closed box (Edges: Fixed) with soft walls the energy never rises, and dies away', { timeout: 60000 }, () => {
    for (const absorb of [0.3, 1]) {
      for (const rest of [0, 0.5, 0.9]) {
        const lv = LEVELS.few;
        const N = new SpringNet(24, { rest, dt: lv.dt * 2, fixed: true, absorb });
        N.setMask(gridMask(presetMask('double', 24), 24, true), true);
        N.hit(N.lo + 5, N.lo + 12, lv.hitAmp, lv.sigma);
        N.hit(N.lo + 15, N.lo + 6, lv.hitAmp, lv.sigma, true);
        N.pulse(N.lo + 4, 0.15, lv.sigma, 'shake');
        expect(Math.hypot(...N.momentum())).toBeLessThan(0.1);
        const e0 = N.energy();
        let low = e0;
        let rise = 0;
        for (let s = 0; s < 8000; s++) {
          N.step();
          if (s % 10 === 0) {
            const e = N.energy();
            rise = Math.max(rise, (e - low) / e0);
            low = Math.min(low, e);
          }
        }
        expect(rise, `absorb ${absorb} rest ${rest}`).toBeLessThan(1e-9);
        expect(N.energy() / e0, `absorb ${absorb} rest ${rest}`).toBeLessThan(0.3);
      }
    }
  });

  it('hits next to soft walls have zero net momentum, and strong hits stay bounded at MAX_DT', () => {
    const n = 24;
    for (const rest of [0, 0.9]) {
      const N = new SpringNet(n, { rest, dt: MAX_DT, absorb: 1 });
      N.setMask(gridMask(presetMask('slit', n), n, false));
      const wall = Math.floor(0.4 * n);
      N.hit(N.lo + wall + 1, N.lo + 3, 1.2, 1.2);
      expect(Math.hypot(...N.momentum())).toBeLessThan(1e-12);
      N.hit(N.lo + wall - 1, N.lo + 18, 1.2, 1.2, true);
      expect(Math.hypot(...N.momentum())).toBeLessThan(1e-12);
      let worst = 0;
      for (let s = 0; s < 3000; s++) {
        N.step();
        if (s % 50 === 0) worst = Math.max(worst, maxDisp(N));
      }
      expect(Number.isFinite(worst)).toBe(true);
      expect(worst).toBeLessThan(2);
    }
  });
});

describe('spring net: continuous waves', () => {
  const n = 48;
  const lv = LEVELS.many;
  const start = (kind: PulseKind, rest: number, wavelength: number, absorb = 0, preset?: 'slit' | 'double', wall?: number) => {
    const N = new SpringNet(n, { rest, dt: 0.1, absorb });
    if (preset) N.setMask(gridMask(presetMask(preset, n), n, false));
    if (wall !== undefined) N.setMask(wallMask(n, wall));
    N.setWave({ kind, wavelength, amp: lv.pulseAmp, col: N.lo + sourceCol(lv.sigma) });
    return N;
  };
  /** Long enough to ramp up and fill the field (and the border) at speed c. */
  const fill = (c: number) => (2.5 * n) / c + 40;

  it('runs at the wavelength asked for (within 2%), at a steady amplitude, for push and shake at rest length 0 and 0.5 (λ 8 and 24)', { timeout: 120000 }, () => {
    for (const kind of ['push', 'shake'] as const) {
      for (const rest of [0, 0.5]) {
        for (const lam of [8, 24]) {
          const N = start(kind, rest, lam);
          const c = kind === 'push' ? 1 : shearRatio(rest);
          while (N.time < fill(c)) N.step();
          const src = sourceCol(lv.sigma);
          for (const j of [n / 2, 2]) {
            const d = demodulate(N, j, 4);
            const a = src + 4;
            const b = n - 8;
            const lm = measuredWavelength(d.phase, a, b);
            expect(Math.abs(lm / lam - 1), `${kind} rest ${rest} λ ${lam}: measured ${lm}`).toBeLessThan(0.02);
            const amps = d.amp.slice(a, b + 1);
            expect(Math.min(...amps) / lv.pulseAmp, `${kind} rest ${rest} λ ${lam}`).toBeGreaterThan(0.97);
            expect(Math.max(...amps) / lv.pulseAmp, `${kind} rest ${rest} λ ${lam}`).toBeLessThan(1.03);
            // A one-way source: next to nothing goes left of it.
            expect(Math.max(...d.amp.slice(0, src - 1)) / lv.pulseAmp).toBeLessThan(0.02);
          }
        }
      }
    }
  });

  it('keeps its wavelength in bodies when the rest length changes while it runs', { timeout: 60000 }, () => {
    const N = start('shake', 0.5, 12);
    while (N.time < fill(shearRatio(0.5))) N.step();
    N.rest = 0;
    while (N.time < 2 * fill(shearRatio(0.5))) N.step();
    const d = demodulate(N, n / 2, 4);
    expect(Math.abs(measuredWavelength(d.phase, 9, n - 8) / 12 - 1)).toBeLessThan(0.02);
  });

  it('ramps on without a spike, does not grow over a long run, and switching off leaves the field calm', { timeout: 120000 }, () => {
    for (const kind of ['push', 'shake'] as const) {
      const N = start(kind, 0.5, 12, 1, 'double');
      let ramp = 0;
      while (N.time < 300) {
        N.step();
        if (N.steps % 2 === 0) ramp = Math.max(ramp, maxDisp(N));
      }
      let late = 0;
      while (N.time < 1200) {
        N.step();
        if (N.steps % 10 === 0) late = Math.max(late, maxDisp(N));
      }
      // Through a double slit the field adds up to a little more than the wave itself here and there.
      expect(ramp).toBeLessThan(1.5 * lv.pulseAmp);
      expect(late).toBeLessThan(1.02 * ramp);
      expect(late).toBeGreaterThan(0.9 * lv.pulseAmp);
      N.setWave(null);
      expect(N.wave).toBe(null);
      expect(N.driving).toBe(true);
      let off = 0;
      const t0 = N.time;
      const period = (2 * Math.PI) / (2 * Math.sqrt(kind === 'push' ? 1 : 0.5) * Math.sin(Math.PI / 12));
      while (N.time < t0 + WAVE_RAMP_PERIODS * period + 1) {
        N.step();
        off = Math.max(off, maxDisp(N));
      }
      expect(N.driving).toBe(false);
      expect(off).toBeLessThan(1.02 * late);
      while (N.time < t0 + 400) N.step();
      expect(maxDisp(N), kind).toBeLessThan(0.02 * lv.pulseAmp);
    }
  });

  it('at full absorption, a wall sends back under 5% of the shortest continuous wave (8 bodies) and under 2% at 16', { timeout: 120000 }, () => {
    for (const kind of ['push', 'shake'] as const) {
      for (const [lam, limit] of [
        [8, 0.05],
        [16, 0.02],
      ] as const) {
        const N = start(kind, 0.5, lam, 1, undefined, 36);
        while (N.time < fill(kind === 'push' ? 1 : shearRatio(0.5))) N.step();
        const d = demodulate(N, n / 2, 6);
        const amps = d.amp.slice(sourceCol(lv.sigma) + 4, 31);
        const hi = Math.max(...amps);
        const lo = Math.min(...amps);
        // Incident plus reflected: the standing-wave ripple (max − min)/(max + min) is the reflection.
        expect((hi - lo) / (hi + lo), `${kind} λ ${lam}`).toBeLessThan(limit);
      }
    }
  });

  it('calm() restarts a wave that is on from nothing; stopWave() ends it at once', () => {
    const N = start('push', 0.5, 12);
    for (let s = 0; s < 300; s++) N.step();
    N.calm();
    expect(maxDisp(N)).toBe(0);
    N.step();
    expect(maxDisp(N)).toBeLessThan(1e-4);
    expect(N.wave?.kind).toBe('push');
    N.stopWave();
    expect(N.driving).toBe(false);
    N.calm();
    for (let s = 0; s < 100; s++) N.step();
    expect(maxDisp(N)).toBe(0);
  });
});
