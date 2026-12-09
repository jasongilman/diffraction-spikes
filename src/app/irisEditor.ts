/**
 * Interactive iris diagram for the camera tab: the whole mechanism of the
 * iPhone 18 Pro's iris, seen from behind the lens (as the photo is oriented;
 * see physics/iris.ts). The base plate with its round stop and six fixed
 * pins; the ring that turns, carrying six pins; and the six blades, each
 * pivoting on a ring pin while its big curved slot slides along a fixed pin.
 * Ticks on the ring show it turning (only 7° from f/1.48 to f/4), and one
 * blade is outlined so its swing is easy to follow.
 *
 * Drag anywhere on it toward the centre to close the iris, outward to open
 * it: the opening's edge follows the pointer radially. The editor only
 * reports intents; the app owns the ring angle and calls render() with it.
 * Keyboard users have the f-number slider beside it.
 */
import { IRIS_CAMERA, IRIS_LIMITS, irisBlades, irisFNumber, irisOpening, irisRotorForF, type Pt } from '../physics/iris';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Half-width of the view, in stop radii: the whole blades reach 2.27 from the axis. */
const VIEW = 2.45;
/** The base plate and the turning ring (stop radii); the ring pins sit at 2.06. */
const PLATE_R = 2.4;
const RING_IN = 1.93;
const RING_OUT = 2.2;
const PIN_R = 0.055;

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
  private readonly ring: SVGGElement;
  private readonly openingPath: SVGPathElement;
  private readonly edgeLayer: SVGGElement;
  private readonly label: SVGTextElement;
  private rotor: number = IRIS_LIMITS.rotorOpen;
  private drag: { pointerId: number; r0: number; rEq0: number } | null = null;

  constructor(private readonly cb: IrisEditorCallbacks) {
    const v = VIEW;
    const root = svg('svg', { viewBox: `${-v} ${-v} ${2 * v} ${2 * v}`, class: 'iris-editor' });
    root.setAttribute('role', 'img');

    // Back to front: the base plate with the round stop (the light it lets
    // through), the turning ring, the blades (their slots are holes, so the
    // plate shows through), then the pins that pass through the blades.
    const plate = svg('path', {
      class: 'plate',
      'fill-rule': 'evenodd',
      d: `M${PLATE_R} 0A${PLATE_R} ${PLATE_R} 0 1 0 ${-PLATE_R} 0A${PLATE_R} ${PLATE_R} 0 1 0 ${PLATE_R} 0ZM1 0A1 1 0 1 0 -1 0A1 1 0 1 0 1 0Z`,
    });
    this.ring = svg('g', { class: 'ring' });
    const rm = (RING_IN + RING_OUT) / 2;
    this.ring.append(svg('circle', { class: 'ring-band', r: rm, 'stroke-width': RING_OUT - RING_IN }));
    for (let k = 0; k < 36; k++) {
      const a = (k * 10 * Math.PI) / 180;
      const len = k % 3 === 0 ? 0.11 : 0.06;
      this.ring.append(
        svg('line', {
          class: 'ring-tick',
          x1: (RING_OUT - 0.01) * Math.cos(a),
          y1: (RING_OUT - 0.01) * Math.sin(a),
          x2: (RING_OUT - 0.01 - len) * Math.cos(a),
          y2: (RING_OUT - 0.01 - len) * Math.sin(a),
        }),
      );
    }
    this.bladeLayer = svg('g', { class: 'blades' });
    for (let k = 0; k < 6; k++) {
      const p = svg('path', { class: k === 0 ? 'blade follow' : 'blade', 'fill-rule': 'evenodd' });
      this.bladePaths.push(p);
      this.bladeLayer.append(p);
    }
    this.pinLayer = svg('g', { class: 'pins' });
    this.openingPath = svg('path', { class: 'opening' });
    this.edgeLayer = svg('g', { class: 'edges' });
    this.label = svg('text', { class: 'f-label', x: -v + 0.08, y: -v + 0.3 });
    root.append(
      plate,
      svg('circle', { class: 'aperture', r: 1 }),
      this.ring,
      this.bladeLayer,
      svg('circle', { class: 'stop', r: 1 }),
      this.openingPath,
      this.edgeLayer,
      this.pinLayer,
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

  render(rotor: number): void {
    this.rotor = rotor;
    const blades = irisBlades(rotor);
    blades.forEach((b, k) => this.bladePaths[k].setAttribute('d', pathOf([b.outer, ...b.holes])));
    this.pinLayer.replaceChildren(
      ...blades.flatMap((b) => [
        svg('circle', { class: 'pin ring-pin', cx: b.pose.pivot[0], cy: -b.pose.pivot[1], r: PIN_R }),
        svg('circle', { class: 'pin fixed-pin', cx: b.pose.fixedPin[0], cy: -b.pose.fixedPin[1], r: PIN_R }),
      ]),
    );
    // The ring turns with its pins: its angle is ring pin 0's polar angle (page coordinates, SVG y down).
    const [px, py] = blades[0].pose.pivot;
    this.ring.setAttribute('transform', `rotate(${(-Math.atan2(py, px) * 180) / Math.PI})`);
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
      `The camera's iris at f/${N.toFixed(2)}, seen from behind the lens: a ring turns its six pins, and each blade swings on one of them while a curved slot in it slides on a fixed pin, closing the round opening. Drag toward the centre to close it, outward to open it, or use the f-number slider.`,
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
