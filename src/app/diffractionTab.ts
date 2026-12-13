/**
 * The Diffraction tab: a ripple tank. Plane waves come in from the left,
 * meet the obstructions (rectangles and circles, loaded from presets and
 * edited by hand), and the light reaching a draggable screen is shown as a
 * glowing strip and a graph, with an optional shadow-only reference, pinned
 * curves and a readout. A lens can be put in behind the obstructions, as in a
 * telescope: it focuses the waves to a dot on the screen (the star), and the
 * light an obstruction spreads lands beside the dot (the spike). With the
 * lens on, the graph can split the light into those two parts, and a camera
 * image shows the star as a sensor at the focus would see it.
 *
 * It owns its state and its animation loop; the page (main.ts) tells it when
 * it is shown and when the theme changes.
 */
import { GpuTank, unsupportedReason, type FieldColors } from '../waves/gpuSim';
import { COURANT, IncidentWave, PML_CELLS, RAMP_PERIODS, materialIndex } from '../waves/scheme';
import {
  ASPECT,
  BARRIER_X,
  MAX_SHAPES,
  MIN_SIZE,
  PRESET_IDS,
  PRESET_SPECS,
  blockedIntervals,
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
import {
  FOCAL,
  LENS_DEFAULT,
  SOFT_TAPER,
  lensGeometry,
  lensOutline,
  lensStops,
  rasterizeGlass,
  rasterizeTaper,
  taperBands,
  type Lens,
  type LensGeometry,
} from '../waves/lens';
import { lensSplit, type LensSplit } from '../waves/lensReference';
import { EXPOSURE, drawCameraImage } from '../waves/cameraImage';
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
  strut:
    'A telescope strut seen end-on: a round tube, like one of the Roman Space Telescope’s, cut across. The waves bend round both sides into its shadow and spread out sideways: that spread light is the strut’s spike. Where they meet behind it there is a bright line in the middle of the shadow (in 3D, behind a disc, this is the Arago spot). A thinner tube spreads the light wider, and its shadow fills in sooner.',
  slit:
    'A barrier with one slit. The light spreads out of the slit into a central beam whose angular half-width is about λ divided by the slit width: a narrower slit spreads the light wider. Dark fringes separate the beam from fainter side beams.',
  double:
    'A barrier with two slits. The waves from the two slits overlap and interfere, making evenly spaced bright and dark fringes, about λ divided by the spacing apart (in angle); the single-slit pattern of each slit sets their envelope.',
  grating:
    'A barrier with many evenly spaced slits. The fringes of a double slit sharpen into narrow beams at the same angles as the slits are added, with faint ripples between them: a diffraction grating.',
  edge: 'A barrier filling the lower half. Light bends into the shadow, fading smoothly, and the lit side shows fringes that get closer together away from the edge.',
  block: 'A square block. Its shadow has fringes at both edges, and the waves that bend round its corners interfere behind it.',
  open: 'Nothing in the way: a plane wave lights the screen evenly. Add shapes of your own.',
};

/** Added to the Strut preset's note while the lens is on. */
const STRUT_LENS_NOTE =
  ' With the lens on, the tube starts thin (1 λ: real struts are thin beside the mirror), and the light it spreads lands above and below the star’s dot: the spike. A thinner tube spreads it further.';
/**
 * The tube's width (in wavelengths) when the lens goes in, or Strut is chosen
 * with it on. The light a strut d wide spreads reaches λf/d either side of
 * the dot (its first dark fringe): 15 λ for the default f = 15 λ, past the
 * screen's ends at ±12.5 λ. Its plateau is 3% of the star's peak beside
 * the dot (the strut's share of the soft opening's light, squared) and still
 * 0.1% at the screen's ends, where the soft-edged lens's own wings are a few
 * millionths: the spike is hundreds of times brighter there.
 */
const THIN_TUBE_L = 1;
/** The calculated star is smooth: its dark fringes are found to within this share of its peak (the soft-edged lens's side lobes are below 0.1% of it). */
const STAR_TOL = 1e-5;
/** The measured soft-edged dot's dark fringes: its first local minima below this share of its peak. */
const DOT_EDGE = 0.01;

/**
 * The bright band through `row` (as centralBand) with its edges at the first
 * local minimum either side that is below DOT_EDGE of its peak: for a dot with
 * no side lobes to speak of, where centralBand's rise test never fires.
 */
