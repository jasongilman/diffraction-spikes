/**
 * <spike-telescope>: an embeddable explainer of diffraction spikes.
 *
 * Left/top: a 3D Cassegrain telescope showing how each spider vane diffracts
 * light perpendicular to itself. Right/bottom: a simulated sensor on which the
 * real point-spread function (|FFT of the pupil|²) builds up photon by photon.
 *
 * See docs/ARCHITECTURE.md (element section) and README.md for the public API.
 */
import type { CameraPreset, PresetId, PsfOptions, TelescopeConfig, ThemeMode, ViewsMode } from '../config/types';
import { expandPairs, sanitizeConfig } from '../config/parse';
import { PRESETS } from '../config/presets';
import { distinctDirections, expectedSpikeCount } from '../physics/spikes';
import { drawPupilInset } from '../view2d/pupilInset';
import { DEFAULT_WHITE_LEVEL, SensorView } from '../view2d/sensor';
import { TelescopeScene } from '../view3d/scene';
import { PsfClient, SupersededError } from '../worker/client';
import {
  CAMERA_EXPLANATIONS,
  ControlPanel,
  type DisplayState,
  type GeometryState,
  ViewToolbar,
} from './controls';
import { Debouncer, type Disposer, mediaMatches, watchMedia, watchSize, watchVisibility } from './lifecycle';
import {
  DEFAULT_PAIRS,
  DEFAULT_PHOTON_RATE,
  GEOMETRY_ATTRIBUTES,
  type ThemeSetting,
  parseBoolAttr,
  parsePhotonRate,
  parseStretch,
  parseTheme,
  parseViews,
  resolveGeometry,
} from './resolveConfig';
import { STYLES } from './styles';

export interface ConfigChangeDetail {
  config: TelescopeConfig;
  expectedSpikes: number;
}

/** Element width (px) above which the two views sit side by side. */
const WIDE_LAYOUT_PX = 760;
/** Delay between a control change and the PSF recomputation. */
const PSF_DEBOUNCE_MS = 120;
/** Longest simulated time step per frame; avoids a photon burst after a tab switch. */
const MAX_FRAME_DT = 0.1;

// ---- Exposure. Photons arrive at a rate that grows with the exposure itself
// (dN/dt = RAMP·N, capped at the photon-rate attribute), so the count grows
// geometrically: ~1e3 → ~1e6 in 3 s, then on toward 1e7+ at the capped rate.
// Every photon is still drawn from the real PSF; only the speed changes.
/** Photons in the opening burst of a fresh exposure. */
const START_PHOTONS = 1_000;
/** Exposure growth rate while ramping: ×10 per second. */
const RAMP_PER_SECOND = Math.LN10;
/** When a new PSF replaces one with photons on it, start again from this deep an exposure at most. */
const MAX_REEXPOSE = 200_000;
/** Exposure shown when a new PSF arrives while paused with no photons yet. */
const STATIC_EXPOSURE = 2_000_000;
/** Cap on re-exposing a previous photon count when a new PSF arrives while paused. */
const MAX_STATIC_EXPOSURE = 3_000_000;
/**
 * Time budget for photon sampling per animation frame (ms), shared equally by
 * the instances that are currently streaming (each gets at least
 * MIN_INSTANCE_BUDGET_MS). The photon rate is throttled to fit, so a page
 * with several instances on screen stays smooth.
 */
const FRAME_BUDGET_MS = 4;
const MIN_INSTANCE_BUDGET_MS = 0.5;
const streaming = new Set<object>();
/** The exposure stops here (per-pixel counts stay far from 32-bit overflow). */
const MAX_PHOTONS = 2e9;

const DEFAULT_SOFTENING = 1;
/**
 * PSF sampling: 256 px pupil, ×2 zero padding (0.5 λ/D per pixel) and a
 * 256 px crop (±64 λ/D). The spikes of thin vanes stay bright out to ~100 λ/D
 * while the Airy halo fades as r⁻³, so a wide field shows them best; and
 * bigger pixels collect more photons each, so the spikes rise above the shot
 * noise after fewer photons.
 */
const PSF_OPTIONS: PsfOptions = { pupilSize: 256, pad: 2, cropSize: 256 };

