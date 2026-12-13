# Spec: the Diffraction tab

A third tab, **Diffraction**, beside **Telescopes** and **Camera**. It is a live ripple tank:
plane waves come in from the left, meet obstructions you place, and the light that reaches a
screen on the right is shown as a glowing strip and as a graph.

The other two tabs show where a star's spikes land. This tab shows *why* an edge spreads a wave
sideways, one wavefront at a time.

This spec describes the tab as built. Decisions made along the way are noted where they changed
the first draft.

## 1. Goals and non-goals

**Goals**

- See wavefronts travel, wrap around edges and spread out behind openings, in real time.
- See the pattern they make on a screen, and how it settles into the textbook shape far from the
  obstruction (Fraunhofer) after starting out as a near-field (Fresnel) pattern close to it.
- Let the reader build any arrangement of slits, edges, struts, circles and blocks, and change it
  while the waves run. In particular: compare **circles of different radii** and see how the
  radius changes the waves behind them.
- Tie in with the other tabs: a strut seen end-on spreads light sideways, which is the spike.

**Non-goals**

- No point sources, angled incidence, pulses or broadband light (one wavelength only).
- No reflecting obstructions or reflecting tank edges.
- No setups shared in the URL; `#diffraction` only opens the tab.
- No CPU fallback for the simulation.
- No 3D or height-field view.

## 2. Layout

The tab follows the other two: an intro section, a controls card, then the views.

```
┌───────────────────────── Diffraction ─────────────────────────┐
│ Intro: How does an edge bend a wave?  (preamble + links)      │
├───────────────────────────────────────────────────────────────┤
│ Controls: Preset ? │ Shapes ? │ Wavelength ? │ Playback       │
├───────────────────────────────────────────────┬─────┬─────────┤
│                                               │  s  │         │
│  wave field (crests/troughs, top-down)        │  t  │  graph: │
│  waves → enter here                           │  r  │  I(y)   │
│        ▌ obstructions (draggable)             │  i  │         │
│                                screen line ┆  │  p  │         │
└───────────────────────────────────────────────┴─────┴─────────┘
  legend · Log scale · Shadow-only reference · Pin curve · Clear pins · ?
  readout: screen distance and Fresnel number; light on the axis, central band width
  note: settling / why the reference differs
```

- **Wave field**: the main canvas, 16:10. Waves enter on the left edge.
- **Screen line**: a vertical dashed line, draggable left and right (and with the arrow keys),
  always right of the obstructions. Default: 85% of the way across. Its label gives its distance
  from the obstructions in λ.
- **Strip**: the time-averaged intensity along the screen line as brightness, like light on a
  screen, sharing the field's vertical axis.
- **Graph**: intensity against height on the screen, with the same vertical axis as the field and
  the strip (height up the graph, intensity across it).
- Below 720 px wide, field and strip stay together and the graph goes below them, turned so that
  height runs left to right.
- Hovering over the field, strip or graph shows a marker at that height across field and graph,
  with the value(s) in a tip.

## 3. The simulation

### 3.1 Model

The scalar 2D wave equation, stepped on a uniform grid on the GPU (WebGL2, RGBA32F textures,
ping-pong framebuffers). This is a 2D slice: every obstruction runs straight on out of the
screen, so a "strut" here is a strut seen end-on, and a "slit" is a long slit.

- **Scheme**: the first-order system for pressure-like p and velocity (vx, vy) on a staggered
  (Yee) grid, leapfrogged in time; one velocity pass and one pressure pass per step. Courant
  number c·Δt/Δx = 0.5 (stable up to 1/√2). (First draft: a second-order 5-point scheme; the
  first-order form was needed for the PML and the matched absorber.)
- **Scattered-field formulation**: the incident plane wave is known in closed form everywhere,
  using the scheme's own discrete wavenumber so it is an exact solution of the grid equations,
  and only the scattered field is stepped. An unobstructed wave stays exactly flat (tested to
  10⁻⁶). The phase is computed in double precision on the CPU each pass, so it never drifts.
- **Source**: the incident wave ramps up smoothly over 2 periods behind a front that enters from
  the left edge at c.
- **Grid**: aspect 16:10, 800 × 500 cells visible (plus the absorbing layers), never fewer than
  8 cells per wavelength.
- **Units**: lengths are shown in wavelengths (λ) everywhere. Shapes are stored in tank units
  (tank height = 1) so they keep their place and size when λ changes; their size in λ is shown
  and changes with λ. This is intentional: changing λ with the shapes fixed shows that the ratio
  of size to wavelength is what matters.

