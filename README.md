# Diffraction spikes

A single web page that explains **how diffraction spikes form** in reflecting telescopes.

**Live page:** https://jasongilman.github.io/diffraction-spikes/

- **Preamble:** a short explanation of spider vanes (struts) and why they make spikes.
- **Controls:** a diagram of the telescope's aperture as the star sees it. Click **Add strut**,
  then drag its numbered handle (or the strut itself) around the circle to place it. Remove a
  strut with its × in the strut list, **Remove selected**, or Delete on a focused handle; the
  arrow keys turn a focused handle by 1° (Shift: 15°). **Hubble** and **Roman** buttons load
  those telescopes' struts. The expected spike count updates as you edit.
- **Visualizations**, side by side (stacked on narrow screens), both updated on every edit:
  - **The star on the sensor:** the real point-spread function (PSF), computed by FFT from the
    aperture, built up **photon by photon** with real shot noise. It recomputes while you drag,
    as fast as the worker can keep up.
  - **Inside the telescope (3D):** a Cassegrain telescope with real conic mirrors. Plane
    wavefronts from the star are clipped by the secondary and the struts; light diffracted by
    the selected strut (pink) is shown as cylindrical waves and as rays that the mirrors focus
    onto a line on the sensor, perpendicular to the strut. Camera buttons switch between an
    overview and views along and across the selected strut.

The selected strut is pink everywhere: in the aperture diagram, as ticks at the edge of the
sensor image marking its spike, and as diffracted light in the 3D view.

The page makes no network requests and loads no remote assets; three.js and the PSF worker are
bundled in.

### Exposure and display

Every photon is drawn from the real PSF; only the speed of the simulation changes. A new
exposure opens with a burst of 1,000 photons, and the photon rate then grows with the exposure
itself (about ×10 every second) up to 4 million photons per second, so the count climbs from
about a thousand to a million in about three seconds. When the struts change, the new exposure
starts as deep as the old one (up to 200,000 photons). Sampling is throttled to a few
milliseconds per animation frame. The views pause when scrolled off screen or when the tab is
hidden, and start paused under `prefers-reduced-motion`.

The display works like a real long exposure of a bright star: the core saturates and the
spikes, at around 10⁻⁴ of the peak per pixel, show. The sensor shows ±64 λ/D at 0.5 λ/D per
pixel.

## The physics

1. **Pupil.** The aperture is the unit disc, minus the circular secondary obstruction and the
   vanes. It is rasterised with anti-aliased edges (256 × 256 pixels).
2. **FFT.** In the Fraunhofer (far-field) approximation the field at the focal plane is the
   Fourier transform of the pupil. The page zero-pads the pupil 2× (so one sensor pixel is
   λ/2D, and the 256-pixel image spans ±64 λ/D) and transforms it with a 2D FFT. The FFT runs
   in a Web Worker. (`computePsf` on its own defaults to 4× padding and a 512-pixel crop.)
3. **|F|².** The intensity is the squared magnitude, which is the PSF. Normalised, it is the
   probability distribution of where each photon lands.
4. **Photons.** Photons are drawn from that distribution with Walker's alias method and added to
   a count histogram, so the image has true Poisson noise. The rings and spikes emerge from the
   noise as photons accumulate.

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

The page offers two presets (`src/config/presets.ts` also defines `tri` and `none`, used by tests).

- **hubble:** 4 radial vanes at 0/90/180/270°, obstruction 0.33, giving 4 spikes.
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

  The published pupils don't say whether they are seen from the front or the back. A
  left-right flip changes nothing, but a top-bottom flip would put the single pair at 6:00.
   Roman's
  per-filter WFI pupil masks are somewhat larger (for example struts 0.035–0.045 D wide on
  F213), which this preset does not model.

## Development

```sh
npm install
npm run dev        # the page (index.html) with hot reload
npm test           # unit tests (vitest)
npm run typecheck  # tsc --noEmit
npm run build      # static site in dist/
npm run preview    # serve dist/
npm run check      # typecheck, tests and build
npm run smoke      # after a build: drive dist/ in headless Chromium (Playwright)
```

`npm run smoke` needs Playwright with Chromium. It checks the spike counts, that the exposure
passes a million photons, adding, dragging and removing a strut, the Roman preset, and that the
console stays free of errors, and saves a screenshot (`--out DIR` to choose where).

Source layout: `src/main.ts` (the page: state, wiring, photon exposure), `src/app` (strut
editor, lifecycle helpers, stylesheet), `src/config` (types, presets, parsing), `src/physics`
(FFT, pupil, PSF, spike counting, sampler), `src/worker` (PSF worker and client), `src/view2d`
(sensor image), `src/view3d` (three.js scene and ray-traced optics). See `docs/ARCHITECTURE.md`.

### Deployment

`.github/workflows/pages.yml` typechecks, tests and builds every pull request, and on each push
to `main` deploys `dist/` to GitHub Pages. The build uses a relative base (`base: './'` in
`vite.config.ts`), so it works under the `/diffraction-spikes/` path. One-time setup: in the
repository's **Settings → Pages**, set **Source** to **GitHub Actions**.

## Later

- **Aperture-blade mode:** model camera-lens iris blades (polygonal apertures) as well. A
  straight blade edge also produces a spike perpendicular to it, which is why an even number
  of blades gives that many spikes and an odd number gives twice as many.
