# `<spike-telescope>`

An embeddable web component that explains **how diffraction spikes form** in reflecting
telescopes. It shows two linked views:

- **Inside the telescope (3D):** a Cassegrain telescope with real conic mirrors. Plane
  wavefronts from a star are clipped by the secondary mirror and the spider vanes. Light
  diffracted by the highlighted vane is shown as cylindrical waves and as rays that the mirrors
  focus onto a line on the sensor, perpendicular to the vane.
- **On the sensor (2D):** the real point-spread function (PSF), computed by FFT from the
  aperture you configure. The image builds up **photon by photon**, with real shot noise.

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
| `splay` | 0–90 (°) | 16 | Pairs mode: full angle between the two vanes of a pair |
| `pair-separation` | 0–0.9 | 0.2 | Pairs mode: separation of the two vanes at the centre (× R) |
| `pair-rotation` | degrees | 90 | Pairs mode: angle of the first spoke |
| `strut-width` | 0.002–0.2 | 0.02 | Vane width (× R) for presets and pairs mode |
| `views` | `both`, `3d`, `sensor` | `both` | Which views to show |
| `controls` | `true`, `false` | `true` | `false` hides the control panel |
| `stretch` | `asinh`, `log` | `asinh` | Brightness stretch of the sensor image |
| `photon-rate` | photons/s | 20000 | Photon arrival rate (100 to 1,000,000) |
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

### JavaScript API

```js
import { SpikeTelescope, PRESETS, computePsf, expectedSpikeCount } from './spike-telescope.js';

const el = document.querySelector('spike-telescope');
el.config;                     // { obstruction, struts: [...] } (a copy)
el.config = { obstruction: 0.25, struts: [{ angle: 0, width: 0.02, offset: 0 }] };
el.expectedSpikes;             // 2 for the config above
el.play(); el.pause(); el.reset();   // reset clears the photon histogram

el.addEventListener('config-change', (e) => {
  console.log(e.detail.config, e.detail.expectedSpikes);
});
```

`config-change` fires (bubbling, composed) whenever the effective geometry changes, whether from
the controls, from an attribute change or from the `config` setter. It does not fire for the
initial configuration or when nothing actually changed. Setting `config` takes priority over the
geometry attributes until one of those attributes changes again.

The module also exports `PRESETS`, `PRESET_IDS`, `getPreset`, `computePsf`,
`expectedSpikeCount`, `distinctDirections`, `spikeAngles` and all the shared TypeScript types.

### Theming

Colours are CSS custom properties on the host, so you can override them:

```css
spike-telescope {
  --st-bg: #fff; --st-fg: #1b1f27; --st-muted: #586172; --st-accent: #b4520c;
  --st-border: #d5d9e0; --st-panel-bg: #f5f6f8; --st-font: system-ui, sans-serif;
}
```

The sensor image always stays dark, as a real sensor image would.

## The physics

1. **Pupil.** The aperture is the unit disc, minus the circular secondary obstruction and the
   vanes. It is rasterised with anti-aliased edges (256 × 256 pixels).
2. **FFT.** In the Fraunhofer (far-field) approximation the field at the focal plane is the
   Fourier transform of the pupil. The pupil is zero-padded 4× (so one sensor pixel is λ/4D)
   and transformed with a 2D FFT. The FFT runs in a Web Worker.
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
- **roman:** three V-shaped pairs (`pairs: 3, splay: 16°, separation: 0.2, rotation: 90°`),
  obstruction 0.32, giving 12 spikes. **This is an approximation.** The Nancy Grace Roman Space
  Telescope's exact strut angles are not published, so the preset only reproduces the general
  layout (six distinct vane directions). The element shows an "Approximate geometry" note while
  it is selected.
- **none:** obstruction only, no vanes. You get an Airy-like ring pattern and no spikes.

## Accessibility and embedding notes

- All controls are native, labelled form elements. Every slider has a number input next to it,
  and both are labelled. They work with the keyboard and show visible `:focus-visible` outlines.
- The spike-count badge is an `aria-live="polite"` region, so changes are announced.
- The camera presets are buttons with `aria-pressed`. The 3D view also supports mouse and touch
  orbiting.
- `prefers-reduced-motion: reduce` makes the element start paused, with a static exposure, and
  makes camera moves instant. Press Play to stream photons.
- Animation and photon streaming pause automatically when the element is scrolled off screen
  or the tab is hidden. They resume only if the user had not paused them.
- The layout follows the element's own width, not the viewport, through a `ResizeObserver`.
  The views sit side by side above about 760 px and stack below that. On narrow layouts the
  control panel starts collapsed.
- Everything is cleaned up in `disconnectedCallback`: observers, listeners, the worker and
  WebGL resources. Elements can be moved or removed freely.
- If WebGL is unavailable, the 3D view shows a short note and the sensor view still works. If
  workers are blocked (for example by a CSP), the PSF is computed on the main thread.

## Development

```sh
npm install
npm run dev          # demo page (index.html) with hot reload
npm test             # unit tests (vitest)
npm run typecheck    # tsc --noEmit
npm run build:lib    # dist/spike-telescope.js (+ .map): the embeddable bundle
npm run check:bundle # one module, no network-loading code; prints raw/gzip size
npm run build:demo   # dist-demo/: static demo site
npm run check        # all of the above
npm run smoke        # builds the demo, serves it, and drives it in headless Chromium (Playwright)
```

`npm run smoke` needs Playwright with Chromium available, either installed locally or globally.
It blocks every non-localhost request, fails on console errors, and saves screenshots
(`--out DIR` to choose where).

Source layout: `src/config` (types, presets, attribute parsing), `src/physics` (FFT, pupil, PSF,
spike counting, sampler), `src/worker` (PSF worker and client), `src/view2d` (sensor image),
`src/view3d` (three.js scene and ray-traced optics), `src/element` (the custom element, controls,
styles). See `docs/ARCHITECTURE.md`.

## Later

- **Aperture-blade mode:** model camera-lens iris blades (polygonal apertures) as well. A
  straight blade edge also produces a spike perpendicular to it, which is why an even number
  of blades gives that many spikes and an odd number gives twice as many.