### 3.2 Edges of the tank: absorbing

Split-field PMLs, 32 cells thick with a cubic profile, on all four sides, outside the visible
field. A y-PML leaves a wave with no y-variation untouched, so the incident plane wave runs
through the top and bottom layers without loss, and barriers that reach through them behave as if
they went on forever. The outermost faces are rigid (v = 0).

**Acceptance** (tests): an unobstructed plane wave is flat to 10⁻⁶; a slit's pattern in a small
tank matches the same slit in a tank nearly twice as wide to within 5% RMS.

### 3.3 Obstructions: absorbing (black)

Obstructions are opaque and black, like a telescope's struts and a camera's blades.

- Inside a shape, a **matched absorber**: the same damping σ = 0.8 per unit time on p and on v.
  Its wave impedance matches free space, so a wave entering head-on is absorbed rather than
  reflected; amplitude falls by e^(−0.8) per cell. (First draft: a graded skin; the matched
  absorber needs none.)
- Measured with the CPU reference: about 6% of the amplitude reflects from a wave hitting a
  barrier head-on (a hard wall reflects 100%); a barrier as deep as the presets' on the coarsest
  grid (6 cells) lets less than 5% through. More reflects at grazing angles, which shows as faint
  ripples in front of a circle.
- The mask is redrawn from the shapes on each edit, antialiased (coverage from the signed
  distance), so an edge that moves by less than a cell changes the result smoothly.

### 3.4 Time averaging and the screen

- Every step, the GPU adds p² along the screen column into a 1-row accumulator. Each wave period
  is accumulated exactly (the step that crosses a period boundary is split between the two
  periods), read back once a period, and kept in a ring of the last **4 periods**; the curve is
  their mean. Intensity is relative to the unobstructed wave (1.0).
- **Editing** an obstruction, changing λ, or moving the screen does **not** restart the waves. It
  resets the ring and sets a settle time: the time the change takes to reach every point of the
  screen (from the leftmost changed shape, along the diagonal) plus a period. Until then the
  graph shows the latest period's curve, faded, with "Settling…"; after it, the ring fills and
  the curve turns solid at 4 periods.
- Before the first wavefront reaches the screen the graph says "Waiting for the waves…".

### 3.5 Playback

- **Pause / Play** (also Space on the field). Starts paused under `prefers-reduced-motion`.
- **Step**: one frame of steps at the current speed, while paused.
- **Speed**: ×0.25 to ×4, log slider, default ×1. At ×1 the waves move 0.2 tank heights a second,
  so they cross the tank in about 8 s. Steps are timed by the frame clock (at most 24 steps per
  frame); slow frames still step. (First draft: "one period per second", far too slow to cross
  the tank.)
- **Restart**: clears the field and starts the source's ramp again.
- The loop runs only while the tab is shown, on screen and the page is visible.

## 4. Obstructions

### 4.1 Shapes

Every obstruction is a **rectangle** (centre, depth along x, height along y, angle) or a
**circle** (centre, radius). Shapes may overlap. Limit: 24 shapes.

- **Drag** a shape to move it; click to select it (pink, as on the other tabs). The selected
  rectangle has corner handles (resize, opposite corner fixed) and a rotation handle (Shift snaps
  to 15°); a circle has a radius handle.
- **Add rectangle** (1 λ × 4 λ), **Add circle** (r = 2 λ), **Remove selected**, **Remove all**.
- **Keyboard**: shapes are focusable; arrows move the focused shape by 0.1 λ (Shift: 1 λ);
  Delete removes it.
- Shape centres stay within the field. The selected shape's size is shown in λ.

### 4.2 Presets

Each preset is a starting arrangement of shapes, all draggable afterwards. Barriers are vertical,
0.02 tank units deep (0.5 λ at the default λ), 30% of the way across, and reach through the top
and bottom absorbing layers so no light passes around their ends.

| Preset | Shapes | Sliders (in λ) while unedited |
|---|---|---|
| **Strut** (default) | one circle on the centre line: a round tube, like Roman's, seen end-on | tube width, the diameter (0.5–20) |
| **Single slit** | a barrier with one gap | slit width (0.5–20) |
| **Double slit** | a barrier with two gaps | slit width (0.5–10), spacing (2–30) |
| **Grating** | a barrier with N gaps | slits (2–10), slit width (0.5–5), spacing (1–10), its own values |
| **Edge** | a barrier filling the lower half | none |
| **Block** | a square on the centre line | side (1–20) |
| **Open** | nothing | none |

