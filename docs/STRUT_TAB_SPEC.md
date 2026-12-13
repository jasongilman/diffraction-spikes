# Spec: the One strut tab

A fourth tab, **One strut**, after **Diffraction**. It follows one strut, and nothing else,
from the star to the image, in 3D: starlight comes in, the strut blocks a strip of it, that strip
spreads out sideways as a flat fan, and a lens turns the fan into a line through the star: the
spike.

The Telescopes tab's 3D model is true to a real telescope (two mirrors, a folded light path, a
spider of several vanes, dozens of traced rays), and that makes it hard to follow. The ripple
tank on the Diffraction tab is a 2D slice, so it cannot show the one fact that matters most: the
light spreads **at right angles to the strut**. This tab is the bridge between the two.

The spec was written before the tab was built; §10 lists what changed in the build.

## 1. Goals and non-goals

**Goals**

- Show, without words if possible, that a strut spreads light into a flat fan at right angles to
  its length, and that the fan lands on the screen as the spike.
- Show how the light travels, in order, so a reader can follow it from left to right: star →
  strut → lens → screen.
- Show the two rules: turn the strut and the spike turns with it, always 90° away; make the strut
  thinner and the fan opens wider, so the spike gets longer (and fainter).
- Back every picture with the real image: the screen shows a computed star image (the same FFT
  code as the other tabs) for this one strut, and the fan's edges land where its spike's main
  lobe ends.

**Non-goals**

- No mirrors, secondary, central obstruction, multiple struts or iris. One strut across a round
  opening.
- No broadband light, photon counting or exposure controls (one wavelength, the expected image).
- No setups shared in the URL; `#strut` only opens the tab.

## 2. Clarity rules (the point of this tab)

These are requirements, not style preferences. The existing 3D model breaks most of them.

1. **No individual rays.** Light is drawn as a few translucent *volumes*, never as bundles of
   lines: the starlight beam and the strut's fan. Two colours only: starlight is gold, the
   strut's spread light is pink (the page's accent for the selected strut).
2. **Motion shows direction.** Flat wavefronts (a handful, not dozens) slide along the beam, and
   bands flow along the fan from the strut to the screen. A still frame still reads left to right
   (the star is on the left, the screen on the right, and a "light →" label).
3. **A straight path.** The light travels in a straight line from left to right. A lens stands in
   for the telescope's mirrors: it does the same job (brings every direction to its own point)
   without folding the path. The footer says so.
4. **One idea at a time.** A short walkthrough adds one element per step, with one or two
   sentences of caption, and moves the camera to the view that shows that step best.
5. **Flat views to check against.** Beside the 3D view, two flat panels: the opening as the star
   sees it (with the strut), and the image on the screen. The fan's direction is marked on both.
6. **Labels on parts, not legends.** Small labels on the star, strut, lens, screen, "shadow",
   "fan" and "spike", shown only once their step has introduced them.

## 3. Layout

```
┌──────────────────────────── One strut ────────────────────────────┐
│ Intro: What does one strut do to starlight?                        │
├────────────────────────────────────────────────────────────────────┤
│ Walkthrough:  ● ● ● ○ ○  [Back] [Next]   Step 3 of 5: A strut ...  │
│               caption (1–2 sentences)                              │
├──────────────────────────────────────────────┬─────────────────────┤
│                                              │ The opening (from   │
│   3D scene: star → strut → lens → screen     │ the star): strut,   │
│                                              │ draggable           │
│                                              ├─────────────────────┤
│   "Not to scale · angles exaggerated"        │ The image on the    │
│                                              │ screen (computed)   │
├──────────────────────────────────────────────┴─────────────────────┤
│ Strut angle ──●──  Strut width ──●──   readout                      │
│ 3D camera: Overview · Along the strut · Across the strut · Screen  │
└────────────────────────────────────────────────────────────────────┘
```

- The 3D view is 16:10, with the two square panels stacked beside it. Below 760 px wide the
  panels go under it, side by side.
- The controls work at every step; changing the strut before step 3 jumps to step 3 (the strut
  has to be there to be changed).

## 4. The scene

Units: the opening's radius R = 1. The light travels along +x. Pupil coordinates (types.ts:
x right, y up, as seen from the star) map to world (z, y), so a camera looking from the star
toward +x with y up sees the opening exactly as the "opening" panel draws it.

| Part | Where | Drawn as |
|---|---|---|
| Star | x = −5.2 | a glowing sprite |
| Beam | x = −4.2 → lens | a translucent gold cylinder, radius 1 |
| Strut | x = −1.2 | a dark bar across the whole opening, as wide as the width slider (true width, at least 0.02 so it stays visible) |
| Lens | x = 0, radius 1.2 | a thin glassy disc with a rim |
| Screen | x = F = 3.2 | a dark square plate, 2.4 × 2.4, showing the computed image in a disc of radius 1 |

