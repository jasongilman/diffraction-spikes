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
import { SensorView } from '../view2d/sensor';
import { TelescopeScene } from '../view3d/scene';
import { PsfClient, SupersededError } from '../worker/client';
import { ControlPanel, type DisplayState, type GeometryState } from './controls';
import { Debouncer, type Disposer, mediaMatches, watchMedia, watchSize, watchVisibility } from './lifecycle';
import {
  DEFAULT_PAIRS,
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
/** Exposure shown when a new PSF arrives while paused with no photons yet. */
const STATIC_EXPOSURE = 300_000;
/** Cap on re-exposing a previous photon count when a new PSF arrives while paused. */
const MAX_STATIC_EXPOSURE = 5_000_000;
const DEFAULT_SOFTENING = 1;
/**
 * PSF sampling: 256 px pupil, ×4 zero padding (0.25 λ/D per pixel, so the Airy
 * rings are well resolved) and a 256 px crop (±32 λ/D). A tighter crop than
 * the physics default makes each sensor pixel bigger on screen, so the faint
 * spikes become visible after fewer photons.
 */
const PSF_OPTIONS: PsfOptions = { pupilSize: 256, pad: 4, cropSize: 256 };

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const DARK_SCHEME = '(prefers-color-scheme: dark)';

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

const sameConfig = (a: TelescopeConfig, b: TelescopeConfig) => JSON.stringify(a) === JSON.stringify(b);

export class SpikeTelescope extends HTMLElement {
  static readonly observedAttributes = [
    ...GEOMETRY_ATTRIBUTES,
    'views',
    'controls',
    'stretch',
    'photon-rate',
    'autoplay',
    'theme',
  ];

  // ---- state
  private geometry: GeometryState = presetGeometry('hubble');
  private cfg: TelescopeConfig = geometryToConfig(this.geometry);
  private approximate = false;
  /** Set by the `config` property; wins over attributes until a geometry attribute changes. */
  private explicitConfig: TelescopeConfig | null = null;
  private highlight = 0;
  private camera: CameraPreset = 'default';
  private display: DisplayState = { stretch: 'asinh', softening: DEFAULT_SOFTENING, showExpected: false, photonRate: 20000 };
  private views: ViewsMode = 'both';
  private userPaused = false;
  private visible = true;
  private connected = false;
  private photonCarry = 0;
  private psfReady = false;
  private lastFrame = 0;
  private raf = 0;
  private autoPanelOpen: boolean | null = null;
  private panelTouched = false;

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
  private readonly viewSensor: HTMLElement;
  private readonly sensorCanvas: HTMLCanvasElement;
  private readonly insetCanvas: HTMLCanvasElement;
  private readonly sensorMode: HTMLElement;
  private readonly counter: HTMLElement;
  private readonly details: HTMLDetailsElement;

  private panel: ControlPanel | null = null;
  private scene: TelescopeScene | null = null;
  private sensor: SensorView | null = null;
  private client: PsfClient | null = null;
  private readonly debounce = new Debouncer(PSF_DEBOUNCE_MS);
  private disposers: Disposer[] = [];

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    const style = el('style');
    style.textContent = STYLES;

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
    this.approxNote = el('span', 'approx', 'Approximate geometry');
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
      '3D model of a Cassegrain telescope: starlight passes the spider vanes and secondary mirror, ' +
        'reflects off the primary and secondary, and focuses on the sensor. Light diffracted by the ' +
        'highlighted vane lands on a line perpendicular to it.',
    );
    this.sceneHost = el('div', 'scene-host');
    const sceneLabel = el('div', 'scene-label', 'Not to scale · diffraction angles exaggerated');
    this.sceneBox.append(this.sceneHost, sceneLabel);
    this.view3d.append(this.sceneBox, el('figcaption', '', 'Inside the telescope. Drag to orbit, scroll or pinch to zoom.'));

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
    this.viewSensor.append(
      sensorBox,
      el('figcaption', '', 'Sensor image of one star. Inset: the telescope aperture as the star sees it.'),
    );

    this.viewsEl = el('div', 'views both');
    this.viewsEl.append(this.view3d, this.viewSensor);

    // Control panel (filled on first connect).
    this.details = el('details', 'panel');
    this.details.open = true;
    this.details.append(el('summary', '', 'Controls'));
    this.details.addEventListener('toggle', () => {
      if (this.autoPanelOpen !== null && this.details.open !== this.autoPanelOpen) this.panelTouched = true;
    });

    const wrapper = el('div', 'root');
    wrapper.append(header, this.viewsEl, this.details);
    this.root.append(style, wrapper);
  }

  // ------------------------------------------------------------- public API

  /** Current telescope configuration (a copy). */
  get config(): TelescopeConfig {
    if (!this.connected && !this.explicitConfig) return resolveGeometry((n) => this.getAttribute(n)).config;
    const c = this.cfg;
    return { obstruction: c.obstruction, struts: c.struts.map((s) => ({ ...s })) };
  }

  set config(value: TelescopeConfig) {
    const config = sanitizeConfig(value ?? {});
    this.explicitConfig = config;
    if (!this.connected) return;
    this.approximate = false;
    this.setGeometry(this.customGeometry(config), { rebuildPanel: true, emit: true, immediate: true });
  }

  /** 2 × the number of distinct strut directions. */
  get expectedSpikes(): number {
    return expectedSpikeCount(this.config.struts);
  }

  play(): void {
    this.userPaused = false;
    this.updateRunning();
  }

  pause(): void {
    this.userPaused = true;
    this.updateRunning();
  }

  /** Clear the photon histogram (keeps the PSF). */
  reset(): void {
    this.photonCarry = 0;
    this.sensor?.reset();
    this.renderSensor();
  }

  // -------------------------------------------------------------- lifecycle

  connectedCallback(): void {
    this.connected = true;
    const reducedMotion = mediaMatches(REDUCED_MOTION);

    // Geometry: explicit `config` property, else attributes.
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
    this.userPaused = !parseBoolAttr(this.getAttribute('autoplay')) || reducedMotion;

    if (!this.panel) {
      this.panel = new ControlPanel(this.panelCallbacks(), {
        geometry: this.geometry,
        display: this.display,
        struts: this.cfg.struts,
        highlight: this.highlight,
        camera: this.camera,
        playing: !this.userPaused,
      });
      this.details.append(this.panel.element);
    } else {
      this.panel.setGeometry(this.geometry, true);
      this.panel.setDisplay(this.display);
      this.panel.setHighlight(this.cfg.struts, this.highlight);
    }
    this.applyControlsAttr();

    this.sensor = new SensorView(this.sensorCanvas);
    this.applyDisplay();
    this.client = new PsfClient();
    this.psfReady = false;

    this.disposers.push(
      watchSize(this, (w) => this.onHostResize(w)),
      watchSize(this.sceneHost, (w, h) => this.scene?.resize(w, h)),
      watchVisibility(this, (v) => {
        this.visible = v;
        this.updateRunning();
      }),
      watchMedia(DARK_SCHEME, () => this.applyTheme()),
    );

    this.applyViews(); // creates the 3D scene if shown
    this.updateBadge();
    this.requestPsf(true);
    this.updateRunning();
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
    this.sensor = null;
    this.psfReady = false;
    this.dataset.running = 'false';
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (!this.connected || oldValue === newValue) return;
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
        if (parseBoolAttr(newValue)) this.play();
        else this.pause();
        break;
      case 'theme':
        this.applyTheme();
        break;
    }
  }

  // ---------------------------------------------------------------- geometry

  private attributeGeometry(): GeometryState {
    const r = resolveGeometry((n) => this.getAttribute(n));
    this.showErrors(r.errors);
    this.approximate = r.approximate;
    const base: GeometryState = {
      presetId: r.presetId ?? 'custom',
      mode: r.mode,
      struts: r.config.struts,
      pairs: r.pairs,
      obstruction: r.config.obstruction,
    };
    return base;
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
    const k = distinctDirections(this.cfg.struts).length;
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

  private showErrors(errors: string[]): void {
    this.errorEl.hidden = errors.length === 0;
    this.errorEl.textContent = errors.join(' ');
    for (const e of errors) console.warn(`<spike-telescope>: ${e}`);
  }

  // -------------------------------------------------------------------- PSF

  private requestPsf(immediate: boolean): void {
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
    client.compute(this.cfg, PSF_OPTIONS).then(
      (psf) => {
        const sensor = this.sensor;
        if (client !== this.client || !sensor) return;
        const previous = sensor.photonCount;
        sensor.setPsf(psf);
        this.psfReady = true;
        this.photonCarry = 0;
        drawPupilInset(this.insetCanvas, psf.pupil, psf.pupilSize);
        // While paused, show a finished exposure instead of a black frame.
        if (this.userPaused) sensor.addPhotons(previous > 0 ? Math.min(previous, MAX_STATIC_EXPOSURE) : STATIC_EXPOSURE);
        this.renderSensor();
        this.setStatus('');
      },
      (err: unknown) => {
        if (err instanceof SupersededError || client !== this.client) return;
        this.setStatus('');
        this.showErrors([`Could not compute the sensor image: ${(err as Error)?.message ?? err}`]);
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
    this.panel?.setPlaying(!this.userPaused);
    this.dataset.running = String(this.active);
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
    }
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.active) return;
    const dt = this.lastFrame ? Math.min((now - this.lastFrame) / 1000, MAX_FRAME_DT) : 1 / 60;
    this.lastFrame = now;
    const sensor = this.sensor;
    if (sensor && this.psfReady && this.views !== '3d') {
      const want = this.display.photonRate * dt + this.photonCarry;
      const n = Math.floor(want);
      this.photonCarry = want - n;
      if (n > 0) {
        sensor.addPhotons(n);
        this.renderSensor();
      }
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private renderSensor(): void {
    const sensor = this.sensor;
    if (!sensor) return;
    sensor.render();
    const n = sensor.photonCount;
    this.counter.textContent = `${n.toLocaleString('en-US')} photon${n === 1 ? '' : 's'}`;
    this.sensorMode.textContent = this.display.showExpected ? 'Expected PSF (noise-free)' : 'Photon counts';
  }

  // ---------------------------------------------------------------- display

  private applyDisplay(): void {
    const s = this.sensor;
    if (!s) return;
    s.stretchMode = this.display.stretch;
    s.softening = this.display.softening;
    s.showExpected = this.display.showExpected;
  }

  private onDisplay(d: DisplayState): void {
    this.display = d;
    this.applyDisplay();
    this.renderSensor();
  }

  private applyControlsAttr(): void {
    this.details.hidden = !parseBoolAttr(this.getAttribute('controls'));
  }

  private applyViews(): void {
    this.views = parseViews(this.getAttribute('views'));
    const show3d = this.views !== 'sensor';
    const showSensor = this.views !== '3d';
    this.view3d.hidden = !show3d;
    this.viewSensor.hidden = !showSensor;
    this.viewsEl.classList.toggle('both', show3d && showSensor);
    this.panel?.setSections(show3d, showSensor);

    if (show3d && this.connected && !this.scene) {
      this.scene = new TelescopeScene(this.sceneHost, {
        theme: this.resolvedTheme(),
        reducedMotion: mediaMatches(REDUCED_MOTION),
      });
      this.scene.setConfig(this.cfg);
      this.scene.setHighlightedStrut(this.highlight);
      this.scene.setCameraPreset(this.camera);
      const r = this.sceneHost.getBoundingClientRect();
      if (r.width > 0) this.scene.resize(r.width, r.height);
      if (this.active) this.scene.start();
    } else if (!show3d && this.scene) {
      this.scene.dispose();
      this.scene = null;
    }
    if (showSensor && !this.psfReady) this.requestPsf(true);
  }

  private resolvedTheme(): ThemeMode {
    const t: ThemeSetting = parseTheme(this.getAttribute('theme'));
    if (t !== 'auto') return t;
    return mediaMatches(DARK_SCHEME) ? 'dark' : 'light';
  }

  private applyTheme(): void {
    this.scene?.setTheme(this.resolvedTheme());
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

  // --------------------------------------------------------------- controls

  private panelCallbacks() {
    return {
      onPreset: (id: PresetId) => {
        this.explicitConfig = null;
        this.setGeometry(presetGeometry(id, this.geometry.pairs), { rebuildPanel: true, emit: true, immediate: false });
      },
      onGeometry: (g: GeometryState) => {
        this.explicitConfig = null;
        this.approximate = false;
        this.setGeometry(g, { rebuildPanel: false, emit: true, immediate: false });
      },
      onHighlight: (index: number) => {
        this.highlight = index;
        this.clampHighlight();
        this.scene?.setHighlightedStrut(this.highlight);
      },
      onCamera: (p: CameraPreset) => {
        this.camera = p;
        this.panel?.setCamera(p);
        this.scene?.setCameraPreset(p);
      },
      onPlayToggle: () => (this.userPaused ? this.play() : this.pause()),
      onReset: () => this.reset(),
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
