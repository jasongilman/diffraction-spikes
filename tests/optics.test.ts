import { describe, expect, it } from 'vitest';
import { designCassegrain, reflect, traceRay, normalize, type Vec3 } from '../src/view3d/optics';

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
});