**The beam after the lens** is a cone from the lens to the focus at the screen's centre (before
the lens is introduced, step 1, it carries straight on to the screen and lights a disc there).

**Wavefronts** are flat discs, 0.7 apart (about a dozen at once), that slide along the beam and shrink in the
cone to nothing at the focus. After the strut each one has a strip cut out of it, the strut's
**shadow**, rotated with the strut, so the gap travels on to the focus.

**The fan** is the light the strut spreads. Let u be the strut's direction and n the normal
(pupil coordinates), w its width, d = 1.2 the strut-to-lens distance:

- the angle it spreads to, either side of straight on, is α with tan α = ρ / F, where ρ is the
  distance on the screen at which the strut's spike reaches its first dark gap: λ/w, i.e.
  (2 / w) λ/D, at the screen's scale of 64 λ/D per unit (§5);
- between the strut and the lens, light from every point of the strut spreads in the plane of
  n and the axis: a wedge from the strut (a line along u) to a rectangle on the lens, ±1 along u
  and ±β = ±d tan α along n;
- after the lens, every direction goes to its own point on the screen (a ray tilted by θ along n
  lands at F tan θ along n), so the wedge closes onto the segment ±ρ along n through the focus:
  the spike. This part is the convex hull of the rectangle and the segment: two triangles and two
  flat trapezoids.

The fan is pink, translucent, double-sided, with bands that flow from the strut to the screen.
Its opacity grows with w (a wider strut blocks more light), from 0.15 to 0.5, so a thinner strut
gives a wider but fainter fan, as the image does.

**Not to scale.** Real angles are tiny (a 2 cm vane on a 2.4 m mirror in green light spreads
light about 6″ either side); the scene stretches them so the fan can be seen, and the label says
so. The stretch is the same for the fan and the screen image, so the two always agree.

## 5. The image on the screen

- Computed with `computePsf` (physics/psf.ts) in a worker (`PsfClient`, its own instance), for a
  round opening with no obstruction and one strut across it (two radial vanes, at 0° and 180°,
  width w): `{pupilSize: 256, pad: 2, cropSize: 256, bandwidth: 0}`. The crop spans ±64 λ/D.
- Computed at angle 0 only. The opening is round and the strut runs through its centre, so
  turning the strut turns the image exactly: the angle slider rotates the texture and the
  canvas, with no recompute. A width change recomputes (latest wins).
- The clear opening's image (steps 1–2, the Airy pattern) is computed once.
- Shown with a log stretch over 5 decades below the peak, in the sensor's star colours
  (STAR_LUT), inside a disc of radius 1 (128 px), outside which nothing is drawn (the corners of
  a rotated square would be wrong).
- Step 1 (no lens) shows a flat lit disc on the screen instead.

## 6. The walkthrough

| Step | Title | Adds | Camera | Caption (gist) |
|---|---|---|---|---|
| 1 | Starlight arrives | star, beam, wavefronts (no lens yet) | overview | A star is so far away that its light arrives as flat waves, all travelling the same way. On their own they would light a broad disc. |
| 2 | A lens focuses it | lens, cone, Airy dot | overview | A telescope bends all of that light to one point. The star becomes a dot (a mirror does the same job; a lens keeps the path straight). |
| 3 | A strut blocks a strip | strut, its shadow, the fan | along the strut | The strut casts a thin shadow. The light at the shadow's edges spreads out sideways, at right angles to the strut, as a flat fan. |
| 4 | The fan becomes a spike | screen label "spike" | screen | The lens sends each direction to its own point on the screen, so the fan lands as a line through the star: the spike, at right angles to the strut. |
| 5 | Turn it, thin it | sliders highlighted | overview | Turn the strut: the fan and spike turn with it. Make it thinner: the fan opens wider and the spike grows longer, but fainter. |

Steps change with Back/Next, the step dots, or ← / → while the walkthrough has focus. The lens
and the strut (with its shadow and fan) fade in and out over 0.6 s, and the beam narrows into the
cone as the lens fades in (instant with reduced motion). Each step tweens the camera to its view,
even if the reader has orbited: choosing a step asks for that view. Labels appear with the step
that introduces their part.

## 7. Controls and readout

- **Strut angle**: 0–179°, 1° steps; dragging the strut in the opening panel does the same.
- **Strut width**: log slider from 0.035 to 0.3 R (default 0.05), 3 significant figures. (The
  inputs are `#one-strut-angle` and `#one-strut-width`: the Telescopes tab already has a
  `#strut-width`.)
- **Readout**: "Spread: λ/width = 40 λ/D either side" and "On a 2.4 m telescope in green
  light, a vane this wide (6 cm) spreads light about 1.9″ either side."
- **3D camera**: Overview, Along the strut (the fan faces the camera as a wedge), Across the
  strut (the fan edge-on, a thin sheet), Screen (from behind the screen, the spike across it).
  Along and Across follow the strut as it turns, unless the reader has orbited. With y up, the
  camera always sits on the side that keeps the screen on the right, so the light always travels
  left to right on screen. Looking across the strut (along n) shows the strut's whole length: its
  light does not spread that way, it closes to the focus like the starlight, which is why the
  spike is thin. Drag to orbit, scroll or pinch to zoom.
