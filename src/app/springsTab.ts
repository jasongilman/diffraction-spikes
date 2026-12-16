/**
 * The Springs tab: a field of bodies joined by springs (a mass-spring
 * lattice). Each body accelerates toward the average of its four
 * neighbours, which is the wave equation: hit one and a ring spreads out.
 * Bodies can be clamped (walls, slits); the outer edge absorbs the waves
 * (a hidden PML in front of an immovable frame) or, with Edges: Fixed,
 * reflects them.
 *
 * It owns its state and its animation loop; the page (main.ts) tells it when
 * it is shown and when the theme changes.
 */
import { LatticeGpu, unsupportedReason, type LatticeColors } from '../lattice/latticeGpu';
import { DISPLAY_SCALE, LEVELS, LEVEL_IDS, PML, type LevelId } from '../lattice/scheme';
import {
  BRUSHES,
  PRESET_IDS,
  PRESET_LABELS,
  SOURCE_X,
  clampMask,
  colOf,
  countClamped,
  gridMask,
  line,
  stamp,
  type Brush,
  type PresetId,
  type Stroke,
  type Tool,
} from '../lattice/clamps';
import { LatticeView } from '../lattice/latticeView';
import { watchSize, watchVisibility } from './lifecycle';

const SPEED = { min: 0.25, max: 4 };
/** At ×1 a ring takes this long (s) to go from the centre to the edge. */
const CENTRE_TO_EDGE_S = 4;
const MAX_STEPS_PER_FRAME = 24;
const SLIDER_MAX = 200;
/** Adaptive resolution: step Lots down to Many if frames run slower than this for a whole window. */
const MIN_FPS = 45;
const FPS_WINDOW_S = 2;
const DEFAULT_LEVEL: LevelId = 'lots';

const PRESET_NOTES: Record<PresetId, string> = {
  empty: 'No clamps: hit a body anywhere, or send a straight wave in from the left.',
  slit: 'A wall of clamped bodies with one gap. A straight wave comes in from the left; the part that gets through the gap spreads out behind it as a ring, as if the gap were a new source (Huygens’ principle). The wall reflects the rest.',
  double:
    'A wall with two gaps. Each gap sends out its own ring; where the two rings overlap they add up in some directions and cancel in others. With a steady wave instead of one pulse, that is the double-slit pattern of the Diffraction tab.',
};

const TOOL_HINTS: Record<Tool, string> = {
  hit: 'Click a body to hit it',
  clamp: 'Drag to clamp bodies',
  unclamp: 'Drag to free clamped bodies',
};

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

