/**
 * The Diffraction tab: a ripple tank. Plane waves come in from the left,
 * meet the obstructions (rectangles and circles, loaded from presets and
 * edited by hand), and the light reaching a draggable screen is shown as a
 * glowing strip and a graph, with an optional shadow-only reference, pinned
 * curves and a readout.
 *
 * It owns its state and its animation loop; the page (main.ts) tells it when
 * it is shown and when the theme changes.
 */
import { GpuTank, unsupportedReason, type FieldColors } from '../waves/gpuSim';
import { COURANT, IncidentWave, PML_CELLS, RAMP_PERIODS } from '../waves/scheme';
import {
  ASPECT,
  BARRIER_X,
  MAX_SHAPES,
  MIN_SIZE,
  PRESET_IDS,
  PRESET_SPECS,
  buildPreset,
  defaultParams,
  fitParams,
  halfExtents,
  rasterize,
  sameShapes,
  xExtent,
  type PresetId,
  type PresetParams,
  type Shape,
  type SliderSpec,
} from '../waves/shapes';
import { shadowReference } from '../waves/shadowReference';
import { centralBand, fresnel } from '../waves/readout';
import { FieldView } from '../waves/fieldView';
import { WaveGraph, drawStrip, sampleAt, type Pin } from '../waves/waveGraph';
import { watchSize, watchVisibility } from './lifecycle';

/** Grid heights (cells) from finest to coarsest; the width is ASPECT times as many. */
const GRID_HEIGHTS = [500, 400, 300];
const MIN_CELLS_PER_LAMBDA = 8;
const LAMBDA = { min: 0.02, max: 0.08, start: 0.04 };
const SPEED = { min: 0.25, max: 4 };
/** Wave speed at ×1, in tank units per second: the waves cross the tank in about 8 s. */
const BASE_SPEED = 0.2;
const MAX_STEPS_PER_FRAME = 24;
/** Periods averaged for the screen. */
const RING = 4;
const MAX_PINS = 3;
/** Field value drawn at full colour (the incident wave is 1). */
const FIELD_SCALE = 1.5;
const SLIDER_MAX = 200;
/** Below this width the graph goes under the field. */
const NARROW = 720;
/** Adaptive resolution: step down if frames run slower than this for a whole window. */
const MIN_FPS = 45;
const FPS_WINDOW_S = 2;

