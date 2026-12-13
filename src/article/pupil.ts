/**
 * A drawing of a telescope's opening as the star sees it (x right, y up): the
 * mirror's outline, the secondary mirror's shadow and the struts, one of them
 * highlighted. Not interactive itself; a figure can add its own handling
 * (strutBuild.ts turns struts by dragging), and the Telescopes tab has the editor.
 */
import type { Strut, TelescopeConfig } from '../config/types';
import { apertureOutlines } from '../physics/aperture';
import { rimPoint } from '../app/strutEditor';
import { svgEl } from './dom';

/** Struts thinner than this (units of R) are drawn this wide, so they stay visible. */
const MIN_DRAWN = 0.018;
/** Half the drawing's width, in units of R: the view box spans ±PUPIL_HALF. */
export const PUPIL_HALF = 1.12;
/** Distance from the centre (units of R) of a strut's grab handle, and the handle's radius. */
const HANDLE_AT = 0.8;
export const HANDLE_R = 0.075;

/** Where a strut's grab handle sits: on the strut, HANDLE_AT from the centre. */
export function handlePoint(s: Strut): { x: number; y: number } {
  const t = (s.angle * Math.PI) / 180;
  const d = Math.sqrt(Math.max(0, HANDLE_AT * HANDLE_AT - s.offset * s.offset));
  return { x: -s.offset * Math.sin(t) + d * Math.cos(t), y: s.offset * Math.cos(t) + d * Math.sin(t) };
}

export class PupilDrawing {
  readonly element: SVGSVGElement;
  private readonly mirror: SVGGElement;
  private readonly vanes: SVGGElement;
  private readonly hub: SVGCircleElement;
  private readonly handles: SVGGElement;
  /** Draw a round grab handle on each strut (for a figure that lets the reader turn them). */
  showHandles = false;

  constructor(label: string) {
    this.element = svgEl('svg', { viewBox: `${-PUPIL_HALF} ${-PUPIL_HALF} ${2 * PUPIL_HALF} ${2 * PUPIL_HALF}`, class: 'af-pupil', role: 'img', 'aria-label': label });
    const g = svgEl('g', { transform: 'scale(1,-1)' });
    g.append(svgEl('rect', { x: -PUPIL_HALF, y: -PUPIL_HALF, width: 2 * PUPIL_HALF, height: 2 * PUPIL_HALF, class: 'af-pupil-bg' }));
    this.mirror = svgEl('g', { class: 'af-pupil-mirror' });
    this.hub = svgEl('circle', { cx: 0, cy: 0, r: 0, class: 'af-pupil-hub' });
    this.vanes = svgEl('g', {});
    this.handles = svgEl('g', { class: 'af-handles' });
    g.append(this.mirror, this.vanes, this.hub, this.handles);
    this.element.append(g);
  }

  set label(text: string) {
    this.element.setAttribute('aria-label', text);
  }

  /** Draw `config`; strut `highlight` (if any) in the highlight colour. */
  render(config: TelescopeConfig, highlight = -1): void {
    const outlines = apertureOutlines(config.aperture);
    this.mirror.replaceChildren(
      ...(outlines.length === 0
        ? [svgEl('circle', { cx: 0, cy: 0, r: 1 })]
        : outlines.map((poly) => svgEl('polygon', { points: poly.map(([x, y]) => `${x},${y}`).join(' ') }))),
    );
    this.hub.setAttribute('r', String(config.obstruction));
    this.vanes.replaceChildren(
      ...config.struts.map((s, i) => {
        const t = (s.angle * Math.PI) / 180;
        const foot = { x: -s.offset * Math.sin(t), y: s.offset * Math.cos(t) };
        const rim = rimPoint(s);
        return svgEl('line', {
          x1: foot.x,
          y1: foot.y,
          x2: rim.x,
          y2: rim.y,
          'stroke-width': Math.max(s.width, MIN_DRAWN),
          class: i === highlight ? 'af-vane af-vane-new' : 'af-vane',
          'data-angle': s.angle,
        });
      }),
    );
    this.handles.replaceChildren(
      ...(this.showHandles
        ? config.struts.map((s, i) => {
            const p = handlePoint(s);
            const h = svgEl('g', { class: i === highlight ? 'af-handle af-handle-new' : 'af-handle', transform: `translate(${p.x} ${p.y}) rotate(${s.angle})` });
            // A knob with two grip lines across the strut.
            h.append(
              svgEl('circle', { r: HANDLE_R }),
              svgEl('line', { x1: -0.018, y1: -0.035, x2: -0.018, y2: 0.035 }),
              svgEl('line', { x1: 0.018, y1: -0.035, x2: 0.018, y2: 0.035 }),
            );
            return h;
          })
        : []),
    );
  }
}
