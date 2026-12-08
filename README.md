# Diffraction spikes

A single web page that explains **how diffraction spikes form** in reflecting telescopes.

**Live page:** https://jasongilman.github.io/diffraction-spikes/

- **Preamble:** a short explanation of spider vanes (struts) and mirror edges, and why they make
  spikes.
- **Controls:** a diagram of the telescope's aperture as the star sees it. Click **Add strut**,
  then drag its numbered handle (or the strut itself) around the circle to place it. Remove a
  strut with its × in the strut list, **Remove selected**, or Delete on a focused handle; the
  arrow keys turn a focused handle by 1° (Shift: 15°); **Remove all** clears them. The
  **Width** slider sets the selected strut's width, from 0.002 R to 0.2 R on a log scale, and
  **Apply to all** gives every strut that width. A thinner strut makes a longer, fainter spike.
  A new strut takes the selected strut's width; with no struts, the slider sets the width of the
  next one. **Primary
  mirror** buttons choose the mirror's shape: **Circle**, **Square**, **Hexagon**, **JWST
  segments** (18 hexagons) or **Keck segments** (36 hexagons). The struts stay when the mirror
  changes. **Hubble**, **Roman**, **JWST** and **Keck** buttons load those telescopes' mirror and
  struts. **Light** chooses the spectrum: **One wavelength**, **Filter (25%)** (the default) or
  **Wide filter (73%)** (see [Broadband light](#broadband-light)). The expected spike count, and
  where it comes from, updates as you edit. Each control group has a **?** button that shows or
  hides its explanation (the current preset, mirror and light, and how to edit the struts); it
  works by mouse, touch and keyboard, and Escape closes it.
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

1. **Pupil.** The aperture is the primary mirror's shape, minus the circular secondary
   obstruction and the vanes. It is rasterised with anti-aliased edges (256 × 256 pixels). Every
   mirror is scaled to just fit the unit disc, so D is its circumscribed diameter. Segment gaps
   (JWST's 7 mm is about a quarter of a pupil pixel) are box-filtered across their width, so each
   pixel they cross is dimmed by the right amount.
2. **FFT.** In the Fraunhofer (far-field) approximation the field at the focal plane is the
   Fourier transform of the pupil. The page zero-pads the pupil 2× (so one sensor pixel is
   λ/2D, and the 256-pixel image spans ±64 λ/D) and transforms it with a 2D FFT. The FFT runs
   in a Web Worker. (`computePsf` on its own defaults to 4× padding and a 512-pixel crop.)
3. **|F|².** The intensity is the squared magnitude, which is the PSF. Normalised, it is the
   probability distribution of where each photon lands.
4. **Photons.** Photons are drawn from that distribution with Walker's alias method and added to
   a count histogram, so the image has true Poisson noise. The rings and spikes emerge from the
   noise as photons accumulate.

5. **Broadband light.** Unless **Light** is set to one wavelength, the image is the sum over 15
   wavelengths across the band (see below).

**Why spikes are perpendicular to the vanes.** A vane is a long, thin strip. The Fourier
transform of a long, thin strip is a long, thin strip rotated by 90°: narrow features spread
widely, in the direction across them. So the light a vane diffracts spreads at right angles to
the vane.

**Mirror edges.** Any straight edge in the pupil diffracts the same way, not only a vane's. A
round mirror's edge points every way at once, so it spreads its light into rings, not spikes. A
square mirror's edges run in 2 directions, so on its own it makes 4 spikes; a hexagon's run in 3
and make 6. A segmented mirror's outline and the gaps between its hexagons share those 3
directions, which is where JWST's 6 big spikes come from. (NASA's
[Webb's Diffraction Spikes](https://science.nasa.gov/asset/webb/webbs-diffraction-spikes)
infographic makes the same comparison of circle, square and hexagon.)

**Why the count is 2 × the number of directions.** The PSF is |F|² of a real pupil, so it is
point-symmetric: every spike has a twin on the opposite side of the star. A vane at θ therefore
gives spikes at θ + 90° and θ + 270°. Vanes that are parallel (θ and θ + 180°, as in Hubble's
cross, or offset copies) give the same pair. Hence:

> expected spikes = 2 × (number of distinct edge directions, vanes and mirror, modulo 180°)

Two details: directions are grouped so that no group spans more than 0.5° (so adding a vane
never lowers the count), and a vane only counts if some of it is visible in the pupil. A thin
vane lying entirely under a wider vane of another direction leaves the pupil, and so the image,
unchanged, and adds no spikes.

Four vanes in a cross make 4 spikes. Three vanes 120° apart make 6, because no two are parallel.
The Roman-like preset has 6 distinct directions and so makes 12. JWST's hexagons give 3
directions; its two lower struts run parallel to segment edges and add none, and its vertical
strut adds a fourth, so it makes 8. Keck's six vanes all run parallel to its segment edges, so it
makes 6. The 3D view's diffraction angles
are exaggerated (a few degrees, where the real ones are microradians), as its label says.

### Broadband light

A strut of width w blocks the light along two parallel edges, and the light they diffract
interferes. At a single wavelength the spike therefore goes dark at multiples of D/w λ/D from the
star. Roman's struts are 0.032 D wide, so its spikes have gaps at about 31 and 62 λ/D, inside the
sensor's ±64 λ/D. Hubble's (0.01 D) put the first gap at about 100 λ/D, off the sensor. Real images
are taken through filters, and the gap positions scale with wavelength, so the gaps fill in.

The page computes the PSF once at the band's centre wavelength λ0. For each of 15 wavelengths
λ = qλ0, evenly spread over a flat band, it adds that PSF stretched outward by q (and scaled by
1/q², so each wavelength carries the same energy), then normalises the sum. The shortest wavelength
reads the λ0 PSF out to 64/q λ/D (about 101 λ/D at 73%), so the worker computes a wider internal
crop than the 256-pixel image; the full FFT field is ±128 λ/D. Distances, and the λ/D scale bar,
are in units of λ0/D. A band adds a few milliseconds (about 10–20%) to each PSF, so dragging
stays about as responsive.

| Light | Bandwidth Δλ/λ0 | Like |
|---|---|---|
| One wavelength | 0 | a laser |
| Filter (25%) | 0.25 | Roman's F087, F106, F129, F158 (each about 25% wide) |
| Wide filter (73%) | 0.73 | Roman's F146 (W146): 0.927–2.000 µm around 1.464 µm |

Roman's filter edges (where transmission crosses 50%) are from NASA's
[Roman WFI technical page](https://science.nasa.gov/mission/roman-space-telescope/wfi-technical/)
and IPAC's [Roman parameter database](https://roman.ipac.caltech.edu/sims/Param_db_2.html).
Along a Roman spike, the band fills the 31 λ/D gap: relative to 24 λ/D, its brightness rises from
5% (one wavelength) to 10% (25%) and 39% (73%), as `tests/broadband.test.ts` checks.

### Conventions

- Pupil coordinates: units of the aperture radius R (the radius of the circle the mirror just
  fits in), with x to the right and y up, **as seen from the star looking toward the telescope**. Angles are in degrees, counter-clockwise from +x.
- Images (pupil mask and PSF) are row-major and row 0 is the top. The optical axis is at the
  centre pixel. With these conventions a vane at θ produces spikes at θ + 90° and θ + 270° in
  the displayed image. This is checked by `tests/single-strut.test.ts`.
- The 3D model uses the same x/y, with z along the optical axis toward the star.

### Presets

The page offers four presets (`src/config/presets.ts` also defines `tri` and `none`, used by tests).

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
- **jwst:** the James Webb Space Telescope, giving 8 spikes. Geometry from STPSF's analytic JWST
  pupil (`stpsf/constants.py` in spacetelescope/stpsf: segment and strut vertices from Ball
  drawing 2220169 Rev B and the OTE Cryogenic Optics ICD):
  - 18 regular hexagons, 1.32 m flat to flat with 7 mm gaps, in two rings around a missing
    centre, flat sides top and bottom (the outline's left and right extremes are corners). Scaled
    so the outermost corners are at R = 1 (3.336 m for these nominal sizes; STPSF's
    slightly irregular segments give 3.302 m).
  - Three radial struts: straight up (90°, 0.036 R wide) and at 240° and 300° (each 30° from
    straight down, 0.037 R wide), parallel to segment edges.
  - The 0.74 m secondary (0.11 R) hides entirely inside the missing central segment, so the
    hexagonal hole sets the central obscuration. The bumps on the upper strut (hinge and
    dampers) are not modelled.
- **keck:** the W. M. Keck Observatory's telescopes, giving 6 spikes. Geometry follows hcipy's
  Keck pupil (`make_keck_aperture`, van Kooten et al. 2022): 36 regular hexagons, 1.8 m across
  the corners with 3 mm gaps, in three rings around a missing centre, flat sides top and bottom;
  a 2.6 m circular central obscuration (0.237 R); six radial vanes 26 mm wide (0.0047 R) at 0°,
  60°, … 300°, parallel to the segment edges. Other models put the gap at 7 mm effective or
  rotate the pupil by 30°; Keck is alt-az, so its pupil turns on the sky anyway.

### Mirror shapes

`src/physics/aperture.ts` defines the mirror shapes. Each fits the unit disc with its farthest
point at radius 1.

- **circle:** the unit disc (no spikes of its own).
- **square:** corners at 45°, 135°, …, so the edges are horizontal and vertical and the spikes
  run along x and y. The comparison follows NASA's Webb infographic.
- **hexagon:** a single hexagon with corners at 0° and 180° (flat top and bottom, like JWST's
  segments).
- **jwst**, **keck:** the segmented mirrors described above.

The 3D view always draws a round primary; its label says so when another shape is chosen.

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
passes a million photons, adding, dragging and removing a strut, the Roman, JWST and Keck
presets, bare square and round mirrors, the strut-width slider, the Light buttons (each computes a
new image), the "?" help buttons (Enter, Space, Escape, focus and click), and that the console
stays free of errors, and saves a screenshot (`--out DIR` to choose where).

Source layout: `src/main.ts` (the page: state, wiring, photon exposure), `src/app` (strut
editor, help buttons, lifecycle helpers, stylesheet), `src/config` (types, presets, light settings, parsing), `src/physics`
(FFT, mirror shapes, pupil, PSF, spike counting, sampler), `src/worker` (PSF worker and client), `src/view2d`
(sensor image), `src/view3d` (three.js scene and ray-traced optics). See `docs/ARCHITECTURE.md`.

### Deployment

`.github/workflows/pages.yml` typechecks, tests and builds every pull request, and on each push
to `main` deploys `dist/` to GitHub Pages. The build uses a relative base (`base: './'` in
`vite.config.ts`), so it works under the `/diffraction-spikes/` path. One-time setup: in the
repository's **Settings → Pages**, set **Source** to **GitHub Actions**.

## Later

- **Mirror shape in 3D:** draw square, hexagonal and segmented primaries in the 3D view, which
  still shows a round one.

- **Aperture-blade mode:** model camera-lens iris blades (polygonal apertures) as well. A
  straight blade edge also produces a spike perpendicular to it, which is why an even number
  of blades gives that many spikes and an odd number gives twice as many.
