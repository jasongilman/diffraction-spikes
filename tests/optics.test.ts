import { describe, expect, it } from 'vitest';
import { BoxGeometry } from 'three';
import { PRESETS } from '../src/config/presets';
import { expandPairs } from '../src/config/parse';
import type { Strut } from '../src/config/types';
import {
  DIFFRACTION_3D,
  designCassegrain,
  diffractedRays,
  reflect,
  spiderPlaneZ,
  strutFrame,
  traceRay,
  normalize,
  vaneSpan,
  type Vec3,
} from '../src/view3d/optics';
import { spikeStripPositions, vaneGeometry } from '../src/view3d/telescope';

const DEG = Math.PI / 180;
const last = (pts: Vec3[]): Vec3 => pts[pts.length - 1];

describe('Cassegrain optics', () => {
  for (const obstruction of [0.25, 0.32, 0.33, 0.45]) {
    const d = designCassegrain({ obstruction });
    const R = d.apertureRadius;

    it(`brings on-axis rays to one focus (obstruction ${obstruction})`, () => {
      for (const r of [obstruction + 0.01, 0.5, 0.7, 0.9, 0.999]) {
        for (const phi of [0, 37, 120, 250]) {
          const path = traceRay(d, r * Math.cos(phi * DEG), r * Math.sin(phi * DEG));
          expect(path.hitSensor).toBe(true);
          expect(path.points).toHaveLength(5);
          const p = last(path.points);
          expect(Math.hypot(p.x, p.y)).toBeLessThan(1e-6 * R);
          expect(Math.abs(p.z - d.focusZ)).toBeLessThan(1e-9);
        }
      }
    });

    it(`sizes the secondary to the obstruction (obstruction ${obstruction})`, () => {
      expect(Math.abs(d.secondaryRadius - obstruction * R)).toBeLessThan(0.05 * obstruction * R);
      expect(d.secondaryZ).toBeGreaterThan(0);
      expect(d.secondaryZ).toBeLessThan(d.primaryFocalLength);
      expect(d.focusZ).toBeLessThan(0);
      expect(d.secondaryConic).toBeLessThan(-1);
      // The marginal ray's footprint on the secondary is the secondary's radius.
      const rim = traceRay(d, 0.999999, 0);
      expect(rim.hitSensor).toBe(true);
      expect(Math.hypot(rim.points[3].x, rim.points[3].y)).toBeCloseTo(d.secondaryRadius, 4);
    });

    it(`blocks rays inside the obstruction (obstruction ${obstruction})`, () => {
      expect(traceRay(d, 0, obstruction * 0.5).hitSensor).toBe(false);
      expect(traceRay(d, 1.05, 0).hitSensor).toBe(false);
    });
  }

  it('lands tilted rays along the tilt direction, further for larger tilts', () => {
    const d = designCassegrain({ obstruction: 0.33 });
    for (const phi of [0, 30, 90, 135, 200, 300]) {
      const t = { x: Math.cos(phi * DEG), y: Math.sin(phi * DEG) };
      // Launch from points on the line perpendicular to t (like a strut whose
      // diffraction tilts rays along its normal), both sides of the axis.
      for (const rho of [0.5, -0.7]) {
        const px = -t.y * rho;
        const py = t.x * rho;
        let prev = 0;
        for (const deg of [0.25, 0.5, 1]) {
          for (const sign of [1, -1]) {
            const path = traceRay(d, px, py, sign * deg * DEG, t.x, t.y);
            expect(path.hitSensor).toBe(true);
            const p = last(path.points);
            const along = p.x * t.x + p.y * t.y;
            const across = -p.x * t.y + p.y * t.x;
            expect(Math.sign(along)).toBe(sign);
            expect(Math.abs(Math.atan2(across, Math.abs(along)))).toBeLessThan(0.5 * DEG);
            if (sign === 1) {
              expect(along).toBeGreaterThan(prev);
              prev = along;
            }
          }
        }
      }
      // A full ring of rays at an exaggerated 4 degrees: aberrations (coma,
      // field curvature) blur individual rays but the centroid stays on ±t.
      let cx = 0;
      let cy = 0;
      let n = 0;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * 2 * Math.PI;
        const path = traceRay(d, 0.6 * Math.cos(a), 0.6 * Math.sin(a), 4 * DEG, t.x, t.y);
        expect(path.hitSensor).toBe(true);
        const p = last(path.points);
        cx += p.x;
        cy += p.y;
        n++;
      }
      const along = (cx * t.x + cy * t.y) / n;
      const across = (-cx * t.y + cy * t.x) / n;
      expect(along).toBeGreaterThan(0);
      expect(Math.abs(Math.atan2(across, along))).toBeLessThan(0.5 * DEG);
    }
  });

  it('reflection preserves unit length and mirrors about the normal', () => {
    const cases: [Vec3, Vec3][] = [
      [{ x: 0, y: 0, z: -1 }, { x: 0.3, y: -0.2, z: 1 }],
      [normalize({ x: 0.1, y: 0.7, z: -0.5 }), { x: -2, y: 1, z: 3 }],
      [normalize({ x: -0.4, y: 0.2, z: 0.9 }), { x: 0, y: 0, z: 5 }],
    ];
    for (const [dIn, n] of cases) {
      const out = reflect(dIn, n);
      expect(Math.hypot(out.x, out.y, out.z)).toBeCloseTo(1, 12);
      // Angle of incidence equals angle of reflection.
      const un = normalize(n);
      const cin = dIn.x * un.x + dIn.y * un.y + dIn.z * un.z;
      const cout = out.x * un.x + out.y * un.y + out.z * un.z;
      expect(cout).toBeCloseTo(-cin, 12);
    }
  });

  describe("the scene's diffracted rays (back focus 0.6)", () => {
    const struts: Strut[] = [
      ...PRESETS.hubble.config.struts,
      ...PRESETS.tri.config.struts,
      ...PRESETS.roman.config.struts,
      ...expandPairs({ pairs: 4, splay: 30, separation: 0.4, rotation: 10, width: 0.03 }),
      { angle: 30, width: 0.03, offset: 0.4 },
      { angle: 150, width: 0.03, offset: -0.2 },
      { angle: 247, width: 0.1, offset: 0.85 },
    ];
    for (const obstruction of [0, 0.1, 0.2, 0.33, 0.6, 0.9]) {
      it(`reach the sensor on the ±n line (obstruction ${obstruction})`, () => {
        const d = designCassegrain({ obstruction, backFocus: DIFFRACTION_3D.backFocus });
        const housing = Math.max(d.secondaryRadius, obstruction) + 0.005;
        const startZ = spiderPlaneZ(d) + 1;
        for (const s of struts) {
          const r = diffractedRays(d, s, housing, startZ);
          expect(r.paths).toHaveLength(6);
          expect(r.tilt).toBeGreaterThan(0);
          expect(r.tilt).toBeLessThanOrEqual(DIFFRACTION_3D.maxTilt + 1e-12);
          const { nx, ny } = strutFrame(s);
          r.paths.forEach((path, k) => {
            expect(path.hitSensor).toBe(true);
            const p = last(path.points);
            expect(Math.abs(p.z - d.focusZ)).toBeLessThan(1e-9);
            const along = p.x * nx + p.y * ny;
            const across = -p.x * ny + p.y * nx;
            // Paths alternate +tilt, −tilt.
            expect(Math.sign(along)).toBe(k % 2 === 0 ? 1 : -1);
            // Off-axis aberrations (coma) of the exaggerated tilt push individual
            // rays slightly sideways, by at most a few per cent of the reach.
            expect(Math.abs(across)).toBeLessThan(0.012);
            expect(Math.abs(Math.atan2(across, Math.abs(along)))).toBeLessThan(2.5 * DEG);
          });
          // Launch points lie on the vane.
          for (const q of r.launches) {
            const { ux, uy } = strutFrame(s);
            expect(Math.abs(q.x * nx + q.y * ny - s.offset)).toBeLessThan(1e-9);
            expect(q.x * ux + q.y * uy).toBeGreaterThan(0);
            expect(Math.hypot(q.x, q.y)).toBeLessThanOrEqual(1);
          }
        }
      });
    }
  });
});

