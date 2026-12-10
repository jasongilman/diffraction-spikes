/**
 * A camera lens's iris, built from a few numbers rather than traced: N
 * identical blades, each pivoting on a pin fixed to the base plate and
 * driven by a pin in a slot of a ring that turns. Each blade has one working
 * edge that faces the opening: straight, which makes an N-sided polygon, or
 * curved (an arc of the stop's own radius), which makes a rounded polygon
 * that is a circle at the full stop. This is how most interchangeable
 * lenses' irises work; the numbers are chosen to look like one, not taken
 * from any particular lens.
 *
 * The control angle ("rotor") is the blades' swing about their pivots,
 * degrees: 0 is the full stop, with every blade clear of it.
 *
 * Every blade lies on the far side of its own working edge (beyond the line,
 * or outside the arc's circle), so no blade outline can reach into the
 * opening: the opening is exactly the region on the near side of every
 * working edge, inside the stop.
 */
import { computeOpening, type Blade, type EdgeKind, type IrisCamera, type IrisMechanism, type Pt } from './iris';

const DEG = Math.PI / 180;

/** Blade counts the page offers. */
export const LENS_BLADES = { min: 3, max: 12 } as const;

/** A generic fast prime lens: 50 mm f/2, closing to f/8. */
export const LENS_CAMERA: IrisCamera = {
  fullOpenF: 2,
  stops: [2, 2.8, 4, 5.6, 8],
  stopDiameterMm: 25,
};

/** Pivot pins' radius (stop radii). */
const PIVOT_R = 2.2;
/** Blade 0's pivot sits at this polar angle; the others follow every 360°/N. */
const ORIENTATION_DEG = 90;
/** Straight edge: angle of its normal from the pivot's direction at the full stop, and its distance from the axis. */
const STRAIGHT_NORMAL_DEG = 40;
const STRAIGHT_OPEN_H = 1.05;
/** Curved edge: radius of its arc, centred on the axis at the full stop (just clear of it). */
const ARC_R = 1.03;
/** Facet size of a curved edge, degrees of arc. */
const ARC_STEP_DEG = 1;

const rot = ([x, y]: Pt, a: number): Pt => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
};
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const polar = (r: number, deg: number): Pt => [r * Math.cos(deg * DEG), r * Math.sin(deg * DEG)];

/** One blade, drawn for blade 0 at the full stop, in page coordinates. */
interface BladeTemplate {
  outer: Pt[];
  kinds: EdgeKind[];
  /** Drive pin, which rides in a slot of the turning ring. */
  drivePin: Pt;
  /** Largest swing (degrees) before the opening would close completely. */
  maxSwing: number;
}

const PIVOT: Pt = [PIVOT_R, 0];

/** Smooth step from 0 to 1 as t goes from 0 to 1. */
const ease = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));

/** Radius of the boss around each blade's pivot hole. */
const BOSS_R = 0.22;

/** Signed area of a polygon (positive if counter-clockwise). */
function signedArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/** The part of `poly` inside the convex polygon `clip` (Sutherland–Hodgman). */
function clipConvex(poly: Pt[], clip: Pt[]): Pt[] {
  const sign = Math.sign(signedArea(clip));
  let out = poly;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const side = (p: Pt) => sign * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j];
      const q = input[(j + 1) % input.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if (sp * sq < 0) {
        const t = sp / (sp - sq);
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
  }
  return out;
}

/** Reach of a straight blade from the open-pose axis (stop radii): beyond every stop position across the swing. */
const STRAIGHT_REACH = 2.42;

/**
 * A straight working edge: the line n·x = h with n at STRAIGHT_NORMAL_DEG,
 * as long as the opening needs wherever the blade swings. The blade is the
 * wedge beyond it, its sides parallel to the neighbouring blades' edges (so
 * neighbours overlap, and together the blades cover the whole stop outside
 * the opening), cut off by a circle that reaches past the stop at every
 * swing, and widened on one side to hold the pivot.
 */
