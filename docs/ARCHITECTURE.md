# Architecture and module contracts

`src/config/types.ts` defines the shared types and **coordinate conventions**. Every module
must follow them. The contracts below are the public surface each module exposes to the
others; internal helpers are free-form.

No module may make network requests, load remote assets, or use `eval`. three.js is imported
from the `three` package (tree-shaken), never from a CDN. Avoid importing from
`three/examples/*` unless necessary (OrbitControls is fine:
`three/examples/jsm/controls/OrbitControls.js`).

## config/

### `config/presets.ts`
```ts
export const PRESETS: Record<PresetId, Preset>;
export const PRESET_IDS: PresetId[];          // display order: hubble, tri, roman, jwst, keck, none
export function getPreset(id: string): Preset | undefined;
```
- hubble: obstruction 0.33, 4 radial vanes at 0/90/180/270, width 0.02 → 4 spikes.
- tri: obstruction 0.33, 3 radial vanes at 90/210/330, width 0.02 → 6 spikes.
- roman: `approximate: true` (measured to about ±1°), obstruction 0.30, six individual struts
  (no `pairs`): directions 136.7/43.3, 257.5/161.4, 18.6/282.5° (pair bisectors 90/209.5/330.5°,
  splays 93.4/96.1/96.1°), offsets ∓0.18 within each pair, width 0.064 → 12 spikes. Description cites the Phase C pupil (Riggs/JPL 2020, via IPAC), the STPSF
  WFI pupil, and Krist et al. 2023. See the comment in presets.ts.
- jwst: `approximate: true`, aperture 'jwst', obstruction 0.11 (hidden in the central hole),
  radial struts at 90° (width 0.036) and 240°/300° (0.037), from STPSF's JWST pupil → 8 spikes.
- keck: `approximate: true`, aperture 'keck', obstruction 0.237, six radial vanes at 0/60/…/300°,
  width 0.0047, following hcipy's Keck pupil → 6 spikes.
- none: obstruction 0.33, no struts → 0 spikes.

### `config/light.ts`
```ts
export const LIGHTS: Record<LightId, { id; label; bandwidth; description }>;
export const LIGHT_IDS: LightId[];       // mono, filter, wide
export const DEFAULT_LIGHT: LightId;     // 'filter'
```
- mono: bandwidth 0 (one wavelength).
- filter: 0.25, a typical filter (Roman's F087, F106, F129 and F158 are each about 25% wide).
- wide: 0.73, like Roman's F146 (0.927–2.000 µm at 50% transmission, 1.073 µm wide around
  1.464 µm), from NASA's Roman WFI technical page and IPAC's Roman parameter database.
- Camera tab (`CAMERA_LIGHT_IDS`, default `DEFAULT_CAMERA_LIGHT` = 'white', centred on
  `CAMERA_WAVELENGTH_UM` = 0.55): laser 0 (550 nm), green 0.18 (a green pixel, about
  500–600 nm), white 0.545 (400–700 nm).

### `config/parse.ts`
```ts
export const LIMITS: {
  maxStruts: 12; maxPairs: 6;
  width: {min: 0.002, max: 0.2}; offset: {min: -0.9, max: 0.9};
  obstruction: {min: 0, max: 0.9}; splay: {min: 0, max: 120}; separation: {min: -0.9, max: 0.9};
};
export function expandPairs(spec: PairsSpec): Strut[];
export function normalizeAngle(deg: number): number;          // to [0, 360)
export function sanitizeConfig(c: Partial<TelescopeConfig>): TelescopeConfig; // clamp, drop bad, max 12; aperture kept only if a known non-circle id; a valid iris ({model: 'iphone18', rotor} or {model: 'lens', blades, curved, rotor}; see irisModels.sanitizeIris) is kept (rotor clamped, blades 3–12) with obstruction 0 and no struts
/** Parse the JSON in a `struts` attribute: either Strut[] or {aperture?, obstruction?, struts}. Throws a readable Error on bad input. */
export function parseStrutsAttribute(json: string): Partial<TelescopeConfig>;
```
`expandPairs`: spoke k (k = 0..pairs-1) at φ = rotation + k·360/pairs; emits
`{angle: φ + splay/2, offset: +separation/2, width}` then `{angle: φ - splay/2, offset: -separation/2, width}`.
Angles normalised to [0, 360).

## data/

### `data/iphone18Iris.ts` (CC BY-NC-SA 3.0, traced from iFixit's teardown photos)
```ts
export const IPHONE18_BLADE: { outer: Pt[]; holes: Record<…, Pt[]>; slotCenter: Pt; slotRadius: number };
export const IPHONE18_EDGES: { long: 0; nub: 38; tipFirst: 26; tipLast: 37 }; // outline edges that can bound the opening
export const IPHONE18_MECHANISM: { blades: 6; rotorPinRadius: 2.06; fixedPinRadius: 1.587; orientationDeg: -2.5; bladeScale: 0.94; rotorOpen: -23.3; rotorClosed: -16.243 };
export const IPHONE18_CAMERA: { fullOpenF: 1.48; stops: [1.48, 1.8, 2.8, 4]; stopDiameterMm: 4.6; focalLengthMm: 6.8; pixelPitchUm: 1.22 };
```
As traced: stop radius 1, x right, y down, looking at the front of the phone; the blade in its
own frame with the origin at its pivot hole. The header lists what is measured, estimated and
assumed, and the licence and credit.

## physics/ (pure, DOM-free, runs in worker and in Node tests)

### `physics/fft.ts`
```ts
/** In-place radix-2 complex FFT. length must be a power of two. inverse => scaled by 1/n. */
export function fft1d(re: Float64Array, im: Float64Array, inverse?: boolean): void;
/** In-place 2D FFT of an n x n row-major complex array. */
export function fft2d(re: Float64Array, im: Float64Array, n: number, inverse?: boolean): void;
export function isPowerOfTwo(n: number): boolean;
```

