# Spec: the Springs tab

The last tab, **Springs**, after **Roman model**. It is a net of bodies seen from above, each joined to
its four neighbours by real springs, the outermost springs fixed to an immovable frame. The bodies
move in the plane of the screen, and you see them move: hit one and a ring of squeezed springs
spreads out, grab one and pull and let go and the net wobbles, push a whole column for a straight
wave. Clamp bodies to build walls and slits; switch the outer edge between absorbing and fixed.

The Diffraction tab takes Huygens' principle (every point on a wave acts as a new source) as given.
This tab shows the mechanism behind it: each body only feels its springs, yet a hit spreads as a
ring, and the bodies in a gap start a ring of their own.

**History.** The first version (M1 of [SPRINGS_TAB_PLAN.md](SPRINGS_TAB_PLAN.md)) simulated one
displacement per body, out of the screen, on the GPU, and showed it only as colour: the bodies
never moved. The owner wanted to see the bodies wobble, as a spring simulation, and chose motion
in the plane of the grid. This spec describes that version.

## 1. Goals and non-goals

**Goals**

- See the bodies themselves move: every body drawn where it is, every spring drawn between the two
  bodies it joins, displacements of a quarter to a third of a spacing near a hit.
- See a wave arise from local springs: a hit spreads as a ring and leaves the field without
  coming back off the edge.
- See two kinds of wave: squeezing (compression, P) and sideways (shear, S), travelling at
  different speeds unless the springs have zero rest length.
- Clamp bodies to make edges, walls and slits; see a wall reflect and a gap send out a new ring.
- Turn the absorber off (Edges: Fixed) and see every wave come back.

**Non-goals**

- No steady drivers, no time-averaged view, no heavy regions, no out-of-plane mode, no setups in the
  URL, no Article embed.
- No diagonal springs: the frame's pre-tension already gives the net its sideways stiffness.
- No image mode for big grids (the old Lots 512²): the point is visible bodies.

## 2. Layout

The tab follows the Diffraction tab: an intro, a controls card, then the field.

```
┌───────────────────────────── Springs ─────────────────────────────┐
│ Intro: How does a wave move through a medium?  (link: Diffraction)│
├───────────────────────────────────────────────────────────────────┤
│ Bodies ? │ Springs ? (rest length) │ Tool ? (brush) │ Preset ? (Push│
│ wave, Shake wave) │ Edges ? │ Playback (Pause, Step, Calm, Speed)  │
├───────────────────────────────────────────────────────────────────┤
│                ┌───────────────────────────────┐                  │
│                │  square field: bodies, springs│                  │
│                │  Paused            (status)   │                  │
│                │  Click a body to hit it (hint)│                  │
│                └───────────────────────────────┘                  │
│  legend: Moving fast · Squeezed · Stretched · Turned sideways ·   │
│          Clamped                                                  │
└───────────────────────────────────────────────────────────────────┘
```

- **Field**: square, as wide as the page allows up to 760 px and 78% of the window's height. With
  Edges: Fixed its border thickens in the clamp colour.
- The keyboard cursor (a focus-coloured square on one body) shows when the field has keyboard focus.

## 3. The simulation

### 3.1 Model

Unit masses on a square grid (spacing a = 1), each with a 2D position (resting on its grid point)
and a 2D velocity, joined to its 4 neighbours by springs of stiffness k = 1 and rest length L0
(0 ≤ L0 ≤ 0.9, the **Springs** control, default 0.5). The frame holds every spring at length 1, so
the net is pre-tensioned with tension 1 − L0, and at rest every body is in balance. The force of a
spring from body i to body j, d = x_j − x_i, is the exact one, k·(|d| − L0)·d/|d|.

