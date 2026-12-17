/**
 * The Springs tab: a net of bodies joined by real springs, moving in the
 * plane of the screen. Each body is pulled by its four springs; the outer
 * frame holds the net stretched. Hit a body and a ring of squeezed springs
 * spreads out; grab one and pull, and let go; push a whole column for a
 * straight wave, once or continuously. With the springs' rest length above
 * zero, squeezing waves (compression) outrun sideways ones (shear). Bodies
 * can be clamped (walls, slits), hard or lined with matched dampers that
 * soak the waves up (Wall absorption); the outer edge absorbs the waves (a
 * hidden PML in front of an immovable frame) or, with Edges: Fixed,
 * reflects them.
 *
 * The net is stepped on the CPU (lattice/net.ts) and drawn with WebGL2
 * (lattice/latticeDraw.ts). The tab owns its state and its animation loop;
 * the page (main.ts) tells it when it is shown and when the theme changes.
 */
import { NetDraw, unsupportedReason, type NetColors } from '../lattice/latticeDraw';
import { SpringNet, type PulseKind, type WaveSpec } from '../lattice/net';
import {
  ABSORB_DEFAULT,
  BORDER,
  DEFAULT_LEVEL,
  LEVELS,
  LEVEL_IDS,
  REST_DEFAULT,
  REST_MAX,
  absorbFromControl,
  shearRatio,
  wallReflection,
  type LevelId,
} from '../lattice/scheme';
import {
  BRUSHES,
  PRESET_IDS,
  PRESET_LABELS,
  clampMask,
  colOf,
  countClamped,
  gridMask,
  line,
  sourceCol,
  stamp,
  type Brush,
  type PresetId,
  type Stroke,
  type Tool,
} from '../lattice/clamps';
import { LatticeView } from '../lattice/latticeView';
import { watchSize, watchVisibility } from './lifecycle';

const SPEED = { min: 0.25, max: 4 };
/** Colour boost: how much stronger than the base scale the colours are (log slider). */
const BOOST = { min: 1, max: 30, start: 4 };
/** At ×1 a compression ring takes this long (s) to go from the centre to the edge. */
const CENTRE_TO_EDGE_S = 4;
const MAX_STEPS_PER_FRAME = 12;
/** Stop stepping a frame once this much time (ms) has gone on it, so a slow device keeps drawing (the motion just runs slower). */
const STEP_BUDGET_MS = 7;
/** Below this field width (CSS px) the tab opens on Few, so the bodies stay far enough apart to see them wobble. */
const NARROW_FIELD_PX = 600;
const SLIDER_MAX = 200;
/** Enter with Grab pulls the body this far (spacings, right and up) and lets go. */
const PLUCK: [number, number] = [0.8, 0.4];

const PRESET_NOTES: Record<PresetId, string> = {
  empty: 'No clamps: hit or grab a body anywhere, or send a straight wave in from the left.',
  slit: 'A wall of clamped bodies with one gap. A straight wave comes in from the left; the part that gets through the gap spreads out behind it as a ring, as if the gap were a new source (Huygens’ principle). The wall stops the rest: a hard wall bounces it back, a soft one soaks it up (Walls).',
  double:
    'A wall with two gaps. Each gap sends out its own ring; where the two rings overlap they add up in some directions and cancel in others. Switch on a continuous wave and it settles into the double-slit pattern of the Diffraction tab: clearest on Lots, where there is room behind the wall for the beams to separate.',
};

type Cont = 'off' | PulseKind;

const TOOL_HINTS: Record<Tool, string> = {
  hit: 'Click a body to hit it',
  grab: 'Drag a body, then let go',
  clamp: 'Drag to clamp bodies',
  unclamp: 'Drag to free clamped bodies',
};

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

