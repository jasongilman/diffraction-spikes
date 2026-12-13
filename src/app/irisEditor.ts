/**
 * Interactive iris diagram for the camera tab: the whole mechanism of the
 * chosen iris, seen from behind the lens (as the photo is oriented; see
 * physics/iris.ts). The base plate with its round stop; the ring that turns,
 * with its pins; and the blades, each with its pins (for the iPhone, a pin on
 * the ring and a fixed pin in its curved slot; for a lens iris, a pivot fixed
 * to the plate and a drive pin in a slot of the ring). Ticks on the ring show
 * it turning, and one blade is outlined so its swing is easy to follow. The
 * opening's straight edges are drawn in their kind's colour.
 *
 * Drag anywhere on it toward the centre to close the iris, outward to open
 * it: the opening's edge follows the pointer radially. The editor only
 * reports intents; the app owns the iris and its rotor and calls render()
 * with them. Keyboard users have the f-number slider beside it.
 */
import type { Iris, Pt } from '../physics/iris';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PIN_R = 0.055;
/** Grab handles (see showHandles): radius, and how far in from the edge of a blade's visible part. */
const HANDLE_R = 0.11;
const HANDLE_IN = 0.24;

/** Whether p is inside the closed ring (even-odd). */
function inRing(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Numbers each editor's clip path, so two editors on one page don't share an id. */
let nextClipId = 1;

export interface IrisEditorCallbacks {
  /** The iris should move to `rotor`. */
  onRotor(rotor: number): void;
  /** A drag started (true) or ended (false). */
  onDrag?(dragging: boolean): void;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** SVG path data for closed rings of points; page y is up, SVG y is down. */
const pathOf = (rings: Pt[][]) =>
  rings.map((r) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(4)} ${(-y).toFixed(4)}`).join('') + 'Z').join('');

export class IrisEditor {
  readonly element: SVGSVGElement;
  private readonly plate: SVGPathElement;
  /** Keeps the blades inside the housing: their outer parts run under it. */
  private readonly clipCircle: SVGCircleElement;
  private readonly bladeLayer: SVGGElement;
  private bladePaths: SVGPathElement[] = [];
  private readonly pinLayer: SVGGElement;
  private readonly ring: SVGGElement;
  private readonly openingPath: SVGPathElement;
  private readonly edgeLayer: SVGGElement;
  private readonly label: SVGTextElement;
  private iris: Iris | null = null;
  private rotor = 0;
  private drag: { pointerId: number; r0: number; rEq0: number } | null = null;
  private readonly handleLayer: SVGGElement;
  /**
   * Draw a round grab handle on each blade, near the opening, with grip lines across the way it
   * moves; they pulse gently (CSS, .af-grab-hint) until the first drag. The whole diagram drags.
   */
  showHandles = false;

  constructor(private readonly cb: IrisEditorCallbacks) {
    const root = svg('svg', { class: 'iris-editor' });
    root.setAttribute('role', 'img');

    // Back to front: the base plate with the round stop (the light it lets
    // through), the turning ring, the blades (their slots are holes, so the
    // plate shows through), then the pins that pass through the blades.
    this.plate = svg('path', { class: 'plate', 'fill-rule': 'evenodd' });
    this.ring = svg('g', { class: 'ring' });
    this.clipCircle = svg('circle', { r: 2 });
    const clipId = `iris-housing-${nextClipId++}`;
    const clip = svg('clipPath', { id: clipId });
    clip.append(this.clipCircle);
    const defs = svg('defs');
    defs.append(clip);
    this.bladeLayer = svg('g', { class: 'blades', 'clip-path': `url(#${clipId})` });
    this.pinLayer = svg('g', { class: 'pins' });
    this.openingPath = svg('path', { class: 'opening' });
    this.edgeLayer = svg('g', { class: 'edges' });
    this.label = svg('text', { class: 'f-label' });
    this.handleLayer = svg('g', { class: 'af-handles' });
    root.append(
      defs,
      this.plate,
      svg('circle', { class: 'aperture', r: 1 }),
      this.ring,
      this.bladeLayer,
      svg('circle', { class: 'stop', r: 1 }),
      this.openingPath,
      this.edgeLayer,
      this.pinLayer,
      this.handleLayer,
      this.label,
    );
    this.element = root;

    root.addEventListener('pointerdown', (e) => this.onPointerDown(e));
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

  /** The parts that only change with the design: the view, plate, ring and blade count. */
  private build(iris: Iris): void {
    const d = iris.mech.diagram;
    const v = d.view;
    this.element.setAttribute('viewBox', `${-v} ${-v} ${2 * v} ${2 * v}`);
    const P = d.plateR;
    this.clipCircle.setAttribute('r', String(P));
    this.plate.setAttribute('d', `M${P} 0A${P} ${P} 0 1 0 ${-P} 0A${P} ${P} 0 1 0 ${P} 0ZM1 0A1 1 0 1 0 -1 0A1 1 0 1 0 1 0Z`);
    const rm = (d.ringIn + d.ringOut) / 2;
    this.ring.replaceChildren(svg('circle', { class: 'ring-band', r: rm, 'stroke-width': d.ringOut - d.ringIn }));
    for (let k = 0; k < 36; k++) {
      const a = (k * 10 * Math.PI) / 180;
      const len = k % 3 === 0 ? 0.11 : 0.06;
      const r0 = d.ringOut - 0.01;
      this.ring.append(
        svg('line', { class: 'ring-tick', x1: r0 * Math.cos(a), y1: r0 * Math.sin(a), x2: (r0 - len) * Math.cos(a), y2: (r0 - len) * Math.sin(a) }),
      );
    }
    this.bladePaths = [];
    for (let k = 0; k < iris.mech.bladeCount; k++) {
      this.bladePaths.push(svg('path', { class: k === 0 ? 'blade follow' : 'blade', 'fill-rule': 'evenodd' }));
    }
    this.bladeLayer.replaceChildren(...this.bladePaths);
    this.label.setAttribute('x', String(-v + 0.08));
    this.label.setAttribute('y', String(-v + 0.3));
  }

  render(iris: Iris, rotor: number): void {
    if (iris !== this.iris) this.build(iris);
    this.iris = iris;
    this.rotor = rotor;
    const blades = iris.blades(rotor);
    blades.forEach((b, k) => this.bladePaths[k].setAttribute('d', pathOf([b.outer, ...b.holes])));
    this.pinLayer.replaceChildren(
      ...blades.flatMap((b) =>
        b.pins.map((p) => svg('circle', { class: `pin ${p.kind}-pin`, cx: p.at[0], cy: -p.at[1], r: PIN_R })),
      ),
    );
    // SVG y is down, so a counter-clockwise turn is a negative rotation.
    this.ring.setAttribute('transform', `rotate(${-iris.mech.ringAngle(iris.clampRotor(rotor))})`);
    const opening = iris.opening(rotor);
    this.openingPath.setAttribute('d', pathOf([opening.vertices]));
    // The opening's edges that make spikes, coloured by kind.
    const kinds = new Set(iris.mech.edgeKinds.map((k) => k.kind));
    this.edgeLayer.replaceChildren(
      ...opening.edges.flatMap((e) =>
        e.type === 'straight' && kinds.has(e.kind)
          ? [svg('line', { class: `edge ${e.kind}`, x1: e.from[0], y1: -e.from[1], x2: e.to[0], y2: -e.to[1] })]
          : [],
      ),
    );
    this.placeHandles(blades, iris.mech.diagram.plateR);
    const N = iris.fNumber(rotor);
    this.label.textContent = `f/${N.toFixed(2)}`;
    this.element.setAttribute(
      'aria-label',
      `The camera's iris at f/${N.toFixed(2)}, seen from behind the lens: ${iris.mech.diagram.description}. Drag toward the centre to close it, outward to open it, or use the f-number slider.`,
    );
  }

  /**
   * One handle per blade: on the line from the centre through the blade's middle, just inside
   * the part of the blade that is on top there (blades overlap) and inside the housing.
   */
  private placeHandles(blades: { outer: Pt[]; holes: Pt[][] }[], plateR: number): void {
    if (!this.showHandles) {
      this.handleLayer.replaceChildren();
      return;
    }
    const contains = (b: { outer: Pt[]; holes: Pt[][] }, p: Pt) => inRing(p, b.outer) && !b.holes.some((h) => inRing(p, h));
    // The blade drawn on top at p (later blades are drawn over earlier ones), or -1.
    const top = (p: Pt) => {
      for (let j = blades.length - 1; j >= 0; j--) if (contains(blades[j], p)) return j;
      return -1;
    };
    const handles: SVGGElement[] = [];
    blades.forEach((b, k) => {
      const cx = b.outer.reduce((s, q) => s + q[0], 0) / b.outer.length;
      const cy = b.outer.reduce((s, q) => s + q[1], 0) / b.outer.length;
      const base = Math.atan2(cy, cx);
      for (const dθ of [0, 0.15, -0.15, 0.3, -0.3]) {
        const θ = base + dθ;
        const rMax = plateR - HANDLE_R - 0.03;
        let start = -1;
        let end = -1;
        for (let r = 0.2; r <= rMax; r += 0.01) {
          const mine = top([r * Math.cos(θ), r * Math.sin(θ)]) === k;
          if (mine && start < 0) start = r;
          if (start >= 0) {
            if (!mine) break;
            end = r;
          }
        }
        if (start < 0 || end - start < 2 * HANDLE_R) continue;
        const r = start + Math.min(HANDLE_IN, (end - start) / 2);
        // SVG y is down: the handle's local x points outward, so its grip lines (along local y) run across the drag.
        const g = svg('g', { class: 'af-handle', transform: `translate(${r * Math.cos(θ)} ${-r * Math.sin(θ)}) rotate(${(-θ * 180) / Math.PI})` });
        g.append(
          svg('circle', { r: HANDLE_R }),
          svg('line', { x1: -0.026, y1: -0.052, x2: -0.026, y2: 0.052 }),
          svg('line', { x1: 0.026, y1: -0.052, x2: 0.026, y2: 0.052 }),
        );
        handles.push(g);
        return;
      }
    });
    this.handleLayer.replaceChildren(...handles);
  }

  /** Pointer position in stop radii (page y up), or null. */
  private toLocal(e: PointerEvent): Pt | null {
    const ctm = this.element.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [p.x, -p.y];
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || !this.iris) return;
    const p = this.toLocal(e);
    if (!p) return;
    e.preventDefault();
    // The opening's equivalent radius: the radius of the round opening that
    // lets in the same light, which is N_open / N.
    const rEq0 = this.iris.camera.fullOpenF / this.iris.fNumber(this.rotor);
    this.drag = { pointerId: e.pointerId, r0: Math.hypot(p[0], p[1]), rEq0 };
    this.element.setPointerCapture(e.pointerId);
    this.element.classList.add('dragging');
    this.element.classList.remove('af-grab-hint');
    this.cb.onDrag?.(true);
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.drag || !this.iris || e.pointerId !== this.drag.pointerId) return;
    const p = this.toLocal(e);
    if (!p) return;
    // The edge follows the pointer: moving it in by d shrinks the opening's radius by d.
    const rEq = this.drag.rEq0 + Math.hypot(p[0], p[1]) - this.drag.r0;
    const N = this.iris.camera.fullOpenF / Math.max(1e-3, Math.min(1, rEq));
    const rotor = this.iris.rotorForF(N);
    if (Math.abs(rotor - this.rotor) > 1e-4) this.cb.onRotor(rotor);
  }
}
