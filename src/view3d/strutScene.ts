/**
 * The One strut tab's 3D scene: starlight travels from left to right, through
 * a round opening with one strut across it, a lens and onto a screen. The
 * light is drawn as a few translucent volumes, never as rays: the starlight
 * beam (gold) with flat wavefronts sliding along it, and the strut's fan
 * (pink), with bands flowing from the strut to the screen. See
 * docs/STRUT_TAB_SPEC.md and strutFan.ts for the geometry.
 *
 * World coordinates: the light travels along +x; y is up; pupil x is world z
 * (strutFan.ts).
 */
import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ThemeMode } from '../config/types';
import { CameraTween, type CameraPose } from './cameras';
import { createGlowTexture } from './textures';
import { STRUT_SCENE, STRUT_WIDTH, beamRadius, fanOpacity, fanShape, strutAxes, wavefrontPositions } from './strutFan';

export type StrutCamera = 'overview' | 'along' | 'across' | 'screen';
/** Walkthrough step, 1 to 5 (see the spec). */
export type StrutStep = 1 | 2 | 3 | 4 | 5;

interface Palette {
  beam: number;
  beamOpacity: number;
  wave: number;
  waveOpacity: number;
  fan: number;
  strut: number;
  ring: number;
  lens: number;
  screen: number;
  star: number;
}

const PALETTES: Record<ThemeMode, Palette> = {
  light: {
    beam: 0xe0a21a,
    beamOpacity: 0.1,
    wave: 0xc98a00,
    waveOpacity: 0.5,
    fan: 0xe0307a,
    strut: 0x2a2e36,
    ring: 0x8a93a3,
    lens: 0x7fb0e0,
    screen: 0x2a3144,
    star: 0xf2a516,
  },
  dark: {
    beam: 0xffcf6a,
    beamOpacity: 0.08,
    wave: 0xffd27a,
    waveOpacity: 0.45,
    fan: 0xff5c9d,
    strut: 0xc3c9d3,
    ring: 0x4a5262,
    lens: 0x9cc8ff,
    screen: 0x1b2030,
    star: 0xfff0c8,
  },
};

const CAMERA_FOV = 34;
const DEG = Math.PI / 180;
/** Fade time for parts that appear or disappear between steps (seconds). */
const FADE_S = 0.6;
/** The strut is drawn at least this wide, so it stays visible. */
const MIN_DRAWN_WIDTH = 0.02;
/** Outer radius of the plate that holds the opening. */
const RING_OUTER = 1.32;
const LABEL_MIN_WIDTH = 380;

type LabelKey = 'light' | 'star' | 'opening' | 'strut' | 'shadow' | 'fan' | 'lens' | 'screen' | 'spike';
const LABEL_TEXT: Record<LabelKey, string> = {
  light: 'light →',
  star: 'Star',
  opening: 'Opening',
  strut: 'Strut',
  shadow: 'Shadow',
  fan: 'Spread light (fan)',
  lens: 'Lens',
  screen: 'Screen',
  spike: 'Spike',
};
/** The first step at which each label shows. */
const LABEL_STEP: Record<LabelKey, StrutStep> = {
  light: 1,
  star: 1,
  opening: 1,
  screen: 1,
  lens: 2,
  strut: 3,
  shadow: 3,
  fan: 3,
  spike: 4,
};

const WAVE_VERTEX = /* glsl */ `
  varying vec2 vLocal;
  varying float vX;
  void main() {
    vLocal = position.xy;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vX = w.x;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

/** A wavefront disc: a bright rim and a faint fill, with the strut's shadow cut out past the strut. */
const WAVE_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  uniform float strutX;
  uniform float startX;
  uniform float endX;
  uniform float cut;
  uniform vec2 normal;
  uniform float halfWidth;
  uniform float only;
  varying vec2 vLocal;
  varying float vX;
  void main() {
    float r = length(vLocal);
    if (r > 1.0) discard;
    float rim = smoothstep(0.86, 0.99, r) * (1.0 - smoothstep(0.99, 1.0, r));
    float a = 0.16 + 0.84 * rim;
    a *= smoothstep(startX, startX + 0.6, vX) * (1.0 - smoothstep(endX - 0.35, endX, vX));
    float d = abs(dot(vLocal, normal));
    float inStrip = 1.0 - smoothstep(halfWidth, halfWidth + 0.012, d);
    if (vX > strutX + 0.03) {
      // Past the strut: only the starlight goes on (with the strut's shadow cut out);
      // with only the light the strut spreads shown, none of it does.
      if (only > 0.5) discard;
      a *= 1.0 - cut * inStrip;
    }
    if (a < 0.003) discard;
    gl_FragColor = vec4(color, a * opacity);
  }
`;

