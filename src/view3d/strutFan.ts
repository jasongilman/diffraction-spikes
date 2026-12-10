/**
 * Geometry of the One strut tab's 3D scene (pure math, no three.js, unit-tested).
 *
 * The light travels along +x, from the star on the left to the screen on the
 * right: star → strut → lens → screen. The opening's radius is 1. Pupil
 * coordinates (types.ts: x right, y up, seen from the star) map to world
 * (z, y): world z = pupil x, world y = pupil y, so a camera on the star's side
 * looking along +x with y up sees the opening as the star does.
 *
 * The strut runs across the whole opening through its centre, in direction
 * u = (cos θ, sin θ); n = (−sin θ, cos θ) is its normal. It spreads light in
 * the plane of n and the axis (the fan). The lens sends every direction to its
 * own point on the screen (a ray tilted by α along n lands at F·tan α along
 * n), so the fan lands on the screen as a segment along n through the focus:
 * the spike.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const STRUT_SCENE = {
  starX: -5.2,
  beamStartX: -4.2,
  strutX: -1.2,
  lensX: 0,
  screenX: 3.2,
  /** Radius of the lens (a little larger than the opening, so the fan's wedge fits). */
  lensRadius: 1.2,
  /** Half-size of the screen plate. */
  screenHalf: 1.2,
  /** Radius of the image disc on the screen, which spans ±imageLambdaD. */
  imageRadius: 1,
  imageLambdaD: 64,
  /** Spacing and speed of the wavefronts and of the fan's bands (scene units, per second). */
  waveSpacing: 0.7,
  waveSpeed: 0.55,
} as const;

/** Focal length of the lens: lens to screen. */
export const FOCAL = STRUT_SCENE.screenX - STRUT_SCENE.lensX;

/** Strut width, in units of the opening's radius. */
export const STRUT_WIDTH = { min: 0.035, max: 0.3, start: 0.05 } as const;

/**
 * How far the strut's spike reaches, in λ/D: to the first dark gap of its main
 * lobe, at an angle of λ/w. With w in units of the radius R and D = 2R, that is
 * (2 / w) λ/D.
 */
export function spreadLambdaD(width: number): number {
  return 2 / width;
}

/** Where the spike's main lobe ends on the screen (scene units), at most the image's radius. */
export function fanReach(width: number): number {
  const { imageRadius, imageLambdaD } = STRUT_SCENE;
  return Math.min(1, spreadLambdaD(width) / imageLambdaD) * imageRadius;
}

/** The fan's half-angle in the scene (radians): the lens maps it to fanReach on the screen. */
export function fanHalfAngle(width: number): number {
  return Math.atan(fanReach(width) / FOCAL);
}

/** The fan's opacity: a wider strut blocks, and so spreads, more light. */
export function fanOpacity(width: number): number {
  return Math.min(0.5, Math.max(0.15, 0.3 * Math.sqrt(width / STRUT_WIDTH.start)));
}

/** World point at distance x along the axis and pupil position (px, py). */
export function world(x: number, px: number, py: number): Vec3 {
  return { x, y: py, z: px };
}

/** The strut's direction u and normal n in pupil coordinates. */
export function strutAxes(angleDeg: number): { ux: number; uy: number; nx: number; ny: number } {
  const t = (angleDeg * Math.PI) / 180;
  const ux = Math.cos(t);
  const uy = Math.sin(t);
  return { ux, uy, nx: -uy, ny: ux };
}

export interface FanShape {
  /** Strut ends (on the strut's centre line, at the opening's rim). */
  strut: [Vec3, Vec3];
  /** Where the fan meets the lens: corners at ±1 along u and ±β along n, in the order (+u+n, +u−n, −u−n, −u+n). */
  lens: [Vec3, Vec3, Vec3, Vec3];
  /** The spike: ±reach along n on the screen. */
  spike: [Vec3, Vec3];
  /** Half-width of the fan where it meets the lens. */
  beta: number;
  reach: number;
  /** Triangles (x, y, z per vertex, three vertices each), wedge then hull. */
  triangles: number[];
}

/**
 * The fan for a strut at `angleDeg` of width `width`. Between the strut and
 * the lens it is a wedge: every point of the strut spreads light along ±n, so
 * it opens from the strut's centre line to a rectangle on the lens. After the
 * lens it closes onto the spike: the convex hull of that rectangle and the
 * spike segment, two triangles and two flat trapezoids.
 */
export function fanShape(angleDeg: number, width: number): FanShape {
  const { strutX, lensX, screenX } = STRUT_SCENE;
  const { ux, uy, nx, ny } = strutAxes(angleDeg);
  const reach = fanReach(width);
  const beta = (lensX - strutX) * Math.tan(fanHalfAngle(width));
  const at = (x: number, a: number, b: number): Vec3 => world(x, a * ux + b * nx, a * uy + b * ny);

  const s0 = at(strutX, 1, 0);
  const s1 = at(strutX, -1, 0);
  const lpp = at(lensX, 1, beta);
  const lpm = at(lensX, 1, -beta);
  const lmm = at(lensX, -1, -beta);
  const lmp = at(lensX, -1, beta);
  const p0 = at(screenX, 0, reach);
  const p1 = at(screenX, 0, -reach);

  const tris: Vec3[][] = [
    // Wedge: the two fan-shaped ends, and its two flat sides.
    [s0, lpp, lpm],
    [s1, lmm, lmp],
    [s0, s1, lmp],
    [s0, lmp, lpp],
    [s0, lpm, lmm],
    [s0, lmm, s1],
    // Hull: the triangles closing onto the spike's ends, and the trapezoids at ±u.
    [lpp, lmp, p0],
    [lpm, lmm, p1],
    [lpp, lpm, p1],
    [lpp, p1, p0],
    [lmp, lmm, p1],
    [lmp, p1, p0],
  ];
  const triangles: number[] = [];
  for (const t of tris) for (const v of t) triangles.push(v.x, v.y, v.z);
  return { strut: [s0, s1], lens: [lpp, lpm, lmm, lmp], spike: [p0, p1], beta, reach, triangles };
}

/**
 * Radius of the starlight beam at x. Before the lens it is the opening's
 * radius; after it, `focus` (0 = no lens, 1 = the lens) narrows it from a
 * straight cylinder to a cone that closes at the screen.
 */
export function beamRadius(x: number, focus: number): number {
  const { lensX } = STRUT_SCENE;
  if (x <= lensX) return 1;
  const t = Math.min(1, (x - lensX) / FOCAL);
  return Math.max(0, 1 - focus * t);
}

/** Positions of the wavefronts at time t (seconds): evenly spaced, sliding from the beam's start to the screen. */
export function wavefrontPositions(t: number): number[] {
  const { beamStartX, screenX, waveSpacing, waveSpeed } = STRUT_SCENE;
  const span = screenX - beamStartX;
  const count = Math.floor(span / waveSpacing);
  const shift = (((t * waveSpeed) % waveSpacing) + waveSpacing) % waveSpacing;
  const out: number[] = [];
  for (let k = 0; k < count; k++) out.push(beamStartX + shift + k * waveSpacing);
  return out;
}
