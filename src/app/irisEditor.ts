/**
 * Interactive iris diagram for the camera tab: the six blades of the iPhone 18
 * Pro's iris over the round stop, seen from behind the lens (as the photo is
 * oriented; see physics/iris.ts). Drag anywhere on it toward the centre to
 * close the iris, outward to open it: the opening's edge follows the pointer
 * radially. The editor only reports intents; the app owns the ring angle and
 * calls render() with it. Keyboard users have the f-number slider beside it.
 */
import { IRIS_CAMERA, IRIS_LIMITS, irisBlades, irisFNumber, irisOpening, irisRotorForF, type Pt } from '../physics/iris';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Half-width of the view, in stop radii: the stop and the blades swinging in from outside it. */
const VIEW = 1.32;

export interface IrisEditorCallbacks {
  /** The iris should move to ring angle `rotor`. */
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
  private readonly bladeLayer: SVGGElement;
  private readonly bladePaths: SVGPathElement[] = [];
  private readonly pinLayer: SVGGElement;
  private readonly openingPath: SVGPathElement;
  private readonly edgeLayer: SVGGElement;
  private readonly label: SVGTextElement;
  private rotor: number = IRIS_LIMITS.rotorOpen;
  private drag: { pointerId: number; r0: number; rEq0: number } | null = null;

  constructor(private readonly cb: IrisEditorCallbacks) {
    const v = VIEW;
    const root = svg('svg', { viewBox: `${-v} ${-v} ${2 * v} ${2 * v}`, class: 'iris-editor' });
    root.setAttribute('role', 'img');
    const defs = svg('defs');
    const clip = svg('clipPath', { id: 'iris-view-clip' });
    clip.append(svg('circle', { r: v - 0.02 }));
    defs.append(clip);

    const content = svg('g', { 'clip-path': 'url(#iris-view-clip)' });
    // The plate around the stop, then the light the stop lets through.
    content.append(svg('circle', { class: 'plate', r: v }), svg('circle', { class: 'aperture', r: 1 }));
    this.bladeLayer = svg('g', { class: 'blades' });
    for (let k = 0; k < 6; k++) {
      const p = svg('path', { class: 'blade', 'fill-rule': 'evenodd' });
      this.bladePaths.push(p);
      this.bladeLayer.append(p);
    }
    this.pinLayer = svg('g', { class: 'pins' });
    this.openingPath = svg('path', { class: 'opening' });
    this.edgeLayer = svg('g', { class: 'edges' });
    content.append(this.bladeLayer, this.pinLayer, svg('circle', { class: 'stop', r: 1 }), this.openingPath, this.edgeLayer);
    this.label = svg('text', { class: 'f-label', x: 0, y: v - 0.1, 'text-anchor': 'middle' });
    root.append(defs, content, svg('circle', { class: 'rim', r: v - 0.02 }), this.label);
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

  render(rotor: number): void {
    this.rotor = rotor;
    const blades = irisBlades(rotor);
    blades.forEach((b, k) => this.bladePaths[k].setAttribute('d', pathOf([b.outer, ...b.holes])));
    this.pinLayer.replaceChildren(
      ...blades.flatMap((b) => [
        svg('circle', { class: 'pin ring-pin', cx: b.pose.pivot[0], cy: -b.pose.pivot[1], r: 0.045 }),
        svg('circle', { class: 'pin fixed-pin', cx: b.pose.fixedPin[0], cy: -b.pose.fixedPin[1], r: 0.045 }),
      ]),
    );
    const opening = irisOpening(rotor);
    this.openingPath.setAttribute('d', pathOf([opening.vertices]));
    // The opening's straight edges, coloured by kind (long blue, nub orange).
    this.edgeLayer.replaceChildren(
      ...opening.edges.flatMap((e) =>
        e.type === 'straight' && (e.kind === 'long' || e.kind === 'nub')
          ? [
              svg('line', {
                class: `edge ${e.kind}`,
                x1: e.from[0],
                y1: -e.from[1],
                x2: e.to[0],
                y2: -e.to[1],
              }),
            ]
          : [],
      ),
    );
    const N = irisFNumber(rotor);
    this.label.textContent = `f/${N.toFixed(2)}`;
    this.element.setAttribute(
      'aria-label',
      `The camera's iris at f/${N.toFixed(2)}, seen from behind the lens: six blades over a round opening. Drag toward the centre to close it, outward to open it, or use the f-number slider.`,
    );
  }

  /** Pointer position in stop radii (page y up), or null. */
  private toLocal(e: PointerEvent): Pt | null {
    const ctm = this.element.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [p.x, -p.y];
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const p = this.toLocal(e);
    if (!p) return;
    e.preventDefault();
    // The opening's equivalent radius: the radius of the round opening that
    // lets in the same light, which is 1.48 / N.
    const rEq0 = IRIS_CAMERA.fullOpenF / irisFNumber(this.rotor);
    this.drag = { pointerId: e.pointerId, r0: Math.hypot(p[0], p[1]), rEq0 };
    this.element.setPointerCapture(e.pointerId);
    this.element.classList.add('dragging');
    this.cb.onDrag?.(true);
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return;
    const p = this.toLocal(e);
    if (!p) return;
    // The edge follows the pointer: moving it in by d shrinks the opening's radius by d.
    const rEq = this.drag.rEq0 + Math.hypot(p[0], p[1]) - this.drag.r0;
    const N = IRIS_CAMERA.fullOpenF / Math.max(1e-3, Math.min(1, rEq));
    const rotor = irisRotorForF(N);
    if (Math.abs(rotor - this.rotor) > 1e-4) this.cb.onRotor(rotor);
  }
}
