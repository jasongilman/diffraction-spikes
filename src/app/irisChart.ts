/**
 * Camera tab's second view: how the iris's two kinds of straight edge, and so
 * its two sets of spikes, change across the f-number range. Two small charts
 * share the f-number axis: the total length of each kind of edge (a spike's
 * share of the light grows with it) and the direction of one of its spikes
 * (they turn as the blades pivot). A vertical line marks the current
 * f-number; hovering shows the values at any f-number, and a table holds the
 * Camera app's stops. Long edges are blue and nub edges orange throughout
 * the tab (CSS: --edge-long, --edge-nub).
 */
import { IRIS_CAMERA, irisEdgeLength, irisFNumber, irisOpening, irisRotorForF, irisSpikeGroups, irisTable, type Opening } from '../physics/iris';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MM_PER_RADIUS = IRIS_CAMERA.stopDiameterMm / 2;

/** Layout, in viewBox units. */
const W = 480;
const H = 440;
const X0 = 50;
const X1 = 400;
const A = { top: 52, bottom: 196, max: 10 }; // edge length, mm
const B = { top: 262, bottom: 392, min: 95, max: 155 }; // spike direction, degrees
const AXIS_Y = B.bottom + 18;

type Kind = 'long' | 'nub';
const KINDS: Kind[] = ['long', 'nub'];
const NAMES: Record<Kind, string> = { long: 'Long edges', nub: 'Nub edges' };

