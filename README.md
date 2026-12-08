# `<spike-telescope>`

An embeddable web component that explains **how diffraction spikes form** in reflecting
telescopes. It shows two linked views:

- **Inside the telescope (3D):** a Cassegrain telescope with real conic mirrors. Plane
  wavefronts from a star are clipped by the secondary mirror and the spider vanes. Light
  diffracted by the highlighted vane is shown as cylindrical waves and as rays that the mirrors
  focus onto a line on the sensor, perpendicular to the vane.
- **On the sensor (2D):** the real point-spread function (PSF), computed by FFT from the
  aperture you configure. The image builds up **photon by photon**, with real shot noise.
  The exposure speeds up as it goes (see [Exposure](#exposure-and-display)), so within a few
  seconds millions of photons have arrived and the faint spikes stand out from the noise, as
  they do on real photos of bright stars.

The two views are linked: the highlighted vane's diffracted light is pink in the 3D view, its
spike is marked with pink ticks at the edge of the sensor image, and the vane is pink in the
aperture inset.

It is a single self-contained ES module (three.js and the PSF worker are bundled in). It makes
no network requests and loads no remote assets.

## Embedding

```html
<script type="module" src="spike-telescope.js"></script>

<spike-telescope preset="hubble"></spike-telescope>
```

The element is `display: block` and fills the width of its container. It uses Shadow DOM, so
page styles do not leak in.

### Attributes

| Attribute | Values | Default | Meaning |
|---|---|---|---|
| `preset` | `hubble`, `tri`, `roman`, `none` | `hubble` | Starting geometry (see Presets) |
| `struts` | JSON | – | Custom vanes: `Strut[]` or `{"obstruction": 0.3, "struts": [...]}` |
| `obstruction` | 0–0.9 | from preset | Secondary-mirror radius as a fraction of the aperture radius |
| `pairs` | 1–6 | – | Pairs mode: number of V-shaped vane pairs (spokes) |
| `splay` | 0–120 (°) | 16 | Pairs mode: full angle between the two vanes of a pair |
| `pair-separation` | −0.9–0.9 | 0.2 | Pairs mode: separation of the two vanes at the centre (× R). Negative values make each V point inward, crossing out along its spoke |
| `pair-rotation` | degrees | 90 | Pairs mode: angle of the first spoke |
| `strut-width` | 0.002–0.2 | 0.02 (0.025 in pairs mode, 0.064 for `roman`) | Vane width (× R) for presets and pairs mode |
| `views` | `both`, `3d`, `sensor` | `both` | Which views to show |
| `controls` | `true`, `false` | `true` | `false` hides the control panel (a Play/Pause button stays) |
| `stretch` | `asinh`, `log` | `asinh` | Brightness stretch of the sensor image |
| `photon-rate` | photons/s | 4000000 | Maximum photon rate the exposure ramps up to (100 to 20,000,000) |
| `autoplay` | `true`, `false` | `true` | Start streaming photons and animating immediately |
| `theme` | `auto`, `light`, `dark` | `auto` | `auto` follows `prefers-color-scheme` |

**Precedence of the geometry attributes:** `struts` JSON beats the pairs attributes, which beat
`preset`. `obstruction` overrides the obstruction from any source. `strut-width` applies to
presets and pairs mode; a `struts` JSON sets its own widths. Invalid values are ignored with a
warning in the console and a short message in the element, and the next source is used.

A vane is `{ "angle": degrees, "width": ×R, "offset": ×R }`. `width` defaults to 0.02 and
`offset` to 0. A non-zero `offset` shifts the vane sideways off the centre.

```html
<spike-telescope
  obstruction="0.3"
  struts='[{"angle": 30, "width": 0.02}, {"angle": 150}, {"angle": 270, "offset": 0.1}]'>
</spike-telescope>

<spike-telescope pairs="4" splay="12" pair-separation="0.15" views="sensor" controls="false"></spike-telescope>
```

The element sets a `layout` attribute (`wide` or `narrow`) on itself according to its own width.
It sets `data-running` to `true` or `false` according to whether it is currently animating.

### Exposure and display

Every photon is drawn from the real PSF; only the speed of the simulation changes. A new
exposure opens with a burst of 1,000 photons, and the photon rate then grows with the exposure
itself (about ×10 every second) until it reaches `photon-rate`, so the count climbs from about a
thousand to a million in about three seconds and on past ten million. When the geometry
changes, the new exposure starts as deep as the old one (up to 200,000 photons). The element
throttles the rate to a few milliseconds of sampling per animation frame, shared by all the
instances on screen, and stops at 2 × 10⁹ photons. The readout shows the photons so far and the
current rate.

The display works like a real long exposure of a bright star: pixels at the **white level**
(default 0.025 % of the expected core peak) or above are white, so the core saturates and the
spikes, at around 10⁻⁴ of the peak per pixel, show. The asinh or log stretch keeps a fixed
dynamic range below the white level (its softening never drops below 1/60 of it, or below the
**minimum softening** in photons), so deep exposures converge to the look of the expected image.
"Show expected PSF" displays the noise-free mean image at the current exposure, but at least
10⁷ photons, with the same white level.

The sensor shows ±64 λ/D at 0.5 λ/D per pixel: thin vanes spread their light out to ~100 λ/D,
while the Airy halo fades as r⁻³, so a wide field shows the spikes best.

**Why real star images show spikes.** The spikes carry only a percent or so of the light,
spread thinly over a long line. On a faint star they are lost in the noise. A bright star
delivers so many photons that the spike wings rise above the noise, while the core saturates
the sensor.

### JavaScript API

```js
import { SpikeTelescope, PRESETS, computePsf, expectedSpikeCount, TAG_NAME } from './spike-telescope.js';

const el = document.querySelector('spike-telescope');
el.config;                     // { obstruction, struts: [...] } (a copy)
el.config = { obstruction: 0.25, struts: [{ angle: 0, width: 0.02, offset: 0 }] };
el.expectedSpikes;             // 2 for the config above
el.play(); el.pause(); el.reset();   // reset clears the photon histogram and starts a new exposure

el.addEventListener('config-change', (e) => {
  console.log(e.detail.config, e.detail.expectedSpikes);
});
```

`config-change` fires (bubbling, composed) whenever the effective geometry changes, whether from
the controls, from an attribute change or from the `config` setter. It does not fire for the
initial configuration or when nothing actually changed. Setting `config` takes priority over the
geometry attributes until one of those attributes changes again. `config` may be set before the
element is connected, or even before the module has defined it (as frameworks do); the value is
picked up when the element upgrades.

The module also exports `PRESETS`, `PRESET_IDS`, `getPreset`, `computePsf`,
`expectedSpikeCount`, `distinctDirections`, `spikeAngles`, `visibleStruts`, `TAG_NAME` (the tag
name, `"spike-telescope"`) and all the shared TypeScript types (declarations ship in
`dist/types`). `expectedSpikeCount`, `distinctDirections` and `spikeAngles` accept either a
strut list or a whole `TelescopeConfig` (which lets them use the obstruction when deciding
whether a vane is visible). The module can be imported in Node or during server-side rendering:
the element is only defined where `customElements` exists.

### Theming

Colours are CSS custom properties on the host, so you can override them:

```css
spike-telescope {
  --st-bg: #fff; --st-fg: #1b1f27; --st-muted: #586172; --st-accent: #b4520c;
  --st-border: #d5d9e0; --st-control-border: #7d8696; --st-error: #c03030;
  --st-panel-bg: #f5f6f8; --st-font: system-ui, sans-serif;
}
```

The sensor image always stays dark, as a real sensor image would.

## The physics

1. **Pupil.** The aperture is the unit disc, minus the circular secondary obstruction and the
   vanes. It is rasterised with anti-aliased edges (256 × 256 pixels).
2. **FFT.** In the Fraunhofer (far-field) approximation the field at the focal plane is the
   Fourier transform of the pupil. The element zero-pads the pupil 2× (so one sensor pixel is
   λ/2D, and the 256-pixel image spans ±64 λ/D) and transforms it with a 2D FFT. The FFT runs
   in a Web Worker. (`computePsf` on its own defaults to 4× padding and a 512-pixel crop.)
3. **|F|².** The intensity is the squared magnitude, which is the PSF. Normalised, it is the
   probability distribution of where each photon lands.
4. **Photons.** Photons are drawn from that distribution with Walker's alias method and added to
   a count histogram, so the image has true Poisson noise. The rings and spikes emerge from the
   noise as photons accumulate. "Show expected PSF" displays the noise-free mean image instead.

**Why spikes are perpendicular to the vanes.** A vane is a long, thin strip. The Fourier
transform of a long, thin strip is a long, thin strip rotated by 90°: narrow features spread
widely, in the direction across them. So the light a vane diffracts spreads at right angles to
the vane.

**Why the count is 2 × the number of directions.** The PSF is |F|² of a real pupil, so it is
point-symmetric: every spike has a twin on the opposite side of the star. A vane at θ therefore
gives spikes at θ + 90° and θ + 270°. Vanes that are parallel (θ and θ + 180°, as in Hubble's
cross, or offset copies) give the same pair. Hence:

> expected spikes = 2 × (number of distinct vane directions, modulo 180°)

Two details: directions are grouped so that no group spans more than 0.5° (so adding a vane
never lowers the count), and a vane only counts if some of it is visible in the pupil. A thin
vane lying entirely under a wider vane of another direction leaves the pupil, and so the image,
unchanged, and adds no spikes.

Four vanes in a cross make 4 spikes. Three vanes 120° apart make 6, because no two are parallel.
The Roman-like preset has 6 distinct directions and so makes 12. The 3D view's diffraction angles
are exaggerated (a few degrees, where the real ones are microradians), as its label says.

### Conventions

- Pupil coordinates: units of the aperture radius R, with x to the right and y up, **as seen from
  the star looking toward the telescope**. Angles are in degrees, counter-clockwise from +x.
- Images (pupil mask and PSF) are row-major and row 0 is the top. The optical axis is at the
  centre pixel. With these conventions a vane at θ produces spikes at θ + 90° and θ + 270° in
  the displayed image. This is checked by `tests/single-strut.test.ts`.
- The 3D model uses the same x/y, with z along the optical axis toward the star.

### Presets

- **hubble:** 4 radial vanes at 0/90/180/270°, obstruction 0.33, giving 4 spikes.
- **tri:** 3 radial vanes at 90/210/330°, giving 6 spikes.
- **roman:** the Nancy Grace Roman Space Telescope's six tubes, in three V-shaped bipod pairs,
  giving 12 spikes. Measured from the Phase C entrance-pupil ray-trace (A.J. Riggs, JPL,
  2020-05-13, published on IPAC's
  [Roman coronagraph pupil masks page](https://roman.ipac.caltech.edu/page/coronagraph-pupil-masks-html))
  and checked against STPSF's WFI pupil for detector WFI01 (directions agree within about 1°).
  Obscuration diameter 0.3 D and strut width 0.032 D are from Krist et al. 2023, JATIS 9(4),
  045002. In this project's units:
  - obstruction 0.30 R; every tube 0.064 R wide and offset 0.18 R from the optical axis (not
    radial, which is why Roman has 12 spikes rather than 6; Melchior, Spergel & Lanz 2018,
    arXiv:1708.00022);
  - tube directions 18.6°, 43.3°, 136.7°, 161.4°, 257.5° and 282.5°, set directly. As pairs,
    the bisectors sit at 90.0° (12:00), 209.5° (8:01) and 330.5° (3:59), almost exactly 120°
    apart, with splays of 93.4° for the top pair and 96.1° for the other two. The top pair's
    narrower splay is what makes the spike gaps 24.7°, 34.2°, 25.0°, 34.2°, 24.7° and 37.2°
    (loose pairs) rather than an even 25.5°/34.5°;
  - each pair's lines cross about 0.12 D out along its bisector, behind the secondary. They
    emerge from the obscuration about 0.05 D apart and reach the rim about 0.6 D apart, matching
    the measured pupil. Offsets move where the lines cross but not the spike angles.

  Because the three splays differ, this preset uses individual struts rather than pairs mode;
  pairs mode with `pairs="3" splay="94.5" pair-separation="-0.36" pair-rotation="90"` puts
  every tube within 1.4° of its measured direction, and every spike gap within 1° of the
  measured one except the 37.2° gap, which comes out 2.7° short.

  The published pupils don't say whether they are seen from the front or the back. A
  left-right flip changes nothing, but a top-bottom flip would put the single pair at 6:00.
  The element marks the geometry as measured to about ±1° while the preset is selected. Roman's
  per-filter WFI pupil masks are somewhat larger (for example struts 0.035–0.045 D wide on
  F213), which this preset does not model.
- **none:** obstruction only, no vanes. You get an Airy-like ring pattern and no spikes.

## Accessibility and embedding notes

- All controls are native, labelled form elements. Every slider has a number input next to it,
  and both are labelled. They work with the keyboard and show visible `:focus-visible` outlines.
- The spike-count badge is an `aria-live="polite"` region, so changes are announced.
- Play/Pause, Reset and the 3D camera presets sit in a toolbar between the views and the
  control panel, so in DOM (and keyboard) order they come before the long strut list. With
  `controls="false"` the toolbar keeps a Play/Pause button, so the animation can always be
  paused.
- The camera presets are buttons with `aria-pressed`, and a one-line explanation under the 3D
  view (a polite live region) says what each shows: **Overview**; **Along strut**, looking along
  the highlighted vane, where its diffracted light fans out sideways, perpendicular to it; and
  **Across strut**, looking along the vane's normal from slightly above, where the fan is seen
  nearly edge-on as a thin sheet (the light does not spread along the vane's length). The
  camera is placed so the whole scene, from the sensor to the star, fits the view at any aspect
  ratio. The 3D view also supports mouse and touch orbiting, and labels its parts (star, spider
  vane, convex secondary, concave primary, sensor) when it is wide enough.
- `prefers-reduced-motion: reduce` makes the element start paused, with a static exposure, and
  makes camera moves instant. Press Play to stream photons.
- Animation and photon streaming pause automatically when the element is scrolled off screen
  or the tab is hidden. They resume only if the user had not paused them.
- The layout follows the element's own width, not the viewport, through a `ResizeObserver`.
  The views sit side by side above about 760 px and stack below that. On narrow layouts the
  control panel starts collapsed.
- Everything is cleaned up in `disconnectedCallback`: observers, listeners, the worker and
  WebGL resources (the GL context is released at once). Elements can be moved or removed
  freely: on reconnect they keep the user's geometry, display settings, pause state and photons.
- If WebGL is unavailable (or the context is lost), the 3D view shows a short note, its caption
  says so, the camera and highlighted-strut controls are disabled, and the sensor view still
  works.

### Content Security Policy

- Styles are applied with a constructable stylesheet (`adoptedStyleSheets`), which `style-src`
  does not restrict. Only very old browsers without constructable stylesheets fall back to a
  `<style>` element, which needs `style-src 'unsafe-inline'`.
- The FFT runs in a worker created from a `blob:` URL, so allow `worker-src blob:`. If workers
  are blocked, the PSF is computed on the main thread instead (which blocks it for a moment on
  every change).

## Development

```sh
npm install
npm run dev          # demo page (index.html) with hot reload
npm test             # unit tests (vitest)
npm run typecheck    # tsc --noEmit
npm run build        # build:lib, then build:demo
npm run build:lib    # dist/spike-telescope.js (+ .map) and dist/types (declarations)
npm run check:bundle # one module + types, no network-loading code, imports in Node; prints sizes
npm run build:demo   # dist-demo/: static demo site
npm run check        # all of the above
npm run smoke        # builds the demo, serves it, and drives it in headless Chromium (Playwright)
```

`npm run smoke` needs Playwright with Chromium available, either installed locally or globally.
It builds the demo into a private temporary directory (`--no-build` serves `dist-demo/`
instead; `--url URL` tests a running server), blocks every non-localhost request, fails on
console errors, checks among other things that the exposure passes a million photons within
about four seconds and that the number of spikes found in the images matches the badge, and
saves screenshots (`--out DIR` to choose where). If the preview server fails to start, its
output is printed.

three.js is a build-time dependency only: it is bundled into `dist/spike-telescope.js`.

Source layout: `src/config` (types, presets, attribute parsing), `src/physics` (FFT, pupil, PSF,
spike counting, sampler), `src/worker` (PSF worker and client), `src/view2d` (sensor image),
`src/view3d` (three.js scene and ray-traced optics), `src/element` (the custom element, controls,
styles). See `docs/ARCHITECTURE.md`.

## Later

- **Aperture-blade mode:** model camera-lens iris blades (polygonal apertures) as well. A
  straight blade edge also produces a spike perpendicular to it, which is why an even number
  of blades gives that many spikes and an odd number gives twice as many.