const FAN_VERTEX = /* glsl */ `
  varying float vX;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vX = w.x;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

/** The fan: translucent, with bands that travel with the wavefronts. */
const FAN_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  uniform float phase;
  uniform float spacing;
  varying float vX;
  void main() {
    float b = 0.5 + 0.5 * cos(6.2831853 * (vX - phase) / spacing);
    float a = opacity * (0.4 + 0.6 * b * b);
    gl_FragColor = vec4(color, a);
  }
`;

/** Dispose the geometries below `root` (materials are shared and disposed once). */
function disposeGeometries(root: Group): void {
  root.traverse((o) => {
    if (!(o instanceof Sprite)) (o as Partial<Mesh>).geometry?.dispose();
  });
}

/** A unit-direction pose fitted to points, with y up. */
function fitDistance(points: Vector3[], target: Vector3, dir: Vector3, fovDeg: number, aspect: number): number {
  const f = dir.clone().negate();
  const r = new Vector3().crossVectors(f, new Vector3(0, 1, 0));
  if (r.lengthSq() < 1e-12) r.set(0, 0, 1);
  r.normalize();
  const v = new Vector3().crossVectors(r, f).normalize();
  const tanV = Math.tan((fovDeg * DEG) / 2);
  const tanH = tanV * Math.max(aspect, 1e-3);
  let dist = 0;
  const p = new Vector3();
  for (const q of points) {
    p.subVectors(q, target);
    const depth = p.dot(f);
    dist = Math.max(dist, Math.abs(p.dot(r)) / tanH - depth, Math.abs(p.dot(v)) / tanV - depth);
  }
  return dist;
}

/** Points on a circle of radius r around the axis at x. */
function ringPoints(x: number, r: number, n = 16): Vector3[] {
  const out: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    out.push(new Vector3(x, r * Math.sin(a), r * Math.cos(a)));
  }
  return out;
}

export interface StrutSceneOptions {
  theme: ThemeMode;
  reducedMotion?: boolean;
}