### `physics/aperture.ts`
```ts
export const APERTURES: Record<ApertureId, ApertureInfo>;   // label, description, spec
export const APERTURE_IDS: ApertureId[];                     // circle, square, hexagon, jwst, keck
export function isApertureId(v: unknown): v is ApertureId;
/** Point test and open fraction of a sample of side `size` (segment gaps box-filtered across their width). */
export function apertureSampler(id: ApertureId | undefined): { contains(x, y): boolean; coverage(x, y, size): number };
/** Directions (deg, [0, 180)) of the mirror's straight edges; [] for the circle. */
export function apertureEdgeDirections(id: ApertureId | undefined): number[];
/** One closed polygon per segment (one for square/hexagon, none for the circle), for drawing. */
export function apertureOutlines(id: ApertureId | undefined): [number, number][][];
export function apertureArea(id: ApertureId | undefined): number;   // units of R²
export function segmentLattice(spec: SegmentedSpec): SegmentLattice;
```
Every shape fits the unit disc with its farthest point at radius 1 (D is the circumscribed
diameter). Absent `config.aperture` means the circle. Segmented mirrors are a hexagonal lattice
of cells (flat-to-flat = pitch = segment + gap) with `rings` rings around a missing centre; a
segment is its cell shrunk by gap/2 on each side. A sample's open fraction is box-filtered
across the cell edge nearest to it: the gap if the neighbour is a segment, everything beyond the
segment's edge if not. Outline and segment edges share one set of directions.

### `physics/iris.ts`
```ts
export type EdgeKind = 'long' | 'nub' | 'tip' | 'side' | 'other';
export interface Blade { pins: {at: Pt; kind: 'ring' | 'fixed'}[]; outer: Pt[]; kinds: EdgeKind[]; holes: Pt[][] } // page coordinates; kinds[i] for edge outer[i]→outer[i+1]
export interface IrisMechanism {        // one design: where its blades are at each setting of its control angle ("rotor")
  key; bladeCount; rotorOpen; rotorClosed; tableStep;
  camera: { fullOpenF; stops; stopDiameterMm };
  diagram: { view; plateR; ringIn; ringOut; pinNames; description };
  edgeKinds: { kind; name; legend }[];  // kinds that make spikes, in display order
  curvedKinds: EdgeKind[];              // kinds traced as facets of a curve (one curved edge per blade)
  blades(rotor): Blade[]; ringAngle(rotor): number;
}
export function computeOpening(blades: Blade[]): Opening; // { vertices (CCW), edges: (arc | straight {blade, edge, kind, from, to, length, dir})[], area }
export const MAX_FAN_COVER = 1;
export class Iris {                      // a mechanism plus what the page needs from it, cached per rotor
  constructor(mech: IrisMechanism);
  camera; rotorOpen; rotorClosed;
  clampRotor(r); blades(r); opening(r): Opening;
  fNumber(r): number;                    // N_open·sqrt(π / area)
  table(): readonly [rotor, N][];        // every tableStep across the travel
  fRange(): [number, number];
  rotorForF(N): number;                  // inverse (table, then two secant steps); N ≤ N_open → rotorOpen
  spikeGroups(o: Opening): { angle; length; strength; kind; fan }[]; // edge directions [0,180) that make spikes
  fanCover(o: Opening): number;          // widest curved edge's fan / the gap between spikes
}
export function irisEdgeLength(o: Opening, kind: EdgeKind): number;
```
Coordinates: the page's pupil convention, with the iris seen from **behind** the lens (looking
out, as the photo is oriented), so a spike is perpendicular to its edge on screen. The opening:
2,048 rays from the axis, each labelled with the first blade edge it meets inside the stop (or
the stop); each segment is only tested against the rays between its ends. Each run of equal labels
is one edge, corners are exact line intersections (or line–circle where an edge meets the stop),
arcs sampled every 2°. This assumes the blades cover the whole stop outside the opening (tests
check it for every lens design). Spike groups: straight edges merged within 4° (mod 180°), leaving
out the iPhone's rounded tip's facets (a faint fan). A run of curved facets from one blade is one
curved edge, whose fan is the angle it turns through; a kind of edge whose fan is at least the gap
between neighbouring spikes (180° / number of directions) makes no spikes: the fans overlap into a
glow. A whole kind in `edgeKinds` whose total length is under 5% of the longest kind's makes no
spikes either (so the iPhone's count is always 0, 6 or 12); other groups under 5% of the longest
are left out.

### `physics/iphone18Iris.ts`
```ts
export const IPHONE18_IRIS: IrisMechanism; // key 'iphone18', rotor = ring angle -23.3 (f/1.48) … -16.243 (f/4), tableStep 0.05°
```
Blade k's ring pin is at radius 2.06, angle ψ + rotor (ψ = orientation + k·60°, as traced); its
fixed pin at radius 1.587, angle ψ; the blade's pose puts its pivot hole on the ring pin and its
big slot's centre-line circle through the fixed pin. Traced (x, y) → page (−x, −y). Edge kinds:
long (edge 0), nub (38), tip (26–37), other. The blades' holes never come within 1.19 of the axis,
so only the outlines block light.

### `physics/lensIris.ts`
```ts
export const LENS_BLADES: { min: 3; max: 12 };
export const LENS_CAMERA: { fullOpenF: 2; stops: [2, 2.8, 4, 5.6, 8]; stopDiameterMm: 25 }; // a generic 50 mm f/2
export function lensIris(blades: number, curved: boolean): IrisMechanism; // key 'lens:N:straight|curved'
```
A parametric iris, not traced from any lens. Blade k pivots on a pin fixed to the plate at radius
2.2, angle 90° + k·360°/N; its swing about the pivot (the rotor, degrees) runs from 0 (the full
stop, every blade clear) to the swing that gives f/8 (found by bisection on the area). A drive pin
on each blade rides in a slot of the ring, whose angle is the drive pin's polar angle. Straight
edge: at the full stop, the line n·x = 1.05 with n 40° from the pivot's direction; it is as long as
the opening ever needs, and the blade is the wedge beyond it, its sides parallel to the
neighbouring blades' edges (+0.15), clipped by a circle of radius 2.42, and widened on the pivot
side to hold the pivot. Curved edge: an arc of radius 1.03, centred on the axis at the full stop
(so the opening is a circle there), in 1° facets; the blade is a crescent outside the arc's
circle, reaching round to its pivot. Every blade lies beyond its own working edge, so no blade
reaches into the opening, and the opening is bounded only by working edges (kind 'side').

### `physics/irisModels.ts`
```ts
export function irisFor(config: IrisConfig): Iris;    // built once per design (the rotor is not part of the key)
export const IPHONE18: Iris;
export function sanitizeIris(raw: unknown): IrisConfig | null; // rotor clamped, blades rounded and clamped to 3–12, curved must be true
```

### `physics/polygonRaster.ts`
```ts
export function pointInPolygon(x: number, y: number, poly: readonly Pt[]): boolean; // even-odd
export function rasterizePolygon(poly: readonly Pt[], n: number, subRows?: number): Float32Array; // raster convention, default 16 strips per pixel
```
Exact coverage across x along each of `subRows` horizontal strips per pixel.

### `physics/pupil.ts`
```ts
/** Transmission (0..1) at a point in pupil coordinates (mirror shape included). Exact, no anti-aliasing. */
export function pupilTransmissionAt(config: TelescopeConfig, x: number, y: number): 0 | 1;
/** True if (x, y) lies on strut s (ignores aperture/obstruction). */
export function pointInStrut(s: Strut, x: number, y: number): boolean;
/** Anti-aliased n x n mask (raster convention), supersample^2 samples per pixel. */
export function rasterizePupil(config: TelescopeConfig, n: number, supersample?: number): Float32Array;
/** Analytic area of the clear aperture ignoring strut overlaps. Round mirrors only (ignores config.aperture). */
export function approxOpenArea(config: TelescopeConfig): number;
```
With `config.iris` the mask is the iris's opening (`rasterizePolygon`, 4·supersample strips per
pixel) and `pupilTransmissionAt` a point-in-polygon test; mirror, obstruction and struts are ignored.

