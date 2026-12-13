/**
 * The screen's intensity graph and the glowing strip beside the field.
 *
 * Graph: intensity against height on the screen, relative to the
 * unobstructed wave. Beside the field ('vertical') the height runs up the
 * graph, row for row with the field and the strip; below it ('horizontal')
 * the height runs left to right. Curves: the measured intensity (solid; faded
 * while it settles), the optional shadow-only reference (dashed), and up to
 * three pinned curves.
 */

const NS = 'http://www.w3.org/2000/svg';

export interface Pin {
  label: string;
  data: Float64Array | Float32Array;
}

export interface GraphData {
  measured: Float64Array | Float32Array | null;
  settled: boolean;
  reference: Float64Array | null;
  /** With the lens: the star (the open lens's pattern) and the spike (the light the obstructions spread), or null. */
  star?: Float64Array | null;
  spike?: Float64Array | null;
  pins: Pin[];
  /** Height (tank units) of the readout's axis, or null. */
  axisY: number | null;
  hoverY: number | null;
  log: boolean;
  /** Wavelength in tank units, for the height axis in λ. */
  lambda: number;
}

export type Orientation = 'vertical' | 'horizontal';

const LOG_FLOOR = 1e-3;
/** With the star and the spike drawn, the log scale reaches a decade further down: a thin strut's spike is that faint. */
const SPLIT_LOG_FLOOR = 1e-4;

/** Value at height y (tank units) of a curve sampled at row centres. */
export function sampleAt(data: ArrayLike<number>, y: number): number {
  const n = data.length;
  const pos = (y + 0.5) * n - 0.5;
  const k = Math.max(0, Math.min(n - 1, Math.floor(pos)));
  const f = Math.max(0, Math.min(1, pos - k));
  const k1 = Math.min(n - 1, k + 1);
  return data[k] * (1 - f) + data[k1] * f;
}

const fmt = (v: number) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v >= 0.1 ? v.toFixed(2) : v.toPrecision(1));

