/**
 * Camera tab's second view: how the iris's kinds of edge, and so its spikes,
 * change across the f-number range. Two small charts share the f-number
 * axis. Top: the total length of each kind of edge (a spike's share of the
 * light grows with it). Bottom, for straight edges: the direction of one of
 * the kind's spikes (they turn as the blades pivot); for curved edges: how
 * wide each edge's fan is, as a share of the gap between spikes (from 100%
 * the fans fill in to a glow). A vertical line marks the current f-number;
 * hovering shows the values at any f-number, and a table holds a few stops.
 * Each kind of edge has its colour throughout the tab (CSS: --edge-long,
 * --edge-nub; a lens iris's blade edges use --edge-long).
 */
import type { EdgeKind, EdgeKindInfo, Iris, Opening } from '../physics/iris';
import { irisEdgeLength } from '../physics/iris';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Layout, in viewBox units. */
const W = 480;
const H = 440;
const X0 = 50;
const X1 = 400;
const A = { top: 52, bottom: 196 }; // edge length, mm
const B = { top: 262, bottom: 392 }; // spike direction (degrees) or fan width (%)
const AXIS_Y = B.bottom + 18;
/** The fan panel's range, % of the gap between spikes. */
const FAN_MAX = 200;

interface Sample {
  N: number;
  /** Total edge length of each kind, mm. */
  length: Map<EdgeKind, number>;
  /** Panel B's value for each kind (direction, degrees, or fan, %), or null without edges. */
  b: Map<EdgeKind, number | null>;
  spikes: number;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/**
 * Direction of one spike of a kind of edge: the length-weighted mean edge
 * direction (its edges repeat every `period` degrees), turned 90°, in [0°, period).
 */
function spikeAngle(o: Opening, kind: EdgeKind, period: number): number | null {
  let sx = 0;
  let sy = 0;
  for (const e of o.edges) {
    if (e.type !== 'straight' || e.kind !== kind) continue;
    const t = (e.dir * 2 * Math.PI) / period;
    sx += e.length * Math.cos(t);
    sy += e.length * Math.sin(t);
  }
  if (sx === 0 && sy === 0) return null;
  const dir = (Math.atan2(sy, sx) * period) / (2 * Math.PI);
  return (((dir + 90) % period) + period) % period;
}

const fmt = (v: number, d = 1) => v.toFixed(d);
/** A round step at least v: 1, 2, 2.5 or 5 × a power of ten. */
function niceStep(v: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export class IrisChart {
  readonly element: HTMLDivElement;
  private readonly svgEl: SVGSVGElement;
  private readonly legendEl: HTMLDivElement;
  private tableEl: HTMLElement | null = null;
  private readonly marker: SVGLineElement;
  private dots = new Map<EdgeKind, [SVGCircleElement, SVGCircleElement]>();
  private readonly hover: SVGLineElement;
  private readonly tooltip: HTMLDivElement;
  private iris: Iris | null = null;
  private kinds: readonly EdgeKindInfo[] = [];
  private samples: Sample[] = [];
  private nMin = 1;
  private nMax = 2;
  private aMax = 10;
  private aStep = 2;
  private bRange: [number, number] = [0, 1];
  /** Spike directions repeat every this many degrees. */
  private period = 60;
  private curved = false;

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'iris-chart';
    this.svgEl = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });
    this.svgEl.setAttribute('role', 'img');
    this.marker = svg('line', { class: 'current', y1: A.top - 6, y2: B.bottom });
    this.hover = svg('line', { class: 'hover', y1: A.top - 6, y2: B.bottom, visibility: 'hidden' });
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'chart-tooltip';
    this.tooltip.hidden = true;
    this.legendEl = document.createElement('div');
    this.legendEl.className = 'chart-legend';
    this.element.append(this.legendEl, this.svgEl, this.tooltip);
    this.svgEl.addEventListener('pointermove', (e) => this.onHover(e));
    this.svgEl.addEventListener('pointerleave', () => this.hideHover());
  }

  private sample(rotor: number): Sample {
    const iris = this.iris!;
    const o = iris.opening(rotor);
    const mm = iris.camera.stopDiameterMm / 2;
    const length = new Map<EdgeKind, number>();
    const b = new Map<EdgeKind, number | null>();
    const cover = this.curved ? iris.fanCover(o) * 100 : 0;
    for (const { kind } of this.kinds) {
      const len = irisEdgeLength(o, kind) * mm;
      length.set(kind, len);
      b.set(kind, len === 0 ? null : this.curved ? cover : spikeAngle(o, kind, this.period));
    }
    return { N: iris.fNumber(rotor), length, b, spikes: 2 * iris.spikeGroups(o).length };
  }

  /** Build the curves for `iris` (on first use: it computes the opening across the whole range). */
  private build(iris: Iris): void {
    if (iris === this.iris) return;
    this.iris = iris;
    this.kinds = iris.mech.edgeKinds;
    this.curved = iris.mech.curvedKinds.length > 0;
    const n = iris.mech.bladeCount;
    // Edge directions (mod 180°) repeat every 360°/N for an even number of
    // blades (opposite edges are parallel), every 180°/N for an odd number.
    this.period = n % 2 === 0 ? 360 / n : 180 / n;
    this.samples = iris.table().map(([r]) => this.sample(r));
    this.nMin = this.samples[0].N;
    this.nMax = this.samples[this.samples.length - 1].N;
    // About five round steps, just past the longest.
    const longest = Math.max(1e-6, ...this.samples.flatMap((s) => [...s.length.values()])) * 1.05;
    this.aStep = niceStep(longest / 5);
    this.aMax = this.aStep * Math.ceil(longest / this.aStep);
    if (this.curved) {
      this.bRange = [0, FAN_MAX];
    } else {
      // Unwrap each kind's direction along the range, then fit the axis to it.
      for (const { kind } of this.kinds) {
        let prev: number | null = null;
        for (const s of this.samples) {
          let v = s.b.get(kind) ?? null;
          if (v === null) continue;
          if (prev !== null) v += Math.round((prev - v) / this.period) * this.period;
          s.b.set(kind, v);
          prev = v;
        }
      }
      const vals = this.samples.flatMap((s) => [...s.b.values()].filter((v): v is number => v !== null));
      const lo = vals.length ? Math.min(...vals) : 0;
      const hi = vals.length ? Math.max(...vals) : 1;
      this.bRange = [Math.floor(lo / 5) * 5 - 5, Math.ceil(hi / 5) * 5 + 5];
    }

    const names = this.kinds.map((k) => k.name.toLowerCase());
    this.svgEl.setAttribute(
      'aria-label',
      `Two charts against f-number. Top: the total length of the ${names.join(' and of the ')}. Bottom: ${
        this.curved ? 'how wide each curved edge’s fan is, as a share of the gap between spikes' : `the direction of one spike from ${names.length > 1 ? 'each' : 'them'}`
      }. The table below lists the values.`,
    );
    this.legendEl.replaceChildren(
      ...this.kinds.map((k) => {
        const item = document.createElement('span');
        const sw = document.createElement('span');
        sw.className = `swatch ${k.kind}`;
        item.append(sw, document.createTextNode(k.legend));
        return item;
      }),
    );

    const [b0, b1] = this.bRange;
    const bStep = this.curved ? 50 : b1 - b0 > 60 ? 30 : 15;
    const bTicks: number[] = [];
    for (let v = Math.ceil(b0 / bStep) * bStep; v <= b1; v += bStep) bTicks.push(v);
    const aTicks: number[] = [];
    for (let v = 0; v <= this.aMax + 1e-9; v += this.aStep) aTicks.push(v);

    const g = svg('g');
    g.append(
      ...this.panel(A.top, A.bottom, aTicks, (v) => this.yA(v), (v) => `${+v.toFixed(2)}`, this.kinds.length > 1 ? 'Total length of each kind of edge (mm)' : `Total length of the ${this.kinds[0].name.toLowerCase()} (mm)`),
      ...this.panel(
        B.top,
        B.bottom,
        bTicks,
        (v) => this.yB(v),
        (v) => (this.curved ? `${v}%` : `${v}°`),
        this.curved
          ? 'Each curved edge’s fan, as a share of the gap between spikes'
          : `Direction of one spike (the others are every ${+this.period.toFixed(1)}°)`,
      ),
      ...this.xAxis(),
      ...this.countStrip(),
    );
    if (this.curved) {
      const y = this.yB(100);
      g.append(svg('line', { class: 'threshold', x1: X0, x2: X1, y1: y, y2: y }));
      const t = svg('text', { class: 'tick', x: X1 - 2, y: y - 5, 'text-anchor': 'end' });
      t.textContent = 'Fans meet: a soft glow above';
      g.append(t);
    }
    this.dots = new Map();
    for (const { kind } of this.kinds) {
      g.append(this.line(kind, (s) => (s.length.get(kind)! > 0 ? this.yA(s.length.get(kind)!) : null)));
      g.append(this.line(kind, (s) => (s.b.get(kind) == null ? null : this.yB(s.b.get(kind)!))));
      const dot = () => svg('circle', { class: `dot ${kind}`, r: 4.5 });
      this.dots.set(kind, [dot(), dot()]);
    }
    g.append(...this.directLabels(), this.hover, this.marker, ...[...this.dots.values()].flat());
    this.svgEl.replaceChildren(g);
    this.tableEl?.remove();
    this.tableEl = this.table();
    this.element.append(this.tableEl);
  }

  render(iris: Iris, rotor: number): void {
    this.build(iris);
    const s = this.sample(rotor);
    const x = this.x(s.N);
    this.marker.setAttribute('x1', String(x));
    this.marker.setAttribute('x2', String(x));
    for (const { kind } of this.kinds) {
      const [da, db] = this.dots.get(kind)!;
      const len = s.length.get(kind)!;
      const bv = this.onCurve(s, kind);
      da.setAttribute('visibility', len > 0 ? 'visible' : 'hidden');
      db.setAttribute('visibility', len > 0 && bv !== null ? 'visible' : 'hidden');
      da.setAttribute('cx', String(x));
      da.setAttribute('cy', String(this.yA(len)));
      db.setAttribute('cx', String(x));
      db.setAttribute('cy', String(this.yB(bv ?? this.bRange[0])));
    }
  }

  /**
   * Panel B's value of a fresh sample; a direction is put on the same turn
   * of the curve as the nearest built sample.
   */
  private onCurve(s: Sample, kind: EdgeKind): number | null {
    const v = s.b.get(kind) ?? null;
    if (v === null || this.curved) return v;
    const near = this.nearest(s.N).b.get(kind);
    return near == null ? v : v + Math.round((near - v) / this.period) * this.period;
  }

  private nearest(N: number): Sample {
    let best = this.samples[0];
    for (const s of this.samples) if (Math.abs(s.N - N) < Math.abs(best.N - N)) best = s;
    return best;
  }

  private x(N: number): number {
    const t = Math.log(N / this.nMin) / Math.log(this.nMax / this.nMin);
    return X0 + Math.min(1, Math.max(0, t)) * (X1 - X0);
  }
  private yA(mm: number): number {
    return A.bottom - (mm / this.aMax) * (A.bottom - A.top);
  }
  private yB(v: number): number {
    const [lo, hi] = this.bRange;
    const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    return B.bottom - t * (B.bottom - B.top);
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
    for (const N of this.iris!.camera.stops) {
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
  private line(kind: EdgeKind, y: (s: Sample) => number | null): SVGPathElement {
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

  /** Names at the right of each series' last point (only when there is more than one kind). */
  private directLabels(): SVGElement[] {
    const out: SVGElement[] = [];
    if (this.kinds.length < 2) return out;
    for (const { kind, name } of this.kinds) {
      const s = [...this.samples].reverse().find((s) => s.length.get(kind)! > 0 && s.b.get(kind) != null);
      if (!s) continue;
      for (const [yy, dy] of [
        [this.yA(s.length.get(kind)!), kind === this.kinds[0].kind ? -10 : 0],
        [this.yB(s.b.get(kind)!), 0],
      ] as const) {
        const l = svg('text', { class: 'series-label', x: this.x(s.N) + 7, y: yy + dy, 'dominant-baseline': 'central' });
        l.textContent = name;
        out.push(l);
      }
    }
    return out;
  }

  /** f-numbers for the table: the camera's stops and the geometric means between them. */
  private tableStops(): number[] {
    const stops = this.iris!.camera.stops;
    const out: number[] = [];
    stops.forEach((N, i) => {
      if (i > 0) out.push(Math.round(Math.sqrt(N * stops[i - 1]) * 10) / 10);
      out.push(N);
    });
    return out;
  }

  /** Panel B's value as text. */
  private bText(v: number | null | undefined): string {
    if (v == null) return '–';
    if (this.curved) return `${fmt(v, 0)}%`;
    return `${fmt(((v % 180) + 180) % 180, 0)}°`;
  }

  private table(): HTMLElement {
    const details = document.createElement('details');
    details.className = 'chart-table';
    const summary = document.createElement('summary');
    summary.textContent = 'Table of values';
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    const headers = ['f-number', 'Spikes'];
    for (const k of this.kinds) headers.push(k.name, this.curved ? 'Fan' : 'Spike');
    for (const h of headers) {
      const th = document.createElement('th');
      th.textContent = h;
      head.append(th);
    }
    const body = table.createTBody();
    for (const N of this.tableStops()) {
      const s = this.sample(this.iris!.rotorForF(N));
      const row = body.insertRow();
      const cells = [`f/${N}`, String(s.spikes)];
      for (const { kind } of this.kinds) {
        const len = s.length.get(kind)!;
        cells.push(len > 0 ? `${fmt(len)} mm` : '–', len > 0 ? this.bText(this.onCurve(s, kind)) : '–');
      }
      for (const c of cells) row.insertCell().textContent = c;
    }
    details.append(summary, table);
    return details;
  }

  private onHover(e: PointerEvent): void {
    if (!this.iris) return;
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
    for (const { kind, name } of this.kinds) {
      const len = best.length.get(kind)!;
      const bv = best.b.get(kind);
      const extra = len === 0 || bv == null ? '' : this.curved ? `, fan ${this.bText(bv)} of the gap` : `, spike at ${this.bText(bv)}`;
      lines.push([len > 0 ? `${fmt(len)} mm` : 'none', `${name}${extra}`]);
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