export class StrutScene {
  private readonly host: HTMLElement;
  private readonly reducedMotion: boolean;
  private renderer: WebGLRenderer | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.05, 100);
  private controls: OrbitControls | null = null;
  private readonly tween = new CameraTween(900);
  private readonly pose: CameraPose = { position: new Vector3(), target: new Vector3() };
  private preset: StrutCamera = 'overview';
  private userMoved = false;
  /**
   * Whether the along/across views swing round to follow the strut as it turns. Off in the
   * article, where turning the strut stands for rotating the whole system in front of a still camera.
   */
  followStrut = true;
  /** The strut angle the along/across views were last framed for, used when they don't follow it. */
  private poseAngle = 0;
  private palette: Palette;

  private angle = 30;
  private width: number = STRUT_WIDTH.start;
  private step: StrutStep = 1;
  /** Fades: current and target visibility of the lens and the strut (0..1). */
  private lensShown = 0;
  private strutShown = 0;
  private builtFocus = -1;
  private paused = false;
  /** Show only the light the strut spreads: past the strut, hide the starlight (beam, wavefronts, focus) and keep the fan. */
  private strutOnly = false;
  private beamEnd: number = STRUT_SCENE.lensX;
  private lastOrbit = { azimuth: NaN, elevation: NaN };
  private simTime = 0.3;

  private readonly mats = {
    beam: new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide }),
    strut: new MeshStandardMaterial({ metalness: 0.2, roughness: 0.6, transparent: true }),
    ring: new MeshStandardMaterial({ metalness: 0.1, roughness: 0.8, side: DoubleSide }),
    lens: new MeshStandardMaterial({ metalness: 0, roughness: 0.15, transparent: true, depthWrite: false }),
    lensRim: new MeshStandardMaterial({ metalness: 0.2, roughness: 0.5, transparent: true }),
    screen: new MeshStandardMaterial({ metalness: 0.1, roughness: 0.85 }),
    image: new MeshBasicMaterial({ toneMapped: false }),
    star: new SpriteMaterial({ transparent: true, depthWrite: false }),
    focus: new SpriteMaterial({ transparent: true, depthWrite: false }),
    wave: new ShaderMaterial({
      vertexShader: WAVE_VERTEX,
      fragmentShader: WAVE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: {
        color: { value: new Color() },
        opacity: { value: 0.5 },
        strutX: { value: STRUT_SCENE.strutX },
        startX: { value: STRUT_SCENE.beamStartX },
        endX: { value: STRUT_SCENE.screenX },
        cut: { value: 0 },
        normal: { value: new Vector2(0, 1) },
        halfWidth: { value: 0.025 },
        only: { value: 0 },
      },
    }),
    fan: new ShaderMaterial({
      vertexShader: FAN_VERTEX,
      fragmentShader: FAN_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: {
        color: { value: new Color() },
        opacity: { value: 0.3 },
        phase: { value: 0 },
        spacing: { value: STRUT_SCENE.waveSpacing },
      },
    }),
  };
  private readonly glowTexture: CanvasTexture;
  private imageTexture: CanvasTexture | null = null;

  private readonly root = new Group();
  private readonly beamBefore: Mesh;
  private readonly beamAfter: Mesh;
  private readonly waves = new Group();
  private readonly strutGroup = new Group();
  private readonly strutBar: Mesh;
  private readonly lensGroup = new Group();
  private readonly fan: Mesh;
  private readonly star: Sprite;
  private readonly focusSpot: Sprite;
  private readonly imageDisc: Mesh;
  private labelLayer: HTMLElement | null = null;
  private readonly labels = new Map<LabelKey, HTMLElement>();

  private isRunning = false;
  private raf = 0;
  private lastNow = 0;
  private disposed = false;
  private viewWidth = 1;
  private viewHeight = 1;

  constructor(host: HTMLElement, options: StrutSceneOptions) {
    this.host = host;
    this.reducedMotion = options.reducedMotion ?? false;
    this.palette = PALETTES[options.theme];
    this.glowTexture = createGlowTexture();
    this.mats.star.map = this.glowTexture;
    this.mats.focus.map = this.glowTexture;

    const { beamStartX, lensX, strutX, screenX, starX, screenHalf, lensRadius, imageRadius } = STRUT_SCENE;
    this.beamBefore = new Mesh(this.cylinder(beamStartX, lensX, 1, 1), this.mats.beam);
    this.beamAfter = new Mesh(new BufferGeometry(), this.mats.beam);
    this.strutBar = new Mesh(new BoxGeometry(1, 1, 1), this.mats.strut);
    this.fan = new Mesh(new BufferGeometry(), this.mats.fan);
    this.star = new Sprite(this.mats.star);
    this.focusSpot = new Sprite(this.mats.focus);
    this.imageDisc = new Mesh(new CircleGeometry(imageRadius, 96), this.mats.image);

    try {
      this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch (err) {
      this.showFallback(err);
      return;
    }
    const renderer = this.renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    host.appendChild(canvas);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 30;
    this.controls.addEventListener('start', this.onControlsStart);

    // Lights.
    const key = new DirectionalLight(0xffffff, 2);
    key.position.set(-2, 5, 4);
    const fill = new DirectionalLight(0xffffff, 0.6);
    fill.position.set(3, -2, -4);
    this.scene.add(new AmbientLight(0xffffff, 1), key, fill, this.root);

    // The star and the beam.
    this.star.position.set(starX, 0, 0);
    this.star.scale.set(1.1, 1.1, 1);
    this.beamBefore.renderOrder = 1;
    this.beamAfter.renderOrder = 1;

    // The opening: a plate with a round hole, holding the strut.
    const plate = new Mesh(new RingGeometry(1, RING_OUTER, 96, 1), this.mats.ring);
    plate.rotation.y = -Math.PI / 2;
    plate.position.x = strutX;
    const rimTorus = new Mesh(new TorusGeometry(1, 0.012, 8, 96), this.mats.ring);
    rimTorus.rotation.y = -Math.PI / 2;
    rimTorus.position.x = strutX;
    this.strutGroup.add(this.strutBar);

    // The lens: a thin glassy lens shape and a rim.
    const glass = new Mesh(new SphereGeometry(lensRadius, 64, 24), this.mats.lens);
    glass.scale.set(0.1, 1, 1);
    const lensRim = new Mesh(new TorusGeometry(lensRadius, 0.022, 10, 96), this.mats.lensRim);
    lensRim.rotation.y = -Math.PI / 2;
    this.lensGroup.add(glass, lensRim);
    this.lensGroup.position.x = lensX;
    glass.renderOrder = 3;

    // The screen: a dark plate facing the lens, with the image in a disc on it.
    const screenPlate = new Mesh(new BoxGeometry(0.05, 2 * screenHalf, 2 * screenHalf), this.mats.screen);
    screenPlate.position.x = screenX + 0.03;
    this.imageDisc.rotation.y = -Math.PI / 2; // local x → world z, normal → −x (toward the lens)
    this.imageDisc.position.x = screenX - 0.002;
    this.focusSpot.position.set(screenX - 0.02, 0, 0);
    this.focusSpot.scale.set(0.22, 0.22, 1);
    this.focusSpot.renderOrder = 6;

    // Wavefronts: one disc per slot, moved each frame.
    const disc = new CircleGeometry(1, 72);
    const count = wavefrontPositions(0).length;
    for (let i = 0; i < count; i++) {
      const m = new Mesh(disc, this.mats.wave);
      m.rotation.y = -Math.PI / 2;
      m.renderOrder = 2;
      this.waves.add(m);
    }
    this.fan.renderOrder = 4;

    this.root.add(
      this.star,
      this.beamBefore,
      this.beamAfter,
      this.waves,
      plate,
      rimTorus,
      this.strutGroup,
      this.fan,
      this.lensGroup,
      screenPlate,
      this.imageDisc,
      this.focusSpot,
    );

    this.buildLabels();
    this.applyTheme();
    this.rebuildStrut();
    this.applyStep(true);
    this.resize(host.clientWidth || 640, host.clientHeight || 400);
    this.jumpTo(this.presetPose());
  }

  /** False when WebGL is unavailable (or the context was lost). */
  get supported(): boolean {
    return this.renderer !== null;
  }

  get running(): boolean {
    return this.isRunning;
  }

  get currentCamera(): StrutCamera {
    return this.preset;
  }

  /** Called when the 3D view becomes unavailable after construction (context loss). */
  onUnsupported: (() => void) | null = null;

  setStrut(angleDeg: number, width: number): void {
    if (!this.renderer) return;
    const turned = angleDeg !== this.angle;
    this.angle = angleDeg;
    this.width = width;
    this.rebuildStrut();
    // The along/across views follow the strut as it turns.
    if (turned && this.followStrut && (this.preset === 'along' || this.preset === 'across') && !this.userMoved) {
      this.tween.cancel();
      this.jumpTo(this.presetPose());
    }
    this.requestRender();
  }

  setStep(step: StrutStep, camera: StrutCamera): void {
    if (!this.renderer) return;
    this.step = step;
    this.applyStep(this.reducedMotion);
    this.setCameraPreset(camera);
  }

  setCameraPreset(p: StrutCamera): void {
    if (!this.renderer) return;
    this.preset = p;
    this.userMoved = false;
    this.poseAngle = this.angle;
    const to = this.presetPose();
    if (this.reducedMotion) this.jumpTo(to);
    else this.tween.start({ position: this.camera.position.clone(), target: this.controls!.target.clone() }, to, performance.now());
    this.requestRender();
  }

  /** The image on the screen: a square canvas whose inscribed disc is the image. Call imageChanged() after redrawing it. */
  setImage(canvas: HTMLCanvasElement): void {
    if (!this.renderer) return;
    this.imageTexture?.dispose();
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    this.imageTexture = tex;
    this.mats.image.map = tex;
    this.mats.image.needsUpdate = true;
    this.requestRender();
  }

  imageChanged(): void {
    if (this.imageTexture) this.imageTexture.needsUpdate = true;
    this.requestRender();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setTheme(t: ThemeMode): void {
    if (!this.renderer) return;
    this.palette = PALETTES[t];
    this.applyTheme();
    this.requestRender();
  }

  start(): void {
    if (!this.renderer || this.isRunning) return;
    this.isRunning = true;
    this.lastNow = 0;
    this.schedule();
  }

  stop(): void {
    this.isRunning = false;
  }

  resize(width: number, height: number): void {
    if (!this.renderer) return;
    this.viewWidth = Math.max(1, Math.floor(width));
    this.viewHeight = Math.max(1, Math.floor(height));
    this.renderer.setSize(this.viewWidth, this.viewHeight, false);
    this.camera.aspect = this.viewWidth / this.viewHeight;
    this.camera.updateProjectionMatrix();
    if (!this.userMoved && !this.tween.active) this.jumpTo(this.presetPose());
    this.requestRender();
  }

  renderOnce(): void {
    if (!this.renderer) return;
    this.updateMoving();
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
    this.emitOrbit();
  }

  /** Called (at most once per frame) when the camera's turn or tilt changes, by any means. */
  onOrbitChange: ((orbit: { azimuth: number; elevation: number }) => void) | null = null;

  /**
   * The camera's direction from the point it looks at, in degrees. Turn
   * (azimuth) is about the vertical: 0 looks at the light's path square-on
   * from the side, with the screen on the right; positive turns the scene so
   * the star comes toward the viewer (as dragging right does). Tilt
   * (elevation) is the angle above the horizontal.
   */
  getOrbit(): { azimuth: number; elevation: number } {
    const o = this.camera.position.clone().sub(this.controls?.target ?? new Vector3());
    const r = o.length() || 1;
    return {
      azimuth: -(Math.atan2(o.x, o.z) * 180) / Math.PI,
      elevation: (Math.asin(Math.max(-1, Math.min(1, o.y / r))) * 180) / Math.PI,
    };
  }

  /** Put the camera at this turn and tilt, keeping its distance and target. */
  setOrbit(azimuthDeg: number, elevationDeg: number): void {
    if (!this.renderer || !this.controls) return;
    this.tween.cancel();
    this.userMoved = true;
    this.onUserMove?.();
    const target = this.controls.target;
    const r = this.camera.position.distanceTo(target);
    const az = (-azimuthDeg * Math.PI) / 180;
    const el = (Math.max(-85, Math.min(85, elevationDeg)) * Math.PI) / 180;
    this.camera.position.set(
      target.x + r * Math.cos(el) * Math.sin(az),
      target.y + r * Math.sin(el),
      target.z + r * Math.cos(el) * Math.cos(az),
    );
    this.camera.lookAt(target);
    this.controls.update();
    this.requestRender();
  }

  setStrutOnly(on: boolean): void {
    if (!this.renderer) return;
    this.strutOnly = on;
    this.updateFades(0);
    this.requestRender();
  }

  private emitOrbit(): void {
    if (!this.onOrbitChange) return;
    const o = this.getOrbit();
    if (Math.abs(o.azimuth - this.lastOrbit.azimuth) < 0.05 && Math.abs(o.elevation - this.lastOrbit.elevation) < 0.05) return;
    this.lastOrbit = o;
    this.onOrbitChange(o);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.teardown(true);
  }

  // ---------------------------------------------------------------- internals

  private teardown(loseContext: boolean): void {
    this.isRunning = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    const renderer = this.renderer;
    if (!renderer) return;
    this.renderer = null;
    this.controls?.removeEventListener('start', this.onControlsStart);
    this.controls?.dispose();
    this.controls = null;
    renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    disposeGeometries(this.root);
    for (const m of Object.values(this.mats)) m.dispose();
    this.glowTexture.dispose();
    this.imageTexture?.dispose();
    this.labelLayer?.remove();
    this.labelLayer = null;
    if (loseContext) renderer.forceContextLoss();
    renderer.dispose();
    renderer.domElement.remove();
  }

  private readonly onContextLost = (): void => {
    if (this.disposed || !this.renderer) return;
    this.teardown(false);
    this.showFallback(new Error('WebGL context lost'));
    this.onUnsupported?.();
  };

  private readonly onControlsStart = (): void => {
    this.userMoved = true;
    this.tween.cancel();
    this.onUserMove?.();
  };

  /** Called when the reader turns the view by hand (dragging, or the turn and tilt sliders). */
  onUserMove: (() => void) | null = null;

  private showFallback(err: unknown): void {
    const div = document.createElement('div');
    div.setAttribute('role', 'note');
    div.className = 'strut-fallback';
    div.textContent = 'The 3D view needs WebGL, which is not available here. The flat views beside it still work.';
    this.host.appendChild(div);
    console.warn('diffraction-spikes: WebGL unavailable', err);
  }

  /** A cylinder (or cone) along x from x0 (radius r0) to x1 (radius r1), open-ended. */
  private cylinder(x0: number, x1: number, r0: number, r1: number): BufferGeometry {
    const g = new CylinderGeometry(r1, r0, x1 - x0, 72, 1, true);
    g.rotateZ(-Math.PI / 2); // +y (the top, radius r1) → +x
    g.translate((x0 + x1) / 2, 0, 0);
    return g;
  }

  private applyTheme(): void {
    const p = this.palette;
    const m = this.mats;
    m.beam.color.set(p.beam);
    m.beam.opacity = p.beamOpacity;
    (m.wave.uniforms.color.value as Color).set(p.wave);
    m.wave.uniforms.opacity.value = p.waveOpacity;
    (m.fan.uniforms.color.value as Color).set(p.fan);
    m.strut.color.set(p.strut);
    m.ring.color.set(p.ring);
    m.lens.color.set(p.lens);
    m.lensRim.color.set(p.ring);
    m.screen.color.set(p.screen);
    m.star.color.set(p.star);
    m.focus.color.set(0xfff3cf);
    // The image is mostly faint light on black: brighten it on the screen so the spike reads in 3D.
    m.image.color.setScalar(1.7);
  }

  /** Strut bar, the fan and the wavefronts' cut-out, for the current angle and width. */
  private rebuildStrut(): void {
    const { ux, uy, nx, ny } = strutAxes(this.angle);
    const drawn = Math.max(this.width, MIN_DRAWN_WIDTH);
    // Box axes: local x along the strut, y across it, z along the light (−x keeps the basis right-handed).
    const basis = new Matrix4().makeBasis(new Vector3(0, uy, ux), new Vector3(0, ny, nx), new Vector3(-1, 0, 0));
    this.strutBar.matrixAutoUpdate = false;
    this.strutBar.matrix.copy(basis).multiply(new Matrix4().makeScale(2 * 1.06, drawn, 0.06));
    this.strutBar.matrix.setPosition(STRUT_SCENE.strutX, 0, 0);
    this.strutBar.matrixWorldNeedsUpdate = true;

    const shape = fanShape(this.angle, this.width);
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(shape.triangles, 3));
    this.fan.geometry.dispose();
    this.fan.geometry = g;

    const u = this.mats.wave.uniforms;
    (u.normal.value as Vector2).set(nx, ny);
    u.halfWidth.value = this.width / 2;
  }

  /** Set fade targets for the current step (instant if `instant`). */
  private applyStep(instant: boolean): void {
    if (instant) {
      this.lensShown = this.step >= 2 ? 1 : 0;
      this.strutShown = this.step >= 3 ? 1 : 0;
    }
    this.updateFades(0);
  }

  /** Move the fades toward their targets by dt seconds and apply them. */
  private updateFades(dt: number): void {
    const toward = (v: number, target: number) => {
      const s = dt / FADE_S;
      return target > v ? Math.min(target, v + s) : Math.max(target, v - s);
    };
    this.lensShown = toward(this.lensShown, this.step >= 2 ? 1 : 0);
    this.strutShown = toward(this.strutShown, this.step >= 3 ? 1 : 0);

    const lens = this.lensShown;
    this.lensGroup.visible = lens > 0.001;
    this.mats.lens.opacity = 0.28 * lens;
    this.mats.lensRim.opacity = lens;
    this.mats.focus.opacity = lens;
    this.focusSpot.visible = lens > 0.001 && !this.strutOnly;
    // The incoming starlight is unchanged up to the strut; past it, only the fan is left.
    this.beamAfter.visible = !this.strutOnly;
    const beamEnd = this.strutOnly ? STRUT_SCENE.strutX : STRUT_SCENE.lensX;
    if (beamEnd !== this.beamEnd) {
      this.beamEnd = beamEnd;
      this.beamBefore.geometry.dispose();
      this.beamBefore.geometry = this.cylinder(STRUT_SCENE.beamStartX, beamEnd, 1, 1);
    }
    this.mats.wave.uniforms.only.value = this.strutOnly ? 1 : 0;
    const focus = Math.round(lens * 100) / 100;
    if (focus !== this.builtFocus) {
      this.builtFocus = focus;
      const { lensX, screenX } = STRUT_SCENE;
      this.beamAfter.geometry.dispose();
      this.beamAfter.geometry = this.cylinder(lensX, screenX, 1, Math.max(0.002, beamRadius(screenX, focus)));
    }

    const s = this.strutShown;
    this.strutGroup.visible = s > 0.001;
    this.mats.strut.opacity = s;
    this.fan.visible = s > 0.001;
    this.mats.fan.uniforms.opacity.value = fanOpacity(this.width) * s;
    this.mats.wave.uniforms.cut.value = s;
  }

  /** Wavefronts and the fan's bands. */
  private updateMoving(): void {
    const xs = wavefrontPositions(this.simTime);
    const focus = this.lensShown;
    this.waves.children.forEach((m, i) => {
      const x = xs[i];
      if (x === undefined) {
        m.visible = false;
        return;
      }
      const r = beamRadius(x, focus);
      m.visible = r > 0.01;
      m.position.set(x, 0, 0);
      m.scale.set(r, r, 1);
    });
    const { waveSpeed } = STRUT_SCENE;
    this.mats.fan.uniforms.phase.value = this.simTime * waveSpeed;
  }

  private schedule(): void {
    if (this.raf || !this.isRunning) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private requestRender(): void {
    if (this.isRunning) this.schedule();
    else this.renderOnce();
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.isRunning || !this.renderer) return;
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    if (!this.paused) this.simTime += dt;
    this.updateFades(dt);
    if (this.tween.active) {
      this.tween.step(now, this.pose);
      this.camera.position.copy(this.pose.position);
      this.controls!.target.copy(this.pose.target);
    }
    this.controls?.update();
    this.renderOnce();
    this.schedule();
  };

  private jumpTo(p: CameraPose): void {
    this.camera.position.copy(p.position);
    this.controls?.target.copy(p.target);
    this.camera.lookAt(p.target);
    this.controls?.update();
  }

  /** The pose of the current preset, framed for the current aspect. */
  private presetPose(): CameraPose {
    const { starX, beamStartX, strutX, lensX, screenX, screenHalf, lensRadius } = STRUT_SCENE;
    const aspect = this.viewWidth / this.viewHeight;
    // Re-framed on a resize: in the article (followStrut off) keep the angle the view was set for.
    const { ux, uy, nx, ny } = strutAxes(this.followStrut ? this.angle : this.poseAngle);
    const sideways = (dx: number, py: number, pz: number): Vector3 => {
      // A direction mostly along a pupil vector (world (0, py, pz)). With y up, the screen
      // is on the right (the light travels left to right) only if the camera is on the +z
      // side, so pick that sign, and lean toward +z when the vector is nearly vertical.
      const d = new Vector3(dx, py, pz);
      if (d.z < 0) d.set(dx, -py, -pz);
      if (d.z < 0.35) d.z = 0.35;
      return d.normalize();
    };
    const screenCorners = [-1, 1].flatMap((a) => [-1, 1].map((b) => new Vector3(screenX, a * screenHalf, b * screenHalf)));
    let target: Vector3;
    let dir: Vector3;
    let pts: Vector3[];
    let margin = 1.04;
    switch (this.preset) {
      case 'along':
        target = new Vector3((strutX + screenX) / 2 - 0.3, 0, 0);
        dir = sideways(-0.12, uy, ux);
        pts = [...ringPoints(strutX, RING_OUTER, 8), ...ringPoints(lensX, lensRadius, 8), ...screenCorners];
        break;
      case 'across':
        target = new Vector3((strutX + screenX) / 2 - 0.3, 0, 0);
        dir = sideways(-0.12, ny, nx);
        pts = [...ringPoints(strutX, RING_OUTER, 8), ...ringPoints(lensX, lensRadius, 8), ...screenCorners];
        break;
      case 'screen':
        target = new Vector3(screenX - 0.4, 0, 0);
        dir = new Vector3(-1, 0.42, 0.62).normalize();
        pts = [...screenCorners, ...ringPoints(screenX - 0.8, 1, 8)];
        margin = 1.08;
        break;
      default:
        target = new Vector3((starX + screenX) / 2 + 0.2, -0.1, 0);
        dir = new Vector3(-0.38, 0.5, 1).normalize();
        pts = [
          new Vector3(starX - 0.5, 0.5, 0),
          new Vector3(starX - 0.5, -0.5, 0),
          ...ringPoints(beamStartX, 1, 8),
          ...ringPoints(strutX, RING_OUTER, 8),
          ...screenCorners,
        ];
    }
    const dist = fitDistance(pts, target, dir, CAMERA_FOV, aspect) * margin;
    return { position: target.clone().addScaledVector(dir, dist), target };
  }

  private buildLabels(): void {
    const layer = document.createElement('div');
    layer.className = 'part-labels';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
    for (const [key, text] of Object.entries(LABEL_TEXT) as [LabelKey, string][]) {
      const el = document.createElement('span');
      el.className = `part-label strut-label strut-label-${key}`;
      el.textContent = text;
      layer.appendChild(el);
      this.labels.set(key, el);
    }
    this.host.appendChild(layer);
    this.labelLayer = layer;
  }

  /** World anchors of the labels. */
  private anchor(key: LabelKey): Vector3 | null {
    const { starX, beamStartX, strutX, lensX, screenX, screenHalf, lensRadius } = STRUT_SCENE;
    const { ux, uy, nx, ny } = strutAxes(this.angle);
    // "Up" in the pupil for the labels: whichever of ±u (or ±n) points more upward on screen.
    const up = (px: number, py: number) => (py + 0.3 * px >= 0 ? [px, py] : [-px, -py]);
    const [au, bu] = up(ux, uy);
    const [an, bn] = up(nx, ny);
    const shape = fanShape(this.angle, this.width);
    switch (key) {
      case 'light':
        return new Vector3(beamStartX + 0.7, 1.15, 0);
      case 'star':
        return new Vector3(starX, 0.55, 0);
      case 'opening':
        return new Vector3(strutX, -RING_OUTER, 0);
      case 'strut':
        return new Vector3(strutX, 1.05 * bu, 1.05 * au);
      case 'shadow': {
        const x = (strutX + lensX) / 2;
        return new Vector3(x, 0.55 * bu, 0.55 * au);
      }
      case 'fan': {
        const x = strutX + 0.75 * (lensX - strutX);
        const s = 0.75 * shape.beta + 0.02;
        return new Vector3(x, bu * 1 + bn * s, au * 1 + an * s);
      }
      case 'lens':
        return new Vector3(lensX, lensRadius + 0.05, 0);
      case 'screen':
        return new Vector3(screenX, screenHalf, screenHalf);
      case 'spike': {
        const r = Math.max(0.15, 0.85 * shape.reach);
        return new Vector3(screenX, bn * r, an * r);
      }
    }
    return null;
  }

  private placeLabels(): void {
    const layer = this.labelLayer;
    if (!layer) return;
    const show = this.viewWidth >= LABEL_MIN_WIDTH;
    layer.style.visibility = show ? '' : 'hidden';
    if (!show) return;
    const p = new Vector3();
    const items: { el: HTMLElement; x: number; y: number }[] = [];
    for (const [key, el] of this.labels) {
      const a = LABEL_STEP[key] <= this.step ? this.anchor(key) : null;
      const hidden =
        (key === 'lens' && this.lensShown < 0.5) ||
        (LABEL_STEP[key] >= 3 && this.strutShown < 0.5) ||
        (key === 'shadow' && this.strutOnly);
      if (!a || hidden) {
        el.style.display = 'none';
        continue;
      }
      p.copy(a).project(this.camera);
      const visible = p.z < 1 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1;
      el.style.display = visible ? '' : 'none';
      if (visible) items.push({ el, x: ((p.x + 1) / 2) * this.viewWidth, y: ((1 - p.y) / 2) * this.viewHeight });
    }
    items.sort((a, b) => a.y - b.y);
    const placed: { x0: number; x1: number; y: number; h: number }[] = [];
    for (const { el, x, y: y0 } of items) {
      const w = el.offsetWidth;
      const h = el.offsetHeight || 18;
      const flip = x + 6 + w > this.viewWidth - 4;
      const x0 = flip ? x - 6 - w : x + 6;
      let y = y0;
      for (const q of placed) {
        if (x0 < q.x1 && x0 + w > q.x0 && Math.abs(y - q.y) < (h + q.h) / 2 + 2) y = q.y + (h + q.h) / 2 + 2;
      }
      placed.push({ x0, x1: x0 + w, y, h });
      el.style.transform = `translate(${Math.round(x0)}px, ${Math.round(y - h / 2)}px)`;
    }
  }
}