export class WaveGraph {
  readonly element: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  orientation: Orientation = 'vertical';
  private width = 220;
  private height = 300;
  private top = 1;
  onHover: (y: number | null) => void = () => {};
  private last: GraphData | null = null;

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'wave-graph';
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'wave-graph-svg');
    this.svg.setAttribute('role', 'img');
    this.element.append(this.svg);
    this.svg.addEventListener('pointermove', (e) => this.onHover(this.heightAt(e)));
    this.svg.addEventListener('pointerleave', () => this.onHover(null));
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.width = width;
    this.height = height;
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.svg.setAttribute('width', String(width));
    this.svg.setAttribute('height', String(height));
    if (this.last) this.draw(this.last);
  }

  /** Plot area: [x0, x1] × [y0, y1] in px. */
  private area() {
    if (this.orientation === 'vertical') return { x0: 4, x1: this.width - 40, y0: 0, y1: this.height };
    return { x0: 40, x1: this.width - 6, y0: 6, y1: this.height - 24 };
  }

  private heightAt(e: PointerEvent): number | null {
    const r = this.svg.getBoundingClientRect();
    const a = this.area();
    const py = ((e.clientY - r.top) / r.height) * this.height;
    const px = ((e.clientX - r.left) / r.width) * this.width;
    const y = this.orientation === 'vertical' ? 0.5 - (py - a.y0) / (a.y1 - a.y0) : (px - a.x0) / (a.x1 - a.x0) - 0.5;
    return y >= -0.5 && y <= 0.5 ? y : null;
  }

  draw(d: GraphData): void {
    this.last = d;
    const a = this.area();
    const vertical = this.orientation === 'vertical';
    const curves = [d.measured, d.reference, d.star, d.spike, ...d.pins.map((p) => p.data)].filter((c): c is Float64Array | Float32Array => !!c);
    let peak = 0;
    for (const c of curves) for (const v of c) if (v > peak) peak = v;
    const target = Math.max(peak * 1.08, 0.05);
    // Rise at once (never clip); fall gently so a settling curve doesn't make the axis jump.
    this.top = target > this.top ? target : this.top + (target - this.top) * 0.25;
    const top = this.top;
    const floorShare = d.star && d.spike ? SPLIT_LOG_FLOOR : LOG_FLOOR;
    const bottom = floorShare * top;
    const lo = d.log ? Math.log10(bottom) : 0;
    const hi = d.log ? Math.log10(top) : top;
    const valFrac = (v: number) => (d.log ? (Math.log10(Math.max(v, bottom)) - lo) / (hi - lo) : Math.max(v, 0) / top);
    const pt = (y: number, v: number): [number, number] => {
      const f = Math.min(Math.max(valFrac(v), 0), 1);
      return vertical ? [a.x0 + f * (a.x1 - a.x0), a.y0 + (0.5 - y) * (a.y1 - a.y0)] : [a.x0 + (y + 0.5) * (a.x1 - a.x0), a.y1 - f * (a.y1 - a.y0)];
    };
    const path = (c: ArrayLike<number>) => {
      const n = c.length;
      let s = '';
      for (let k = 0; k < n; k++) {
        const [x, y] = pt((k + 0.5) / n - 0.5, c[k]);
        s += `${k ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
      }
      return s;
    };

    const parts: string[] = [];
    // Grid and ticks: intensity.
    const vticks = d.log ? [1e-4, 1e-3, 1e-2, 1e-1, 1, 10].filter((v) => v <= top && v >= bottom * 0.999) : niceTicks(top);
    for (const v of vticks) {
      const [x0, y0] = pt(-0.5, v);
      const [x1, y1] = pt(0.5, v);
      parts.push(`<line class="grid" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`);
      if (vertical) parts.push(`<text class="tick" x="${x0}" y="${a.y1 - 4}" text-anchor="middle">${fmt(v)}</text>`);
      else parts.push(`<text class="tick" x="${a.x0 - 4}" y="${y0 + 4}" text-anchor="end">${fmt(v)}</text>`);
    }
    // Ticks: height in λ from the centre line.
    const halfL = 0.5 / d.lambda;
    const stepL = niceStep(halfL / 2.5);
    for (let t = -Math.floor(halfL / stepL) * stepL; t <= halfL + 1e-9; t += stepL) {
      const y = t * d.lambda;
      const [x0, y0] = pt(y, vertical ? 0 : 0);
      if (vertical) {
        parts.push(`<line class="axis-tick" x1="${a.x1}" y1="${y0}" x2="${a.x1 + 4}" y2="${y0}"/>`);
        parts.push(`<text class="tick" x="${a.x1 + 6}" y="${y0 + 4}">${Math.round(t)}</text>`);
      } else {
        parts.push(`<line class="axis-tick" x1="${x0}" y1="${a.y1}" x2="${x0}" y2="${a.y1 + 4}"/>`);
        parts.push(`<text class="tick" x="${x0}" y="${a.y1 + 16}" text-anchor="middle">${Math.round(t)}</text>`);
      }
    }
    parts.push(
      vertical
        ? `<text class="axis-label" x="${a.x1 + 6}" y="12">λ</text>`
        : `<text class="axis-label" x="${a.x1}" y="${a.y1 + 16}" text-anchor="end">λ</text>`,
    );
    // Unobstructed level.
    {
      const [x0, y0] = pt(-0.5, 1);
      const [x1, y1] = pt(0.5, 1);
      if (valFrac(1) <= 1) parts.push(`<line class="unity" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`);
    }
    if (d.axisY !== null) {
      const [x0, y0] = pt(d.axisY, d.log ? bottom : 0);
      const [x1, y1] = pt(d.axisY, top);
      // Beside the pink spike the axis mark goes neutral, so the only pink line is the spike.
      parts.push(`<line class="axis-mark${d.star && d.spike ? ' neutral' : ''}" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`);
    }
    d.pins.forEach((p, k) => parts.push(`<path class="curve pin pin-${k + 1}" d="${path(p.data)}"/>`));
    if (d.reference) parts.push(`<path class="curve reference" d="${path(d.reference)}"/>`);
    if (d.star) parts.push(`<path class="curve star" d="${path(d.star)}"/>`);
    if (d.spike) parts.push(`<path class="curve spike" d="${path(d.spike)}"/>`);
    if (d.measured) parts.push(`<path class="curve measured${d.settled ? '' : ' settling'}" d="${path(d.measured)}"/>`);
    if (!d.measured) {
      const cx = (a.x0 + a.x1) / 2;
      const cy = (a.y0 + a.y1) / 2;
      parts.push(`<text class="waiting" x="${cx}" y="${cy}" text-anchor="middle">Waiting for the waves…</text>`);
    }
    // Name the star and the spike on the graph, beside their curves.
    if (d.star && d.spike) {
      const n = d.spike.length;
      const floor = d.log ? 3 * bottom : 0.02 * top;
      // The spike's label where it stands furthest out from the star (above the centre), the star's at its peak.
      let best = -1;
      let bestR = 0;
      for (let k = Math.floor(n / 2); k < n; k++) {
        const sp = d.spike[k];
        if (sp < floor) continue;
        const r = sp / Math.max(d.star[k], 1e-12);
        if (r > bestR) {
          bestR = r;
          best = k;
        }
      }
      const label = (cls: string, text: string, y: number, v: number, dx: number, dy: number) => {
        const [x, py] = pt(y, v);
        const tx = vertical ? Math.min(Math.max(x + dx, a.x0 + 2), a.x1 - 40) : Math.min(Math.max(x + dx, a.x0 + 2), a.x1 - 70);
        const ty = Math.min(Math.max(py + dy, a.y0 + 12), a.y1 - 4);
        parts.push(`<text class="curve-label ${cls}" x="${tx.toFixed(1)}" y="${ty.toFixed(1)}">${text}</text>`);
      };
      const c = n / 2;
      const starPeak = Math.max(d.star[Math.floor(c)], d.star[Math.ceil(c) % n]);
      if (vertical) label('star-label', 'star', 0, starPeak, -36, 26);
      else label('star-label', 'star', 0, starPeak, 8, 10);
      if (best >= 0) {
        const y = (best + 0.5) / n - 0.5;
        if (vertical) label('spike-label', 'spike', y, d.spike[best], 6, 4);
        else label('spike-label', 'spike', y, d.spike[best], -14, -8);
      }
    }
    if (d.hoverY !== null) {
      const [x0, y0] = pt(d.hoverY, d.log ? bottom : 0);
      const [x1, y1] = pt(d.hoverY, top);
      parts.push(`<line class="hover" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`);
    }
    parts.push(`<rect class="frame" x="${a.x0}" y="${a.y0}" width="${a.x1 - a.x0}" height="${a.y1 - a.y0}"/>`);
    this.svg.innerHTML = parts.join('');
    // Decades the log scale spans (for the smoke test, which reads curves back off the graph).
    this.svg.dataset.decades = String(Math.round(-Math.log10(floorShare)));
    this.svg.setAttribute('aria-label', this.describe(d));
  }

  private describe(d: GraphData): string {
    if (!d.measured) return 'Graph of the light on the screen: waiting for the waves to arrive.';
    let peak = 0;
    let at = 0;
    d.measured.forEach((v, k) => {
      if (v > peak) {
        peak = v;
        at = k;
      }
    });
    const y = ((at + 0.5) / d.measured.length - 0.5) / d.lambda;
    let text = `Graph of the light on the screen against height: brightest at ${y.toFixed(1)} λ from the centre, ${Math.round(peak * 100)}% of the unobstructed wave${d.settled ? '' : ' (still settling)'}.`;
    if (d.star && d.spike) {
      let starPeak = 0;
      for (const v of d.star) starPeak = Math.max(starPeak, v);
      const n = d.spike.length;
      // The spike's reach: its first dark fringe above the centre.
      let k = Math.floor(n / 2);
      while (k + 1 < n && d.spike[k + 1] <= d.spike[k]) k++;
      const reach = ((k + 0.5) / n - 0.5) / d.lambda;
      text += ` Also drawn: the star, the lens with nothing in the way, peaking at ${starPeak.toFixed(1)} times the unobstructed wave; and the spike, the light spread sideways by what stands in the lens’s opening, ${reach * d.lambda >= 0.49 ? 'a wide, faint plateau running past the ends of the screen' : `faint light reaching about ${reach.toFixed(1)} λ either side of the centre`}.`;
    }
    return text;
  }
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

function niceTicks(top: number): number[] {
  const s = niceStep(top / 3);
  const out: number[] = [];
  for (let v = s; v <= top + 1e-9; v += s) out.push(Math.round(v / s) * s);
  return out;
}

/**
 * Pixel level 0..1 for light at `rel` of full white at an exposure: times the
 * exposure, clipped at white (the sensor saturates). Linear below that, so
 * the sky stays dark where the light is a few thousandths of white.
 */
export function expose(rel: number, exposure: number): number {
  return Math.min(Math.max(rel * exposure, 0), 1);
}

/**
 * The strip: the screen as it would glow, brightest where the light is. One
 * pixel per row, on a gamma curve against its own peak. With an exposure (the
 * lens on), it is lit like the camera image instead: the light as a share of
 * `peak` times the exposure, clipped at white (expose).
 */
export function drawStrip(
  canvas: HTMLCanvasElement,
  data: ArrayLike<number> | null,
  settled: boolean,
  exposure?: { exposure: number; peak: number },
): void {
  const n = data?.length ?? 1;
  if (canvas.width !== 1 || canvas.height !== n) {
    canvas.width = 1;
    canvas.height = n;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(1, n);
  let peak = 0;
  if (data) for (let k = 0; k < n; k++) peak = Math.max(peak, data[k]);
  for (let k = 0; k < n; k++) {
    // Row k counts from the bottom; canvas rows from the top.
    const rel = data && peak > 0 ? Math.max(data[k], 0) / peak : 0;
    const v = exposure
      ? data && exposure.peak > 0
        ? expose(Math.max(data[k], 0) / exposure.peak, exposure.exposure)
        : 0
      : Math.pow(rel, 1 / 2.2);
    const a = settled ? 1 : 0.6;
    const o = 4 * (n - 1 - k);
    img.data[o] = Math.round(255 * v * a);
    img.data[o + 1] = Math.round(236 * v * a);
    img.data[o + 2] = Math.round(200 * v * a);
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
