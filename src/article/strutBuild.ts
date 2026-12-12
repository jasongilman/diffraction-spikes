/**
 * A telescope's struts added one at a time, with the star each set makes.
 * Plays on its own while it is on screen (unless the reader prefers reduced
 * motion), and the slider and buttons step through it by hand.
 */
import type { LightId, PresetId, PsfResult, Strut, TelescopeConfig } from '../config/types';
import { PRESETS } from '../config/presets';
import { LIGHTS } from '../config/light';
import { sanitizeConfig } from '../config/parse';
import { spikeDirections } from '../physics/spikes';
import { rimPoint } from '../app/strutEditor';
import { ARTICLE_PSF_OPTIONS, ReplacedError, psfQueue } from './psfQueue';
import { StarView } from './starView';
import { PupilDrawing } from './pupil';
import { button, el, watchOnScreen } from './dom';

export interface StrutBuildOptions {
  preset: PresetId;
  /** The telescope's name, for the text. */
  name: string;
  light?: LightId;
  reducedMotion?: boolean;
}

/** Time on each frame while playing, and on the last before starting again (ms). */
const STEP_MS = 1700;
const END_MS = 3500;
/** Spike ticks for the newest strut, on the (always dark) star image. */
const TICK = '#ff5c9d';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const parallel = (a: Strut, b: Strut) => {
  const d = (((a.angle - b.angle) % 180) + 180) % 180;
  return d < 0.5 || d > 179.5;
};

export class StrutBuildFigure {
  readonly element: HTMLDivElement;
  private readonly frames: TelescopeConfig[];
  private readonly struts: Strut[];
  private readonly name: string;
  private readonly options;
  private frame = 0;
  private playing: boolean;
  private onScreen = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private fetched = false;
  /** Each frame's star once computed: kept here, so the shared cache can't take them away mid-play. */
  private readonly psfs: (PsfResult | undefined)[] = [];
  /** Owner of the request for the next frame while playing. */
  private readonly ahead = {};
  private readonly pupil: PupilDrawing;
  private readonly star: StarView;
  private readonly slider: HTMLInputElement;
  private readonly readout: HTMLElement;
  private readonly note: HTMLElement;
  private readonly playBtn: HTMLButtonElement;

  constructor(opts: StrutBuildOptions) {
    const base = PRESETS[opts.preset].config;
    this.name = opts.name;
    // Add the struts in order around the opening, counter-clockwise from the right.
    this.struts = [...base.struts].sort((a, b) => rimPoint(a).angle - rimPoint(b).angle);
    this.frames = this.struts.map((_, k) => sanitizeConfig({ ...base, struts: this.struts.slice(0, k) }));
    this.frames.push(sanitizeConfig({ ...base, struts: this.struts }));
    this.options = { ...ARTICLE_PSF_OPTIONS, bandwidth: LIGHTS[opts.light ?? 'filter'].bandwidth };
    this.playing = !opts.reducedMotion;

    this.element = el('div', 'af-build');
    this.pupil = new PupilDrawing(`${opts.name}'s opening`);
    this.star = new StarView({ label: `A star through ${opts.name}` });
    const views = el('div', 'af-pair');
    const left = el('figure', 'af-panel');
    const leftCap = el('figcaption', '', 'The opening, as the star sees it');
    left.append(this.pupil.element, leftCap);
    const right = el('figure', 'af-panel');
    right.append(this.star.element, el('figcaption', '', 'The star it makes'));
    views.append(left, right);

    const controls = el('div', 'af-controls');
    this.playBtn = button('Pause', () => this.setPlaying(!this.playing), 'btn btn-primary');
    const back = button('←', () => this.go(this.frame - 1));
    back.setAttribute('aria-label', 'Remove the last strut');
    const next = button('→', () => this.go(this.frame + 1));
    next.setAttribute('aria-label', 'Add the next strut');
    this.slider = el('input', 'af-slider');
    this.slider.type = 'range';
    this.slider.min = '0';
    this.slider.max = String(this.struts.length);
    this.slider.step = '1';
    this.slider.setAttribute('aria-label', `Struts in ${opts.name}`);
    this.slider.addEventListener('input', () => this.go(Number(this.slider.value)));
    // Not a live region: it changes on every frame while playing.
    this.readout = el('span', 'af-readout');
    controls.append(this.playBtn, back, this.slider, next, this.readout);
    this.note = el('p', 'af-note');
    this.element.append(views, controls, this.note);

    watchOnScreen(this.element, (v) => {
      this.onScreen = v;
      if (v) this.prefetch();
      this.schedule();
    });
    this.render();
  }