### `physics/psf.ts`
```ts
export const DEFAULT_PSF_OPTIONS: Required<PsfOptions>; // {pupilSize: 256, pad: 4, cropSize: 512, supersample: 4, bandwidth: 0, bandSamples: 15}
export const MAX_BANDWIDTH = 1.5;
/** q = λ/λ0 at the midpoints of `samples` equal sub-bands of a flat band; [1] for bandwidth 0. */
export function bandWavelengths(bandwidth: number, samples: number): number[];
export function computePsf(config: TelescopeConfig, options?: PsfOptions): PsfResult;
```
Steps: rasterize pupil → embed centred in an (pupilSize·pad)² zero array → fft2d →
|F|² → fftshift → crop centred cropSize² → record enclosedFraction → normalise crop to sum 1.
Optical axis at crop pixel (cropSize/2, cropSize/2). Must obey the raster convention so a strut
at θ yields a spike at θ+90° in the displayed (row 0 = top) image.

Broadband (`bandwidth` b > 0; a flat spectrum from λ0(1 − b/2) to λ0(1 + b/2)): the pupil is
achromatic, so the PSF at λ = qλ0 is the λ0 PSF stretched by q, scaled by 1/q² to keep its energy.
The λ0 PSF is computed once, over an internal crop of 2·⌈(cropSize/2)/q_min + 2⌉ pixels (capped at
the FFT field; about ±101 λ/D for the page at 73%, ±73 λ/D at 25%), as a fraction of the total
energy. Each wavelength's copy is resampled bilinearly into the output and the copies are averaged:
for q ≥ 1 each output pixel reads the source at r/q, with each source pixel's interpolation weights
normalised to sum to 1; for q < 1 each source pixel's energy is pushed to the four output pixels
around r·q. Both keep each wavelength's energy exactly (plain 1/q² point sampling overcounts the
core by up to 9%). The image is point-symmetric, so only the top half (of an odd grid centred on
the axis) is resampled and the rest mirrored. enclosedFraction is the band-averaged energy inside
the crop; pixelScale stays in λ0/D. bandwidth 0 takes the single-wavelength path unchanged
(`tests/broadband.test.ts` pins its values).

### `physics/spikes.ts`
```ts
/** Struts or a whole config; with bare struts the obstruction is taken as 0. */
export type SpikeInput = Strut[] | TelescopeConfig;
/** Struts with some part visible in the aperture annulus, outside every vane of a different direction. Drops width <= 0. */
export function visibleStruts(input: SpikeInput, tolDeg?: number): Strut[];
/** Distinct edge directions (mod 180°) of the visible struts and the mirror's edges, with what makes each. Groups span at most tolDeg (greedy from the smallest angle, circular merge across 180° ≡ 0°), so adding a strut never lowers the count. Sorted by mean angle in [0,180). */
export function spikeDirections(input: SpikeInput, tolDeg?: number): { angle: number; mirror: boolean; struts: number[] }[]; // default tol 0.5
/** spikeDirections(input).map(d => d.angle). */
export function distinctDirections(input: SpikeInput, tolDeg?: number): number[];
/** 2 × distinctDirections(input).length. */
export function expectedSpikeCount(input: SpikeInput, tolDeg?: number): number;
/** Directions (degrees, [0,360)) in which spikes appear: each distinct edge direction + 90 and + 270. */
export function spikeAngles(input: SpikeInput, tolDeg?: number): number[];
```
A vane hidden entirely under a wider vane of another direction leaves the pupil (and the PSF)
unchanged, so it does not count; visibility is tested on a grid of sample points across and
along each vane between the obstruction and the rim, inside the mirror.
With `config.iris`, `spikeDirections` returns the iris's `Iris.spikeGroups` (as mirror directions,
no struts) and `visibleStruts` returns [].