const logPos = (v: number, min: number, max: number) => Math.round((Math.log(v / min) / Math.log(max / min)) * SLIDER_MAX);
const logVal = (pos: number, min: number, max: number) => min * (max / min) ** (pos / SLIDER_MAX);

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.trim().replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(v, 16);
  if (!Number.isFinite(n)) return [0.5, 0.5, 0.5];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class SpringsTab {
  // ---- state
  private levelId: LevelId = DEFAULT_LEVEL;
  /** The grid was lowered automatically (only the default level is). */
  private autoLowered = false;
  private userLevel = false;
  private tool: Tool = 'hit';
  private brush: Brush = 1;
  private preset: PresetId = 'empty';
  private strokes: Stroke[] = [];
  private fixed = false;
  private paused: boolean;
  private speed = 1;
  private hits = 0;
  /** The visible field's clamps (n × n), kept in step with the strokes. */
  private visMask: Uint8Array = new Uint8Array(0);
  private clamped = 0;

  // ---- simulation and view
  private lattice: LatticeGpu | null = null;
  private readonly canvas = $<HTMLCanvasElement>('spring-canvas');
  private readonly box = $('spring-field-box');
  private readonly stage = $('spring-stage');
  private readonly view: LatticeView;
  private colors: LatticeColors = {
    zero: [0.93, 0.94, 0.96],
    crest: [0.96, 0.45, 0.19],
    trough: [0.15, 0.49, 0.88],
    obstacle: [0.1, 0.12, 0.15],
    rim: [0.49, 0.53, 0.59],
    springRest: [0.73, 0.76, 0.8],
    springTaut: [0.1, 0.12, 0.15],
  };
  private shown = false;
  /** The lattice has been created (on the first setShown(true)). */
  private started = false;
  private onScreen = true;
  private raf = 0;
  private lastFrame = 0;
  private stepCarry = 0;
  private dirty = { mask: true, field: true };
  private fps = { frames: 0, time: 0, cooldown: 0 };

  constructor(opts: { reducedMotion: boolean }) {
    this.paused = opts.reducedMotion;
    this.view = new LatticeView({
      onHit: (i, j) => this.hit(i, j),
      onStrokeStart: (x, y) => this.strokeStart(x, y),
      onStrokeMove: (x, y) => this.strokeMove(x, y),
      onStrokeEnd: () => this.strokeEnd(),
      onTogglePlay: () => this.togglePlay(),
      tool: () => this.tool,
      n: () => this.level.n,
    });
    this.box.append(this.view.element);
    this.buildControls();
    this.visMask = clampMask(this.preset, this.strokes, this.level.n);
    this.readTheme();
    this.renderControls();
    this.canvas.addEventListener('webglcontextlost', (e) => this.contextLost(e));
    this.canvas.addEventListener('webglcontextrestored', () => this.contextRestored());

    watchSize(this.box, () => this.layout());
    watchVisibility(this.stage, (v) => {
      this.onScreen = v;
      this.updateRunning();
    });
  }

  // ---------------------------------------------------------------- public

  setShown(shown: boolean): void {
    this.shown = shown;
    // The WebGL context and its textures are made the first time the tab is opened, not at page load.
    if (shown && !this.started) {
      this.started = true;
      this.initLattice();
      this.dirty.mask = true;
      this.start();
      this.renderControls();
    }
    if (shown) {
      this.layout();
      this.dirty.field = true;
      this.schedule();
    }
    this.updateRunning();
  }

  /** Re-read the theme's colours (call after the page theme changes). */
  readTheme(): void {
    const cs = getComputedStyle(document.documentElement);
    const get = (name: string) => hexToRgb(cs.getPropertyValue(name) || '#888888');
    this.colors = {
      zero: get('--wave-zero'),
      crest: get('--wave-crest'),
      trough: get('--wave-trough'),
      obstacle: get('--wave-obstacle'),
      rim: get('--spring-rim'),
      springRest: get('--spring-rest'),
      springTaut: get('--spring-taut'),
    };
    this.dirty.field = true;
    this.schedule();
  }

  // ---------------------------------------------------------------- simulation

  private get level() {
    return LEVELS[this.levelId];
  }

  private initLattice(): void {
    const gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    let reason = unsupportedReason(gl);
    if (!reason && gl) {
      try {
        this.lattice = new LatticeGpu(gl, this.level.n, this.level.dt);
      } catch (err) {
        reason = `The springs could not start here: ${(err as Error).message}`;
      }
    }
    if (reason) {
      const msg = $('spring-unsupported');
      msg.textContent = reason;
      msg.hidden = false;
      this.stage.hidden = true;
      for (const b of document.querySelectorAll<HTMLButtonElement>('#spring-controls button:not(.help-btn)')) b.disabled = true;
      $<HTMLInputElement>('spring-speed').disabled = true;
    }
  }

  /** The browser took the GPU away (backgrounded phone, GPU reset): stop, and say so until it comes back. */
  private contextLost(e: Event): void {
    e.preventDefault();
    this.lattice = null;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    const msg = $('spring-unsupported');
    msg.textContent = 'The graphics were reset by the browser; the springs will restart when they come back.';
    msg.hidden = false;
    this.renderControls();
  }

  private contextRestored(): void {
    const gl = this.canvas.getContext('webgl2');
    if (!gl || unsupportedReason(gl)) return;
    try {
      this.lattice = new LatticeGpu(gl, this.level.n, this.level.dt);
    } catch {
      return;
    }
    $('spring-unsupported').hidden = true;
    this.stepCarry = 0;
    this.dirty.mask = true;
    this.start();
    this.renderControls();
  }

  private setLevel(id: LevelId, auto = false): void {
    // Choosing a level by hand (even the one in use) keeps it: no automatic fallback.
    if (!auto) this.userLevel = true;
    if (id === this.levelId) return;
    this.levelId = id;
    this.autoLowered = auto;
    this.stepCarry = 0;
    if (this.lattice) {
      this.lattice.resize(this.level.n, this.level.dt);
      // resize() leaves an empty mask: rebuild it now, so the starting kick and steps see the clamps.
      this.rebuildMask();
      this.start();
    }
    this.view.refresh();
    this.renderControls();
    this.schedule();
  }

  /** Something to watch on a calm field: the preset's straight wave, or a hit in the middle. */
  private start(): void {
    if (this.preset === 'empty') {
      const c = Math.floor(this.level.n / 2);
      this.hit(c, c);
    } else this.pulse();
  }

  private hit(i: number, j: number): void {
    const L = this.lattice;
    if (!L) return;
    this.syncMask();
    L.hit(L.lo + i, L.lo + j, this.level.hitAmp, this.level.sigma);
    this.kicked();
  }

  /** After a kick: a kick only changes the velocities, so while paused move on one Step to show it. */
  private kicked(): void {
    this.hits++;
    if (this.paused) this.stepOnce();
    this.dirty.field = true;
    this.schedule();
  }

  /** About 1/30 s of motion (the Step button). */
  private stepOnce(): void {
    this.syncMask();
    this.advance(Math.max(1, Math.round(this.stepsPerSecond() / 30)));
  }

  /** A straight wave from near the left edge, across the whole height (and the hidden border). */
  private pulse(): void {
    const L = this.lattice;
    if (!L) return;
    this.syncMask();
    L.lineSource(L.lo + colOf(SOURCE_X, this.level.n), this.level.lineAmp, this.level.sigma);
    this.kicked();
  }

  private calm(): void {
    this.lattice?.calm();
    this.dirty.field = true;
    this.schedule();
  }

  /** Rasterise the preset and strokes for the current grid. */
  private rebuildMask(): void {
    this.visMask = clampMask(this.preset, this.strokes, this.level.n);
    this.dirty.mask = true;
    this.schedule();
  }

  /** Upload the mask now if it changed (before any kick or step, so they see the current clamps). */
  private syncMask(): void {
    const L = this.lattice;
    if (!L || !this.dirty.mask) return;
    L.setMask(gridMask(this.visMask, this.level.n, this.fixed));
    this.clamped = countClamped(this.visMask);
    this.dirty.mask = false;
    this.dirty.field = true;
    this.renderClampCount();
  }

  private advance(k: number): void {
    const L = this.lattice;
    if (!L) return;
    for (let s = 0; s < k; s++) L.step();
    if (k > 0) this.dirty.field = true;
  }

  /** Steps per second at the current speed: a ring crosses from the centre to the edge in CENTRE_TO_EDGE_S at ×1. */
  private stepsPerSecond(): number {
    return (this.speed * this.level.n) / 2 / CENTRE_TO_EDGE_S / this.level.dt;
  }

  // ---------------------------------------------------------------- clamp strokes

  private stroke: Stroke | null = null;

  private strokeStart(x: number, y: number): void {
    if (this.tool === 'hit') return;
    // Editing the clamps calms the field: the bodies stop, the clamps stay.
    this.calm();
    this.stroke = { clamp: this.tool === 'clamp', brush: this.brush, points: [[x, y]] };
    this.strokes.push(this.stroke);
    const n = this.level.n;
    stamp(this.visMask, n, colOf(x, n), colOf(y, n), this.brush, this.stroke.clamp ? 1 : 0);
    this.dirty.mask = true;
    this.schedule();
  }

  private strokeMove(x: number, y: number): void {
    const s = this.stroke;
    if (!s) return;
    const n = this.level.n;
    const [px, py] = s.points[s.points.length - 1];
    const a = [colOf(px, n), colOf(py, n)];
    const b = [colOf(x, n), colOf(y, n)];
    if (a[0] === b[0] && a[1] === b[1]) return;
    s.points.push([x, y]);
    line(a[0], a[1], b[0], b[1], (i, j) => stamp(this.visMask, n, i, j, s.brush, s.clamp ? 1 : 0));
    this.dirty.mask = true;
    this.schedule();
  }

  private strokeEnd(): void {
    this.stroke = null;
    this.renderControls();
  }

  // ---------------------------------------------------------------- loop

  private running(): boolean {
    return !!this.lattice && this.shown && this.onScreen && !this.paused && document.visibilityState !== 'hidden';
  }

  private updateRunning(): void {
    const play = $<HTMLButtonElement>('spring-play');
    play.textContent = this.paused ? 'Play' : 'Pause';
    play.setAttribute('aria-pressed', String(this.paused));
    $<HTMLButtonElement>('spring-step').disabled = !this.paused || !this.lattice;
    $('spring-status').textContent = this.lattice && this.paused ? 'Paused' : '';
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
    // A long gap is a pause (hidden tab, debugger): don't try to catch up.
    if (gap < 1) {
      this.stepCarry += Math.min(gap, 0.1) * this.stepsPerSecond();
      const k = Math.min(Math.floor(this.stepCarry), MAX_STEPS_PER_FRAME);
      this.stepCarry = Math.min(this.stepCarry - k, 1);
      this.syncMask();
      this.advance(k);
      this.watchFps(gap);
    }
    this.flush();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Step the default grid (Lots) down to Many if the frame rate stays low. */
  private watchFps(dt: number): void {
    const f = this.fps;
    if (this.userLevel || this.levelId !== 'lots') return;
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
    if (fps < MIN_FPS) {
      f.cooldown = 3;
      this.setLevel('many', true);
    }
  }

  private schedule(): void {
    if (this.raf || !this.shown) return;
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Do the pending work: upload the mask, draw. */
  private flush(): void {
    const L = this.lattice;
    if (!L) return;
    this.syncMask();
    if (this.dirty.field && this.shown) {
      const { width: w, height: h } = this.canvas;
      if (this.level.bodies) L.drawBodies(w, h, this.colors, DISPLAY_SCALE);
      else L.drawField(w, h, this.colors, DISPLAY_SCALE);
      this.dirty.field = false;
    }
    // State for the smoke test and for debugging.
    const st = this.stage.dataset;
    st.steps = String(L.steps);
    st.grid = `${L.n}x${L.n}`;
    st.level = this.levelId;
    st.clamped = String(this.clamped);
    st.hits = String(this.hits);
    st.edges = this.fixed ? 'fixed' : 'absorbing';
  }

  // ---------------------------------------------------------------- layout

  private layout(): void {
    if (!this.shown) return;
    // The content box (inside the border, which is thicker with Edges: Fixed).
    const cw = this.box.clientWidth;
    const ch = this.box.clientHeight;
    if (cw <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(cw * dpr));
    const h = Math.max(1, Math.round(ch * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.view.refresh();
    this.dirty.field = true;
    this.schedule();
  }

  // ---------------------------------------------------------------- controls

  private togglePlay(): void {
    this.paused = !this.paused;
    this.updateRunning();
  }

  private loadPreset(id: PresetId): void {
    this.preset = id;
    this.strokes = [];
    this.rebuildMask();
    this.calm();
    if (id !== 'empty') this.pulse();
    this.renderControls();
  }

  private buildControls(): void {
    const group = (hostId: string, items: readonly (string | number)[], attr: string, label: (v: string) => string, onClick: (v: string) => void) => {
      const host = $(hostId);
      for (const v of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn';
        b.setAttribute(`data-${attr}`, String(v));
        b.textContent = label(String(v));
        b.addEventListener('click', () => onClick(String(v)));
        host.append(b);
      }
    };
    group('spring-levels', LEVEL_IDS, 'spring-level', (v) => `${LEVELS[v as LevelId].label} (${LEVELS[v as LevelId].n}²)`, (v) => this.setLevel(v as LevelId));
    group('spring-presets', PRESET_IDS, 'spring-preset', (v) => PRESET_LABELS[v as PresetId], (v) => this.loadPreset(v as PresetId));
    group('spring-brushes', BRUSHES, 'spring-brush', (v) => v, (v) => {
      this.brush = Number(v) as Brush;
      this.renderControls();
    });

    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-spring-tool]')) {
      b.addEventListener('click', () => {
        this.tool = b.dataset.springTool as Tool;
        this.renderControls();
      });
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-spring-edges]')) {
      b.addEventListener('click', () => {
        // The field keeps moving: bodies that become clamped are put at rest at height 0 (setMask).
        this.fixed = b.dataset.springEdges === 'fixed';
        this.dirty.mask = true;
        this.syncMask();
        this.renderControls();
        this.schedule();
      });
    }
    $('spring-unclamp-all').addEventListener('click', () => {
      this.strokes = [];
      this.preset = 'empty';
      this.rebuildMask();
      this.calm();
      this.renderControls();
    });
    $('spring-pulse').addEventListener('click', () => this.pulse());

    const speed = $<HTMLInputElement>('spring-speed');
    speed.addEventListener('input', () => {
      this.speed = logVal(Number(speed.value), SPEED.min, SPEED.max);
      this.renderControls();
    });
    $('spring-play').addEventListener('click', () => this.togglePlay());
    $('spring-step').addEventListener('click', () => {
      if (!this.lattice) return;
      this.stepOnce();
      this.schedule();
    });
    $('spring-reset').addEventListener('click', () => this.calm());
  }

  private renderClampCount(): void {
    const k = this.clamped;
    $('spring-clamp-count').textContent = k === 0 ? 'No bodies clamped.' : `${k.toLocaleString('en-US')} ${k === 1 ? 'body' : 'bodies'} clamped.`;
  }

  private renderControls(): void {
    const pressed = (sel: string, on: (b: HTMLElement) => boolean) => {
      for (const b of document.querySelectorAll<HTMLElement>(sel)) b.setAttribute('aria-pressed', String(on(b)));
    };
    pressed('[data-spring-level]', (b) => b.dataset.springLevel === this.levelId);
    pressed('[data-spring-tool]', (b) => b.dataset.springTool === this.tool);
    pressed('[data-spring-brush]', (b) => Number(b.dataset.springBrush) === this.brush);
    pressed('[data-spring-preset]', (b) => b.dataset.springPreset === this.preset);
    pressed('[data-spring-edges]', (b) => (b.dataset.springEdges === 'fixed') === this.fixed);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-spring-brush]')) b.disabled = this.tool === 'hit' || !this.lattice;
    $<HTMLButtonElement>('spring-unclamp-all').disabled = !this.lattice || (this.strokes.length === 0 && this.preset === 'empty');

    const edited = this.strokes.length > 0 && this.preset !== 'empty';
    $('spring-preset-note').textContent = PRESET_NOTES[this.preset];
    const ed = $('spring-edited');
    ed.hidden = !edited;
    ed.textContent = `${PRESET_LABELS[this.preset]}, with your clamps.`;

    const L = this.level;
    $('spring-level-note').textContent =
      `The field is ${L.n} × ${L.n} bodies (${(L.n * L.n).toLocaleString('en-US')}), with a hidden absorbing border ${PML} bodies deep around it` +
      (this.autoLowered ? '. It was lowered from Lots automatically to keep the animation smooth on this device.' : '.');
    $('spring-hint').textContent = TOOL_HINTS[this.tool];
    this.box.classList.toggle('fixed-edges', this.fixed);
    this.box.dataset.tool = this.tool;

    const sp = $<HTMLInputElement>('spring-speed');
    const spos = String(logPos(this.speed, SPEED.min, SPEED.max));
    if (sp.value !== spos) sp.value = spos;
    const st = `×${this.speed >= 1 ? this.speed.toFixed(1) : this.speed.toFixed(2)}`;
    $('spring-speed-value').textContent = st;
    sp.setAttribute('aria-valuetext', `speed ${st.slice(1)} times`);
    this.renderClampCount();
    this.updateRunning();
  }
}
