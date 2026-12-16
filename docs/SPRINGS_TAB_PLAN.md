# Plan: "Springs" tab (mass-spring lattice)

> **Change of direction (after M1).** The owner looked at the M1 tab, where each body held one
> displacement out of the screen and showed it only as colour, and said it was not what they
> wanted: they wanted to see the bodies wobble, as a spring simulation. Asked how, they chose motion
> **in the plane of the grid** (seen from above, like their sketch), with real springs. The tab now
> simulates 2D positions with the exact spring force on the CPU and draws every body and spring
> where it is; see [SPRINGS_TAB_SPEC.md](SPRINGS_TAB_SPEC.md). The rest of this plan is kept as
> written, for the record: its GPU scalar lattice, levels and image mode no longer describe the tab.

## 1. Short answer

- **Feasible with good performance:** yes, on WebGL2. Each step is the same kind of work as the existing Diffraction tank. That tank already runs about 0.5M nodes at 3–13 steps per frame (its actual rate, not the 24-step cap). A real-GPU measurement is still missing: every WebGL number below comes from SwiftShader (software rendering). The CPU is fine up to 256² but not beyond.
- **Effort:**
  - MVP: about 1.3–1.8k lines, roughly 2–3 focused sessions.
  - Everything in the extensions list: 2–3× that.
  - For scale, the Diffraction tab is about 2.8k lines.
- **Helpful:** yes, if it is framed as *the mechanism behind* the Diffraction tab. That tab states Huygens' principle as a given (every point on a wave acts as a new source). This one derives it: each bead only feels its 4 neighbours, yet a hit spreads as a circle, and clamped beads make walls and slits.
- **Caveat:** underneath, this is the same PDE, grid, absorber and playback as Diffraction (about 60–70% shared machinery). It is only worth building if it shows what Diffraction can't:
  - bodies and springs;
  - pulses;
  - reflecting clamped edges;
  - the absorber as a lesson.
  
  The cheaper alternative is a "pulse" mode plus reflecting shapes inside Diffraction. That loses the spring framing you asked for.

## 2. The model

**Equation.** Unit masses, each holding one transverse displacement u, joined to 4 neighbours by tensioned springs:

  m·ü = k·(u_left + u_right + u_up + u_down − 4u) = 4k·(ū − u)

So each body accelerates toward its neighbours' average, as you described. In the continuum limit this is ü = c²∇²u with c = a·√(k/m). Use a = 1 node and c = 1 node per time unit; k/m only rescales time.

**Integrator.** The repo's staggered leapfrog (Yee scheme, `src/waves/scheme.ts`, `gpuSim.ts`) is already this lattice:
- p = body velocity u̇, at the nodes;
- (vx, vy) = −spring stretch, on the springs.

Eliminating v gives exactly u⁺ = 2u − u⁻ + C²(Σu_n − 4u).

**Time step.** Stability needs a Courant number C = c·dt ≤ 1/√2. I measured it: 0.707 is stable, 0.7072 blows up. Use C = 0.5, as the repo does.

**Displacement.** u is integrated alongside as u += dt·p_old. It must use p *before* the update. Using the updated p leaves a permanent −0.5·A dent at every hit; this was measured, and 50 hits stacked to |u| = 25.

**Dispersion (nodes per wavelength).** Group speed along the axis, C = 0.5:

| λ (nodes) | 3 | 4 | 6 | 8 | 10 | 16 |
|---|---|---|---|---|---|---|
| speed (c = 1) | 0.56 | 0.76 | 0.89 | 0.94 | 0.96 | 0.99 |

- λ ≥ 10–12 nodes looks round and smooth.
- 6–8 nodes gives a squarish front with trailing ripples.
- ≤ 4 nodes is lattice junk; a checkerboard pattern doesn't move at all.
- Every feature (hit width, slit width, source wavelength) is designed for λ ≥ 12.

**"Immovable outer edge" and "no reflections".** These conflict: a fixed edge reflects 100% of the energy, phase-flipped (measured 1.03–1.04). Both are met like this:
- The immovable frame (u = 0, a true fixed edge) is real, but it sits outside a hidden 16-node absorbing border, a PML ("perfectly matched layer").
- Reflected energy with the PML: about 2–3e-8, i.e. about 0.02% amplitude, for hit widths 2–4. That is invisible.
- The repo's PML code is reused with this tab's own constants (W = 16, σmax = 1.2, cubic).
- A simpler velocity sponge was measured too. It reflects 100–1000× more (1.4–3.6% amplitude at W = 32) and needs 2–4× the width. Rejected.
- An **Edges: Absorbing / Fixed** toggle turns the conflict into a lesson: switch the absorber off and every wave comes back.

