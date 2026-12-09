/**
 * The iPhone 18 Pro main camera's six-blade iris, as a mechanism: turning the
 * ring swings every blade about its ring pin while its big curved slot slides
 * on a fixed pin. Its control angle (the "rotor") is the ring angle.
 *
 * The traced data (data/iphone18Iris.ts) looks at the front of the phone with
 * y down; turning it 180° (x, y) → (−x, −y) gives the page's view from behind
 * with y up (see physics/iris.ts). Measured, estimated and assumed values are
 * listed in the data file.
 */
import { IPHONE18_BLADE, IPHONE18_CAMERA, IPHONE18_EDGES, IPHONE18_MECHANISM } from '../data/iphone18Iris';
import type { Blade, EdgeKind, IrisMechanism, Pt } from './iris';

const DEG = Math.PI / 180;

function edgeKind(i: number): EdgeKind {
  if (i === IPHONE18_EDGES.long) return 'long';
  if (i === IPHONE18_EDGES.nub) return 'nub';
  if (i >= IPHONE18_EDGES.tipFirst && i <= IPHONE18_EDGES.tipLast) return 'tip';
  return 'other';
}
const KINDS: EdgeKind[] = IPHONE18_BLADE.outer.map((_, i) => edgeKind(i));

function pointInPoly(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Pose of blade k at ring angle `rotor` (degrees), in the traced frame: its
 * pivot hole sits on ring pin k and its big curved slot passes through fixed
 * pin k. Returns the rotation and translation that place the blade outline,
 * or null if the fixed pin would leave the slot.
 */
function tracedPose(k: number, rotor: number): { angle: number; P: Pt; F: Pt } | null {
  const m = IPHONE18_MECHANISM;
  const psi = m.orientationDeg * DEG + (k * 2 * Math.PI) / m.blades;
  const phi = psi + rotor * DEG;
  const P: Pt = [m.rotorPinRadius * Math.cos(phi), m.rotorPinRadius * Math.sin(phi)];
  const F: Pt = [m.fixedPinRadius * Math.cos(psi), m.fixedPinRadius * Math.sin(psi)];
  const d: Pt = [F[0] - P[0], F[1] - P[1]];
  const D = Math.hypot(d[0], d[1]);
  // In the blade's frame the fixed pin is at distance D from the pivot and on
  // the slot's centre-line circle: intersect the two circles.
  const s = m.bladeScale;
  const C: Pt = [IPHONE18_BLADE.slotCenter[0] * s, IPHONE18_BLADE.slotCenter[1] * s];
  const R = IPHONE18_BLADE.slotRadius * s;
  const dc = Math.hypot(C[0], C[1]);
  if (D > dc + R || D < Math.abs(dc - R)) return null;
  const a = (D * D - R * R + dc * dc) / (2 * dc);
  const h = Math.sqrt(Math.max(D * D - a * a, 0));
  const u: Pt = [C[0] / dc, C[1] / dc];
  const n: Pt = [-u[1], u[0]];
  for (const sg of [1, -1]) {
    const Fb: Pt = [a * u[0] + sg * h * n[0], a * u[1] + sg * h * n[1]];
    if (!pointInPoly(Fb[0] / s, Fb[1] / s, IPHONE18_BLADE.holes.bigCurvedSlot)) continue;
    return { angle: Math.atan2(d[1], d[0]) - Math.atan2(Fb[1], Fb[0]), P, F };
  }
  return null;
}

/** Traced coordinates (front view, y down) → page coordinates (behind view, y up). */
const toPage = ([x, y]: Pt): Pt => [-x, -y];

export const IPHONE18_IRIS: IrisMechanism = {
  key: 'iphone18',
  bladeCount: IPHONE18_MECHANISM.blades,
  rotorOpen: IPHONE18_MECHANISM.rotorOpen,
  rotorClosed: IPHONE18_MECHANISM.rotorClosed,
  tableStep: 0.05,
  camera: IPHONE18_CAMERA,
  diagram: {
    // The whole blades reach 2.27 from the axis; the ring pins sit at 2.06.
    view: 2.45,
    plateR: 2.4,
    ringIn: 1.93,
    ringOut: 2.2,
    pinNames: { ring: 'Pin on the turning ring', fixed: 'Fixed pin, in a blade’s slot' },
    description:
      'a ring turns its six pins, and each blade swings on one of them while a curved slot in it slides on a fixed pin, closing the round opening',
  },
  edgeKinds: [
    { kind: 'long', name: 'Long edges', legend: 'Long inner edges' },
    { kind: 'nub', name: 'Nub edges', legend: 'Nub edges' },
  ],
  curvedKinds: [],

  blades(rotor: number): Blade[] {
    const s = IPHONE18_MECHANISM.bladeScale;
    const blades: Blade[] = [];
    for (let k = 0; k < IPHONE18_MECHANISM.blades; k++) {
      const pose = tracedPose(k, rotor);
      if (!pose) throw new Error(`iris blade ${k} has no pose at ring angle ${rotor}°`);
      const c = Math.cos(pose.angle);
      const sn = Math.sin(pose.angle);
      const place = ([x, y]: Pt): Pt => toPage([x * s * c - y * s * sn + pose.P[0], x * s * sn + y * s * c + pose.P[1]]);
      blades.push({
        pins: [
          { at: toPage(pose.P), kind: 'ring' },
          { at: toPage(pose.F), kind: 'fixed' },
        ],
        outer: IPHONE18_BLADE.outer.map(place),
        kinds: KINDS,
        holes: Object.values(IPHONE18_BLADE.holes).map((h) => h.map(place)),
      });
    }
    return blades;
  },

  /** The ring turns with its pins: ring pin 0's polar angle, page coordinates. */
  ringAngle(rotor: number): number {
    const m = IPHONE18_MECHANISM;
    // Ring pin 0 in the traced frame, turned 180° to the page.
    return m.orientationDeg + rotor + 180;
  },
};
