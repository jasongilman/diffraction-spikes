/**
 * One of the iPhone 18 Pro's iris blades, from the outline traced from
 * iFixit's microscope photo (data/iphone18Iris.ts, CC BY-NC-SA 3.0), with
 * the two straight segments of its inner edge marked.
 */
import { IPHONE18_BLADE, IPHONE18_EDGES, type Pt } from '../data/iphone18Iris';
import { svgEl } from './dom';

const path = (ring: Pt[]) => ring.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(4)} ${y.toFixed(4)}`).join('') + 'Z';

export function bladeDrawing(): SVGSVGElement {
  const b = IPHONE18_BLADE;
  const svg = svgEl('svg', {
    viewBox: '-0.3 -0.5 3.15 1.95',
    class: 'af-blade',
    role: 'img',
    'aria-label':
      'Outline of one iPhone 18 Pro iris blade. Its inner edge has a bend: a long straight segment, then a short one on a nub at the tip, meeting at about 150 degrees.',
  });
  svg.append(svgEl('path', { d: [b.outer, ...Object.values(b.holes)].map(path).join(''), class: 'af-blade-body', 'fill-rule': 'evenodd' }));
  const o = b.outer;
  const long: [Pt, Pt] = [o[IPHONE18_EDGES.long], o[IPHONE18_EDGES.long + 1]];
  const nub: [Pt, Pt] = [o[IPHONE18_EDGES.nub], o[0]];
  const seg = ([p, q]: [Pt, Pt], cls: string) => svgEl('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], class: cls });
  svg.append(seg(long, 'af-blade-edge long'), seg(nub, 'af-blade-edge nub'));
  // The bend between them.
  svg.append(svgEl('circle', { cx: o[0][0], cy: o[0][1], r: 0.035, class: 'af-blade-bend' }));
  const label = (x: number, y: number, text: string, cls: string) => {
    const t = svgEl('text', { x, y, class: `af-blade-label ${cls}` });
    t.textContent = text;
    return t;
  };
  const mid = ([p, q]: [Pt, Pt]): Pt => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const [lx, ly] = mid(long);
  const nubEnd = o[IPHONE18_EDGES.nub];
  svg.append(label(lx, ly + 0.2, 'long segment', 'long'));
  const nubLabel = label(nubEnd[0] + 0.08, nubEnd[1] + 0.1, 'short segment', 'nub');
  nubLabel.setAttribute('text-anchor', 'start');
  svg.append(nubLabel);
  return svg;
}
