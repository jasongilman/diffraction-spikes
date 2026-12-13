/**
 * The One strut tab: one strut across a round opening, followed from the star
 * to the image in 3D (view3d/strutScene.ts), with a five-step walkthrough, a
 * flat view of the opening (drag the strut to turn it) and the computed image
 * on the screen. See docs/STRUT_TAB_SPEC.md.
 *
 * It owns its state, its PSF worker and its animation loop; the page
 * (main.ts) tells it when it is shown and when the theme changes.
 */
import type { PsfResult, TelescopeConfig, ThemeMode } from '../config/types';
import { STAR_LUT } from '../view2d/colormap';
import { strutLight } from '../physics/strutLight';
import { PsfClient, SupersededError } from '../worker/client';
import { STRUT_WIDTH, fanReach, spreadLambdaD, strutAxes } from '../view3d/strutFan';
import { StrutScene, type StrutCamera, type StrutStep } from '../view3d/strutScene';
import { watchSize, watchVisibility } from './lifecycle';

const PSF_OPTIONS = { pupilSize: 256, pad: 2, cropSize: 256, supersample: 4, bandwidth: 0 } as const;
/** Decades below the peak shown by the image's log stretch. */
const DECADES = 5;
const SLIDER_MAX = 200;
const IMAGE_SIZE = 256;
/** A real telescope for the readout: Hubble's 2.4 m mirror, green light. */
const REAL = { diameterM: 2.4, lambdaM: 550e-9 };
const ARCSEC_PER_RAD = 206264.8;

interface StepInfo {
  title: string;
  text: string;
  camera: StrutCamera;
}

const STEPS: Record<StrutStep, StepInfo> = {
  1: {
    title: 'Starlight arrives',
    text: 'A star is so far away that its light arrives as flat waves, all travelling the same way (gold, moving left to right). On their own they would light a broad disc on the screen.',
    camera: 'overview',
  },
  2: {
    title: 'A lens focuses it',
    text: 'A telescope bends all that light to one point, so the star becomes a small dot. (Real telescopes mostly use mirrors; a lens does the same job and keeps the light’s path straight.)',
    camera: 'overview',
  },
  3: {
    title: 'A strut blocks a strip',
    text: 'Put a strut across the opening. It casts a thin shadow: a strip missing from every wavefront. That strip diffracts: light spreads out from it sideways, at right angles to the strut, as a flat fan (pink). Here you are looking along the strut, so the fan faces you.',
    camera: 'along',
  },
  4: {
    title: 'The fan becomes a spike',
    text: 'The lens sends each direction to its own point on the screen. Straight-on light lands at the centre; light tilted sideways lands to the side. So the fan, a spread of directions, lands as a line through the star: the spike, at right angles to the strut.',
    camera: 'screen',
  },
  5: {
    title: 'Turn it, thin it',
    text: 'Turn the strut (drag it in the opening, or use the slider): the fan and the spike turn with it, always 90° away. Make it thinner: the fan opens wider and the spike grows longer, but fainter, because a thinner strut blocks less light.',
    camera: 'overview',
  },
};
const LAST_STEP = 5;

/** Step texts that differ in the article, which has Rotate and Strut width sliders on the 3D view in place of the tab's controls. */
const ARTICLE_STEP_TITLE: Partial<Record<StrutStep, string>> = { 5: 'Rotate it, thin it' };
const ARTICLE_STEP_TEXT: Partial<Record<StrutStep, string>> = {
  3: 'Put a strut across the opening. It casts a thin shadow: a strip missing from every wavefront. That strip diffracts: light spreads out from it sideways, at right angles to the strut, as a flat fan (pink). The view starts out looking along the strut, so the fan faces you.',
  5: 'Rotate the whole system with the Rotate slider: the strut, its fan and the spike turn together, always 90° apart. Make the strut thinner with the Strut width slider: the fan opens wider and the spike grows longer, but fainter, because a thinner strut blocks less light.',
};

