import { describe, expect, it } from 'vitest';
import {
  FOCAL,
  STRUT_SCENE,
  STRUT_WIDTH,
  beamRadius,
  fanHalfAngle,
  fanReach,
  fanShape,
  spreadLambdaD,
  strutAxes,
  wavefrontPositions,
  type Vec3,
} from '../src/view3d/strutFan';
import { computePsf } from '../src/physics/psf';

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
/** Pupil (x, y) of a world point: world z is pupil x, world y is pupil y. */
const pupil = (v: Vec3) => ({ px: v.z, py: v.y });

describe('the fan', () => {
  it('reaches λ/w on the screen, at 64 λ/D per image radius', () => {
    expect(spreadLambdaD(0.05)).toBeCloseTo(40);
    expect(fanReach(0.05)).toBeCloseTo(40 / 64);
    expect(fanReach(0.1)).toBeCloseTo(20 / 64);
    // Never past the image's edge.
    expect(fanReach(STRUT_WIDTH.min)).toBeLessThanOrEqual(STRUT_SCENE.imageRadius);
    expect(fanReach(0.01)).toBe(STRUT_SCENE.imageRadius);
    expect(Math.tan(fanHalfAngle(0.05)) * FOCAL).toBeCloseTo(fanReach(0.05));
  });

  it('opens wider for a thinner strut', () => {
    expect(fanHalfAngle(0.04)).toBeGreaterThan(fanHalfAngle(0.08));
    expect(fanHalfAngle(0.08)).toBeGreaterThan(fanHalfAngle(0.3));
  });

  for (const angle of [0, 30, 90, 137]) {
    it(`spreads along the strut's normal only (strut at ${angle}°)`, () => {
      const { ux, uy, nx, ny } = strutAxes(angle);
      const f = fanShape(angle, 0.05);
      // The spike lies on the screen along ±n, through the axis.
      for (const p of f.spike) {
        const { px, py } = pupil(p);
        expect(p.x).toBe(STRUT_SCENE.screenX);
        expect(px * ux + py * uy).toBeCloseTo(0, 12);
        expect(Math.abs(px * nx + py * ny)).toBeCloseTo(f.reach, 12);
      }
      // On the lens the wedge is the strut's length along u and only ±β along n.
      for (const p of f.lens) {
        const { px, py } = pupil(p);
        expect(Math.abs(px * ux + py * uy)).toBeCloseTo(1, 12);
        expect(Math.abs(px * nx + py * ny)).toBeCloseTo(f.beta, 12);
      }
      expect(f.beta).toBeCloseTo((STRUT_SCENE.lensX - STRUT_SCENE.strutX) * Math.tan(fanHalfAngle(0.05)), 12);
    });
  }

  it('is made of flat faces: each trapezoid after the lens is planar', () => {
    const f = fanShape(30, 0.07);
    const [lpp, lpm, lmm, lmp] = f.lens;
    const [p0, p1] = f.spike;
    for (const [a, b, c, d] of [
      [lpp, lpm, p1, p0],
      [lmp, lmm, p1, p0],
    ]) {
      const normal = cross(sub(b, a), sub(c, a));
      expect(Math.abs(dot(normal, sub(d, a)))).toBeLessThan(1e-12);
    }
    expect(f.triangles.length).toBe(12 * 9);
  });
});

describe('the beam and wavefronts', () => {
  it('is straight before the lens, and a cone closing at the screen with the lens', () => {
    expect(beamRadius(STRUT_SCENE.strutX, 1)).toBe(1);
    expect(beamRadius(STRUT_SCENE.screenX, 0)).toBe(1);
    expect(beamRadius(STRUT_SCENE.screenX, 1)).toBe(0);
    expect(beamRadius((STRUT_SCENE.lensX + STRUT_SCENE.screenX) / 2, 1)).toBeCloseTo(0.5);
  });

  it('slides the wavefronts toward the screen, evenly spaced', () => {
    const a = wavefrontPositions(0);
    const b = wavefrontPositions(0.2);
    expect(a.length).toBe(b.length);
    expect(b[0]).toBeGreaterThan(a[0]);
    for (let i = 1; i < a.length; i++) expect(a[i] - a[i - 1]).toBeCloseTo(STRUT_SCENE.waveSpacing);
    for (const x of [...a, ...b]) {
      expect(x).toBeGreaterThanOrEqual(STRUT_SCENE.beamStartX);
      expect(x).toBeLessThanOrEqual(STRUT_SCENE.screenX);
    }
  });
});

describe("the tab's image", () => {
  it('puts the spike of a strut along 0° vertically, ending near λ/w', () => {
    const w = 0.1;
    const psf = computePsf(
      { obstruction: 0, struts: [{ angle: 0, width: w, offset: 0 }, { angle: 180, width: w, offset: 0 }] },
      { pupilSize: 256, pad: 2, cropSize: 256, supersample: 4, bandwidth: 0 },
    );
    expect(psf.pixelScale * psf.size).toBeCloseTo(2 * STRUT_SCENE.imageLambdaD);
    const c = psf.size / 2;
    const at = (dx: number, dy: number) => psf.data[(c - dy) * psf.size + c + dx];
    // 10 λ/D out: the spike (vertical) is far brighter than the same distance sideways.
    const d = 10 / psf.pixelScale;
    expect(at(0, d)).toBeGreaterThan(20 * at(d, 0));
    // The main lobe's first dark gap is at λ/w = 20 λ/D: a minimum along the spike.
    const zero = Math.round(spreadLambdaD(w) / psf.pixelScale);
    expect(at(0, zero)).toBeLessThan(0.05 * at(0, zero - 10));
    expect(at(0, zero)).toBeLessThan(0.05 * at(0, zero + 14));
  });
});
