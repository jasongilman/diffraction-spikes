/**
 * The inside of a grab handle: a knob with a double-headed arrow showing the
 * way it moves, drawn in the page's control colour (styles.css, .af-handle)
 * so it reads as something to drag rather than part of the hardware.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** A knob of radius r at the origin, its arrow along the local `axis`. */
export function grabHandleParts(r: number, axis: 'x' | 'y'): SVGElement[] {
  const L = 0.56 * r;
  const h = 0.26 * r;
  const pt = (a: number, b: number) => (axis === 'x' ? `${a},${b}` : `${b},${a}`);
  return [
    el('circle', { r }),
    el('polyline', { points: [pt(-L, 0), pt(L, 0)].join(' '), 'stroke-width': 0.15 * r }),
    el('polyline', { points: [pt(L - h, -h), pt(L, 0), pt(L - h, h)].join(' '), 'stroke-width': 0.15 * r }),
    el('polyline', { points: [pt(-L + h, -h), pt(-L, 0), pt(-L + h, h)].join(' '), 'stroke-width': 0.15 * r }),
  ];
}