const CAMERA_NOTES: Record<StrutCamera, string> = {
  overview: 'The whole path, from the star on the left to the screen on the right.',
  along: 'Looking along the strut: the fan faces you, opening out from the strut and closing onto the spike.',
  across: 'Looking across the strut: in this direction the light the strut spreads doesn’t spread at all. It closes to the focus just as the starlight does, so the spike is thin.',
  screen: 'From beside the lens, looking at the screen: the fan lands as the spike.',
};

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

const round3 = (v: number) => Number(v.toPrecision(3));
const widthToSlider = (w: number) =>
  Math.round((Math.log(w / STRUT_WIDTH.min) / Math.log(STRUT_WIDTH.max / STRUT_WIDTH.min)) * SLIDER_MAX);
const sliderToWidth = (pos: number) => round3(STRUT_WIDTH.min * (STRUT_WIDTH.max / STRUT_WIDTH.min) ** (pos / SLIDER_MAX));
const normAngle = (a: number) => ((Math.round(a) % 180) + 180) % 180;

/** One strut across the whole opening: two radial vanes, at θ and θ + 180°. */
function strutConfig(width: number): TelescopeConfig {
  return {
    obstruction: 0,
    struts: [
      { angle: 0, width, offset: 0 },
      { angle: 180, width, offset: 0 },
    ],
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export interface StrutTabOptions {
  theme: ThemeMode;
  reducedMotion?: boolean;
}

export class StrutTab {
  private step: StrutStep = 1;
  private angle = 30;
  private width: number = STRUT_WIDTH.start;
  /** The camera preset in use, or null once the reader has turned the view by hand. */
  private camera: StrutCamera | null = 'overview';
  private paused: boolean;
  private shown = false;
  private onScreen = true;
  private readonly reducedMotion: boolean;
  private theme: ThemeMode;
  /** In the article: a simpler set of controls (see the .tab-only and .article-only rules in styles.css). */
  private inArticle = false;

  private scene: StrutScene | null = null;
  private psf: PsfClient | null = null;
  /** Coloured, unrotated images (strut along +x, spike vertical), by width; and the clear opening's. */
  private readonly images = new Map<number, HTMLCanvasElement>();
  private clearImage: HTMLCanvasElement | null = null;
  private computing = false;
  /** Show only the light the strut spreads (Babinet: the pattern of the strip it blocks), by width. */
  private strutOnly = false;
  private readonly ownImages = new Map<number, HTMLCanvasElement>();

  private readonly imageCanvas: HTMLCanvasElement;
  /** The 3D screen's texture: the image without the flat view's markers. */
  private readonly screenCanvas = document.createElement('canvas');
  private readonly openingSvg: SVGSVGElement;
  private readonly strutRect: SVGRectElement;
  private readonly fanArrows: SVGGElement;
  private dragging = false;

  constructor(options: StrutTabOptions) {
    this.reducedMotion = options.reducedMotion ?? false;
    this.paused = this.reducedMotion;
    this.theme = options.theme;

    this.imageCanvas = $<HTMLCanvasElement>('strut-image');
    this.imageCanvas.width = this.imageCanvas.height = IMAGE_SIZE;
    this.screenCanvas.width = this.screenCanvas.height = IMAGE_SIZE;

    // The opening, seen from the star: pupil coordinates with y up.
    const host = $('strut-opening');
    const svg = svgEl('svg', { viewBox: '-1.45 -1.45 2.9 2.9', class: 'strut-opening-svg', role: 'img' });
    const g = svgEl('g', { transform: 'scale(1,-1)' });
    g.append(
      svgEl('circle', { cx: 0, cy: 0, r: 1.38, class: 'strut-plate' }),
      svgEl('circle', { cx: 0, cy: 0, r: 1, class: 'strut-hole' }),
    );
    this.fanArrows = svgEl('g', { class: 'strut-fan-arrows' });
    const arrow = (sign: number) => {
      const a = svgEl('g', {});
      a.append(
        svgEl('line', { x1: 0, y1: sign * 0.12, x2: 0, y2: sign * 0.8, class: 'strut-fan-line' }),
        svgEl('path', { d: `M -0.09 ${sign * 0.68} L 0 ${sign * 0.86} L 0.09 ${sign * 0.68} Z`, class: 'strut-fan-head' }),
      );
      return a;
    };
    this.fanArrows.append(arrow(1), arrow(-1));
    this.strutRect = svgEl('rect', { x: -1.02, y: -0.025, width: 2.04, height: 0.05, class: 'strut-bar' });
    g.append(this.strutRect, this.fanArrows);
    svg.append(g);
    host.append(svg);
    this.openingSvg = svg;
    svg.addEventListener('pointerdown', this.onPointerDown);
    svg.addEventListener('pointermove', this.onPointerMove);
    svg.addEventListener('pointerup', this.onPointerUp);
    svg.addEventListener('pointercancel', this.onPointerUp);

    // Controls.
    const angleInput = $<HTMLInputElement>('one-strut-angle');
    angleInput.addEventListener('input', () => this.setAngle(Number(angleInput.value)));
    const widthInput = $<HTMLInputElement>('one-strut-width');
    widthInput.max = String(SLIDER_MAX);
    widthInput.addEventListener('input', () => this.setWidth(sliderToWidth(Number(widthInput.value))));
    $('strut-back').addEventListener('click', () => this.goTo(this.step - 1, true));
    $('strut-next').addEventListener('click', () => this.goTo(this.step + 1, true));
    const dots = $('strut-dots');
    for (let i = 1; i <= LAST_STEP; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'strut-dot';
      b.dataset.step = String(i);
      b.setAttribute('aria-label', `Step ${i}: ${STEPS[i as StrutStep].title}`);
      b.addEventListener('click', () => this.goTo(i, true));
      dots.append(b);
    }
    $('strut-walk').addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowRight') this.goTo(this.step + 1, true);
      else if (e.key === 'ArrowLeft') this.goTo(this.step - 1, true);
      else return;
      e.preventDefault();
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-strut-camera]')) {
      b.addEventListener('click', () => this.setCamera(b.dataset.strutCamera as StrutCamera));
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-strut-show]')) {
      b.addEventListener('click', () => this.setStrutOnly(b.dataset.strutShow === 'strut'));
    }
    // In the article: Rotate (the whole system, about the light's path: the strut's angle) and
    // Strut width, on the 3D view's edges.
    const rotate = $<HTMLInputElement>('strut-rotate');
    rotate.addEventListener('input', () => this.setAngle(Number(rotate.value)));
    const widthEdge = $<HTMLInputElement>('strut-width-edge');
    widthEdge.max = String(SLIDER_MAX);
    widthEdge.addEventListener('input', () => this.setWidth(sliderToWidth(Number(widthEdge.value))));
    // Turn and tilt sliders on the 3D view's edges; they follow the camera however it moves.
    const turn = $<HTMLInputElement>('strut-turn');
    const tilt = $<HTMLInputElement>('strut-tilt');
    const orbit = () => this.scene?.setOrbit(Number(turn.value), Number(tilt.value));
    turn.addEventListener('input', orbit);
    tilt.addEventListener('input', orbit);
    const togglePause = () => {
      this.paused = !this.paused;
      this.scene?.setPaused(this.paused);
      this.renderControls();
    };
    $('strut-pause').addEventListener('click', togglePause);
    $('strut-pause-mini').addEventListener('click', togglePause);

    // Watch the 3D view itself: in the article its section has no box of its own (display: contents).
    watchVisibility($('strut-scene-box'), (v) => {
      this.onScreen = v;
      this.updateRunning();
    });
    this.renderControls();
    this.drawImage();
  }

  // ---------------------------------------------------------------- public

  setShown(shown: boolean): void {
    this.shown = shown;
    if (shown) {
      this.ensureScene();
      this.requestImages();
    }
    this.updateRunning();
  }

  setTheme(t: ThemeMode): void {
    this.theme = t;
    this.scene?.setTheme(t);
  }

  /** Whether the tab's sections are in the article (which shows fewer controls) or in the tab. */
  setInArticle(on: boolean): void {
    if (on === this.inArticle) return;
    this.inArticle = on;
    if (this.scene) this.scene.followStrut = !on;
    // The article has no button to turn this off.
    if (on && this.strutOnly) this.setStrutOnly(false);
    this.renderControls();
    this.drawImage();
  }

  // ---------------------------------------------------------------- state

  private goTo(step: number, focusNext: boolean): void {
    const s = Math.min(LAST_STEP, Math.max(1, step)) as StrutStep;
    if (s === this.step) return;
    this.step = s;
    this.camera = STEPS[s].camera;
    // Before step 3 there is no strut, so no spread light to show alone.
    if (s < 3 && this.strutOnly) {
      this.strutOnly = false;
      this.scene?.setStrutOnly(false);
    }
    this.scene?.setStep(s, this.camera);
    this.renderControls();
    this.drawImage();
    if (focusNext) {
      const next = $<HTMLButtonElement>('strut-next');
      const back = $<HTMLButtonElement>('strut-back');
      if (document.activeElement === next && next.disabled) back.focus();
      if (document.activeElement === back && back.disabled) next.focus();
    }
  }

  /** The strut has to be there to be changed: changing it before step 3 goes to step 3. */
  private ensureStrut(): void {
    if (this.step < 3) this.goTo(3, false);
  }

  private setAngle(a: number): void {
    const angle = normAngle(a);
    this.ensureStrut();
    if (angle === this.angle) return;
    this.angle = angle;
    this.scene?.setStrut(this.angle, this.width);
    this.renderControls();
    this.drawImage();
  }

  private setWidth(w: number): void {
    this.ensureStrut();
    if (w === this.width) return;
    this.width = w;
    this.scene?.setStrut(this.angle, this.width);
    this.renderControls();
    this.drawImage();
    this.requestImages();
  }

  private setStrutOnly(on: boolean): void {
    if (on) this.ensureStrut();
    if (on === this.strutOnly) return;
    this.strutOnly = on;
    this.scene?.setStrutOnly(on);
    this.renderControls();
    this.drawImage();
  }

  private setCamera(c: StrutCamera): void {
    this.camera = c;
    this.scene?.setCameraPreset(c);
    this.renderControls();
  }

  private ensureScene(): void {
    if (this.scene) return;
    const host = $('strut-scene-host');
    const scene = new StrutScene(host, { theme: this.theme, reducedMotion: this.reducedMotion });
    this.scene = scene;
    if (!scene.supported) {
      $('strut-scene-box').classList.add('unsupported');
      return;
    }
    scene.setPaused(this.paused);
    scene.followStrut = !this.inArticle;
    scene.setStrut(this.angle, this.width);
    scene.setStep(this.step, this.camera ?? STEPS[this.step].camera);
    scene.setImage(this.screenCanvas);
    scene.onUnsupported = () => $('strut-scene-box').classList.add('unsupported');
    scene.setStrutOnly(this.strutOnly);
    scene.onUserMove = () => {
      if (this.camera === null) return;
      this.camera = null;
      this.renderControls();
    };
    scene.onOrbitChange = ({ azimuth, elevation }) => {
      const turn = $<HTMLInputElement>('strut-turn');
      const tilt = $<HTMLInputElement>('strut-tilt');
      const az = Math.round(((((azimuth + 180) % 360) + 360) % 360) - 180);
      const el = Math.round(elevation);
      turn.value = String(az);
      tilt.value = String(el);
      turn.setAttribute('aria-valuetext', `${az}°`);
      tilt.setAttribute('aria-valuetext', `${el}°`);
    };
    watchSize(host, (w, h) => {
      if (w > 0 && h > 0) scene.resize(w, h);
    });
  }

  private updateRunning(): void {
    const run = this.shown && this.onScreen;
    if (run) this.scene?.start();
    else this.scene?.stop();
  }

  // ---------------------------------------------------------------- images

  /** Compute what is missing (the clear opening's image, then the current width's), one at a time. */
  private requestImages(): void {
    if (this.computing || !this.shown) return;
    const width = this.width;
    const want: TelescopeConfig | null = !this.clearImage
      ? { obstruction: 0, struts: [] }
      : !this.images.has(width)
        ? strutConfig(width)
        : null;
    if (!want) return;
    this.psf ??= new PsfClient();
    this.computing = true;
    this.setStatus('Computing the image…');
    this.psf
      .compute(want, PSF_OPTIONS)
      .then((result) => {
        const views = $('strut-views');
        views.dataset.computes = String(Number(views.dataset.computes ?? 0) + 1);
        const img = colourImage(result);
        if (want.struts.length === 0) this.clearImage = img;
        else {
          this.images.set(width, img);
          // Keep a few: a slider drag visits many widths.
          if (this.images.size > 12) this.images.delete(this.images.keys().next().value!);
        }
        this.drawImage();
      })
      .catch((err) => {
        if (!(err instanceof SupersededError)) this.setStatus(`Could not compute the image: ${String(err)}`);
      })
      .finally(() => {
        this.computing = false;
        if (!this.clearImage || !this.images.has(this.width)) this.requestImages();
        else this.setStatus('');
      });
  }

  private setStatus(text: string): void {
    $('strut-status').textContent = text;
  }

  /** The image on the screen, for the current step, angle and width. Also the 3D screen's texture. */
  private drawImage(): void {
    const c = this.screenCanvas;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const n = c.width;
    const h = n / 2;
    ctx.save();
    ctx.clearRect(0, 0, n, n);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, n, n);
    ctx.beginPath();
    ctx.arc(h, h, h, 0, 2 * Math.PI);
    ctx.clip();
    if (this.step === 1) {
      // No lens: the beam lights a disc as wide as the opening (radius 1 = the image disc's).
      const g = ctx.createRadialGradient(h, h, 0, h, h, h);
      g.addColorStop(0, 'rgb(250,190,90)');
      g.addColorStop(0.96, 'rgb(240,170,70)');
      g.addColorStop(1, 'rgb(120,60,20)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, n, n);
    } else {
      const img =
        this.step === 2
          ? this.clearImage
          : this.strutOnly
            ? this.ownImage()
            : (this.images.get(this.width) ?? this.nearestImage());
      if (img) {
        ctx.translate(h, h);
        if (this.step >= 3) ctx.rotate((-this.angle * Math.PI) / 180); // canvas y is down: CCW on screen is negative
        ctx.drawImage(img, -h, -h, n, n);
      }
    }
    ctx.restore();
    this.scene?.imageChanged();

    // The flat view: the same image, with ticks where the fan's edges land (steps 3+; not in the article).
    const flat = this.imageCanvas.getContext('2d');
    if (!flat) return;
    flat.clearRect(0, 0, n, n);
    flat.drawImage(c, 0, 0);
    if (this.step >= 3 && !this.inArticle) {
      const ctx = flat;
      const { nx, ny } = strutAxes(this.angle);
      const r = (fanReach(this.width) * h) / 1;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,92,157,0.95)';
      ctx.lineWidth = 3;
      for (const s of [1, -1]) {
        const x = h + s * nx * r;
        const y = h - s * ny * r;
        const tx = -ny * 7;
        const ty = -nx * 7;
        ctx.beginPath();
        ctx.moveTo(x - tx, y - ty);
        ctx.lineTo(x + tx, y + ty);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /**
   * The light the strut spreads, for the current width, on the same scale as the full
   * image (both relative to the clear opening's peak), so its spike matches
   * the full image's and its centre is far fainter: the bright dot is the
   * starlight. Fast enough (a few ms) to compute here.
   */
  private ownImage(): HTMLCanvasElement {
    let img = this.ownImages.get(this.width);
    if (!img) {
      img = colourData(strutLight(this.width, IMAGE_SIZE, 1 / PSF_OPTIONS.pad), IMAGE_SIZE, 1);
      this.ownImages.set(this.width, img);
      if (this.ownImages.size > 12) this.ownImages.delete(this.ownImages.keys().next().value!);
    }
    return img;
  }

  /** While the current width's image computes, show the nearest one we have. */
  private nearestImage(): HTMLCanvasElement | null {
    let best: HTMLCanvasElement | null = null;
    let d = Infinity;
    for (const [w, img] of this.images) {
      const e = Math.abs(Math.log(w / this.width));
      if (e < d) {
        d = e;
        best = img;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- controls

  private renderControls(): void {
    const info = STEPS[this.step];
    $('strut-step-title').textContent = `Step ${this.step} of ${LAST_STEP}: ${(this.inArticle && ARTICLE_STEP_TITLE[this.step]) || info.title}`;
    $('strut-step-text').textContent = (this.inArticle && ARTICLE_STEP_TEXT[this.step]) || info.text;
    $<HTMLButtonElement>('strut-back').disabled = this.step === 1;
    $<HTMLButtonElement>('strut-next').disabled = this.step === LAST_STEP;
    for (const b of document.querySelectorAll<HTMLButtonElement>('.strut-dot')) {
      const i = Number(b.dataset.step);
      b.setAttribute('aria-current', i === this.step ? 'step' : 'false');
      b.classList.toggle('done', i < this.step);
    }
    $('strut-views').dataset.step = String(this.step);
    $('strut-controls').classList.toggle('emphasis', this.step === LAST_STEP);

    const angleInput = $<HTMLInputElement>('one-strut-angle');
    angleInput.value = String(this.angle);
    $('one-strut-angle-value').textContent = `${this.angle}°`;
    const widthInput = $<HTMLInputElement>('one-strut-width');
    widthInput.value = String(widthToSlider(this.width));
    $('one-strut-width-value').textContent = `${this.width} R`;
    const rotate = $<HTMLInputElement>('strut-rotate');
    rotate.value = String(this.angle > 90 ? this.angle - 180 : this.angle);
    rotate.setAttribute('aria-valuetext', `strut at ${this.angle}°, spike at ${(this.angle + 90) % 180}°`);
    const widthEdge = $<HTMLInputElement>('strut-width-edge');
    widthEdge.value = String(widthToSlider(this.width));
    widthEdge.setAttribute('aria-valuetext', `${this.width} of the opening’s radius`);
    $('strut-article-note').textContent =
      this.step >= 3
        ? 'Rotate and Strut width are on the edges of the view. Drag the view to look around.'
        : 'Drag the view to look around; scroll or pinch to zoom.';

    const spread = spreadLambdaD(this.width);
    const widthM = (this.width * REAL.diameterM) / 2;
    const arcsec = (REAL.lambdaM / widthM) * ARCSEC_PER_RAD;
    const cm = widthM * 100;
    $('strut-readout').innerHTML =
      `<span>Spread: λ ÷ width = <strong>${Math.round(spread)} λ/D</strong> either side of the star, at right angles to the strut.</span>` +
      `<span>On a ${REAL.diameterM} m telescope in green light, a strut this wide (${cm < 10 ? cm.toFixed(1) : Math.round(cm)} cm) spreads light about ${arcsec.toFixed(1)}″ either side. The 3D view stretches that angle so you can see it.</span>`;

    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-strut-camera]')) {
      b.setAttribute('aria-pressed', String(b.dataset.strutCamera === this.camera));
    }
    $('strut-camera-note').textContent = this.camera
      ? CAMERA_NOTES[this.camera]
      : 'Your own view. A camera button, or the next step, brings back a set view.';
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-strut-show]')) {
      b.setAttribute('aria-pressed', String((b.dataset.strutShow === 'strut') === this.strutOnly));
    }
    $('strut-show-note').textContent = this.strutOnly
      ? 'Only the light the strut spreads: the strut makes no light of its own, but it spreads some of the starlight sideways. The starlight comes in as before; past the strut only that spread light (the pink fan) is drawn. On the screen it is the spike on its own, worked out from the strut’s shape (Babinet’s principle). The star’s bright dot, the starlight that went straight past, is gone.'
      : '';
    $('strut-image-caption').textContent =
      this.step === 1
        ? 'The screen with no lens: a broad lit disc.'
        : this.step === 2
          ? 'The image on the screen, computed (log scale): the star as a dot with faint rings.'
          : this.strutOnly
            ? 'Only the light the strut spreads, computed (log scale, same brightness scale as the full image): the spike on its own. Pink ticks: where the fan’s edges land.'
            : this.inArticle
              ? 'The image on the screen, computed (log scale): the spike runs at right angles to the strut.'
              : 'The image on the screen, computed (log scale). Pink ticks: where the fan’s edges land.';
    $('strut-pause').textContent = this.paused ? 'Play motion' : 'Pause motion';
    const mini = $('strut-pause-mini');
    mini.textContent = this.paused ? '▶' : '❚❚';
    mini.setAttribute('aria-label', this.paused ? 'Play motion' : 'Pause motion');
    mini.title = this.paused ? 'Play motion' : 'Pause motion';

    // The opening panel.
    this.strutRect.setAttribute('transform', `rotate(${this.angle})`);
    const drawn = Math.max(this.width, 0.02);
    this.strutRect.setAttribute('y', String(-drawn / 2));
    this.strutRect.setAttribute('height', String(drawn));
    this.fanArrows.setAttribute('transform', `rotate(${this.angle})`);
    const hasStrut = this.step >= 3;
    this.strutRect.style.display = hasStrut ? '' : 'none';
    this.fanArrows.style.display = hasStrut ? '' : 'none';
    this.openingSvg.setAttribute(
      'aria-label',
      hasStrut
        ? `The opening as the star sees it, with a strut across it at ${this.angle}°. Its light spreads at ${(this.angle + 90) % 180}°.`
        : 'The opening as the star sees it: a clear circle.',
    );
    this.imageCanvas.setAttribute(
      'aria-label',
      this.step === 1
        ? 'The screen with no lens: a broad lit disc.'
        : this.step === 2
          ? 'The image on the screen: a small dot with faint rings.'
          : `The image on the screen: a dot with a spike through it at ${(this.angle + 90) % 180}°, at right angles to the strut.`,
    );
  }

  // ---------------------------------------------------------------- dragging the strut

  private pupilPoint(e: PointerEvent): { x: number; y: number } {
    const r = this.openingSvg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 2.9 - 1.45;
    const y = 1.45 - ((e.clientY - r.top) / r.height) * 2.9;
    return { x, y };
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    const p = this.pupilPoint(e);
    if (Math.hypot(p.x, p.y) < 0.15) return;
    this.dragging = true;
    this.openingSvg.setPointerCapture(e.pointerId);
    this.setAngle((Math.atan2(p.y, p.x) * 180) / Math.PI);
    e.preventDefault();
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const p = this.pupilPoint(e);
    if (Math.hypot(p.x, p.y) < 0.1) return;
    this.setAngle((Math.atan2(p.y, p.x) * 180) / Math.PI);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.openingSvg.releasePointerCapture?.(e.pointerId);
  };
}

/**
 * Colour a PSF with a log stretch (DECADES below the peak) in the sensor's
 * star colours, inside the disc inscribed in the crop.
 */
export function colourImage(psf: PsfResult): HTMLCanvasElement {
  return colourData(psf.data, psf.size, psf.peak);
}

/** Colour n × n intensities with a log stretch from `ref` (white) down DECADES. */
export function colourData(data: Float32Array, n: number, ref: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  const floor = ref * 10 ** -DECADES;
  for (let i = 0; i < n * n; i++) {
    const v = data[i];
    const t = v <= floor ? 0 : Math.min(1, Math.log10(v / floor) / DECADES);
    const k = Math.round(t * 255) * 3;
    img.data[4 * i] = STAR_LUT[k];
    img.data[4 * i + 1] = STAR_LUT[k + 1];
    img.data[4 * i + 2] = STAR_LUT[k + 2];
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