function straightTemplate(blades: number): BladeTemplate {
  const n = polar(1, STRAIGHT_NORMAL_DEG);
  const t: Pt = [-n[1], n[0]];
  const h0 = STRAIGHT_OPEN_H;
  // Distance from the pivot to the edge's line: the blade swings in until the
  // line reaches the axis, when PIVOT_R·cos(normal + swing) = d.
  const d = PIVOT[0] * n[0] + PIVOT[1] * n[1] - h0;
  const maxSwing = Math.acos(d / PIVOT_R) / DEG - STRAIGHT_NORMAL_DEG;
  // The part of the line in the opening, across the swing: in the blade's
  // frame the axis circles the pivot. Around the foot of the perpendicular
  // from the axis, the opening's side reaches h·tan(180°/N) each way (or to
  // the stop, if nearer).
  let s0 = Infinity;
  let s1 = -Infinity;
  for (let a = 0; a <= maxSwing; a += 0.25) {
    const o = add(PIVOT, rot(scale(PIVOT, -1), -a * DEG));
    const foot = o[0] * t[0] + o[1] * t[1];
    const h = h0 - (o[0] * n[0] + o[1] * n[1]);
    if (h >= 1) continue;
    const half = Math.min(h * Math.tan(Math.PI / blades), Math.sqrt(1 - h * h)) + 0.08;
    s0 = Math.min(s0, foot - half);
    s1 = Math.max(s1, foot + half);
  }
  /** Point at s along the edge, w beyond it. */
  const at = (s: number, w: number): Pt => add(scale(n, h0 + w), scale(t, s));
  const sp = PIVOT[0] * t[0] + PIVOT[1] * t[1];
  // Past a corner of the opening, the next blade's edge runs outward at
  // 360°/N to this one: the wedge's sides widen at least that fast.
  const k = Math.max(0, 1 / Math.tan((2 * Math.PI) / blades)) + 0.15;
  // The pivot side widens enough to hold the pivot with a margin.
  const kp = Math.max(k, (s0 - (sp - 0.3)) / (d - 0.1));
  const L = 6;
  const wedge: Pt[] = [at(s0, 0), at(s1, 0), at(s1 + L * k, L), at(s0 - L * kp, L)];
  const circle: Pt[] = [];
  for (let i = 0; i < 120; i++) circle.push(polar(STRAIGHT_REACH, i * 3));
  let outer = clipConvex(wedge, circle);
  // Start at the edge's first corner, counter-clockwise, so edge 0 is the working edge.
  if (signedArea(outer) < 0) outer.reverse();
  const first = at(s0, 0);
  const second = at(s1, 0);
  const i0 = outer.findIndex((p) => Math.hypot(p[0] - first[0], p[1] - first[1]) < 1e-9);
  outer = [...outer.slice(i0), ...outer.slice(0, i0)];
  if (Math.hypot(outer[1][0] - second[0], outer[1][1] - second[1]) > 1e-9) outer = [outer[0], ...outer.slice(1).reverse()];
  const kinds: EdgeKind[] = outer.map((_, i) => (i === 0 ? 'side' : 'other'));
  return { outer, kinds, drivePin: at(sp + 0.55, d - 0.05), maxSwing };
}

/**
 * A curved working edge: an arc of radius ARC_R, centred on the axis at the
 * full stop. As the blade swings, the arc's centre moves off the axis, and
 * the part of the arc nearest the axis bounds the opening. The blade is a
 * crescent outside the arc's circle, reaching round to its pivot.
 */
function curvedTemplate(blades: number): BladeTemplate {
  const maxSwing = (2 * Math.asin(ARC_R / (2 * PIVOT_R))) / DEG;
  // In the blade's frame the axis moves from the arc's centre toward
  // 90° − swing/2 as the blade swings; the part of the arc in the opening
  // stays within 180°/N of that direction (seen from the centre, less).
  const span = 180 / blades + 10;
  const a1 = 90 + span;
  const a0 = Math.max(8, 90 - maxSwing / 2 - span);
  const outer: Pt[] = [];
  const kinds: EdgeKind[] = [];
  for (let a = a0; a <= a1 + 1e-9; a += ARC_STEP_DEG) {
    outer.push(polar(ARC_R, a));
    kinds.push('side');
  }
  // Round the end, then back along the outside, widening toward the boss.
  const tip = 0.24;
  const rTip = ARC_R + tip / 2;
  outer.push(polar(rTip, a1 + (tip / 2 / rTip) * 0.9 / DEG));
  const [px, py] = PIVOT;
  const rBoss = Math.hypot(px, py) + BOSS_R;
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    outer.push(polar(ARC_R + tip + (rBoss - ARC_R - tip) * ease(u), a1 - a1 * u));
  }
  for (let i = 1; i < 12; i++) {
    const phi = -(Math.PI * i) / 12;
    outer.push(add(PIVOT, [BOSS_R * Math.cos(phi), BOSS_R * Math.sin(phi)]));
  }
  // Inside the arm, back to the start of the arc.
  const rIn = Math.hypot(px, py) - BOSS_R;
  for (let i = 0; i < steps; i++) {
    const u = i / steps;
    outer.push(polar(rIn + (ARC_R - rIn) * ease(u), a0 * u));
  }
  while (kinds.length < outer.length) kinds.push('other');
  // The last arc facet runs into the rounded end: not part of the working edge.
  const lastArc = Math.round((a1 - a0) / ARC_STEP_DEG);
  kinds[lastArc] = 'other';
  // The drive pin: in the arm, midway between its inside and outside.
  const aDrive = a0 * 0.5;
  const rOut = ARC_R + tip + (rBoss - ARC_R - tip) * ease((a1 - aDrive) / a1);
  const rInside = rIn + (ARC_R - rIn) * ease(aDrive / a0);
  return { outer, kinds, drivePin: polar((rOut + rInside) / 2, aDrive), maxSwing };
}

