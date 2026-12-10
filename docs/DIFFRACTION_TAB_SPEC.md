# Spec: the Diffraction tab

A third tab, **Diffraction**, beside **Telescopes** and **Camera**. It is a live ripple tank:
plane waves come in from the left, meet obstructions you place, and the light that reaches a
screen on the right is shown as a glowing strip and as a graph against a prediction.

The other two tabs show where a star's spikes land. This tab shows *why* an edge spreads a wave
sideways, one wavefront at a time.

## 1. Goals and non-goals

**Goals**

- See wavefronts travel, wrap around edges and spread out behind openings, in real time.
- See the pattern they make on a screen, and how it settles into the textbook shape far from the
  obstruction (Fraunhofer) after starting out as a near-field (Fresnel) pattern close to it.
- Let the reader build any arrangement of slits, edges, struts and blocks, and change it while
  the waves run.
- Tie in with the other tabs: a strut seen end-on spreads light sideways, which is the spike.

**Non-goals**

- No point sources, angled incidence, pulses or broadband light (one wavelength only).
- No reflecting obstructions or reflecting tank edges.
- No setups shared in the URL; `#diffraction` only opens the tab.
- No CPU fallback for the simulation.
- No 3D or height-field view.

## 2. Layout

The tab follows the other two: an intro section, a controls card, then the visualizations.

```
┌───────────────────────── Diffraction ─────────────────────────┐
│ Intro: How does an edge bend a wave?  (preamble + links)      │
├───────────────────────────────────────────────────────────────┤
│ Controls card: Preset ? │ Shapes ? │ Wavelength ? │ Playback ?│
├───────────────────────────────────────────────┬─────┬─────────┤
│                                               │  s  │         │
│  wave field (crests/troughs, top-down)        │  t  │  graph: │
│  ─► plane waves enter here                    │  r  │  I(y)   │
│        ▌ obstructions (draggable)             │  i  │  vs     │
│                                screen line ┆  │  p  │  pred.  │
│                                (draggable)    │     │         │
└───────────────────────────────────────────────┴─────┴─────────┘
```

- **Wave field**: the main canvas. Waves enter on the left edge.
- **Screen line**: a vertical dashed line you can drag left and right across the field, to the
  right of the leftmost obstruction. Default: 85% of the way across.
- **Strip**: a narrow vertical bar at the right of the field showing the time-averaged intensity
  along the screen line as brightness, like light on a screen. It shares the field's vertical
  axis, so a bright band in the strip lines up with the beam that makes it.
- **Graph**: intensity against position along the screen, with the same vertical axis as the
  field and the strip (position runs vertically, intensity horizontally), overlaid with the
  prediction (§6).
- On narrow screens, field + strip stay together and the graph goes below them, turned so that
  position runs horizontally.

## 3. The simulation

### 3.1 Model

The scalar 2D wave equation, `∂²u/∂t² = c² ∇²u`, with c constant, stepped on a uniform grid on the
GPU (WebGL2, float textures, ping-pong framebuffers). This is a 2D slice: every obstruction is
infinitely long out of the screen, so a "strut" here is a strut seen end-on, and a "slit" is a
long slit.

- **Scheme**: leapfrog (second-order in time and space), 5-point Laplacian. Courant number
  `c·Δt/Δx = 0.5` (stable up to 1/√2).
- **Grid**: aspect 16:10 (width:height). Target 800 × 500 cells; see §8 for scaling down.
  Resolution never falls below **8 cells per wavelength** at the shortest wavelength on offer.
- **Source**: a plane wave at one wavelength, sent in from the left. Use a total-field /
  scattered-field style injection, or a driven column a few cells in from the left edge, with
  the absorbing layer behind it. The source ramps up smoothly over about 2 periods, so the first
  wavefront is clean and is not a step.
- **Units**: lengths are measured in wavelengths (λ) everywhere in the UI. Internally, shapes are
  stored in tank units (tank height = 1) so they keep their place and size when λ changes; their
  size in λ is shown next to them and changes with λ. **This is intentional:** dragging λ with the
  shapes fixed is the clearest way to show that the ratio of size to wavelength is what matters.

### 3.2 Edges of the tank: absorbing