/** Colour of the highlighted vane's diffracted light (matches the 3D view's accent). */
const HIGHLIGHT_COLOR: Record<ThemeMode, string> = { dark: '#ff5c9d', light: '#e0307a' };

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const DARK_SCHEME = '(prefers-color-scheme: dark)';

/**
 * Base class: HTMLElement in browsers, an inert stand-in elsewhere, so the
 * module (and its pure exports such as computePsf) can be imported in Node or
 * during server-side rendering. The element is only defined where
 * customElements exists (see index.ts).
 */
const ElementBase = (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) as unknown as typeof HTMLElement;

/**
 * One constructable stylesheet shared by every instance. Unlike a <style>
 * element it is not subject to a page's CSP style-src rules.
 */
let sharedSheet: CSSStyleSheet | null | undefined;
function adoptStyles(root: ShadowRoot): boolean {
  if (sharedSheet === undefined) {
    try {
      sharedSheet = 'adoptedStyleSheets' in ShadowRoot.prototype ? new CSSStyleSheet() : null;
      sharedSheet?.replaceSync(STYLES);
    } catch {
      sharedSheet = null;
    }
  }
  if (!sharedSheet) return false;
  root.adoptedStyleSheets = [sharedSheet];
  return true;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function presetGeometry(id: PresetId, fallbackPairs = DEFAULT_PAIRS): GeometryState {
  const p = PRESETS[id];
  return {
    presetId: id,
    mode: p.pairs ? 'pairs' : 'struts',
    struts: p.config.struts.map((s) => ({ ...s })),
    pairs: { ...(p.pairs ?? fallbackPairs) },
    obstruction: p.config.obstruction,
  };
}

function geometryToConfig(g: GeometryState): TelescopeConfig {
  return sanitizeConfig({
    obstruction: g.obstruction,
    struts: g.mode === 'pairs' ? expandPairs(g.pairs) : g.struts,
  });
}

const configKey = (c: TelescopeConfig) => JSON.stringify(c);
const sameConfig = (a: TelescopeConfig, b: TelescopeConfig) => configKey(a) === configKey(b);
const cloneConfig = (c: TelescopeConfig): TelescopeConfig => ({
  obstruction: c.obstruction,
  struts: c.struts.map((s) => ({ ...s })),
});

/** 1234567 → "1.2 M". */
function compact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)} k`;
  return String(Math.round(n));
}

export class SpikeTelescope extends ElementBase {
  static readonly observedAttributes = [
    ...GEOMETRY_ATTRIBUTES,
    'views',
    'controls',
    'stretch',
    'photon-rate',
    'autoplay',
    'theme',
  ];

  // ---- state (kept across disconnect/reconnect once initialised)
  private geometry: GeometryState = presetGeometry('hubble');
  private cfg: TelescopeConfig = geometryToConfig(this.geometry);
  private approximate = false;
  /** Set by the `config` property; wins over attributes until a geometry attribute changes. */
  private explicitConfig: TelescopeConfig | null = null;
  private highlight = 0;
  private camera: CameraPreset = 'default';
  private display: DisplayState = {
    stretch: 'asinh',
    softening: DEFAULT_SOFTENING,
    whiteLevel: DEFAULT_WHITE_LEVEL,
    showExpected: false,
    photonRate: DEFAULT_PHOTON_RATE,
  };
  private views: ViewsMode = 'both';
  private userPaused = false;
  private visible = true;
  private connected = false;
  /** True after the first connect: attributes have been read into the state above. */
  private initialized = false;
  private photonCarry = 0;
  /** Photon rate of the last frame (photons/s), for the exposure readout. */
  private currentRate = 0;
  /** Measured cost of sampling one photon (ns), to keep frames within budget. */
  private nsPerPhoton = 20;
  /** Config of the PSF installed in the sensor ('' = none). */
  private psfKey = '';
  private lastPupil: { pupil: Float32Array; size: number } | null = null;
  private lastFrame = 0;
  private raf = 0;
  private autoPanelOpen: boolean | null = null;
  private panelTouched = false;
  private scene3dAvailable = true;
  private attrErrors: string[] = [];
  private psfErrors: string[] = [];
  private shownErrors = '';

  // ---- parts
  private readonly root: ShadowRoot;
  private readonly badgeCount: HTMLElement;
  private readonly badgeExplain: HTMLElement;
  private readonly approxNote: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly viewsEl: HTMLElement;
  private readonly view3d: HTMLElement;
  private readonly sceneBox: HTMLElement;
  private readonly sceneHost: HTMLElement;
  private readonly sceneLabel: HTMLElement;
  private readonly sceneHint: HTMLElement;
  private readonly cameraExplain: HTMLElement;
  private readonly viewSensor: HTMLElement;
  private readonly sensorCanvas: HTMLCanvasElement;
  private readonly insetCanvas: HTMLCanvasElement;
  private readonly sensorMode: HTMLElement;
  private readonly counter: HTMLElement;
  private readonly sensorLegend: HTMLElement;
  private readonly details: HTMLDetailsElement;
  private readonly toolbar: ViewToolbar;
  private readonly sensor: SensorView;

  private panel: ControlPanel | null = null;
  private scene: TelescopeScene | null = null;
  private client: PsfClient | null = null;
  private readonly debounce = new Debouncer(PSF_DEBOUNCE_MS);
  private disposers: Disposer[] = [];

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });

    // Header: spike-count badge (live region), approximation note, status.
    const header = el('div', 'header');
    const badge = el('div', 'badge');
    badge.setAttribute('role', 'status');
    badge.setAttribute('aria-live', 'polite');
    badge.setAttribute('aria-atomic', 'true');
    badge.append('Expected spikes: ');
    this.badgeCount = el('strong');
    this.badgeExplain = el('span', 'explain');
    badge.append(this.badgeCount, ' ', this.badgeExplain);
    this.approxNote = el('span', 'approx', 'Measured from published pupil · ±1°');
    this.approxNote.hidden = true;
    this.statusEl = el('span', 'status');
    this.statusEl.setAttribute('aria-live', 'off');
    this.errorEl = el('div', 'error');
    this.errorEl.setAttribute('role', 'alert');
    this.errorEl.hidden = true;
    header.append(badge, this.approxNote, this.statusEl, this.errorEl);

    // 3D view.
    this.view3d = el('figure', 'view view-3d');
    this.sceneBox = el('div', 'scene-box');
    this.sceneBox.setAttribute('role', 'img');
    this.sceneBox.setAttribute(
      'aria-label',
      '3D model of a Cassegrain telescope, not to scale, with diffraction angles exaggerated: starlight ' +
        'passes the spider vanes and secondary mirror, reflects off the primary and secondary, and focuses ' +
        'on the sensor. Light diffracted by the highlighted vane lands on a line perpendicular to it.',
    );
    this.sceneHost = el('div', 'scene-host');
    this.sceneLabel = el('div', 'scene-label', 'Not to scale · diffraction angles exaggerated');
    this.sceneLabel.setAttribute('aria-hidden', 'true'); // already in the aria-label
    this.sceneBox.append(this.sceneHost, this.sceneLabel);
    const caption3d = el('figcaption');
    this.sceneHint = el('span', 'scene-hint', 'Inside the telescope. Drag to orbit, scroll or pinch to zoom.');
    this.cameraExplain = el('span', 'camera-explain', CAMERA_EXPLANATIONS.default);
    this.cameraExplain.setAttribute('aria-live', 'polite');
    caption3d.append(this.sceneHint, ' ', this.cameraExplain);
    this.view3d.append(this.sceneBox, caption3d);

    // Sensor view.
    this.viewSensor = el('figure', 'view view-sensor');
    const sensorBox = el('div', 'sensor-box');
    this.sensorCanvas = el('canvas', 'sensor');
    this.sensorCanvas.width = this.sensorCanvas.height = 256;
    this.sensorCanvas.setAttribute('role', 'img');
    const inset = el('div', 'pupil-inset');
    this.insetCanvas = el('canvas');
    this.insetCanvas.width = this.insetCanvas.height = 160;
    this.insetCanvas.setAttribute('aria-hidden', 'true');
    inset.append(this.insetCanvas, el('span', 'overlay-text', 'Aperture'));
    this.sensorMode = el('span', 'sensor-mode overlay-text');
    this.counter = el('span', 'photon-counter overlay-text');
    sensorBox.append(this.sensorCanvas, inset, this.sensorMode, this.counter);
    const captionSensor = el('figcaption');
    this.sensorLegend = el('span', 'sensor-legend');
    captionSensor.append(
      el(
        'span',
        '',
        'Sensor image of one star, built photon by photon. Real photos show spikes on bright stars because ' +
          'they collect so many photons that the faint spike wings rise above the noise, while the core saturates. ',
      ),
      this.sensorLegend,
      el('span', '', 'Inset: the aperture as the star sees it.'),
    );
    this.viewSensor.append(sensorBox, captionSensor);
    this.sensor = new SensorView(this.sensorCanvas);

    this.viewsEl = el('div', 'views both');
    this.viewsEl.append(this.view3d, this.viewSensor);

    // Play/pause, reset and camera presets: before the panel in DOM order.
    this.toolbar = new ViewToolbar(
      {
        onCamera: (p) => this.setCamera(p),
        onPlayToggle: () => (this.userPaused ? this.play() : this.pause()),
        onReset: () => this.reset(),
      },
      { camera: this.camera, playing: true },
    );

    // Control panel (filled on first connect).
    this.details = el('details', 'panel');
    this.details.open = true;
    this.details.append(el('summary', '', 'Controls'));
    this.details.addEventListener('toggle', () => {
      if (this.autoPanelOpen !== null && this.details.open !== this.autoPanelOpen) this.panelTouched = true;
    });

    const wrapper = el('div', 'root');
    wrapper.append(header, this.viewsEl, this.toolbar.element, this.details);
    if (!adoptStyles(this.root)) {
      // Fallback for browsers without constructable stylesheets.
      const style = el('style');
      style.textContent = STYLES;
      this.root.append(style);
    }
    this.root.append(wrapper);

    // A `config` set before the element was defined (e.g. by a framework, or
    // a script that ran before this module) is an own data property that
    // shadows the accessor: re-assign it through the setter.
    if (Object.prototype.hasOwnProperty.call(this, 'config')) {
      const self = this as unknown as { config?: TelescopeConfig };
      const value = self.config;
      delete self.config;
      if (value) this.config = value;
    }
  }

  // ------------------------------------------------------------- public API

  /** Current telescope configuration (a copy). */
  get config(): TelescopeConfig {
    if (!this.initialized) {
      return cloneConfig(this.explicitConfig ?? resolveGeometry((n) => this.getAttribute(n)).config);
    }
    return cloneConfig(this.cfg);
  }

  set config(value: TelescopeConfig) {
    const config = sanitizeConfig(value ?? {});
    this.explicitConfig = config;
    if (!this.initialized) return;
    this.approximate = false;
    this.attrErrors = [];
    this.renderErrors();
    this.setGeometry(this.customGeometry(config), { rebuildPanel: true, emit: true, immediate: true });
  }

  /** 2 × the number of distinct directions of the vanes that show in the pupil. */
  get expectedSpikes(): number {
    return expectedSpikeCount(this.config);
  }

  play(): void {
    this.userPaused = false;
    this.updateRunning();
  }

  pause(): void {
    this.userPaused = true;
    this.updateRunning();
  }

  /** Clear the photon histogram (keeps the PSF) and start a fresh exposure. */
  reset(): void {
    this.photonCarry = 0;
    this.sensor.reset();
    if (!this.userPaused) this.addPhotonsTimed(Math.min(START_PHOTONS, this.display.photonRate));
    this.renderSensor();
  }

  // -------------------------------------------------------------- lifecycle

  connectedCallback(): void {
    this.connected = true;
    if (!this.initialized) this.initialize();

    this.client = new PsfClient();
    this.disposers.push(
      watchSize(this, (w) => this.onHostResize(w)),
      watchSize(this.sceneHost, (w, h) => this.scene?.resize(w, h)),
      watchVisibility(this, (v) => {
        this.visible = v;
        this.updateRunning();
      }),
      watchMedia(DARK_SCHEME, () => this.applyTheme()),
    );

    this.applyViews(); // creates the 3D scene if shown; requests a PSF if the sensor needs one
    this.updateBadge();
    this.updateRunning();
  }

  /**
   * First connect: read attributes (or a `config` set before connection) into
   * the element's state. Later reconnects (e.g. moving the element) keep the
   * user's edits, pause state and photons.
   */
  private initialize(): void {
    this.initialized = true;
    if (this.explicitConfig) {
      this.geometry = this.customGeometry(this.explicitConfig);
      this.approximate = false;
    } else {
      this.geometry = this.attributeGeometry();
    }
    this.cfg = geometryToConfig(this.geometry);
    this.clampHighlight();

    this.display = {
      ...this.display,
      stretch: parseStretch(this.getAttribute('stretch')),
      photonRate: parsePhotonRate(this.getAttribute('photon-rate')),
    };
    this.userPaused = !parseBoolAttr(this.getAttribute('autoplay')) || mediaMatches(REDUCED_MOTION);

    this.panel = new ControlPanel(this.panelCallbacks(), {
      geometry: this.geometry,
      display: this.display,
      struts: this.cfg.struts,
      highlight: this.highlight,
    });
    this.details.append(this.panel.element);
    this.applyControlsAttr();
    this.applyDisplay();
  }

  disconnectedCallback(): void {
    this.connected = false;
    this.debounce.cancel();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const d of this.disposers) d();
    this.disposers = [];
    this.scene?.dispose();
    this.scene = null;
    this.client?.dispose();
    this.client = null;
    streaming.delete(this);
    this.dataset.running = 'false';
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (!this.initialized || oldValue === newValue) return;
    if ((GEOMETRY_ATTRIBUTES as readonly string[]).includes(name)) {
      this.explicitConfig = null;
      this.setGeometry(this.attributeGeometry(), { rebuildPanel: true, emit: true, immediate: true });
      return;
    }
    switch (name) {
      case 'views':
        this.applyViews();
        break;
      case 'controls':
        this.applyControlsAttr();
        break;
      case 'stretch':
        this.onDisplay({ ...this.display, stretch: parseStretch(newValue) });
        this.panel?.setDisplay(this.display);
        break;
      case 'photon-rate':
        this.onDisplay({ ...this.display, photonRate: parsePhotonRate(newValue) });
        this.panel?.setDisplay(this.display);
        break;
      case 'autoplay':
        if (parseBoolAttr(newValue) && !mediaMatches(REDUCED_MOTION)) this.play();
        else if (!parseBoolAttr(newValue)) this.pause();
        break;
      case 'theme':
        this.applyTheme();
        break;
    }
  }

  // ---------------------------------------------------------------- geometry

  private attributeGeometry(): GeometryState {
    const r = resolveGeometry((n) => this.getAttribute(n));
    this.attrErrors = r.errors;
    for (const e of r.errors) console.warn(`<spike-telescope>: ${e}`);
    this.renderErrors();
    this.approximate = r.approximate;
    return {
      presetId: r.presetId ?? 'custom',
      mode: r.mode,
      struts: r.config.struts,
      pairs: r.pairs,
      obstruction: r.config.obstruction,
    };
  }

  private customGeometry(config: TelescopeConfig): GeometryState {
    return {
      presetId: 'custom',
      mode: 'struts',
      struts: config.struts.map((s) => ({ ...s })),
      pairs: { ...this.geometry.pairs },
      obstruction: config.obstruction,
    };
  }

  private setGeometry(
    g: GeometryState,
    opts: { rebuildPanel: boolean; emit: boolean; immediate: boolean },
  ): void {
    this.geometry = g;
    // Custom geometry keeps whatever the caller decided (attributes may
    // customise an approximate preset); presets carry their own flag.
    if (g.presetId !== 'custom') this.approximate = PRESETS[g.presetId].approximate;
    if (opts.rebuildPanel) this.panel?.setGeometry(g, true);

    const config = geometryToConfig(g);
    const changed = !sameConfig(config, this.cfg);
    this.cfg = config;
    if (!changed && !opts.rebuildPanel) return;

    this.clampHighlight();
    this.panel?.setHighlight(config.struts, this.highlight);
    this.scene?.setConfig(config);
    this.scene?.setHighlightedStrut(this.highlight);
    this.updateBadge();
    this.updateHighlightMarks();
    if (changed) {
      this.requestPsf(opts.immediate);
      if (opts.emit) {
        this.dispatchEvent(
          new CustomEvent<ConfigChangeDetail>('config-change', {
            detail: { config: this.config, expectedSpikes: this.expectedSpikes },
            bubbles: true,
            composed: true,
          }),
        );
      }
    }
  }

  private clampHighlight(): void {
    const n = this.cfg.struts.length;
    this.highlight = n === 0 ? -1 : Math.min(Math.max(this.highlight, 0), n - 1);
  }

  private updateBadge(): void {
    const k = distinctDirections(this.cfg).length;
    this.badgeCount.textContent = String(2 * k);
    this.badgeExplain.textContent =
      k === 0
        ? '(no struts, so only rings)'
        : `= 2 × ${k} distinct strut direction${k === 1 ? '' : 's'}`;
    this.approxNote.hidden = !this.approximate;
    this.approxNote.title = this.approximate ? PRESETS.roman.description : '';
    this.sensorCanvas.setAttribute(
      'aria-label',
      `Simulated sensor image of a star showing ${2 * k} diffraction spike${2 * k === 1 ? '' : 's'}.`,
    );
  }

  /** Attribute errors and PSF errors are kept apart so each clears independently. */
  private renderErrors(): void {
    const all = [...this.attrErrors, ...this.psfErrors];
    const text = all.join(' ');
    if (text === this.shownErrors) return;
    this.shownErrors = text;
    this.errorEl.hidden = all.length === 0;
    this.errorEl.textContent = text;
  }

  // -------------------------------------------------------------------- PSF

  private requestPsf(immediate: boolean): void {
    // With the sensor hidden nothing is computed; applyViews catches up when
    // it is shown again (the installed PSF's key no longer matches).
    if (!this.client || this.views === '3d') return;
    this.setStatus('Computing…');
    if (immediate) {
      this.debounce.cancel();
      this.computePsf();
    } else {
      this.debounce.run(() => this.computePsf());
    }
  }

  private computePsf(): void {
    const client = this.client;
    if (!client) return;
    const config = this.cfg;
    client.compute(config, PSF_OPTIONS).then(
      (psf) => {
        if (client !== this.client) return;
        const sensor = this.sensor;
        const previous = sensor.photonCount;
        sensor.setPsf(psf);
        this.psfKey = configKey(config);
        this.photonCarry = 0;
        this.lastPupil = { pupil: psf.pupil, size: psf.pupilSize };
        this.drawInset();
        if (this.userPaused) {
          // While paused, show a finished exposure instead of a black frame.
          sensor.addPhotons(previous > 0 ? Math.min(previous, MAX_STATIC_EXPOSURE) : STATIC_EXPOSURE);
        } else {
          // Start the new exposure with a short burst: as deep as the previous
          // one (up to a limit), or a fresh opening burst.
          this.addPhotonsTimed(previous > 0 ? Math.min(previous, MAX_REEXPOSE) : Math.min(START_PHOTONS, this.display.photonRate));
        }
        this.renderSensor();
        this.setStatus('');
        if (this.psfErrors.length) {
          this.psfErrors = [];
          this.renderErrors();
        }
      },
      (err: unknown) => {
        if (err instanceof SupersededError || client !== this.client) return;
        this.setStatus('');
        const message = `Could not compute the sensor image: ${(err as Error)?.message ?? err}`;
        console.warn(`<spike-telescope>: ${message}`);
        this.psfErrors = [message];
        this.renderErrors();
      },
    );
  }

  private setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  // ------------------------------------------------------- animation / loop

  private get active(): boolean {
    return this.connected && this.visible && !this.userPaused;
  }

  private updateRunning(): void {
    this.toolbar.setPlaying(!this.userPaused);
    this.dataset.running = String(this.active);
    if (this.active) streaming.add(this);
    else streaming.delete(this);
    if (this.active) {
      this.scene?.start();
      if (!this.raf) {
        this.lastFrame = 0;
        this.raf = requestAnimationFrame(this.frame);
      }
    } else {
      this.scene?.stop();
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.currentRate = 0;
      this.renderCounter();
    }
  }

  /** Sample photons and keep a running estimate of the cost per photon. */
  private addPhotonsTimed(n: number): void {
    if (!(n > 0)) return;
    const t0 = performance.now();
    this.sensor.addPhotons(n);
    const ms = performance.now() - t0;
    if (n >= 20_000 && ms > 0) this.nsPerPhoton = 0.7 * this.nsPerPhoton + 0.3 * ((ms * 1e6) / n);
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.active) return;
    const dt = this.lastFrame ? Math.min((now - this.lastFrame) / 1000, MAX_FRAME_DT) : 1 / 60;
    this.lastFrame = now;
    const sensor = this.sensor;
    if (sensor.hasPsf && this.views !== '3d') {
      const N = sensor.photonCount;
      const rate = N >= MAX_PHOTONS ? 0 : Math.min(this.display.photonRate, Math.max(START_PHOTONS, N * RAMP_PER_SECOND));
      const want = rate * dt + this.photonCarry;
      let n = Math.floor(want);
      // Stay within this instance's share of the frame budget; drop the
      // excess rather than owe it.
      const budgetMs = Math.max(MIN_INSTANCE_BUDGET_MS, FRAME_BUDGET_MS / Math.max(1, streaming.size));
      const budget = Math.floor((budgetMs * 1e6) / this.nsPerPhoton);
      if (n > budget) {
        n = budget;
        this.photonCarry = 0;
      } else {
        this.photonCarry = want - n;
      }
      n = Math.min(n, MAX_PHOTONS - N);
      this.currentRate = dt > 0 ? n / dt : 0;
      if (n > 0) {
        this.addPhotonsTimed(n);
        this.renderSensor();
      }
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private renderSensor(): void {
    this.sensor.render();
    this.renderCounter();
    this.sensorMode.textContent = this.display.showExpected
      ? `Expected PSF (noise-free, ${compact(this.sensor.expectedExposure)} photons)`
      : 'Photon counts';
  }

  /** Exposure readout: photons so far and, while streaming, the current rate. */
  private renderCounter(): void {
    const n = this.sensor.photonCount;
    const rate = this.active && this.currentRate > 0 ? ` · +${compact(this.currentRate)}/s` : '';
    this.counter.textContent = `Exposure: ${n.toLocaleString('en-US')} photon${n === 1 ? '' : 's'}${rate}`;
  }

  // ---------------------------------------------------------------- display

  private applyDisplay(): void {
    const s = this.sensor;
    s.stretchMode = this.display.stretch;
    s.softening = this.display.softening;
    s.whiteLevel = this.display.whiteLevel;
    s.showExpected = this.display.showExpected;
  }

  private onDisplay(d: DisplayState): void {
    this.display = d;
    this.applyDisplay();
    this.renderSensor();
  }

  private applyControlsAttr(): void {
    const show = parseBoolAttr(this.getAttribute('controls'));
    this.details.hidden = !show;
    this.toolbar.setCompact(!show);
  }

  private applyViews(): void {
    this.views = parseViews(this.getAttribute('views'));
    const show3d = this.views !== 'sensor';
    const showSensor = this.views !== '3d';
    this.view3d.hidden = !show3d;
    this.viewSensor.hidden = !showSensor;
    this.viewsEl.classList.toggle('both', show3d && showSensor);
    this.panel?.setSections(show3d, showSensor);
    this.toolbar.setSections(show3d, showSensor);

    if (show3d && this.connected && !this.scene) {
      const scene = new TelescopeScene(this.sceneHost, {
        theme: this.resolvedTheme(),
        reducedMotion: mediaMatches(REDUCED_MOTION),
      });
      this.scene = scene;
      scene.onUnsupported = () => this.set3dAvailable(false);
      this.set3dAvailable(scene.supported);
      scene.setConfig(this.cfg);
      scene.setHighlightedStrut(this.highlight);
      scene.setCameraPreset(this.camera);
      const r = this.sceneHost.getBoundingClientRect();
      if (r.width > 0) scene.resize(r.width, r.height);
      if (this.active) scene.start();
    } else if (!show3d && this.scene) {
      this.scene.dispose();
      this.scene = null;
    }
    this.updateHighlightMarks();
    if (showSensor && this.psfKey !== configKey(this.cfg)) this.requestPsf(true);
  }

  /** Reflect whether the 3D view can render (WebGL) in its caption and controls. */
  private set3dAvailable(available: boolean): void {
    this.scene3dAvailable = available;
    this.sceneHint.textContent = available
      ? 'Inside the telescope. Drag to orbit, scroll or pinch to zoom.'
      : 'Inside the telescope (3D view unavailable: WebGL is not supported here).';
    this.cameraExplain.hidden = !available;
    this.sceneLabel.hidden = !available;
    this.panel?.set3dEnabled(available);
    this.toolbar.set3dEnabled(available);
    this.updateHighlightMarks();
  }

  /**
   * Link the views: mark the highlighted vane's spike direction at the edge of
   * the sensor image and outline the vane in the aperture inset, in the colour
   * of its diffracted light in the 3D view.
   */
  private updateHighlightMarks(): void {
    const strut = this.highlight >= 0 ? this.cfg.struts[this.highlight] : undefined;
    const linked = !!strut && this.views === 'both' && this.scene3dAvailable;
    const color = HIGHLIGHT_COLOR[this.resolvedTheme()];
    this.sensor.markerAngles = linked && strut ? [strut.angle + 90, strut.angle + 270] : [];
    this.sensor.markerColor = color;
    this.sensorLegend.textContent = linked
      ? `Pink ticks at the edge: the spike of Strut ${this.highlight + 1}, whose diffracted light is pink in the 3D view. `
      : '';
    this.drawInset();
    this.renderSensor();
  }

  private drawInset(): void {
    const p = this.lastPupil;
    if (!p) return;
    const strut = this.highlight >= 0 ? this.cfg.struts[this.highlight] : undefined;
    const linked = !!strut && this.views === 'both' && this.scene3dAvailable;
    drawPupilInset(
      this.insetCanvas,
      p.pupil,
      p.size,
      linked && strut ? { strut, obstruction: this.cfg.obstruction, color: HIGHLIGHT_COLOR[this.resolvedTheme()] } : undefined,
    );
  }

  private resolvedTheme(): ThemeMode {
    const t: ThemeSetting = parseTheme(this.getAttribute('theme'));
    if (t !== 'auto') return t;
    return mediaMatches(DARK_SCHEME) ? 'dark' : 'light';
  }

  private applyTheme(): void {
    this.scene?.setTheme(this.resolvedTheme());
    this.updateHighlightMarks();
  }

  private onHostResize(width: number): void {
    if (width <= 0) return;
    const wide = width >= WIDE_LAYOUT_PX;
    if (this.getAttribute('layout') !== (wide ? 'wide' : 'narrow')) {
      this.setAttribute('layout', wide ? 'wide' : 'narrow');
    }
    // Open the panel by default on wide layouts, collapse it on narrow ones,
    // unless the user has opened or closed it themselves.
    if (!this.panelTouched && this.autoPanelOpen !== wide) {
      this.autoPanelOpen = wide;
      this.details.open = wide;
    }
  }

  private setCamera(p: CameraPreset): void {
    this.camera = p;
    this.toolbar.setCamera(p);
    this.cameraExplain.textContent = CAMERA_EXPLANATIONS[p];
    this.scene?.setCameraPreset(p);
  }

  // --------------------------------------------------------------- controls

  private panelCallbacks() {
    return {
      onPreset: (id: PresetId) => {
        this.explicitConfig = null;
        this.attrErrors = [];
        this.renderErrors();
        this.setGeometry(presetGeometry(id, this.geometry.pairs), { rebuildPanel: true, emit: true, immediate: false });
      },
      onGeometry: (g: GeometryState) => {
        this.explicitConfig = null;
        this.approximate = false;
        this.attrErrors = [];
        this.renderErrors();
        this.setGeometry(g, { rebuildPanel: false, emit: true, immediate: false });
      },
      onHighlight: (index: number) => {
        this.highlight = index;
        this.clampHighlight();
        this.scene?.setHighlightedStrut(this.highlight);
        this.updateHighlightMarks();
      },
      onDisplay: (d: DisplayState) => this.onDisplay(d),
    };
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'spike-telescope': SpikeTelescope;
  }
  interface HTMLElementEventMap {
    'config-change': CustomEvent<ConfigChangeDetail>;
  }
}
