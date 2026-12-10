import type { Strut, TelescopeConfig } from '../config/types';
import { apertureSampler } from './aperture';
import { irisFor } from './irisModels';
import { pointInPolygon, rasterizePolygon } from './polygonRaster';

/** Strut geometry precomputed for fast point tests. */
interface StrutGeom {
  ux: number; uy: number; // unit vector along the vane
  nx: number; ny: number; // left-hand normal
  offset: number;
  halfWidth: number;
}

function strutGeom(s: Strut): StrutGeom {
  const a = (s.angle * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  return { ux: c, uy: sn, nx: -sn, ny: c, offset: s.offset, halfWidth: s.width / 2 };
}

function inGeom(g: StrutGeom, x: number, y: number): boolean {
  return (
    g.halfWidth > 0 &&
    Math.abs(x * g.nx + y * g.ny - g.offset) <= g.halfWidth &&
    x * g.ux + y * g.uy >= 0
  );
}

/** True if (x, y) lies on strut s (ignores aperture/obstruction). */
export function pointInStrut(s: Strut, x: number, y: number): boolean {
  return inGeom(strutGeom(s), x, y);
}

/** Transmission (0..1) at a point in pupil coordinates. Exact, no anti-aliasing. */
export function pupilTransmissionAt(config: TelescopeConfig, x: number, y: number): 0 | 1 {
  if (config.iris) return pointInPolygon(x, y, irisFor(config.iris).opening(config.iris.rotor).vertices) ? 1 : 0;
  const r2 = x * x + y * y;
  const eps = config.obstruction;
  if (r2 > 1 || r2 < eps * eps) return 0;
  if (!apertureSampler(config.aperture).contains(x, y)) return 0;
  for (const s of config.struts) if (pointInStrut(s, x, y)) return 0;
  return 1;
}

/**
 * Anti-aliased n x n mask (raster convention), supersample^2 samples per pixel.
 * Each pixel value is the mean open fraction of its stratified sub-samples.
 * A sub-sample is open or blocked by the obstruction, the vanes and the
 * mirror's outline; segment gaps, which are much thinner than a sub-sample
 * (JWST's are about a quarter of a 256-pixel pupil's pixel), are box-filtered
 * across their width instead, so they dim the pixels they cross by the right
 * amount rather than being hit or missed.
 *
 * With config.iris the mask is the iris's opening instead (see physics/iris.ts).
 */
export function rasterizePupil(config: TelescopeConfig, n: number, supersample = 4): Float32Array {
  // A camera iris: its opening is one polygon, rasterised with exact
  // coverage across each of 4·supersample strips per pixel.
  if (config.iris) return rasterizePolygon(irisFor(config.iris).opening(config.iris.rotor).vertices, n, 4 * Math.max(1, Math.floor(supersample)));
  const ss = Math.max(1, Math.floor(supersample));
  const out = new Float32Array(n * n);
  const geoms = config.struts.map(strutGeom).filter((g) => g.halfWidth > 0);
  const aperture = apertureSampler(config.aperture);
  const eps2 = config.obstruction * config.obstruction;
  const pix = 2 / n; // pixel size in pupil units
  const sub = pix / ss;
  const inv = 1 / (ss * ss);
  // Half-diagonal of a pixel: pixels whose centre is further than this outside
  // the aperture (or inside the obstruction) are uniformly blocked.
  const halfDiag = (pix * Math.SQRT2) / 2;
  const outerSkip = (1 + halfDiag) ** 2;
  const innerSkip = config.obstruction > halfDiag ? (config.obstruction - halfDiag) ** 2 : -1;

  for (let iy = 0; iy < n; iy++) {
    const yc = 1 - (iy + 0.5) * pix;
    const yTop = 1 - iy * pix; // top edge of the pixel (largest y)
    for (let ix = 0; ix < n; ix++) {
      const xc = (ix + 0.5) * pix - 1;
      const rc2 = xc * xc + yc * yc;
      if (rc2 > outerSkip || rc2 < innerSkip) continue;
      const xLeft = ix * pix - 1;
      let open = 0;
      for (let sy = 0; sy < ss; sy++) {
        const y = yTop - (sy + 0.5) * sub;
        for (let sx = 0; sx < ss; sx++) {
          const x = xLeft + (sx + 0.5) * sub;
          const r2 = x * x + y * y;
          if (r2 > 1 || r2 < eps2) continue;
          let blocked = false;
          for (let k = 0; k < geoms.length; k++) {
            if (inGeom(geoms[k], x, y)) {
              blocked = true;
              break;
            }
          }
          if (!blocked) open += aperture.coverage(x, y, sub);
        }
      }
      out[iy * n + ix] = open * inv;
    }
  }
  return out;
}

/** ∫_{a}^{b} sqrt(r² - s²) ds over the part of [a, b] inside [-r, r]. */
function chordIntegral(r: number, a: number, b: number): number {
  if (r <= 0) return 0;
  const lo = Math.max(a, -r);
  const hi = Math.min(b, r);
  if (hi <= lo) return 0;
  const F = (s: number) => 0.5 * (s * Math.sqrt(Math.max(0, r * r - s * s)) + r * r * Math.asin(s / r));
  return F(hi) - F(lo);
}

/**
 * Analytic clear-aperture area in units of R² (so π for an unobstructed
 * round aperture), ignoring overlaps between struts. For other mirror shapes
 * the vanes are still measured out to radius 1, so the result is only
 * approximate there. A vane strip at perpendicular
 * distance s from the axis covers a length sqrt(1 - s²) - sqrt(ε² - s²) of
 * the annulus ε ≤ |p| ≤ 1 (measured from its foot point outward); integrate
 * that over the vane's width.
 */
export function approxOpenArea(config: TelescopeConfig): number {
  const eps = config.obstruction;
  let area = Math.PI * (1 - eps * eps);
  for (const s of config.struts) {
    if (!(s.width > 0)) continue;
    const a = s.offset - s.width / 2;
    const b = s.offset + s.width / 2;
    area -= chordIntegral(1, a, b) - chordIntegral(eps, a, b);
  }
  return Math.max(0, area);
}