The top, bottom and right edges, and the region behind the source on the left, absorb waves: a
graded damping layer (sponge) or a PML, at least 1.5 λ thick at the longest wavelength. The
absorbing layers are outside the visible field.

**Acceptance**: with no obstructions, a settled plane wave has a time-averaged intensity that is
flat to within ±5% across the screen line, and the reflection from the right edge is below 2%
of the incident amplitude.

### 3.3 Obstructions: absorbing (black)

Obstructions are opaque and black, like a telescope's struts and a camera's blades: they absorb
light and reflect as little as possible.

- Inside a shape the field is damped. A hard step in damping itself reflects, so the damping rises
  over a skin a few cells deep (about 0.5 λ) inside the shape's outline, reaching full strength
  (field ≈ 0) at the core.
- Shapes thinner than twice the skin depth have no core; they still block (their damping is set
  high enough that less than 5% of the amplitude gets through a 0.1 λ wire).
- **Acceptance**: the amplitude reflected back to the left from a wide barrier is below 15% of
  what a hard (u = 0) wall reflects. This is the main numerical risk in the spec (see §11).
- The damping mask is a texture redrawn from the shapes on each edit. Shapes are drawn into it
  antialiased, so an edge that moves by less than a cell still changes the result smoothly.

### 3.4 Time averaging and the screen

- The screen samples u along the screen line every step and keeps a running mean of u² over the
  last **N periods** (N = 4). This is the intensity in the strip and the graph.
- Intensity is normalized to the incident plane wave's mean u² (1.0 = unobstructed).
- **Editing** an obstruction, changing λ, or moving the screen does **not** restart the waves.
  It resets the running mean on the screen, and the graph is drawn faded (with "settling…") until
  the waves have had time to cross from the obstruction to the screen and N periods have passed.
  Then it is drawn solid.

### 3.5 Playback

- **Pause / Play** (also the Space key while the field has focus).
- **Step**: one frame of steps, while paused.
- **Speed**: steps per animation frame, from ×0.25 (one step every 4 frames) to ×8, log slider,
  default ×1, set so that one period takes about 1 s on screen at the default λ.
- **Restart**: clears the field to zero and starts the source's ramp again.
- When the tab is hidden, or the page is not visible, the simulation stops (see `lifecycle.ts`).

## 4. Obstructions

### 4.1 Shapes

Every obstruction is a shape: a **rectangle** (centre, width, height, angle) or a **circle**
(centre, radius). Shapes may overlap. Limit: 24 shapes.

- **Drag** a shape to move it. **Drag a corner/edge handle** of the selected shape to resize it.
  A rectangle's rotation handle turns it (snaps to 15° with Shift).
- **Click** to select; the selected shape is pink, as the selected strut is on the other tabs.
- **Add rectangle**, **Add circle**, **Remove selected**, **Remove all** buttons.
- **Keyboard**: shapes are focusable; arrows move the focused shape by 0.1 λ (Shift: 1 λ);
  Delete removes it; Tab moves between shapes.
- Shapes cannot be placed in the absorbing layers, or to the left of the source.
- The selected shape's size is shown in λ (e.g. "4.0 λ × 0.2 λ").

### 4.2 Presets

Each preset is a starting arrangement of shapes; after loading, every shape can be dragged like
any other. All barriers are vertical, 0.2 λ thick at the default λ, at 30% of the way across.

| Preset | Shapes | Sliders while unmodified |
|---|---|---|
| **Single slit** (default) | a barrier with one gap | gap width (1–20 λ) |
| **Double slit** | a barrier with two gaps | gap width (0.5–10 λ), centre spacing (2–30 λ) |
| **Grating** | a barrier with N gaps | N (2–10), gap width, spacing |
| **Edge** | a barrier filling the lower half | none |
| **Strut** | one thin rectangle in the middle, end-on | width (0.2–10 λ) |
| **Block** | a square in the middle | side (1–20 λ) |
| **Open** | nothing | none |

- A preset's sliders rebuild its shapes for as long as the shapes are as the preset made them.
  Once a shape is dragged, resized, added or removed, the sliders hide and the preset button
  shows as "(edited)". Choosing a preset again resets it.
- A barrier "with gaps" is made of rectangles that reach into the top and bottom absorbing layers,
  so no light passes around its ends.

