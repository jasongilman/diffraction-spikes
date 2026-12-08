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
import { CameraTween, type CameraPose, cameraPose } from './cameras';
import {
  type CassegrainDesign,
  type Vec3,
  designCassegrain,
  effectiveFocalLength,
  primarySag,
  spiderPlaneZ,
  traceRay,
} from './optics';
import {
  primaryBodyGeometry,
  primaryFaceGeometry,
  secondaryFaceGeometry,
  secondaryHousingGeometry,
  strutFrame,
  tubeGeometry,
  vaneGeometry,
  vaneSpan,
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
    waveOpacity: 0.38,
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
    waveOpacity: 0.3,
    shellOpacity: 1,
    sensor: 0x2a3144,
    sensorLine: 0x8892ad,
    focus: 0xfff1c4,
    star: 0xf2a516,
    additive: false,
  },
};

const DEG = Math.PI / 180;
/** Diffraction angles are ~arcseconds; the model exaggerates them to about this. */
const MAX_DIFFRACTION_TILT = 4 * DEG;
/** Half-size of the sensor plate. */
const SENSOR_HALF = 0.45;
/** Target displacement of the exaggerated diffracted rays on the sensor. */
const SPIKE_REACH = 0.32;
/** Sensor distance behind the primary: far enough to be seen below it. */
const BACK_FOCUS = 0.6;
/** Wavefront region above the spider plane. */
const WAVE_HEIGHT = 1.0;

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

/** Dispose geometries and materials of everything below `root`. */
function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    const obj = o as Partial<Mesh>;
    // Sprites share one module-level geometry inside three.js: leave it alone.
    if (!(o instanceof Sprite)) obj.geometry?.dispose();
    const m = obj.material;
    if (Array.isArray(m)) m.forEach((x) => x.dispose());
    else m?.dispose();
  });
}

export class TelescopeScene {
  private readonly host: HTMLElement;
  private readonly reducedMotion: boolean;
  private renderer: WebGLRenderer | null = null;
  private fallback: HTMLElement | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(34, 1, 0.05, 100);
  private controls: OrbitControls | null = null;
  private readonly tween = new CameraTween(800);
  private readonly pose: CameraPose = { position: new Vector3(), target: new Vector3() };

  private config: TelescopeConfig = DEFAULT_CONFIG;
  private design: CassegrainDesign = designCassegrain({ obstruction: DEFAULT_CONFIG.obstruction, backFocus: BACK_FOCUS });
  private requestedHighlight = 0;
  private highlight = -1;
  private preset: CameraPreset = 'default';
  private cameraKey = '';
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
    host.appendChild(canvas);

    this.camera.up.set(0, 0, 1); // before OrbitControls: it orbits about camera.up
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 16;
    this.controls.addEventListener('start', this.onControlsStart);
    this.controls.addEventListener('change', this.onControlsChange);