  private setPlaying(on: boolean): void {
    this.playing = on;
    this.schedule();
    this.renderControls();
  }

  /** Go to a frame by hand: stops the playback. */
  private go(k: number): void {
    if (this.playing) this.setPlaying(false);
    this.show(Math.max(0, Math.min(this.frames.length - 1, k)));
  }

  private show(k: number): void {
    this.frame = k;
    this.render();
    this.schedule();
  }

  /** Compute every frame's star, once the figure is first on screen. */
  private prefetch(): void {
    if (this.fetched) return;
    this.fetched = true;
    this.frames.forEach((c, k) =>
      psfQueue.compute({}, c, this.options).then(
        (psf) => {
          this.psfs[k] = psf;
          if (k === this.frame) this.render();
          else this.schedule();
        },
        () => {},
      ),
    );
  }

  private schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (!this.playing || !this.onScreen) return;
    const last = this.frame === this.frames.length - 1;
    const nextFrame = last ? 0 : this.frame + 1;
    // Wait for the next frame's star before moving on.
    if (!this.psfs[nextFrame]) {
      psfQueue.compute(this.ahead, this.frames[nextFrame], this.options).then(
        (psf) => {
          this.psfs[nextFrame] = psf;
          this.schedule();
        },
        () => {},
      );
      return;
    }
    this.timer = setTimeout(() => this.show(nextFrame), last ? END_MS : STEP_MS);
  }

  private render(): void {
    const k = this.frame;
    const config = this.frames[k];
    this.pupil.render(config, k - 1);
    this.renderControls();
    const spikes = 2 * spikeDirections(config).length;
    this.pupil.label = `${this.name}'s opening with ${plural(k, 'strut')} of ${this.struts.length}`;
    this.star.label = `A star through ${this.name}'s opening with ${plural(k, 'strut')}: ${plural(spikes, 'spike')}`;

    const newest = this.struts[k - 1];
    this.star.setMarkers(newest ? [newest.angle + 90, newest.angle + 270] : [], newest ? [TICK, TICK] : []);
    // Announce only the steps the reader takes, not every frame of the autoplay.
    this.note.setAttribute('aria-live', this.playing ? 'off' : 'polite');
    this.note.textContent = this.explain(k);

    const have = this.psfs[k];
    if (have) {
      this.star.setStatus('');
      this.star.show(have);
      return;
    }
    psfQueue.compute(this, config, this.options).then(
      (psf) => {
        this.psfs[k] = psf;
        if (this.frame !== k) return;
        this.star.setStatus('');
        this.star.show(psf);
        this.schedule();
      },
      (e: unknown) => {
        if (e instanceof ReplacedError) return;
        this.star.setStatus('Could not compute the star');
      },
    );
    if (!psfQueue.has(config, this.options)) this.star.setStatus('Computing…');
  }

  private renderControls(): void {
    const k = this.frame;
    this.playBtn.textContent = this.playing ? 'Pause' : 'Play';
    this.playBtn.setAttribute('aria-label', `${this.playing ? 'Pause' : 'Play'} ${this.name}’s struts being added`);
    if (this.slider.value !== String(k)) this.slider.value = String(k);
    const spikes = 2 * spikeDirections(this.frames[k]).length;
    this.slider.setAttribute('aria-valuetext', `${plural(k, 'strut')}, ${plural(spikes, 'spike')}`);
    this.readout.textContent = `${k} of ${plural(this.struts.length, 'strut')} · ${plural(spikes, 'spike')}`;
  }

  /** What the newest strut did. */
  private explain(k: number): string {
    if (k === 0) return 'No struts yet: the round mirror and the secondary’s shadow make faint rings, but no spikes.';
    const s = this.struts[k - 1];
    const twin = this.struts.slice(0, k - 1).findIndex((t) => parallel(s, t));
    if (twin >= 0) return `Strut ${k} is parallel to strut ${twin + 1}, so its spikes land on top of strut ${twin + 1}’s: still ${2 * spikeDirections(this.frames[k]).length} spikes.`;
    return `Strut ${k} adds two spikes, at right angles to it (marked in pink).`;
  }
}