### `physics/strutLight.ts`
```ts
/** The light a strut spreads (Babinet: the far field of the strip it blocks), strut along 0°, raster convention, relative to the clear opening's peak π². */
export function strutLight(width: number, size: number, pixelScale: number): Float32Array;
```
Exact in x (the strip spans |x| ≤ √(1 − y²)), midpoint rule over 96 samples in y.

### `physics/sampler.ts`
```ts
/** Seeded PRNG (mulberry32), returns floats in [0, 1). */
export function mulberry32(seed: number): () => number;
/** Walker alias-method sampler over a non-negative weight array. O(n) build, O(1) per sample. */
export class AliasSampler {
  constructor(weights: ArrayLike<number>);
  readonly size: number;
  /** Fill `out` (or a new array) with `count` sampled indices. */
  sample(count: number, rng: () => number, out?: Uint32Array): Uint32Array;
  /** Draw `count` samples and increment counts[index] for each (no index buffer; the photon stream's hot loop). */
  accumulate(counts: Uint32Array, count: number, rng: () => number): void;
}
```

## worker/

### `worker/protocol.ts`
```ts
export interface PsfRequest { type: 'compute'; jobId: number; config: TelescopeConfig; options?: PsfOptions } // options carry bandwidth and bandSamples
export type PsfResponse =
  | { type: 'result'; jobId: number; result: PsfResult; ms: number }
  | { type: 'error'; jobId: number; message: string };
```
### `worker/psf.worker.ts`
Receives `PsfRequest`, calls `computePsf`, posts `PsfResponse` transferring the
`data` and `pupil` buffers.

### `worker/client.ts`
```ts
export class SupersededError extends Error {}
export class PsfClient {
  constructor();            // creates inline worker via `import PsfWorker from './psf.worker?worker&inline'`; falls back to main-thread computation (deferred with setTimeout) if Worker construction throws
  readonly usingWorker: boolean;
  /** Latest-wins: a newer call rejects any pending older promise with SupersededError. */
  compute(config: TelescopeConfig, options?: PsfOptions): Promise<PsfResult>;
  dispose(): void;
}
```

## view2d/

### `view2d/colormap.ts`
```ts
/** 256-entry RGB LUT, black → deep red → orange → yellow-white (star-like, perceptually monotone). */
export const STAR_LUT: Uint8Array; // length 768
```
### `view2d/stretch.ts`
```ts
/** Map value v >= 0 with max vmax to [0,1]. asinh: asinh(v/s)/asinh(vmax/s); log: log1p(v/s)/log1p(vmax/s). s = softening > 0. */
export function stretch(v: number, vmax: number, mode: StretchMode, softening: number): number;
```
### `view2d/sensor.ts`
```ts
export interface SensorViewOptions { seed?: number }
export const DEFAULT_WHITE_LEVEL = 2.5e-4;
export const WHITE_LEVEL_LIMITS: { min: 1e-5; max: 1 };
export const EXPECTED_MIN_PHOTONS = 1e7;
export class SensorView {
  constructor(canvas: HTMLCanvasElement, options?: SensorViewOptions);
  /** Install a new PSF: builds alias sampler, clears histogram. */
  setPsf(psf: PsfResult): void;
  /** Sample n photons into the histogram (no-op until a PSF is set). */
  addPhotons(n: number): void;
  reset(): void;                      // clear histogram, keep PSF
  readonly photonCount: number;
  readonly hasPsf: boolean;
  readonly expectedExposure: number;  // max(photonCount, EXPECTED_MIN_PHOTONS)
  stretchMode: StretchMode;           // default 'asinh'
  softening: number;                  // minimum softening in photon counts, default 1
  whiteLevel: number;                 // white point as a fraction of the expected peak count
  showExpected: boolean;              // false = photon histogram, true = expected PSF × expectedExposure
  markerAngles: number[];             // directions (deg CCW from +x) marked with ticks at the image edge
  markerColor: string;
  markerColors: string[];             // per-marker colours (markerColor where absent)
  scaleUnit: string;                  // scale bar unit, default 'λ/D' (the camera tab: 'µm')
  scalePerLambdaOverD: number;        // unit per λ/D, default 1 (the camera tab: 0.55 µm × the iris's full-stop f-number)
  /** Draw to the canvas (canvas backing store is the PSF crop size; CSS scales it). */
  render(): void;
}
```
Display mapping (both modes, N = photons of the exposure shown): white point
`W = max(2, psf.peak · N · whiteLevel)` (the core saturates, as in a real long exposure), stretch
`stretch(v, W, mode, s)` with softening `s = max(softening, W / 60)`, so the displayed dynamic
range stays fixed as the exposure deepens. The canvas backing store is `size x size`; CSS controls
display size with `image-rendering: pixelated` off (smooth). Draws a scale bar labelled in λ/D
(e.g. "10 λ/D") in the bottom-left, readable on the dark image, and short ticks at the image edge
for `markerAngles` (only the outermost pixels; the data is never altered).

## view3d/