- **L0 = 0**: the force is k·d, linear, so ẍ_i = k·Σ(x_j − x_i): each body accelerates toward the
  average position of its neighbours, and x and y both obey the wave equation with one speed,
  c = a·√(k/m) = 1 body per time unit (the owner's original description).
- **L0 > 0**: for small motions a spring resists stretching along its length with stiffness k and
  sideways motion of one end with its tension over its length, k·(1 − L0/a). So compression waves
  travel at c_P = 1 and shear waves at c_S = √(1 − L0) (0.71 at the default, 0.32 at 0.9), along
  the grid's rows and columns.
- **Anisotropy** (worth knowing): with only nearest-neighbour springs, the small-motion equations
  split into one for x and one for y, each a wave equation with speed 1 along its own axis and
  √(1 − L0) across it. So a hit's ring is a pair of crossed ellipses (squarish with L0 > 0), and
  along the diagonals the two kinds of wave travel at the same speed, √((2 − L0)/2). At L0 = 0 the
  net is isotropic (to lattice dispersion). Diagonal springs would change this; the brief said not
  to add them.
- **Extreme squeezing**: below half its rest length, a spring's sideways stiffness (tension/length)
  would run off to −∞ and blow up any time step, so the factor (1 − L0/|d|) is held at its value
  there (−1). Only reached by abuse (a grab pushed into a neighbour).

### 3.2 Integration

On the CPU in TypeScript (`src/lattice/net.ts`, Float64Array), the page and the tests running the
same code. Leapfrog: velocities live half a step behind positions; each step kicks the velocities
with the forces at the current positions, then drifts the positions. In the visible field that is
velocity Verlet: symplectic, energy within a small bounded wobble for ever (tests: drift < 2e-3
over 8000 steps). `energy()` brings the velocities level with the positions.

- **Stability**: the stiffest linear mode has ω² = 8, so leapfrog needs dt < 1/√2 (`STABLE_DT`;
  the tests find it blows up at 1.03× and holds at 0.97×). `MAX_DT` = 0.35 keeps a factor 2; the
  tests check four strong hits stay bounded at MAX_DT for L0 = 0, 0.5 and 0.9.
- **Levels** use much smaller steps, for smooth motion (one or two steps a frame at ×1): Few
  0.025, Many 0.05, Lots 0.15.
- **Speed**: at ×1 a compression ring goes from the centre to the edge in about 4 s, i.e. n/8 time
  units a second; at most 12 steps a frame, and a frame stops stepping once 7 ms have gone on it
  (`STEP_BUDGET_MS`: on a slow device the motion runs slower rather than the frame rate
  collapsing); a gap of more than 1 s (hidden tab) is not caught up.
- **Step cost** (measured in Node 22, one core): Few (74² bodies with the border) 0.29 ms, Many
  (98²) 0.47 ms, Lots (146²) 0.9 ms per step. In Chromium it is about twice that (about 0.9 ms on
  Many and 1.4 ms on Lots, including packing for the draw). In Node, at ×1 that is 0.6, 0.9 and
  1.2 ms a frame; at ×4 2.4, 3.7 and 4.8 ms. Most of it is the springs (a square root and a divide
  each) and the PML memory (half the bodies are in the layer even on Lots).

### 3.3 The edge: an immovable frame behind a PML

A still edge reflects. To keep the immovable frame without the reflection, a hidden layer of
bodies 24 deep (`BORDER`) surrounds the visible field, and the frame is its outermost ring.

- **A perfectly matched layer.** A plain graded damping (a dashpot to the ground, tried first)
  sent back 5–15% of a ring: most of a ring's slow, long-wavelength part reflects off damping
  alone. The net's small-motion equations split into two orthotropic wave equations (x and y), so
  the layer uses the second-order PML of Grote & Sim (2010) for each:
  ü = F − (ζ1 + ζ2)·u̇ − ζ1ζ2·u + ∇·ψ, ψ̇_x = −ζ1·ψ_x + K_x·(ζ2 − ζ1)·∂u/∂x (and the same
  for y), K the small-motion stiffness of that spring for that component (1 along it, 1 − L0
  across). ζ grows as 0.8·(depth/24)² (`DAMP_MAX`, `DAMP_POWER`).
- **Linear springs in the layer.** Springs with an end in the layer are linearised about the rest
  state (pre-tension plus k along, tension across), so the PML there is exact; the visible field's
  springs are the real ones. The mismatch is second order in the amplitude.
- **Trapezoidal damping and memory.** The first version (exponential factors, explicit memory) grew
  slowly at every time step (the zero-damping ±iω modes of the layer leaked outward); a
  von Neumann check on the local equations found it, and the trapezoidal form has spectral radius
  1 for every dt up to 0.5 and every ζ. Measured: stable at dt up to 0.65 over 3000 time units.
- **No frequency shift** (`PML_ALPHA` = 0). An earlier version let the memory also decay at
  α = 0.01, so that a long-held grab's leftover dent would go faster. That made the layer stop
  behaving like open space at low frequency: it sent back 5% (held 5 time units) to 16% (held 40)
  of a released grab, and 2–6% of a straight pulse along the field's top and bottom rows. With
  α = 0 the dent left by a long-held grab settles slowly, about as 1/t (still 0.1 spacing 140 time
  units after letting go of a 2-spacing grab held for 40), exactly as it does in an open net.
- **Measured reflection** (largest difference from a reference net too big to reflect in time,
  anywhere in the field, over the largest displacement the incoming wave has at the field's edge):

  | wave | L0 = 0.5 | L0 = 0 | L0 = 0.9 |
  |---|---|---|---|
  | P ring, Few's hit (24², σ 1.2, dt 0.025) | 0.78% | 0.01% | 1.58% |
  | P ring, Many's hit (48², σ 1.5, dt 0.05) | 0.80% | 0.00% | 1.61% |
  | P ring, Lots' hit (96², σ 2, dt 0.15) | 0.76% | | |
  | grab released, Many (2 spacings, held 5 / 40) | 0.62% / 0.39% | | 1.98% / 1.87% |
  | S ring (twist hit, tests only; 40², amplitude 0.01 / 0.5) | 0.03% / 1.84% | | |
  | push wave (amplitude 0.3) | 0.04% | 0.21% | |
  | shake wave (amplitude 0.01 / 0.3) | 0.30% / 2.6% | | |

  Pulses are compared over the whole field, top and bottom rows included. The full-size shake
  wave is the worst case: at that size the field's real springs shake a little along as well as
  across, and the layer's linear ones do not. The tests hold rings, released grabs, push waves
  and a small shake wave under 2%, and a full-size shake wave under 3%.
- **Straight pulses through the layer**: a pulse spans every row, so the rows in the layers above
  and below the field also start with it, and their PML memory is set to what that travelling wave
  has there (ψ = −c·ζ2·u on the springs along x). Without it the ends of the pulse started ripples
  that came back into the field (30–60%).
- A clamp that touches the field's edge runs on through the layer to the frame, so a wall drawn to
  the edge seals it (tested: nothing moves behind it).
- **Edges: Fixed** clamps every body outside the visible field: waves reflect off the edge you
  see. The layer is put at rest and the PML switched off and its memory cleared, so hits and
  pulses can't reach it and the box inside conserves energy as a closed box should (tested, with
  hits at the edge and push and shake waves: nothing outside the field moves). Switching does not
  calm the field; bodies of the ring are put at rest on their grid points as they are clamped.
  Switching back to Absorbing starts the layer at rest with no memory (tested).

### 3.4 Clamps

A clamped body never moves (tested exactly). Lines are rasterised 8-connected, which leaves no gap
a spring can cross. Brush 1, 3 or 7 bodies; strokes stored normalised so they survive a change of
grid size. Editing the clamps calms the field. A body clamped while it moves is put at rest on its
grid point.

### 3.5 Hits, grabs and straight waves

- **Hit**: an outward velocity kick, v = A·√e·(r/σ)·e^(−r²/2σ²)·r̂, over |x|, |y| ≤ 4σ, peak speed A
  at r = σ: it shoves the bodies around the hit outward, a compression ring. Kicks that would land
  on clamped bodies are skipped, and what is left over of the momentum is taken back from the
  kicked bodies in proportion to e^(−r²/2σ²): the net momentum is exactly zero (tested, next to a
  wall and in a corner; with Edges: Fixed also over the visible field alone). σ = 1.2, 1.5, 2 bodies
  and A = 0.47, 0.5, 0.45 on Few, Many, Lots: peak displacements about 0.4, 0.5 and 0.6 of a
  spacing near the hit (tested 0.35–0.65), larger where the bodies are closer on screen, so the
  ring of moving bodies still shows a second later (about 0.3 spacing on Many and Lots). A sideways (twist) kick, a pure shear
  ring, exists for the tests.
- **Grab**: press on a body and drag: it follows the pointer (time constant 0.4 time units, so a
  jump of the pointer is not a shock), at most 3 spacings from its grid point; its neighbours feel
  it through the springs. The pointer may go past the field's edge, so a body by the edge can be
  pulled outward too. Let go and it keeps its velocity (at most 0.6) and wobbles back. While
  paused, the grabbed body is put straight on the pointer (its neighbours wait for Play). Enter with Grab plucks the body under the cursor (moved
  (0.8, 0.4) at once and let go).
- **Push wave / Shake wave** (and every preset's starting wave): a straight pulse, a Gaussian bump
  of displacement (0.3 of a spacing, width σ) with the velocity of a wave running right
  (u = f(x − ct), v = −c·f′), along x (push, c = 1) or y (shake, c = √(1 − L0)), centred 3σ in from
  the left edge and cut off at 3σ, across every row.

### 3.6 Playback

Pause/Play (Space on the field), **Step** (about 1/30 s of motion, enabled while paused), **Calm**
(every body stops on its grid point; the clamps stay), a Speed slider (×0.25 to ×4, log), and a **Colour boost** slider (×1 to ×30, log, ×4 to
start; §5).
Starts paused under `prefers-reduced-motion`. A hit only changes velocities, so while paused a hit
or a wave also moves the field on by one Step, to show it. The loop runs only while the tab is
shown, on screen and the document is visible.

## 4. Controls

- **Bodies**: **Few (24²)**, **Many (48²)** (the default), **Lots (96²)**: bodies about 32, 16 and
  8 px apart on a 760 px field. A field narrower than 600 px (a phone) opens on Few instead, so the
  bodies are far enough apart to see them move. A change builds a new net, redraws the clamps at the new size and
  starts something to watch: the preset's straight wave, or (Empty) a hit in the middle.
- **Springs**: Rest length, 0 to 0.9 of the spacing (default 0.5), with a line giving the sideways
  wave speed. Changing it keeps the field moving (the net stays in balance at rest for any L0). A
  single change is harmless (tested); dragging it back and forth quickly and repeatedly pumps
  energy into a moving net (parametric driving: toggling 0 ↔ 0.9 every 100 steps grows a hit's
  0.4 spacing to several spacings over about 2,500 steps), which is physics, not a bug; Calm
  resets it.
- **Tool**: **Hit** (the default), **Grab**, **Clamp**, **Unclamp**; **Brush** 1, 3, 7 (enabled
  with Clamp and Unclamp); **Unclamp all** (also returns to the Empty preset). A line counts the
  clamped bodies.
- **Preset**: **Empty**; **Single slit** (a wall at 40% of the width with a gap of 6, 9 or 14
  bodies); **Double slit** (gaps of 4, 6 or 10, 10, 18 or 34 apart). A preset clears the strokes,
  calms the field and sends a push wave in from the left. **Push wave** and **Shake wave** send
  another.
- **Edges**: **Absorbing** (the default) or **Fixed**.
- **Keyboard**: arrows move the cursor one body (Shift: an eighth of the field), Enter uses the
  tool there (hit, pluck, or one brush stamp), Space pauses or plays.
- **Help** ("?"): Bodies (what the colours mean, lattice effects below about 6 bodies, the grid and
  border sizes); Springs (rest length, the L0 = 0 case, the two speeds, the diagonals); Tool;
  Preset (the preset's note, the push and shake waves); Edges (why a still edge reflects, the PML,
  about 1–3% of a wave comes back, Fixed).

## 5. Look

- Every visible body is an anti-aliased disc (radius 0.27 spacing) at its displaced position,
  filled from `--spring-body` to `--spring-fast` (pink) by its speed (full at 0.25 bodies per time
  unit), with a `--spring-rim` rim. Clamped bodies are square pins in `--wave-obstacle`.
- Every spring is a bar between the displaced positions of its two bodies (a tenth of a spacing,
  at least 2 device pixels and at most a sixth of a spacing), from `--spring-rest` toward
  `--spring-taut` (dark in the light theme, near-white in the dark one) as it turns away
  from its rest direction (full at 0.2 rad: how a shear wave shows, since sideways motion barely
  changes a spring's length), then toward `--wave-crest` (orange) when squeezed shorter than the
  spacing or `--wave-trough` (blue) when stretched longer (full at 0.08 spacing). Springs to the
  bodies just outside the field are drawn too.
- The full-colour values above are for a Colour boost of ×1; the boost divides them (×4 to start,
  up to ×30). Each colour then follows the square root of its fraction of full scale, so a
  motion a quarter of full scale still gets half the colour: faint, spread-out rings stay
  visible, and a fresh hit saturates. The scales do not adapt to the field on their own.
- Both themes; colours re-read on a theme change.

## 6. Performance and devices

- The net is stepped on the CPU (§3.2 for the cost); drawing is WebGL2: each frame the visible
  bodies and the ring around them are packed into one small RGBA32F texture (x, y, speed,
  clamped), read by two instanced draws (springs, then discs). Canvas2D was not used: a 96² net is
  9,216 discs and 18,624 springs a frame, tens of thousands of path operations, against one upload
  and two draw calls. No float render targets are needed, only float textures.
- Without WebGL2 the tab shows a message in place of the field and its controls are disabled.
- The WebGL2 context is created the first time the tab is opened. On context loss the drawing
  stops (the message says so) and comes back on `webglcontextrestored`; the net itself is kept.

## 7. Integration with the page

- **Tab**: `tab-springs` / `panel-springs`, last in the tab list; URL hash `#springs` (`#lattice`
  also opens it), set with `history.replaceState` inside try/catch like every tab.
- **Document title**: "Springs: how a wave moves through a medium".
- **Intro**: the net and its frame, squeezing and sideways pulls, a ring though no rule mentions
  rings, grabbing, the rest length and two wave speeds, clamps, and the link to the Diffraction tab
  (Huygens). The Diffraction tab's intro links back.
- **Footer**: the force law, integrator, sizes, border and colour scales.
- `<meta name="claude:search">` describes this tab.
- No network requests, no remote assets; shaders are inline strings.

### Modules

| Module | Contents |
|---|---|
| `src/lattice/scheme.ts` | The physics in a comment; time steps, border and PML constants, grab limits, rest length range, levels, `gridSize`, `dampRate`, `borderDepth`, `shearRatio`. |
| `src/lattice/net.ts` | `SpringNet`: the net on the CPU (forces, PML, leapfrog), hits, pulses, grab, energy. Used by the page and the tests. |
| `src/lattice/latticeDraw.ts` | `NetDraw`: the WebGL2 drawing (packing, instanced springs and discs), colour scales. |
| `src/lattice/clamps.ts` | Presets, strokes, 8-connected lines, the brush, rasterising, the grid's mask. |
| `src/lattice/latticeView.ts` | The focusable layer over the field: pointer (hit, grab, strokes) and keyboard input, the cursor. |
| `src/app/springsTab.ts` | State, controls, loop and wiring. |

## 8. Tests and acceptance

**Unit (`tests/lattice.test.ts`, vitest)**

- Every level's dt ≤ MAX_DT ≤ STABLE_DT/2; the linear net holds at 0.97·STABLE_DT and blows up at
  1.03×; four strong hits stay bounded at MAX_DT for L0 = 0, 0.5, 0.9.
- At rest the net does not move, for any rest length.
- Energy in a closed box (Edges: Fixed) drifts < 2e-3 over 8000 steps, L0 = 0 and 0.5.
- L0 = 0: a ring's front (the time of peak speed at two distances) moves at 1 ± 3% along the axis
  and the diagonal alike.
- L0 = 0.5: push and shake pulses: c_P = 1 ± 3%, c_S/c_P = √0.5 within 5%.
- Each level's hit moves the bodies near it 0.35–0.65 of a spacing.
- Hits have zero net momentum (< 1e-12), next to clamps and in a corner too, with both edge
  settings; with Edges: Fixed also over the visible field alone.
- The absorbing border sends back < 2% of P and S rings (L0 = 0.5 and 0, small and Many's
  amplitude), < 2% of a released grab (L0 = 0.5 held 5 and 40, L0 = 0), < 2% of push waves and
  small shake waves, < 3% of a full-size shake wave; pulses are compared over the whole field.
- Edges: Fixed reflects (energy kept within 1%), and a body clamped mid-ring is at rest; hits at
  the edge and push and shake waves leave every body outside the field still and keep their
  energy (drift < 2e-3); switching back to Absorbing leaves no memory in the border.
- One change of the rest length on a moving net stays bounded.
- Clamped bodies never move; a wall drawn to the edge lets nothing round its ends.
- A grabbed body sits at GRAB_MAX when pulled further; after letting go the net stays bounded and
  its motion leaves (L0 = 0, 0.5, 0.9).
- 40k steps of hits, pulses and a grab stay bounded and calm down (L0 = 0, 0.9).
- Clamps: the grid mask (frame, Fixed clamping all outside the field, edge clamps run to the frame) and the net agree; an
  8-connected line seals a 4-neighbour flood fill; strokes keep their shape across grid sizes; the
  slit presets have the stated gaps and stay clear of the pulse source.

**Smoke (`scripts/smoke.mjs`)**

ArrowRight from the Roman tab opens it and sets `#springs`; Many (48 × 48) is the default; the
steps advance and the starting hit moves the bodies (`data-max-disp`); Pause, Step; Calm puts every
body back (`data-max-disp` 0); a hit while paused moves the bodies and the picture; leaving the
tab freezes it and coming back resumes; a click hits and moves the bodies; Enter hits; Space pauses
and plays; Grab holds a body (`data-grabbed`), which follows the pointer (`data-max-disp` > 1), and
lets go; Enter with Grab plucks a body (`data-max-disp` rises); a clamp stroke raises `data-clamped`; Unclamp all; Single slit and Double slit clamp 39
and 36 bodies; Push wave and Shake wave (each moves the bodies); the rest length (`data-rest`); Edges: Fixed; Lots and Few
keep the preset, and a hit on Lots moves its bodies; every help button opens with text; `#springs` and `#lattice` open the tab; no
console errors. A second run with `reducedMotion: 'reduce'` checks the tab opens paused and that a
grab while paused still moves the grabbed body. A 400 px wide page opens on Few.

`#spring-stage` carries `data-steps`, `data-grid`, `data-level`, `data-clamped`, `data-hits`,
`data-grabs`, `data-grabbed`, `data-edges`, `data-rest`, `data-max-disp` (largest displacement in
the visible field, spacings) and `data-kinetic` (its kinetic energy).

## 9. Notes

- Lattice effects are real, not bugs: waves shorter than about 6 bodies are slow and trail ripples;
  the rings are not round when L0 > 0 (§3.1).
- A long-held grab deforms the whole net, and an open net (which the absorbing edge imitates)
  relaxes slowly, about as 1/t: after a 2-spacing grab held for 40 time units, about 0.1 spacing
  of dent is left 140 time units after letting go (about 20 s at ×1 on Many). Calm clears it.
- Software WebGL (headless Chromium) draws Lots slowly; the simulation itself is not the
  bottleneck there.
