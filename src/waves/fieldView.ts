/**
 * The SVG layer over the wave field: obstruction outlines (the field shader
 * fills them in), the selected shape's handles, the screen line, and the
 * lens when it is on (its glass, its stops and its focus, which take no
 * pointer input). It turns
 * pointer and keyboard input into edits and reports them through callbacks;
 * the tab owns the shapes.
 *
 * The SVG's viewBox is the visible field in tank units (x 0..ASPECT, y down
 * from +0.5 at the top), so a tank point (x, y) is drawn at (x, 0.5 − y).
 */
import { ASPECT, MIN_SIZE, hitTest, type RectShape, type Shape } from './shapes';

const NS = 'http://www.w3.org/2000/svg';
let hatchCount = 0;

export interface FieldViewCallbacks {
  /** A shape changed (dragged, resized, rotated, moved by keyboard). */
  onShape: (index: number, shape: Shape) => void;
  onSelect: (index: number) => void;
  onRemove: (index: number) => void;
  onScreen: (x: number) => void;
  /** Pointer over the field at height y (tank units), or null when it leaves. */
  onHover: (y: number | null) => void;
  /** Space on the field. */
  onTogglePlay: () => void;
  /** Size of one keyboard nudge (tank units): Shift multiplies it by 10. */
  nudge: () => number;
  describe: (shape: Shape, index: number) => string;
}

/** What the overlay draws of the lens (tank coordinates). */
export interface LensDrawing {
  outline: [number, number][];
  stops: RectShape[];
  /** The soft edges' bands (top, then bottom), where the stops fade in toward the opening's edges; empty for hard edges. */
  soft: RectShape[];
  focus: [number, number];
}

type Drag =
  | { kind: 'move'; index: number; dx: number; dy: number }
  | { kind: 'corner'; index: number; fx: number; fy: number }
  | { kind: 'rotate'; index: number }
  | { kind: 'radius'; index: number }
  | { kind: 'screen' };

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Corners of a rectangle, in tank coordinates, counter-clockwise from bottom-left (local frame). */
function corners(s: Extract<Shape, { kind: 'rect' }>): [number, number][] {
  const c = Math.cos(rad(s.angle));
  const sn = Math.sin(rad(s.angle));
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => {
    const lx = (u * s.w) / 2;
    const ly = (v * s.h) / 2;
    return [s.x + lx * c - ly * sn, s.y + lx * sn + ly * c] as [number, number];
  });
}

export class FieldView {
  readonly element: SVGSVGElement;
  private shapes: readonly Shape[] = [];
  private selected = -1;
  private screenX = 1;
  private drag: Drag | null = null;
  private readonly lensLayer = el('g', { class: 'lens-layer' });
  private lens: LensDrawing | null = null;
  /** Unique per view: the page can hold more than one field. */
  private readonly hatchId = `wave-stop-hatch-${++hatchCount}`;
  private readonly shapeLayer = el('g');
  private readonly handleLayer = el('g');
  private readonly screenGroup = el('g', { class: 'screen-line', tabindex: 0, role: 'slider' });
  private readonly screenLine = el('line', { class: 'screen-stroke' });
  private readonly screenHit = el('rect', { class: 'screen-hit' });
  private readonly screenKnob = el('circle', { class: 'screen-knob' });
  private readonly screenLabel = el('text', { class: 'screen-label' });
  private readonly hoverLine = el('line', { class: 'hover-line' });
  private unitPx = 400;
  private screenText = '';

  constructor(private readonly cb: FieldViewCallbacks) {
    const svg = el('svg', { class: 'wave-overlay', viewBox: `0 0 ${ASPECT} 1`, preserveAspectRatio: 'none' });
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('aria-label', 'Ripple tank: obstructions and the screen. Space pauses or plays the waves.');
    this.element = svg;
    this.hoverLine.setAttribute('x1', '0');
    this.hoverLine.setAttribute('x2', String(ASPECT));
    this.hoverLine.style.display = 'none';
    this.screenGroup.setAttribute('aria-label', 'Screen position');
    this.screenGroup.append(this.screenHit, this.screenLine, this.screenKnob, this.screenLabel);
    svg.append(this.lensLayer, this.shapeLayer, this.hoverLine, this.screenGroup, this.handleLayer);

    svg.addEventListener('pointerdown', (e) => this.onDown(e));
    svg.addEventListener('pointermove', (e) => this.onMove(e));
    svg.addEventListener('pointerup', (e) => this.onUp(e));
    svg.addEventListener('pointercancel', (e) => this.onUp(e));
    svg.addEventListener('pointerleave', () => {
      if (!this.drag) this.cb.onHover(null);
    });
    svg.addEventListener('keydown', (e) => this.onKey(e));
  }