- Slits are fitted within 90% of the height with a bar between each pair; the sliders show the
  fitted values.
- Once a shape is dragged, resized, added or removed, the sliders hide and the controls say
  "*Preset* (edited): choose a preset to start again".

### 4.3 Help text (the "?" buttons)

Each control group has a "?" (`src/app/help.ts`). The preset help explains the current preset:
the strut's spread light (its spike) and the bright line in the middle of its shadow (the 2D Arago
spot); the single slit's spread (half-width ≈ λ / slit width); fringes of double slits and
gratings; and the edge.

**Strut preset: rebuilt as a round tube.** The first build had a Strut preset (a rectangle as deep as the
barriers) and a Swap button between it and a slit of the same width, for Babinet's principle. It
was removed: as built it was a flat plate facing the light, not a vane seen edge-on, and on this
unfocused screen Babinet's principle doesn't show (a telescope separates the scattered light from
the unblocked wave by focusing the unblocked wave into the star's core; here they overlap). A
strut seen end-on is a circle for a round tube or rod, a thin rectangle turned to lie along the
light for a flat vane. The Strut preset is now the round tube (Roman's struts are tubes), the
tank's default; it replaced the Circle preset, which built the same shape.

## 5. Wavelength

- **Wavelength** slider, log scale, 2% to 8% of the tank height, default 4% (shown as "tank
  height = 25 λ").
- A change of λ keeps the waves running: the old wave fades out behind a front sweeping in from
  the left as the new one fades in.

## 6. The screen

### 6.1 What is measured

The time-averaged intensity along the screen line (§3.4), at every grid row. The simulation uses
each obstruction's real shape: circles, deep blocks and turned shapes all scatter as they should.

### 6.2 The shadow-only reference (optional, off by default)

During the interview this was first a "prediction" overlay. It is not a better answer than the
simulation, so it was made an optional comparison, off by default, and renamed.

It is a formula: what the screen would show if every obstruction were a flat cut-out with no
depth, standing at the obstructions' right-hand edge.

1. Project the shapes onto the y axis: a height is blocked if any shape covers it at any x.
2. Carry the plane wave through the open heights to the screen with the angular-spectrum method
   (exact Rayleigh–Sommerfeld): FFT across the plane, multiply by exp(i·kx·L) (decaying where
   ky > k), inverse FFT. The window is 8 tank heights tall; beyond the field the transmission is
   continued from just outside it, and blended smoothly far out so the FFT sees no jump.
3. Normalize as the measurement is (1.0 = unobstructed).

It agrees with the textbook formulas in the far field (tests: a single slit's first dark fringe
at sin θ = λ/a, double-slit fringe spacing at sin θ = λ/d, both within 5%), and the settled
single slit matches it to 9% RMS in the smoke test.

### 6.3 Where they differ

When the reference is on, the curves have settled, and they differ by more than 10% RMS, a note
says why: the circle's curved sides, a shape's depth, a turned shape's slanted faces, or shapes
at different distances.

### 6.4 The graph

- Curves: **measured** (solid; faded while settling), **shadow-only reference** (dashed, when
  on), and up to **3 pinned curves** (coloured).
- **Pin curve** freezes the current measured curve with a label: "circle r = 2.0 λ" when a circle
  is selected or is the only shape, else the preset and its slider values. A fourth pin drops the
  oldest. **Clear pins** removes them.
- **Log scale** covers 10⁻³ of the top to the top.
- The intensity axis rises at once to fit the curves and falls gently, so it doesn't jump while a
  curve settles. A dotted line marks 1 (unobstructed). Height ticks are in λ from the centre line.
- A pink dashed line marks the readout's axis (§6.6).

### 6.5 Near and far

The readout gives the screen's distance from the obstructions in λ, and the **Fresnel number**
a²/(λL) for a = the widest opening bounded on both sides (or, failing that, the widest
obstruction that ends within the field): "near field (Fresnel)" above 1, "far field
(Fraunhofer)" below 0.1, "between" in the middle. An edge has no size, so no number.

### 6.6 Readout

For studying circles and slits: the light **on the axis** (the selected circle's or small
shape's centre line, else the tank's centre line) as a share of the unobstructed light, and the
**nearest bright band**: its peak and its width between the dark fringes either side (or that it
runs off the screen).

## 7. The wave field's look

- Top-down: crests orange, troughs blue (the page's validated pair), zero the background, in
  both themes. Full colour at 1.5× the incident amplitude, fixed, so bright regions saturate
  instead of the scale changing.
- Obstructions solid (dark in the light theme, light grey in the dark theme), outlined; the
  selected one pink.
- The field is drawn at the canvas's resolution with bilinear sampling and the incident wave
  added analytically, so it is smooth however coarse the grid.

## 8. Performance and devices

- Requires **WebGL2** with `EXT_color_buffer_float`. Without it, the tab shows a message in place
  of the field, and the rest of the page works. (First draft: half floats as a fallback; dropped,
  since half precision is too coarse for the leapfrog.)
- **Adaptive resolution**: if frames run below 45 per second for 2 s, the grid steps down (800 ×
  500 → 640 × 400 → 480 × 300) and restarts. Wavelengths that would fall below 8 cells are taken
  off the slider, with a note in the wavelength help.
- The reference is an FFT of up to 16,384 points, computed on the main thread only when it is on
  and something changes, once per frame at most.

## 9. Integration with the page

- **Tab**: `tab-diffraction` / `panel-diffraction`, URL hash `#diffraction` (`#waves` also opens
  it). Arrow keys, Home and End move between all three tabs.
- **Document title**: "Diffraction: how an edge bends a wave".
- **Intro**: what diffraction is (Huygens), what the tank shows, and that an obstruction in the
  tank is a strut seen end-on (a round rod is a circle, a flat vane a thin rectangle) whose
  spread light is its spike, with links to the other tabs.
- **Footer**: the tab's own note on the model and the reference.
- The shared sensor and 3D/chart views are hidden on this tab and their PSF pipeline does
  nothing; the 3D scene and photon loop stop.
- No network requests, no remote assets; shaders are inline strings.

### Modules

| Module | Contents |
|---|---|
| `src/waves/scheme.ts` | Constants and math shared by the GPU and CPU tanks; `IncidentWave`. |
| `src/waves/stepper.ts` | The CPU reference of the scheme, for tests. |
| `src/waves/gpuSim.ts` | The WebGL2 tank: textures, passes, screen accumulation, readback, drawing. |
| `src/waves/shapes.ts` | Shapes, presets, rasterizing, hit-testing, projection. |
| `src/waves/shadowReference.ts` | The shadow-only reference (§6.2). |
| `src/waves/readout.ts` | Central band and Fresnel number. |
| `src/waves/fieldView.ts` | The SVG overlay: outlines, handles, screen line, editing. |
| `src/waves/waveGraph.ts` | The graph and the strip. |
| `src/app/diffractionTab.ts` | State, controls, measurement, loop and wiring. |

## 10. Tests and acceptance

**Unit (`tests/waves.test.ts`, vitest)**

- Scheme: discrete wavenumber; the ramp and front; λ changes fade one wave out as another comes
  in; an unobstructed wave stays flat.
- CPU tank: obstruction reflection below 15% and transmission through a barrier below 5%; edge
  reflection (small tank vs larger tank, within 5%); a settled single slit within 15% RMS of the
  reference and brightest on the axis.
- Shapes: signed distance and hit-testing for circles and turned rectangles; every preset builds
  as its sliders say, including gratings fitted within the field; edits are noticed;
  antialiased rasterizing.
- Reference: 1 with nothing in the way; single-slit first zero and double-slit spacing within 5%
  of the far-field formulas; a bright line in the middle of a circle's shadow.
- Readout: central band of a sinc² and the Fresnel number of a slit, an edge and a circle.

**Smoke (`scripts/smoke.mjs`)**

ArrowRight from the camera tab opens it and sets `#diffraction`; its own views replace the
sensor; the tank runs and opens on the Strut preset (one circle, a tube-width slider); the single
slit settles within 15% RMS of the reference and is brightest on the axis; Pause stops it and Step
advances it; a new slit width resets the measurement; the Strut preset loads one circle with a
tube-width slider; dragging it moves it and marks the preset edited; the arrow keys move the screen;
Log scale redraws the graph; Pin curve labels the curve with the radius; loading `#diffraction`
opens the tab; no console errors; a screenshot is saved.

## 11. Notes

- **Software WebGL** (headless Chromium) runs the coarsest grid at a few hundred steps a second;
  the smoke test runs at ×4 and waits up to 4 minutes for the slit to settle (it takes about 20 s).
- **Grid dispersion** at 8 cells per λ is a few percent at angles; the tests above use the CPU
  reference to check patterns against the reference.