function dotEdges(data: ArrayLike<number>, row: number) {
  const band = centralBand(data, row);
  const n = data.length;
  const k = band.peakRow;
  const floor = DOT_EDGE * band.peak;
  const walk = (dir: 1 | -1): number | null => {
    for (let j = k + dir; j + dir >= 0 && j + dir < n; j += dir) if (data[j] < floor && data[j + dir] >= data[j]) return j;
    return null;
  };
  return { ...band, leftRow: walk(-1), rightRow: walk(1) };
}
/** The camera image's size in pixels (square). */
const CAMERA_PX = 200;
/** The camera images span ±this many wavelengths of the screen (or all of it). */
const CAMERA_HALF_L = 10;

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
  private preset: PresetId | null = 'strut';
  /** The preset last loaded, for the "edited" note. */
  private lastPreset: PresetId = 'strut';
  private params: PresetParams = defaultParams(LAMBDA.start);
  private screenX = 0.85 * ASPECT;
  private paused: boolean;
  private speed = 1;
  private log = false;
  private showRef = false;
  /** With the lens: split the screen's light into the star and the spike on the graph. */
  private showSplit = true;
  /** The lens behind the obstructions, its focal length, and where the screen was before it went in. */
  private lens = false;
  private focal = LENS_DEFAULT.f;
  private screenBeforeLens: number | null = null;
  /** The lens's soft edges (on by default; off: a hard-edged opening). */
  private soft = true;
  /** The tube's width before the lens made it thin, restored when the lens comes out. */
  private tubeBeforeLens: number | null = null;
  /** Log scale before the lens turned it on, restored when the lens comes out. */
  private logBeforeLens: boolean | null = null;
  /** The camera images' (and, with the lens, the strip's) exposure: the open lens's peak is just white at ×1. */
  private exposure = EXPOSURE.start;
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
  /** With the lens: the star, the spike and their sum (null if an obstruction stands past the lens's face), and the star alone. */
  private split: LensSplit | null = null;
  private star: Float64Array | null = null;
  /** RMS difference between the settled curve and the reference (with the lens: the calculated star plus spike), relative to it. */
  private refRms: number | null = null;
  /** What the glass texture holds ('off': none), and the array it was made in. */
  private glassKey = 'off';
  private glassBuf: Float32Array | null = null;

  // ---- view
  private readonly canvas = $<HTMLCanvasElement>('wave-canvas');
  private readonly strip = $<HTMLCanvasElement>('wave-strip');
  private readonly fieldBox = $('wave-field-box');
  private readonly stage = $('wave-stage');
  private readonly row = $('wave-row');
  private readonly graphHost = $('wave-graph-host');
  private readonly field: FieldView;
  private readonly graph = new WaveGraph();
  private readonly camera = $('wave-camera');
  private readonly cameraCanvas = $<HTMLCanvasElement>('wave-camera-canvas');
  private readonly cameraOpen = $<HTMLCanvasElement>('wave-camera-open');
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
    this.loadPreset('strut');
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

  private get lensSpec(): Lens {
    return { ...LENS_DEFAULT, f: this.focal, taper: this.soft ? SOFT_TAPER : 0 };
  }

  private get lensGeom(): LensGeometry {
    return lensGeometry(this.lensSpec);
  }

  /** Extra time (steps × COURANT, i.e. cells) the waves take through the lens's centre: it slows them. */
  private lensDelay(): number {
    return this.lens ? (materialIndex(LENS_DEFAULT.n, this.lambdaCells) - 1) * this.lensGeom.T * this.gridHeight : 0;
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
      for (const id of ['wave-play', 'wave-step', 'wave-restart', 'wave-log', 'wave-ref', 'wave-split', 'wave-pin', 'wave-unpin', 'wave-lens', 'wave-soft', 'wave-focal', 'wave-exposure']) $<HTMLButtonElement>(id).disabled = true;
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
    // The new grid's glass texture is empty; the mask pass draws the lens again for it.
    this.glassKey = 'off';
    this.glassBuf = null;
    this.reference = null;
    this.split = null;
    this.star = null;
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
    const travel = Math.hypot(this.screenX * H + PML_CELLS, H) + (RAMP_PERIODS + 1) * this.lambdaCells + this.lensDelay();
    this.settleUntil = this.tank.time + travel;
    if (this.tank.steps === 0) {
      this.arriveAt = this.screenX * H + PML_CELLS + RAMP_PERIODS * this.lambdaCells + this.lensDelay();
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
    this.settleUntil = Math.max(this.settleUntil, this.tank.time + Math.hypot(dx, H) + this.lensDelay() + this.lambdaCells);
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
      const g = { nx: tank.nx, ny: tank.ny, pml: PML_CELLS, height: tank.height };
      const spec = this.lensSpec;
      // The stops are drawn into the mask with the shapes, but are not shapes (they can't be edited or counted).
      const mask = rasterize(this.lens ? this.shapes.concat(lensStops(spec)) : this.shapes, g);
      // The soft edges: the stops fade in toward the opening's edges (nothing for hard edges).
      if (this.lens) rasterizeTaper(spec, g, this.lambdaCells, mask);
      tank.setMask(mask);
      // The glass depends only on the grid, the wavelength and the focal length: dragging a shape reuses it.
      const key = this.lens ? `${tank.nx}x${tank.ny} ${this.lambdaCells} ${this.focal}` : 'off';
      if (key !== this.glassKey) {
        if (this.lens) this.glassBuf = rasterizeGlass(spec, g, this.lambdaCells, this.glassBuf ?? undefined);
        else this.glassBuf?.fill(0);
        tank.setGlass(this.glassBuf ?? new Float32Array(tank.nx * tank.ny));
        this.glassKey = key;
      }
      this.dirty.mask = false;
      this.dirty.field = true;
    }
    if (this.dirty.ref) {
      if (this.lens) {
        // The star and the spike: always worked out with the lens, for the camera image and the readout.
        const args = [this.lensSpec, this.lambda, this.screenX, this.gridHeight, this.gridHeight] as const;
        this.split = lensSplit(this.shapes, ...args);
        this.star = this.split?.star ?? lensSplit([], ...args)!.star;
        this.reference = null;
      } else {
        this.split = null;
        this.star = null;
        this.reference = this.showRef ? shadowReference(this.shapes, this.lambda, this.screenX, this.gridHeight) : null;
      }
      this.dirty.ref = false;
      this.renderLegend();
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
      st.lens = this.lens ? 'on' : 'off';
      st.split = this.showingSplit() ? 'on' : 'off';
      st.camera = this.camera.hidden ? 'off' : 'on';
      st.lensF = this.focal.toFixed(4);
      st.lensD = LENS_DEFAULT.D.toFixed(4);
      st.soft = this.lens ? (this.soft ? 'on' : 'off') : '';
      st.exposure = String(Math.round(this.exposure));
      st.tube = (this.params.tube / this.lambda).toFixed(2);
      st.lambda = this.lambda.toFixed(5);
      st.starPeak = this.lens ? this.starPeak().toFixed(3) : '';
      st.screenX = this.screenX.toFixed(4);
      st.focusX = this.lens ? this.lensGeom.xF.toFixed(4) : '';
      const { data } = this.measured();
      st.axis = data ? sampleAt(data, this.axisY()).toFixed(3) : '';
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

  /** The preset's shapes; with the lens on, a wide strut or block stands further left, in front of the lens. */
  private presetShapes(id: PresetId): Shape[] {
    const spec = this.lensSpec;
    return buildPreset(id, this.params, this.lens ? spec.x0 - spec.stopDepth : Infinity);
  }

  private loadPreset(id: PresetId): void {
    // With the lens on, Strut brings a thin tube, whose spike reaches across the screen.
    if (id === 'strut' && this.lens) this.thinTube();
    this.preset = id;
    this.lastPreset = id;
    this.selected = -1;
    this.setShapes(this.presetShapes(id));
    this.buildPresetSliders();
  }

  /** Make the Strut preset's tube thin (THIN_TUBE_L), keeping its width from before the lens to put back later. */
  private thinTube(): void {
    if (this.tubeBeforeLens === null) this.tubeBeforeLens = this.params.tube;
    this.params = { ...this.params, tube: THIN_TUBE_L * this.lambda };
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
    // Compare with the preset as tidy() leaves it: its barriers can be clamped (e.g. the slits' tall bars).
    if (this.preset && !sameShapes(this.shapes, this.presetShapes(this.preset).map((s) => this.tidy(s)))) {
      this.preset = null;
      this.buildPresetSliders();
    }
    if (this.selected >= this.shapes.length) this.selected = this.shapes.length - 1;
    const after = xExtent(this.shapes);
    // Keep the screen right of every obstruction (and of the lens).
    if (this.screenX < this.screenMin()) this.screenX = this.screenMin();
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

  /** Leftmost place for the screen: right of every obstruction, and of the lens when it is on. */
  private screenMin(): number {
    const ext = xExtent(this.shapes);
    const lo = Math.max(ext ? ext[1] + 0.01 : 0.05, this.lens ? this.lensGeom.xv + 0.01 : 0);
    return Math.min(lo, ASPECT - 0.005);
  }

  private setScreen(x: number): void {
    const next = clamp(x, this.screenMin(), ASPECT - 0.005);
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
    // The glass's index and face are designed for the wavelength in cells.
    if (this.lens) this.dirty.mask = true;
    this.renderControls();
    this.schedule();
  }

  /** Put the lens in (the screen moves to its focus) or take it out (the screen goes back). */
  private setLens(on: boolean): void {
    if (on === this.lens) return;
    this.lens = on;
    if (on) {
      // A thin strut, as real ones are beside the opening, and the log scale that shows its faint spike.
      if (this.preset === 'strut') this.thinTube();
      this.logBeforeLens = this.log;
      this.log = true;
    } else {
      if (this.tubeBeforeLens !== null) this.params = { ...this.params, tube: this.tubeBeforeLens };
      if (this.logBeforeLens !== null) this.log = this.logBeforeLens;
      this.tubeBeforeLens = null;
      this.logBeforeLens = null;
    }
    const spec = this.lensSpec;
    let fromX = Math.min(spec.x0 - spec.stopDepth, xExtent(this.shapes)?.[0] ?? Infinity);
    // A wide strut or block moves in front of the lens (and back when it goes).
    if (this.preset) {
      const next = this.presetShapes(this.preset).map((s) => this.tidy(s));
      if (!sameShapes(this.shapes, next)) {
        this.shapes = next;
        fromX = Math.min(fromX, xExtent(next)?.[0] ?? Infinity);
      }
    }
    if (on) {
      this.screenBeforeLens = this.screenX;
      this.screenX = clamp(this.lensGeom.xF, this.screenMin(), ASPECT - 0.005);
    } else {
      this.screenX = clamp(this.screenBeforeLens ?? 0.85 * ASPECT, this.screenMin(), ASPECT - 0.005);
      this.screenBeforeLens = null;
    }
    this.editMeasure(fromX);
    this.dirty.mask = this.dirty.ref = this.dirty.graph = true;
    this.renderControls();
    this.schedule();
  }

  /** Soft or hard edges: the stops are redrawn, and the star, the spike and the camera images worked out again. */
  private setSoft(on: boolean): void {
    if (on === this.soft) return;
    this.soft = on;
    const spec = this.lensSpec;
    if (this.lens) {
      this.editMeasure(spec.x0 - spec.stopDepth);
      this.dirty.mask = this.dirty.ref = this.dirty.graph = true;
    }
    this.renderControls();
    this.schedule();
  }

  /** A new focal length: the lens is redrawn and the screen moves to the new focus. */
  private setFocal(f: number): void {
    const next = clamp(f, FOCAL.min, FOCAL.max);
    if (Math.abs(next - this.focal) < 1e-9) return;
    this.focal = next;
    const spec = this.lensSpec;
    if (this.lens) this.screenX = clamp(this.lensGeom.xF, this.screenMin(), ASPECT - 0.005);
    this.editMeasure(spec.x0 - spec.stopDepth);
    this.dirty.mask = this.dirty.ref = this.dirty.graph = true;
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
    $('wave-split').addEventListener('click', () => {
      this.showSplit = !this.showSplit;
      this.dirty.graph = true;
      this.renderControls();
      this.schedule();
    });
    $('wave-lens').addEventListener('click', () => this.setLens(!this.lens));
    $('wave-soft').addEventListener('click', () => this.setSoft(!this.soft));
    const exposure = $<HTMLInputElement>('wave-exposure');
    exposure.addEventListener('input', () => {
      this.exposure = logVal(Number(exposure.value), EXPOSURE.min, EXPOSURE.max);
      this.renderControls();
      this.dirty.graph = true;
      this.schedule();
    });
    const focal = $<HTMLInputElement>('wave-focal');
    focal.addEventListener('input', () => this.setFocal(FOCAL.min + ((FOCAL.max - FOCAL.min) * Number(focal.value)) / SLIDER_MAX));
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
    this.setShapes(this.presetShapes(id));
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
    return this.pinName() + (this.lens ? ' · lens' : '');
  }

  private pinName(): string {
    const L = this.lambda;
    const sel = this.shapes[this.selected];
    const only = this.shapes.length === 1 ? this.shapes[0] : undefined;
    if (this.preset === 'strut') return `strut ${inL(this.params.tube / L)} wide`;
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
    const shown = this.preset ?? this.lastPreset;
    $('wave-preset-note').textContent = PRESET_NOTES[shown] + (this.lens && shown === 'strut' ? STRUT_LENS_NOTE : '');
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
    // With the lens the reference gives way to the star-and-spike split.
    $('wave-ref').hidden = this.lens;
    $('wave-split').setAttribute('aria-pressed', String(this.showSplit));
    this.camera.hidden = !this.lens;
    $('wave-lens').setAttribute('aria-pressed', String(this.lens));
    const soft = $('wave-soft');
    soft.hidden = !this.lens;
    soft.setAttribute('aria-pressed', String(this.soft));
    const ex = $<HTMLInputElement>('wave-exposure');
    const epos = String(logPos(this.exposure, EXPOSURE.min, EXPOSURE.max));
    if (ex.value !== epos) ex.value = epos;
    const etext = `×${fmtExposure(this.exposure)}`;
    $('wave-exposure-value').textContent = etext;
    ex.setAttribute('aria-valuetext', `exposure ${fmtExposure(this.exposure)} times the star's peak`);
    $('wave-focal-control').hidden = !this.lens;
    const focal = $<HTMLInputElement>('wave-focal');
    const fpos = String(Math.round(((this.focal - FOCAL.min) / (FOCAL.max - FOCAL.min)) * SLIDER_MAX));
    if (focal.value !== fpos) focal.value = fpos;
    const ftext = inL(this.focal / L);
    $('wave-focal-value').textContent = ftext;
    focal.setAttribute('aria-valuetext', `focal length ${ftext.replace('λ', 'wavelengths')}`);
    const lensNote = $('wave-lens-note');
    lensNote.textContent = this.lens
      ? `Focus ${ftext} behind the lens; the screen starts at the focal plane, and you can drag it either side.`
      : '';
    lensNote.hidden = !this.lens;
    $<HTMLButtonElement>('wave-unpin').disabled = this.pins.length === 0;
    this.renderOverlay();
    this.renderLegend();
    this.renderReadout();
  }

  private renderOverlay(): void {
    const L = this.lambda;
    let text: string;
    if (this.lens) {
      const spec = this.lensSpec;
      const { xF } = this.lensGeom;
      this.field.setLens({ outline: lensOutline(spec), stops: lensStops(spec), soft: taperBands(spec), focus: [xF, 0] });
      const off = this.screenX - xF;
      text = Math.abs(off) < L / 4 ? 'screen · at the focus' : `screen · ${inL(Math.abs(off) / L)} ${off < 0 ? 'before' : 'past'} the focus`;
    } else {
      this.field.setLens(null);
      const ext = xExtent(this.shapes);
      const dist = ext ? (this.screenX - ext[1]) / L : null;
      text = dist !== null ? `screen · ${inL(dist)} away` : 'screen';
    }
    this.field.render(this.shapes, this.selected, this.screenX, text);
  }

  /** What the spread light comes from, for the legend and the text: the strut, or the obstructions. */
  private spreader(): string {
    return this.preset === 'strut' ? 'the strut' : this.shapes.length === 1 ? 'the obstruction' : 'the obstructions';
  }

  /** "the strut spreads", "the obstructions spread". */
  private spreads(): string {
    const who = this.spreader();
    return `${who} ${who.endsWith('s') ? 'spread' : 'spreads'}`;
  }

  /**
   * The star-and-spike split applies: something stands inside the lens's
   * opening (a strut, a block) and nothing reaches past its edge. A slit's or
   * an edge's barrier reaches past it and sets the opening itself, so there
   * is no star to split off, and no spike.
   */
  private splitApplies(): boolean {
    if (!this.lens || !this.split) return false;
    const { across, inside, covered } = this.acrossLens();
    return !covered && across.length > 0 && inside.length === across.length;
  }

  private showingSplit(): boolean {
    return this.showSplit && this.splitApplies();
  }

  private renderLegend(): void {
    // The split is worked out with the reference, after the controls: its toggle is shown here.
    $('wave-split').hidden = !this.splitApplies();
    const items: string[] = [];
    if (this.lens) {
      items.push(`<span><i class="swatch measured"></i>Measured: all the light on the screen (simulation)</span>`);
      if (this.showingSplit()) {
        items.push(`<span class="legend-star"><i class="swatch star"></i>The star: the lens with nothing in the way</span>`);
        items.push(`<span class="legend-spike"><i class="swatch spike"></i>The spike: the light ${this.spreads()}</span>`);
      }
    } else {
      items.push(`<span><i class="swatch measured"></i>Measured (simulation)</span>`);
      if (this.showRef) items.push(`<span><i class="swatch reference"></i>Shadow-only reference</span>`);
    }
    this.pins.forEach((p, k) => items.push(`<span><i class="swatch pin-${k + 1}"></i>Pinned: ${escapeHtml(p.label)}</span>`));
    $('wave-legend').innerHTML = items.join('');
  }

  // ---------------------------------------------------------------- graph and readout

  /** Height of the readout's axis: the selected circle's or small shape's centre, else the centre line. */
  private axisY(): number {
    // With the lens, the star's dot is on the lens's axis.
    if (this.lens) return 0;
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
      star: this.showingSplit() ? this.split!.star : null,
      spike: this.showingSplit() ? this.split!.spike : null,
      pins: this.pins,
      axisY: this.axisY(),
      hoverY: this.hoverY,
      log: this.log,
      lambda: this.lambda,
    });
    // With the lens the strip is exposed like the camera image (the open lens's peak just white at ×1); without
    // it, the strip keeps its gamma curve.
    drawStrip(this.strip, data, settled, this.lens ? { exposure: this.exposure, peak: this.starPeak() } : undefined);
    this.drawCamera(data, settled);
    this.renderHoverTip(data);
    this.renderReadout();
  }

  /** The open lens's peak (the star's), the camera's and the strip's white at ×1; 1 without it. */
  private starPeak(): number {
    let peak = 0;
    if (this.star) for (const v of this.star) peak = Math.max(peak, v);
    return peak > 0 ? peak : 1;
  }

  /** The camera images (lens on): the lens alone, and the measured curve across the strut with the lens's own dot along it. */
  private drawCamera(data: Float32Array | null, settled: boolean): void {
    if (!this.lens) return;
    const open = this.cameraOpen;
    const c = this.cameraCanvas;
    for (const cv of [open, c]) {
      if (cv.width !== CAMERA_PX || cv.height !== CAMERA_PX) {
        cv.width = CAMERA_PX;
        cv.height = CAMERA_PX;
      }
    }
    const star = this.star;
    if (!star) return;
    const peak = this.starPeak();
    // Both on the same scale and exposure, the open lens's peak just white at ×1: the strut dims the dot as well as
    // adding the spike. The middle of the screen, 20 λ across (all of it at long wavelengths), so the dot isn't lost.
    const half = Math.min(0.5, CAMERA_HALF_L * this.lambda);
    drawCameraImage(open, star, star, true, peak, half, this.exposure);
    this.renderCameraText(star, half);
    if (!data) {
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, c.width, c.height);
      }
      return;
    }
    drawCameraImage(c, data, star, settled, peak, half, this.exposure);
  }

  /** The camera's labels, its pink bracket along the spike, and its caption, for what stands in front of the lens. */
  private renderCameraText(star: Float64Array, half: number): void {
    const { across, inside, covered } = this.acrossLens();
    const spiked = this.splitApplies();
    const strut = spiked && this.preset === 'strut';
    const p = this.preset;
    const label = covered
      ? 'No light gets through'
      : across.length === 0
        ? 'Nothing in the way'
        : strut
          ? 'With the strut'
          : p === 'slit'
            ? 'With the slit'
            : p === 'double' || p === 'grating'
              ? 'With the slits'
              : p === 'edge'
                ? 'With the edge'
                : across.length === 1
                  ? 'With the obstruction'
                  : 'With the obstructions';
    $('wave-camera-label').textContent = label;
    const span = inL((2 * half) / this.lambda);
    const face = `The sensor face-on, ${span} across, exposed ×${fmtExposure(this.exposure)}.`;
    const high = this.exposure >= 1000;
    const edges = this.soft
      ? high
        ? 'At this high exposure even the soft-edged lens’s own faint wings show, in both images.'
        : 'The soft-edged opening adds no cross of its own, so the lens alone gives a clean dot.'
      : 'With hard edges the opening adds a cross of its own, in both images: turn Soft edges on to lose it.';
    const what = strut ? 'the strut' : inside.length === 1 ? 'the obstruction' : 'the obstructions';
    const What = `${what.charAt(0).toUpperCase()}${what.slice(1)} ${inside.length === 1 ? 'spreads' : 'spread'} light up and down`;
    const ratio = this.spikeOverWings();
    const where = this.spikeWhere();
    let caption: string;
    if (covered) caption = `${face} An obstruction covers the whole lens, so no light reaches the sensor.`;
    else if (across.length === 0)
      caption = `${face} Nothing is in the way, so both images are the same: ${this.soft ? (high ? 'a dot, with the lens’s own faint wings showing at this high exposure.' : 'a clean dot.') : 'the dot, with the cross the opening’s hard edges make.'}`;
    else if (spiked) {
      const cut = `${face} The tank is a cut across ${what}${strut ? '' : ' (it runs out of the page, like a strut)'}: its screen is the line down the middle of the right-hand image, with the light it measures. `;
      let line: string;
      if (this.exposure * this.spikeShare() < 0.1)
        line = `${What}, but at this low exposure that spike is too faint to see, as in a short exposure: raise it.`;
      else if (!this.soft && ratio !== null && ratio < 3)
        line = `${What}, but with hard edges that line is lost in the cross the opening makes of its own, in both images: turn Soft edges on.`;
      else
        line =
          `${What}, so a ${where.long ? 'long' : 'short'} line runs through the dot at right angles to ${strut ? 'the strut' : 'it'}, marked in pink: the spike. ` +
          (strut && where.long && this.soft ? 'The thin dark gaps beside the dot are where the strut’s light and the dot’s cancel. ' : '') +
          edges;
      caption = cut + line;
    } else
      caption =
        `${face} The tank is a cut across the barrier (it runs out of the page): its screen is the line down the middle of the right-hand image. ` +
        'Here the barrier reaches past the lens’s edge and sets the opening itself, so the image is its pattern, focused: there is no separate spike.';
    $('wave-camera-caption').textContent = caption;

    // The pink bracket beside the dot, as long as the spike's bright middle (out to its first dark fringe).
    const bracket = $('wave-camera-reach');
    const tag = $('wave-camera-spike-tag');
    bracket.hidden = tag.hidden = !spiked;
    for (const el of this.camera.querySelectorAll<HTMLElement>('.wave-camera-strut')) el.hidden = !strut;
    if (spiked && this.split) {
      const sp = this.split.spike;
      const n = sp.length;
      let k = Math.floor(n / 2);
      while (k + 1 < n && sp[k + 1] <= sp[k]) k++;
      // Kept short of the top, so the label fits above it, and long enough to see when the spike is short.
      const reach = clamp(((k + 0.5) / n - 0.5) / half, 0.2, 0.75);
      const sb = centralBand(star, star.length / 2 - 0.5, STAR_TOL);
      const dot = sb.rightRow !== null ? Math.min((sb.rightRow + 0.5 - star.length / 2) / star.length / half, 0.5) : 0.1;
      const top = 50 * (1 - reach);
      bracket.style.top = `${top}%`;
      bracket.style.height = `${100 * reach}%`;
      bracket.style.left = `calc(${50 * (1 + dot)}% + 3px)`;
      // Above the bracket's top, against the right edge (the label is wider than the room beside the bracket).
      tag.style.left = 'auto';
      tag.style.right = '5px';
      tag.style.top = `max(4px, calc(${top}% - 1.6em))`;
      tag.textContent = strut ? 'spike ⟂ strut' : 'spike';
    }
    const w = covered
      ? 'nothing: no light gets through'
      : across.length === 0
        ? this.soft
          ? 'a clean bright dot'
          : 'a bright dot with the cross of the opening’s hard edges'
        : spiked
          ? `a bright dot with a long line through it, up and down, at right angles to ${strut ? 'the strut' : 'the obstruction'}: the spike`
          : 'the barrier’s own focused pattern, with no separate spike';
    this.cameraCanvas.setAttribute('aria-label', `The star as a camera’s sensor at the focus would see it, exposed ×${fmtExposure(this.exposure)}: ${w}.`);
    this.cameraOpen.setAttribute(
      'aria-label',
      `The star through the lens alone: ${this.soft ? 'a clean dot' : 'a dot with the cross of the opening’s hard edges'}.`,
    );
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
    if (this.showingSplit()) parts.push(`star ${sampleAt(this.split!.star, y).toFixed(2)}`, `spike ${sampleAt(this.split!.spike, y).toFixed(3)}`);
    tip.textContent = parts.join(' · ');
    tip.hidden = false;
    tip.style.top = `${(0.5 - y) * 100}%`;
  }

  private renderReadout(): void {
    const L = this.lambda;
    const { data, settled } = this.measured();
    const lines: string[] = [];
    const ext = xExtent(this.shapes);
    if (this.lens) {
      lines.push(...this.lensReadout(data, settled));
      this.renderLensExplain();
    } else if (ext) {
      const dist = this.screenX - ext[1];
      const fr = fresnel(this.shapes, L, dist);
      const zone = fr ? { near: 'near field (Fresnel)', between: 'between near and far', far: 'far field (Fraunhofer)' }[fr.zone] : '';
      lines.push(
        `Screen ${inL(dist / L)} from the obstructions` +
          (fr ? ` · Fresnel number ${fr.number < 0.1 ? fr.number.toFixed(3) : fr.number.toFixed(2)} for a size of ${inL(fr.size / L)}: ${zone}.` : '.'),
      );
    }
    if (data && !this.lens) {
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
    // Lens lines may name a curve in its colour: {star|…} and {spike|…}.
    $('wave-readout').innerHTML = lines.map((l) => `<span>${colourise(escapeHtml(l))}</span>`).join('');
    if (!this.lens) $('wave-lens-explain').hidden = true;

    let note = '';
    this.refRms = null;
    if (!this.tank) note = '';
    else if (!data) note = 'Waiting for the first waves to reach the screen…';
    else if (!settled) note = 'Settling: the pattern is still adjusting to the last change (the curve is faded until it has).';
    else if (this.lens && !this.split && !this.acrossLens().covered)
      note = 'Something reaches into the lens, so the star and the spike are not worked out (that covers only obstructions in front of the lens): make it smaller or move it left.';
    else if (this.lens && this.split) {
      // How closely the simulation follows the calculated star-plus-spike (for the smoke test); no note: the curves speak.
      let se = 0;
      let sr = 0;
      for (let k = 0; k < data.length; k++) {
        se += (data[k] - this.split.total[k]) ** 2;
        sr += this.split.total[k] ** 2;
      }
      this.refRms = sr > 0 ? Math.sqrt(se / sr) : null;
      if (this.showingSplit() && !this.log && this.spikeShare() < 0.15)
        note = `On this linear scale the spike is a low, wide hump (beside the dot it is ${pct(this.spikeShare())} as bright as the star’s centre): turn on Log scale to see how far it reaches.`;
    } else if (this.reference) {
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

  /**
   * The spike where it shows, beside the dot (outside the star's dark fringes),
   * as a share of the star's peak; 0 if there is no split. (Under the dot the
   * spike is light the strut takes out of the star, not light it adds.)
   */
  private spikeShare(): number {
    if (!this.split) return 0;
    const { star, spike } = this.split;
    const n = star.length;
    const band = centralBand(star, n / 2 - 0.5, STAR_TOL);
    const lo = band.leftRow ?? -1;
    const hi = band.rightRow ?? n;
    let a = 0;
    let b = 0;
    for (let k = 0; k < n; k++) {
      b = Math.max(b, star[k]);
      if (k <= lo || k >= hi) a = Math.max(a, spike[k]);
    }
    return b > 0 ? a / b : 0;
  }

  /**
   * The spike against the open lens's own wings, away from the dot (beyond
   * three times the star's first dark fringe, to the screen's ends): the
   * spike's total light there over the star's. Null without a split.
   */
  private spikeOverWings(): number | null {
    if (!this.split) return null;
    const { star, spike } = this.split;
    const n = star.length;
    const band = centralBand(star, n / 2 - 0.5, STAR_TOL);
    const r = band.rightRow !== null ? 3 * (band.rightRow + 0.5 - n / 2) : n / 8;
    let a = 0;
    let b = 0;
    for (let k = 0; k < n; k++) {
      if (Math.abs(k + 0.5 - n / 2) < r) continue;
      a += spike[k];
      b += star[k];
    }
    return a > 0 && b > 0 ? a / b : null;
  }

  /**
   * How far the light one obstruction inside the opening spreads lands from
   * the dot's centre (its first dark fringe, f·tanθ with sinθ = λ/d), in field
   * units; Infinity past a wavelength-wide obstruction. Null unless exactly one
   * obstruction stands across the lens, wholly inside it.
   */
  private spikeReach(): number | null {
    const { across, inside } = this.acrossLens();
    if (inside.length !== 1 || across.length !== 1) return null;
    const sin = this.lambda / (inside[0][1] - inside[0][0]);
    return sin < 0.999 ? (this.lensSpec.f * sin) / Math.sqrt(1 - sin * sin) : Infinity;
  }

  /** Half the star's dot (centre to first dark fringe), in field units; null if it has none on the screen. */
  private starHalf(): number | null {
    if (!this.star) return null;
    const n = this.star.length;
    const sb = centralBand(this.star, n / 2 - 0.5, STAR_TOL);
    return sb.rightRow !== null ? (sb.rightRow + 0.5 - n / 2) / n : null;
  }

  /** Where the spike lands, for the page: "right across the screen", "much wider than the dot, out to …", "about as wide as the dot …". */
  private spikeWhere(): { text: string; long: boolean; across: boolean } {
    const reach = this.spikeReach();
    const half = this.starHalf();
    if (reach === null) return { text: 'wider than the dot, above and below it', long: true, across: false };
    if (reach > 0.5) return { text: 'above and below the dot, right across the screen', long: true, across: true };
    const out = `out to about ${inL(reach / this.lambda)} either side`;
    if (half === null || reach > 2 * half) return { text: `much wider than the dot, ${out}`, long: true, across: false };
    return { text: `only about as wide as the dot, ${out}`, long: false, across: false };
  }

  /** The spike's brightness beside the dot, in words. */
  private spikeFaintness(): string {
    const s = this.spikeShare();
    return s >= 0.1 ? 'a tenth of the dot’s brightness or more' : s >= 0.01 ? 'a few hundredths of the dot’s brightness at most' : s >= 0.001 ? 'a few thousandths of the dot’s brightness at most' : 'under a thousandth of the dot’s brightness';
  }

  /** Obstructions across the lens's opening: all of them, those wholly inside it (a strut), and whether one covers it. */
  private acrossLens() {
    const half = LENS_DEFAULT.D / 2;
    const across = blockedIntervals(this.shapes).filter(([a, b]) => b > -half && a < half);
    const inside = across.filter(([a, b]) => a > -half && b < half);
    const covered = across.some(([a, b]) => a <= -half && b >= half);
    return { across, inside, covered };
  }

  /** The plain account of what the lens shows, above the readout. */
  private renderLensExplain(): void {
    const el = $('wave-lens-explain');
    const split = this.showingSplit();
    const star = split ? ' (the {star|grey curve})' : '';
    const where = this.spikeWhere();
    const spike = split ? (where.across ? ' (the {spike|pink curve}, a wide, faint plateau)' : ' (the {spike|pink curve})') : '';
    const edges = this.soft
      ? ' The opening’s soft edges keep the dot’s own wings far fainter than the spike.'
      : ' With hard edges the opening spreads light too, giving the dot wings about as bright as the spike, so it hardly stands out: turn Soft edges on.';
    const { across, inside, covered } = this.acrossLens();
    // With hard edges a thin strut's spike is no brighter than the opening's own wings, so it is lost in their cross.
    const ratio = this.spikeOverWings();
    const lost = !this.soft && ratio !== null && ratio < 3;
    let text: string;
    if (covered) text = 'An obstruction covers the whole lens, so no light reaches the screen: move it or choose a preset.';
    else if (across.length === 0)
      text = `With nothing in the way, the lens sends all the light from straight ahead to one height on the screen: one bright dot, the star${star}. ${this.soft ? 'The opening’s soft edges keep it clean, with no wings to speak of.' : 'Its faint wings come from the opening’s hard edges.'} Choose Strut to see what a strut adds.`;
    else if (across.length > inside.length)
      text =
        'The lens sends the light from each direction to its own height on the screen. Here the barrier reaches past the lens’s edge, so it, not the lens, sets the opening: ' +
        'what lands on the screen is the barrier’s own pattern, focused, not a star with a spike. Choose Strut or Block to see a spike.';
    else if (inside.length === 1 && this.preset === 'strut')
      text =
        `We look along the strut, so it shows end-on as a circle, and the lens sends the light from each direction to its own height on the screen. ` +
        `Light that went straight past the strut lands in the middle as the bright dot: the star${star}. ` +
        `Light the strut spread sideways lands ${where.text}: the spike${spike}. A thinner strut spreads its light wider, so its spike is longer and fainter. ` +
        `It is faint, ${this.spikeFaintness()}, so a photo shows it only because the star is overexposed: the dot saturates and ` +
        (lost
          ? 'here the spike is lost in the cross the opening’s hard edges make (the camera image). Their wings are about as bright as the spike: turn Soft edges on.'
          : `the spike shows as a ${where.long ? 'long' : 'short'} line through it, at right angles to the strut (the camera image).${edges}`);
    else
      text =
        `The lens sends the light from each direction to its own height on the screen. Light that went straight past lands in the middle as the bright dot: the star${star}. ` +
        `Light ${this.spreads()} sideways lands ${where.text}: the spike${spike}.` +
        edges;
    el.innerHTML = colourise(escapeHtml(text));
    el.hidden = false;
  }

  /** The readout's lines with the lens on: where the screen is, the star, the measured dot, and the spike. */
  private lensReadout(data: Float32Array | null, settled: boolean): string[] {
    const L = this.lambda;
    const spec = this.lensSpec;
    const geo = this.lensGeom;
    const lines: string[] = [];
    const off = this.screenX - geo.xF;
    const where =
      Math.abs(off) < L / 4
        ? 'Screen at the focal plane.'
        : off < 0
          ? `Screen ${inL(-off / L)} nearer the lens than the focal plane.`
          : `Screen ${inL(off / L)} past the focal plane.`;
    lines.push(`Lens: focal length ${inL(spec.f / L)}, ${inL(spec.D / L)} across. ${where}`);
    const { across, inside, covered } = this.acrossLens();
    if (covered) return lines;
    const split = this.showingSplit();
    // The star: the lens alone.
    if (this.star) {
      const sb = centralBand(this.star, this.star.length / 2 - 0.5, STAR_TOL);
      const w = sb.leftRow !== null && sb.rightRow !== null ? `${inL((sb.rightRow - sb.leftRow) / this.star.length / L)} wide` : 'wider than the screen';
      lines.push(
        `${split ? 'The {star|star (grey)}' : 'The star'}: with nothing in the way the lens would make a dot ${w} between its dark fringes, ${sampleAt(this.star, 0).toFixed(1)}× the unobstructed light at its centre.`,
      );
    }
    if (data) {
      const onAxis = sampleAt(data, 0);
      // The soft-edged dot has no side lobe that rises 2% after its dark fringe: take its edges as the first dips below 1% of its peak.
      const band = this.soft ? dotEdges(data, data.length / 2 - 0.5) : centralBand(data, data.length / 2 - 0.5);
      const what = split ? 'All the light (black, measured)' : 'Measured';
      if (Math.max(onAxis, band.peak) < 0.05) {
        lines.push(`${what}: almost no light on the lens axis (${onAxis.toFixed(2)}×), so there is no dot to measure${settled ? '' : ' (settling)'}.`);
      } else {
        const width =
          band.leftRow !== null && band.rightRow !== null ? `${inL((band.rightRow - band.leftRow) / data.length / L)} wide` : 'wider than the screen on one side';
        const why =
          across.length > inside.length
            ? '; here the slit or edge, not the lens, sets the opening'
            : inside.length > 0
              ? `; ${this.spreader()} ${this.spreader().endsWith('s') ? 'block' : 'blocks'} part of the lens, so it is dimmer than the star alone`
              : '';
        lines.push(`${what}: ${onAxis.toFixed(1)}× the unobstructed light on the lens axis, a dot ${width}${why}${settled ? '' : ' (settling)'}.`);
      }
    }
    // One obstruction inside the opening and nothing else across it: its spread light is a spike through the dot.
    if (inside.length === 1 && across.length === 1) {
      const d = inside[0][1] - inside[0][0];
      const name = split ? 'The {spike|spike (pink)}' : 'The spike';
      const sin = L / d;
      // A tilted wave lands about f·tanθ from the axis; the screen reaches 0.5 either side of it.
      const reach = sin < 1 ? (spec.f * sin) / Math.sqrt(1 - sin * sin) : Infinity;
      const ratio = this.spikeOverWings();
      const over =
        ratio === null || ratio < 1.5
          ? ''
          : ratio >= 100
            ? ', over a hundred times as bright as the lens’s own wings there'
            : `, ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× as bright as the lens’s own wings there`;
      const share = split ? `; beside the dot it is at most ${pct(this.spikeShare())} as bright as the star’s centre${over}` : '';
      const who = this.spreader();
      // With hard edges a thin strut's spike is no brighter than the wings the opening's own edges give the dot.
      const faint =
        split && ratio !== null && ratio < 3
          ? ` That is ${ratio < 1.5 ? 'no brighter than' : 'not much brighter than'} the wings the opening’s ${this.soft ? '' : 'hard '}edges give the dot, so it hardly stands out${this.soft ? '' : ': turn Soft edges on'}.`
          : '';
      if (sin >= 0.999)
        lines.push(
          `${name}: ${who} is ${sin > 1.05 ? 'thinner than a wavelength' : 'about a wavelength wide'}, so the light it spreads covers the whole screen${share}.${faint}`,
        );
      else if (reach > 0.5) lines.push(`${name}: the light ${who} spreads reaches past the ends of the screen${share}.${faint}`);
      else {
        const half = this.starHalf();
        const wide = half === null || reach > 2 * half ? 'much wider than the dot' : 'only about as wide as the dot';
        lines.push(`${name}: the light ${who} spreads lands ${wide}, out to about ${inL(reach / L)} either side (its first dark fringe)${share}.${faint}`);
      }
    }
    return lines;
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

/** An exposure for the page: ×1, ×30, ×300, ×3000. */
const fmtExposure = (v: number) => (v < 10 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(Number(v.toPrecision(2)))));

const pct = (v: number) => (v >= 0.1 ? `${Math.round(v * 100)}%` : `${(v * 100).toPrecision(1)}%`);

/** {star|text} and {spike|text} (in escaped text) become spans in the curves' colours. */
function colourise(s: string): string {
  return s.replace(/\{(star|spike)\|([^}]*)\}/g, '<span class="c-$1">$2</span>');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