interface Sample {
  N: number;
  /** Total edge length of each kind, mm. */
  length: Record<Kind, number>;
  /** Direction of the kind's spike in [95°, 155°), or null without edges. */
  angle: Record<Kind, number | null>;
  spikes: number;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/**
 * Direction of one spike of a kind of edge: the length-weighted mean edge
 * direction (its edges repeat every 60°), turned 90°, in [95°, 155°).
 */
function spikeAngle(o: Opening, kind: Kind): number | null {
  let sx = 0;
  let sy = 0;
  for (const e of o.edges) {
    if (e.type !== 'straight' || e.kind !== kind) continue;
    const t = (e.dir * 6 * Math.PI) / 180;
    sx += e.length * Math.cos(t);
    sy += e.length * Math.sin(t);
  }
  if (sx === 0 && sy === 0) return null;
  const dir = (Math.atan2(sy, sx) * 180) / Math.PI / 6;
  const a = dir + 90;
  return ((((a - B.min) % 60) + 60) % 60) + B.min;
}

function sample(rotor: number): Sample {
  const o = irisOpening(rotor);
  return {
    N: irisFNumber(rotor),
    length: { long: irisEdgeLength(o, 'long') * MM_PER_RADIUS, nub: irisEdgeLength(o, 'nub') * MM_PER_RADIUS },
    angle: { long: spikeAngle(o, 'long'), nub: spikeAngle(o, 'nub') },
    spikes: 2 * irisSpikeGroups(o).length,
  };
}

const fmt = (v: number, d = 1) => v.toFixed(d);

export class IrisChart {
  readonly element: HTMLDivElement;
  private readonly svgEl: SVGSVGElement;
  private readonly marker: SVGLineElement;
  private readonly dots: Record<Kind, [SVGCircleElement, SVGCircleElement]>;
  private readonly hover: SVGLineElement;
  private readonly tooltip: HTMLDivElement;
  private samples: Sample[] = [];
  private nMin: number = IRIS_CAMERA.fullOpenF;
  private nMax = 4;
  private built = false;

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'iris-chart';
    this.svgEl = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });
    this.svgEl.setAttribute('role', 'img');
    this.svgEl.setAttribute(
      'aria-label',
      'Two charts against f-number. Top: the total length of the long edges and of the nub edges. Bottom: the direction of one spike from each. The table below lists the values.',
    );
    this.marker = svg('line', { class: 'current', y1: A.top - 6, y2: B.bottom });
    this.hover = svg('line', { class: 'hover', y1: A.top - 6, y2: B.bottom, visibility: 'hidden' });
    const dot = (k: Kind) => svg('circle', { class: `dot ${k}`, r: 4.5 });
    this.dots = { long: [dot('long'), dot('long')], nub: [dot('nub'), dot('nub')] };
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'chart-tooltip';
    this.tooltip.hidden = true;
    this.element.append(this.legend(), this.svgEl, this.tooltip);
    this.svgEl.addEventListener('pointermove', (e) => this.onHover(e));
    this.svgEl.addEventListener('pointerleave', () => this.hideHover());
  }

  /** Build the curves (on first use: it computes the opening across the whole range). */
  private build(): void {
    if (this.built) return;
    this.built = true;
    this.samples = irisTable().map(([r]) => sample(r));
    this.nMin = this.samples[0].N;
    this.nMax = this.samples[this.samples.length - 1].N;

    const g = svg('g');
    g.append(
      ...this.panel(A.top, A.bottom, [0, 2, 4, 6, 8, 10], (v) => this.yA(v), (v) => `${v}`, 'Total length of each kind of edge (mm)'),
      ...this.panel(B.top, B.bottom, [100, 115, 130, 145], (v) => this.yB(v), (v) => `${v}°`, 'Direction of one spike (the other spikes are 60° apart)'),
      ...this.xAxis(),
      ...this.countStrip(),
    );
    for (const k of KINDS) {
      g.append(this.line(k, (s) => (s.length[k] > 0 ? this.yA(s.length[k]) : null)));
      g.append(this.line(k, (s) => (s.angle[k] === null ? null : this.yB(s.angle[k]!))));
    }
    g.append(...this.directLabels(), this.hover, this.marker, ...this.dots.long, ...this.dots.nub);
    this.svgEl.replaceChildren(g);
    this.element.append(this.table());
  }

  render(rotor: number): void {
    this.build();
    const s = sample(rotor);
    const x = this.x(s.N);
    this.marker.setAttribute('x1', String(x));
    this.marker.setAttribute('x2', String(x));
    for (const k of KINDS) {
      const [da, db] = this.dots[k];
      const show = s.length[k] > 0;
      da.setAttribute('visibility', show ? 'visible' : 'hidden');
      db.setAttribute('visibility', show && s.angle[k] !== null ? 'visible' : 'hidden');
      da.setAttribute('cx', String(x));
      da.setAttribute('cy', String(this.yA(s.length[k])));
      db.setAttribute('cx', String(x));
      db.setAttribute('cy', String(this.yB(s.angle[k] ?? B.min)));
    }
  }

  private x(N: number): number {
    const t = Math.log(N / this.nMin) / Math.log(this.nMax / this.nMin);
    return X0 + Math.min(1, Math.max(0, t)) * (X1 - X0);
  }
  private yA(mm: number): number {
    return A.bottom - (mm / A.max) * (A.bottom - A.top);
  }
  private yB(deg: number): number {
    return B.bottom - ((deg - B.min) / (B.max - B.min)) * (B.bottom - B.top);
  }

  private panel(top: number, bottom: number, ticks: number[], y: (v: number) => number, label: (v: number) => string, title: string): SVGElement[] {
    const out: SVGElement[] = [];
    const t = svg('text', { class: 'chart-title', x: X0 - 40, y: top - 22 });
    t.textContent = title;
    out.push(t);
    for (const v of ticks) {
      const yy = y(v);
      out.push(svg('line', { class: 'grid', x1: X0, x2: X1, y1: yy, y2: yy }));
      const l = svg('text', { class: 'tick', x: X0 - 6, y: yy, 'text-anchor': 'end', 'dominant-baseline': 'central' });
      l.textContent = label(v);
      out.push(l);
    }
    out.push(svg('line', { class: 'axis', x1: X0, x2: X1, y1: bottom, y2: bottom }));
    return out;
  }

  private xAxis(): SVGElement[] {
    const out: SVGElement[] = [];
    for (const N of IRIS_CAMERA.stops) {
      const x = this.x(N);
      out.push(svg('line', { class: 'grid stop', x1: x, x2: x, y1: A.top, y2: A.bottom }));
      out.push(svg('line', { class: 'grid stop', x1: x, x2: x, y1: B.top, y2: B.bottom }));
      const l = svg('text', { class: 'tick', x, y: AXIS_Y, 'text-anchor': 'middle', 'dominant-baseline': 'hanging' });
      l.textContent = `f/${N}`;
      out.push(l);
    }
    const t = svg('text', { class: 'tick', x: (X0 + X1) / 2, y: AXIS_Y + 18, 'text-anchor': 'middle', 'dominant-baseline': 'hanging' });
    t.textContent = 'f-number: the iris closes to the right (log scale)';
    out.push(t);
    return out;
  }

  /** The spike count across the range, above the top chart. */
  private countStrip(): SVGElement[] {
    const out: SVGElement[] = [];
    const y = A.top - 8;
    const runs: { from: number; to: number; spikes: number }[] = [];
    for (const s of this.samples) {
      const last = runs[runs.length - 1];
      if (last && last.spikes === s.spikes) last.to = s.N;
      else runs.push({ from: last ? last.to : s.N, to: s.N, spikes: s.spikes });
    }
    runs.forEach((r, i) => {
      const x0 = this.x(r.from);
      const x1 = this.x(r.to);
      if (i > 0) out.push(svg('line', { class: 'count-sep', x1: x0, x2: x0, y1: y - 9, y2: A.bottom }));
      if (x1 - x0 < 14) return;
      const l = svg('text', { class: 'count', x: (x0 + x1) / 2, y, 'text-anchor': 'middle' });
      l.textContent = x1 - x0 > 70 ? `${r.spikes} spikes` : String(r.spikes);
      out.push(l);
    });
    return out;
  }

  /** A series as one path, broken where it has no value. */
  private line(kind: Kind, y: (s: Sample) => number | null): SVGPathElement {
    let d = '';
    let pen = false;
    for (const s of this.samples) {
      const yy = y(s);
      if (yy === null) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${this.x(s.N).toFixed(1)} ${yy.toFixed(1)}`;
      pen = true;
    }
    return svg('path', { class: `series ${kind}`, d });
  }

  /** Names at the right of each series' last point. */
  private directLabels(): SVGElement[] {
    const out: SVGElement[] = [];
    const lastOf = (k: Kind) => [...this.samples].reverse().find((s) => s.length[k] > 0 && s.angle[k] !== null);
    for (const k of KINDS) {
      const s = lastOf(k);
      if (!s) continue;
      for (const [yy, dy] of [
        [this.yA(s.length[k]), k === 'long' ? -10 : 0],
        [this.yB(s.angle[k]!), 0],
      ] as const) {
        const l = svg('text', { class: 'series-label', x: this.x(s.N) + 7, y: yy + dy, 'dominant-baseline': 'central' });
        l.textContent = NAMES[k];
        out.push(l);
      }
    }
    return out;
  }

  private legend(): HTMLElement {
    const div = document.createElement('div');
    div.className = 'chart-legend';
    for (const k of KINDS) {
      const item = document.createElement('span');
      const sw = document.createElement('span');
      sw.className = `swatch ${k}`;
      item.append(sw, document.createTextNode(k === 'long' ? 'Long inner edges' : 'Nub edges'));
      div.append(item);
    }
    return div;
  }

  private table(): HTMLElement {
    const details = document.createElement('details');
    details.className = 'chart-table';
    const summary = document.createElement('summary');
    summary.textContent = 'Table of values';
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const h of ['f-number', 'Spikes', 'Long edges', 'Spike', 'Nub edges', 'Spike']) {
      const th = document.createElement('th');
      th.textContent = h;
      head.append(th);
    }
    const body = table.createTBody();
    for (const N of [1.48, 1.6, 1.8, 2.2, 2.8, 3.2, 4]) {
      const s = sample(irisRotorForF(N));
      const row = body.insertRow();
      const cells = [
        `f/${N}`,
        String(s.spikes),
        s.length.long > 0 ? `${fmt(s.length.long)} mm` : '–',
        s.angle.long === null ? '–' : `${fmt(s.angle.long, 0)}°`,
        s.length.nub > 0 ? `${fmt(s.length.nub)} mm` : '–',
        s.angle.nub === null ? '–' : `${fmt(s.angle.nub, 0)}°`,
      ];
      for (const c of cells) row.insertCell().textContent = c;
    }
    details.append(summary, table);
    return details;
  }

  private onHover(e: PointerEvent): void {
    if (!this.built) return;
    const ctm = this.svgEl.getScreenCTM();
    if (!ctm) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    if (p.x < X0 - 4 || p.x > X1 + 4) return this.hideHover();
    // Nearest sample in x.
    let best = this.samples[0];
    for (const s of this.samples) if (Math.abs(this.x(s.N) - p.x) < Math.abs(this.x(best.N) - p.x)) best = s;
    const x = this.x(best.N);
    this.hover.setAttribute('x1', String(x));
    this.hover.setAttribute('x2', String(x));
    this.hover.setAttribute('visibility', 'visible');
    const lines: [string, string][] = [[`f/${best.N.toFixed(2)}`, `${best.spikes} spikes`]];
    for (const k of KINDS) {
      lines.push([
        best.length[k] > 0 ? `${fmt(best.length[k])} mm` : 'none',
        best.angle[k] === null || best.length[k] === 0 ? NAMES[k] : `${NAMES[k]}, spike at ${fmt(best.angle[k]!, 0)}°`,
      ]);
    }
    this.tooltip.replaceChildren(
      ...lines.map(([v, l]) => {
        const row = document.createElement('div');
        const b = document.createElement('strong');
        b.textContent = v;
        row.append(b, document.createTextNode(` ${l}`));
        return row;
      }),
    );
    this.tooltip.hidden = false;
    // Place the tooltip beside the hairline, inside the chart.
    const box = this.element.getBoundingClientRect();
    const svgBox = this.svgEl.getBoundingClientRect();
    const px = svgBox.left - box.left + (x / W) * svgBox.width;
    const right = px > box.width / 2;
    this.tooltip.style.left = right ? '' : `${px + 10}px`;
    this.tooltip.style.right = right ? `${box.width - px + 10}px` : '';
    this.tooltip.style.top = `${svgBox.top - box.top + (A.top / H) * svgBox.height}px`;
  }

  private hideHover(): void {
    this.hover.setAttribute('visibility', 'hidden');
    this.tooltip.hidden = true;
  }
}
