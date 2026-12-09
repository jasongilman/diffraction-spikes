/**
 * The camera tab's controls: the draggable iris, the f-number slider and
 * stop buttons, the light buttons and the spike-count badge, plus the chart
 * beside the sensor. It owns the iris's ring angle and the light; the page
 * (main.ts) reads config() and light to compute the star, and is told of
 * every change through onChange.
 */
import type { LightId, TelescopeConfig } from '../config/types';
import { CAMERA_LIGHT_IDS, DEFAULT_CAMERA_LIGHT, LIGHTS } from '../config/light';
import { IRIS_CAMERA, irisFNumber, irisFRange, irisOpening, irisRotorForF, irisSpikeGroups, type EdgeKind } from '../physics/iris';
import { IrisEditor } from './irisEditor';
import { IrisChart } from './irisChart';

/** Tick colours on the (always dark) sensor: the chart's long-edge blue and nub-edge orange. */
export const EDGE_TICK_COLORS: Partial<Record<EdgeKind, string>> = { long: '#338ced', nub: '#e76624' };

/** The tab opens at f/1.8: two edges per blade, 12 even spikes. */
const START_F = 1.8;
/** Slider positions, spread evenly in log f-number (so in stops): an arrow key moves about 1/70 stop. */
const SLIDER_MAX = 200;
/** A slider drag snaps to a Camera app stop within this many positions (arrow keys never snap). */
const SNAP = 2;

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export class CameraTab {
  rotor = irisRotorForF(START_F);
  light: LightId = DEFAULT_CAMERA_LIGHT;
  readonly chart = new IrisChart();
  private readonly editor: IrisEditor;
  private readonly slider = $<HTMLInputElement>('f-number');
  private chartShown = false;

  constructor(private readonly onChange: (what: 'iris' | 'light') => void) {
    this.editor = new IrisEditor({ onRotor: (r) => this.setRotor(r) });
    $('iris-host').append(this.editor.element);
    $('chart-host').append(this.chart.element);

    const list = $('f-stops');
    for (const N of IRIS_CAMERA.stops) {
      const o = document.createElement('option');
      o.value = String(this.sliderFor(N));
      list.append(o);
    }
    this.slider.addEventListener('input', () => {
      const v = Number(this.slider.value);
      // A one-position move is an arrow key: step off a stop rather than snapping back to it.
      const snap = Math.abs(v - this.sliderFor(irisFNumber(this.rotor))) > 1;
      this.setRotor(irisRotorForF(this.fFor(v, snap)));
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-stop]')) {
      b.addEventListener('click', () => this.setRotor(irisRotorForF(Number(b.dataset.stop))));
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

  config(): TelescopeConfig {
    return { iris: { model: 'iphone18', rotor: this.rotor }, obstruction: 0, struts: [] };
  }

  /** Spike directions (degrees CCW from +x) and their tick colours on the sensor. */
  markers(): { angles: number[]; colors: string[] } {
    const angles: number[] = [];
    const colors: string[] = [];
    for (const g of irisSpikeGroups(irisOpening(this.rotor))) {
      const c = EDGE_TICK_COLORS[g.kind];
      if (!c) continue;
      angles.push(g.angle + 90, g.angle + 270);
      colors.push(c, c);
    }
    return { angles, colors };
  }

  spikeCount(): number {
    return 2 * irisSpikeGroups(irisOpening(this.rotor)).length;
  }

  private setRotor(rotor: number): void {
    if (Math.abs(rotor - this.rotor) < 1e-9) return;
    this.rotor = rotor;
    this.render();
    this.onChange('iris');
  }

  /** f-number at slider position v (log scale), snapping to the Camera app's stops if `snap`. */
  private fFor(v: number, snap: boolean): number {
    if (snap) for (const N of IRIS_CAMERA.stops) if (Math.abs(v - this.sliderFor(N)) <= SNAP) return N;
    for (const N of IRIS_CAMERA.stops) if (v === this.sliderFor(N)) return N;
    const [lo, hi] = irisFRange();
    return lo * Math.pow(hi / lo, v / SLIDER_MAX);
  }

  private sliderFor(N: number): number {
    const [lo, hi] = irisFRange();
    return Math.round((Math.log(N / lo) / Math.log(hi / lo)) * SLIDER_MAX);
  }

  /** Show (or hide) the chart; it is built the first time it is shown. */
  setChartShown(shown: boolean): void {
    this.chartShown = shown;
    if (shown) this.chart.render(this.rotor);
  }

  render(): void {
    const N = irisFNumber(this.rotor);
    this.editor.render(this.rotor);
    if (this.chartShown) this.chart.render(this.rotor);

    const pos = String(this.sliderFor(N));
    if (this.slider.value !== pos) this.slider.value = pos;
    this.slider.setAttribute('aria-valuetext', `f/${N.toFixed(2)}`);
    $('f-number-value').textContent = `f/${N.toFixed(2)}`;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-stop]')) {
      b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.stop) - N) < 0.005));
    }

    const groups = irisSpikeGroups(irisOpening(this.rotor));
    $('camera-spike-count').textContent = String(2 * groups.length);
    $('camera-spike-explain').textContent = this.explain(groups);
    // Announce only when the count or the kinds of edge making it change,
    // not the percentage that changes on every slider step.
    const kinds = [...new Set(groups.map((g) => g.kind))].sort().join(' and ');
    const status = groups.length ? `${2 * groups.length} spikes, from the ${kinds} edges` : 'No spikes: the opening is round';
    const live = $('camera-spike-status');
    if (live.textContent !== status) live.textContent = status;

    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-camera-light]')) {
      b.setAttribute('aria-pressed', String(b.dataset.cameraLight === this.light));
    }
    $('camera-light-note').textContent = LIGHTS[this.light].description;
  }

  /** "= 2 × …" text explaining where the spike count comes from. */
  private explain(groups: ReturnType<typeof irisSpikeGroups>): string {
    const k = groups.length;
    if (k === 0) return '(the round stop alone: no straight edges, so only rings)';
    const long = groups.filter((g) => g.kind === 'long');
    const nub = groups.filter((g) => g.kind === 'nub');
    const parts: string[] = [];
    if (long.length) parts.push(`${2 * long.length} long`);
    if (nub.length) parts.push(`${2 * nub.length} nub`);
    let text = `= 2 × ${plural(k, 'direction')}: ${parts.join(' and ')} edges, opposite ones parallel`;
    if (long.length && nub.length) {
      const sum = (gs: typeof groups) => gs.reduce((s, g) => s + g.length, 0);
      const ratio = sum(long) / sum(nub);
      const weak = ratio < 1 ? 'long' : 'nub';
      const r = ratio < 1 ? ratio : 1 / ratio;
      if (r < 0.85) text += `; the ${weak}-edge spikes have ${Math.round(r * 100)}% as much edge`;
    }
    return text;
  }
}
