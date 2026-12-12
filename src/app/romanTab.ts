/**
 * The Roman model tab: NASA's 3D model of the Nancy Grace Roman Space
 * Telescope, with its parts shown or hidden to uncover the optics, views from
 * the star and the side, and the struts as the model draws them compared with
 * the Telescopes tab's Roman preset.
 *
 * The 3D view (and the 1.3 MB model) loads the first time the tab is shown. The
 * page (main.ts) tells the tab when it is shown and when the theme changes.
 */
import type { ThemeMode } from '../config/types';
import { PRESETS } from '../config/presets';
import { ROMAN_MODEL } from '../data/romanModel';
import type { RomanCamera, RomanPart, RomanScene } from '../view3d/romanScene';
import { compareStruts } from './romanCompare';
import { watchSize } from './lifecycle';

/** The parts the Optics only button keeps. */
const OPTICS: RomanPart[] = ['baffles', 'primary', 'secondary', 'struts'];

const CAMERA_NOTES: Record<RomanCamera, string> = {
  overview: 'The whole observatory. The sunshade is the barrel at the front; the light enters its open end.',
  star: 'As the star sees it, looking straight down the telescope: the six struts cross the mirror. This is the shadow they cast on the incoming light.',
  side: 'From the side, with the sky to the left. Hide the outer barrel to see the struts lean back from the secondary mirror to the rim of the primary.',
};

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

const deg = (v: number) => `${v.toFixed(1)}°`;
/** Signed, with a true minus; a value that rounds to zero gets no sign. */
const signed = (v: number, digits: number) => {
  const text = Math.abs(v).toFixed(digits);
  return Number(text) === 0 ? text : `${v > 0 ? '+' : '−'}${text}`;
};
const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

export interface RomanTabOptions {
  theme: ThemeMode;
  reducedMotion?: boolean;
  /** Opens the Telescopes tab with the Roman preset. */
  onUsePreset: () => void;
}

export class RomanTab {
  private scene: RomanScene | null = null;
  private loading = false;
  private theme: ThemeMode;
  private camera: RomanCamera | null = 'overview';
  private readonly shown = new Map<RomanPart, boolean>();
  private overlay = false;
  private readonly box = $('roman-scene-box');
  private readonly status = $('roman-status');

  constructor(private readonly options: RomanTabOptions) {
    this.theme = options.theme;
    for (const input of document.querySelectorAll<HTMLInputElement>('[data-roman-part]')) {
      const part = input.dataset.romanPart as RomanPart;
      this.shown.set(part, input.checked);
      input.addEventListener('change', () => this.setPart(part, input.checked));
    }
    $('roman-show-all').addEventListener('click', () => this.setParts(() => true));
    $('roman-optics-only').addEventListener('click', () => this.setParts((p) => OPTICS.includes(p)));
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-roman-camera]')) {
      b.addEventListener('click', () => this.setCamera(b.dataset.romanCamera as RomanCamera));
    }
    const overlay = $<HTMLInputElement>('roman-overlay');
    overlay.addEventListener('change', () => this.setOverlay(overlay.checked));
    $('roman-use-preset').addEventListener('click', () => options.onUsePreset());
    this.renderTable();
    this.renderControls();
  }

  setShown(shown: boolean): void {
    if (shown) void this.ensureScene();
  }

  setTheme(t: ThemeMode): void {
    this.theme = t;
    this.scene?.setTheme(t);
  }

  // ---------------------------------------------------------------- state

  private setPart(part: RomanPart, shown: boolean): void {
    this.shown.set(part, shown);
    this.scene?.setPartShown(part, shown);
    this.renderControls();
  }

  private setParts(keep: (p: RomanPart) => boolean): void {
    for (const part of this.shown.keys()) this.setPart(part, keep(part));
  }

  private setCamera(view: RomanCamera): void {
    this.camera = view;
    this.scene?.setCamera(view);
    this.renderControls();
  }

  private setOverlay(on: boolean): void {
    this.overlay = on;
    this.scene?.setOverlayShown(on);
    this.renderControls();
  }

  // ---------------------------------------------------------------- scene

  private async ensureScene(): Promise<void> {
    if (this.scene || this.loading) return;
    this.loading = true;
    this.setStatus('Loading the 3D view…');
    try {
      const { RomanScene } = await import('../view3d/romanScene');
      const host = $('roman-scene-host');
      const scene = new RomanScene(host, {
        theme: this.theme,
        reducedMotion: this.options.reducedMotion,
        onProgress: (loaded, total) =>
          this.setStatus(total > 0 ? `Loading NASA’s model… ${mb(loaded)} of ${mb(total)} MB` : `Loading NASA’s model… ${mb(loaded)} MB`),
      });
      this.scene = scene;
      if (!scene.supported) {
        this.unsupported('The 3D view needs WebGL, which is not available here. The comparison below still works.');
        return;
      }
      scene.onUnsupported = () => this.unsupported('The 3D view stopped (its WebGL context was lost). Reload the page to try again.');
      scene.onCameraMoved = () => {
        this.camera = null;
        this.renderControls();
      };
      watchSize(host, (w, h) => scene.resize(w, h));
      const preset = PRESETS.roman.config;
      scene.setPreset(preset.struts, preset.obstruction);
      for (const [part, on] of this.shown) scene.setPartShown(part, on);
      scene.setOverlayShown(this.overlay);
      await scene.load();
      scene.setCamera(this.camera ?? 'overview', false);
      this.setStatus('');
      this.box.classList.add('loaded');
    } catch (err) {
      console.warn('diffraction-spikes: Roman model failed to load', err);
      // A lost WebGL context has already said so (load() then rejects): keep that message.
      if (!this.box.classList.contains('unsupported')) {
        this.unsupported('NASA’s model could not be loaded here. The comparison below still works.');
      }
    } finally {
      this.loading = false;
    }
  }

  private unsupported(message: string): void {
    this.box.classList.add('unsupported');
    this.setStatus(message);
  }

  private setStatus(text: string): void {
    this.status.textContent = text;
    this.status.hidden = text === '';
  }

  // ---------------------------------------------------------------- render

  private renderControls(): void {
    for (const input of document.querySelectorAll<HTMLInputElement>('[data-roman-part]')) {
      input.checked = this.shown.get(input.dataset.romanPart as RomanPart) ?? true;
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-roman-camera]')) {
      b.setAttribute('aria-pressed', String(b.dataset.romanCamera === this.camera));
    }
    $<HTMLInputElement>('roman-overlay').checked = this.overlay;
    $('roman-camera-note').textContent = this.camera
      ? CAMERA_NOTES[this.camera]
      : 'Drag to turn the model, right-drag or two-finger drag to move it, scroll or pinch to zoom.';
  }

  private renderTable(): void {
    const rows = compareStruts(PRESETS.roman.config.struts, ROMAN_MODEL.struts);
    const body = $('roman-compare-body');
    body.replaceChildren(
      ...rows.map((r) => {
        const tr = document.createElement('tr');
        for (const text of [deg(r.presetAngle), deg(r.modelAngle), signed(r.angleDiff, 1) + '°', signed(r.presetOffset, 2), signed(r.modelOffset, 2)]) {
          const td = document.createElement('td');
          td.textContent = text;
          tr.append(td);
        }
        return tr;
      }),
    );
    const worst = Math.max(...rows.map((r) => Math.abs(r.angleDiff)));
    $('roman-compare-summary').textContent = `Every strut’s direction agrees within ${worst.toFixed(1)}°, and each misses the axis by the same amount, on the same side.`;
  }
}