describe('telescope geometry', () => {
  it('vaneSpan is null when the vane lies outside the tube', () => {
    expect(vaneSpan({ angle: 0, width: 0.02, offset: 1.2 }, 0.3)).toBeNull();
    expect(vaneSpan({ angle: 0, width: 0.02, offset: 0 }, 0.3)).toEqual({ s0: 0.3, s1: expect.closeTo(1.03, 9) });
  });

  it('vaneGeometry honours angle, width and offset', () => {
    const s: Strut = { angle: 30, width: 0.05, offset: 0.3 };
    const d = designCassegrain({ obstruction: 0.33 });
    const g = vaneGeometry(s, d, 0.335)!;
    expect(g).toBeInstanceOf(BoxGeometry);
    const { ux, uy, nx, ny } = strutFrame(s);
    const span = vaneSpan(s, 0.335)!;
    const mid = (span.s0 + span.s1) / 2;
    const pos = g.getAttribute('position');
    let cx = 0;
    let cy = 0;
    let maxU = -Infinity;
    let minU = Infinity;
    let maxN = -Infinity;
    let minN = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      cx += x / pos.count;
      cy += y / pos.count;
      maxU = Math.max(maxU, x * ux + y * uy);
      minU = Math.min(minU, x * ux + y * uy);
      maxN = Math.max(maxN, x * nx + y * ny);
      minN = Math.min(minN, x * nx + y * ny);
      expect(pos.getZ(i)).toBeCloseTo(spiderPlaneZ(d), 1);
    }
    expect(cx).toBeCloseTo(s.offset * nx + mid * ux, 5);
    expect(cy).toBeCloseTo(s.offset * ny + mid * uy, 5);
    expect(maxU - minU).toBeCloseTo(span.s1 - span.s0, 5); // long axis along u
    expect(maxN - minN).toBeCloseTo(Math.max(s.width, 0.008), 5); // thickness across
    expect((maxN + minN) / 2).toBeCloseTo(s.offset, 5);
  });

  it('sensor spike strips run along the vane normal', () => {
    const s: Strut = { angle: 30, width: 0.02, offset: 0.2 };
    const p = spikeStripPositions(s, 0.4, 0.01, -0.6);
    expect(p).toHaveLength(18);
    const { ux, uy, nx, ny } = strutFrame(s);
    for (let i = 0; i < p.length; i += 3) {
      const along = p[i] * nx + p[i + 1] * ny;
      const across = p[i] * ux + p[i + 1] * uy;
      expect(Math.abs(Math.abs(along) - 0.4)).toBeLessThan(1e-9);
      expect(Math.abs(Math.abs(across) - 0.01)).toBeLessThan(1e-9);
      expect(p[i + 2]).toBe(-0.6);
    }
  });
});
