/**
 * Control panel for <spike-telescope>, built from native, labelled form
 * controls so it works with keyboard and assistive technology out of the box.
 *
 * The panel is built once. Input events update values in place; only the
 * strut list is rebuilt, and only when the number of struts changes or a
 * preset is applied, so focus is never lost while the user is editing.
 */
import type {
  CameraPreset,
  PairsSpec,
  PresetId,
  StretchMode,
  Strut,
} from '../config/types';
import { LIMITS, expandPairs, normalizeAngle } from '../config/parse';
import { PRESETS, PRESET_IDS } from '../config/presets';
import { type GeometryMode, PHOTON_RATE_LIMITS } from './resolveConfig';

export interface GeometryState {
  /** 'custom' once the user edits the geometry. */
  presetId: PresetId | 'custom';
  mode: GeometryMode;
  /** Individual struts (used in 'struts' mode). */
  struts: Strut[];
  /** Pairs spec (used in 'pairs' mode). */
  pairs: PairsSpec;
  obstruction: number;
}

export interface DisplayState {
  stretch: StretchMode;
  softening: number;
  showExpected: boolean;
  photonRate: number;
}

export interface ControlPanelCallbacks {
  onPreset(id: PresetId): void;
  onGeometry(geometry: GeometryState): void;
  onHighlight(index: number): void;
  onCamera(preset: CameraPreset): void;
  onPlayToggle(): void;
  onReset(): void;
  onDisplay(display: DisplayState): void;
}

export interface ControlPanelInit {
  geometry: GeometryState;
  display: DisplayState;
  /** Struts currently in the config (expanded from pairs if needed). */
  struts: Strut[];
  highlight: number;
  camera: CameraPreset;
  playing: boolean;
}

export const SOFTENING_LIMITS = { min: 0.1, max: 100 } as const;
const DEFAULT_NEW_STRUT_WIDTH = 0.02;

const CAMERA_LABELS: Record<CameraPreset, string> = {
  default: 'Overview',
  along: 'Along strut',
  across: 'Across strut',
};
const CAMERA_HINTS: Record<CameraPreset, string> = {
  default: 'Three-quarter view of the whole telescope',
  along: 'Look along the highlighted strut: its cylindrical waves appear as circles',
  across: 'Look from the side of the highlighted strut',
};

let uid = 0;
const nextId = (stem: string) => `st-${stem}-${++uid}`;

type Attrs = Record<string, string | number | boolean | undefined>;