- **Pause motion** stops the wavefronts and bands (starts paused under
  `prefers-reduced-motion`). The loop runs while the tab is shown and on screen.

### Turning the view

Dragging a 3D view on a flat screen is a poor way to ask for a 3D turn, so the view carries two
sliders on its own edges: **Turn** along the bottom (−180° to 180°, about the vertical; 0 looks at
the light's path square-on from the side, and positive brings the star toward you, as dragging
right does) and **Tilt** up the right-hand side (−85° to 85°, the angle above the horizontal).
They keep the camera's distance and target, and they follow the camera however it moves
(dragging, the camera buttons, a step's tween). Turning the view by hand releases the camera
button, and the note says it is your own view.

### Only the light the strut spreads

A **Show** switch: **All the light** or **Only the light the strut spreads**. The second leaves the
incoming starlight as it is up to the strut, and past the strut removes the starlight that goes
straight on (the gold beam, its wavefronts and the glow at the focus), so all that is left after
the strut is its fan and the spike. The flat image (and the 3D screen) shows the light the strut spreads: by Babinet's
principle, the field with the strut is the clear opening's field minus the field of the strip
the strut blocks, so the light the strut spreads is the far-field pattern of that strip, treated as an
opening. It is computed exactly in the strut's direction and by the midpoint rule across it
(`physics/strutLight.ts`, a few ms, no worker), on the same brightness scale as the full image
(both relative to the clear opening's peak). Its spike matches the full image's (tested to 15%
from 15 to 50 λ/D out); its centre is far fainter, because the bright dot was the starlight.
Choosing it before step 3 goes to step 3; going back before step 3 turns it off.

## 8. Implementation

- `src/view3d/strutFan.ts` (pure, no three.js, unit-tested): the scene's constants, the fan's
  reach ρ(w), its half-angle, the wedge and hull vertices for a strut angle and width.
- `src/view3d/strutScene.ts`: `StrutScene` (three.js), the same shape as `TelescopeScene`:
  `setStrut(angle, width)`, `setStep(step)`, `setImage(canvas)`, `setCameraPreset`, `setTheme`,
  `getOrbit/setOrbit` and `onOrbitChange`/`onUserMove` (the turn and tilt sliders),
  `setStrutOnly`, `start/stop`, `resize`, `dispose`, `supported`, DOM labels.
- `src/physics/strutLight.ts` (pure, tested): the light the strut spreads, by Babinet's principle.
- `src/app/strutTab.ts`: `StrutTab` owns the tab's state, the walkthrough, the panels and the
  PSF requests; `setShown(shown)` starts and stops its loop, `setTheme(mode)` recolours.
- `main.ts`: a fourth tab, hash `#strut` (`#one-strut` too); the shared views are hidden there,
  as on the Diffraction tab.
- Works in a sandboxed frame: no network, URL changes wrapped in try/catch (as now).

## 9. Checks

- Unit tests: the fan's reach is (2/w)/64 of the screen radius and its half-angle follows; the
  hull's trapezoids are flat; the fan lies in the plane of n and the axis (every vertex's offset
  from the axis is along n at the screen, and the wedge's spread is along n); the computed image
  for a strut at 0° has its spike along 90° (the existing PSF tests pin the convention).
- Smoke test: the tab opens from the tab bar and at `#strut`, the URL hash, Next/Back walk the
  steps, the 3D view draws and moves, the angle slider and dragging the strut rotate the image
  without a recompute (`#strut-views[data-computes]` counts results), the width slider recomputes
  it, the camera buttons, no console errors.

## 10. Built as specified, with these changes

- The star and beam start closer (x = −5.2 and −4.2) so the overview is less empty.
- The screen image is drawn 1.7× brighter in 3D than in the flat panel (it is mostly faint light
  on black, and the spike was hard to see on the 3D screen).
- The pink ticks marking the fan's edges are drawn on the flat image only; the 3D screen's texture
  is the same image without them (on the screen they looked like stray pink bars).
- On narrow screens the tab bar scrolls sideways instead of wrapping.

## In the article

The Article tab embeds this tab's sections (src/article/articleTab.ts moves them in) with fewer
controls: `.tab-only` elements are hidden there and `.article-only` ones shown (styles.css), and
`StrutTab.setInArticle` switches the texts. The article keeps the walkthrough, the 3D view and the
image on the screen. In place of the turn and tilt sliders it has, from step 3, a Rotate slider on
the right edge (the whole system about the light's path: it sets the strut angle, while the camera
stays put, `StrutScene.followStrut = false`) and a Strut width slider on the bottom edge. It has no
camera or Show buttons, opening view, strut controls or pink ticks on the image.
