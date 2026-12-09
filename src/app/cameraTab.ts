/**
 * The camera tab's controls: the choice of iris (the iPhone 18 Pro's, or a
 * lens iris with its blade count and straight or curved edges), the
 * draggable iris, the f-number slider and stop buttons, the light buttons
 * and the spike-count badge, plus the chart beside the sensor. It owns the
 * iris and its rotor, and the light; the page (main.ts) reads config(),
 * iris and light to compute the star, and is told of every change through
 * onChange.
 */
import type { IrisConfig, LightId, TelescopeConfig } from '../config/types';
import { CAMERA_LIGHT_IDS, DEFAULT_CAMERA_LIGHT, LIGHTS } from '../config/light';
import type { EdgeKind, Iris, IrisSpikeGroup } from '../physics/iris';
import { irisFor } from '../physics/irisModels';
import { LENS_BLADES } from '../physics/lensIris';
import { IrisEditor } from './irisEditor';
import { IrisChart } from './irisChart';

/** Tick colours on the (always dark) sensor: the chart's blue and orange. */
export const EDGE_TICK_COLORS: Partial<Record<EdgeKind, string>> = { long: '#338ced', nub: '#e76624', side: '#338ced' };

type Model = IrisConfig['model'];

/**
 * Where each iris opens: the iPhone at f/1.8 (two edges per blade, 12 even
 * spikes), a lens iris at f/4.
 */
const START_F: Record<Model, number> = { iphone18: 1.8, lens: 4 };
/** Slider positions, spread evenly in log f-number (so in stops). */
const SLIDER_MAX = 200;
/** A slider drag snaps to a marked stop within this many positions (arrow keys never snap). */
const SNAP = 2;

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sum = (gs: IrisSpikeGroup[]) => gs.reduce((s, g) => s + g.length, 0);

export class CameraTab {
  model: Model = 'iphone18';
  blades = 6;
  curved = false;
  iris: Iris = irisFor({ model: 'iphone18', rotor: 0 });
  rotor = this.iris.rotorForF(START_F.iphone18);
  light: LightId = DEFAULT_CAMERA_LIGHT;
  readonly chart = new IrisChart();
  private readonly editor: IrisEditor;
  private readonly slider = $<HTMLInputElement>('f-number');
  private readonly bladeSlider = $<HTMLInputElement>('blade-count');
  private chartShown = false;
  /** The design the stop buttons and slider marks were built for. */
  private stopsFor: Iris | null = null;