/**
 * The swing that gives f-number N: bisection on the opening's area, which
 * shrinks as the blades swing in.
 */
function swingForF(place: (swing: number) => Blade[], maxSwing: number, N: number): number {
  const target = Math.PI * (LENS_CAMERA.fullOpenF / N) ** 2;
  let lo = 0;
  let hi = maxSwing * 0.98;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (computeOpening(place(mid)).area > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** A lens iris with `blades` blades (clamped to 3–12), straight or curved. */
export function lensIris(blades: number, curved: boolean): IrisMechanism {
  const N = Math.min(LENS_BLADES.max, Math.max(LENS_BLADES.min, Math.round(blades)));
  const tpl = curved ? curvedTemplate(N) : straightTemplate(N);

  /** Blade k at swing `swing`: swing about the pivot, then turn into place. */
  const placeAll = (swing: number): Blade[] => {
    const out: Blade[] = [];
    for (let k = 0; k < N; k++) {
      const psi = (ORIENTATION_DEG + (360 * k) / N) * DEG;
      const place = (q: Pt): Pt => rot(add(PIVOT, rot([q[0] - PIVOT[0], q[1] - PIVOT[1]], swing * DEG)), psi);
      out.push({
        pins: [
          { at: rot(PIVOT, psi), kind: 'fixed' },
          { at: place(tpl.drivePin), kind: 'ring' },
        ],
        outer: tpl.outer.map(place),
        kinds: tpl.kinds,
        holes: [],
      });
    }
    return out;
  };
  const rotorClosed = swingForF(placeAll, tpl.maxSwing, LENS_CAMERA.stops[LENS_CAMERA.stops.length - 1]);

  // The ring: its slots hold the drive pins, wherever they swing.
  let rMin = Infinity;
  let rMax = 0;
  for (let a = 0; a <= rotorClosed; a += rotorClosed / 20) {
    const p = add(PIVOT, rot([tpl.drivePin[0] - PIVOT[0], tpl.drivePin[1] - PIVOT[1]], a * DEG));
    rMin = Math.min(rMin, Math.hypot(p[0], p[1]));
    rMax = Math.max(rMax, Math.hypot(p[0], p[1]));
  }

  const word = curved ? 'curved' : 'straight';
  return {
    key: `lens:${N}:${curved ? 'curved' : 'straight'}`,
    bladeCount: N,
    rotorOpen: 0,
    rotorClosed,
    tableStep: rotorClosed / 300,
    camera: LENS_CAMERA,
    diagram: {
      view: 2.6,
      plateR: 2.5,
      ringIn: rMin - 0.12,
      ringOut: rMax + 0.12,
      pinNames: { ring: 'Drive pin, in a slot of the turning ring', fixed: 'Pivot pin, fixed to the plate' },
      description: `a ring turns, and its slots push a pin on each of the ${N} blades, which swing on pivots fixed to the plate so that their ${word} edges close the round opening`,
    },
    edgeKinds: [{ kind: 'side', name: 'Blade edges', legend: curved ? 'Curved blade edges' : 'Blade edges' }],
    curvedKinds: curved ? ['side'] : [],
    blades: placeAll,
    ringAngle(rotor: number): number {
      const p = placeAll(rotor)[0].pins[1].at;
      return Math.atan2(p[1], p[0]) / DEG;
    },
  };
}
