/**
 * three.js geometry builders for the telescope hardware. Everything is built
 * directly in optical coordinates (see optics.ts): z is the optical axis.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Vector2,
} from 'three';
import type { Strut } from '../config/types';
import {
  type CassegrainDesign,
  TUBE_RADIUS,
  primarySag,
  secondaryRimZ,
  secondarySag,
  spiderPlaneZ,
  strutFrame,
  vaneSpan,
} from './optics';

export { TUBE_RADIUS, strutFrame, vaneSpan };

/** Thickness of the primary mirror blank and depth of the vanes along z. */
const PRIMARY_THICKNESS = 0.05;
const VANE_DEPTH = 0.035;
const SEGMENTS = 96;

/** LatheGeometry about the optical axis from an (r, z) profile. */
function lathe(profile: [number, number][], segments = SEGMENTS): LatheGeometry {
  const g = new LatheGeometry(
    profile.map(([r, z]) => new Vector2(r, z)),
    segments,
  );
  g.rotateX(Math.PI / 2); // lathe axis y → optical axis z
  return g;
}

function sampleProfile(r0: number, r1: number, n: number, z: (r: number) => number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const r = r0 + ((r1 - r0) * i) / n;
    out.push([r, z(r)]);
  }
  return out;
}

/** Reflective face of the paraboloidal primary, with its central hole. */
export function primaryFaceGeometry(d: CassegrainDesign): BufferGeometry {
  return lathe(sampleProfile(d.holeRadius, d.apertureRadius, 32, (r) => primarySag(d, r)));
}

/** Rim, flat back and hole wall of the primary blank. */
export function primaryBodyGeometry(d: CassegrainDesign): BufferGeometry {
  const R = d.apertureRadius;
  const back = -PRIMARY_THICKNESS;
  return lathe([
    [R, primarySag(d, R)],
    [R, back],
    [d.holeRadius, back],
    [d.holeRadius, primarySag(d, d.holeRadius)],
  ]);
}

/** Convex hyperboloidal face of the secondary (faces the primary, −z side). */
export function secondaryFaceGeometry(d: CassegrainDesign): BufferGeometry {
  return lathe(sampleProfile(0, d.secondaryRadius, 24, (r) => secondarySag(d, r)));
}

/** Housing behind the secondary; it carries the vanes. */
export function secondaryHousingGeometry(d: CassegrainDesign, radius: number): BufferGeometry {
  const z0 = secondaryRimZ(d);
  const z1 = spiderPlaneZ(d) + VANE_DEPTH;
  const g = new CylinderGeometry(radius, radius, z1 - z0, 64);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, (z0 + z1) / 2);
  return g;
}

/** The tube as a light wireframe: two end rings and a few generators. */
export function tubeGeometry(z0: number, z1: number, rings = 3, generators = 12): BufferGeometry {
  const pos: number[] = [];
  const n = 96;
  for (let k = 0; k < rings; k++) {
    const z = z0 + ((z1 - z0) * k) / (rings - 1);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * 2 * Math.PI;
      const a1 = ((i + 1) / n) * 2 * Math.PI;
      pos.push(TUBE_RADIUS * Math.cos(a0), TUBE_RADIUS * Math.sin(a0), z);
      pos.push(TUBE_RADIUS * Math.cos(a1), TUBE_RADIUS * Math.sin(a1), z);
    }
  }
  for (let i = 0; i < generators; i++) {
    const a = (i / generators) * 2 * Math.PI + Math.PI / generators;
    const x = TUBE_RADIUS * Math.cos(a);
    const y = TUBE_RADIUS * Math.sin(a);
    pos.push(x, y, z0, x, y, z1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  return g;
}

/** A vane as a thin box in the spider plane, honouring angle, width and offset. */
export function vaneGeometry(s: Strut, d: CassegrainDesign, housingRadius: number): BufferGeometry | null {
  const span = vaneSpan(s, housingRadius);
  if (!span || !(s.width > 0)) return null;
  const { ux, uy, nx, ny } = strutFrame(s);
  const len = span.s1 - span.s0;
  const mid = (span.s0 + span.s1) / 2;
  // Very thin vanes still get a visible minimum thickness.
  const g = new BoxGeometry(len, Math.max(s.width, 0.008), VANE_DEPTH);
  g.rotateZ(Math.atan2(uy, ux));
  g.translate(s.offset * nx + mid * ux, s.offset * ny + mid * uy, spiderPlaneZ(d));
  return g;
}

/**
 * Two triangles (18 floats) for a thin strip on the sensor plane z through the
 * focus, running from −L·n to +L·n: where a vane's diffracted light lands
 * (perpendicular to the vane).
 */
export function spikeStripPositions(s: Strut, halfLength: number, halfWidth: number, z: number): number[] {
  const { nx, ny } = strutFrame(s);
  const ax = -halfLength * nx;
  const ay = -halfLength * ny;
  const bx = halfLength * nx;
  const by = halfLength * ny;
  const ox = -ny * halfWidth; // across the strip, i.e. along the vane
  const oy = nx * halfWidth;
  // prettier-ignore
  return [
    ax - ox, ay - oy, z, bx - ox, by - oy, z, bx + ox, by + oy, z,
    ax - ox, ay - oy, z, bx + ox, by + oy, z, ax + ox, ay + oy, z,
  ];
}
