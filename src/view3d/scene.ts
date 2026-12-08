/**
 * Interactive 3D model of a Cassegrain telescope showing where diffraction
 * spikes come from: plane wavefronts from a star are clipped by the secondary
 * and the spider vanes; each vane edge launches a cylindrical wave whose rays
 * leave perpendicular to the vane, and the mirrors focus those rays onto a line
 * on the sensor perpendicular to the vane: a diffraction spike.
 *
 * The scene is built in optical coordinates (optics.ts): z is the optical axis
 * and also the camera's up vector, x and y are pupil coordinates (types.ts).
 */
import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NormalBlending,
  Object3D,
  PerspectiveCamera,
  Scene,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
  DoubleSide,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraPreset, TelescopeConfig, ThemeMode } from '../config/types';
import { CameraTween, type CameraPose, type SceneBounds, cameraPose } from './cameras';
import {
  type CassegrainDesign,
  DIFFRACTION_3D,
  TUBE_RADIUS,
  type Vec3,
  designCassegrain,
  diffractedRays,
  primarySag,
  spiderPlaneZ,
  strutFrame,
  traceRay,
} from './optics';
import {
  primaryBodyGeometry,
  primaryFaceGeometry,
  secondaryFaceGeometry,
  secondaryHousingGeometry,
  spikeStripPositions,
  tubeGeometry,
  vaneGeometry,
} from './telescope';
import { createGlowTexture, createWavefrontTexture, drawWavefront } from './textures';
import { WaveField, type WaveStyle } from './waves';

export interface TelescopeSceneOptions {
  theme: ThemeMode;
  reducedMotion?: boolean;
}

interface Palette {
  background: number;
  mirror: number;
  body: number;
  vane: number;
  accent: number;
  tube: number;
  tubeOpacity: number;
  ray: number;
  rayOpacity: number;
  wave: number;
  waveOpacity: number;
  shellOpacity: number;
  sensor: number;
  sensorLine: number;
  focus: number;
  star: number;
  additive: boolean;
}

const PALETTES: Record<ThemeMode, Palette> = {
  dark: {
    background: 0x0d1322,
    mirror: 0xb9c5da,
    body: 0x3b455c,
    vane: 0x9aa5bd,
    accent: 0xff5c9d,
    tube: 0x8fa3cc,
    tubeOpacity: 0.3,
    ray: 0xffd27a,
    rayOpacity: 0.5,
    wave: 0x7cc0ff,
    waveOpacity: 0.26,
    shellOpacity: 1,
    sensor: 0x232a3d,
    sensorLine: 0x7f8aa6,
    focus: 0xfff3cf,
    star: 0xfff0c8,
    additive: true,
  },
  light: {
    background: 0xf4f6fb,
    mirror: 0xcfd7e6,
    body: 0x7d879c,
    vane: 0x566078,
    accent: 0xd61f69,
    tube: 0x4f5f80,
    tubeOpacity: 0.4,
    ray: 0xc07f00,
    rayOpacity: 0.6,
    wave: 0x2f7ad6,
    waveOpacity: 0.22,
    shellOpacity: 1,
    sensor: 0x2a3144,
    sensorLine: 0x8892ad,
    focus: 0xfff1c4,
    star: 0xf2a516,
    additive: false,
  },
};

const DEG = Math.PI / 180;
/** Half-size of the sensor plate (large enough to read the landing line). */
const SENSOR_HALF = 0.55;
/** Sensor distance behind the primary: far enough to be seen below it. */
const BACK_FOCUS = DIFFRACTION_3D.backFocus;
/** Wavefront region above the spider plane. */
const WAVE_HEIGHT = 0.75;
/** Height of the star above the wavefront region, and its sprite size. */
const STAR_LIFT = 0.25;
const STAR_SIZE = 0.7;
/** Visible radius of the star's glow (the sprite texture fades out well inside its edge). */
const STAR_GLOW_RADIUS = 0.3;
const CAMERA_FOV = 34;
/** Part labels are shown only when the 3D view is at least this wide (px). */
const LABEL_MIN_WIDTH = 420;

const DEFAULT_CONFIG: TelescopeConfig = { obstruction: 0.33, struts: [] };