  constructor(private readonly onChange: (what: 'iris' | 'light') => void) {
    this.editor = new IrisEditor({ onRotor: (r) => this.setRotor(r) });
    $('iris-host').append(this.editor.element);
    $('chart-host').append(this.chart.element);

    this.slider.addEventListener('input', () => {
      const v = Number(this.slider.value);
      // A one-position move is an arrow key: step off a stop rather than snapping back to it.
      const snap = Math.abs(v - this.sliderFor(this.iris.fNumber(this.rotor))) > 1;
      this.setRotor(this.iris.rotorForF(this.fFor(v, snap)));
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-iris-model]')) {
      b.addEventListener('click', () => this.setIris(b.dataset.irisModel as Model, this.blades, this.curved));
    }
    this.bladeSlider.min = String(LENS_BLADES.min);
    this.bladeSlider.max = String(LENS_BLADES.max);
    this.bladeSlider.addEventListener('input', () => this.setIris('lens', Number(this.bladeSlider.value), this.curved));
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-blade-edges]')) {
      b.addEventListener('click', () => this.setIris('lens', this.blades, b.dataset.bladeEdges === 'curved'));
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-camera-light]')) {
      const id = b.dataset.cameraLight as LightId;
      if (!CAMERA_LIGHT_IDS.includes(id)) continue;
      b.textContent = LIGHTS[id].label;
      b.addEventListener('click', () => {
        if (id === this.light) return;
        this.light = id;
        this.render();
        this.onChange('light');
      });
    }
  }

  private irisConfig(): IrisConfig {
    return this.model === 'lens'
      ? { model: 'lens', blades: this.blades, curved: this.curved, rotor: this.rotor }
      : { model: 'iphone18', rotor: this.rotor };
  }

  config(): TelescopeConfig {
    return { iris: this.irisConfig(), obstruction: 0, struts: [] };
  }

  /**
   * Switch iris. Between lens irises the f-number stays (as far as the new
   * iris reaches); a new kind of iris opens at its own starting f-number.
   */
  setIris(model: Model, blades: number, curved: boolean): void {
    blades = Math.min(LENS_BLADES.max, Math.max(LENS_BLADES.min, Math.round(blades)));
    if (model === this.model && (model === 'iphone18' || (blades === this.blades && curved === this.curved))) return;
    const N = model === this.model ? this.iris.fNumber(this.rotor) : START_F[model];
    this.model = model;
    this.blades = blades;
    this.curved = curved;
    this.iris = irisFor(this.irisConfig());
    this.rotor = this.iris.rotorForF(N);
    this.render();
    this.onChange('iris');
  }

  /** Spike directions (degrees CCW from +x) and their tick colours on the sensor. */
  markers(): { angles: number[]; colors: string[] } {
    const angles: number[] = [];
    const colors: string[] = [];
    for (const g of this.groups()) {
      const c = EDGE_TICK_COLORS[g.kind];
      if (!c) continue;
      angles.push(g.angle + 90, g.angle + 270);
      colors.push(c, c);
    }
    return { angles, colors };
  }

  /** What the sensor's tick marks show, for its legend. */
  markerLegend(): string {
    if (this.groups().length === 0) return '';
    return this.model === 'iphone18'
      ? ' Ticks at the edge mark each spike: blue from the long edges, orange from the nub edges.'
      : ' Ticks at the edge mark each spike.';
  }

  spikeCount(): number {
    return 2 * this.groups().length;
  }

  private groups(): IrisSpikeGroup[] {
    return this.iris.spikeGroups(this.iris.opening(this.rotor));
  }

  private setRotor(rotor: number): void {
    if (Math.abs(rotor - this.rotor) < 1e-9) return;
    this.rotor = rotor;
    this.render();
    this.onChange('iris');
  }

  /** f-number at slider position v (log scale), snapping to the marked stops if `snap`. */
  private fFor(v: number, snap: boolean): number {
    const stops = this.iris.camera.stops;
    if (snap) for (const N of stops) if (Math.abs(v - this.sliderFor(N)) <= SNAP) return N;
    for (const N of stops) if (v === this.sliderFor(N)) return N;
    const [lo, hi] = this.iris.fRange();
    return lo * Math.pow(hi / lo, v / SLIDER_MAX);
  }

  private sliderFor(N: number): number {
    const [lo, hi] = this.iris.fRange();
    return Math.round((Math.log(N / lo) / Math.log(hi / lo)) * SLIDER_MAX);
  }

  /** Show (or hide) the chart; it is built the first time it is shown. */
  setChartShown(shown: boolean): void {
    this.chartShown = shown;
    if (shown) this.chart.render(this.iris, this.rotor);
  }

  /** The stop buttons, slider marks, diagram key and per-iris text, when the design changes. */
  private buildForIris(): void {
    if (this.stopsFor === this.iris) return;
    this.stopsFor = this.iris;
    const stops = this.iris.camera.stops;
    $('f-stops').replaceChildren(
      ...stops.map((N) => {
        const o = document.createElement('option');
        o.value = String(this.sliderFor(N));
        return o;
      }),
    );
    $('stops').replaceChildren(
      ...stops.map((N) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn';
        b.dataset.stop = String(N);
        b.textContent = `f/${N}`;
        b.addEventListener('click', () => this.setRotor(this.iris.rotorForF(N)));
        return b;
      }),
    );
    const d = this.iris.mech.diagram;
    const item = (cls: string, text: string) => {
      const li = document.createElement('li');
      const sym = document.createElement('span');
      sym.className = `sym ${cls}`;
      li.append(sym, document.createTextNode(text));
      return li;
    };
    $('iris-key').replaceChildren(item('ring-pin', d.pinNames.ring), item('fixed-pin', d.pinNames.fixed), item('follow', 'One blade, to follow'));
    for (const el of document.querySelectorAll<HTMLElement>('[data-iris]')) el.hidden = el.dataset.iris !== this.model;
    $('chart-caption').textContent = this.caption();
  }

  private caption(): string {
    const top = 'Top: how much edge the opening has; a spike’s share of the light grows with the length of its edges.';
    const end = 'The vertical line marks the current f-number; the numbers above the top chart count the spikes.';
    if (this.model === 'iphone18') {
      return `The iris’s two kinds of edge across its range. ${top} Bottom: the spikes turn as the blades pivot. ${end}`;
    }
    const bottom = this.curved
      ? 'Bottom: how wide each curved edge’s fan is, against the gap between neighbouring spikes. Above 100% the fans overlap into a glow; below it they read as soft spikes.'
      : 'Bottom: the spikes turn as the blades swing in.';
    return `The ${this.blades}-blade iris’s edges across its range. ${top} ${bottom} ${end}`;
  }

  render(): void {
    this.buildForIris();
    const iris = this.iris;
    const N = iris.fNumber(this.rotor);
    this.editor.render(iris, this.rotor);
    if (this.chartShown) this.chart.render(iris, this.rotor);

    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-iris-model]')) {
      b.setAttribute('aria-pressed', String(b.dataset.irisModel === this.model));
    }
    $('lens-controls').hidden = this.model !== 'lens';
    if (this.bladeSlider.value !== String(this.blades)) this.bladeSlider.value = String(this.blades);
    $('blade-count-value').textContent = String(this.blades);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-blade-edges]')) {
      b.setAttribute('aria-pressed', String((b.dataset.bladeEdges === 'curved') === this.curved));
    }

    const pos = String(this.sliderFor(N));
    if (this.slider.value !== pos) this.slider.value = pos;
    this.slider.setAttribute('aria-valuetext', `f/${N.toFixed(2)}`);
    $('f-number-value').textContent = `f/${N.toFixed(2)}`;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-stop]')) {
      b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.stop) - N) < 0.005));
    }

    const groups = this.groups();
    $('camera-spike-count').textContent = String(2 * groups.length);
    $('camera-spike-explain').textContent = this.explain(groups);
    // Announce only when the count or the kinds of edge making it change,
    // not the percentage that changes on every slider step.
    const names = new Map(iris.mech.edgeKinds.map((k) => [k.kind, k.name.toLowerCase()]));
    const kinds = [...new Set(groups.map((g) => names.get(g.kind) ?? g.kind))].sort().join(' and ');
    const status = groups.length ? `${2 * groups.length} spikes, from the ${kinds}` : 'No spikes';
    const live = $('camera-spike-status');
    if (live.textContent !== status) live.textContent = status;

    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-camera-light]')) {
      b.setAttribute('aria-pressed', String(b.dataset.cameraLight === this.light));
    }
    $('camera-light-note').textContent = LIGHTS[this.light].description;
  }

  /** "= 2 × …" text explaining where the spike count comes from. */
  private explain(groups: IrisSpikeGroup[]): string {
    const k = groups.length;
    const opening = this.iris.opening(this.rotor);
    if (this.model === 'lens') {
      const n = this.blades;
      const cover = this.iris.fanCover(opening);
      if (k === 0) {
        if (!opening.edges.some((e) => e.type === 'straight')) return '(the round stop alone: no blade edges, so only rings)';
        return `(each curved edge’s fan is ${Math.round(cover * 100)}% as wide as the gap between spikes, so the fans fill in to a soft glow)`;
      }
      const parallel = n % 2 === 0 ? `${n} blade edges, opposite ones parallel` : `${n} blade edges, no two parallel`;
      let text = `= 2 × ${plural(k, 'direction')}: ${parallel}`;
      if (this.curved) text += `; soft: each curved edge’s fan is ${Math.round(cover * 100)}% as wide as the gap between spikes`;
      return text;
    }
    if (k === 0) return '(the round stop alone: no straight edges, so only rings)';
    const long = groups.filter((g) => g.kind === 'long');
    const nub = groups.filter((g) => g.kind === 'nub');
    const parts: string[] = [];
    if (long.length) parts.push(`${2 * long.length} long`);
    if (nub.length) parts.push(`${2 * nub.length} nub`);
    let text = `= 2 × ${plural(k, 'direction')}: ${parts.join(' and ')} edges, opposite ones parallel`;
    if (long.length && nub.length) {
      const ratio = sum(long) / sum(nub);
      const weak = ratio < 1 ? 'long' : 'nub';
      const r = ratio < 1 ? ratio : 1 / ratio;
      if (r < 0.85) text += `; the ${weak}-edge spikes have ${Math.round(r * 100)}% as much edge`;
    }
    return text;
  }
}
