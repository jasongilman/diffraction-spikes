/**
 * Anti-aliased rasterisation of a polygon onto the pupil grid (raster
 * convention of config/types.ts: n × n pixels over [-1, 1]², row 0 at the
 * top). Each pixel is cut into `subRows` horizontal strips; along each strip's
 * centre line the polygon's inside is a set of exact x intervals, so the
 * coverage is exact across x and sampled `subRows` times down y. That is
 * about 50 times cheaper than testing 16 × 16 points per pixel against the
 * polygon, and as good for edges at any angle but near-horizontal ones.
 */
export type Pt = readonly [number, number];

/** Even-odd point-in-polygon test. */
export function pointInPolygon(x: number, y: number, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** n × n open fraction (0..1) of a closed polygon (even-odd rule). */
export function rasterizePolygon(poly: readonly Pt[], n: number, subRows = 16): Float32Array {
  const out = new Float32Array(n * n);
  const m = poly.length;
  if (m < 3) return out;
  const pix = 2 / n;
  const ss = Math.max(1, Math.floor(subRows));
  const w = 1 / ss;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const [, y] of poly) {
    yMin = Math.min(yMin, y);
    yMax = Math.max(yMax, y);
  }
  const iy0 = Math.max(0, Math.floor((1 - yMax) / pix));
  const iy1 = Math.min(n - 1, Math.floor((1 - yMin) / pix));
  const xs: number[] = [];
  for (let iy = iy0; iy <= iy1; iy++) {
    const yTop = 1 - iy * pix;
    const row = iy * n;
    for (let sy = 0; sy < ss; sy++) {
      const y = yTop - (sy + 0.5) * (pix / ss);
      xs.length = 0;
      for (let i = 0, j = m - 1; i < m; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if (yi > y !== yj > y) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(-1, xs[k]);
        const b = Math.min(1, xs[k + 1]);
        if (b <= a) continue;
        const ia = Math.min(n - 1, Math.floor((a + 1) / pix));
        const ib = Math.min(n - 1, Math.floor((b + 1) / pix));
        for (let ix = ia; ix <= ib; ix++) {
          const x0 = -1 + ix * pix;
          const overlap = Math.min(b, x0 + pix) - Math.max(a, x0);
          if (overlap > 0) out[row + ix] += (overlap / pix) * w;
        }
      }
    }
  }
  for (let i = 0; i < out.length; i++) if (out[i] > 1) out[i] = 1;
  return out;
}
