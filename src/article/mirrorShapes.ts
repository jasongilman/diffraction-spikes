/**
 * A mirror's shape and the star it makes, with no struts: pick a shape and
 * how wide a band of wavelengths the light has.
 */
import type { ApertureId, LightId, TelescopeConfig } from '../config/types';
import { LIGHTS } from '../config/light';
import { sanitizeConfig } from '../config/parse';
import { spikeDirections } from '../physics/spikes';
import { ARTICLE_PSF_OPTIONS, ReplacedError, psfQueue } from './psfQueue';
import { StarView } from './starView';
import { PupilDrawing } from './pupil';
import { el, toggleGroup, watchOnScreen } from './dom';

const SHAPE_TEXT: Partial<Record<ApertureId, { label: string; note: string }>> = {
  circle: { label: 'Circle', note: 'A round edge spreads light evenly in every direction: rings, and no spikes.' },
  square: { label: 'Square', note: 'Two directions of straight edge, so 4 spikes.' },
  hexagon: { label: 'Hexagon', note: 'Three directions of straight edge, so 6 spikes.' },
  jwst: {
    label: 'JWST',
    note: '18 hexagonal segments. Their outline and the gaps between them run in three directions, so 6 spikes, with a fine pattern of light and dark from the segments between them. (JWST’s struts are left out here.)',
  },
};

const LIGHT_TEXT: Partial<Record<LightId, { label: string; note: string }>> = {
  mono: { label: 'One wavelength', note: 'One wavelength: every ring and fringe is sharp.' },
  filter: { label: 'Narrow band (25%)', note: 'A band of wavelengths 25% wide, like one of Roman’s filters: each makes its pattern at a different size, so the fine detail starts to blur.' },
  wide: { label: 'Wide band (73%)', note: 'A band 73% wide, like Roman’s widest filter: the patterns of the different wavelengths blur together.' },
};

export interface MirrorShapesOptions {
  shapes: ApertureId[];
  lights: LightId[];
  shape?: ApertureId;
  light?: LightId;
  /** Labels for the light buttons, in place of the defaults. */
  lightLabels?: Partial<Record<LightId, string>>;
}

export class MirrorShapesFigure {
  readonly element: HTMLDivElement;
  private shape: ApertureId;
  private light: LightId;
  private onScreen = false;
  private readonly pupil = new PupilDrawing('The mirror');
  private readonly star = new StarView({ label: 'A star' });
  private readonly note: HTMLElement;
  private readonly shapeGroup;
  private readonly lightGroup;
  private readonly readout: HTMLElement;
  private readonly opts: MirrorShapesOptions;

  constructor(opts: MirrorShapesOptions) {
    this.opts = opts;
    this.shape = opts.shape ?? opts.shapes[0];
    this.light = opts.light ?? opts.lights[0];
    this.element = el('div', 'af-shapes');
    const views = el('div', 'af-pair');
    const left = el('figure', 'af-panel');
    left.append(this.pupil.element, el('figcaption', '', 'The mirror'));
    const right = el('figure', 'af-panel');
    right.append(this.star.element, el('figcaption', '', 'The star it makes'));
    views.append(left, right);

    const controls = el('div', 'af-controls af-controls-wrap');
    this.shapeGroup = toggleGroup(
      'Mirror shape',
      opts.shapes.map((id) => ({ id, text: SHAPE_TEXT[id]?.label ?? id })),
      (id) => {
        this.shape = id;
        this.render();
      },
    );
    this.lightGroup = toggleGroup(
      'Light',
      opts.lights.map((id) => ({ id, text: opts.lightLabels?.[id] ?? LIGHT_TEXT[id]?.label ?? LIGHTS[id].label })),
      (id) => {
        this.light = id;
        this.render();
      },
    );
    if (opts.shapes.length > 1) controls.append(this.shapeGroup.element);
    controls.append(this.lightGroup.element);
    this.readout = el('output', 'af-readout');
    if (opts.shapes.length > 1) controls.append(this.readout);
    this.note = el('p', 'af-note');
    this.note.setAttribute('aria-live', 'polite');
    this.element.append(views, controls, this.note);

    watchOnScreen(this.element, (v) => {
      this.onScreen = v;
      if (v) this.render();
    });
    this.render();
  }

  private config(): TelescopeConfig {
    return sanitizeConfig({ aperture: this.shape, obstruction: 0, struts: [] });
  }

  private render(): void {
    const config = this.config();
    const shape = SHAPE_TEXT[this.shape]?.label ?? this.shape;
    const light = (LIGHT_TEXT[this.light]?.label ?? LIGHTS[this.light].label).toLowerCase();
    const spikes = 2 * spikeDirections(config).length;
    this.shapeGroup.set(this.shape);
    this.lightGroup.set(this.light);
    this.pupil.render(config);
    this.pupil.label = `A ${shape.toLowerCase()} mirror`;
    this.star.label = `A star through a ${shape.toLowerCase()} mirror in ${light} light: ${spikes ? `${spikes} spikes` : 'rings and no spikes'}`;
    this.readout.textContent = spikes ? `${spikes} spikes` : 'No spikes';
    let lightNote = LIGHT_TEXT[this.light]?.note ?? '';
    if (this.light === 'wide') lightNote = lightNote.replace(/\.$/, spikes ? ', but the spikes stay.' : ', and the rings smooth into a soft glow.');
    const parts = [this.opts.shapes.length > 1 ? SHAPE_TEXT[this.shape]?.note : '', lightNote].filter(Boolean);
    this.note.textContent = parts.join(' ');
    if (!this.onScreen) return;
    // Twice the usual sampling (0.25 λ/D a pixel, ±32 λ/D across): the rings are 1 λ/D apart.
    const options = { ...ARTICLE_PSF_OPTIONS, pad: 4, bandwidth: LIGHTS[this.light].bandwidth };
    if (!psfQueue.has(config, options)) this.star.setStatus('Computing…');
    const key = `${this.shape}|${this.light}`;
    psfQueue.compute(this, config, options).then(
      (psf) => {
        if (`${this.shape}|${this.light}` !== key) return;
        this.star.setStatus('');
        this.star.show(psf);
      },
      (e: unknown) => {
        if (!(e instanceof ReplacedError)) this.star.setStatus('Could not compute the star');
      },
    );
  }
}
