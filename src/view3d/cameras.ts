import { Vector3 } from 'three';
import type { CameraPreset, TelescopeConfig } from '../config/types';
import { type CassegrainDesign, spiderPlaneZ } from './optics';
import { strutFrame } from './telescope';

export interface CameraPose {
  position: Vector3;
  target: Vector3;
}

const DEG = Math.PI / 180;

/**
 * Camera pose for a preset, in optical coordinates (z = optical axis, which is
 * also the camera's up vector). `zTop` is the top of the wavefront region.
 */
export function cameraPose(
  preset: CameraPreset,
  d: CassegrainDesign,
  config: TelescopeConfig,
  highlighted: number,
  zTop: number,
  aspect: number,
): CameraPose {
  const strut = highlighted >= 0 ? config.struts[highlighted] : undefined;
  const zSpider = spiderPlaneZ(d);
  // Pull back in narrow viewports so the tall telescope still fits.
  const fit = aspect < 1 ? 1 / Math.max(aspect, 0.5) : 1;

  if (strut && preset === 'along') {
    // On the vane's extension outside the tube, a little star-side of the
    // spider plane, looking back along the vane: its cylindrical waves are
    // seen end-on as nested arcs.
    const { ux, uy, nx, ny } = strutFrame(strut);
    const fx = strut.offset * nx;
    const fy = strut.offset * ny;
    const dist = 5.6 * fit;
    return {
      position: new Vector3(fx + dist * ux, fy + dist * uy, zSpider + 0.3),
      target: new Vector3(fx, fy, zSpider - 0.45),
    };
  }
  if (strut && preset === 'across') {
    // Along the vane's normal n: the plane containing the axis and n, in
    // which this vane's diffracted rays fan out, faces the camera.
    const { ux, uy, nx, ny } = strutFrame(strut);
    const zMid = (d.focusZ + zSpider) / 2 + 0.1;
    const dist = 5.4 * fit;
    // A slight yaw keeps the vane from collapsing into a single point.
    const yaw = 30 * DEG;
    const cx = Math.cos(yaw) * nx + Math.sin(yaw) * ux;
    const cy = Math.cos(yaw) * ny + Math.sin(yaw) * uy;
    return {
      position: new Vector3(dist * cx, dist * cy, zMid + 0.5),
      target: new Vector3(0, 0, zMid),
    };
  }
  const zMid = (d.focusZ + zTop) / 2 - 0.1;
  const az = -62 * DEG;
  const el = 16 * DEG;
  const dist = 6.3 * fit;
  return {
    position: new Vector3(
      dist * Math.cos(el) * Math.cos(az),
      dist * Math.cos(el) * Math.sin(az),
      zMid + dist * Math.sin(el),
    ),
    target: new Vector3(0, 0, zMid),
  };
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