/** Non-indexed position-only geometry (line segment pairs or triangles). */
function lineGeometry(segments: number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(segments, 3));
  return g;
}

/** Append a polyline as independent segments (for LineSegments). */
function pushPath(out: number[], pts: Vec3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    out.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
}

/**
 * Dispose the geometries of everything below `root`. Materials are shared
 * across rebuilds (TelescopeScene.mats) and disposed once, in dispose():
 * disposing them on every rebuild would force shader recompiles.
 */
function disposeGeometries(root: Object3D): void {
  root.traverse((o) => {
    // Sprites share one module-level geometry inside three.js: leave it alone.
    if (!(o instanceof Sprite)) (o as Partial<Mesh>).geometry?.dispose();
  });
}

type PartLabel = 'star' | 'vane' | 'secondary' | 'primary' | 'sensor';
const PART_LABELS: Record<PartLabel, string> = {
  star: 'Star',
  vane: 'Spider vane',
  secondary: 'Secondary (convex)',
  primary: 'Primary (concave)',
  sensor: 'Sensor',
};

export class TelescopeScene {
  private readonly host: HTMLElement;
  private readonly reducedMotion: boolean;
  private renderer: WebGLRenderer | null = null;
  private fallback: HTMLElement | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.05, 100);
  private controls: OrbitControls | null = null;
  private readonly tween = new CameraTween(800);
  private readonly pose: CameraPose = { position: new Vector3(), target: new Vector3() };

  private config: TelescopeConfig = DEFAULT_CONFIG;
  private design: CassegrainDesign = designCassegrain({ obstruction: DEFAULT_CONFIG.obstruction, backFocus: BACK_FOCUS });
  private requestedHighlight = 0;
  private highlight = -1;
  private preset: CameraPreset = 'default';
  private cameraKey = '';
  /** Set when the user orbits or zooms; cleared when a preset is applied. */
  private userMoved = false;
  private theme: ThemeMode;
  private palette: Palette;

  // Materials shared across rebuilds (theme updates recolour them in place).
  private readonly mats = {
    mirror: new MeshStandardMaterial({ metalness: 0.3, roughness: 0.35, side: DoubleSide }),
    body: new MeshStandardMaterial({ metalness: 0.1, roughness: 0.7 }),
    vane: new MeshStandardMaterial({ metalness: 0.2, roughness: 0.6 }),
    vaneHi: new MeshStandardMaterial({ metalness: 0.1, roughness: 0.5 }),
    sensor: new MeshStandardMaterial({ metalness: 0.1, roughness: 0.8 }),
    tube: new LineBasicMaterial({ transparent: true, depthWrite: false }),
    ray: new LineBasicMaterial({ transparent: true, depthWrite: false }),
    diffracted: new LineBasicMaterial({ transparent: true, depthWrite: false }),
    spikeLine: new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide }),
    spikeFaint: new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide, opacity: 0.5 }),
    star: new SpriteMaterial({ transparent: true, depthWrite: false }),
    focus: new SpriteMaterial({ transparent: true, depthWrite: false }),
  };
  private readonly glowTexture: CanvasTexture;
  private readonly openTexture: CanvasTexture;
  private readonly maskTexture: CanvasTexture;
  private readonly waves: WaveField;

  // Scene graph. `hardware` depends on the obstruction only; `vanes`,
  // `rays` and the sensor lines on the full config and highlighted vane.
  private readonly root = new Group();
  private readonly hardware = new Group();
  private readonly vanes = new Group();
  private readonly tube = new LineSegments(new BufferGeometry(), this.mats.tube);
  private readonly rays = new LineSegments(new BufferGeometry(), this.mats.ray);
  private readonly diffracted = new LineSegments(new BufferGeometry(), this.mats.diffracted);
  private readonly spikeLine = new Mesh(new BufferGeometry(), this.mats.spikeLine);
  private readonly spikeFaint = new Mesh(new BufferGeometry(), this.mats.spikeFaint);
  private readonly sensorPlate: Mesh;
  private readonly star: Sprite;
  private readonly focusSpot: Sprite;
  private readonly lights = new Group();
  private labelLayer: HTMLElement | null = null;
  private readonly labels = new Map<PartLabel, HTMLElement>();
  private readonly labelAnchors = new Map<PartLabel, Vector3>();

  private isRunning = false;
  private raf = 0;
  private lastNow = 0;
  private simTime = 1.7;
  private disposed = false;
  private width = 1;
  private height = 1;

  constructor(host: HTMLElement, options: TelescopeSceneOptions) {
    this.host = host;
    this.reducedMotion = options.reducedMotion ?? false;
    this.theme = options.theme;
    this.palette = PALETTES[this.theme];

    this.glowTexture = createGlowTexture();
    this.openTexture = createWavefrontTexture(null);
    this.maskTexture = createWavefrontTexture(DEFAULT_CONFIG);
    this.waves = new WaveField(this.openTexture, this.maskTexture, this.waveStyle());
    this.mats.star.map = this.glowTexture;
    this.mats.focus.map = this.glowTexture;
    this.sensorPlate = new Mesh(new BoxGeometry(2 * SENSOR_HALF, 2 * SENSOR_HALF, 0.025), this.mats.sensor);
    this.star = new Sprite(this.mats.star);
    this.focusSpot = new Sprite(this.mats.focus);

    try {
      this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch (err) {
      this.showFallback(err);
      return;
    }
    const renderer = this.renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    host.appendChild(canvas);

    this.camera.up.set(0, 0, 1); // before OrbitControls: it orbits about camera.up
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 24;
    this.controls.addEventListener('start', this.onControlsStart);
    this.controls.addEventListener('change', this.onControlsChange);

    this.buildStatic();
    this.buildLabels();
    this.applyTheme();
    this.rebuildHardware();
    this.rebuildConfigDependent();
    this.resize(host.clientWidth || 480, host.clientHeight || 360);
    this.jumpTo(this.presetPose());
  }

  get running(): boolean {
    return this.isRunning;
  }

  /** False when WebGL is unavailable (or the context was lost): the host shows a note instead. */
  get supported(): boolean {
    return this.renderer !== null;
  }

  setConfig(config: TelescopeConfig): void {
    if (!this.renderer) return;
    const obstructionChanged = config.obstruction !== this.config.obstruction;
    this.config = { obstruction: config.obstruction, struts: config.struts.map((s) => ({ ...s })) };
    if (obstructionChanged) this.rebuildHardware();
    this.rebuildConfigDependent();
    this.requestRender();
  }

  setHighlightedStrut(index: number): void {
    if (!this.renderer) return;
    this.requestedHighlight = Number.isFinite(index) ? Math.trunc(index) : -1;
    this.rebuildConfigDependent();
    this.requestRender();
  }

  setCameraPreset(p: CameraPreset): void {
    if (!this.renderer) return;
    this.preset = p;
    this.moveCamera();
  }

  /** Show or hide the part labels (Star, Spider vane, …). */
  setLabelsVisible(visible: boolean): void {
    if (this.labelLayer) this.labelLayer.hidden = !visible;
    this.requestRender();
  }

  setTheme(t: ThemeMode): void {
    if (!this.renderer || t === this.theme) return;
    this.theme = t;
    this.palette = PALETTES[t];
    this.applyTheme();
    this.requestRender();
  }

  start(): void {
    if (!this.renderer || this.isRunning) return;
    this.isRunning = true;
    this.lastNow = 0; // resume without a time jump
    this.schedule();
  }

  stop(): void {
    this.isRunning = false;
  }

  resize(width: number, height: number): void {
    if (!this.renderer) return;
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    // Keep the whole scene framed for the new aspect, unless the user has
    // taken the camera somewhere else.
    if (!this.userMoved && !this.tween.active) this.jumpTo(this.presetPose());
    this.requestRender();
  }

  renderOnce(): void {
    if (!this.renderer) return;
    this.waves.update(this.simTime);
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.fallback?.remove();
    this.teardown(true);
  }

  /** Stop the loop and release every three.js resource (and, if asked, the GL context). */
  private teardown(loseContext: boolean): void {
    this.isRunning = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    const renderer = this.renderer;
    if (!renderer) return;
    this.renderer = null;
    this.controls?.removeEventListener('start', this.onControlsStart);
    this.controls?.removeEventListener('change', this.onControlsChange);
    this.controls?.dispose();
    this.controls = null;
    renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.waves.dispose();
    disposeGeometries(this.root);
    for (const m of Object.values(this.mats)) m.dispose();
    this.glowTexture.dispose();
    this.openTexture.dispose();
    this.maskTexture.dispose();
    this.labelLayer?.remove();
    this.labelLayer = null;
    // Release the GL context now rather than waiting for garbage collection,
    // so repeatedly toggling views never hits the browser's context limit.
    if (loseContext) renderer.forceContextLoss();
    renderer.dispose();
    renderer.domElement.remove();
  }

  // ---------------------------------------------------------------- build

  private readonly onContextLost = (): void => {
    // Not restored: show the same note as when WebGL is missing.
    if (this.disposed || !this.renderer) return;
    this.teardown(false);
    this.showFallback(new Error('WebGL context lost'));
    this.onUnsupported?.();
  };

  /** Called when the 3D view becomes unavailable after construction (context loss). */
  onUnsupported: (() => void) | null = null;

  private showFallback(err: unknown): void {
    const div = document.createElement('div');
    div.setAttribute('role', 'note');
    div.style.cssText =
      'display:flex;align-items:center;justify-content:center;height:100%;min-height:8rem;' +
      'padding:1rem;box-sizing:border-box;text-align:center;font:inherit;opacity:0.8;';
    div.textContent = 'The 3D telescope view needs WebGL, which is not available here.';
    this.host.appendChild(div);
    this.fallback = div;
    console.warn('diffraction-spikes: WebGL unavailable', err);
  }

  private buildStatic(): void {
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(3, -4, 6);
    const fill = new DirectionalLight(0xffffff, 0.7);
    fill.position.set(-4, 3, -2);
    this.lights.add(new AmbientLight(0xffffff, 0.9), key, fill);
    this.scene.add(this.lights, this.root);

    this.star.scale.set(STAR_SIZE, STAR_SIZE, 1);
    this.focusSpot.scale.set(0.16, 0.16, 1);
    this.focusSpot.renderOrder = 6;
    this.rays.renderOrder = 4;
    this.diffracted.renderOrder = 5;
    this.spikeFaint.renderOrder = 5;
    this.spikeLine.renderOrder = 6;
    this.root.add(
      this.hardware,
      this.vanes,
      this.tube,
      this.sensorPlate,
      this.spikeFaint,
      this.spikeLine,
      this.focusSpot,
      this.rays,
      this.diffracted,
      this.star,
      this.waves.group,
    );
  }

  private buildLabels(): void {
    const layer = document.createElement('div');
    layer.className = 'part-labels';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
    for (const [key, text] of Object.entries(PART_LABELS) as [PartLabel, string][]) {
      const el = document.createElement('span');
      el.className = 'part-label';
      el.textContent = text;
      layer.appendChild(el);
      this.labels.set(key, el);
    }
    this.host.appendChild(layer);
    this.labelLayer = layer;
  }

  /** World anchor points for the part labels, on the camera's right-hand side of each part. */
  private updateLabelAnchors(): void {
    const d = this.design;
    const right = new Vector3();
    this.camera.getWorldDirection(right);
    right.cross(this.camera.up).setZ(0);
    if (right.lengthSq() < 1e-9) right.set(1, 0, 0);
    right.normalize();
    const at = (r: number, z: number) => new Vector3(right.x * r, right.y * r, z);
    this.labelAnchors.set('star', new Vector3(0, 0, this.starZ).addScaledVector(right, STAR_GLOW_RADIUS * 0.6));
    this.labelAnchors.set('secondary', at(d.secondaryRadius, d.secondaryZ));
    this.labelAnchors.set('primary', at(0.97 * d.apertureRadius, primarySag(d, 0.97 * d.apertureRadius)));
    this.labelAnchors.set('sensor', at(SENSOR_HALF, d.focusZ));
    const hi = this.highlight >= 0 ? this.config.struts[this.highlight] : this.config.struts[0];
    if (hi) {
      const { ux, uy, nx, ny } = strutFrame(hi);
      const s = 0.8;
      this.labelAnchors.set('vane', new Vector3(hi.offset * nx + s * ux, hi.offset * ny + s * uy, spiderPlaneZ(d)));
    } else {
      this.labelAnchors.delete('vane');
    }
  }

  /** Position the DOM labels over their parts (overview camera, wide enough views only). */
  private placeLabels(): void {
    const layer = this.labelLayer;
    if (!layer) return;
    const show = this.preset === 'default' && this.width >= LABEL_MIN_WIDTH;
    layer.style.visibility = show ? '' : 'hidden';
    if (!show || layer.hidden) return;
    this.updateLabelAnchors();
    const p = new Vector3();
    const placed: { x0: number; x1: number; y: number; h: number }[] = [];
    const items: { el: HTMLElement; x: number; y: number }[] = [];
    for (const [key, el] of this.labels) {
      const anchor = this.labelAnchors.get(key);
      if (!anchor) {
        el.style.display = 'none';
        continue;
      }
      p.copy(anchor).project(this.camera);
      const visible = p.z < 1 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1;
      el.style.display = visible ? '' : 'none';
      if (visible) items.push({ el, x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height });
    }
    // Top to bottom; nudge a label down if it would overlap one already placed.
    items.sort((a, b) => a.y - b.y);
    for (const { el, x, y: y0 } of items) {
      const w = el.offsetWidth;
      const h = el.offsetHeight || 18;
      // Label to the right of the anchor, flipped to the left near the right edge.
      const flip = x + 6 + w > this.width - 4;
      const x0 = flip ? x - 6 - w : x + 6;
      let y = y0;
      for (const q of placed) {
        if (x0 < q.x1 && x0 + w > q.x0 && Math.abs(y - q.y) < (h + q.h) / 2 + 2) y = q.y + (h + q.h) / 2 + 2;
      }
      placed.push({ x0, x1: x0 + w, y, h });
      el.style.transform = `translate(${Math.round(x0)}px, ${Math.round(y - h / 2)}px)`;
    }
  }

  private waveStyle(): WaveStyle {
    const p = this.palette;
    return {
      wave: new Color(p.wave),
      waveOpacity: p.waveOpacity,
      shell: new Color(p.accent),
      shellOpacity: p.shellOpacity,
    };
  }

  private applyTheme(): void {
    const p = this.palette;
    const m = this.mats;
    this.renderer?.setClearColor(p.background, 1);
    m.mirror.color.set(p.mirror);
    m.body.color.set(p.body);
    m.vane.color.set(p.vane);
    m.vaneHi.color.set(p.accent);
    m.vaneHi.emissive.set(p.accent).multiplyScalar(0.45);
    m.sensor.color.set(p.sensor);
    m.tube.color.set(p.tube);
    m.tube.opacity = p.tubeOpacity;
    m.ray.color.set(p.ray);
    m.ray.opacity = p.rayOpacity;
    m.diffracted.color.set(p.accent);
    m.spikeLine.color.set(p.accent);
    m.spikeFaint.color.set(p.sensorLine);
    m.star.color.set(p.star);
    m.star.blending = p.additive ? AdditiveBlending : NormalBlending;
    m.focus.color.set(p.focus);
    m.focus.blending = AdditiveBlending; // always on the dark sensor plate
    m.star.needsUpdate = m.focus.needsUpdate = true;
    this.waves.setStyle(this.waveStyle());
  }

  private get housingRadius(): number {
    return Math.max(this.design.secondaryRadius, this.config.obstruction) + 0.005;
  }

  private get zTop(): number {
    return spiderPlaneZ(this.design) + WAVE_HEIGHT;
  }

  private get starZ(): number {
    return this.zTop + STAR_LIFT;
  }

  /** Everything the camera presets keep in view, from below the sensor to the star's glow. */
  private bounds(): SceneBounds {
    const d = this.design;
    const zSpider = spiderPlaneZ(d);
    return {
      zMin: d.focusZ - 0.05,
      rings: [primarySag(d, d.apertureRadius), zSpider + 0.3, this.zTop],
      radius: TUBE_RADIUS,
      starZ: this.starZ,
      starRadius: STAR_GLOW_RADIUS,
    };
  }

  /** Mirrors, tube, star and sensor: everything that depends on the design only. */
  private rebuildHardware(): void {
    const d = (this.design = designCassegrain({ obstruction: this.config.obstruction, backFocus: BACK_FOCUS }));
    disposeGeometries(this.hardware);
    this.hardware.clear();
    this.hardware.add(
      new Mesh(primaryFaceGeometry(d), this.mats.mirror),
      new Mesh(primaryBodyGeometry(d), this.mats.body),
      new Mesh(secondaryFaceGeometry(d), this.mats.mirror),
      new Mesh(secondaryHousingGeometry(d, this.housingRadius), this.mats.body),
    );
    const zSpider = spiderPlaneZ(d);
    this.tube.geometry.dispose();
    this.tube.geometry = tubeGeometry(-0.12, zSpider + 0.3);
    this.star.position.set(0, 0, this.starZ);
    this.sensorPlate.position.set(0, 0, d.focusZ - 0.0125 - 0.002);
    this.focusSpot.position.set(0, 0, d.focusZ + 0.01);
    this.waves.setLayout({ zTop: this.zTop, zSpider, zBottom: primarySag(d, d.apertureRadius) + 0.03 });
  }

  /** Vanes, wavefront mask, rays, sensor lines and cylindrical waves. */
  private rebuildConfigDependent(): void {
    const { config, design: d } = this;
    const n = config.struts.length;
    const r = this.requestedHighlight;
    this.highlight = n === 0 || r < 0 ? -1 : Math.min(r, n - 1);
    const hi = this.highlight >= 0 ? config.struts[this.highlight] : null;

    disposeGeometries(this.vanes);
    this.vanes.clear();
    config.struts.forEach((s, i) => {
      const g = vaneGeometry(s, d, this.housingRadius);
      if (g) this.vanes.add(new Mesh(g, i === this.highlight ? this.mats.vaneHi : this.mats.vane));
    });

    // Cut the central shadow at the housing the model actually draws (the 3D
    // secondary is clamped to a workable size, see designCassegrain).
    drawWavefront(this.maskTexture.image as HTMLCanvasElement, config, this.housingRadius);
    this.maskTexture.needsUpdate = true;
    this.waves.setStrut(hi, this.housingRadius);

    this.buildRays(hi);
    this.buildSensorLines();
    // Follow the highlighted vane only when the pose would actually change,
    // so unrelated edits (e.g. its width) don't undo the user's orbiting.
    if (this.preset !== 'default' && this.poseKey() !== this.cameraKey) this.moveCamera();
  }

  /** Everything cameraPose depends on, apart from the aspect (handled in resize). */
  private poseKey(): string {
    const hi = this.highlight >= 0 ? this.config.struts[this.highlight] : null;
    const d = this.design;
    return JSON.stringify([this.preset, this.preset === 'default' || !hi ? null : hi.angle, d.secondaryZ, d.focusZ]);
  }

  /** Is pupil point (x, y) clear of the obstruction and all vanes (with a margin)? */
  private isClear(x: number, y: number, margin: number): boolean {
    if (Math.hypot(x, y) < this.config.obstruction + margin) return false;
    return this.config.struts.every((s) => {
      const { ux, uy, nx, ny } = strutFrame(s);
      return x * ux + y * uy < 0 || Math.abs(x * nx + y * ny - s.offset) > s.width / 2 + margin;
    });
  }

  private buildRays(hi: TelescopeConfig['struts'][number] | null): void {
    const d = this.design;
    const startZ = this.zTop;
    const plain: number[] = [];
    const bent: number[] = [];

    // Undiffracted light: a ring of rays through clear parts of the pupil.
    const eps = Math.max(this.config.obstruction, d.secondaryRadius);
    const radii = [eps + (1 - eps) * 0.4, eps + (1 - eps) * 0.88];
    const spokes = 8;
    radii.forEach((rad, ri) => {
      for (let k = 0; k < spokes; k++) {
        const base = (k + (ri ? 0.5 : 0.25)) * (360 / spokes);
        for (let tryDeg = 0; tryDeg < 360 / spokes; tryDeg += 3) {
          const a = (base + tryDeg) * DEG;
          const x = rad * Math.cos(a);
          const y = rad * Math.sin(a);
          if (!this.isClear(x, y, 0.05)) continue;
          pushPath(plain, traceRay(d, x, y, 0, 1, 0, startZ).points);
          break;
        }
      }
    });

    // Diffracted light: rays leaving points on the highlighted vane tilted
    // ±θ along its normal (θ hugely exaggerated, and reduced if needed so the
    // beam clears the primary's hole). The mirrors map a direction to a point
    // on the sensor, so they all land on the line ∥ n through the focus.
    if (hi) {
      const bundle = diffractedRays(d, hi, this.housingRadius, startZ);
      for (const q of bundle.launches) {
        // The light arriving at the vane, in the undiffracted colour.
        pushPath(plain, traceRay(d, q.x, q.y, 0, 1, 0, startZ).points.slice(0, 2));
      }
      // Only rays that reach the sensor (diffractedRays guarantees hitSensor).
      for (const path of bundle.paths) if (path.hitSensor) pushPath(bent, path.points.slice(1));
    }

    this.rays.geometry.dispose();
    this.rays.geometry = lineGeometry(plain);
    this.diffracted.geometry.dispose();
    this.diffracted.geometry = lineGeometry(bent);
  }

  /** Spike directions on the sensor: one line per vane, ⟂ to it; the highlighted one in colour. */
  private buildSensorLines(): void {
    const z = this.design.focusZ + 0.004;
    const L = SENSOR_HALF * 0.94;
    const faint: number[] = [];
    const bright: number[] = [];
    this.config.struts.forEach((s, i) => {
      const isHi = i === this.highlight;
      (isHi ? bright : faint).push(...spikeStripPositions(s, L, isHi ? 0.012 : 0.006, z));
    });
    this.spikeFaint.geometry.dispose();
    this.spikeFaint.geometry = lineGeometry(faint);
    this.spikeLine.geometry.dispose();
    this.spikeLine.geometry = lineGeometry(bright);
  }

  // --------------------------------------------------------------- camera

  private presetPose(): CameraPose {
    const hi = this.highlight >= 0 ? this.config.struts[this.highlight] : undefined;
    return cameraPose(this.preset, hi, this.bounds(), this.width / this.height, CAMERA_FOV);
  }

  private jumpTo(pose: CameraPose): void {
    this.camera.position.copy(pose.position);
    this.controls?.target.copy(pose.target);
    this.camera.lookAt(pose.target);
    this.controls?.update();
  }

  private moveCamera(): void {
    this.cameraKey = this.poseKey();
    this.userMoved = false;
    const to = this.presetPose();
    if (this.reducedMotion) {
      this.tween.cancel();
      this.jumpTo(to);
      this.requestRender();
      return;
    }
    const from: CameraPose = {
      position: this.camera.position.clone(),
      target: this.controls ? this.controls.target.clone() : to.target.clone(),
    };
    this.tween.start(from, to, performance.now());
    this.schedule();
  }

  private readonly onControlsStart = (): void => {
    this.tween.cancel(); // the user takes over
    this.userMoved = true;
  };

  private readonly onControlsChange = (): void => {
    this.requestRender();
  };

  // ------------------------------------------------------------ animation

  private schedule(): void {
    if (!this.raf && this.renderer) this.raf = requestAnimationFrame(this.frame);
  }

  /** Render a frame soon if the loop is idle (paused, controls moved, config changed). */
  private requestRender(): void {
    this.schedule();
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.renderer) return;
    if (this.isRunning) {
      // Elapsed time since the previous frame, capped so a stalled tab does not jump.
      const dt = this.lastNow ? Math.min((now - this.lastNow) / 1000, 0.1) : 0;
      this.simTime += dt;
      this.lastNow = now;
    }
    if (this.tween.active) {
      this.tween.step(performance.now(), this.pose);
      this.jumpTo(this.pose);
    }
    this.renderOnce();
    if (this.isRunning || this.tween.active) this.schedule();
  };
}
