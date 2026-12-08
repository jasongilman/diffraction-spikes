/**
 * Interactive aperture diagram: the telescope's opening seen from the star,
 * with the primary mirror's outline (and segments), the secondary
 * obstruction and one draggable handle per spider vane. Vanes run out to the
 * tube, the unit circle that the mirror fits in.
 *
 * Drag a handle (or the vane itself) around the circle to turn the vane; its
 * outer end follows the pointer. Arrow keys turn the focused vane by 1° (15°
 * with Shift); Delete or Backspace removes it. The editor only reports
 * intents; the app owns the struts and calls render() with the new state.
 */
import type { ApertureId, Strut } from '../config/types';
import { normalizeAngle } from '../config/parse';
import { apertureOutlines } from '../physics/aperture';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Radius (× aperture radius) of the track the handles move on. */
const HANDLE_TRACK = 1.13;
const HANDLE_RADIUS = 0.085;
/**
 * Vanes are drawn at least this wide so the thin ones can be seen (the
 * invisible hit line, 0.12 wide, is what is grabbed). Above it, the drawn
 * width is true to scale, so the width slider shows in the diagram.
 */
const MIN_DRAWN_WIDTH = 0.012;

export interface StrutEditorCallbacks {
  /** Vane `index` should now point at `angle` (degrees). */
  onMove(index: number, angle: number): void;
  onSelect(index: number): void;
  onRemove(index: number): void;
  /** A drag started (true) or ended (false). */
  onDrag?(dragging: boolean): void;
}

interface VaneParts {
  group: SVGGElement;
  vane: SVGLineElement;
  hit: SVGLineElement;
  connector: SVGLineElement;
  handle: SVGGElement;
  knob: SVGCircleElement;
  label: SVGTextElement;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Where a vane meets the aperture rim, and its polar angle (degrees). */
export function rimPoint(s: Strut): { x: number; y: number; angle: number } {
  const t = (s.angle * Math.PI) / 180;
  const ux = Math.cos(t);
  const uy = Math.sin(t);
  const o = Math.max(-0.99, Math.min(0.99, s.offset));
  const along = Math.sqrt(1 - o * o);
  const x = -o * uy + along * ux;
  const y = o * ux + along * uy;
  return { x, y, angle: normalizeAngle((Math.atan2(y, x) * 180) / Math.PI) };
}

/** Vane angle that puts the vane's rim end at polar angle `rimAngle` (inverse of rimPoint). */
export function angleForRim(s: Strut, rimAngle: number): number {
  const o = Math.max(-0.99, Math.min(0.99, s.offset));
  const shift = (Math.atan2(o, Math.sqrt(1 - o * o)) * 180) / Math.PI;
  return normalizeAngle(rimAngle - shift);
}

export class StrutEditor {
  readonly element: SVGSVGElement;
  private readonly obstructionDisc: SVGCircleElement;
  private readonly mirrorLayer: SVGGElement;
  private readonly rimLayer: SVGGElement;
  private aperture: ApertureId | null = null;
  private readonly vaneLayer: SVGGElement;
  private readonly handleLayer: SVGGElement;
  private parts: VaneParts[] = [];
  private struts: Strut[] = [];
  private selected = -1;
  private drag: { index: number; pointerId: number } | null = null;

  constructor(private readonly cb: StrutEditorCallbacks) {
    const root = svg('svg', { viewBox: '-1.28 -1.28 2.56 2.56', class: 'strut-editor' });
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'Telescope aperture seen from the star. Drag a numbered handle around the circle to turn its strut.');

    this.mirrorLayer = svg('g', { class: 'mirror' });
    root.append(svg('circle', { class: 'track', r: HANDLE_TRACK }), this.mirrorLayer);
    this.vaneLayer = svg('g');
    this.obstructionDisc = svg('circle', { class: 'obstruction', r: 0.33 });
    this.rimLayer = svg('g');
    this.handleLayer = svg('g');
    root.append(this.vaneLayer, this.obstructionDisc, this.rimLayer, this.handleLayer);
    this.setAperture('circle');
    this.element = root;

    root.addEventListener('pointermove', (e) => this.onPointerMove(e));
    const end = (e: PointerEvent) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      this.drag = null;
      root.classList.remove('dragging');
      this.cb.onDrag?.(false);
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
  }

  /** Draw the mirror: a disc, or one polygon per segment, inside the tube (unit circle). */
  private setAperture(id: ApertureId): void {
    if (id === this.aperture) return;
    this.aperture = id;
    const outlines = apertureOutlines(id);
    const pts = (poly: [number, number][]) => poly.map(([x, y]) => `${x},${-y}`).join(' ');
    if (outlines.length === 0) {
      this.mirrorLayer.replaceChildren(svg('circle', { class: 'aperture', r: 1 }));
      this.rimLayer.replaceChildren(svg('circle', { class: 'rim', r: 1 }));
    } else {
      this.mirrorLayer.replaceChildren(
        svg('circle', { class: 'tube', r: 1 }),
        ...outlines.map((poly) => svg('polygon', { class: 'aperture', points: pts(poly) })),
      );
      this.rimLayer.replaceChildren(
        ...outlines.map((poly) => svg('polygon', { class: outlines.length > 1 ? 'rim segment' : 'rim', points: pts(poly) })),
      );
    }
  }

