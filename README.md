# Diffraction spikes

A single web page that explains **how diffraction spikes form**, in seven tabs: **Article** (a
blog post with the simulations in line), **Telescopes**
(reflecting telescopes' struts and mirror edges), **Camera** (a camera's iris: the six-blade
iris of the iPhone 18 Pro's main camera, or a lens iris of 3 to 12 straight or curved blades; see
[Camera](#camera)), **Diffraction** (a ripple tank of waves meeting obstructions; see
[Diffraction](#diffraction)), **One strut** (a 3D walkthrough of a single strut; see
[One strut](#one-strut)), **Roman model** (NASA's 3D model of the Roman Space Telescope; see
[Roman model](#roman-model)) and **Springs** (a net of bodies joined by springs, moving in the
plane: hit or grab one and watch the net wobble; see [Springs](#springs)). The tab is kept in the URL (`#telescope`, `#camera`,
`#diffraction`, `#strut`, `#roman`, `#springs`; no hash opens the article).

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

The page makes no requests to other sites and loads no remote assets; three.js, the PSF worker,
NASA's Roman model and its Draco decoder are bundled in (the Roman tab fetches the model, 1.3 MB,
from the page's own files the first time it opens).

### Camera

The second tab shows the same physics in a camera's iris, the blades that close the opening of
its lens. **Iris** chooses which, as the telescope tab's buttons choose a mirror: the **iPhone 18
Pro**'s (six blades, f/1.48 to f/4) or a **Lens iris** with a **Blades** slider (3 to 12) and
**Straight edges** or **Curved edges** (f/2 to f/8; see [Lens iris](#lens-iris)). Each iris has
its own intro, help, diagram, stops and chart.

- **Controls:** for the iPhone, a diagram of the whole iris mechanism (seen from behind the lens; see below): the
  base plate and its round stop, the ring that turns (only 7° from f/1.48 to f/4) carrying six
  pins, and the six blades, each swinging on a ring pin while the big curved slot in it slides
  along a pin fixed to the plate; one blade is outlined to follow. Drag anywhere on it
  toward the centre to close the iris, outward to open it: the opening's edge follows the
  pointer. The **f-number** slider (log scale; a drag snaps to the Camera app's stops, the arrow
  keys step about 1/70 stop) and the **f/1.48**, **f/1.8**, **f/2.8** and **f/4** buttons do the
  same. **Light**: **One wavelength** (550 nm), **Green pixels (18%)** (about 500–600 nm) or
  **White light (400–700 nm)** (the default). The badge counts the spikes and says which edges
  make them.
- **Visualizations:** the star on the sensor, as on the telescope tab but in µm on the sensor at
  550 nm (λ/D at the full stop is λ·N = 0.81 µm there), beside a chart of the iris's two kinds of
  edge across its range: their total length (a spike's share of the light grows with it) and the
  direction of one of their spikes. Ticks at the edge of the sensor image mark every spike, blue
  from the blades' long inner edges and orange from their nub edges, as in the iris diagram and
  the chart.

What the iris does: each blade shows the opening two straight edges, a long inner edge and a
short one on a nub at its tip, meeting at about 150°. At f/1.48 the blades are clear of the round
stop: no spikes. Closing, the long edges reach in first (6 spikes), then the nub edges: from about
f/1.53 to f/2.7 the opening has 12 sides and makes 12 spikes, even at f/1.8. Then each blade's
long edge slides under its neighbour, leaving a hexagon of nub edges: 6 spikes, as in photos at
f/4. The blades pivot, so the star turns by about 20° between f/1.6 and f/4.

**The model** (`src/data/iphone18Iris.ts`, `src/physics/iphone18Iris.ts`): one blade's outline traced from
iFixit's microscope photo, and its motion from iFixit's animation of the iris: each blade's round
hole rides on a pin in a turning ring, and its big curved slot on a pin fixed to the base plate.
The opening is what the six blades leave of the round stop, found exactly by casting 2,048 rays
from the axis; the f-number is that of a round opening with the same area. A kind of edge whose
total length is under 5% of the other's counts as making no spikes (the three directions of a kind
come and go together), and the curved facets of the blades' rounded tips make a faint fan, not
spikes. Measured, estimated and assumed values are listed in the data file; in short:

- Measured: the blade outline (to about 3 µm), its straight edges (straight to under a pixel),
  the pin radii (from the GIF), the 4.6 mm stop and the f/1.48–f/4 range.
- Estimated: where the shape changes (to about half a stop); the blade scale, set so the two edges
  are equal at f/1.8 (12 even spikes in a photo), and within 2.4% of the scale a 2 mm screw in
  the photo gives; the orientation, fitted to a photo of the sun at f/4 whose 6 spikes are at 4°,
  64° and 124° from horizontal (± 2°; a photo at f/1.8 agrees to within 4°).
- Assumed: that the round stop alone sets f/1.48.
- Not modelled: aberrations, the sensor's pixels and colours, reflections (lens flare).

#### Lens iris

A model of a typical interchangeable-lens iris, built from a few numbers rather than traced from
any particular lens (`src/physics/lensIris.ts`): a 50 mm f/2 lens (a 25 mm stop) that closes to
f/8. Each blade swings on a pivot pin fixed to the plate, pushed by a drive pin in a slot of the
ring that turns; the diagram draws the plate, ring, blades and both pins, as for the iPhone.

- **Straight edges** make a polygon with a side per blade. With an even number of blades,
  opposite sides are parallel and share their spikes: N blades make N spikes. With an odd number,
  no two are parallel: N blades make 2N. So 5 blades make 10 spikes, 6 make 6, 7 make 14 and 9 make
  18. With one wavelength, parallel edges' light interferes into beads along their spike; an
  edge with no parallel partner makes a smooth spike. As the blades swing in, the polygon turns,
  and so does the star.
- **Curved edges** are arcs of the stop's own radius, so at f/2 the opening is the round stop. A
  curved edge spreads its light into a fan as wide as the angle it turns through. The count gives
  no spikes while each fan is at least as wide as the gap between neighbouring spikes (they
  overlap into a soft glow) and soft spikes once it is narrower. The edges flatten, relative to the
  shrinking opening, as it closes: 9 curved blades make a glow at f/2.8 and 18 soft spikes at f/8.
  The chart's lower panel shows the fan's width against that gap. (The rule is a simplification:
  real fans are brightest in the middle, so near 100% faint rays can still show in the image.)

Each blade lies wholly beyond its own working edge, and neighbouring blades overlap, so the
opening is exactly the region inside every working edge; the tests check, for every blade count
and both kinds of edge, that no light gets past the blades anywhere else.

#### Orientation

The iris is drawn seen from behind the lens, looking out through it, which is
how a photo is oriented. Then each spike is at right angles to its edge on screen, as on the
telescope tab, and the simulated star matches an upright photo (for the iPhone, a portrait one).
(The traced iPhone data looks at the front of the phone with y down; turning it 180° gives this
view with y up.)

### Diffraction

The third tab is a ripple tank: straight waves of one wavelength come in from the left, meet the
obstructions, and light a screen on the right. It shows how an edge bends a wave, which is where
every spike on the other two tabs comes from. The full spec is in
[docs/DIFFRACTION_TAB_SPEC.md](docs/DIFFRACTION_TAB_SPEC.md).

- **Controls:** **Preset** buttons load a starting arrangement of shapes: **Strut** (the
  default: a round tube like Roman's seen end-on, so a circle), **Single slit**, **Double slit**,
  **Grating**, **Edge**, **Block** and **Open**. Until you edit the shapes by hand, sliders set the
  preset's sizes in wavelengths (tube width, slit width, spacing, number of slits, side). **Add rectangle** and **Add circle** add
  shapes (up to 24); drag a shape to move it, and the selected (pink) one's handles to resize or
  turn it; the arrow keys move a focused shape by 0.1 λ (Shift: 1 λ) and Delete removes it.
  **Wavelength** (2–8% of the tank's height; the shapes keep their size in the tank, so their
  size in λ changes, and the new wave sweeps in from the left). **Playback**: Pause/Play (Space on
  the field), Step, Restart and a Speed slider (×0.25 to ×4; at ×1 the waves cross the tank in
  about 8 s).
- **Views:** the wave field (crests orange, troughs blue, obstructions solid), a dashed screen
  line you can drag, the glowing strip of light on the screen beside it, and a graph of that
  light against height, row for row with the field (below it on narrow screens). The graph
  averages the last four wave periods, is faded while the waves settle after a change, and has
  **Log scale**, an optional dashed **Shadow-only reference** (off by default), and **Pin curve**
  (up to three, labelled, e.g. "circle r = 2.0 λ") to compare a change such as a new radius. A
  readout gives the screen's distance and Fresnel number (near field, far field or between) and
  the light on the selected shape's axis and the width of the nearest bright band.

**The model** (`src/waves/`): the 2D scalar wave equation on a staggered grid (up to 800 × 500
cells, plus 32-cell absorbing layers), stepped on the GPU in WebGL2 float textures. The tank is
a slice, so each obstruction runs straight on out of the screen: a telescope strut seen end-on
is a circle (a round rod) or a thin rectangle (a flat vane). The incident plane wave is known in closed form and only the scattered field is stepped
(scattered-field formulation), so an unobstructed wave stays exactly flat; split-field PMLs
absorb what leaves the field, and a y-PML leaves the plane wave untouched. Obstructions are a
*matched absorber* (the same damping on pressure and velocity): black, like struts and iris
blades, reflecting about 6% of the amplitude of a wave that hits them head-on. The screen
averages p² over whole periods on the GPU and is read back once a period. A CPU copy of the
scheme (`src/waves/stepper.ts`) runs the tests. The grid steps down to 640 × 400 or 480 × 300
cells if the animation drops below 45 frames per second, keeping at least 8 cells per
wavelength.

The **shadow-only reference** is a formula, not the simulation: the shapes are flattened into
one cut-out at their right-hand edge (a height is blocked if any shape covers it), and the
angular-spectrum method carries the plane wave through it to the screen exactly
(Rayleigh–Sommerfeld). For slits it matches the simulation (the smoke test checks the default
slit to within 15% RMS); for circles and deep blocks the difference is what their roundness and
depth do.

### One strut

The fourth tab follows one strut from the star to the image, in 3D and in five steps: starlight
arrives as flat waves, a lens focuses it to a dot, a strut across the opening casts a thin shadow
and spreads light sideways as a flat fan at right angles to itself, and the lens turns that fan
into a line through the star, the spike. The light is drawn as translucent volumes, not rays: a
gold beam with wavefronts moving along it, and a pink fan with bands flowing from the strut to the
screen. Beside it are the opening as the star sees it (drag the strut to turn it) and the computed
image on the screen; sliders set the strut's angle and width. **Turn** and **Tilt** sliders on the
3D view's edges turn it without dragging. **Only the light the strut spreads** removes the starlight that goes
straight past the strut, leaving its fan and the spike it makes (by Babinet's principle, the pattern
of that strip as if it were an opening): the spike on its own. A lens stands in for the mirrors so
the light's path stays straight. The spec is in [docs/STRUT_TAB_SPEC.md](docs/STRUT_TAB_SPEC.md).

### Roman model

The fifth tab shows NASA's 3D model of the Nancy Grace Roman Space Telescope
([NASA 3D Resources](https://science.nasa.gov/3d-resources/nancy-grace-roman-space-telescope-a/),
"Nancy Grace Roman Space Telescope (A)"). Tick boxes show or hide its parts (outer barrel, solar
panels, instruments and spacecraft, frame, baffles, primary mirror, secondary mirror, struts);
**Optics only** keeps the baffles, mirrors and struts. **Overview**, **From the star** and **From
the side** turn the view, which has no perspective, so from the star it shows the struts' shadow on
the incoming light. A switch draws the Telescopes tab's Roman struts over the model in pink, and a
table compares them with the model's tubes. The model's six struts point within 1.1° of the
preset's and miss the axis by 0.18 R on the same sides, like the preset. The model is more regular,
though: its pairs are exactly 120° apart, each splayed 95.1°. Its tubes are 0.044 R wide, against
0.064 R. A button opens the Roman preset on the Telescopes tab.

NASA's file is one mesh with a primitive per material, and its materials cut across parts, so
`scripts/roman-model.mjs` regroups it. It reads NASA's file, unchanged, from `models/roman-nasa.glb`,
and writes `src/assets/roman.gltf.json`, the same triangles with one node per part (each piece, a set of
triangles that share corners, goes by where it sits) and Draco-compressed, and
`src/data/romanModel.ts`, the struts measured from the model's tubes in the entrance pupil. Run it
with `node scripts/roman-model.mjs` (add `--report` to list the pieces in each part) after
changing either.

### Springs

The last tab is the mechanism behind the Diffraction tab: a net of bodies seen from above, each
joined to its four neighbours by real springs, the outermost ones fixed to an immovable frame that
holds every spring stretched. The bodies move in the plane, and every body and spring is drawn
where it is, so you see them wobble: hit a body and a ring of squeezed springs spreads out, though
no body knows about rings; grab one, pull and let go. With the springs' rest length above zero,
squeezing waves outrun sideways ones. Clamped bodies make walls and slits, hard (they bounce the
waves back) or soft (lined with dampers, they soak them up); a steady wave from the left through a
slit settles into a diffraction pattern. The spec is in
[docs/SPRINGS_TAB_SPEC.md](docs/SPRINGS_TAB_SPEC.md) (the plan it grew from:
[docs/SPRINGS_TAB_PLAN.md](docs/SPRINGS_TAB_PLAN.md)). `#lattice` also opens it.

- **Controls:** **Bodies**: **Few** (24 × 24), **Many** (48 × 48, the default) and **Lots**
  (96 × 96; a narrow screen opens on Few). **Springs**: the rest length, 0 to 0.9 of the spacing (default 0.5). **Tool**:
  **Hit** (click a body: an outward kick with no net push, a compression ring), **Grab** (drag a
  body up to 3 spacings, let go and it wobbles back), **Clamp** and **Unclamp** (drag, with a
  brush 1, 3 or 7 bodies wide), and **Unclamp all**. Changing the clamps calms the field.
  **Walls**: **Wall absorption**, 0–100% (100% to start): at 0 a clamped wall is hard and
  reflects everything; turned up, it stays pinned but trades the springs that hold the net to it
  for matched dampers, like foam against concrete. The slider is evened out so that at *s*% about
  (100 − *s*)% of a straight wave meeting a wall head-on bounces back (half at 50%); at 100% about
  2% (4% for an 8-body continuous wave; 10–20% of a ring meeting it at a slant). **Preset**: **Empty**, **Single slit** and **Double slit** (a wall of clamped bodies with
  one or two gaps); a preset sends a straight push wave in from the left. **Waves**: **Push wave**
  and **Shake wave** send one squeezing or sideways wave (0.15 of a spacing); **Continuous**
  **Off** / **Push** / **Shake** keeps the same column swinging until switched off (ramped on and
  off over two swings), at a **Wavelength** of 8 to 16, 24 or 48 bodies (Few, Many, Lots; 8, 12, 12 when the
  level is chosen) that holds whatever the rest length. The double slit's fringes are clearest on
  Lots, where there is room behind the wall for the beams to separate. With Edges: Fixed nothing
  leaves, so a continuous wave builds up into large, tangled swings (up to about 3.5 spacings); the
  note under the Waves controls says so. **Calm** switches it off; a preset, a level change or editing the
  clamps starts it again from nothing. **Edges**: **Absorbing** (the default) or **Fixed**,
  which reflects every wave back off the edge you see. **Playback**: Pause/Play, Step, **Calm**
  (every body back on its grid point, and a continuous wave off) and Speed (×0.25 to ×4; at ×1 a ring takes about 4 s from
  the centre to the edge), and **Colour boost** (×1 to ×30, ×4 to start: turn it up to see the
  faint, spread-out waves). On the focused field the arrow keys move a cursor, Enter uses the tool
  there (Grab: a pluck) and Space pauses or plays.
- **Colours:** a body turns pink the faster it moves; a spring turns orange when squeezed, blue
  when stretched, and gains contrast (darker; lighter in the dark theme) when turned sideways (how
  a shear wave shows). Fixed scales.

**The model** (`src/lattice/`): unit masses, springs of stiffness 1 and rest length L0, spacing 1,
with the exact force k·(|d| − L0)·d/|d|. At L0 = 0 the force is linear and each body accelerates
toward the average position of its neighbours: the wave equation for x and y, one speed (1 body
per time unit). For L0 > 0, compression waves travel at 1 and shear waves at √(1 − L0) along the
rows and columns (no diagonal springs, so the rings are not round). It runs on the CPU
(`src/lattice/net.ts`, leapfrog / velocity Verlet, about 0.9 ms a step on Lots in Node and 1.4 ms
in Chromium; a frame stops stepping after 7 ms) and is drawn with
WebGL2 (instanced discs and spring bars). The frame sits behind a hidden 24-body perfectly matched
layer (the second-order PML of Grote & Sim for each displacement component, linearised springs,
trapezoidal in time), which sends back under 1% of a compression ring, under 1% of the waves from a
released grab and 2.6% at worst of a full-size straight shake wave at the default rest length (up
to 2% at rest length 0.9; measured over the whole field against a reference net too big to
reflect); with Edges: Fixed every body outside the field is clamped instead; a clamp that touches the edge runs on
through the layer to the frame, so a wall drawn to the edge seals it. Soft walls are a viscous
boundary (Lysmer & Kuhlemeyer): each spring from a free body to a wall keeps its pull at rest but
gives the fraction *a* (the absorption) of its stiffness up to a dashpot of the net's impedance,
√(k·m) along it and √(k·(1 − L0)) across, and that body's mass drops to 1 − a/2, the net's last
half-cell, which takes the head-on reflection from about k/4 to about k²/16 for wavenumber k; where
a wall crosses the hidden layer, the PML memory on its springs is matched too. Continuous waves
come from a one-way soft source (the lattice form of a total-field / scattered-field boundary: two
neighbouring columns pushed so their left-going waves cancel), driven at the lattice's own
frequency for the wavelength, 2√K·sin(π/λ), with the PML's ζ·∫F dt added in the layer's rows; it
only adds forces, so returning waves pass through it and out.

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
new image), the "?" help buttons (Enter, Space, Escape, focus and click), the Camera tab (its URL
hash, 12, 6 and 0 spikes at f/1.8, f/4 and f/1.48, the f-number slider, dragging the iris, its
lights and help, the chart; the lens iris with 7, 5, 12 and 9 straight blades and 9 curved ones at
f/2.8 and f/8, and back to the iPhone; the arrow keys between tabs, and loading `#camera`), the
Diffraction, One strut and Roman model tabs (see the header of `scripts/smoke.mjs`), and that the console stays
free of errors, and saves screenshots of both tabs and the lens iris
(`--out DIR` to choose where).

Source layout: `src/main.ts` (the page: state, tabs, wiring, photon exposure), `src/app` (strut
editor, the camera tab's iris diagram, chart and controls, help buttons, lifecycle helpers,
stylesheet), `src/config` (types, presets, light settings, parsing), `src/data` (the iPhone 18
Pro iris's traced blade, and the struts measured from NASA's Roman model), `src/assets` (NASA's
Roman model, regrouped into parts), `src/physics` (FFT, mirror shapes, the iris, pupil, PSF, spike
counting, sampler; the iris core in `iris.ts`, with the iPhone's and the lens iris's mechanisms
beside it), `src/worker` (PSF worker and client), `src/view2d` (sensor image),
`src/view3d` (three.js scene and ray-traced optics). See `docs/ARCHITECTURE.md`.

### Deployment

`.github/workflows/pages.yml` typechecks, tests and builds every pull request, and on each push
to `main` deploys `dist/` to GitHub Pages. The build uses a relative base (`base: './'` in
`vite.config.ts`), so it works under the `/diffraction-spikes/` path. One-time setup: in the
repository's **Settings → Pages**, set **Source** to **GitHub Actions**.

## Later

- **Scattered light on the Diffraction tab:** a switch to show only the light the obstructions
  scatter, without the unblocked wave (the simulation already steps it separately). With it, a
  strut's pattern would be exactly a slit's (Babinet), as a telescope's focus separates them.

- **Mirror shape in 3D:** draw square, hexagonal and segmented primaries in the 3D view, which
  still shows a round one.

- **Other irises:** simple 5-, 7- and 9-blade irises beside the iPhone's, to show that an even
  number of straight blades gives that many spikes and an odd number twice as many, and rounded
  blades a soft fan.
- **The phone's pixels and colours:** an overlay of the iPhone's 1.22 µm pixels on the camera
  tab's sensor, and a colour (RGB) star.

## Licence

The code is MIT-licensed (`package.json`). The iPhone 18 Pro iris data in
`src/data/iphone18Iris.ts` is not: it is traced from photos in iFixit's
[Inside the Tiny Unfixable Eye: iPhone 18 Pro and Pro Max Teardown](https://www.ifixit.com/News/119329/inside-the-tiny-unfixable-eye-iphone-18-pro-and-pro-max-teardown),
which iFixit publishes under [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/),
so that file is shared under CC BY-NC-SA 3.0 (changes: outline traced, simplified and scaled).
The built page includes it, so it may not be used commercially; the camera tab's footer credits
iFixit.

The Roman Space Telescope model (`models/roman-nasa.glb`, and `src/assets/roman.gltf.json` made from
it) is NASA's, from [NASA 3D Resources](https://science.nasa.gov/3d-resources/nancy-grace-roman-space-telescope-a/)
(also on [GitHub](https://github.com/nasa/NASA-3D-Resources)), used under
NASA's [media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/). The
Roman tab's footer credits NASA and notes that its use doesn't imply NASA's endorsement.