/** Set an element's text only if it changed (so a live region isn't re-announced for nothing). */
function setText(id: string, text: string): void {
  const e = $(id);
  if (e.textContent !== text) e.textContent = text;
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
  private tool: Tool = 'hit';
  private brush: Brush = 1;
  private preset: PresetId = 'empty';
  private strokes: Stroke[] = [];
  private fixed = false;
  private rest = REST_DEFAULT;
  private paused: boolean;
  private speed = 1;
  private boost = BOOST.start;
  /** The Wall absorption control, 0..1 (the net's absorption is absorbFromControl of it). */
  private absorb = ABSORB_DEFAULT;
  /** The continuous wave: off, push or shake, and its wavelength (bodies). */
  private cont: Cont = 'off';
  private wavelength = LEVELS[DEFAULT_LEVEL].wavelength.start;
  private hits = 0;
  private grabs = 0;
  /** The visible field's clamps (n × n), kept in step with the strokes. */
  private visMask: Uint8Array = new Uint8Array(0);
  private clamped = 0;

  // ---- simulation and view
  private net: SpringNet;
  private drawer: NetDraw | null = null;
  private readonly canvas = $<HTMLCanvasElement>('spring-canvas');
  private readonly box = $('spring-field-box');
  private readonly stage = $('spring-stage');
  private readonly view: LatticeView;
  private colors: NetColors = {
    background: [0.93, 0.94, 0.96],
    body: [1, 1, 1],
    fast: [0.85, 0.2, 0.45],
    rim: [0.49, 0.53, 0.59],
    obstacle: [0.1, 0.12, 0.15],
    spring: [0.73, 0.76, 0.8],
    squeezed: [0.96, 0.45, 0.19],
    stretched: [0.15, 0.49, 0.88],
    tilted: [0.1, 0.12, 0.15],
  };
  private shown = false;
  /** The drawing context has been created (on the first setShown(true)). */
  private started = false;
  private onScreen = true;
  private raf = 0;
  private lastFrame = 0;
  private stepCarry = 0;
  private dirty = { mask: true, field: true };

  constructor(opts: { reducedMotion: boolean }) {
    this.paused = opts.reducedMotion;
    this.net = this.makeNet();
    this.view = new LatticeView({
      onHit: (i, j) => this.hit(i, j),
      onGrabStart: (i, j) => this.grabStart(i, j),
      onGrabMove: (x, y) => this.grabMove(x, y),
      onGrabEnd: () => this.grabEnd(),
      onPluck: (i, j) => this.pluck(i, j),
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
    // The WebGL context is made the first time the tab is opened, not at page load.
    if (shown && !this.started) {
      this.started = true;
      // A narrow field (a phone) opens on Few: on Many the bodies would be too close to see them wobble.
      const w = this.box.clientWidth;
      if (w > 0 && w < NARROW_FIELD_PX && this.levelId === DEFAULT_LEVEL) {
        this.levelId = 'few';
        this.wavelength = this.level.wavelength.start;
        this.net = this.makeNet();
        this.rebuildMask();
        this.view.refresh();
      }
      this.initDraw();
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
      background: get('--wave-zero'),
      body: get('--spring-body'),
      fast: get('--spring-fast'),
      rim: get('--spring-rim'),
      obstacle: get('--wave-obstacle'),
      spring: get('--spring-rest'),
      squeezed: get('--wave-crest'),
      stretched: get('--wave-trough'),
      tilted: get('--spring-taut'),
    };
    this.dirty.field = true;
    this.schedule();
  }

  // ---------------------------------------------------------------- simulation

  private get level() {
    return LEVELS[this.levelId];
  }

  private makeNet(): SpringNet {
    const net = new SpringNet(this.level.n, { dt: this.level.dt, rest: this.rest, fixed: this.fixed, absorb: absorbFromControl(this.absorb) });
    // The source column is the straight pulses' (sourceCol), so the same on a new net.
    if (this.cont !== 'off') net.setWave(this.waveSpec(net, this.cont));
    return net;
  }

  /** The continuous wave of the given kind for net N, from the pulses' column. */
  private waveSpec(N: SpringNet, kind: PulseKind): WaveSpec {
    return { kind, wavelength: this.wavelength, amp: this.level.pulseAmp, col: N.lo + sourceCol(this.level.sigma) };
  }

  /** Switch the continuous wave (it ramps on and off over two periods). */
  private setCont(c: Cont): void {
    this.cont = c;
    this.syncMask();
    this.net.setWave(c === 'off' ? null : this.waveSpec(this.net, c));
    this.renderControls();
    this.schedule();
  }

  private initDraw(): void {
    const gl = this.canvas.getContext('webgl2', { antialias: true, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    let reason = unsupportedReason(gl);
    if (!reason && gl) {
      try {
        this.drawer = new NetDraw(gl);
      } catch (err) {
        reason = `The springs could not be drawn here: ${(err as Error).message}`;
      }
    }
    if (reason) {
      const msg = $('spring-unsupported');
      msg.textContent = reason;
      msg.hidden = false;
      this.stage.hidden = true;
      for (const b of document.querySelectorAll<HTMLButtonElement>('#spring-controls button:not(.help-btn)')) b.disabled = true;
      for (const id of ['spring-speed', 'spring-rest', 'spring-boost', 'spring-absorb', 'spring-wavelength']) $<HTMLInputElement>(id).disabled = true;
    }
  }

  /** The browser took the GPU away (backgrounded phone, GPU reset): stop, and say so until it comes back. */
  private contextLost(e: Event): void {
    e.preventDefault();
    this.drawer = null;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    const msg = $('spring-unsupported');
    msg.textContent = 'The graphics were reset by the browser; the springs will come back when they do.';
    msg.hidden = false;
    this.renderControls();
  }

  private contextRestored(): void {
    const gl = this.canvas.getContext('webgl2');
    if (!gl || unsupportedReason(gl)) return;
    try {
      this.drawer = new NetDraw(gl);
    } catch {
      return;
    }
    $('spring-unsupported').hidden = true;
    this.dirty.field = true;
    this.renderControls();
    this.schedule();
  }

  private setLevel(id: LevelId): void {
    if (id === this.levelId) return;
    this.levelId = id;
    this.stepCarry = 0;
    // Each level has its own wavelength range; the slider goes to the new level's starting value.
    this.wavelength = this.level.wavelength.start;
    this.net = this.makeNet();
    this.rebuildMask();
    this.syncMask();
    if (this.drawer) this.start();
    this.view.refresh();
    this.renderControls();
    this.schedule();
  }

  /** Something to watch on a calm field: the continuous wave if it is on, else the preset's straight wave, or a hit in the middle. */
  private start(): void {
    if (this.cont !== 'off') return;
    if (this.preset === 'empty') {
      const c = Math.floor(this.level.n / 2);
      this.hit(c, c);
    } else this.pulse('push');
  }

  private hit(i: number, j: number): void {
    if (!this.drawer) return;
    const N = this.net;
    this.syncMask();
    N.hit(N.lo + i, N.lo + j, this.level.hitAmp, this.level.sigma);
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

  /** A straight wave from near the left edge, across the whole height, moving right. */
  private pulse(kind: PulseKind): void {
    if (!this.drawer) return;
    const N = this.net;
    this.syncMask();
    N.pulse(N.lo + sourceCol(this.level.sigma), this.level.pulseAmp, this.level.sigma, kind);
    this.kicked();
  }

  // ---------------------------------------------------------------- grab

  private grabStart(i: number, j: number): void {
    if (!this.drawer) return;
    this.syncMask();
    if (this.net.grab(this.net.at(i, j))) {
      this.grabs++;
      this.schedule();
    }
  }

  /** The pointer is at normalised (x, y): pull the grabbed body toward it. */
  private grabMove(x: number, y: number): void {
    const N = this.net;
    const c = N.grabbedBody;
    if (c < 0) return;
    const n = N.n;
    const i = (c % N.nx) - N.lo;
    const j = Math.floor(c / N.nx) - N.lo;
    N.drag(x * n - (i + 0.5), y * n - (j + 0.5));
    // Paused, the body still follows the pointer (its neighbours wait for Play).
    if (!this.running()) {
      N.snapGrabbed();
      this.dirty.field = true;
    }
    this.schedule();
  }

  private grabEnd(): void {
    this.net.release();
    this.schedule();
  }

  private pluck(i: number, j: number): void {
    if (!this.drawer) return;
    this.syncMask();
    this.net.pluck(this.net.at(i, j), PLUCK[0], PLUCK[1]);
    this.grabs++;
    if (this.paused) this.stepOnce();
    this.dirty.field = true;
    this.schedule();
  }

  /** Stop every body; with `stopWave` (the Calm button) switch the continuous wave off too, else it starts again from nothing. */
  private calm(stopWave = false): void {
    this.net.calm();
    if (stopWave && this.cont !== 'off') {
      this.net.stopWave();
      this.cont = 'off';
      this.renderControls();
    }
    this.dirty.field = true;
    this.schedule();
  }

  /** Rasterise the preset and strokes for the current grid. */
  private rebuildMask(): void {
    this.visMask = clampMask(this.preset, this.strokes, this.level.n);
    this.dirty.mask = true;
    this.schedule();
  }

  /** Give the net the clamps now if they changed (before any kick or step, so they see the current clamps). */
  private syncMask(): void {
    if (!this.dirty.mask) return;
    this.net.setMask(gridMask(this.visMask, this.level.n, this.fixed), this.fixed);
    this.clamped = countClamped(this.visMask);
    this.dirty.mask = false;
    this.dirty.field = true;
    this.renderClampCount();
  }

  private advance(k: number): void {
    for (let s = 0; s < k; s++) this.net.step();
    if (k > 0) this.dirty.field = true;
  }

  /** Steps per second at the current speed: a compression ring crosses from the centre to the edge in CENTRE_TO_EDGE_S at ×1. */
  private stepsPerSecond(): number {
    return (this.speed * this.level.n) / 2 / CENTRE_TO_EDGE_S / this.level.dt;
  }

  // ---------------------------------------------------------------- clamp strokes

  private stroke: Stroke | null = null;

  private strokeStart(x: number, y: number): void {
    if (this.tool !== 'clamp' && this.tool !== 'unclamp') return;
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
    return !!this.drawer && this.shown && this.onScreen && !this.paused && document.visibilityState !== 'hidden';
  }

  private updateRunning(): void {
    const play = $<HTMLButtonElement>('spring-play');
    play.textContent = this.paused ? 'Play' : 'Pause';
    play.setAttribute('aria-pressed', String(this.paused));
    $<HTMLButtonElement>('spring-step').disabled = !this.paused || !this.drawer;
    $('spring-status').textContent = this.drawer && this.paused ? 'Paused' : '';
    if (this.running() && !this.raf) {
      this.lastFrame = 0;
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }
  }

  private frame(now: number): void {
    this.raf = 0;
    if (!this.running()) {
      // Paused (or off screen): just draw what changed.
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
      const t0 = performance.now();
      let done = 0;
      while (done < k) {
        this.net.step();
        done++;
        if (performance.now() - t0 > STEP_BUDGET_MS) break;
      }
      if (done > 0) this.dirty.field = true;
    }
    this.flush();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private schedule(): void {
    if (this.raf || !this.shown) return;
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Do the pending work: give the net its clamps, draw. */
  private flush(): void {
    const N = this.net;
    this.syncMask();
    if (this.drawer && this.dirty.field && this.shown) {
      const { width: w, height: h } = this.canvas;
      this.drawer.draw(N, w, h, this.colors, this.boost);
      this.dirty.field = false;
    }
    // State for the smoke test and for debugging.
    const v = N.visibleStats();
    const st = this.stage.dataset;
    st.steps = String(N.steps);
    st.grid = `${N.n}x${N.n}`;
    st.level = this.levelId;
    st.clamped = String(this.clamped);
    st.hits = String(this.hits);
    st.grabs = String(this.grabs);
    st.grabbed = String(N.grabbedBody >= 0);
    st.edges = this.fixed ? 'fixed' : 'absorbing';
    st.rest = this.rest.toFixed(2);
    st.absorb = String(Math.round(this.absorb * 100));
    st.wave = N.wave ? N.wave.kind : 'off';
    st.wavelength = String(this.wavelength);
    st.driving = String(N.driving);
    st.maxDisp = v.maxDisp.toFixed(4);
    st.kinetic = v.kinetic.toExponential(3);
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
    if (id !== 'empty' && this.cont === 'off') this.pulse('push');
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
        // The field keeps moving: bodies that become clamped are put at rest on their grid points.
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
    $('spring-pulse').addEventListener('click', () => this.pulse('push'));
    $('spring-shake').addEventListener('click', () => this.pulse('shake'));
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-spring-cont]')) {
      b.addEventListener('click', () => this.setCont(b.dataset.springCont as Cont));
    }
    const wl = $<HTMLInputElement>('spring-wavelength');
    wl.addEventListener('input', () => {
      const r = this.level.wavelength;
      this.wavelength = Math.min(Math.max(Math.round(Number(wl.value)), r.min), r.max);
      // Retunes a running wave in place (its phase carries on).
      if (this.cont !== 'off') this.net.setWave(this.waveSpec(this.net, this.cont));
      this.renderControls();
      this.schedule();
    });
    const ab = $<HTMLInputElement>('spring-absorb');
    ab.addEventListener('input', () => {
      // The field keeps moving: only the walls' dampers change.
      this.absorb = Math.min(Math.max(Number(ab.value) / 100, 0), 1);
      this.net.absorb = absorbFromControl(this.absorb);
      this.dirty.field = true;
      this.renderControls();
      this.schedule();
    });

    const rest = $<HTMLInputElement>('spring-rest');
    rest.min = '0';
    rest.max = String(REST_MAX);
    rest.step = '0.05';
    rest.addEventListener('input', () => {
      // The net stays in balance at rest for any rest length, so the field keeps moving.
      this.rest = Math.min(Math.max(Number(rest.value), 0), REST_MAX);
      this.net.rest = this.rest;
      this.renderControls();
      this.schedule();
    });

    const speed = $<HTMLInputElement>('spring-speed');
    speed.addEventListener('input', () => {
      this.speed = logVal(Number(speed.value), SPEED.min, SPEED.max);
      this.renderControls();
    });
    const boost = $<HTMLInputElement>('spring-boost');
    boost.addEventListener('input', () => {
      this.boost = logVal(Number(boost.value), BOOST.min, BOOST.max);
      this.dirty.field = true;
      this.renderControls();
      this.schedule();
    });
    $('spring-play').addEventListener('click', () => this.togglePlay());
    $('spring-step').addEventListener('click', () => {
      if (!this.drawer) return;
      this.stepOnce();
      this.schedule();
    });
    $('spring-reset').addEventListener('click', () => this.calm(true));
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
    const clampTool = this.tool === 'clamp' || this.tool === 'unclamp';
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-spring-brush]')) b.disabled = !clampTool || !this.drawer;
    $<HTMLButtonElement>('spring-unclamp-all').disabled = !this.drawer || (this.strokes.length === 0 && this.preset === 'empty');

    const edited = this.strokes.length > 0 && this.preset !== 'empty';
    $('spring-preset-note').textContent = PRESET_NOTES[this.preset];
    const ed = $('spring-edited');
    ed.hidden = !edited;
    ed.textContent = `${PRESET_LABELS[this.preset]}, with your clamps.`;

    const L = this.level;
    $('spring-level-note').textContent = `The field is ${L.n} × ${L.n} bodies (${(L.n * L.n).toLocaleString('en-US')}), ${
      this.fixed ? 'held at its edge by the fixed frame.' : `with a hidden absorbing border ${BORDER} bodies deep around it.`
    }`;
    $('spring-hint').textContent = TOOL_HINTS[this.tool];
    this.box.classList.toggle('fixed-edges', this.fixed);
    this.box.dataset.tool = this.tool;

    const rest = $<HTMLInputElement>('spring-rest');
    if (Number(rest.value) !== this.rest) rest.value = String(this.rest);
    const ratio = shearRatio(this.rest);
    $('spring-rest-value').textContent = this.rest.toFixed(2);
    rest.setAttribute('aria-valuetext', `rest length ${this.rest.toFixed(2)} of the spacing`);
    $('spring-rest-note').textContent =
      this.rest === 0
        ? 'Zero-length springs: sideways waves travel as fast as squeezing ones.'
        : `Sideways waves travel at ${ratio.toFixed(2)} × the speed of squeezing ones (along the rows and columns).`;

    const sp = $<HTMLInputElement>('spring-speed');
    const spos = String(logPos(this.speed, SPEED.min, SPEED.max));
    if (sp.value !== spos) sp.value = spos;
    const st = `×${this.speed >= 1 ? this.speed.toFixed(1) : this.speed.toFixed(2)}`;
    $('spring-speed-value').textContent = st;
    sp.setAttribute('aria-valuetext', `speed ${st.slice(1)} times`);
    const bo = $<HTMLInputElement>('spring-boost');
    const bpos = String(logPos(this.boost, BOOST.min, BOOST.max));
    if (bo.value !== bpos) bo.value = bpos;
    const bt = `×${this.boost < 10 ? this.boost.toFixed(1) : this.boost.toFixed(0)}`;
    $('spring-boost-value').textContent = bt;
    bo.setAttribute('aria-valuetext', `colour boost ${bt.slice(1)} times`);

    const ab = $<HTMLInputElement>('spring-absorb');
    const apos = String(Math.round(this.absorb * 100));
    if (ab.value !== apos) ab.value = apos;
    $('spring-absorb-value').textContent = `${apos}%`;
    ab.setAttribute('aria-valuetext', `wall absorption ${apos} percent`);
    const back = Math.round(wallReflection(this.net.absorb) * 100);
    setText(
      'spring-absorb-note',
      this.absorb === 0
        ? 'Hard walls: every wave that reaches a clamped body bounces back.'
        : `${this.absorb === 1 ? 'Soft walls' : 'Part soft walls'}: about ${back}% of a straight wave meeting one head-on bounces back (waves hitting it at a slant, more).`,
    );
    const chip = $('spring-legend-clamp');
    chip.classList.toggle('soft', this.absorb > 0);
    setText('spring-legend-clamp-text', this.absorb === 0 ? 'Clamped (hard wall)' : this.absorb >= 0.9 ? 'Clamped (soft wall)' : 'Clamped (part soft wall)');

    pressed('[data-spring-cont]', (b) => b.dataset.springCont === this.cont);
    const wl = $<HTMLInputElement>('spring-wavelength');
    const r = L.wavelength;
    if (wl.min !== String(r.min)) wl.min = String(r.min);
    if (wl.max !== String(r.max)) wl.max = String(r.max);
    if (Number(wl.value) !== this.wavelength) wl.value = String(this.wavelength);
    $('spring-wavelength-value').textContent = `${this.wavelength} bodies`;
    wl.setAttribute('aria-valuetext', `wavelength ${this.wavelength} bodies`);
    // One swing of the column, in seconds at the current speed (n/8 time units a second at ×1).
    const K = this.cont === 'shake' ? 1 - this.rest : 1;
    const omega = 2 * Math.sqrt(K) * Math.sin(Math.PI / this.wavelength);
    const secs = (2 * Math.PI) / omega / (this.stepsPerSecond() * L.dt);
    // (Only rewritten when it changes: it is a live region, and this runs while other sliders are dragged.)
    // The swing time, which changes as Speed or Rest length is dragged, is outside it.
    setText(
      'spring-wave-note',
      this.cont === 'off'
        ? 'Continuous wave off.'
        : `A continuous ${this.cont} wave, crests ${this.wavelength} bodies apart.${
            this.fixed ? ' With Edges: Fixed nothing can leave the box, so it builds up into large, tangled swings; switch to Absorbing for a steady wave.' : ''
          }`,
    );
    setText('spring-wave-swing', this.cont === 'off' ? '' : `One swing every ${secs.toFixed(1)} s.`);
    this.renderClampCount();
    this.updateRunning();
  }
}
