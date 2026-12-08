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
export const PRESET_IDS: PresetId[];          // display order: hubble, tri, roman, none
export function getPreset(id: string): Preset | undefined;
```
- hubble: obstruction 0.33, 4 radial vanes at 0/90/180/270, width 0.02 → 4 spikes.
- tri: obstruction 0.33, 3 radial vanes at 90/210/330, width 0.02 → 6 spikes.
- roman: `approximate: true` (measured to about ±1°), obstruction 0.30, six individual struts
  (no `pairs`): directions 136.7/43.3, 257.5/161.4, 18.6/282.5° (pair bisectors 90/209.5/330.5°,
  splays 93.4/96.1/96.1°), offsets ∓0.18 within each pair, width 0.064 → 12 spikes. Description cites the Phase C pupil (Riggs/JPL 2020, via IPAC), the STPSF
  WFI pupil, and Krist et al. 2023. See the comment in presets.ts.
- none: obstruction 0.33, no struts → 0 spikes.

### `config/parse.ts`
```ts
export const LIMITS: {
  maxStruts: 12; maxPairs: 6;
  width: {min: 0.002, max: 0.2}; offset: {min: -0.9, max: 0.9};
  obstruction: {min: 0, max: 0.9}; splay: {min: 0, max: 120}; separation: {min: -0.9, max: 0.9};
};
export function expandPairs(spec: PairsSpec): Strut[];
export function normalizeAngle(deg: number): number;          // to [0, 360)
export function sanitizeConfig(c: Partial<TelescopeConfig>): TelescopeConfig; // clamp, drop bad, max 12
/** Parse the JSON in a `struts` attribute: either Strut[] or {obstruction?, struts}. Throws a readable Error on bad input. */
export function parseStrutsAttribute(json: string): Partial<TelescopeConfig>;
```
`expandPairs`: spoke k (k = 0..pairs-1) at φ = rotation + k·360/pairs; emits
`{angle: φ + splay/2, offset: +separation/2, width}` then `{angle: φ - splay/2, offset: -separation/2, width}`.
Angles normalised to [0, 360).

## physics/ (pure, DOM-free, runs in worker and in Node tests)

### `physics/fft.ts`
```ts
/** In-place radix-2 complex FFT. length must be a power of two. inverse => scaled by 1/n. */
export function fft1d(re: Float64Array, im: Float64Array, inverse?: boolean): void;
/** In-place 2D FFT of an n x n row-major complex array. */
export function fft2d(re: Float64Array, im: Float64Array, n: number, inverse?: boolean): void;
export function isPowerOfTwo(n: number): boolean;
```

### `physics/pupil.ts`
```ts
/** Transmission (0..1) at a point in pupil coordinates. Exact, no anti-aliasing. */
export function pupilTransmissionAt(config: TelescopeConfig, x: number, y: number): 0 | 1;
/** True if (x, y) lies on strut s (ignores aperture/obstruction). */
export function pointInStrut(s: Strut, x: number, y: number): boolean;
/** Anti-aliased n x n mask (raster convention), supersample^2 samples per pixel. */
export function rasterizePupil(config: TelescopeConfig, n: number, supersample?: number): Float32Array;
/** Open-area fraction helpers for tests and UI: analytic area of the clear aperture ignoring strut overlaps. */
export function approxOpenArea(config: TelescopeConfig): number;
```

### `physics/psf.ts`
```ts
export const DEFAULT_PSF_OPTIONS: Required<PsfOptions>; // {pupilSize: 256, pad: 4, cropSize: 512, supersample: 4}
export function computePsf(config: TelescopeConfig, options?: PsfOptions): PsfResult;
```
Steps: rasterize pupil → embed centred in an (pupilSize·pad)² zero array → fft2d →
|F|² → fftshift → crop centred cropSize² → record enclosedFraction → normalise crop to sum 1.
Optical axis at crop pixel (cropSize/2, cropSize/2). Must obey the raster convention so a strut
at θ yields a spike at θ+90° in the displayed (row 0 = top) image.

### `physics/spikes.ts`
```ts
/** Struts or a whole config; with bare struts the obstruction is taken as 0. */
export type SpikeInput = Strut[] | TelescopeConfig;
/** Struts with some part visible in the aperture annulus, outside every vane of a different direction. Drops width <= 0. */
export function visibleStruts(input: SpikeInput, tolDeg?: number): Strut[];
/** Distinct directions (mod 180°) of the visible struts. Groups span at most tolDeg (greedy from the smallest angle, circular merge across 180° ≡ 0°), so adding a strut never lowers the count. Returns sorted mean angles in [0,180). */
export function distinctDirections(input: SpikeInput, tolDeg?: number): number[]; // default tol 0.5
/** 2 × distinctDirections(input).length. */
export function expectedSpikeCount(input: SpikeInput, tolDeg?: number): number;
/** Directions (degrees, [0,360)) in which spikes appear: each distinct strut direction + 90 and + 270. */
export function spikeAngles(input: SpikeInput, tolDeg?: number): number[];
```
A vane hidden entirely under a wider vane of another direction leaves the pupil (and the PSF)
unchanged, so it does not count; visibility is tested on a grid of sample points across and
along each vane between the obstruction and the rim.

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
export interface PsfRequest { type: 'compute'; jobId: number; config: TelescopeConfig; options?: PsfOptions }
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

### `view2d/pupilInset.ts`
```ts
/** Draw the pupil mask into a small canvas: open = light, blocked = dark, with a thin aperture outline; optionally one vane filled in a highlight colour. */
export function drawPupilInset(canvas: HTMLCanvasElement, pupil: Float32Array, size: number,
  highlight?: { strut: Strut; obstruction: number; color: string }): void;