  /** Size of the drawn field in CSS pixels per tank unit (for handle sizes). */
  setScale(pxPerUnit: number): void {
    if (pxPerUnit > 0 && Math.abs(pxPerUnit - this.unitPx) > 0.5) {
      this.unitPx = pxPerUnit;
      this.drawLens();
      this.render(this.shapes, this.selected, this.screenX, this.screenText);
    }
  }

  get dragging(): boolean {
    return this.drag !== null;
  }

  render(shapes: readonly Shape[], selected: number, screenX: number, screenText: string): void {
    this.shapes = shapes;
    this.selected = selected;
    this.screenX = screenX;
    this.screenText = screenText;
    const px = 1 / this.unitPx;

    // Shapes: one focusable group each, rebuilt when the count changes so focus is kept while dragging.
    if (this.shapeLayer.children.length !== shapes.length) {
      this.shapeLayer.replaceChildren(
        ...shapes.map((_, k) => {
          const g = el('g', { class: 'shape', tabindex: 0, role: 'button' });
          g.dataset.index = String(k);
          g.addEventListener('focus', () => {
            if (this.selected !== k) this.cb.onSelect(k);
          });
          return g;
        }),
      );
    }
    shapes.forEach((s, k) => {
      const g = this.shapeLayer.children[k] as SVGGElement;
      const outline = s.kind === 'circle' ? el('circle', { cx: s.x, cy: 0.5 - s.y, r: s.r }) : el('polygon', { points: corners(s).map(([x, y]) => `${x},${0.5 - y}`).join(' ') });
      outline.setAttribute('class', 'outline');
      outline.setAttribute('stroke-width', String(1.5 * px));
      g.replaceChildren(outline);
      g.classList.toggle('selected', k === selected);
      g.setAttribute('aria-label', this.cb.describe(s, k));
      g.setAttribute('aria-pressed', String(k === selected));
    });

    // Handles of the selected shape.
    const hs: SVGElement[] = [];
    const s = shapes[selected];
    const r = 6 * px;
    if (s?.kind === 'rect') {
      const cs = corners(s);
      cs.forEach(([x, y], k) => {
        const h = el('rect', { class: 'handle corner', x: x - r, y: 0.5 - y - r, width: 2 * r, height: 2 * r, 'stroke-width': 1.5 * px });
        h.dataset.corner = String(k);
        hs.push(h);
      });
      const [hx, hy] = this.rotateHandle(s, px);
      const top = [(cs[2][0] + cs[3][0]) / 2, (cs[2][1] + cs[3][1]) / 2];
      hs.push(el('line', { class: 'handle-stem', x1: top[0], y1: 0.5 - top[1], x2: hx, y2: 0.5 - hy, 'stroke-width': 1.5 * px }));
      const rot = el('circle', { class: 'handle rotate', cx: hx, cy: 0.5 - hy, r, 'stroke-width': 1.5 * px });
      rot.dataset.rotate = '1';
      hs.push(rot);
    } else if (s?.kind === 'circle') {
      const h = el('circle', { class: 'handle radius', cx: s.x + s.r, cy: 0.5 - s.y, r, 'stroke-width': 1.5 * px });
      h.dataset.radius = '1';
      hs.push(h);
    }
    this.handleLayer.replaceChildren(...hs);

    // Screen line.
    const set = (e: SVGElement, a: Record<string, number>) => {
      for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
    };
    set(this.screenLine, { x1: screenX, x2: screenX, y1: 0, y2: 1, 'stroke-width': 2 * px });
    this.screenLine.setAttribute('stroke-dasharray', `${6 * px} ${4 * px}`);
    set(this.screenHit, { x: screenX - 8 * px, y: 0, width: 16 * px, height: 1 });
    set(this.screenKnob, { cx: screenX, cy: 0.5, r: 7 * px, 'stroke-width': 1.5 * px });
    this.screenLabel.textContent = screenText;
    const right = screenX > ASPECT - 60 * px;
    set(this.screenLabel, { x: screenX + (right ? -6 : 6) * px, y: 16 * px });
    this.screenLabel.setAttribute('text-anchor', right ? 'end' : 'start');
    this.screenLabel.setAttribute('font-size', String(12 * px));
    this.screenGroup.setAttribute('aria-valuetext', screenText || 'screen');
    this.hoverLine.setAttribute('stroke-width', String(px));
  }