const PRESET_NOTES: Record<PresetId, string> = {
  slit:
    'A barrier with one slit. The light spreads out of the slit into a central beam whose angular half-width is about λ divided by the slit width: a narrower slit spreads the light wider. Dark fringes separate the beam from fainter side beams.',
  double:
    'A barrier with two slits. The waves from the two slits overlap and interfere, making evenly spaced bright and dark fringes, about λ divided by the spacing apart (in angle); the single-slit pattern of each slit sets their envelope.',
  grating:
    'A barrier with many evenly spaced slits. The fringes of a double slit sharpen into narrow beams at the same angles as the slits are added, with faint ripples between them: a diffraction grating.',
  edge: 'A barrier filling the lower half. Light bends into the shadow, fading smoothly, and the lit side shows fringes that get closer together away from the edge.',
  strut:
    'A telescope strut seen end-on (drawn as deep as the barriers, so it can be compared with a slit). It scatters light sideways, at right angles to its length; a telescope focuses that scattered light into the strut’s diffraction spike. A thinner strut scatters it over wider angles, so its spike is longer and fainter. On this unfocused screen the scattered light mixes with the unblocked wave, which lights the whole screen, so it shows as ripples beside the shadow. Babinet’s principle: the strut scatters exactly the light that a slit of the same width lets through. A telescope separates the two by focusing the unblocked wave into the star’s core; here they overlap. Use the swap button to compare the strut with that slit.',
  circle:
    'A circular obstacle, like a round post seen end-on. The waves bend round both sides and meet behind it, so there is a bright line in the middle of its shadow (in 3D, behind a disc, this is the Arago spot). A smaller circle spreads the light wider and its shadow fills in sooner.',
  block: 'A square block. Its shadow has fringes at both edges, and the waves that bend round its corners interfere behind it.',
  open: 'Nothing in the way: a plane wave lights the screen evenly. Add shapes of your own.',
};

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const logPos = (v: number, min: number, max: number) => Math.round((Math.log(v / min) / Math.log(max / min)) * SLIDER_MAX);
const logVal = (pos: number, min: number, max: number) => min * (max / min) ** (pos / SLIDER_MAX);
/** A length in wavelengths, e.g. "4.0 λ". */
const inL = (v: number) => `${v >= 9.95 ? v.toFixed(0) : v.toFixed(1)} λ`;

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.trim().replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(v, 16);
  if (!Number.isFinite(n)) return [0.5, 0.5, 0.5];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class DiffractionTab {
  // ---- state
  private lambda = LAMBDA.start;
  private shapes: Shape[] = [];
  private selected = -1;
  private preset: PresetId | null = 'slit';
  /** The preset last loaded, for the "edited" note. */
  private lastPreset: PresetId = 'slit';
  private params: PresetParams = defaultParams(LAMBDA.start);
  private screenX = 0.85 * ASPECT;
  private paused: boolean;
  private speed = 1;
  private log = false;
  private showRef = false;
  private pins: Pin[] = [];
  private hoverY: number | null = null;

  // ---- simulation and measurement
  private tank: GpuTank | null = null;
  private level = 0;
  private ring: Float32Array[] = [];
  private latest: Float32Array | null = null;
  private settleUntil = 0;
  /** No measurement before the first wavefront reaches the screen. */
  private arriveAt = 0;
  private chunkPos = 0;
  private chunkStart = 0;
  private stepCarry = 0;
  private reference: Float64Array | null = null;
  /** RMS difference between the settled curve and the reference, relative to the reference. */
  private refRms: number | null = null;

  // ---- view
  private readonly canvas = $<HTMLCanvasElement>('wave-canvas');
  private readonly strip = $<HTMLCanvasElement>('wave-strip');
  private readonly fieldBox = $('wave-field-box');
  private readonly stage = $('wave-stage');
  private readonly row = $('wave-row');
  private readonly graphHost = $('wave-graph-host');
  private readonly field: FieldView;
  private readonly graph = new WaveGraph();
  private colors: FieldColors = { zero: [0.93, 0.94, 0.96], crest: [0.96, 0.45, 0.19], trough: [0.15, 0.49, 0.88], obstacle: [0.1, 0.12, 0.15] };
  private shown = false;
  private onScreen = true;
  private raf = 0;
  private lastFrame = 0;
  private dirty = { mask: true, field: true, graph: true, ref: true };
  private fps = { frames: 0, time: 0, cooldown: 0 };
  private narrow = false;

  constructor(opts: { reducedMotion: boolean }) {
    this.paused = opts.reducedMotion;
    this.field = new FieldView({
      onShape: (k, s) => this.editShape(k, s),
      onSelect: (k) => this.select(k),
      onRemove: (k) => this.removeShape(k),
      onScreen: (x) => this.setScreen(x),
      onHover: (y) => this.setHover(y),
      onTogglePlay: () => this.togglePlay(),
      nudge: () => 0.1 * this.lambda,
      describe: (s, k) => this.describe(s, k),
    });
    this.fieldBox.append(this.field.element);
    this.graphHost.append(this.graph.element);
    this.graph.onHover = (y) => this.setHover(y);
    this.strip.addEventListener('pointermove', (e) => {
      const r = this.strip.getBoundingClientRect();
      this.setHover(clamp(0.5 - (e.clientY - r.top) / r.height, -0.5, 0.5));
    });
    this.strip.addEventListener('pointerleave', () => this.setHover(null));

    this.initTank();
    this.buildControls();
    this.loadPreset('slit');
    this.readTheme();

    watchSize(this.row, () => this.layout());
    watchVisibility(this.stage, (v) => {
      this.onScreen = v;
      this.updateRunning();
    });
  }

  // ---------------------------------------------------------------- public

  setShown(shown: boolean): void {
    this.shown = shown;
    if (shown) {
      this.layout();
      this.dirty.field = this.dirty.graph = true;
      this.schedule();
    }
    this.updateRunning();
  }

  /** Re-read the theme's colours (call after the page theme changes). */
  readTheme(): void {
    const cs = getComputedStyle(document.documentElement);
    const get = (name: string) => hexToRgb(cs.getPropertyValue(name) || '#888888');
    this.colors = { zero: get('--wave-zero'), crest: get('--wave-crest'), trough: get('--wave-trough'), obstacle: get('--wave-obstacle') };
    this.dirty.field = true;
    this.schedule();
  }

  // ---------------------------------------------------------------- simulation

  private get gridHeight(): number {
    return GRID_HEIGHTS[this.level];
  }

  private get lambdaCells(): number {
    return this.lambda * this.gridHeight;
  }

  private get minLambda(): number {
    return Math.max(LAMBDA.min, MIN_CELLS_PER_LAMBDA / this.gridHeight);
  }

  private initTank(): void {
    const gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    let reason = unsupportedReason(gl);
    if (!reason && gl) {
      try {
        const H = this.gridHeight;
        this.tank = new GpuTank(gl, Math.round(H * ASPECT), H, this.lambdaCells);
      } catch (err) {
        reason = `The ripple tank could not start here: ${(err as Error).message}`;
      }
    }
    if (reason) {
      const msg = $('wave-unsupported');
      msg.textContent = reason;
      msg.hidden = false;
      $('wave-row').hidden = true;
      for (const id of ['wave-play', 'wave-step', 'wave-restart', 'wave-log', 'wave-ref', 'wave-pin', 'wave-unpin']) $<HTMLButtonElement>(id).disabled = true;
      return;
    }
    this.restartMeasure();
  }

  private setLevel(level: number): void {
    if (!this.tank || level === this.level || level < 0 || level >= GRID_HEIGHTS.length) return;
    this.level = level;
    const H = this.gridHeight;
    if (this.lambda < this.minLambda) this.lambda = this.minLambda;
    this.tank.incident = new IncidentWave(this.lambdaCells);
    this.tank.resize(Math.round(H * ASPECT), H);
    this.reference = null;
    this.dirty.mask = this.dirty.ref = true;
    this.restartMeasure();
    this.renderControls();
  }

  /** Steps per wave period. */
  private periodSteps(): number {
    return this.lambdaCells / COURANT;
  }

  private screenCol(): number {
    const H = this.gridHeight;
    return PML_CELLS + clamp(Math.floor(this.screenX * H), 0, Math.round(H * ASPECT) - 1);
  }

  /** Start a fresh averaging period (the screen's column or the wavelength changed, or an edit). */
  private restartChunk(): void {
    if (!this.tank) return;
    this.tank.clearAccum();
    this.chunkPos = 0;
    this.chunkStart = this.tank.time;
    this.ring = [];
  }

  /** After Restart or a new wavelength: wait for the new wave to cross to the screen and settle. */
  private restartMeasure(): void {
    if (!this.tank) return;
    const H = this.gridHeight;
    const travel = Math.hypot(this.screenX * H + PML_CELLS, H) + (RAMP_PERIODS + 1) * this.lambdaCells;
    this.settleUntil = this.tank.time + travel;
    if (this.tank.steps === 0) {
      this.arriveAt = this.screenX * H + PML_CELLS + RAMP_PERIODS * this.lambdaCells;
      this.latest = null;
    }
    this.restartChunk();
    this.dirty.graph = true;
  }

  /** After an edit at x ≥ fromX: the change spreads from there; wait for it to reach all of the screen. */
  private editMeasure(fromX: number): void {
    if (!this.tank) return;
    const H = this.gridHeight;
    const dx = Math.max(this.screenX - fromX, 0) * H;
    this.settleUntil = Math.max(this.settleUntil, this.tank.time + Math.hypot(dx, H) + this.lambdaCells);
    this.restartChunk();
    this.dirty.graph = true;
  }

  private advance(n: number): void {
    const tank = this.tank;
    if (!tank) return;
    const per = this.periodSteps();
    const col = this.screenCol();
    for (let s = 0; s < n; s++) {
      tank.step();
      if (this.chunkPos + 1 < per) {
        tank.accumulateScreen(col, 2 / per);
        this.chunkPos += 1;
      } else {
        // Split this step between the period that ends and the next, so each averages exactly one period.
        const f = per - this.chunkPos;
        tank.accumulateScreen(col, (2 * f) / per);
        this.finishChunk();
        if (f < 1) tank.accumulateScreen(col, (2 * (1 - f)) / per);
        this.chunkPos = 1 - f;
        this.chunkStart = tank.time - (1 - f) * COURANT;
      }
    }
    this.dirty.field = true;
  }

  private finishChunk(): void {
    const tank = this.tank!;
    const data = tank.readAccum();
    tank.clearAccum();
    if (tank.time >= this.arriveAt) {
      if (this.chunkStart >= this.settleUntil) {
        this.ring.push(data);
        if (this.ring.length > RING) this.ring.shift();
      } else {
        this.latest = data;
      }
    }
    this.chunkStart = tank.time;
    this.dirty.graph = true;
  }

  /** The curve to show: the mean of the settled periods, or the latest unsettled one. */
  private measured(): { data: Float32Array | null; settled: boolean } {
    if (this.ring.length > 0) {
      const n = this.ring[0].length;
      const out = new Float32Array(n);
      for (const r of this.ring) for (let k = 0; k < n; k++) out[k] += r[k] / this.ring.length;
      return { data: out, settled: this.ring.length >= RING };
    }
    return { data: this.latest, settled: false };
  }

  // ---------------------------------------------------------------- loop

  private running(): boolean {
    return !!this.tank && this.shown && this.onScreen && !this.paused && document.visibilityState !== 'hidden';
  }

  private updateRunning(): void {
    const play = $<HTMLButtonElement>('wave-play');
    play.textContent = this.paused ? 'Play' : 'Pause';
    play.setAttribute('aria-pressed', String(this.paused));
    $<HTMLButtonElement>('wave-step').disabled = !this.paused || !this.tank;
    if (this.running() && !this.raf) {
      this.lastFrame = 0;
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }
  }

  private frame(now: number): void {
    this.raf = 0;
    if (!this.running()) {
      this.flush();
      return;
    }
    const gap = this.lastFrame ? (now - this.lastFrame) / 1000 : 1 / 60;
    this.lastFrame = now;
    // A long gap is a pause (hidden tab, debugger): don't try to catch up. Slow frames still step.
    if (gap < 1) {
      const dt = Math.min(gap, 0.1);
      this.stepCarry += (dt * this.speed * BASE_SPEED * this.gridHeight) / COURANT;
      const n = Math.min(Math.floor(this.stepCarry), MAX_STEPS_PER_FRAME);
      this.stepCarry = Math.min(this.stepCarry - n, 1);
      this.advance(n);
      this.watchFps(gap);
    }
    this.flush();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Step the grid down if the frame rate stays low. */
  private watchFps(dt: number): void {
    const f = this.fps;
    if (f.cooldown > 0) {
      f.cooldown -= dt;
      return;
    }
    f.frames++;
    f.time += dt;
    if (f.time < FPS_WINDOW_S) return;
    const fps = f.frames / f.time;
    f.frames = 0;
    f.time = 0;
    if (fps < MIN_FPS && this.level < GRID_HEIGHTS.length - 1) {
      f.cooldown = 3;
      this.setLevel(this.level + 1);
    }
  }

  /** Coalesce redraws to the next animation frame when the loop isn't running. */
  private schedule(): void {
    if (this.raf || !this.shown) return;
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Do the pending work: upload the mask, compute the reference, draw. */
  private flush(): void {
    const tank = this.tank;
    if (this.dirty.mask && tank) {
      const mask = rasterize(this.shapes, { nx: tank.nx, ny: tank.ny, pml: PML_CELLS, height: tank.height });
      tank.setMask(mask);
      this.dirty.mask = false;
      this.dirty.field = true;
    }
    if (this.dirty.ref) {
      this.reference = this.showRef ? shadowReference(this.shapes, this.lambda, this.screenX, this.gridHeight) : null;
      this.dirty.ref = false;
      this.dirty.graph = true;
    }
    if (this.dirty.field && tank && this.shown) {
      tank.render(this.canvas.width, this.canvas.height, this.colors, FIELD_SCALE);
      this.dirty.field = false;
    }
    if (this.dirty.graph && this.shown) {
      this.drawGraph();
      this.dirty.graph = false;
    }
    // State for the smoke test and for debugging.
    if (tank) {
      const st = this.stage.dataset;
      st.steps = String(tank.steps);
      st.grid = `${tank.width}x${tank.height}`;
      st.settled = String(this.measured().settled);
      st.shapes = String(this.shapes.length);
      st.refRms = this.refRms === null ? '' : this.refRms.toFixed(3);
    }
  }

  // ---------------------------------------------------------------- layout

  private layout(): void {
    if (!this.shown) return;
    const rowW = this.row.clientWidth;
    if (rowW <= 0) return;
    const narrow = rowW < NARROW;
    if (narrow !== this.narrow) {
      this.narrow = narrow;
      this.row.classList.toggle('narrow', narrow);
      this.graph.orientation = narrow ? 'horizontal' : 'vertical';
    }
    const box = this.fieldBox.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(box.width * dpr));
    const h = Math.max(1, Math.round(box.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.field.setScale(box.width / ASPECT);
    if (narrow) this.graph.resize(this.graphHost.clientWidth, 200);
    else this.graph.resize(this.graphHost.clientWidth, box.height);
    this.dirty.field = this.dirty.graph = true;
    this.renderOverlay();
    this.schedule();
  }

  // ---------------------------------------------------------------- editing

  private loadPreset(id: PresetId): void {
    this.preset = id;
    this.lastPreset = id;
    this.selected = -1;
    this.setShapes(buildPreset(id, this.params));
    this.buildPresetSliders();
  }

  /** Keep shapes inside the field and at least MIN_SIZE. */
  private tidy(s: Shape): Shape {
    const x = clamp(s.x, 0.01, ASPECT - 0.01);
    const y = clamp(s.y, -0.5, 0.5);
    if (s.kind === 'circle') return { ...s, x, y, r: clamp(s.r, MIN_SIZE / 2, 0.6) };
    return { ...s, x, y, w: clamp(s.w, MIN_SIZE, 1.2), h: clamp(s.h, MIN_SIZE, 1.6) };
  }

  private setShapes(next: Shape[]): void {
    const before = xExtent(this.shapes);
    this.shapes = next.slice(0, MAX_SHAPES).map((s) => this.tidy(s));
    if (this.preset && !sameShapes(this.shapes, buildPreset(this.preset, this.params))) {
      this.preset = null;
      this.buildPresetSliders();
    }
    if (this.selected >= this.shapes.length) this.selected = this.shapes.length - 1;
    const after = xExtent(this.shapes);
    // Keep the screen right of every obstruction.
    if (after && this.screenX < after[1] + 0.01) this.screenX = Math.min(after[1] + 0.01, ASPECT - 0.005);
    const fromX = Math.min(before?.[0] ?? Infinity, after?.[0] ?? Infinity);
    this.editMeasure(Number.isFinite(fromX) ? fromX : 0);
    this.dirty.mask = this.dirty.ref = true;
    this.renderControls();
    this.schedule();
  }

  private editShape(k: number, s: Shape): void {
    const next = this.shapes.slice();
    next[k] = s;
    this.setShapes(next);
  }

  private select(k: number): void {
    if (k === this.selected) return;
    this.selected = k;
    this.renderControls();
    this.dirty.graph = true;
    this.schedule();
  }

  private removeShape(k: number): void {
    if (k < 0 || k >= this.shapes.length) return;
    const hadFocus = document.activeElement?.closest('.wave-overlay') != null;
    if (this.selected >= k) this.selected--;
    this.setShapes(this.shapes.filter((_, j) => j !== k));
    if (hadFocus && this.selected >= 0) this.field.focusShape(this.selected);
  }

  private addShape(kind: Shape['kind']): void {
    if (this.shapes.length >= MAX_SHAPES) return;
    const n = this.shapes.length;
    const x = clamp(BARRIER_X + 0.15 + 0.08 * (n % 5), 0.05, ASPECT - 0.2);
    const y = clamp(0.25 - 0.1 * (n % 6), -0.4, 0.4);
    const L = this.lambda;
    const s: Shape = kind === 'circle' ? { kind, x, y, r: 2 * L } : { kind: 'rect', x, y, w: L, h: 4 * L, angle: 0 };
    this.selected = n;
    this.setShapes([...this.shapes, s]);
    this.field.focusShape(n);
  }

  private setScreen(x: number): void {
    const ext = xExtent(this.shapes);
    const lo = ext ? Math.min(ext[1] + 0.01, ASPECT - 0.005) : 0.05;
    const next = clamp(x, lo, ASPECT - 0.005);
    if (next === this.screenX) return;
    this.screenX = next;
    this.restartChunk();
    this.dirty.ref = true;
    this.renderOverlay();
    this.renderReadout();
    this.schedule();
  }

  private setHover(y: number | null): void {
    this.hoverY = y;
    this.field.setHover(y);
    this.dirty.graph = true;
    this.schedule();
  }

  private togglePlay(): void {
    this.paused = !this.paused;
    this.updateRunning();
  }

  private setLambda(lambda: number): void {
    const l = clamp(lambda, this.minLambda, LAMBDA.max);
    if (Math.abs(l - this.lambda) < 1e-9) return;
    this.lambda = l;
    this.tank?.setLambda(this.lambdaCells);
    this.restartMeasure();
    this.dirty.ref = true;
    this.renderControls();
    this.schedule();
  }

  // ---------------------------------------------------------------- controls

  private buildControls(): void {
    const presets = $('wave-presets');
    for (const id of PRESET_IDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn';
      b.dataset.wavePreset = id;
      b.textContent = PRESET_SPECS[id].label;
      b.addEventListener('click', () => this.loadPreset(id));
      presets.append(b);
    }
    $('wave-babinet').addEventListener('click', () => {
      if (this.preset === 'slit') {
        this.params.width = this.params.gap;
        this.loadPreset('strut');
      } else if (this.preset === 'strut') {
        this.params.gap = this.params.width;
        this.loadPreset('slit');
      }
    });
    $('wave-add-rect').addEventListener('click', () => this.addShape('rect'));
    $('wave-add-circle').addEventListener('click', () => this.addShape('circle'));
    $('wave-remove').addEventListener('click', () => this.removeShape(this.selected));
    $('wave-clear').addEventListener('click', () => {
      this.selected = -1;
      this.setShapes([]);
    });

    const lam = $<HTMLInputElement>('wave-lambda');
    lam.addEventListener('input', () => this.setLambda(logVal(Number(lam.value), LAMBDA.min, LAMBDA.max)));
    const speed = $<HTMLInputElement>('wave-speed');
    speed.addEventListener('input', () => {
      this.speed = logVal(Number(speed.value), SPEED.min, SPEED.max);
      this.renderControls();
    });

    $('wave-play').addEventListener('click', () => this.togglePlay());
    $('wave-step').addEventListener('click', () => {
      if (!this.tank) return;
      this.advance(Math.max(1, Math.round((this.speed * BASE_SPEED * this.gridHeight) / COURANT / 60)));
      this.schedule();
    });
    $('wave-restart').addEventListener('click', () => {
      if (!this.tank) return;
      this.tank.restart();
      this.restartMeasure();
      this.dirty.field = true;
      this.schedule();
    });
    $('wave-log').addEventListener('click', () => {
      this.log = !this.log;
      this.renderControls();
      this.dirty.graph = true;
      this.schedule();
    });
    $('wave-ref').addEventListener('click', () => {
      this.showRef = !this.showRef;
      this.dirty.ref = true;
      this.renderControls();
      this.schedule();
    });
    $('wave-pin').addEventListener('click', () => this.pin());
    $('wave-unpin').addEventListener('click', () => {
      this.pins = [];
      this.renderControls();
      this.dirty.graph = true;
      this.schedule();
    });
  }

  private buildPresetSliders(): void {
    const host = $('wave-preset-sliders');
    const specs = this.preset ? PRESET_SPECS[this.preset].sliders : [];
    host.replaceChildren(
      ...specs.map((sp) => {
        const wrap = document.createElement('div');
        wrap.className = 'f-control';
        const id = `wave-param-${sp.key}`;
        const label = document.createElement('label');
        label.htmlFor = id;
        label.textContent = sp.label;
        const input = document.createElement('input');
        input.type = 'range';
        input.id = id;
        input.dataset.param = sp.key;
        if (sp.integer) {
          input.min = String(sp.min);
          input.max = String(sp.max);
          input.step = '1';
        } else {
          input.min = '0';
          input.max = String(SLIDER_MAX);
          input.step = '1';
        }
        const out = document.createElement('output');
        out.htmlFor = id;
        input.addEventListener('input', () => this.setParam(sp, Number(input.value)));
        wrap.append(label, input, out);
        return wrap;
      }),
    );
    this.renderControls();
  }

  private setParam(sp: SliderSpec, pos: number): void {
    if (!this.preset) return;
    const v = sp.integer ? Math.round(pos) : logVal(pos, sp.min, sp.max) * this.lambda;
    const id = this.preset;
    // Show what fits: the slits are fitted within the field.
    this.params = fitParams(id, { ...this.params, [sp.key]: v });
    this.selected = -1;
    this.setShapes(buildPreset(id, this.params));
  }

  private pin(): void {
    const { data } = this.measured();
    if (!data) return;
    this.pins.push({ label: this.pinLabel(), data: Float32Array.from(data) });
    if (this.pins.length > MAX_PINS) this.pins.shift();
    this.renderControls();
    this.dirty.graph = true;
    this.schedule();
  }

  private pinLabel(): string {
    const L = this.lambda;
    const sel = this.shapes[this.selected];
    const only = this.shapes.length === 1 ? this.shapes[0] : undefined;
    const c = sel?.kind === 'circle' ? sel : only?.kind === 'circle' ? only : undefined;
    if (c) return `circle r = ${inL(c.r / L)}`;
    if (this.preset) {
      const spec = PRESET_SPECS[this.preset];
      const vals = spec.sliders.map((sp) => (sp.integer ? `${Math.round(this.params[sp.key])} slits` : inL(this.params[sp.key] / L)));
      return [spec.label.toLowerCase(), ...vals].join(', ');
    }
    return `curve at λ = 1/${Math.round(1 / L)} of the height`;
  }

  private describe(s: Shape, k: number): string {
    const L = this.lambda;
    if (s.kind === 'circle') return `Circle ${k + 1}: radius ${inL(s.r / L)}. Arrow keys move it, Delete removes it.`;
    return `Rectangle ${k + 1}: ${inL(s.w / L)} deep by ${inL(s.h / L)} tall, turned ${Math.round(s.angle)}°. Arrow keys move it, Delete removes it.`;
  }

  private renderControls(): void {
    const L = this.lambda;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-wave-preset]')) {
      b.setAttribute('aria-pressed', String(b.dataset.wavePreset === this.preset));
    }
    const edited = $('wave-edited');
    edited.hidden = this.preset !== null;
    edited.textContent = `${PRESET_SPECS[this.lastPreset].label} (edited): choose a preset to start again.`;
    $('wave-preset-note').textContent = PRESET_NOTES[this.preset ?? this.lastPreset];
    for (const input of document.querySelectorAll<HTMLInputElement>('#wave-preset-sliders input')) {
      const sp = this.preset ? PRESET_SPECS[this.preset].sliders.find((s) => s.key === input.dataset.param) : undefined;
      if (!sp) continue;
      const v = this.params[sp.key];
      const pos = sp.integer ? String(Math.round(v)) : String(clamp(logPos(v / L, sp.min, sp.max), 0, SLIDER_MAX));
      if (input.value !== pos) input.value = pos;
      const text = sp.integer ? String(Math.round(v)) : inL(v / L);
      (input.nextElementSibling as HTMLOutputElement).textContent = text;
      input.setAttribute('aria-valuetext', sp.integer ? `${text} slits` : `${text.replace('λ', 'wavelengths')}`);
    }
    const babinet = $<HTMLButtonElement>('wave-babinet');
    babinet.hidden = this.preset !== 'slit' && this.preset !== 'strut';
    babinet.textContent = this.preset === 'slit' ? 'Swap for a strut of the same width' : 'Swap for a slit of the same width';

    const n = this.shapes.length;
    $('wave-shape-tally').textContent = `${n} of ${MAX_SHAPES}`;
    $<HTMLButtonElement>('wave-add-rect').disabled = n >= MAX_SHAPES;
    $<HTMLButtonElement>('wave-add-circle').disabled = n >= MAX_SHAPES;
    $<HTMLButtonElement>('wave-remove').disabled = this.selected < 0;
    $<HTMLButtonElement>('wave-clear').disabled = n === 0;
    const sel = this.shapes[this.selected];
    $('wave-selected').textContent = !sel
      ? n > 0
        ? 'Click a shape to select it.'
        : 'No obstructions: add a shape or choose a preset.'
      : sel.kind === 'circle'
        ? `Selected: circle, radius ${inL(sel.r / L)} (diameter ${inL((2 * sel.r) / L)}).`
        : `Selected: rectangle ${inL(sel.w / L)} deep × ${inL(sel.h / L)} tall, turned ${Math.round(sel.angle)}°.`;

    const lam = $<HTMLInputElement>('wave-lambda');
    const lp = String(logPos(L, LAMBDA.min, LAMBDA.max));
    if (lam.value !== lp) lam.value = lp;
    lam.min = String(Math.ceil(logPos(this.minLambda, LAMBDA.min, LAMBDA.max)));
    const perHeight = 1 / L;
    $('wave-lambda-value').textContent = `tank height = ${perHeight.toFixed(0)} λ`;
    lam.setAttribute('aria-valuetext', `${perHeight.toFixed(0)} wavelengths fit in the tank's height`);
    const H = this.gridHeight;
    $('wave-resolution-note').textContent =
      `The tank is ${Math.round(H * ASPECT)} × ${H} cells (${this.lambdaCells.toFixed(0)} cells per wavelength)` +
      (this.level > 0 ? ', lowered automatically to keep the animation smooth on this device.' : '.') +
      (this.minLambda > LAMBDA.min ? ' The shortest wavelengths need a finer grid, so they are not offered here.' : '');

    const sp = $<HTMLInputElement>('wave-speed');
    const spos = String(logPos(this.speed, SPEED.min, SPEED.max));
    if (sp.value !== spos) sp.value = spos;
    const st = `×${this.speed >= 1 ? this.speed.toFixed(1) : this.speed.toFixed(2)}`;
    $('wave-speed-value').textContent = st;
    sp.setAttribute('aria-valuetext', `speed ${st.slice(1)} times`);

    $('wave-log').setAttribute('aria-pressed', String(this.log));
    $('wave-ref').setAttribute('aria-pressed', String(this.showRef));
    $<HTMLButtonElement>('wave-unpin').disabled = this.pins.length === 0;
    this.renderOverlay();
    this.renderLegend();
    this.renderReadout();
  }

  private renderOverlay(): void {
    const ext = xExtent(this.shapes);
    const dist = ext ? (this.screenX - ext[1]) / this.lambda : null;
    const text = dist !== null ? `screen · ${inL(dist)} away` : 'screen';
    this.field.render(this.shapes, this.selected, this.screenX, text);
  }

  private renderLegend(): void {
    const items = [`<span><i class="swatch measured"></i>Measured (simulation)</span>`];
    if (this.showRef) items.push(`<span><i class="swatch reference"></i>Shadow-only reference</span>`);
    this.pins.forEach((p, k) => items.push(`<span><i class="swatch pin-${k + 1}"></i>Pinned: ${escapeHtml(p.label)}</span>`));
    $('wave-legend').innerHTML = items.join('');
  }

  // ---------------------------------------------------------------- graph and readout

  /** Height of the readout's axis: the selected circle's or small shape's centre, else the centre line. */
  private axisY(): number {
    const s = this.shapes[this.selected];
    if (s && halfExtents(s).hy < 0.45) return s.y;
    return 0;
  }

  private drawGraph(): void {
    const { data, settled } = this.measured();
    this.graph.draw({
      measured: data,
      settled,
      reference: this.reference,
      pins: this.pins,
      axisY: this.axisY(),
      hoverY: this.hoverY,
      log: this.log,
      lambda: this.lambda,
    });
    drawStrip(this.strip, data, settled);
    this.renderHoverTip(data);
    this.renderReadout();
  }

  private renderHoverTip(data: Float32Array | null): void {
    const tip = $('wave-hover-tip');
    const y = this.hoverY;
    if (y === null || !data) {
      tip.hidden = true;
      return;
    }
    const parts = [`${(y / this.lambda).toFixed(1)} λ: ${sampleAt(data, y).toFixed(2)}`];
    if (this.reference) parts.push(`reference ${sampleAt(this.reference, y).toFixed(2)}`);
    tip.textContent = parts.join(' · ');
    tip.hidden = false;
    tip.style.top = `${(0.5 - y) * 100}%`;
  }

  private renderReadout(): void {
    const L = this.lambda;
    const { data, settled } = this.measured();
    const lines: string[] = [];
    const ext = xExtent(this.shapes);
    if (ext) {
      const dist = this.screenX - ext[1];
      const fr = fresnel(this.shapes, L, dist);
      const zone = fr ? { near: 'near field (Fresnel)', between: 'between near and far', far: 'far field (Fraunhofer)' }[fr.zone] : '';
      lines.push(
        `Screen ${inL(dist / L)} from the obstructions` +
          (fr ? ` · Fresnel number ${fr.number < 0.1 ? fr.number.toFixed(3) : fr.number.toFixed(2)} for a size of ${inL(fr.size / L)}: ${zone}.` : '.'),
      );
    }
    if (data) {
      const y0 = this.axisY();
      const n = data.length;
      const row = (y0 + 0.5) * n - 0.5;
      const onAxis = sampleAt(data, y0);
      const band = centralBand(data, row);
      const width =
        band.leftRow !== null && band.rightRow !== null
          ? `${inL((band.rightRow - band.leftRow) / n / L)} wide between the dark fringes either side`
          : 'wider than the screen on one side';
      const where = Math.abs(y0) < 1e-6 ? 'On the centre line' : `On the selected shape’s axis (${inL(y0 / L)} up)`;
      lines.push(
        `${where}: ${Math.round(onAxis * 100)}% of the unobstructed light. Nearest bright band: peak ${Math.round(band.peak * 100)}%, ${width}${settled ? '' : ' (settling)'}.`,
      );
    }
    $('wave-readout').innerHTML = lines.map((l) => `<span>${escapeHtml(l)}</span>`).join('');

    let note = '';
    this.refRms = null;
    if (!this.tank) note = '';
    else if (!data) note = 'Waiting for the first waves to reach the screen…';
    else if (!settled) note = 'Settling: the pattern is still adjusting to the last change (the curve is faded until it has).';
    else if (this.reference) {
      let se = 0;
      let sr = 0;
      for (let k = 0; k < data.length; k++) {
        se += (data[k] - this.reference[k]) ** 2;
        sr += this.reference[k] ** 2;
      }
      this.refRms = sr > 0 ? Math.sqrt(se / sr) : null;
      if (this.refRms !== null && this.refRms > 0.1) note = this.differenceNote();
    }
    $('wave-note').textContent = note;
    $('wave-status').textContent = !this.tank ? '' : this.paused ? 'Paused' : !settled && data ? 'Settling…' : '';
  }

  private differenceNote(): string {
    const L = this.lambda;
    if (this.shapes.some((s) => s.kind === 'circle'))
      return 'The simulation differs from the shadow-only reference: the waves bend round the circle’s curved sides, which a flat cut-out doesn’t have.';
    const deep = this.shapes.find((s) => s.kind === 'rect' && s.w > 2 * L);
    if (deep) return `The simulation differs from the shadow-only reference: a shape is ${inL((deep as { w: number }).w / L)} deep, and the reference treats every obstruction as a flat cut-out.`;
    if (this.shapes.some((s) => s.kind === 'rect' && s.angle % 90 !== 0))
      return 'The simulation differs from the shadow-only reference: a turned shape presents slanted faces to the waves, which a flat cut-out doesn’t have.';
    return 'The simulation differs from the shadow-only reference: the obstructions stand at different distances, or close together, and the reference flattens them all into one cut-out.';
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
