# Spec: the Springs tab

The last tab, **Springs**, after **Roman model**. It is a field of bodies, each joined to its four
neighbours by springs. Hit a body and a ring spreads out across the field; clamp bodies to build
walls and slits; switch the outer edge between absorbing and fixed.

The Diffraction tab takes Huygens' principle (every point on a wave acts as a new source) as given.
This tab shows the mechanism behind it: each body only feels its neighbours, yet a hit spreads as a
circle, and the bodies in a gap start a ring of their own.

This spec describes the tab as built (milestone M1, the MVP, of
[SPRINGS_TAB_PLAN.md](SPRINGS_TAB_PLAN.md)). Decisions made along the way are noted where they
changed the plan.

## 1. Goals and non-goals

**Goals**

- See a wave arise from a local rule: each body accelerates toward the average height of its
  neighbours.
- Hit any body and watch a clean ring go out and leave the field, with no reflection off the edge.
- Clamp bodies to make edges, walls and slits; see a clamped wall reflect every wave and a gap send
  out a new ring.
- Turn the absorber off (Edges: Fixed) and see every wave come back.
- Show the bodies and springs themselves on a small field, and a smooth wave on a large one.

**Non-goals (v2, see the plan's M2)**

- No steady drivers (point or line oscillators), no time-averaged intensity view.
- No energy or speed colouring: in a travelling wave, kinetic and spring energy are equal and in
  phase, so energy looks like speed (a double ring); it only differs in standing waves.
- No pinning a moving body in place: editing the clamps calms the field.
- No heavy regions (refraction), no tilted height view, no zoom into Lots, no 1024 level, no setups
  in the URL, no Article embed.
- No CPU fallback for the simulation.

## 2. Layout

The tab follows the Diffraction tab: an intro section, a controls card, then the view.

```
┌───────────────────────────── Springs ─────────────────────────────┐
│ Intro: How does a wave move through a medium?  (link: Diffraction)│
├───────────────────────────────────────────────────────────────────┤
│ Controls: Bodies ? │ Tool ? (brush, Unclamp all) │ Preset ? │ Edges ?│
│           Playback (Pause, Step, Calm, Speed)                     │
├───────────────────────────────────────────────────────────────────┤
│                ┌───────────────────────────────┐                  │
│                │  square field (bodies/image)  │                  │
│                │  Paused            (status)   │                  │
│                │  Click a body to hit it (hint)│                  │
│                └───────────────────────────────┘                  │
│                legend: Pushed up · Pushed down · Clamped          │
└───────────────────────────────────────────────────────────────────┘
```

- **Field**: square, as wide as the page allows up to 760 px and 78% of the window's height. With
  Edges: Fixed its border thickens in the clamp colour.
- The keyboard cursor (a focus-coloured square on one body) shows when the field has keyboard focus.

## 3. The simulation

### 3.1 Model

Unit masses on a square grid, each with one transverse displacement u, joined to its 4 neighbours
by tensioned springs: ü = (u_left + u_right + u_up + u_down − 4u), the wave equation with
c = 1 body per time unit (k/m = 1, spacing 1).

- **Scheme**: the staggered leapfrog of the Diffraction tank (`waves/scheme.ts`), which is exactly
  this lattice: p = body velocity at the nodes, sx and sy = stretch of the springs to the right and
  above. Three passes a step on the GPU (WebGL2, float textures, ping-pong framebuffers):
  1. u += dt · p, with p from **before** this step's update. (Using the updated p leaves a
     permanent dent at every hit; the tests check u returns to 0.)
  2. springs: s += dt · (difference of p across the spring);
  3. bodies: p += dt · (net pull of the springs); a clamped body keeps p = 0.