```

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
element's responsibility. Camera presets: see cameras.ts. OrbitControls for mouse/touch; keyboard
handled by element buttons. The camera re-frames on resize until the user orbits. Rebuilds
dispose geometries only; the shared materials are disposed once, in `dispose()`, which also
releases the GL context (`forceContextLoss`). The wavefront mask's central shadow matches the
secondary housing the model draws. Small DOM labels (Star, Spider vane, Secondary (convex),
Primary (concave), Sensor) are positioned each frame from projected world points.

## element/

### `element/SpikeTelescope.ts`
Custom element `<spike-telescope>`, Shadow DOM. Attributes:
`preset`, `struts` (JSON), `obstruction`, `pairs`, `splay`, `pair-separation`, `pair-rotation`,
`strut-width`, `views` (both|3d|sensor), `controls` (default true; "false" hides the panel but
keeps a Play/Pause button), `stretch` (asinh|log), `photon-rate` (maximum photons/s the exposure
ramps up to, default 4,000,000, range 100–20,000,000), `autoplay` (default true; ignored under
prefers-reduced-motion), `theme` (auto|light|dark, default auto).
Precedence: `struts` JSON > pairs attributes > `preset` (default hubble).
JS API: `config` get/set (TelescopeConfig; readable and settable before connection, and a value
set before the element is defined is upgraded), `play()`, `pause()`, `reset()`, read-only
`expectedSpikes` (from the config, so hidden vanes don't count). Events: `config-change`
(detail: {config, expectedSpikes}).
Exposure: PSF options `{pupilSize: 256, pad: 2, cropSize: 256}` (0.5 λ/D per pixel, ±64 λ/D).
A fresh exposure opens with 1,000 photons; a new PSF replacing an exposure re-exposes
min(previous, 200,000). Each frame adds `min(photonRate, max(1000, N·ln 10)) · dt` photons (×10
per second while ramping), throttled to a 4 ms sampling budget per frame shared by all
streaming instances (cost per photon measured on the fly), and stops at 2·10⁹. Paused: a new
PSF shows a static exposure of 2,000,000 photons (or the previous count, up to 3,000,000).
Lifecycle: IntersectionObserver + visibilitychange pause the 3D loop and photon stream; resume
when visible if playing. ResizeObserver → layout `wide` (side by side) vs `narrow` (stacked).
`prefers-reduced-motion: reduce` → starts paused. All listeners/observers removed and three.js
resources disposed in `disconnectedCallback`. Attributes are read on the first connect only;
later reconnects keep geometry, display settings, pause state, the PSF and the photons. A PSF is
requested whenever the sensor is shown and the installed PSF's config differs from the current
one (so changes made with `views="3d"` are picked up). Attribute errors and PSF errors are kept
apart and each clears when superseded. The class extends `HTMLElement` only where it exists, so
the module imports in Node/SSR. Styles are a shared constructable stylesheet
(`adoptedStyleSheets`, not subject to CSP `style-src`), with a `<style>` fallback.
Linking the views: the highlighted vane's spike direction is ticked at the sensor image's edge,
the vane is filled in the aperture inset, both in the 3D view's pink.

### `element/controls.ts`
`ViewToolbar`: play/pause, reset and the camera preset buttons, placed between the views and the
panel so they precede the strut list in DOM order; compact mode (controls="false") keeps only
Play/Pause. `CAMERA_EXPLANATIONS`: the one-line text shown under the 3D view per preset.
`ControlPanel`: native labelled inputs: preset select; obstruction; mode (individual struts |
pairs; a round-trip through pairs mode restores the individual struts if the pairs were not
edited); strut list (each a `<fieldset>` with angle/width/offset range + number inputs, remove
button); add-strut button (disabled at 12); pairs inputs; highlighted strut; white level (% of
core peak), stretch select, minimum softening; show-expected toggle; max photon rate.
Keyboard accessible, visible focus, `aria-live="polite"` region for the spike count.

### `element/styles.ts`
Exported CSS string. Theme via CSS custom properties on `:host` (including `--st-error` and
`--st-control-border`, which keeps form-control borders at ≥ 3:1 contrast), light/dark via `theme`
attribute or `prefers-color-scheme`. Sensor image background stays dark in both themes.

## Entry: `src/index.ts`
Defines the element if not already defined (and only where `customElements` exists); exports
`SpikeTelescope`, `TAG_NAME`, `PRESETS`, `PRESET_IDS`, `getPreset`, `computePsf`,
`expectedSpikeCount`, `distinctDirections`, `spikeAngles`, `visibleStruts`, and the types
(`ConfigChangeDetail`, `SpikeInput` and everything in `config/types.ts`).

## Build
`npm run build:lib` → `dist/spike-telescope.js` (+ map; three.js and the worker inlined, no code
splitting) and `dist/types/**/*.d.ts` (`tsc -p tsconfig.build.json`). `package.json` `exports`
points at both. three.js is a devDependency. `scripts/check-bundle.mjs` also imports the bundle
in Node and checks the declarations exist.
