# Spec: the Springs tab

The last tab, **Springs**, after **Roman model**. It is a net of bodies seen from above, each joined to
its four neighbours by real springs, the outermost springs fixed to an immovable frame. The bodies
move in the plane of the screen, and you see them move: hit one and a ring of squeezed springs
spreads out, grab one and pull and let go and the net wobbles, push a whole column for a straight
wave, once or continuously. Clamp bodies to build walls and slits, hard or soft (absorbing);
switch the outer edge between absorbing and fixed.

The Diffraction tab takes Huygens' principle (every point on a wave acts as a new source) as given.
This tab shows the mechanism behind it: each body only feels its springs, yet a hit spreads as a
ring, and the bodies in a gap start a ring of their own.

**History.** The first version (M1 of [SPRINGS_TAB_PLAN.md](SPRINGS_TAB_PLAN.md)) simulated one
displacement per body, out of the screen, on the GPU, and showed it only as colour: the bodies
never moved. The owner wanted to see the bodies wobble, as a spring simulation, and chose motion
in the plane of the grid. This spec describes that version. Later the owner asked for clamped
bodies that absorb more of the energy, a smaller push wave and continuous waves: Wall absorption
(§3.4), the 0.15 pulse (§3.5) and continuous waves (§3.5).

## 1. Goals and non-goals

**Goals**

- See the bodies themselves move: every body drawn where it is, every spring drawn between the two
  bodies it joins, displacements of a quarter to a third of a spacing near a hit.
- See a wave arise from local springs: a hit spreads as a ring and leaves the field without
  coming back off the edge.
- See two kinds of wave: squeezing (compression, P) and sideways (shear, S), travelling at
  different speeds unless the springs have zero rest length.
- Clamp bodies to make edges, walls and slits; see a wall reflect (hard) or soak a wave up (soft),
  and a gap send out a new ring.
- Send a steady (continuous) straight wave through a slit and see it settle into a diffraction
  pattern.
- Turn the absorber off (Edges: Fixed) and see every wave come back.

**Non-goals**

- No time-averaged view, no heavy regions, no out-of-plane mode, no setups in the URL, no Article
  embed. (Steady drivers were a non-goal at first; continuous waves are now in, §3.5.)
- No diagonal springs: the frame's pre-tension already gives the net its sideways stiffness.
- No image mode for big grids (the old Lots 512²): the point is visible bodies.

## 2. Layout

The tab follows the Diffraction tab: an intro, a controls card, then the field.

