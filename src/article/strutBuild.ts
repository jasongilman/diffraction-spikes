/**
 * Telescopes' struts added one at a time, with the star each set makes. Pick
 * a telescope (Roman, Hubble), then Add strut and Remove strut; it opens with
 * one strut, so the reader sees a strut and its two spikes straight away.
 * Drag a strut by its handle to turn it and see its spikes turn with it (it
 * snaps parallel to another strut when it comes close, so their spikes
 * overlap). Reset puts the struts back where the telescope has them. Each
 * telescope keeps its own count and strut positions while the other is shown.
 */
import type { LightId, PresetId, PsfResult, Strut, TelescopeConfig } from '../config/types';
import { PRESETS } from '../config/presets';
import { LIGHTS } from '../config/light';
import { normalizeAngle, sanitizeConfig } from '../config/parse';
import { spikeDirections } from '../physics/spikes';
import { rimPoint } from '../app/strutEditor';
import { ARTICLE_PSF_OPTIONS, ReplacedError, psfQueue } from './psfQueue';
import { StarView } from './starView';
import { HANDLE_R, PupilDrawing, PUPIL_HALF, handlePoint } from './pupil';
import { button, el, toggleGroup, watchOnScreen } from './dom';

export interface StrutBuildScope {
  preset: PresetId;
  /** The telescope's name, for the buttons and the text. */
  name: string;
}

export interface StrutBuildOptions {
  /** The telescopes to choose between; the first is shown first. */
  scopes: StrutBuildScope[];
  light?: LightId;
  /** Struts on show to begin with. */
  start?: number;
}

/** One telescope's state: its struts where it has them, as the reader has them, and how many are on show. */
interface ScopeState {
  name: string;
  base: TelescopeConfig;
  original: Strut[];
  struts: Strut[];
  frame: number;
  psfs: (PsfResult | undefined)[];
  fetched: boolean;
}

/** Spike ticks for the highlighted strut, on the (always dark) star image. */
const TICK = '#ff5c9d';
/** A dragged strut within this many degrees of parallel to another snaps to it. */
const SNAP_DEG = 3;
/** Pointer distance from a strut's centre line (units of R) that still picks it up. */
const GRAB = 0.12;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** a − b folded into (−90, 90]: how far a is from parallel to b. */
const offParallel = (a: number, b: number) => {
  const d = (((a - b) % 180) + 180) % 180;
  return d > 90 ? d - 180 : d;
};
const parallel = (a: Strut, b: Strut) => Math.abs(offParallel(a.angle, b.angle)) < 0.5;
const sameAngles = (a: Strut[], b: Strut[]) => a.every((s, i) => Math.abs(s.angle - b[i].angle) < 1e-9);

