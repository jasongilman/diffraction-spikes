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
- roman: `approximate: true`, obstruction 0.32, pairs mode
  `{pairs: 3, splay: 16, separation: 0.2, rotation: 90, width: 0.025}` → 12 spikes.
  Description must say the real strut angles are not published and this is an approximation.
- none: obstruction 0.33, no struts → 0 spikes.

### `config/parse.ts`
```ts
export const LIMITS: {
  maxStruts: 12; maxPairs: 6;
  width: {min: 0.002, max: 0.2}; offset: {min: -0.9, max: 0.9};
  obstruction: {min: 0, max: 0.9}; splay: {min: 0, max: 90}; separation: {min: 0, max: 0.9};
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
/** Distinct strut directions modulo 180°, merged within tolDeg (circularly, so 179.8 ≈ 0.1). Ignores struts with width <= 0. Returns sorted representative angles in [0,180). */
export function distinctDirections(struts: Strut[], tolDeg?: number): number[]; // default tol 0.5
/** 2 × distinctDirections(struts).length. */
export function expectedSpikeCount(struts: Strut[], tolDeg?: number): number;
/** Directions (degrees, [0,360)) in which spikes appear: each distinct strut direction + 90 and + 270. */
export function spikeAngles(struts: Strut[], tolDeg?: number): number[];
```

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
export class SensorView {
  constructor(canvas: HTMLCanvasElement, options?: SensorViewOptions);
  /** Install a new PSF: builds alias sampler, clears histogram. */
  setPsf(psf: PsfResult): void;
  /** Sample n photons into the histogram (no-op until a PSF is set). */
  addPhotons(n: number): void;
  reset(): void;                      // clear histogram, keep PSF
  readonly photonCount: number;
  stretchMode: StretchMode;           // default 'asinh'
  softening: number;                  // default 1 (in photon counts for 'photons' mode; scaled for expected mode)
  showExpected: boolean;              // false = photon histogram, true = expected PSF × photonCount (or PSF alone if 0 photons)
  /** Draw to the canvas (canvas backing store is the PSF crop size; CSS scales it). */
  render(): void;
}
```
The canvas backing store is `size x size`; CSS controls display size with `image-rendering: pixelated` off
(smooth). Draws a scale bar labelled in λ/D (e.g. "10 λ/D") in the bottom-left, readable on the dark image.

### `view2d/pupilInset.ts`
```ts
/** Draw the pupil mask into a small canvas: open = light, blocked = dark, with a thin aperture outline. */
export function drawPupilInset(canvas: HTMLCanvasElement, pupil: Float32Array, size: number): void;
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
perpendicular to the strut.

### `view3d/scene.ts`
```ts
export interface TelescopeSceneOptions { theme: ThemeMode; reducedMotion?: boolean }
export class TelescopeScene {
  constructor(host: HTMLElement, options: TelescopeSceneOptions); // creates its own canvas inside host
  setConfig(config: TelescopeConfig): void;
  setHighlightedStrut(index: number): void;  // which strut's diffraction is shown; clamps; -1 if none
  setCameraPreset(p: CameraPreset): void;     // tweened
  setTheme(t: ThemeMode): void;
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
element's responsibility. Camera presets: `default` (3/4 view), `along` (looking along the
highlighted strut's axis, so cylindrical waves look like circles), `across` (perpendicular to the
strut and the optical axis). OrbitControls for mouse/touch; keyboard handled by element buttons.

## element/

### `element/SpikeTelescope.ts`
Custom element `<spike-telescope>`, Shadow DOM. Attributes:
`preset`, `struts` (JSON), `obstruction`, `pairs`, `splay`, `pair-separation`, `pair-rotation`,
`strut-width`, `views` (both|3d|sensor), `controls` (default true; "false" hides the panel),
`stretch` (asinh|log), `photon-rate` (photons/s, default 20000), `autoplay` (default true),
`theme` (auto|light|dark, default auto).
Precedence: `struts` JSON > pairs attributes > `preset` (default hubble).
JS API: `config` get/set (TelescopeConfig), `play()`, `pause()`, `reset()`, read-only
`expectedSpikes`. Events: `config-change` (detail: {config, expectedSpikes}).
Lifecycle: IntersectionObserver + visibilitychange pause the 3D loop and photon stream; resume
when visible if playing. ResizeObserver → layout `wide` (side by side) vs `narrow` (stacked).
`prefers-reduced-motion: reduce` → starts paused. All listeners/observers removed and three.js
resources disposed in `disconnectedCallback`.

### `element/controls.ts`
Builds the control panel from native labelled inputs: preset select; mode (individual struts | pairs);
strut list (each a `<fieldset>` with angle/width/offset range + number inputs, remove button);
add-strut button (disabled at 12); pairs inputs; obstruction; highlighted strut; camera preset
buttons; play/pause, reset; stretch select, softening; show-expected toggle; photon-rate.
Keyboard accessible, visible focus, `aria-live="polite"` region for the spike count.

### `element/styles.ts`
Exported CSS string. Theme via CSS custom properties on `:host`, light/dark via `theme`
attribute or `prefers-color-scheme`. Sensor image background stays dark in both themes.

## Entry: `src/index.ts`
Defines the element if not already defined; re-exports types, `PRESETS`, `computePsf`,
`expectedSpikeCount`, and the `SpikeTelescope` class.
