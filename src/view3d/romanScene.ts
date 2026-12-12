/**
 * The Roman model tab's 3D view: NASA's model of the Nancy Grace Roman Space
 * Telescope (regrouped into parts by scripts/roman-model.mjs), with each part
 * shown or hidden, three camera views, and the Telescopes tab's Roman struts
 * drawn over the model in a plane in front of it.
 *
 * Model frame (NASA's): +x runs from the sky into the telescope, +y towards
 * the solar panels. Seen from the star (looking along +x, +y up), +z is to the
 * right, so the Telescopes tab's pupil coordinates (u right, v up) are (z, y).
 *
 * The camera is orthographic: in the view from the star every strut then
 * appears exactly as its shadow on the entrance pupil, whatever its depth.
 * Renders on demand (after a change), not every frame.
 */
import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  OrthographicCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  Spherical,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { Strut, ThemeMode } from '../config/types';
import { ROMAN_MODEL } from '../data/romanModel';
import modelUrl from '../assets/roman.gltf.json?url';

/** The model's parts, as scripts/roman-model.mjs names them, outside in. */
export const ROMAN_PARTS = ['sunshade', 'solar', 'spacecraft', 'frame', 'baffles', 'primary', 'secondary', 'struts'] as const;
export type RomanPart = (typeof ROMAN_PARTS)[number];

export type RomanCamera = 'overview' | 'star' | 'side';

/** Where the overlay's plane sits: just in front of the secondary mirror (the frontmost optic). */
const OVERLAY_X = -92;
/** Strut overlay width, model units (the model's tubes are 1.6 wide). */
const OVERLAY_WIDTH = 0.9;

const PALETTE: Record<ThemeMode, { overlay: number; ring: number }> = {
  dark: { overlay: 0xff5c9d, ring: 0xff5c9d },
  light: { overlay: 0xe0307a, ring: 0xe0307a },
};

export interface RomanSceneOptions {
  theme: ThemeMode;
  reducedMotion?: boolean;
  /** Bytes received so far, and the total if known. */
  onProgress?: (loaded: number, total: number) => void;
}