  /** Draw the lens, its stops and its focus, or nothing (null). */
  setLens(v: LensDrawing | null): void {
    this.lens = v;
    this.drawLens();
  }

  private drawLens(): void {
    const v = this.lens;
    if (!v) {
      this.lensLayer.replaceChildren();
      return;
    }
    const px = 1 / this.unitPx;
    const glass = el('polygon', { class: 'lens-glass', points: v.outline.map(([x, y]) => `${x},${0.5 - y}`).join(' '), 'stroke-width': 1.5 * px });
    // The stops are absorbers like the obstructions (the field shader fills them the same), so hatch them
    // to tell them apart. The hatch is sized in pixels.
    const hatch = el('pattern', { id: this.hatchId, patternUnits: 'userSpaceOnUse', width: 7 * px, height: 7 * px, patternTransform: 'rotate(45)' });
    hatch.append(el('line', { class: 'lens-stop-hatch', x1: 0, y1: 0, x2: 0, y2: 7 * px, 'stroke-width': 2 * px }));
    const defs = el('defs');
    defs.append(hatch);
    const stops = v.stops.map((s) =>
      el('rect', { class: 'lens-stop', fill: `url(#${this.hatchId})`, x: s.x - s.w / 2, y: 0.5 - (s.y + s.h / 2), width: s.w, height: s.h, 'stroke-width': 1.5 * px }),
    );
    for (const r of stops) r.setAttribute('stroke-dasharray', `${4 * px} ${3 * px}`);
    // The soft edges: a gradient from clear (inner end) to the obstructions' colour (at the stop), with no
    // hatch, so they read as a stop that fades in rather than as an obstruction.
    const soft = v.soft.map((s, k) => {
      const id = `${this.hatchId}-soft-${k}`;
      const top = s.y > 0;
      const grad = el('linearGradient', { id, x1: 0, y1: top ? 1 : 0, x2: 0, y2: top ? 0 : 1 });
      grad.append(
        el('stop', { offset: 0, class: 'lens-soft-solid', 'stop-opacity': 0 }),
        el('stop', { offset: 0.55, class: 'lens-soft-solid', 'stop-opacity': 0.35 }),
        el('stop', { offset: 1, class: 'lens-soft-solid', 'stop-opacity': 0.95 }),
      );
      defs.append(grad);
      const r = el('rect', { class: 'lens-soft', fill: `url(#${id})`, x: s.x - s.w / 2, y: 0.5 - (s.y + s.h / 2), width: s.w, height: s.h, 'stroke-width': px });
      r.setAttribute('stroke-dasharray', `${2 * px} ${3 * px}`);
      return r;
    });
    const [fx, fy] = v.focus;
    const r = 6 * px;
    const focus = el('g', { class: 'lens-focus' });
    const title = el('title');
    title.textContent = 'focus';
    // A cross at the focus, and pointers at the field's top and bottom edges, which stay visible when the
    // screen's knob sits on the cross.
    const t = 7 * px;
    focus.append(
      title,
      el('line', { x1: fx - r, y1: 0.5 - fy, x2: fx + r, y2: 0.5 - fy, 'stroke-width': 1.5 * px }),
      el('line', { x1: fx, y1: 0.5 - fy - r, x2: fx, y2: 0.5 - fy + r, 'stroke-width': 1.5 * px }),
      el('polygon', { class: 'lens-focus-tick', points: `${fx - t},0 ${fx + t},0 ${fx},${1.4 * t}` }),
      el('polygon', { class: 'lens-focus-tick', points: `${fx - t},1 ${fx + t},1 ${fx},${1 - 1.4 * t}` }),
    );
    this.lensLayer.replaceChildren(defs, glass, ...soft, ...stops, focus);
  }

  /** Show the hover marker at height y (tank units), or hide it. */
  setHover(y: number | null): void {
    if (y === null) {
      this.hoverLine.style.display = 'none';
      return;
    }
    this.hoverLine.style.display = '';
    this.hoverLine.setAttribute('y1', String(0.5 - y));
    this.hoverLine.setAttribute('y2', String(0.5 - y));
  }

  focusShape(k: number): void {
    (this.shapeLayer.children[k] as SVGGElement | undefined)?.focus();
  }

  private rotateHandle(s: Extract<Shape, { kind: 'rect' }>, px: number): [number, number] {
    const d = s.h / 2 + 22 * px;
    const a = rad(s.angle);
    return [s.x - d * Math.sin(a), s.y + d * Math.cos(a)];
  }