### `view3d/optics.ts` (pure math, no three.js import, unit-tested)
Coordinates: z is the optical axis; starlight travels toward −z. Primary vertex at z = 0; secondary
in front of it at z = +s; sensor (Cassegrain focus) behind the primary at z = −b. x, y match pupil
coordinates × aperture radius.
```ts
export interface Vec3 { x: number; y: number; z: number }
export interface CassegrainDesign {
  apertureRadius: number;    // primary radius (scene units), default 1
  primaryFocalLength: number;// f1 (paraboloid z = r^2/(4 f1)), default 1.6
  secondaryZ: number;        // z of secondary vertex
  secondaryRadius: number;   // = obstruction * apertureRadius
  secondaryConic: number;    // hyperboloid conic constant K < -1
  secondaryVertexRadius: number; // R2 (radius of curvature, convex as seen from primary)
  focusZ: number;            // z of final focus (negative: behind primary)
  holeRadius: number;        // central hole in primary
}
export function designCassegrain(opts: { apertureRadius?: number; primaryFocalLength?: number; obstruction: number; backFocus?: number }): CassegrainDesign;
export interface RayPath { points: Vec3[]; hitSensor: boolean } // star-side start → strut plane → primary → secondary → sensor
/** Trace a ray entering parallel to the axis at pupil position (x, y), tilted by `tilt` (radians) toward unit direction (tx, ty) in the x-y plane. */
export function traceRay(d: CassegrainDesign, x: number, y: number, tilt?: number, tx?: number, ty?: number, startZ?: number): RayPath;
```
Real conics: primary paraboloid, secondary hyperboloid sharing the primary focus, so
on-axis rays converge at (0, 0, focusZ) to high precision (tested). A ray tilted by angle α toward
direction t lands on the sensor displaced along ±t (tested): this is the spike line,
perpendicular to the strut. The 3D secondary is clamped to 0.15–0.6 × R (designCassegrain).

Vanes and the model's exaggerated diffraction (pure, tested):
```ts
export const TUBE_RADIUS = 1.03;
export function strutFrame(s: Strut): { ux: number; uy: number; nx: number; ny: number };
export function vaneSpan(s: Strut, housingRadius: number): { s0: number; s1: number } | null;
export const DIFFRACTION_3D: { backFocus: 0.6; maxTilt: 4°; reach: 0.32 };
export interface DiffractedRays { tilt: number; reach: number; launches: {x: number; y: number}[]; paths: RayPath[] }
/** Rays from 3 points on the vane tilted ±tilt along n; tilt = min(maxTilt, atan(reach/EFL)), reduced until every ray clears the secondary and the primary's hole. Only rays that hit the sensor are returned. */
export function diffractedRays(d: CassegrainDesign, strut: Strut, housingRadius: number, startZ: number,
  opts?: { reach?: number; maxTilt?: number }): DiffractedRays;
```
Slow designs (small obstruction, long EFL) get a smaller tilt, so their landing line is shorter
(≈0.17–0.32 on the sensor); every drawn diffracted ray reaches the sensor on the ±n line
(tested for obstruction 0–0.9, offset and paired vanes).

### `view3d/strutFan.ts` (pure math, no three.js, unit-tested)
The One strut tab's geometry (docs/STRUT_TAB_SPEC.md §4). Light travels along +x; world z is
pupil x, world y is pupil y.
```ts
export const STRUT_SCENE: { starX; beamStartX; strutX: -1.2; lensX: 0; screenX: 3.2; lensRadius; screenHalf; imageRadius: 1; imageLambdaD: 64; waveSpacing; waveSpeed };
export const FOCAL: number;                              // screenX − lensX
export const STRUT_WIDTH: { min: 0.035; max: 0.3; start: 0.05 };
export function spreadLambdaD(width: number): number;    // 2 / width: the spike's first dark gap, λ/w, in λ/D
export function fanReach(width: number): number;         // where it lands on the screen (≤ imageRadius)
export function fanHalfAngle(width: number): number;     // atan(fanReach / FOCAL)
export function fanOpacity(width: number): number;
export function strutAxes(angleDeg: number): { ux; uy; nx; ny };
export function fanShape(angleDeg: number, width: number): FanShape; // wedge strut→lens (±β along n) + hull lens→spike (±reach along n), as triangles
export function beamRadius(x: number, focus: number): number;       // 1 before the lens; a cone closing at the screen as focus → 1
export function wavefrontPositions(t: number): number[];
```