### 4.3 Help text (the "?" buttons)

Each control group gets a "?" button, as on the other tabs (`src/app/help.ts`). The preset help
explains the current preset, including:

- **Single slit**: the central beam's angular half-width is about λ / gap; a narrower slit spreads
  more.
- **Strut**: a strut (seen end-on here) spreads light sideways, at right angles to its length:
  the telescope tab's spike. A thinner strut spreads it wider, so its spike is longer and
  fainter. **Babinet's principle**: away from the centre, a strut and a slit of the same width
  make the same pattern. The help offers a one-click switch between **Strut** and **Single slit**
  of the same width to show this.
- **Edge**: light bends into the shadow, and fringes appear outside it.

## 5. Wavelength

- **Wavelength** slider, log scale, from 2% to 8% of the tank height, default 4% (25 λ fits in
  the tank's height). Shown in λ as "tank height = 25 λ".
- A change of λ keeps the waves running (§3.4), so you can watch the new wavelength sweep in.

## 6. The screen and its prediction

### 6.1 What is measured

The time-averaged intensity along the screen line (§3.4), at every grid row.

### 6.2 What is predicted

A **2D Kirchhoff (Rayleigh–Sommerfeld) prediction** for the current shapes at the screen's
distance, computed on the CPU (in the existing worker, or a small new one) on every edit:

1. Project the shapes onto the vertical line just right of the rightmost obstruction: a row is
   **open** if no shape covers it at any x, **blocked** otherwise. (This treats every
   obstruction as a thin screen; see §6.3.)
2. Take the incident plane wave in the open rows and propagate it to the screen with the 2D
   Green's function (Hankel H₀⁽¹⁾, or its large-argument form for kr > 10), including the
   obliquity factor.
3. Normalize the result as the measurement is (1.0 = unobstructed).

The prediction is exact for thin barriers in the far field and good near them. It agrees with
the textbook formulas (sinc² for one slit, cos²·sinc² for two, the grating formula, the Fresnel
edge) in the far field, and the tests check that (§10).

### 6.3 Where they differ

The thin-screen prediction misses the thickness of shapes and anything that happens between two
shapes at different x. When measurement and prediction differ by more than 10% (RMS of the
normalized curves), a short note under the graph says why, e.g. "The block is 10 λ deep: the
prediction treats it as a thin screen." This is a feature, not a bug.

### 6.4 The graph

- Two curves: **measured** (solid) and **predicted** (dashed). A legend names them.
- **Linear** by default, with a **Log** toggle (log covers 10⁻³ to the peak) to see faint
  fringes.
- The horizontal (intensity) axis rescales to the larger of the two curves' peaks, smoothly, so
  that it does not jump while the measurement settles.
- Axis labels in λ (position from the tank's centre line) and in units of the unobstructed
  intensity.
- Hovering on the graph or the strip shows a marker across field, strip and graph at that height,
  with the two values.

### 6.5 Near and far

Dragging the screen line shows the pattern changing with distance. A label by the screen line
gives its distance from the obstruction in λ, and the **Fresnel number** `a² / (λ·L)` for the
widest opening a: "near field (Fresnel)" above 1, "far field (Fraunhofer)" below 0.1, "between"
in the middle. The preset help explains this.

## 7. The wave field's look

- Top-down, colour: crests one colour, troughs another, zero the background, from a diverging
  colormap that works in both themes (light and dark, following the page's theme switch).
- Obstructions drawn solid, in the theme's foreground colour; the selected one is pink.
- The colour scale is fixed relative to the incident amplitude (±1.5), so focused or reinforced
  regions saturate visibly instead of the whole scale rescaling.
- The screen line is dashed; the source edge has a small "→ λ" marker.

## 8. Performance and devices

- Requires **WebGL2** with renderable float (or half-float) textures
  (`EXT_color_buffer_float` / `EXT_color_buffer_half_float`). Without them, the tab shows a
  message in place of the field ("This tab needs WebGL2, which this browser does not offer"),
  and the rest of the page still works.
- **Adaptive resolution**: if the frame rate stays below 45 fps for 2 s at ×1 speed, the grid
  steps down (800×500 → 640×400 → 480×300), rebuilding the textures and restarting. It never goes
  below 8 cells per λ at the current λ; if that floor is reached, the shortest wavelengths are
  disabled on the slider instead, with a note.
- The prediction is computed off the main thread and never blocks a drag.

## 9. Integration with the page

- **Tab**: a third `role=tab` button, **Diffraction**, id `tab-diffraction`, panel
  `panel-diffraction`. URL hash `#diffraction`, opened by loading the page with it, as `#camera`
  is now. Arrow keys / Home / End move between all three tabs. `Tab` in `main.ts` gains
  `'diffraction'`; `setTab` and `tabFromHash` handle three tabs instead of two.
- **Document title**: "Diffraction: how an edge bends a wave".
- **Intro**: a heading ("How does an edge bend a wave?"), and two or three short paragraphs:
  what a wave does at an edge; that each point of a wavefront acts as a new source (Huygens);
  and that a strut seen end-on spreads light sideways, which is the telescope tab's spike, with
  links to the **Telescopes** and **Camera** tabs.
- **Footer**: the tab's own footer, as the camera tab has, naming the model (2D scalar wave
  equation, absorbing obstructions) and the prediction.
- The sensor and 3D views of the other tabs are hidden on this tab, and their worker and render
  loops stop while it is shown (`lifecycle.ts`).
- No network requests, no remote assets (as `docs/ARCHITECTURE.md` requires). Shaders are inlined
  strings or imported with Vite's `?raw`.

### Proposed modules

| Module | Contents |
|---|---|
| `src/waves/shapes.ts` | Shape types, presets, hit-testing, projection to open/blocked rows. Pure; testable. |
| `src/waves/kirchhoff.ts` | The 2D prediction (§6.2). Pure; testable. |
| `src/waves/stepper.ts` | A CPU reference of the same stencil, damping and source, for tests only. |
| `src/waves/gpuSim.ts` | WebGL2 simulation: textures, step, mask, screen sampling, readback. |
| `src/waves/fieldView.ts` | Draws the field, shapes, handles and screen line. |
| `src/app/diffractionTab.ts` | Controls, editing, playback, graph and strip, wiring. |
| `src/app/diffractionGraph.ts` | The intensity graph (§6.4). |

`docs/ARCHITECTURE.md` and `README.md` get sections on the new tab when it is built.

## 10. Tests and acceptance

**Unit (vitest)**

- `kirchhoff`: far-field single slit matches sinc² (peak positions within 1%, first zero at
  sin θ = λ/a); double slit matches cos²·sinc²; edge matches the Fresnel-integral curve.
- `shapes`: each preset builds the shapes its sliders say; projection to open/blocked rows;
  hit-testing for rotated rectangles and circles; editing marks a preset "(edited)".
- `stepper` (CPU, small grid): a plane wave with no obstruction is flat within ±5% after
  settling; edge reflection below 2%; obstruction reflection below 15% of a hard wall's; a
  single slit's settled far-field pattern matches the Kirchhoff prediction within 10% RMS.

**Smoke (`scripts/smoke.mjs`)**

- `#diffraction` opens the tab; the arrow keys reach it from the others.
- The field animates (two frames read back differ); Pause stops it; Step advances it once.
- The default single slit settles and the measured curve's central peak and first minima are
  within 10% of the prediction's.
- Changing the slit width, dragging a shape, and moving the screen each change the graph.
- Strut ↔ Single slit (Babinet) switch works; the Log toggle changes the graph.
- No console errors; a screenshot of the tab is saved.

## 11. Risks and open points

- **Absorbing obstructions** (§3.3) are the hardest part: any lossy region reflects some of
  what hits it. The graded skin should keep this low, but the 15% target may need tuning, or a
  PML-style skin. If it cannot be met, fall back to stating the reflection in the footer.
- **Shapes that cross the screen line**: the screen is clamped to stay right of the rightmost
  obstruction's right edge, and pushed right if a shape is dragged past it.
- **Grid dispersion**: at 8 cells per λ the leapfrog scheme's waves travel about 2% slow at
  angles; fine for patterns, and the tests above use the CPU reference to confirm it.
- **Default preset**: Single slit is assumed as the default; Double slit is the other obvious
  choice.