## 3. Performance

**Measured, CPU (single thread, ms per step).** Node and in-browser timings agree within 10%:

| Nodes | 128² | 256² | 512² | 1024² |
|---|---|---|---|---|
| Step (3-level kernel) | 0.07 | 0.25–0.30 | 1.2–1.3 | 4.6–5.2 |
| Canvas2D draw as a pixel image | 0.5 | 0.6 | 1.8 | 6.1 |

**Measured, Canvas2D discs (`arc()`), ms per frame:** 1k discs 3.4; 4k discs 9.7; 16k discs 23; 65k discs 88. Discs stop fitting a 60 fps frame above about 64×64.

**WebGL2 on SwiftShader:** 0.9 ms per step at 256², 3.4 ms at 512², 14 ms at 1024². The result matches the CPU bit for bit. Software rendering is about 3× slower than JS, so this is only a floor.

**Speed budget.** Choose this on-screen speed: at 1×, a ring takes about 4 s to go from the centre to the edge. That gives about N/240 steps per frame for N visible nodes per side.

| Bodies | Simulated (with PML) | Steps/frame 1× / 4× | Cell-steps/frame at 4× |
|---|---|---|---|
| Few 32² | 64² | 0.13 / 0.5 | 2k |
| Many 128² | 160² | 0.5 / 2.1 | 55k |
| Lots 512² | 544² | 2.1 / 8.5 | 2.5M |

- At 4×, Lots is about a quarter of what Diffraction already does per frame. The Yee step moves about 4× more bytes than the measured 3-level kernel, so it is expected to be comfortable on laptops and marginal on phones.
- The adaptive fallback is copied from Diffraction: below 45 fps it drops Lots to Many.
- 1024 is not promised in v1.
- Few runs under 1 step per frame and would look jerky. Use a smaller dt there (any C < 0.5 is stable).

**Architecture:**
- Simulation and drawing share one WebGL2 context, with no per-frame readback.
- State: RGBA32F (p, vx, vy) ping-pong, plus R32F u written in the same pass (two render targets at once, or a third small pass), plus an R8 clamp mask.
- No CPU fallback at runtime (same as Diffraction). A CPU twin of the stepper exists for unit tests.
- GL helpers come from `gpuSim.ts`, either extracted or copied.

## 4. Rendering and colour

**Few (32²): bodies and springs, your sketch, drawn in WebGL.**
- Instanced disc quads for the bodies; `gl.LINES` for the springs.
- Discs are coloured by displacement; springs by stretch.
- Clamped bodies are drawn as square pins in `--wave-obstacle`.
- WebGL is used because Canvas2D discs are too slow above 64².

**Many and Lots: a field image.** One fragment pass with manual bilinear filtering, as Diffraction does. A body smaller than a few pixels can't be drawn usefully as a disc.

**Colour, MVP:** displacement u only.
- The page's orange crest / blue trough pair.
- Linear, fixed scale tied to the hit strength, no auto-gain.

**Energy colouring, v2.** An honest note: in a travelling wave, kinetic and spring energy are equal and in phase. So energy looks exactly like speed: a *double* ring with a dark line along the crest. It is not the "steady bright ring" one might expect. Energy only beats speed in standing waves (cavities, near clamps, driven fields). The help text must say this.

## 5. Interaction

**Hit.**
- Click or tap gives a zero-mean ("Mexican hat") Gaussian velocity kick: σ = 3 nodes, or σ = 1 on Few. Strength is fixed.
- Why zero-mean: a plain kick leaves a raised disc behind the ring. That is the real 2D wake; it measured 27–39% of the ring's peak and decays only as about 1/t. It reads as a dome, not a ripple.
- A single-node hit is 72% lattice junk. Not used.
- Keyboard: arrow keys move a cursor, Enter hits, Space plays or pauses.

**Clamp brush.**
- Clamp and Unclamp, brush size 1, 3 or 7 nodes.
- Lines are rasterised 8-connected, so walls have no diagonal leaks.
- Clamps are stored as normalised strokes, so they survive a grid-size change.
- Editing a clamp calms the field: u, p and v go to zero and the clamps stay. Pinning a moving membrane in place is v2.
- A clamped node is a hard reflector, R = −1.

**Presets (MVP).**
- Empty.
- Single slit, gap ≥ 7 nodes.
- Double slit.

Each fires a pulsed line source that spans the side PMLs, which gives a clean straight wave.

A 1-node pinhole transmits under 1% of the amplitude, so it is invisible at a fixed scale. Pinhole is deferred until there is per-preset gain.