/** Tiny element factory. Boolean true sets an empty attribute; false/undefined skips it. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children);
  return el;
}

/** Trim trailing zeros: 90 rather than 90.00. */
function fmt(v: number, decimals: number): string {
  return String(Number(v.toFixed(decimals)));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface FieldOptions {
  label: string;
  /** Unit shown after the visible label, also spoken in the number input's label. */
  unit?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  decimals: number;
  /** Logarithmic slider (for quantities spanning decades). */
  log?: boolean;
  /** Wrap angles into [0, 360) instead of clamping. */
  wrap?: boolean;
  onChange: (v: number) => void;
}

/**
 * A range slider and a number input showing the same value, kept in sync.
 * Both carry a <label>; the number input's label is visually hidden.
 */
class NumberField {
  readonly root: HTMLDivElement;
  private readonly range: HTMLInputElement;
  private readonly number: HTMLInputElement;
  private readonly o: FieldOptions;
  private current: number;

  constructor(o: FieldOptions) {
    this.o = o;
    this.current = o.value;
    const rangeId = nextId('range');
    const numId = nextId('num');
    const unitText = o.unit ? ` (${o.unit})` : '';
    this.range = h('input', {
      type: 'range',
      id: rangeId,
      min: o.log ? Math.log10(o.min) : o.min,
      max: o.log ? Math.log10(o.max) : o.max,
      step: o.log ? (Math.log10(o.max) - Math.log10(o.min)) / 100 : o.step,
    });
    this.number = h('input', {
      type: 'number',
      id: numId,
      min: o.wrap ? undefined : o.min,
      max: o.wrap ? undefined : o.max,
      step: o.log ? 'any' : o.step,
      inputmode: 'decimal',
    });
    this.root = h(
      'div',
      { class: 'field' },
      h('label', { for: rangeId }, o.label, o.unit ? h('span', { class: 'unit' }, ` ${o.unit}`) : ''),
      h(
        'div',
        { class: 'field-inputs' },
        this.range,
        h('label', { for: numId, class: 'vh' }, `${o.label}${unitText}, exact value`),
        this.number,
      ),
    );
    this.set(o.value);

    this.range.addEventListener('input', () => {
      const raw = Number(this.range.value);
      const v = this.o.log ? 10 ** raw : raw;
      this.commit(v, true);
    });
    this.number.addEventListener('input', () => {
      const v = Number(this.number.value);
      if (this.number.value.trim() === '' || !Number.isFinite(v)) return;
      this.commit(v, false);
    });
    // On blur/Enter, show the value actually in use (clamped, wrapped).
    this.number.addEventListener('change', () => {
      this.number.value = fmt(this.current, this.o.decimals);
    });
  }

  get value(): number {
    return this.current;
  }

  /** Set programmatically (no change callback). */
  set(v: number): void {
    this.current = v;
    this.range.value = String(this.o.log ? Math.log10(Math.max(v, this.o.min)) : v);
    // Don't rewrite the number box under the user's cursor. Inside a shadow
    // root, document.activeElement is the host, so ask the input's own root.
    const root = this.number.getRootNode() as Partial<DocumentOrShadowRoot>;
    if (root.activeElement !== this.number) this.number.value = fmt(v, this.o.decimals);
  }

  private commit(raw: number, fromRange: boolean): void {
    const v = this.o.wrap ? normalizeAngle(raw) : clamp(raw, this.o.min, this.o.max);
    const rounded = this.o.log ? Number(v.toPrecision(3)) : v;
    this.current = rounded;
    if (fromRange) this.number.value = fmt(rounded, this.o.decimals);
    else this.range.value = String(this.o.log ? Math.log10(rounded) : rounded);
    this.o.onChange(rounded);
  }
}

function section(title: string, ...children: Node[]): HTMLElement {
  const id = nextId('sec');
  return h('section', { class: 'section', 'aria-labelledby': id }, h('h3', { id }, title), ...children);
}

export class ControlPanel {
  readonly element: HTMLDivElement;
  private readonly cb: ControlPanelCallbacks;
  private geom: GeometryState;
  private display: DisplayState;

  // Geometry controls
  private readonly presetSelect: HTMLSelectElement;
  private readonly customOption: HTMLOptionElement;
  private readonly presetDesc: HTMLParagraphElement;
  private readonly modeRadios: Record<GeometryMode, HTMLInputElement>;
  private readonly strutsBox: HTMLDivElement;
  private readonly strutList: HTMLDivElement;
  private readonly addButton: HTMLButtonElement;
  private readonly addHint: HTMLParagraphElement;
  private strutFields: { fs: HTMLFieldSetElement; angle: NumberField; width: NumberField; offset: NumberField }[] = [];
  private readonly pairsBox: HTMLFieldSetElement;
  private readonly pairFields: Record<keyof PairsSpec, NumberField>;
  private readonly obstruction: NumberField;

  // 3D view controls
  private readonly section3d: HTMLElement;
  private readonly highlightSelect: HTMLSelectElement;
  private readonly cameraButtons: Record<CameraPreset, HTMLButtonElement>;

  // Sensor controls
  private readonly sectionSensor: HTMLElement;
  private readonly playButton: HTMLButtonElement;
  private readonly stretchSelect: HTMLSelectElement;
  private readonly softening: NumberField;
  private readonly expectedBox: HTMLInputElement;
  private readonly rate: NumberField;

  constructor(cb: ControlPanelCallbacks, init: ControlPanelInit) {
    this.cb = cb;
    this.geom = cloneGeometry(init.geometry);
    this.display = { ...init.display };

    // ---- Telescope section
    const presetId = nextId('preset');
    const descId = nextId('preset-desc');
    this.presetSelect = h('select', { id: presetId, 'aria-describedby': descId });
    for (const id of PRESET_IDS) this.presetSelect.append(h('option', { value: id }, PRESETS[id].label));
    this.customOption = h('option', { value: 'custom', disabled: true }, 'Custom');
    this.presetSelect.append(this.customOption);
    this.presetDesc = h('p', { id: descId, class: 'hint' });
    this.presetSelect.addEventListener('change', () => {
      const id = this.presetSelect.value as PresetId;
      if (PRESETS[id]) this.cb.onPreset(id);
    });

    const modeName = nextId('mode');
    const radio = (mode: GeometryMode, label: string) => {
      const id = nextId('mode-opt');
      const input = h('input', { type: 'radio', name: modeName, id, value: mode });
      input.addEventListener('change', () => {
        if (input.checked) this.switchMode(mode);
      });
      return { input, node: h('div', { class: 'radio' }, input, h('label', { for: id }, label)) };
    };
    const rStruts = radio('struts', 'Individual struts');
    const rPairs = radio('pairs', 'Pairs');
    this.modeRadios = { struts: rStruts.input, pairs: rPairs.input };
    const modeGroup = h(
      'fieldset',
      { class: 'mode' },
      h('legend', {}, 'Vane layout'),
      h('div', { class: 'radios' }, rStruts.node, rPairs.node),
    );

    this.strutList = h('div', { class: 'strut-list' });
    const addHintId = nextId('add-hint');
    this.addButton = h('button', { type: 'button', class: 'btn', 'aria-describedby': addHintId }, 'Add strut');
    this.addHint = h('p', { id: addHintId, class: 'hint' });
    this.addButton.addEventListener('click', () => this.addStrut());
    this.strutsBox = h(
      'div',
      { class: 'struts-box' },
      this.strutList,
      h('div', { class: 'row' }, this.addButton, this.addHint),
    );

    const pf = (key: keyof PairsSpec, o: Omit<FieldOptions, 'value' | 'onChange'>) =>
      new NumberField({
        ...o,
        value: this.geom.pairs[key],
        onChange: (v) => {
          this.geom.pairs[key] = key === 'pairs' ? Math.round(v) : v;
          this.geometryEdited();
        },
      });
    this.pairFields = {
      pairs: pf('pairs', { label: 'Number of pairs', min: 1, max: LIMITS.maxPairs, step: 1, decimals: 0 }),
      splay: pf('splay', { label: 'Splay angle', unit: '°', ...LIMITS.splay, step: 0.5, decimals: 1 }),
      separation: pf('separation', { label: 'Separation at centre', unit: '× R', ...LIMITS.separation, step: 0.01, decimals: 3 }),
      rotation: pf('rotation', { label: 'Rotation', unit: '°', min: 0, max: 360, step: 1, decimals: 1, wrap: true }),
      width: pf('width', { label: 'Vane width', unit: '× R', ...LIMITS.width, step: 0.002, decimals: 3 }),
    };
    this.pairsBox = h(
      'fieldset',
      { class: 'pairs-box' },
      h('legend', {}, 'Pairs (V-shaped vane pairs)'),
      ...Object.values(this.pairFields).map((f) => f.root),
    );

    this.obstruction = new NumberField({
      label: 'Secondary obstruction',
      unit: '× R',
      ...LIMITS.obstruction,
      step: 0.01,
      decimals: 2,
      value: this.geom.obstruction,
      onChange: (v) => {
        this.geom.obstruction = v;
        this.geometryEdited();
      },
    });

    const telescope = section(
      'Telescope',
      h('div', { class: 'field' }, h('label', { for: presetId }, 'Preset'), this.presetSelect),
      this.presetDesc,
      this.obstruction.root,
      modeGroup,
      this.strutsBox,
      this.pairsBox,
    );
    telescope.classList.add('section-telescope');

    // ---- 3D view section
    const hlId = nextId('highlight');
    this.highlightSelect = h('select', { id: hlId });
    this.highlightSelect.addEventListener('change', () => this.cb.onHighlight(Number(this.highlightSelect.value)));
    const camButton = (p: CameraPreset) => {
      const b = h('button', { type: 'button', class: 'btn', 'aria-pressed': 'false', title: CAMERA_HINTS[p] }, CAMERA_LABELS[p]);
      b.addEventListener('click', () => this.cb.onCamera(p));
      return b;
    };
    this.cameraButtons = { default: camButton('default'), along: camButton('along'), across: camButton('across') };
    this.section3d = section(
      '3D view',
      h('div', { class: 'field' }, h('label', { for: hlId }, 'Highlighted strut'), this.highlightSelect),
      h('p', { class: 'hint' }, 'The 3D view shows the diffracted light of this strut.'),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'label', id: `${hlId}-cam` }, 'Camera'),
        h(
          'div',
          { class: 'btn-group', role: 'group', 'aria-labelledby': `${hlId}-cam` },
          ...Object.values(this.cameraButtons),
        ),
      ),
    );

    // ---- Sensor section
    this.playButton = h('button', { type: 'button', class: 'btn btn-primary' });
    this.playButton.addEventListener('click', () => this.cb.onPlayToggle());
    const resetButton = h('button', { type: 'button', class: 'btn' }, 'Reset photons');
    resetButton.addEventListener('click', () => this.cb.onReset());

    const stretchId = nextId('stretch');
    this.stretchSelect = h(
      'select',
      { id: stretchId },
      h('option', { value: 'asinh' }, 'asinh'),
      h('option', { value: 'log' }, 'log'),
    );
    this.stretchSelect.addEventListener('change', () => {
      this.display.stretch = this.stretchSelect.value === 'log' ? 'log' : 'asinh';
      this.cb.onDisplay({ ...this.display });
    });
    this.softening = new NumberField({
      label: 'Softening',
      unit: 'photons',
      ...SOFTENING_LIMITS,
      step: 0.1,
      decimals: 2,
      log: true,
      value: this.display.softening,
      onChange: (v) => {
        this.display.softening = v;
        this.cb.onDisplay({ ...this.display });
      },
    });
    const expId = nextId('expected');
    this.expectedBox = h('input', { type: 'checkbox', id: expId });
    this.expectedBox.addEventListener('change', () => {
      this.display.showExpected = this.expectedBox.checked;
      this.cb.onDisplay({ ...this.display });
    });
    this.rate = new NumberField({
      label: 'Photon rate',
      unit: 'per second',
      ...PHOTON_RATE_LIMITS,
      step: 100,
      decimals: 0,
      log: true,
      value: this.display.photonRate,
      onChange: (v) => {
        this.display.photonRate = v;
        this.cb.onDisplay({ ...this.display });
      },
    });
    this.sectionSensor = section(
      'Sensor',
      h('div', { class: 'row' }, this.playButton, resetButton),
      this.rate.root,
      h('div', { class: 'field' }, h('label', { for: stretchId }, 'Brightness stretch'), this.stretchSelect),
      this.softening.root,
      h('div', { class: 'check' }, this.expectedBox, h('label', { for: expId }, 'Show expected PSF (noise-free)')),
    );

    this.element = h('div', { class: 'panel-body' }, telescope, this.section3d, this.sectionSensor);

    this.setGeometry(init.geometry, true);
    this.setHighlight(init.struts, init.highlight);
    this.setCamera(init.camera);
    this.setPlaying(init.playing);
    this.setDisplay(init.display);
  }

  /** Show the given geometry. The strut list is rebuilt if `rebuild` or the strut count changed. */
  setGeometry(g: GeometryState, rebuild = false): void {
    const countChanged = g.struts.length !== this.strutFields.length;
    this.geom = cloneGeometry(g);
    this.presetSelect.value = g.presetId;
    this.customOption.hidden = g.presetId !== 'custom';
    this.presetDesc.textContent =
      g.presetId === 'custom'
        ? 'Custom geometry. Choose a preset to start again from a known telescope.'
        : PRESETS[g.presetId].description;
    this.modeRadios.struts.checked = g.mode === 'struts';
    this.modeRadios.pairs.checked = g.mode === 'pairs';
    this.strutsBox.hidden = g.mode !== 'struts';
    this.pairsBox.hidden = g.mode !== 'pairs';
    this.obstruction.set(g.obstruction);
    for (const k of Object.keys(this.pairFields) as (keyof PairsSpec)[]) this.pairFields[k].set(g.pairs[k]);
    if (rebuild || countChanged) this.buildStrutList();
    else
      this.strutFields.forEach((f, i) => {
        const s = this.geom.struts[i];
        f.angle.set(s.angle);
        f.width.set(s.width);
        f.offset.set(s.offset);
      });
  }

  /** Refresh the highlighted-strut list. Options are rebuilt only when the count changes. */
  setHighlight(struts: Strut[], index: number): void {
    const sel = this.highlightSelect;
    const n = struts.length;
    if (n === 0) {
      if (sel.options.length !== 1 || sel.options[0].value !== '-1') {
        sel.replaceChildren(h('option', { value: -1 }, 'None (no struts)'));
      }
      sel.disabled = true;
      sel.value = '-1';
      return;
    }
    sel.disabled = false;
    if (sel.options.length !== n || sel.options[0].value === '-1') {
      sel.replaceChildren(...struts.map((_, i) => h('option', { value: i })));
    }
    struts.forEach((s, i) => {
      sel.options[i].textContent = `Strut ${i + 1} (${fmt(s.angle, 1)}°)`;
    });
    sel.value = String(clamp(index, 0, n - 1));
  }

  setCamera(p: CameraPreset): void {
    for (const [k, b] of Object.entries(this.cameraButtons)) b.setAttribute('aria-pressed', String(k === p));
  }

  setPlaying(playing: boolean): void {
    this.playButton.textContent = playing ? 'Pause' : 'Play';
    this.playButton.setAttribute('aria-label', playing ? 'Pause photon stream and animation' : 'Play photon stream and animation');
    this.playButton.dataset.state = playing ? 'playing' : 'paused';
  }

  setDisplay(d: DisplayState): void {
    this.display = { ...d };
    this.stretchSelect.value = d.stretch;
    this.softening.set(d.softening);
    this.expectedBox.checked = d.showExpected;
    this.rate.set(d.photonRate);
  }

  /** Hide sections for views that are not shown. */
  setSections(show3d: boolean, showSensor: boolean): void {
    this.section3d.hidden = !show3d;
    this.sectionSensor.hidden = !showSensor;
  }

  // ------------------------------------------------------------- internals

  private geometryEdited(): void {
    if (this.geom.presetId !== 'custom') {
      this.geom.presetId = 'custom';
      this.customOption.hidden = false;
      this.presetSelect.value = 'custom';
      this.presetDesc.textContent = 'Custom geometry. Choose a preset to start again from a known telescope.';
    }
    this.cb.onGeometry(cloneGeometry(this.geom));
  }

  private switchMode(mode: GeometryMode): void {
    if (mode === this.geom.mode) return;
    this.geom.mode = mode;
    this.strutsBox.hidden = mode !== 'struts';
    this.pairsBox.hidden = mode !== 'pairs';
    // Switching to individual struts starts from the expanded pairs, so the
    // shape is preserved and each vane can then be tweaked.
    if (mode === 'struts') {
      this.geom.struts = expandPairs(this.geom.pairs);
      this.buildStrutList();
    }
    this.geometryEdited();
  }

  private addStrut(): void {
    const struts = this.geom.struts;
    if (struts.length >= LIMITS.maxStruts) return;
    struts.push({ angle: newStrutAngle(struts), width: struts.at(-1)?.width ?? DEFAULT_NEW_STRUT_WIDTH, offset: 0 });
    this.buildStrutList();
    this.geometryEdited();
    // Keep keyboard users in place: focus the new strut's angle slider.
    this.strutFields.at(-1)?.fs.querySelector<HTMLInputElement>('input[type=range]')?.focus();
  }

  private removeStrut(i: number): void {
    this.geom.struts.splice(i, 1);
    this.buildStrutList();
    this.geometryEdited();
    // Move focus to a sensible neighbour.
    const target =
      this.strutFields[Math.min(i, this.strutFields.length - 1)]?.fs.querySelector<HTMLButtonElement>('button') ??
      this.addButton;
    target.focus();
  }

  private buildStrutList(): void {
    const struts = this.geom.struts;
    this.strutFields = struts.map((s, i) => {
      const edit = (key: keyof Strut) => (v: number) => {
        this.geom.struts[i][key] = v;
        this.geometryEdited();
      };
      const angle = new NumberField({ label: 'Angle', unit: '°', min: 0, max: 360, step: 1, decimals: 1, wrap: true, value: s.angle, onChange: edit('angle') });
      const width = new NumberField({ label: 'Width', unit: '× R', ...LIMITS.width, step: 0.002, decimals: 3, value: s.width, onChange: edit('width') });
      const offset = new NumberField({ label: 'Offset', unit: '× R', ...LIMITS.offset, step: 0.01, decimals: 2, value: s.offset, onChange: edit('offset') });
      const remove = h('button', { type: 'button', class: 'btn btn-small', 'aria-label': `Remove strut ${i + 1}` }, 'Remove');
      remove.addEventListener('click', () => this.removeStrut(i));
      const fs = h(
        'fieldset',
        { class: 'strut' },
        h('legend', {}, `Strut ${i + 1}`),
        remove,
        angle.root,
        width.root,
        offset.root,
      );
      return { fs, angle, width, offset };
    });
    this.strutList.replaceChildren(...this.strutFields.map((f) => f.fs));
    if (struts.length === 0) {
      this.strutList.append(h('p', { class: 'hint' }, 'No struts: the secondary floats, and the image shows only rings.'));
    }
    const full = struts.length >= LIMITS.maxStruts;
    this.addButton.disabled = full;
    this.addHint.textContent = full
      ? `Maximum of ${LIMITS.maxStruts} struts reached. Remove one to add another.`
      : `${struts.length} of ${LIMITS.maxStruts} struts.`;
  }
}

/** A new strut goes in the middle of the largest angular gap between existing ones. */
function newStrutAngle(struts: Strut[]): number {
  if (struts.length === 0) return 45;
  const a = struts.map((s) => normalizeAngle(s.angle)).sort((x, y) => x - y);
  let best = 0;
  let at = a[0] + 180;
  for (let i = 0; i < a.length; i++) {
    const next = i + 1 < a.length ? a[i + 1] : a[0] + 360;
    if (next - a[i] > best) {
      best = next - a[i];
      at = a[i] + best / 2;
    }
  }
  return normalizeAngle(Math.round(at));
}

function cloneGeometry(g: GeometryState): GeometryState {
  return { ...g, struts: g.struts.map((s) => ({ ...s })), pairs: { ...g.pairs } };
}