```
┌───────────────────────────── Springs ─────────────────────────────┐
│ Intro: How does a wave move through a medium?  (link: Diffraction)│
├───────────────────────────────────────────────────────────────────┤
│ Bodies ? │ Springs ? (rest length) │ Tool ? (brush) │ Walls ?       │
│ (absorption) │ Preset ? │ Waves ? (Push wave, Shake wave,         │
│ Continuous Off/Push/Shake, Wavelength) │ Edges ? │ Playback (Pause,│
│ Step, Calm, Speed, Colour boost)                                   │
├───────────────────────────────────────────────────────────────────┤
│                ┌───────────────────────────────┐                  │
│                │  square field: bodies, springs│                  │
│                │  Paused            (status)   │                  │
│                │  Click a body to hit it (hint)│                  │
│                └───────────────────────────────┘                  │
│  legend: Moving fast · Squeezed · Stretched · Turned sideways ·   │
│          Clamped (hard wall / soft wall)                          │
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

**Wall absorption** (`SpringNet.absorb`, a in 0..1; the **Walls** slider s, 0–100%, 100% to start,
mapped to a by `absorbFromControl`, below). The
user's clamps are *walls* (`wall`); the frame and the Edges: Fixed ring are not, and stay hard. At
0 a wall is a hard pin and reflects everything (bit-for-bit the old behaviour: tested against
checksums taken from the code before absorption existed). Above 0 the
wall bodies stay pinned, so a wall still blocks every wave (tested: nothing moves behind a 1- or
3-body wall), but its face is lined with damped material, scaled by a = absorption:

- **Matched dashpots** (a viscous boundary, Lysmer & Kuhlemeyer 1969). Each spring from a free body
  to a wall keeps its pull at rest, (1 − L0) along its rest direction, so the net stays in balance,
  but trades the fraction a of the rest of its force for a dashpot on that body: √(k·m) = 1 on the
  motion along the spring, √(k·(1 − L0)) across it, the impedances of the net's compression and
  shear waves: the drag an endless net would put on that body if the wave carried on into it.
- **Half-cell mass.** That body's mass drops to 1 − a/2 (`WALL_MASS_CUT`). On the lattice the
  exact one-way boundary for a body at the end of a chain is a dashpot of cos(k/2)·√(k·m) on a body
  of half mass (it is the last half-cell); with the full mass the dashpot alone sends back about
  k/4 of a wave of wavenumber k (10% of the straight pulse), with half the mass about k²/16.
  Hits keep zero net momentum with the masses (mass-weighted).
- **Through the hidden layer.** Where a wall runs on through the PML to the frame, the PML memory
  on each spring to it is set to the value a wave leaving through the wall would give it,
  ψ = a·ζt·Z·(u_far − u_near) (ζt the layer's damping along the wall, Z the impedance), blended with
  (1 − a) of the ordinary memory. Without it the wave running along the layer's rows reflected off
  the wall's extension and came back into the field's top and bottom rows at 25–40%.
- **Only takes energy out**: the dashpots are in the trapezoidal kick (like the PML's damping);
  in a closed box (Edges: Fixed) with soft walls the energy never rises (sampled every 10 steps
  over 8000, L0 = 0, 0.5, 0.9, absorption 0.3 and 1) and dies away (tested). Moving the slider
  while waves run is not a damping, though: making the walls harder gives their springs back their
  stiffness while the bodies by them are displaced, which can add up to about 10% of the field's
  energy in one jump from soft to hard (measured in a closed box); it doesn't build up.

Options measured before choosing (reflection of a straight σ = 1.5 pulse off a full-height wall,
head-on, largest difference from a net without the wall anywhere in front of it, over the incoming
wave; Many's dt; "clean" = middle rows of a 160-tall field before anything from the ends arrives;
"whole field" = every row of a 64-field, before the wall's springs in the hidden layer were matched,
so those numbers include 20–30% coming back along the field's top and bottom rows):

| absorber | push, L0 0.5 | shake, L0 0.5 | notes |
|---|---|---|---|
| hard pin | 81% (clean), 84% (whole field) | 81% | |
| graded damping skin, 3 bodies (rate 0.5 / 1) | 61% / 49% | 56% / 45% | whole field |
| graded damping skin, 5 or 8 bodies (rate 1) | 28% (5 deep, clean) | 29% | thicker narrows slits |
| matched dashpots, full mass | 9.8% (clean) | 9.8% | k/4, as predicted |
| dashpots + 3-body skin (rate 0.2) | 14% (clean) | 17% | the skin adds its own reflection |
| dashpots + half-cell mass | 1.8% (clean) | 1.9% | k²/16 |
| dashpots + half mass + 2-body skin (0.1) | 4.2% (clean) | 5.5% | |
| wall bodies free and damped (rate 1–2), 1 thick | 29–43%, 60–69% through | 36–50% | a single body can't both block and absorb |
| same, 3 thick with a pinned core | 66–71% | 66–69% | |
| **chosen**: dashpots + half mass + matched layer memory | **2.0%** (whole field) | **2.2%** | |

The chosen design at full absorption, whole field, all rows, every level: Few (σ 1.2) 2.5% push,
2.6% shake (3.5% at L0 0.9); Many (σ 1.5) 2.0–2.2% (2.9% at L0 0.9); Lots (σ 2) 1.2–1.4% (2.1% at
L0 0.9).

**The slider is evened out.** What a wall sends back is far from linear in a: the springs it keeps,
(1 − a) of each, bounce the long waves back, so a = 0.5 still sends back 72% of what a hard wall
does, and most of the change is in the last 10% (measured, push and shake within 0.3%, L0 0.5,
σ 1.5, relative to a hard wall: a 0.2 → 91%, 0.4 → 79%, 0.5 → 72%, 0.6 → 62%, 0.7 → 51%, 0.8 → 37%,
0.9 → 21%, 0.95 → 11%, 0.99 → 4%, 1 → 2.3%; `WALL_REFLECTION`). The slider s is mapped through that
table (`absorbFromControl`) so that what comes back falls evenly, 1 − 0.977·s: at 25%, 50% and 75%
about 75%, 51% and 27% comes back (tested against the net: within 6 points). The line under the
slider gives the figure for the current setting.
Continuous waves meeting a wall head-on (standing-wave ripple in front of it): 4.0% at λ = 8, 1.7%
at 12, 0.9% at 16, 0.4% at 24, push and shake alike. A ring from a hit 12 bodies away comes back at
11% (compression) and 20% (shear) more than 4 bodies in front of the wall (71% and 70% from a hard
wall): first-order dashpots are matched only head-on. A single slit with soft walls passes 82% of
the kinetic energy a hard one does (its edges are soft too); the field in front of a soft wall is
left clean, which is why it is the default: with a continuous wave, a hard wall fills the space in
front of it with a standing wave, and a pulse's echo crosses everything coming after it. No skin is
used: every graded skin tried reflected more than it removed.

Drawn: a wall's pins get a core in the rim colour, mixed in by a, so a soft wall's squares look
hollow in either theme (legend: Clamped (hard wall) at 0%, (part soft wall) below 90%, (soft wall)
from 90%; the chip gets the core too).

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
  of displacement (0.15 of a spacing, width σ; it was 0.3, halved at the owner's request: peak
  displacement 0.300 → 0.150, still clearly visible at the default colour boost) with the velocity
  of a wave running right (u = f(x − ct), v = −c·f′), along x (push, c = 1) or y (shake,
  c = √(1 − L0)), centred 3σ in from the left edge and cut off at 3σ, across every row.
- **Continuous waves** (`SpringNet.setWave`): a steady straight wave of amplitude 0.15 (the
  pulse's), push or shake, at a wavelength λ in bodies (Few 8–16, Many 8–24, Lots 8–48; the slider goes
  to 8, 12 and 12 when the level is chosen, and a phone opening on Few gets 8; at least 8, where the lattice slows a wave by under 3%), launched from the pulses'
  column. A one-way soft source, the lattice form of a total-field/scattered-field boundary: for
  the wave wanted, u_inc(x, t) = A·cos(k(x − s) − φ), the body in column s is pushed by
  K·u_inc(s − 1) and the body to its left by −K·u_inc(s) (K = 1 push, 1 − L0 shake). The waves the
  two forces send left cancel exactly on the lattice (measured: under 0.7% of A left of the source),
  and the wave they send right has amplitude A exactly (measured 0.149–0.150). It only adds
  forces, so returning waves pass through it and out of the left border. φ advances at the
  lattice's own frequency for λ, ω = 2√K·sin(π/λ) (the continuum's c/λ would make the wavelength
  2.6% short at λ = 8), accumulated so a change of rest length or wavelength doesn't jump it; so
  the wavelength stays what the slider says at any rest length (measured 8.00–24.00 against 8–24,
  push and shake, L0 0, 0.5 and 0.9, and after changing L0 while it runs). It spans every row, the
  layer's too; there the force gets ζ2·∫F dt, as the PML's stretched equations require of a source,
  so the front stays straight and its ends leave through the side borders. It ramps on and off as
  ½ − ½cos over 2 periods (`WAVE_RAMP_PERIODS`): no spike (the largest displacement while ramping on
  through a double slit stays under 1.5 A, and nothing grows over 1200 time units). A new kind
  ramps the old wave off while the new one ramps on; a new wavelength retunes it in place. Calm
  switches it off (and stops it at once, with the bodies); a preset, a level change or editing the
  clamps restarts it from nothing instead of sending a pulse; Edges and rest length changes leave it
  running. Under reduced motion nothing starts until asked. In a closed box (Edges: Fixed)
  nothing leaves, so the driven box resonates, most when λ = 2(n + 1)/m fits a box mode (14 on
  Many, 10 on Few). Largest displacement measured (review): Many, empty, push λ 14, L0 0.5: 3.45
  spacings between t 300 and 1000, still 2.9 at t 4000, the bodies crossing over each other;
  Many λ 14 at L0 0: 1.9; Few λ 10: 2.6; Lots λ 16: 1.9; Few's double slit 1.1–2.7 (0.33 with soft
  walls). It stays bounded (detuning and the springs' nonlinearity), never NaN. The help says so,
  and while a continuous wave runs with Edges: Fixed the line under the Waves controls warns that it
  builds up into large, tangled swings and suggests Absorbing. With soft walls and a slit it settles
  into a steady diffraction pattern (time-averaged maps show the double slit's beams).

### 3.6 Playback

Pause/Play (Space on the field), **Step** (about 1/30 s of motion, enabled while paused), **Calm**
(every body stops on its grid point and a continuous wave is switched off; the clamps stay), a Speed slider (×0.25 to ×4, log), and a **Colour boost** slider (×1 to ×30, log, ×4 to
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
- **Walls**: **Wall absorption**, 0–100% in steps of 5 (100% to start; evened out, §3.4: at s about
  1 − s comes back), with a line saying how much of a head-on straight wave bounces back at the
  current setting (hard: everything).
- **Preset**: **Empty**; **Single slit** (a wall at 40% of the width with a gap of 6, 9 or 14
  bodies); **Double slit** (gaps of 4, 6 or 10, 10, 18 or 34 apart). A preset clears the strokes,
  calms the field and sends a push wave in from the left (with a continuous wave on, restarts it
  instead).
- **Waves**: **Push wave** and **Shake wave** send one straight pulse. **Continuous**: **Off**,
  **Push**, **Shake** (toggle buttons, aria-pressed). **Wavelength** slider in bodies (step 1;
  range per level, set to the level's starting value on a level change), with a line saying what is
  running (a polite live region, rewritten only when it changes; with Edges: Fixed it warns about
  the resonance) and, outside the live region, the swing time at the current speed.
- **Edges**: **Absorbing** (the default) or **Fixed**.
- **Keyboard**: arrows move the cursor one body (Shift: an eighth of the field), Enter uses the
  tool there (hit, pluck, or one brush stamp), Space pauses or plays.
- **Help** ("?"): Bodies (what the colours mean, lattice effects below about 6 bodies, the grid and
  border sizes); Springs (rest length, the L0 = 0 case, the two speeds, the diagonals); Tool;
  Walls (hard like concrete vs soft like foam, the matched dampers, how much comes back, only the
  user's clamps absorb); Preset (the preset's note, what a preset does); Waves (push and shake
  pulses, continuous waves, wavelength, the soft source, Calm); Edges (why a still edge reflects,
  the PML, about 1–3% of a wave comes back, Fixed).

## 5. Look

- Every visible body is an anti-aliased disc (radius 0.27 spacing) at its displaced position,
  filled from `--spring-body` to `--spring-fast` (pink) by its speed (full at 0.25 bodies per time
  unit), with a `--spring-rim` rim. Clamped bodies are square pins in `--wave-obstacle`; a wall's
  pins (not the frame's) get a central square in `--spring-rim`, mixed in by the absorption a (in
  the light theme a light core in a dark square, in the dark theme a dark core in a light one: the
  help just says soft walls look hollow).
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
| `src/lattice/net.ts` | `SpringNet`: the net on the CPU (forces, PML, leapfrog), wall absorption, hits, pulses, continuous waves, grab, energy. Used by the page and the tests. |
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
- Wall absorption: at 0 the motion matches checksums taken from the code before absorption existed
  (Absorbing and Fixed edges, L0 0 and 0.5, a hit, two pulses and a grab let go), and a net switched
  from 1 to 0 matches one never given absorption bit for bit; the evened-out control sends back
  1 − s within 6 points at s = 0.25, 0.5, 0.75 (measured on the net); at 100% a
  wall sends back < 3% of push and shake pulses head-on (L0 0, 0.5, 0.9), a hard one > 70%; nothing
  gets through a 1- or 3-body soft wall; a soft single slit passes 75–105% of a hard one's kinetic
  energy; in a closed box with soft walls the energy never rises and falls below 30%; hits by soft
  walls have zero momentum and stay bounded at MAX_DT.
- Continuous waves: wavelength within 2% of the asked 8 and 24 (push and shake, L0 0 and 0.5, the
  middle row and a row by the edge), amplitude within 3% of A, under 2% left of the source; the
  wavelength holds when L0 changes while it runs; through a double slit with soft walls no spike
  ramping on (< 1.5 A), no growth to 1200 time units, a clean ramp off and the field calm (< 2% of
  A) after; a soft wall sends back < 5% at λ 8 and < 2% at 16 (standing-wave ripple); calm()
  restarts it, stopWave() ends it.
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
and 36 bodies; Push wave and Shake wave (each moves the bodies); Wall absorption starting at 100%
(legend: soft wall), Home and End on its slider (0%, hard, and back), 50% says about half comes
back (legend: part soft wall); Continuous: off to start,
Push switches it on (`data-wave`, `data-driving`) and moves the bodies (stepped while paused),
ArrowRight on Wavelength retunes it (13 bodies), Enter on Shake switches kind, Off ramps it down and
the bodies settle, Calm switches it off; with it on, a preset and a level change restart it with
no pulse (`data-hits` unchanged), Few sets the wavelength to 8 (of 8–16) and Many back to 12; the rest length (`data-rest`); Edges: Fixed; Lots and Few
keep the preset, and a hit on Lots moves its bodies; every help button opens with text; `#springs` and `#lattice` open the tab; no
console errors. A second run with `reducedMotion: 'reduce'` checks the tab opens paused, with no
continuous wave, and that a grab while paused still moves the grabbed body. A 400 px wide page opens on Few.

`#spring-stage` carries `data-steps`, `data-grid`, `data-level`, `data-clamped`, `data-hits`,
`data-grabs`, `data-grabbed`, `data-edges`, `data-rest`, `data-absorb` (percent), `data-wave` (off,
push or shake: the continuous wave switched on), `data-wavelength`, `data-driving` (a continuous
wave still driving, ramping down included), `data-max-disp` (largest displacement in
the visible field, spacings) and `data-kinetic` (its kinetic energy).

## 9. Notes

- Lattice effects are real, not bugs: waves shorter than about 6 bodies are slow and trail ripples;
  the rings are not round when L0 > 0 (§3.1).
- A long-held grab deforms the whole net, and an open net (which the absorbing edge imitates)
  relaxes slowly, about as 1/t: after a 2-spacing grab held for 40 time units, about 0.1 spacing
  of dent is left 140 time units after letting go (about 20 s at ×1 on Many). Calm clears it.
- Software WebGL (headless Chromium) draws Lots slowly; the simulation itself is not the
  bottleneck there.