/** Distance from p to the segment a–b. */
function segmentDistance(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export class StrutBuildFigure {
  readonly element: HTMLDivElement;
  private readonly scopes: ScopeState[];
  /** The telescope on show. */
  private scope: ScopeState;
  private readonly options;
  private onScreen = false;
  /** The strut the reader last turned, highlighted in place of the newest; null for the newest. */
  private active: number | null = null;
  private drag: { index: number; pointerId: number; startPointer: number; startAngle: number } | null = null;
  private readonly pupil: PupilDrawing;
  private readonly star: StarView;
  private readonly scopeGroup;
  private readonly addBtn: HTMLButtonElement;
  private readonly removeBtn: HTMLButtonElement;
  private readonly readout: HTMLElement;
  private readonly note: HTMLElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly wrap: HTMLDivElement;
  private readonly grabs: HTMLDivElement;

  constructor(opts: StrutBuildOptions) {
    this.scopes = opts.scopes.map(({ preset, name }) => {
      const base = PRESETS[preset].config;
      // Add the struts in order around the opening, counter-clockwise from the right.
      const original = [...base.struts].sort((a, b) => rimPoint(a).angle - rimPoint(b).angle);
      return {
        name,
        base,
        original,
        struts: original.map((s) => ({ ...s })),
        frame: Math.min(original.length, opts.start ?? 1),
        psfs: [],
        fetched: false,
      };
    });
    this.scope = this.scopes[0];
    this.options = { ...ARTICLE_PSF_OPTIONS, bandwidth: LIGHTS[opts.light ?? 'filter'].bandwidth };

    this.element = el('div', 'af-build');

    const controls = el('div', 'af-controls af-controls-top af-controls-wrap');
    this.scopeGroup = toggleGroup(
      'Telescope',
      this.scopes.map((s, i) => ({ id: String(i), text: s.name })),
      (id) => this.setScope(Number(id)),
    );
    this.removeBtn = button('− Remove strut', () => this.go(this.frame - 1));
    this.addBtn = button('+ Add strut', () => this.go(this.frame + 1), 'btn btn-primary');
    this.readout = el('span', 'af-readout');
    // In the drawing's corner, so it can come and go without moving anything.
    this.resetBtn = button('Reset positions', () => this.reset(), 'btn af-reset');
    this.resetBtn.hidden = true;
    if (this.scopes.length > 1) controls.append(this.scopeGroup.element);
    controls.append(this.removeBtn, this.addBtn, this.readout);

    this.pupil = new PupilDrawing('The opening');
    this.star = new StarView({ label: 'A star' });
    const views = el('div', 'af-pair');
    const left = el('figure', 'af-panel');
    // The drawing, with an invisible grab target over each strut's handle: HTML, because browsers
    // honour touch-action (no scrolling from a finger that lands there) on HTML elements but not on SVG shapes.
    this.wrap = el('div', 'af-pupil-wrap');
    this.grabs = el('div', 'af-grabs');
    this.wrap.append(this.pupil.element, this.grabs, this.resetBtn);
    left.append(this.wrap, el('figcaption', '', 'The opening, as the star sees it'));
    const right = el('figure', 'af-panel');
    right.append(this.star.element, el('figcaption', '', 'The star it makes'));
    views.append(left, right);

    this.note = el('p', 'af-note');
    this.note.setAttribute('aria-live', 'polite');
    this.element.append(controls, views, this.note);

    this.pupil.showHandles = true;
    const svg = this.pupil.element;
    // The handles pulse gently until the reader first turns a strut.
    svg.classList.add('af-pupil-drag', 'af-grab-hint');
    svg.tabIndex = 0;
    this.wrap.addEventListener('pointerdown', this.onPointerDown);
    this.wrap.addEventListener('pointermove', this.onPointerMove);
    this.wrap.addEventListener('pointerup', this.onPointerUp);
    this.wrap.addEventListener('pointercancel', this.onPointerUp);
    svg.addEventListener('keydown', this.onKey);

    watchOnScreen(this.element, (v) => {
      this.onScreen = v;
      if (v) this.prefetch();
    });
    this.render();
  }

  // The telescope on show's state, under the names the rest of the figure uses.
  private get name(): string {
    return this.scope.name;
  }
  private get base(): TelescopeConfig {
    return this.scope.base;
  }
  private get original(): Strut[] {
    return this.scope.original;
  }
  private get struts(): Strut[] {
    return this.scope.struts;
  }
  private set struts(s: Strut[]) {
    this.scope.struts = s;
  }
  private get frame(): number {
    return this.scope.frame;
  }
  private set frame(k: number) {
    this.scope.frame = k;
  }
  private get psfs(): (PsfResult | undefined)[] {
    return this.scope.psfs;
  }

  private setScope(i: number): void {
    if (this.scopes[i] === this.scope || this.drag) return;
    this.scope = this.scopes[i];
    this.active = null;
    if (this.onScreen) this.prefetch();
    this.render();
  }

  private config(k = this.frame): TelescopeConfig {
    return sanitizeConfig({ ...this.base, struts: this.struts.slice(0, k) });
  }

  /** Whether a strut on show in frame k has been turned (its kept star no longer applies). */
  private movedIn(k: number): boolean {
    return !sameAngles(this.struts.slice(0, k), this.original.slice(0, k));
  }

  /** The current frame's star, if it is already to hand. */
  private haveCurrent(config: TelescopeConfig): boolean {
    return (!this.movedIn(this.frame) && !!this.psfs[this.frame]) || psfQueue.has(config, this.options);
  }

  /** The strut drawn in the highlight colour: the one last turned, else the newest. */
  private get highlight(): number {
    return this.active !== null && this.active < this.frame ? this.active : this.frame - 1;
  }

  private go(k: number): void {
    this.frame = Math.max(0, Math.min(this.original.length, k));
    this.active = null;
    this.render();
  }

  private reset(): void {
    const hadFocus = document.activeElement === this.resetBtn;
    this.struts = this.original.map((s) => ({ ...s }));
    this.active = null;
    this.render();
    if (hadFocus) (this.frame < this.original.length ? this.addBtn : this.removeBtn).focus();
  }

  /** Turn strut i to `angle`, snapping it parallel to another strut on show if it is within `snap` degrees. */
  private turn(i: number, angle: number, snap: number): void {
    let a = angle;
    for (let j = 0; j < this.frame; j++) {
      if (j === i) continue;
      const d = offParallel(a, this.struts[j].angle);
      if (Math.abs(d) < snap) {
        a -= d;
        break;
      }
    }
    this.struts[i] = { ...this.struts[i], angle: normalizeAngle(a) };
    this.pupil.element.classList.remove('af-grab-hint');
    this.active = i;
    this.render();
  }

  /** Compute every frame's star (struts where the telescope has them), once the figure is first on screen. */
  private prefetch(): void {
    const scope = this.scope;
    if (scope.fetched) return;
    scope.fetched = true;
    // The opening frame first, then the rest.
    const order = [scope.frame, ...scope.original.map((_, k) => k), scope.original.length].filter((k, i, a) => a.indexOf(k) === i);
    for (const k of order) {
      const c = sanitizeConfig({ ...scope.base, struts: scope.original.slice(0, k) });
      psfQueue.compute({}, c, this.options).then(
        (psf) => {
          scope.psfs[k] = psf;
          if (scope === this.scope && k === this.frame && !this.movedIn(k)) this.render();
        },
        () => {},
      );
    }
  }

  private render(): void {
    const k = this.frame;
    const config = this.config();
    const turned = this.movedIn(k);
    const hi = this.highlight;
    this.pupil.render(config, hi);
    this.placeGrabs(config);
    this.renderControls(config, turned);
    const spikes = 2 * spikeDirections(config).length;
    this.pupil.label = `${this.name}'s opening with ${plural(k, 'strut')} of ${this.original.length}${k ? '. Drag a strut, or use the arrow keys, to turn it' : ''}`;
    this.star.label = `A star through ${this.name}'s opening with ${plural(k, 'strut')}: ${plural(spikes, 'spike')}`;

    const s = this.struts[hi];
    this.star.setMarkers(s ? [s.angle + 90, s.angle + 270] : [], s ? [TICK, TICK] : []);
    // Not announced while a drag is under way: it changes on every move.
    this.note.setAttribute('aria-live', this.drag ? 'off' : 'polite');
    this.note.textContent = this.explain(config);

    const have = turned ? undefined : this.psfs[k];
    if (have) {
      this.star.setStatus('');
      this.star.show(have);
      return;
    }
    if (!psfQueue.has(config, this.options)) this.star.setStatus('Computing…');
    const scope = this.scope;
    psfQueue.compute(this, config, this.options).then(
      (psf) => {
        if (!turned) scope.psfs[k] = psf;
        const current = this.config();
        if (JSON.stringify(current) !== JSON.stringify(config)) {
          // A drag moved on: show this one while the latest computes (not if the latest is already shown).
          if (!this.haveCurrent(current)) this.star.show(psf);
          return;
        }
        this.star.setStatus('');
        this.star.show(psf);
      },
      (e: unknown) => {
        if (e instanceof ReplacedError) return;
        this.star.setStatus('Could not compute the star');
      },
    );
  }

  /** One grab target per strut on show, over its handle. */
  private placeGrabs(config: TelescopeConfig): void {
    while (this.grabs.children.length > config.struts.length) this.grabs.lastElementChild!.remove();
    while (this.grabs.children.length < config.struts.length) this.grabs.append(el('div', 'af-grab'));
    config.struts.forEach((s, i) => {
      const h = handlePoint(s);
      const g = this.grabs.children[i] as HTMLElement;
      g.style.left = `${((h.x + PUPIL_HALF) / (2 * PUPIL_HALF)) * 100}%`;
      g.style.top = `${((PUPIL_HALF - h.y) / (2 * PUPIL_HALF)) * 100}%`;
    });
  }

  /** `turned`: a strut on show is out of place, so Reset shows. */
  private renderControls(config: TelescopeConfig, turned: boolean): void {
    const k = this.frame;
    const n = this.original.length;
    const spikes = 2 * spikeDirections(config).length;
    this.scopeGroup.set(String(this.scopes.indexOf(this.scope)));
    this.readout.textContent = `${this.name}: ${k} of ${plural(n, 'strut')} · ${plural(spikes, 'spike')}`;
    // Keep focus on the page when a button it was on is disabled.
    const focused = document.activeElement;
    this.addBtn.disabled = k >= n;
    this.removeBtn.disabled = k <= 0;
    if (focused === this.addBtn && this.addBtn.disabled) this.removeBtn.focus();
    if (focused === this.removeBtn && this.removeBtn.disabled) this.addBtn.focus();
    this.addBtn.setAttribute('aria-label', `Add one of ${this.name}’s struts`);
    this.removeBtn.setAttribute('aria-label', `Remove the last of ${this.name}’s struts`);
    this.resetBtn.setAttribute('aria-label', `Put ${this.name}’s struts back where they are on the telescope`);
    this.resetBtn.hidden = !turned;
  }

  /** What the highlighted strut does. */
  private explain(config: TelescopeConfig): string {
    const k = this.frame;
    if (k === 0) return 'No struts yet: the round mirror and the secondary’s shadow make faint rings, but no spikes.';
    const spikes = 2 * spikeDirections(config).length;
    const i = this.highlight;
    const s = this.struts[i];
    const turned = this.active !== null && i === this.active;
    // A turned strut can line up with any strut on show; a newly added one, with those before it.
    const twin = this.struts.slice(0, turned ? k : i).findIndex((t, j) => j !== i && parallel(s, t));
    if (twin >= 0) {
      return turned
        ? `Strut ${i + 1} is now parallel to strut ${twin + 1}, so their spikes land on top of each other: ${plural(spikes, 'spike')}.`
        : `Strut ${i + 1} is parallel to strut ${twin + 1}, so its spikes land on top of strut ${twin + 1}’s: still ${plural(spikes, 'spike')}.`;
    }
    if (turned) return `Strut ${i + 1}’s two spikes turn with it, always at right angles to it (marked in pink): ${plural(spikes, 'spike')}.`;
    return `Strut ${i + 1} adds two spikes, at right angles to it (marked in pink).`;
  }

  // ---------------------------------------------------------------- turning a strut

  /** The pointer in pupil coordinates (x right, y up, units of R). */
  private pupilPoint(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.pupil.element.getBoundingClientRect();
    const span = 2 * PUPIL_HALF;
    return {
      x: ((e.clientX - r.left) / r.width) * span - PUPIL_HALF,
      y: PUPIL_HALF - ((e.clientY - r.top) / r.height) * span,
    };
  }

  /** The strut on show nearest p, if p is close enough to pick it up. */
  private strutAt(p: { x: number; y: number }): number | null {
    let best: number | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.frame; i++) {
      const s = this.struts[i];
      const t = (s.angle * Math.PI) / 180;
      const foot = { x: -s.offset * Math.sin(t), y: s.offset * Math.cos(t) };
      const h = handlePoint(s);
      // The handle counts as part of the strut, with a little extra room around it for a finger.
      const d = Math.min(segmentDistance(p, foot, rimPoint(s)), Math.max(0, Math.hypot(p.x - h.x, p.y - h.y) - HANDLE_R));
      if (d < Math.max(GRAB, s.width / 2 + 0.04) && d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    const p = this.pupilPoint(e);
    const i = this.strutAt(p);
    if (i === null) return;
    this.drag = { index: i, pointerId: e.pointerId, startPointer: (Math.atan2(p.y, p.x) * 180) / Math.PI, startAngle: this.struts[i].angle };
    this.wrap.setPointerCapture?.(e.pointerId);
    this.pupil.element.classList.add('dragging');
    this.active = i;
    this.render();
    e.preventDefault();
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const p = this.pupilPoint(e);
    if (!this.drag || e.pointerId !== this.drag.pointerId) {
      this.pupil.element.classList.toggle('over-strut', this.strutAt(p) !== null);
      return;
    }
    if (Math.hypot(p.x, p.y) < 0.05) return;
    // Turn the strut about the centre by as much as the pointer has turned.
    const turned = (Math.atan2(p.y, p.x) * 180) / Math.PI - this.drag.startPointer;
    this.turn(this.drag.index, this.drag.startAngle + turned, SNAP_DEG);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return;
    this.drag = null;
    this.wrap.releasePointerCapture?.(e.pointerId);
    this.pupil.element.classList.remove('dragging');
    this.render();
  };

  /** Arrow keys turn the highlighted strut, 1° a press (5° with Shift). */
  private readonly onKey = (e: KeyboardEvent): void => {
    const step = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[e.key];
    if (step === undefined || this.frame === 0) return;
    e.preventDefault();
    const i = this.highlight;
    // Counter-clockwise for left/up. Snap only within half a step, so a press can always move off parallel.
    this.turn(i, this.struts[i].angle + step * (e.shiftKey ? 5 : 1), 0.5);
  };
}
