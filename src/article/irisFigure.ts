/**
 * The iPhone 18 Pro's iris and the star it makes: drag the iris, or pick one
 * of the Camera app's apertures, and watch the star go from 12 spikes to 6.
 */
import type { TelescopeConfig } from '../config/types';
import { CAMERA_WAVELENGTH_UM, LIGHTS } from '../config/light';
import { irisFor } from '../physics/irisModels';
import { IrisEditor } from '../app/irisEditor';
import { EDGE_TICK_COLORS } from '../app/cameraTab';
import { ARTICLE_PSF_OPTIONS, ReplacedError, psfQueue } from './psfQueue';
import { StarView } from './starView';
import { el, toggleGroup, watchOnScreen } from './dom';

const START_F = 1.8;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export class IrisFigure {
  readonly element: HTMLDivElement;
  private readonly iris = irisFor({ model: 'iphone18', rotor: 0 });
  private rotor = this.iris.rotorForF(START_F);
  private onScreen = false;
  private readonly editor: IrisEditor;
  private readonly star: StarView;
  private readonly stops;
  private readonly readout: HTMLElement;
  private readonly note: HTMLElement;
  private readonly options = { ...ARTICLE_PSF_OPTIONS, bandwidth: LIGHTS.white.bandwidth };

  constructor() {
    this.element = el('div', 'af-iris');
    this.editor = new IrisEditor({ onRotor: (r) => this.setRotor(r) });
    this.editor.showHandles = true;
    this.editor.element.classList.add('af-grab-hint');
    this.star = new StarView({
      label: 'The sun through the iris',
      unit: 'µm',
      perLambdaOverD: CAMERA_WAVELENGTH_UM * this.iris.camera.fullOpenF,
    });
    const views = el('div', 'af-pair');
    const left = el('figure', 'af-panel af-panel-iris');
    left.append(this.editor.element, el('figcaption', '', 'The iris, seen from behind the lens. Drag a blade’s handle toward the centre to close it.'));
    const right = el('figure', 'af-panel');
    right.append(this.star.element, el('figcaption', '', 'A bright light through it, in white light'));
    views.append(left, right);

    const controls = el('div', 'af-controls af-controls-wrap');
    const stops = this.iris.camera.stops.map((N) => ({ id: String(N), text: `f/${N}` }));
    this.stops = toggleGroup('Aperture', stops, (id) => this.setRotor(this.iris.rotorForF(Number(id))));
    this.readout = el('output', 'af-readout');
    controls.append(el('span', 'label', 'Aperture'), this.stops.element, this.readout);
    this.note = el('p', 'af-note');
    this.note.setAttribute('aria-live', 'polite');
    this.element.append(views, controls, this.note);

    watchOnScreen(this.element, (v) => {
      this.onScreen = v;
      if (v) this.render();
    });
    this.render();
  }

  private setRotor(r: number): void {
    r = this.iris.clampRotor(r);
    if (Math.abs(r - this.rotor) < 1e-9) return;
    this.rotor = r;
    this.render();
  }

  private config(): TelescopeConfig {
    return { iris: { model: 'iphone18', rotor: this.rotor }, obstruction: 0, struts: [] };
  }

  private render(): void {
    const iris = this.iris;
    const N = iris.fNumber(this.rotor);
    this.editor.render(iris, this.rotor);
    this.editor.element.setAttribute('aria-label', `The iPhone 18 Pro’s six-blade iris at f/${N.toFixed(2)}`);
    this.stops.set(String(iris.camera.stops.find((s) => Math.abs(s - N) < 0.005) ?? ''));

    const groups = iris.spikeGroups(iris.opening(this.rotor));
    const long = groups.filter((g) => g.kind === 'long').length;
    const nub = groups.filter((g) => g.kind === 'nub').length;
    const spikes = 2 * groups.length;
    this.readout.textContent = `f/${N.toFixed(2)} · ${spikes ? plural(spikes, 'spike') : 'no spikes'}`;
    this.note.textContent =
      spikes === 0
        ? 'Wide open, the blades are clear of the round opening: no straight edges, so no spikes.'
        : long && nub
          ? `Both straight segments of each blade border the opening: ${2 * long} spikes from the long segments (blue ticks) and ${2 * nub} from the short ones (orange).`
          : nub
            ? 'Only the short segment of each blade still borders the opening: a hexagon, and 6 spikes.'
            : 'Only the long segment of each blade borders the opening so far: 6 spikes.';

    const ticks: number[] = [];
    const colors: string[] = [];
    for (const g of groups) {
      const c = EDGE_TICK_COLORS[g.kind];
      if (!c) continue;
      ticks.push(g.angle + 90, g.angle + 270);
      colors.push(c, c);
    }
    this.star.setMarkers(ticks, colors);
    this.star.label = `A bright light through the iris at f/${N.toFixed(2)}: ${spikes ? plural(spikes, 'spike') : 'no spikes'}`;

    if (!this.onScreen) return;
    const config = this.config();
    if (!psfQueue.has(config, this.options)) this.star.setStatus('Computing…');
    const rotor = this.rotor;
    psfQueue.compute(this, config, this.options).then(
      (psf) => {
        if (this.rotor !== rotor && !psfQueue.has(this.config(), this.options)) {
          // A drag moved on: show this one while the latest computes.
          this.star.show(psf);
          return;
        }
        if (this.rotor !== rotor) return;
        this.star.setStatus('');
        this.star.show(psf);
      },
      (e: unknown) => {
        if (!(e instanceof ReplacedError)) this.star.setStatus('Could not compute the star');
      },
    );
  }
}
