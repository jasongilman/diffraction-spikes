import { Vector3 } from 'three';
import type { CameraPreset, Strut } from '../config/types';
import { strutFrame } from './optics';

export interface CameraPose {
  position: Vector3;
  target: Vector3;
}

const DEG = Math.PI / 180;

/** What the camera must keep in view: the telescope from sensor to star. */
export interface SceneBounds {
  /** Lowest point (below the sensor plate and the primary's back). */
  zMin: number;
  /** z levels at which the tube-sized circle (radius `radius`) must be visible. */
  rings: number[];
  radius: number;
  /** Star position and the radius of its visible glow. */
  starZ: number;
  starRadius: number;
}

/** View directions (unit vector from the target toward the camera) per preset. */
function viewDirection(preset: CameraPreset, strut: Strut | undefined): Vector3 {
  if (strut && preset === 'along') {
    // Looking back along the vane from beyond its outer end, a little above
    // the plane of the pupil: the plane containing the optical axis and the
    // vane's normal n, in which its diffracted rays fan out, faces the camera.
    const { ux, uy } = strutFrame(strut);
    const el = 10 * DEG;
    return new Vector3(Math.cos(el) * ux, Math.cos(el) * uy, Math.sin(el));
  }
  if (strut && preset === 'across') {
    // Looking along the vane's normal n from slightly above: the vane runs
    // left-right, and each fan of diffracted rays (which lies in a plane
    // containing n and the axis) is seen nearly edge-on, as a thin sheet.
    const { nx, ny } = strutFrame(strut);
    const el = 22 * DEG;
    return new Vector3(Math.cos(el) * nx, Math.cos(el) * ny, Math.sin(el));
  }
  const az = -62 * DEG;
  const el = 16 * DEG;
  return new Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el));
}

/**
 * Distance from `target` along `dir` at which every point fits in a camera
 * with vertical field of view `fovDeg` and the given aspect (width / height).
 * For each point p (relative to the target), with camera basis (right r,
 * up v, forward f = −dir), the point is in view at distance D when
 * |p·r| ≤ (D + p·f)·tan(hfov/2) and |p·v| ≤ (D + p·f)·tan(vfov/2).
 */
export function fitDistance(points: Vector3[], target: Vector3, dir: Vector3, fovDeg: number, aspect: number): number {
  const f = dir.clone().negate();
  const worldUp = new Vector3(0, 0, 1);
  const r = new Vector3().crossVectors(f, worldUp);
  if (r.lengthSq() < 1e-12) r.set(1, 0, 0);
  r.normalize();
  const v = new Vector3().crossVectors(r, f).normalize();
  const tanV = Math.tan((fovDeg * DEG) / 2);
  const tanH = tanV * Math.max(aspect, 1e-3);
  let dist = 0;
  const p = new Vector3();
  for (const q of points) {
    p.subVectors(q, target);
    const depth = p.dot(f);
    dist = Math.max(dist, Math.abs(p.dot(r)) / tanH - depth, Math.abs(p.dot(v)) / tanV - depth);
  }
  return dist;
}

/** Sample points on the bounds: rings around the axis, the star glow and the bottom. */
function boundPoints(b: SceneBounds): Vector3[] {
  const pts: Vector3[] = [];
  const n = 24;
  for (const z of [b.zMin, ...b.rings]) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      pts.push(new Vector3(b.radius * Math.cos(a), b.radius * Math.sin(a), z));
    }
  }
  const s = b.starRadius;
  for (const [x, y, z] of [[s, 0, 0], [-s, 0, 0], [0, s, 0], [0, -s, 0], [0, 0, s], [0, 0, -s]]) {
    pts.push(new Vector3(x, y, b.starZ + z));
  }
  return pts;
}

/** Relative margin around the framed scene. */
const FRAME_MARGIN = 1.06;

/**
 * Camera pose for a preset, in optical coordinates (z = optical axis, which is
 * also the camera's up vector). The distance is computed so the whole scene,
 * from below the sensor to the top of the star's glow, fits the actual aspect.
 */
export function cameraPose(
  preset: CameraPreset,
  strut: Strut | undefined,
  bounds: SceneBounds,
  aspect: number,
  fovDeg: number,
): CameraPose {
  const dir = viewDirection(preset, strut);
  const zTop = bounds.starZ + bounds.starRadius;
  const target = new Vector3(0, 0, (bounds.zMin + zTop) / 2);
  const dist = fitDistance(boundPoints(bounds), target, dir, fovDeg, aspect) * FRAME_MARGIN;
  return { position: target.clone().addScaledVector(dir, dist), target };
}

const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Eased interpolation between two camera poses over a fixed duration. */
export class CameraTween {
  private from: CameraPose | null = null;
  private to: CameraPose | null = null;
  private t0 = 0;

  constructor(private readonly duration = 800) {}

  get active(): boolean {
    return this.to !== null;
  }

  start(from: CameraPose, to: CameraPose, now: number): void {
    this.from = { position: from.position.clone(), target: from.target.clone() };
    this.to = to;
    this.t0 = now;
  }

  cancel(): void {
    this.from = this.to = null;
  }

  /** Writes the pose at time `now` into `out`; returns false once finished. */
  step(now: number, out: CameraPose): boolean {
    if (!this.from || !this.to) return false;
    const t = Math.min(1, Math.max(0, (now - this.t0) / this.duration));
    const k = easeInOut(t);
    out.position.lerpVectors(this.from.position, this.to.position, k);
    out.target.lerpVectors(this.from.target, this.to.target, k);
    if (t >= 1) this.cancel();
    return t < 1;
  }
}