export class RomanScene {
  private renderer: WebGLRenderer | null = null;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 1, 5000);
  private controls: OrbitControls | null = null;
  private readonly parts = new Map<RomanPart, Object3D>();
  private readonly overlay = new Group();
  private readonly overlayMat = new MeshBasicMaterial({ side: DoubleSide, depthTest: false, transparent: true, opacity: 0.9 });
  private readonly ringMat = new MeshBasicMaterial({ side: DoubleSide, depthTest: false, transparent: true, opacity: 0.55 });
  private readonly center = new Vector3();
  private radius = 200;
  private aspect = 1;
  private frame = 0;
  private tween: { from: Spherical; to: Spherical; zoomFrom: number; zoomTo: number; t0: number } | null = null;
  private readonly reducedMotion: boolean;
  private disposed = false;
  private hidden = new Set<RomanPart>();
  private overlayShown = false;
  /** The primary mirror's radius as the model draws it (model units), as measured by scripts/roman-model.mjs. */
  private readonly primaryRadius = ROMAN_MODEL.primaryRadius;
  private presetStruts: Strut[] = [];
  private obstruction = 0;

  /** The model has loaded and is shown. */
  loaded = false;
  onCameraMoved: (() => void) | null = null;

  constructor(
    host: HTMLElement,
    private readonly options: RomanSceneOptions,
  ) {
    this.reducedMotion = options.reducedMotion ?? false;
    try {
      this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch (err) {
      console.warn('diffraction-spikes: WebGL unavailable', err);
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
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.minZoom = 0.4;
    this.controls.maxZoom = 12;
    this.controls.addEventListener('change', this.requestRender);
    this.controls.addEventListener('start', this.onControlsStart);

    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(-1.5, 2, 1.2);
    const fill = new DirectionalLight(0xffffff, 0.8);
    fill.position.set(1, -1, -1.5);
    this.scene.add(new AmbientLight(0xffffff, 1.1), key, fill, this.overlay);
    this.overlay.visible = false;
    this.overlay.renderOrder = 10;
    this.setTheme(options.theme);
  }

  get supported(): boolean {
    return this.renderer !== null;
  }

  /** Loads the model. Resolves once it is shown; rejects if it cannot be loaded. */
  async load(): Promise<void> {
    if (!this.renderer) throw new Error('WebGL unavailable');
    // DRACOLoader's default decoder files are bundled by Vite (three resolves them with import.meta.url).
    const draco = new DRACOLoader();
    draco.setWorkerLimit(2);
    const loader = new GLTFLoader().setDRACOLoader(draco);
    try {
      const gltf = await loader.loadAsync(modelUrl, (e) => this.options.onProgress?.(e.loaded, e.lengthComputable ? e.total : 0));
      if (this.disposed) throw new Error('disposed while loading');
      const root = gltf.scene.getObjectByName('roman') ?? gltf.scene;
      for (const id of ROMAN_PARTS) {
        const part = root.getObjectByName(id);
        if (part) this.parts.set(id, part);
      }
      this.styleMaterials();
      this.scene.add(gltf.scene);
      const box = new Box3().setFromObject(gltf.scene);
      box.getCenter(this.center);
      this.radius = box.getSize(new Vector3()).length() / 2;
      this.buildOverlay();
      this.applyVisibility();
      this.loaded = true;
      this.overlay.visible = this.overlayShown;
      this.setCamera('overview', false);
    } finally {
      draco.dispose();
    }
  }

  setPartShown(part: RomanPart, shown: boolean): void {
    if (shown) this.hidden.delete(part);
    else this.hidden.add(part);
    this.applyVisibility();
  }

  /** The preset's struts, in units of the primary's radius, and its central obstruction. */
  setPreset(struts: Strut[], obstruction: number): void {
    this.presetStruts = struts;
    this.obstruction = obstruction;
    this.buildOverlay();
  }

  setOverlayShown(shown: boolean): void {
    this.overlayShown = shown;
    this.overlay.visible = shown && this.loaded;
    this.requestRender();
  }

  setCamera(view: RomanCamera, animate = true): void {
    if (!this.controls) return;
    // Spherical about the model's centre: phi from +y, theta from +z toward +x.
    const target = new Spherical(1, Math.PI / 2, 0);
    let zoom = 1.5;
    if (view === 'overview') target.set(1, 1.05, -2.25);
    else if (view === 'star') {
      target.set(1, Math.PI / 2, -Math.PI / 2); // on the axis, at −x, looking along +x
      zoom = 3.4;
    } else target.set(1, Math.PI / 2, 0); // from +z: the side
    const offset = new Vector3().subVectors(this.camera.position, this.controls.target);
    const from = new Spherical().setFromVector3(offset.lengthSq() > 0 ? offset : new Vector3(0, 0, 1));
    this.controls.target.copy(view === 'star' ? new Vector3(this.center.x, 0, 0) : this.center);
    if (!animate || this.reducedMotion || !this.loaded) {
      this.tween = null;
      this.placeCamera(target, zoom);
      return;
    }
    // Take the short way round in theta.
    let dTheta = target.theta - from.theta;
    dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
    const to = new Spherical(1, target.phi, from.theta + dTheta);
    this.tween = { from, to, zoomFrom: this.camera.zoom, zoomTo: zoom, t0: performance.now() };
    this.requestRender();
  }

  setTheme(t: ThemeMode): void {
    this.overlayMat.color.setHex(PALETTE[t].overlay);
    this.ringMat.color.setHex(PALETTE[t].ring);
    this.requestRender();
  }

  resize(width: number, height: number): void {
    if (!this.renderer || width <= 0 || height <= 0) return;
    this.aspect = width / height;
    this.renderer.setSize(width, height, false);
    this.updateFrustum();
    this.requestRender();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.controls?.dispose();
    this.scene.traverse((o) => {
      const m = o as Partial<Mesh>;
      m.geometry?.dispose();
      const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
      for (const mat of mats) mat.dispose();
    });
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
    this.renderer = null;
  }

  onUnsupported: (() => void) | null = null;

  // ---------------------------------------------------------------- internals

  private placeCamera(s: Spherical, zoom: number): void {
    if (!this.controls) return;
    const dist = this.radius * 4;
    const offset = new Vector3().setFromSpherical(new Spherical(dist, s.phi, s.theta));
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.zoom = zoom;
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.controls.target);
    this.updateFrustum();
    this.controls.update();
    this.requestRender();
  }

  private updateFrustum(): void {
    const h = this.radius * 1.05;
    const w = h * this.aspect;
    this.camera.left = -w;
    this.camera.right = w;
    this.camera.top = h;
    this.camera.bottom = -h;
    this.camera.near = 1;
    this.camera.far = this.radius * 10;
    this.camera.updateProjectionMatrix();
  }

  private applyVisibility(): void {
    for (const [id, obj] of this.parts) obj.visible = !this.hidden.has(id);
    this.requestRender();
  }

  /** NASA's materials, with the mirrors made to read as mirrors (the model draws the primary as dark glass). */
  private styleMaterials(): void {
    const mirror = new MeshStandardMaterial({ color: new Color(0xd8dde6), metalness: 0.55, roughness: 0.18, side: DoubleSide });
    this.parts.get('primary')?.traverse((o) => {
      if ((o as Mesh).isMesh) (o as Mesh).material = mirror;
    });
  }

  /** The preset's struts as flat bars, and the primary's rim, in a plane in front of the telescope. */
  private buildOverlay(): void {
    for (const child of [...this.overlay.children]) {
      (child as Mesh).geometry?.dispose();
      this.overlay.remove(child);
    }
    if (this.parts.size === 0) return;
    const R = this.primaryRadius;
    // Plane faces −x (toward the star). Build in (u, v) = (z, y) and place at x = OVERLAY_X.
    const plane = new Group();
    plane.position.set(OVERLAY_X, 0, 0);
    plane.rotation.y = -Math.PI / 2; // local +x → world +z (u), local +y → world +y (v)
    const rim = new Mesh(new RingGeometry(R - 0.35, R + 0.35, 128), this.ringMat);
    const inner = Math.max(this.obstruction, 0.05) * R;
    const hole = new Mesh(new RingGeometry(inner - 0.3, inner + 0.3, 96), this.ringMat);
    plane.add(rim, hole);
    for (const s of this.presetStruts) {
      const a = (s.angle * Math.PI) / 180;
      const d = { u: Math.cos(a), v: Math.sin(a) };
      const n = { u: -d.v, v: d.u };
      const o = s.offset * R;
      // Run from the obstruction's edge (or the axis) to the rim, outward along d.
      const t0 = Math.sqrt(Math.max(0, inner * inner - o * o));
      const t1 = Math.sqrt(Math.max(0, R * R - o * o));
      if (t1 <= t0) continue;
      const bar = new Mesh(new PlaneGeometry(t1 - t0, OVERLAY_WIDTH), this.overlayMat);
      const mid = (t0 + t1) / 2;
      bar.position.set(o * n.u + mid * d.u, o * n.v + mid * d.v, 0.01);
      bar.rotation.z = a;
      plane.add(bar);
    }
    for (const m of plane.children) m.renderOrder = 10;
    this.overlay.add(plane);
    this.overlay.visible = this.overlayShown && this.loaded;
    this.requestRender();
  }

  private readonly requestRender = (): void => {
    if (this.frame || !this.renderer || this.disposed) return;
    this.frame = requestAnimationFrame(this.render);
  };

  private readonly render = (): void => {
    this.frame = 0;
    if (!this.renderer || !this.controls) return;
    if (this.tween) {
      const t = Math.min(1, (performance.now() - this.tween.t0) / 900);
      const k = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const { from, to } = this.tween;
      const s = new Spherical(1, from.phi + (to.phi - from.phi) * k, from.theta + (to.theta - from.theta) * k);
      const zoom = this.tween.zoomFrom + (this.tween.zoomTo - this.tween.zoomFrom) * k;
      if (t >= 1) this.tween = null;
      this.placeCamera(s, zoom);
      if (this.tween) this.requestRender();
    }
    this.renderer.render(this.scene, this.camera);
  };

  private readonly onControlsStart = (): void => {
    this.tween = null;
    this.onCameraMoved?.();
  };

  private readonly onContextLost = (): void => {
    this.dispose();
    this.onUnsupported?.();
  };
}