- **Time step** (a Courant number, since c = spacing = 1; stable up to 1/√2): 0.05 on Few, 0.25
  on Many, 0.5 on Lots, so that each level takes about one step a frame or more at ×1. (Plan: C =
  0.5, smaller on Few; Many was lowered too, so its ring doesn't move in half-frame jumps.)
- **Speed**: at ×1, a ring goes from the centre to the edge in about 4 s, i.e. n/8 time units a
  second for n bodies across. At most 24 steps a frame; a gap of more than 1 s (hidden tab) is not
  caught up.

### 3.2 The edge: an immovable frame behind an absorber

A fixed edge reflects all of a wave, upside down. To keep the "immovable outer edge" without the
reflection, the frame (one ring of clamped bodies, u = 0) sits outside a hidden absorbing border:

- a split-field PML 16 bodies deep, σ = 1.2 · (depth/16)³, on both the bodies' velocities and the
  springs (p = px + py, each damped by its own axis). The tests measure under 1e-9 of a ring's
  energy coming back (the plan's acceptance bound is 1e-6).
- A clamp that touches the field's edge is extended through the border to the frame, so a wall
  drawn to the edge (and every preset wall) seals it: no wave sneaks round its end through the
  border. (Not in the plan: without it, a preset's straight wave leaked round both ends of the
  wall.)
- **Edges: Fixed** moves the frame in to the ring just outside the visible field: the waves reflect
  off the edge you see, upside down. Switching does not calm the field, so a ring in flight comes
  back; the bodies of that ring are put at rest at height 0 as they are clamped (see 3.3).
  (The frame stays clamped as well, so with Fixed both rings are held.)

### 3.3 Clamps

A clamped body is a hard reflector (R = −1) and passes nothing on: the bodies behind a one-body
wall feel nothing. Lines are rasterised 8-connected, which leaves no gap a 4-neighbour lattice can
leak through.

- **Brush**: 1, 3 or 7 bodies (a square), in bodies at every grid size, so a 1-body wall is a wall
  at every size.
- **Strokes** are stored normalised (0..1 across the field), so they survive a change of grid size.
- **Editing the clamps calms the field**: every u, p and spring stretch goes to zero; the clamps
  stay.
- **A body clamped while it moves is put at rest at u = 0** (a pin pass after every mask upload:
  p = 0, u = 0, and each of its four springs' stretch moves by the height taken off its end, which
  keeps s = difference of u and is exact in the PML too). This covers the cases that do not calm
  the field: Edges switched to Fixed mid-ring, and a level change (the new grid's mask is uploaded
  before its starting kick and before any step). Without it the body is held at whatever height
  it had, and the field sways for ever around that bump.
- The mask is always uploaded before a kick or a step, so kicks never land on clamped bodies.

### 3.4 Hits and straight waves

- **Hit**: a zero-mean ("Mexican hat") velocity kick, Δp = A · (1 − q − κ) · e^(−q),
  q = r²/2σ², over |x|, |y| ≤ 4σ; κ makes the sum over the nodes exactly zero. σ = 3 bodies on Many
  and Lots, 1.5 on Few. A plain (non-zero-mean) kick leaves a raised dome behind the ring (the real
  2D wake, 27–39% of the ring's peak and slow to fade); the zero-mean kick leaves a clean ring.
  (Plan: σ = 1 on Few; at σ = 1 the hit is mostly lattice ripples, which linger at 5% of the hit
  after the ring has gone. At 1.5 they are 0.3%.)
- **Line source** (presets and **Send a wave**): the 1D zero-mean kick, (1 − x²/σ² − κ)·e^(−x²/2σ²),
  along a whole column near the left edge (at 8% of the width), through the top and bottom
  borders, so the wave is straight. It sends a pulse each way; the one going left leaves through
  the edge.
- **Strength**: fixed per level (`hitAmp`, `lineAmp` in `LEVELS`) so that a ring a quarter of the
  way across, and a straight pulse, come out at about 0.8 and 0.6 of full colour.

### 3.5 Playback

Pause/Play (Space on the field), **Step** (about 1/30 s of motion, enabled while paused), **Calm**
(every body stops; the clamps stay), and a Speed slider (×0.25 to ×4, log). Starts paused under
`prefers-reduced-motion`. A kick only changes the velocities, so while paused a hit or a straight
wave also moves the field on by one Step, to show it (this includes the starting hit under reduced
motion). The loop runs only while the tab is shown, on screen and the document is
visible.

## 4. Controls

### 4.1 Bodies

**Few (32²)**, **Many (128²)**, **Lots (512²)**, the default. A change rebuilds the grid, redraws
the clamps at the new size, and starts something to watch: the preset's straight wave, or (Empty)
a hit in the middle.

**Adaptive fallback**: if frames run below 45 per second for 2 s on the default Lots, it drops to
Many, with a note in the help. Lots chosen by hand (even by clicking it while it is already
selected) stays. As in the Diffraction tab, a display or power mode that caps animation at 30 fps
also drops it to Many.

### 4.2 Tool

**Hit** (the default), **Clamp**, **Unclamp**; **Brush** 1, 3, 7 (disabled with Hit); **Unclamp
all** (also returns to the Empty preset). A line under them counts the clamped bodies.

### 4.3 Presets

- **Empty**: no clamps.
- **Single slit**: a wall at 30% of the width with one gap (7 bodies on Few, 9 on Many, 24 on Lots).
- **Double slit**: two gaps (5, 7 or 16 bodies wide, 12, 26 or 80 apart centre to centre).

A preset clears the strokes, calms the field and sends a straight wave in from the left. Clamping
on top of a preset keeps it lit, with a note ("Single slit, with your clamps."). A 1-body pinhole is
not offered: it passes under 1% of the amplitude, invisible at a fixed scale.

### 4.4 Edges

**Absorbing** (the default) or **Fixed** (§3.2).

### 4.5 Keyboard

The field is focusable. Arrow keys move the cursor one body (Shift: an eighth of the field), Enter
uses the current tool at the cursor (hit, or one brush stamp of clamp or unclamp), Space pauses or
plays. A click moves the cursor to the clicked body.

### 4.6 Help text (the "?" buttons)

- **Bodies**: how Few draws bodies and springs and the others an image; that waves shorter than
  about 10 bodies travel slower and turn squarish (the lattice showing through); the grid size, the
  hidden border, and whether it was lowered automatically.
- **Tool**: what a hit is (and why it leaves the field flat), the clamp brush, that a clamped wall
  reflects waves upside down, that editing clamps calms the field, and the keyboard.
- **Preset**: the current preset's note (Huygens' principle at the gap; two overlapping rings) and
  Send a wave.
- **Edges**: why a still edge reflects, how the absorbing border works (well under 0.1% of a
  ring's height comes back), and what Fixed does.

## 5. Look

- **Colour**: displacement u only, the page's orange (up) / blue (down) pair, zero the background,
  linear, full colour at u = 1 (`DISPLAY_SCALE`), fixed: no auto-gain, so rings fade as they spread
  and a fresh hit saturates. Clamped bodies in `--wave-obstacle`.
- **Few**: every body an anti-aliased disc (instanced quads) with a rim (`--spring-rim`), filled by
  u; clamped bodies square pins; every spring a bar (instanced quads, about 2 px) from
  `--spring-rest` to `--spring-taut` as its stretch grows (full at 0.5). Springs to the bodies just
  outside the field are drawn to the edge.
- **Many, Lots**: the field as an image: one fragment pass, bilinear between bodies, clamps filled.
- Both themes; colours re-read on a theme change.

## 6. Performance and devices

- Requires **WebGL2** with `EXT_color_buffer_float`; without it the tab shows a message in place of
  the field and its buttons and Speed slider are disabled; the rest of the page works.
- The WebGL2 context and its textures are created the first time the tab is opened, not at page
  load.
- **Context loss** (a backgrounded phone, a GPU reset): the loop stops and the message says the
  graphics were reset; on `webglcontextrestored` the lattice is rebuilt, the mask re-uploaded and
  the starting wave sent again.
- Simulation and drawing share one WebGL2 context, with no readback. State: RGBA32F (px, py, sx,
  sy) ping-pong, R32F u ping-pong, R8 mask.
- Steps a frame at ×1 / ×4: Few 1.3 / 5.3, Many 1.1 / 4.3, Lots 2.1 / 8.5 (Lots: 546² nodes, so
  about 2.5M node-steps a frame at ×4, a quarter of what the Diffraction tab does).
- No real-GPU numbers yet (plan §7): measure Lots on a laptop and a phone before changing the
  defaults.

## 7. Integration with the page

- **Tab**: `tab-springs` / `panel-springs`, last in the tab list (so the smoke test's ArrowRight
  order is unchanged); URL hash `#springs` (`#lattice` also opens it), set with
  `history.replaceState` inside try/catch like every tab.
- **Document title**: "Springs: how a wave moves through a medium".
- **Intro**: the rule (each body is pulled toward its neighbours' average), that it is the wave
  equation, clamps, and the link to the Diffraction tab (Huygens). The Diffraction tab's intro
  links back ("the Springs tab shows why").
- **Footer**: the model, sizes, border and colour scale.
- `<meta name="claude:search">` counts seven tabs and describes this one.
- The shared sensor and 3D/chart views are hidden on this tab and their PSF pipeline does nothing.
- No network requests, no remote assets; shaders are inline strings.

### Modules

| Module | Contents |
|---|---|
| `src/lattice/scheme.ts` | Constants, levels, PML profile, the zero-mean kicks. |
| `src/lattice/stepper.ts` | The CPU twin of the scheme, for tests. |
| `src/lattice/latticeGpu.ts` | The WebGL2 lattice: textures, passes, kicks, both draws. GL helpers copied from `waves/gpuSim.ts`. |
| `src/lattice/clamps.ts` | Presets, strokes, 8-connected lines, the brush, rasterising. |
| `src/lattice/latticeView.ts` | The focusable layer over the field: pointer and keyboard input, the cursor. |
| `src/app/springsTab.ts` | State, controls, the grid's mask, loop and wiring. |

(Plan names: `latticeTab.ts` and `LATTICE_TAB_SPEC.md`; renamed for the tab's name. `clamps.ts` was
split out of `latticeView.ts` so the rasterising is unit-tested without a DOM.)

## 8. Tests and acceptance

**Unit (`tests/lattice.test.ts`, vitest, CPU twin)**

- The hit and line kicks sum to zero on the nodes.
- The leapfrog's exact discrete energy (½Σ(pⁿ)² + ½Σs^(n−½)·s^(n+½)) in a closed fixed-edge box with
  clamps inside drifts < 1e-4 over 10k steps (measured about 5e-15).
- A ring's energy-weighted radius moves at 1 ± 0.03 bodies per time unit along the axis and the
  diagonal, the two within 2% (σ = 4: 0.990 and 1.002).
- The PML's reflected energy, against a reference field too big to reflect in time, is < 1e-6 for
  σ = 2, 3 and 4 (measured 4e-11 to 6e-10).
- A clamped wall reflects a straight pulse with R = −1 ± 0.02 (against the free pulse over the same
  distance) and passes < 1e-6.
- After a hit on each level, u returns to 0 within 1e-2 of its peak (the dent bug).
- A random field with random clamps stays bounded for 20k steps.
- A million steps with the PML stay bounded, the energy decaying below 1e-6 of the hit's (no late
  creep).
- Clamps: an 8-connected diagonal line seals a 4-neighbour flood fill; strokes keep their shape
  across 32, 128 and 512 with the brush in bodies; the slit presets have the stated gaps.

**Smoke (`scripts/smoke.mjs`)**

ArrowRight from the Roman tab opens it and sets `#springs`; its own view replaces the sensor; Many
gives 128 × 128; the steps advance; Pause stops them and Step advances them; a click hits (and the
picture changes); Enter on the field hits; Space pauses and plays; a clamp stroke raises
`data-clamped`; Unclamp all clears it; Single slit and Double slit clamp 119 and 114 bodies; Edges:
Fixed; Few keeps the preset on 32 × 32; every help button opens with text; `#springs` and `#lattice`
open the tab; no console errors; a screenshot is saved.

## 9. Notes

- Lattice effects are real, not bugs: waves shorter than about 10 bodies are slow and the ring turns
  squarish (most visible on Few), and a zero-mean hit still leaves a faint, quickly fading ripple
  behind the ring. The Bodies help says so.
- **Software WebGL** (headless Chromium) is slow on Lots, so the fallback usually drops it to Many
  there; the smoke test picks Many itself.