    this.buildStatic();
    this.applyTheme();
    this.rebuildHardware();
    this.rebuildConfigDependent();
    this.resize(host.clientWidth || 480, host.clientHeight || 360);
    this.jumpTo(this.presetPose());
  }

  get running(): boolean {
    return this.isRunning;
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
    this.requestRender();
  }

  renderOnce(): void {
    if (!this.renderer) return;
    this.waves.update(this.simTime);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isRunning = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.fallback?.remove();
    if (!this.renderer) return;
    this.controls?.removeEventListener('start', this.onControlsStart);
    this.controls?.removeEventListener('change', this.onControlsChange);
    this.controls?.dispose();
    this.waves.dispose();
    disposeTree(this.root);
    for (const m of Object.values(this.mats)) m.dispose();
    this.glowTexture.dispose();
    this.openTexture.dispose();
    this.maskTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.renderer = null;
  }

  // ---------------------------------------------------------------- build

  private showFallback(err: unknown): void {
    const div = document.createElement('div');
    div.setAttribute('role', 'note');
    div.style.cssText =
      'display:flex;align-items:center;justify-content:center;height:100%;min-height:8rem;' +
      'padding:1rem;box-sizing:border-box;text-align:center;font:inherit;opacity:0.8;';
    div.textContent = 'The 3D telescope view needs WebGL, which is not available in this browser.';
    this.host.appendChild(div);
    this.fallback = div;
    console.warn('spike-telescope: WebGL unavailable', err);
  }

  private buildStatic(): void {
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(3, -4, 6);
    const fill = new DirectionalLight(0xffffff, 0.7);
    fill.position.set(-4, 3, -2);
    this.lights.add(new AmbientLight(0xffffff, 0.9), key, fill);
    this.scene.add(this.lights, this.root);

    this.star.scale.set(0.7, 0.7, 1);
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

  /** Mirrors, tube, star and sensor: everything that depends on the design only. */
  private rebuildHardware(): void {
    const d = (this.design = designCassegrain({ obstruction: this.config.obstruction, backFocus: BACK_FOCUS }));
    disposeTree(this.hardware);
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
    this.star.position.set(0, 0, this.zTop + 0.3);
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

    disposeTree(this.vanes);
    this.vanes.clear();
    config.struts.forEach((s, i) => {
      const g = vaneGeometry(s, d, this.housingRadius);
      if (g) this.vanes.add(new Mesh(g, i === this.highlight ? this.mats.vaneHi : this.mats.vane));
    });

    drawWavefront(this.maskTexture.image as HTMLCanvasElement, config);
    this.maskTexture.needsUpdate = true;
    this.waves.setStrut(hi, this.housingRadius);

    this.buildRays(hi);
    this.buildSensorLines();
    // Follow the highlighted vane only when the pose would actually change,
    // so unrelated edits don't undo the user's orbiting.
    const key = JSON.stringify([this.preset, hi, d.secondaryZ]);
    if (this.preset !== 'default' && key !== this.cameraKey) this.moveCamera();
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
    // ±θ along its normal (θ hugely exaggerated). The mirrors map a direction
    // to a point on the sensor, so they all land on the line ∥ n through the focus.
    const span = hi ? vaneSpan(hi, this.housingRadius) : null;
    if (hi && span) {
      const { ux, uy, nx, ny } = strutFrame(hi);
      const tilt = Math.min(MAX_DIFFRACTION_TILT, Math.atan(SPIKE_REACH / effectiveFocalLength(d)));
      const s0 = span.s0 + 0.06;
      const s1 = Math.min(span.s1, 1) - 0.12;
      for (const f of [0.1, 0.5, 0.9]) {
        const s = s0 + (s1 - s0) * f;
        const x = hi.offset * nx + s * ux;
        const y = hi.offset * ny + s * uy;
        // The light arriving at the vane, in the undiffracted colour.
        const incoming = traceRay(d, x, y, 0, 1, 0, startZ).points.slice(0, 2);
        pushPath(plain, incoming);
        for (const sign of [1, -1]) {
          const path = traceRay(d, x, y, sign * tilt, nx, ny, startZ);
          pushPath(bent, path.points.slice(1));
        }
      }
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
      const { nx, ny } = strutFrame(s);
      const isHi = i === this.highlight;
      // A thin strip (two triangles) from −L·n to +L·n.
      const w = isHi ? 0.009 : 0.005;
      const ax = -L * nx;
      const ay = -L * ny;
      const bx = L * nx;
      const by = L * ny;
      const ox = -ny * w; // across the strip, i.e. along the vane
      const oy = nx * w;
      (isHi ? bright : faint).push(
        ax - ox, ay - oy, z, bx - ox, by - oy, z, bx + ox, by + oy, z,
        ax - ox, ay - oy, z, bx + ox, by + oy, z, ax + ox, ay + oy, z,
      );
    });
    this.spikeFaint.geometry.dispose();
    this.spikeFaint.geometry = lineGeometry(faint);
    this.spikeLine.geometry.dispose();
    this.spikeLine.geometry = lineGeometry(bright);
  }

  // --------------------------------------------------------------- camera

  private presetPose(): CameraPose {
    return cameraPose(this.preset, this.design, this.config, this.highlight, this.zTop, this.width / this.height);
  }

  private jumpTo(pose: CameraPose): void {
    this.camera.position.copy(pose.position);
    this.controls?.target.copy(pose.target);
    this.camera.lookAt(pose.target);
    this.controls?.update();
  }

  private moveCamera(): void {
    const hi = this.highlight >= 0 ? this.config.struts[this.highlight] : null;
    this.cameraKey = JSON.stringify([this.preset, hi, this.design.secondaryZ]);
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