  render(struts: Strut[], obstruction: number, selected: number, aperture: ApertureId = 'circle'): void {
    this.setAperture(aperture);
    this.struts = struts;
    this.selected = selected;
    this.obstructionDisc.setAttribute('r', String(obstruction));

    while (this.parts.length < struts.length) this.parts.push(this.createVane());
    while (this.parts.length > struts.length) {
      const p = this.parts.pop()!;
      p.group.remove();
      p.handle.remove();
    }

    struts.forEach((s, i) => {
      const p = this.parts[i];
      const t = (s.angle * Math.PI) / 180;
      const ux = Math.cos(t);
      const uy = Math.sin(t);
      // Foot of the vane (on its centreline, nearest the axis) and rim end. SVG y is down.
      const fx = -s.offset * uy;
      const fy = s.offset * ux;
      const rim = rimPoint(s);
      for (const line of [p.vane, p.hit]) {
        line.setAttribute('x1', String(fx));
        line.setAttribute('y1', String(-fy));
        line.setAttribute('x2', String(rim.x));
        line.setAttribute('y2', String(-rim.y));
      }
      p.vane.setAttribute('stroke-width', String(Math.max(s.width, MIN_DRAWN_WIDTH)));
      const ra = (rim.angle * Math.PI) / 180;
      const hx = HANDLE_TRACK * Math.cos(ra);
      const hy = -HANDLE_TRACK * Math.sin(ra);
      p.connector.setAttribute('x1', String(rim.x));
      p.connector.setAttribute('y1', String(-rim.y));
      p.connector.setAttribute('x2', String(hx));
      p.connector.setAttribute('y2', String(hy));
      p.handle.setAttribute('transform', `translate(${hx} ${hy})`);
      const isSel = i === selected;
      p.group.classList.toggle('selected', isSel);
      p.handle.classList.toggle('selected', isSel);
      const deg = Math.round(s.angle * 10) / 10;
      p.handle.setAttribute('aria-valuenow', String(deg));
      p.handle.setAttribute('aria-valuetext', `${deg} degrees`);
      p.handle.setAttribute('aria-label', `Strut ${i + 1} angle`);
      p.label.textContent = String(i + 1);
    });
  }

  /** Move keyboard focus to a vane's handle (e.g. after adding one). */
  focusHandle(index: number): void {
    (this.parts[index]?.handle as unknown as HTMLElement | undefined)?.focus();
  }

  private createVane(): VaneParts {
    const group = svg('g', { class: 'vane-group' });
    const vane = svg('line', { class: 'vane' });
    const hit = svg('line', { class: 'vane-hit' });
    const connector = svg('line', { class: 'connector' });
    group.append(vane, hit, connector);
    this.vaneLayer.append(group);

    const handle = svg('g', { class: 'handle', tabindex: 0, role: 'slider', 'aria-valuemin': 0, 'aria-valuemax': 360 });
    const knob = svg('circle', { r: HANDLE_RADIUS });
    const label = svg('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    handle.append(knob, label);
    this.handleLayer.append(handle);

    const start = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const i = this.parts.findIndex((p) => p.group === group);
      if (i < 0) return;
      this.cb.onSelect(i);
      this.drag = { index: i, pointerId: e.pointerId };
      this.element.setPointerCapture(e.pointerId);
      this.element.classList.add('dragging');
      (handle as unknown as HTMLElement).focus({ preventScroll: true });
      this.cb.onDrag?.(true);
    };
    handle.addEventListener('pointerdown', start);
    hit.addEventListener('pointerdown', start);
    handle.addEventListener('focus', () => {
      const i = this.parts.findIndex((p) => p.handle === handle);
      if (i >= 0 && i !== this.selected) this.cb.onSelect(i);
    });
    handle.addEventListener('keydown', (e) => {
      const i = this.parts.findIndex((p) => p.handle === handle);
      const s = this.struts[i];
      if (!s) return;
      const step = e.shiftKey ? 15 : 1;
      let delta = 0;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') delta = step; // counter-clockwise
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') delta = -step;
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        this.cb.onRemove(i);
        return;
      } else return;
      e.preventDefault();
      this.cb.onMove(i, normalizeAngle(Math.round(s.angle + delta)));
    });
    return { group, vane, hit, connector, handle, knob, label };
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return;
    const s = this.struts[this.drag.index];
    const ctm = this.element.getScreenCTM();
    if (!s || !ctm) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    if (Math.hypot(pt.x, pt.y) < 0.05) return; // too close to the centre to tell a direction
    const rimAngle = (Math.atan2(-pt.y, pt.x) * 180) / Math.PI;
    const angle = Math.round(angleForRim(s, rimAngle) * 2) / 2; // 0.5° steps
    if (angle !== s.angle) this.cb.onMove(this.drag.index, normalizeAngle(angle));
  }
}