  /** Pointer → tank coordinates. */
  private toTank(e: PointerEvent): { x: number; y: number } {
    const r = this.element.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * ASPECT, y: 0.5 - (e.clientY - r.top) / r.height };
  }

  private onDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const p = this.toTank(e);
    const t = e.target as SVGElement;
    const k = this.selected;
    const s = this.shapes[k];
    let drag: Drag | null = null;
    if (t.dataset.corner && s?.kind === 'rect') {
      // Keep the opposite corner fixed.
      const opp = corners(s)[(Number(t.dataset.corner) + 2) % 4];
      drag = { kind: 'corner', index: k, fx: opp[0], fy: opp[1] };
    } else if (t.dataset.rotate) {
      drag = { kind: 'rotate', index: k };
    } else if (t.dataset.radius) {
      drag = { kind: 'radius', index: k };
    } else if (t.closest('.screen-line')) {
      drag = { kind: 'screen' };
    } else {
      const hit = hitTest(this.shapes, p.x, p.y, 4 / this.unitPx);
      if (hit >= 0) {
        if (hit !== this.selected) this.cb.onSelect(hit);
        drag = { kind: 'move', index: hit, dx: this.shapes[hit].x - p.x, dy: this.shapes[hit].y - p.y };
      } else {
        this.cb.onSelect(-1);
      }
    }
    if (!drag) return;
    e.preventDefault();
    this.drag = drag;
    this.element.setPointerCapture(e.pointerId);
    this.element.classList.add('dragging');
  }

  private onMove(e: PointerEvent): void {
    const p = this.toTank(e);
    this.cb.onHover(Math.max(-0.5, Math.min(0.5, p.y)));
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'screen') {
      this.cb.onScreen(p.x);
      return;
    }
    const s = this.shapes[d.index];
    if (!s) return;
    if (d.kind === 'move') {
      this.cb.onShape(d.index, { ...s, x: p.x + d.dx, y: p.y + d.dy });
    } else if (d.kind === 'radius' && s.kind === 'circle') {
      this.cb.onShape(d.index, { ...s, r: Math.max(MIN_SIZE / 2, Math.hypot(p.x - s.x, p.y - s.y)) });
    } else if (d.kind === 'rotate' && s.kind === 'rect') {
      let a = (Math.atan2(p.y - s.y, p.x - s.x) * 180) / Math.PI - 90;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      a = ((a % 360) + 360) % 360;
      this.cb.onShape(d.index, { ...s, angle: Math.round(a * 10) / 10 });
    } else if (d.kind === 'corner' && s.kind === 'rect') {
      const c = Math.cos(rad(s.angle));
      const sn = Math.sin(rad(s.angle));
      const dx = p.x - d.fx;
      const dy = p.y - d.fy;
      const w = Math.max(MIN_SIZE, Math.abs(dx * c + dy * sn));
      const h = Math.max(MIN_SIZE, Math.abs(-dx * sn + dy * c));
      const ux = Math.sign(dx * c + dy * sn) || 1;
      const uy = Math.sign(-dx * sn + dy * c) || 1;
      const lx = (ux * w) / 2;
      const ly = (uy * h) / 2;
      this.cb.onShape(d.index, { ...s, w, h, x: d.fx + lx * c - ly * sn, y: d.fy + lx * sn + ly * c });
    }
  }

  private onUp(e: PointerEvent): void {
    if (!this.drag) return;
    this.drag = null;
    this.element.classList.remove('dragging');
    if (this.element.hasPointerCapture(e.pointerId)) this.element.releasePointerCapture(e.pointerId);
  }

  private onKey(e: KeyboardEvent): void {
    const t = e.target as SVGElement;
    const step = this.cb.nudge() * (e.shiftKey ? 10 : 1);
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (t.closest('.screen-line') && e.key in arrows) {
      e.preventDefault();
      this.cb.onScreen(this.screenX + arrows[e.key][0] * step * 2.5);
      return;
    }
    const g = t.closest<SVGGElement>('.shape');
    if (g) {
      const k = Number(g.dataset.index);
      const s = this.shapes[k];
      if (e.key in arrows && s) {
        e.preventDefault();
        const [ax, ay] = arrows[e.key];
        this.cb.onShape(k, { ...s, x: s.x + ax * step, y: s.y + ay * step });
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        this.cb.onRemove(k);
        return;
      }
    }
    if (e.key === ' ' && (t === this.element || g)) {
      e.preventDefault();
      this.cb.onTogglePlay();
    }
  }
}