**Drive:** point and line oscillators are v2. They use soft sources, ramped over 2 periods, with λ = 12–48 nodes.

## 6. Milestones

### M0: shared GL core (about 0.5 session)
- Extract `program`, `target`, `pass`, `unsupportedReason` and `VERT` from `src/waves/gpuSim.ts` into `src/gl/glUtil.ts`.
- Separate commit; Diffraction smoke test green.
- Or skip this and copy about 100 lines.

### M1: MVP (about 2 sessions)

**New files:**
- `src/lattice/scheme.ts`: constants; reuses `pmlSigma`/`pmlDepth`.
- `src/lattice/latticeGpu.ts`: step, u, hit, clamp and draw shaders.
- `src/lattice/stepper.ts`: CPU twin for tests.
- `src/lattice/latticeView.ts`: pointer and keyboard handling, brush.
- `src/app/latticeTab.ts`: same shape as DiffractionTab: `setShown`, `readTheme`, reduced-motion start, adaptive levels, `data-steps`/`data-grid`/`data-clamped`.
- `tests/lattice.test.ts`.
- `docs/LATTICE_TAB_SPEC.md`, in the Diffraction spec's style.

**Changes to existing files:**
- `index.html`:
  - tab button **last** (the smoke test's ArrowRight order);
  - panel and footer;
  - `<meta name="claude:search">` changed from six to seven tabs.
- `src/main.ts`: `Tab`, `TAB_HASH`, `TAB_TITLE`, `HASH_TABS` (`#springs`, plus `#lattice`), `setTab`, `applyTheme`.
- `styles.css`.
- `docs/ARCHITECTURE.md`: new section; also fix its stale "Five tabs".
- One back-link sentence in the Diffraction intro.

**Unit tests (vitest, CPU stepper):**
- exact discrete energy in a closed fixed-edge box drifts < 1e-4 over 10k steps;
- front speed 1 ± 0.03 nodes per time unit, axis vs diagonal within 2%;
- PML reflected energy < 1e-6 for σ = 2–4 (measured about 3e-8);
- clamp wall reflection −1 ± 0.02, transmission < 1e-6;
- after a hit, u returns to 0 within 1e-2·A (the dent bug);
- random field bounded for 20k steps;
- 1M-step bounded energy with the PML. A slow late-time creep was seen (about 1e-8 of the injected energy over 200k steps); if it grows, add tiny damping or stop stepping when the field is calm.

**Smoke test (`scripts/smoke.mjs`, header comment updated):**
- open the tab; check the hash; own panel visible;
- click Many (keeps SwiftShader fast);
- steps advance; Pause freezes them; Step advances;
- a click hits; a clamp stroke changes `data-clamped`;
- `#springs` loads the tab;
- no console errors.

Then `npm run check`, build and smoke, and publish a preview per CLAUDE.md.

### M2: extensions (about 1 session each, in any order)
- Energy and speed views, with the corrected explanation.
- Drivers, plus a time-averaged intensity view.
- Strut preset with a link to One strut; Edge and Ring presets; Pinhole with gain.
- Slice strip (one row as beads on a string), with acceleration arrows on Few; energy gauge.
- Pin-in-place clamping while moving.
- Heavy-region brush (refraction: n = √m, m ≥ 1 only).
- Tilted height view in the same WebGL context. Not three.js: it has its own GL context and would need a per-frame readback.
- Zoom into Lots until bodies appear; a 1024 level; setups in the URL; Article embed.

## 7. Risks and open questions

**Risks:**
- No real-GPU numbers yet. Measure Lots on a laptop and a phone during M1, before fixing the defaults.
- The glUtil extraction touches the working Diffraction tab.
- Lattice effects (dispersion, the 2D wake) are real but can look like bugs. The help text must explain them.
- The duplication with Diffraction will grow if the scope creeps.

**Decisions for you:**
1. **Name and position.** "Springs", placed last (simplest)? Or just before Diffraction, where it belongs for teaching, at the cost of reordering the smoke test?
2. **Hit.** Zero-mean kick as the default (clean ring)? Should a plain kick be offered as a "show the 2D wake" option?
3. **Clamp editing.** Calms the field in the MVP. Is pin-in-place while moving needed in v1?
4. **Bodies drawn as discs only on Few (32²)**, with zoom into larger grids later. Acceptable?
5. **Speed.** About 4 s for a ring to go from centre to edge at 1×? This sets the largest affordable grid.
6. **Drivers and steady slit diffraction.** MVP or v2? They are what makes this a "diffraction from mechanics" demo.
7. **Height view and mass painting.** Wanted at all?