### `view3d/strutScene.ts`
```ts
export type StrutCamera = 'overview' | 'along' | 'across' | 'screen';
export type StrutStep = 1 | 2 | 3 | 4 | 5;
export class StrutScene {
  constructor(host: HTMLElement, options: { theme: ThemeMode; reducedMotion?: boolean });
  readonly supported: boolean; onUnsupported: (() => void) | null;
  setStrut(angleDeg: number, width: number): void;
  setStep(step: StrutStep, camera: StrutCamera): void;  // fades the lens and strut in or out, tweens the camera
  setCameraPreset(p: StrutCamera): void;
  setImage(canvas: HTMLCanvasElement): void; imageChanged(): void; // the screen's texture
  setPaused(paused: boolean): void; setTheme(t: ThemeMode): void;
  getOrbit(): { azimuth: number; elevation: number };   // degrees; turn about the vertical (0 = side-on, screen right), tilt above horizontal
  setOrbit(azimuthDeg: number, elevationDeg: number): void; // keeps distance and target; tilt clamped to ±85°
  onOrbitChange: ((o: { azimuth: number; elevation: number }) => void) | null; // at most once a frame, however the camera moved
  onUserMove: (() => void) | null;                       // the reader turned the view (drag or setOrbit)
  setStrutOnly(on: boolean): void;                       // past the strut, hide the starlight (beam, wavefronts, focus): only the fan is left
  start(): void; stop(): void; resize(w: number, h: number): void; renderOnce(): void; dispose(): void;
}
```
No rays: the beam is a translucent cylinder/cone, wavefronts are shader discs (rim + faint fill,
the strut's shadow cut out past the strut), and the fan is one translucent mesh with bands that
move with the wavefronts. DOM labels appear with the step that introduces their part.

### `view3d/cameras.ts`
```ts
export interface SceneBounds { zMin: number; rings: number[]; radius: number; starZ: number; starRadius: number }
/** Distance along `dir` at which all points fit a camera with vertical FOV fovDeg and the given aspect. */
export function fitDistance(points: Vector3[], target: Vector3, dir: Vector3, fovDeg: number, aspect: number): number;
export function cameraPose(preset: CameraPreset, strut: Strut | undefined, bounds: SceneBounds, aspect: number, fovDeg: number): CameraPose;
```
Every preset frames the whole scene (sensor to the star's glow) for the actual aspect ratio.
`default`: three-quarter view. `along`: looking back along the highlighted vane (10° above the
pupil plane), so the plane of the axis and n, in which its diffracted rays fan out, faces the
camera and its cylindrical waves look like arcs. `across`: looking along the vane's normal n from
22° above, so the vane runs left-right and each fan is seen nearly edge-on, as a thin sheet.

### `view3d/scene.ts`
```ts
export interface TelescopeSceneOptions { theme: ThemeMode; reducedMotion?: boolean }
export class TelescopeScene {
  constructor(host: HTMLElement, options: TelescopeSceneOptions); // creates its own canvas inside host
  setConfig(config: TelescopeConfig): void;
  setHighlightedStrut(index: number): void;  // which strut's diffraction is shown; clamps; -1 if none
  setCameraPreset(p: CameraPreset): void;     // tweened
  setLabelsVisible(visible: boolean): void;   // DOM part labels (overview camera, views ≥ 420 px wide)
  setTheme(t: ThemeMode): void;
  readonly supported: boolean;                // false if WebGL is unavailable or the context was lost
  onUnsupported: (() => void) | null;         // called on context loss
  start(): void; stop(): void;                // animation loop (requestAnimationFrame)
  readonly running: boolean;
  resize(width: number, height: number): void;
  renderOnce(): void;
  dispose(): void;
}
```
Content: star (glowing point far up +z), plane wavefronts (translucent discs/rings, animated
toward −z, with a visible gap/shadow cast by struts and the secondary), tube outline, spider
vanes, convex secondary, primary with central hole, sensor plane with a marked focus point and a
line marking where the highlighted strut's diffracted light lands, undiffracted rays (traced,
converging to focus), diffracted rays from the highlighted strut (tilted perpendicular to it,
exaggerated ~4°, traced to the sensor line), and expanding cylindrical wave shells around the
highlighted strut. A fixed DOM label "Not to scale · diffraction angles exaggerated" is the
page's responsibility. Camera presets: see cameras.ts. OrbitControls for mouse/touch; keyboard
handled by the page's buttons. The camera re-frames on resize until the user orbits. Rebuilds
dispose geometries only; the shared materials are disposed once, in `dispose()`, which also
releases the GL context (`forceContextLoss`). The wavefront mask's central shadow matches the
secondary housing the model draws. Small DOM labels (Star, Spider vane, Secondary (convex),
Primary (concave), Sensor) are positioned each frame from projected world points.

## app/ and the page

### Tabs
Four ARIA tabs above the content, **Telescopes** (`#panel-telescope`), **Camera**
(`#panel-camera`), **Diffraction** (`#panel-diffraction`) and **One strut** (`#panel-strut`);
arrows, Home and End move between them, and the other tabs set the URL hash `#camera`
(`#cameras` also opens it), `#diffraction` (`#waves` too) and `#strut` (`#one-strut` too). The
diffraction and one-strut tabs have their own views inside their panels: the shared `#views`
section is hidden there and the PSF pipeline does nothing (`requestPsf` returns at once);
`diffractionTab.setShown()` and `strutTab.setShown()` start and stop their loops. Links with `data-goto-tab` in
the intros switch tabs. Each panel holds its own intro and controls card; the views
below are shared: the sensor serves both, the 3D figure (`#view-3d`) shows on the telescope tab
and the chart figure (`#view-chart`) on the camera tab, and the footer swaps its notes. `main.ts`
keeps one PSF pipeline: `activeConfig()` and `activeLight()` give the tab's geometry and light,
so switching tabs requests that tab's PSF, and a result that lands after the tab changed is dropped, never drawn; the 3D scene stops while the camera tab shows (it is
not resized to nothing while hidden). On the camera tab the sensor's scale bar reads µm
(`scalePerLambdaOverD` = 0.55 × the iris's full-stop f-number, set again when the iris changes)
and its edge ticks mark every spike, coloured by kind.

### `index.html` + `src/main.ts`
One static page: preamble, controls card (aperture diagram, spike-count badge, Hubble/Roman/
JWST/Keck preset buttons, primary-mirror shape buttons, strut chip list with × remove, Add strut
/ Remove selected / Remove all, a log-scale width slider for the selected strut with Apply to
all, Light buttons), then the views: the
sensor (SensorView canvas, Pause/Reset photons) beside the 3D scene (TelescopeScene, camera
buttons). `main.ts` owns the state (`cfg: TelescopeConfig`, `selected` strut index, the preset
the config still matches) and is the only module that touches the page DOM. Changing the mirror
keeps the struts; the preset button stays lit only if mirror and struts still match a preset.
The 3D scene ignores `cfg.aperture` and draws a round primary; its label says so.
- Strut width (`app/widthScale.ts`): the slider has 200 log steps over LIMITS.width (about 2.3%
  each) and widths are rounded to 3 significant figures, so every step changes the width. It sets
  the selected strut's width; with no struts it sets the width the next added strut gets
  (`lastStrutWidth`, which otherwise follows the selected strut). Changing a width keeps a preset
  lit only if the config still matches it.
- Light (`light: LightId`, default 'filter'): sets `bandwidth` in the PSF options (15 wavelengths).
  The PSF cache key is the config plus the bandwidth, so changing the light recomputes the image
  and choosing the current light again does not.
- Help: each control group's heading has a "?" button (`app/help.ts`) that toggles an inline
  panel of explanation; only labels, values and the spike-count badge stay visible. The preset,
  mirror and light panels describe the current selection and update with it.
- Every edit goes through `setConfig` (sanitised): re-renders the controls, schedules a 3D
  update (coalesced to one `scene.setConfig` + `setHighlightedStrut` per animation frame),
  updates the sensor's pink edge ticks for the selected strut, and requests a PSF.
- PSF requests are serialised: while one is computing, later edits wait, and when it lands a
  new one is computed for the latest struts if they changed. A drag therefore refreshes the
  image as fast as the worker allows without superseding every request.
- Exposure: opens with 1,000 photons; rate `min(4e6, max(1000, N·ln 10))` per second;
  6 ms sampling budget per frame; stops at 2·10⁹. A new PSF re-exposes min(previous, 200,000)
  (paused: a static 2,000,000-photon exposure). PSF options `{pupilSize: 256, pad: 2,
  cropSize: 256, bandwidth, bandSamples: 15}`.
- Pauses when the views leave the viewport or the tab is hidden; starts paused under
  `prefers-reduced-motion`. Page theme (auto/light/dark, saved in localStorage) is applied to
  the CSS and the 3D scene.

### `app/strutTab.ts`
```ts
export class StrutTab {
  constructor(options: { theme: ThemeMode; reducedMotion?: boolean });
  setShown(shown: boolean): void;   // creates the scene on first show, starts/stops its loop, requests images
  setTheme(t: ThemeMode): void;
}
export function colourImage(psf: PsfResult): HTMLCanvasElement; // log stretch over 5 decades below its peak, STAR_LUT
export function colourData(data: Float32Array, n: number, ref: number): HTMLCanvasElement; // the same, below `ref`
```
Owns the walkthrough, the opening SVG (drag to turn), the image canvas (also the 3D screen's
texture) and its own `PsfClient`. Images are computed once per width with the strut along 0°
and rotated for other angles (exact: round opening, strut through the centre); the clear
opening's image once. A width change shows the nearest cached image until its own lands.

### `app/strutEditor.ts`
```ts
export function rimPoint(s: Strut): { x: number; y: number; angle: number }; // where the vane meets the rim
export function angleForRim(s: Strut, rimAngle: number): number;            // inverse: vane angle putting its rim end there
export class StrutEditor {
  constructor(cb: { onMove(i, angle); onSelect(i); onRemove(i); onDrag?(dragging) });
  readonly element: SVGSVGElement;
  render(struts: Strut[], obstruction: number, selected: number, aperture?: ApertureId): void; // updates in place
  focusHandle(index: number): void;
}
```
SVG of the aperture (seen from the star, y up) with the mirror (a disc, or one polygon per
segment inside a dashed tube circle; segment gaps drawn as thin lines), the obstruction, the
vanes (which run out to the tube, the unit circle; drawn true to width but at least
0.012 R wide, with a 0.12 R invisible hit line) and one numbered handle per vane on a track just outside the rim. Dragging a handle
or vane (pointer captured on the SVG) moves the vane so its rim end follows the pointer, in 0.5°
steps; offset vanes (Roman) keep their offset. Handles are `role="slider"`: arrows turn by 1°
(Shift 15°), Delete/Backspace removes. The editor only reports intents.

### `app/cameraTab.ts`
```ts
export const EDGE_TICK_COLORS: { long: '#338ced'; nub: '#e76624'; side: '#338ced' };  // sensor ticks (the sensor is always dark)
export class CameraTab {
  constructor(onChange: (what: 'iris' | 'light') => void);
  model: 'iphone18' | 'lens'; blades: number; curved: boolean;
  iris: Iris;                          // irisFor(the current design)
  rotor: number;                       // the iris's control angle
  light: LightId;                      // 'laser' | 'green' | 'white' (default)
  config(): TelescopeConfig;           // { iris: IrisConfig, obstruction: 0, struts: [] }
  setIris(model, blades, curved): void;
  markers(): { angles: number[]; colors: string[] };
  markerLegend(): string;
  spikeCount(): number;
  setChartShown(shown: boolean): void; // the chart is built (a few hundred openings) the first time it shows a design
  render(): void;
}
```
Owns the camera tab's state and controls: the iris buttons (iPhone 18 Pro, Lens iris), the lens
iris's blade-count slider (3–12) and Straight/Curved edges buttons, the iris diagram, the
f-number slider (200 positions evenly in log f-number; a drag snaps to a marked stop within 2
positions, a one-position arrow-key move never does), the stop buttons (built per design from
`camera.stops`), the light buttons and the badge ("= 2 × k directions: … edges, opposite ones
parallel" or "no two parallel", how much edge the iPhone's weaker kind has, how wide a curved
edge's fan is). The iPhone opens at f/1.8, a lens iris at f/4; changing the blade count or edges
keeps the f-number. Elements with `data-iris="iphone18|lens"` (intro, help, footer) show for
their design only; the diagram's key and the chart's caption are written per design.

### `app/irisEditor.ts`
```ts
export class IrisEditor {
  constructor(cb: { onRotor(rotor: number): void; onDrag?(dragging: boolean): void });
  readonly element: SVGSVGElement;
  render(iris: Iris, rotor: number): void;   // rebuilds the plate, ring and blade paths when the design changes
}
```
SVG of the whole mechanism from behind the lens (±`diagram.view` stop radii): the base plate
with the round stop, the ring (ticks every 10°, turned to `ringAngle(rotor)`, so it visibly
turns), the blades (outline with holes, even-odd, translucent so overlaps and slots show; clipped
to the plate; blade 0 outlined to follow), the opening's edges of each spike-making kind in its
colour, then the pins on top. The key below it is written from `diagram.pinNames`. A drag
anywhere (pointer captured) changes the opening's equivalent radius N_open/N by the pointer's
change in distance from the centre, so the edge follows it.

### `app/irisChart.ts`
```ts
export class IrisChart { readonly element: HTMLDivElement; render(iris: Iris, rotor: number): void; }
```
Two SVG charts sharing a log f-number axis (ticks at the design's stops). Top: the total length of
each spike-making kind of edge (mm, axis fitted to the design), with the spike count across the
range above it. Bottom, for straight edges: the direction of one spike of each kind (unwrapped
along the range; the others repeat every 360°/N for an even number of blades, 180°/N for an
odd); for curved edges: the widest fan as a share of the gap between spikes (0–200%, with a line
at 100%, where the fans meet). Legend, direct labels (with more than one kind), a line and dots at
the current f-number, a hover hairline with a tooltip, and a table of values at the stops and the
geometric means between them. Colours `--edge-long` and `--edge-nub` (validated as a categorical
pair in light and dark); a lens iris's edges use `--edge-long`.

### `app/help.ts`
```ts
/** Wire every `.help-btn[aria-controls]` under root to show/hide its panel. */
export function setupHelp(root?: ParentNode): void;
```
Each "?" is a native button (Enter, Space, click and tap toggle it) with `aria-expanded` and
`aria-controls` naming a `hidden` panel. Escape anywhere in the button's `.control-group` closes
its open panel and returns focus to the button. The button is 22 px with a 36 px hit area.

### `app/lifecycle.ts`
`watchVisibility`, `watchSize`, `watchMedia`, `mediaMatches`, `Debouncer`.

### `app/styles.css`
Page stylesheet; light/dark via `prefers-color-scheme` or `data-theme` on `<html>`. The sensor
image stays dark in both themes.

## waves/ (the Diffraction tab's ripple tank)

All lengths in the tab are in **tank units**: the visible field is 1 high and `ASPECT` = 1.6
wide, x from the left edge (where the waves enter), y from −0.5 at the bottom, up. Grid cells:
Δx = 1, c = 1, Δt = `COURANT` = 0.5; cell (i, j) has its centre at tank
((i + 0.5 − PML)/H, (j + 0.5 − PML)/H − 0.5), row 0 at the bottom.

### `waves/scheme.ts`
Constants and math shared by the GPU and CPU tanks: `COURANT`, `PML_CELLS` (32),
`PML_SIGMA_MAX`, `PML_POWER`, `OBSTACLE_SIGMA` (0.8), `RAMP_PERIODS`, `MAX_COMPONENTS` (4);
`pmlSigma(d)`, `pmlDepth(pos, n)`, `discreteK(λ)` (the scheme's exact plane-wave wavenumber),
`ramp`, `componentUniform` (phase etc. computed in double precision on the CPU),
`incidentAt(uniforms, x)`, `coverage(signedDistance)`, and `IncidentWave` (the incident wave's
components: a change of λ fades the old wave out behind a front as the new one comes in;
`setLambda` returns false if too many are in flight). The scheme: p = px + py at cell centres,
vx at (i+½, j), vy at (i, j+½); scattered fields only; obstruction damping on the total field
gives a source −σ·incident; outermost faces rigid (v = 0).

### `waves/stepper.ts`
`CpuTank(width, height, λcells)`: the same scheme on Float64Arrays, `mask`, `step()`,
`total(i, j)`, `scattered(i, j)`. For tests only.

### `waves/gpuSim.ts`
`unsupportedReason(gl)` (null, or why: no WebGL2 or no `EXT_color_buffer_float`) and
`GpuTank(gl, width, height, λcells)`: RGBA32F ping-pong state (px, py, vx, vy), an R32F mask,
velocity and pressure passes per `step()`, `accumulateScreen(col, weight)` (adds weight·p² per
visible row into a 1-row texture), `readAccum()`, `clearAccum()`, `setMask`, `setLambda`,
`restart`, `resize`, and `render(w, h, colors, scale)` (bilinear field, incident added
analytically, obstructions filled).

### `waves/shapes.ts`
`Shape` = `RectShape {x, y, w (along x), h (along y), angle°}` | `CircleShape {x, y, r}`;
`signedDistance`, `halfExtents`, `rasterize(shapes, grid)` (antialiased coverage),
`hitTest`, `blockedIntervals` / `openIntervals` (projection onto y), `xExtent`; presets:
`PRESET_IDS`, `PRESET_SPECS` (label and sliders, ranges in λ), `defaultParams(λ)`,
`fitParams(id, p)` (slits fitted within 0.9 of the height with a bar between them),
`buildPreset(id, p)`, `sameShapes`. Barriers stand at `BARRIER_X` = 0.48, `BARRIER_DEPTH` = 0.02
deep, and reach ±0.8, through the absorbing layers at every grid size.

### `waves/shadowReference.ts`
`shadowReference(shapes, λ, screenX, rows)`: intensity per row of the thin-screen
(angular-spectrum) solution, relative to the unobstructed wave; 1s without shapes.

### `waves/readout.ts`
`centralBand(data, row)` (nearest bright band and its dark fringes) and
`fresnel(shapes, λ, distance)` (a²/(λL) for the widest bounded opening, else obstruction; null
for an edge).

### `waves/fieldView.ts`, `waves/waveGraph.ts`
The SVG overlay on the field (outlines, handles, screen line, hover line; pointer and keyboard
editing through callbacks) and the graph (`WaveGraph`, vertical beside the field or horizontal
below it) and `drawStrip`.

### `app/diffractionTab.ts`
`DiffractionTab({reducedMotion})` with `setShown(bool)` and `readTheme()`. Owns the shapes,
preset and parameters, λ, the screen, playback, the `GpuTank`, the measurement (one GPU
accumulation per period, split exactly at period boundaries; a ring of the last 4 periods; a
settle time after each change, from the distance the change has to travel to the screen), the
optional reference, pins, readout and adaptive resolution. It writes `data-steps`, `data-grid`,
`data-settled`, `data-shapes` and `data-ref-rms` on `#wave-stage` for the smoke test.

## Build
`npm run build` → `dist/` (static site; three.js and the PSF worker bundled, the worker
inlined). `scripts/smoke.mjs` drives the built page in headless Chromium.
