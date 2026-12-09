import type { PairsSpec, Strut, TelescopeConfig } from './types';
import { APERTURE_IDS, isApertureId } from '../physics/aperture';
import { clampRotor } from '../physics/iris';

export const LIMITS = {
  maxStruts: 12,
  maxPairs: 6,
  width: { min: 0.002, max: 0.2 },
  offset: { min: -0.9, max: 0.9 },
  obstruction: { min: 0, max: 0.9 },
  splay: { min: 0, max: 120 },
  separation: { min: -0.9, max: 0.9 },
} as const;

export const DEFAULT_OBSTRUCTION = 0.33;
export const DEFAULT_STRUT_WIDTH = 0.02;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Normalise an angle in degrees to [0, 360). */
export function normalizeAngle(deg: number): number {
  // Only shift negative angles: (d % 360 + 360) % 360 would turn 43.3 into 43.30000000000001.
  const r = deg % 360;
  const a = r < 0 ? r + 360 : r;
  return a === 360 ? 0 : a + 0; // 360 guards rounding of tiny negative inputs; + 0 turns -0 into 0
}

/**
 * Expand pairs mode into individual vanes: spoke k at φ = rotation + k·360/pairs
 * carries vanes at φ ± splay/2 with offsets ±separation/2, forming a V.
 * Positive separation: the V opens away from the spoke's far end (the lines
 * cross behind the centre). Negative: the lines cross out along the spoke, a V
 * pointing at the secondary, as on Roman's bipods.
 */
export function expandPairs(spec: PairsSpec): Strut[] {
  const struts: Strut[] = [];
  const pairs = Math.max(0, Math.floor(spec.pairs));
  for (let k = 0; k < pairs; k++) {
    const phi = spec.rotation + (k * 360) / pairs;
    struts.push({ angle: normalizeAngle(phi + spec.splay / 2), offset: spec.separation / 2, width: spec.width });
    struts.push({ angle: normalizeAngle(phi - spec.splay / 2), offset: -spec.separation / 2, width: spec.width });
  }
  return struts;
}

function sanitizeStrut(s: unknown): Strut | null {
  if (typeof s !== 'object' || s === null) return null;
  const { angle, width = DEFAULT_STRUT_WIDTH, offset = 0 } = s as Partial<Record<keyof Strut, unknown>>;
  if (typeof angle !== 'number' || typeof width !== 'number' || typeof offset !== 'number') return null;
  if (!Number.isFinite(angle) || !Number.isFinite(width) || !Number.isFinite(offset)) return null;
  return {
    angle: normalizeAngle(angle),
    width: clamp(width, LIMITS.width.min, LIMITS.width.max),
    offset: clamp(offset, LIMITS.offset.min, LIMITS.offset.max),
  };
}

/**
 * Clamp every field to LIMITS, drop malformed/non-finite struts, keep at most
 * 12. An unknown or missing aperture becomes absent (a round mirror). A valid
 * iris ({model: 'iphone18', rotor}) is kept with its ring angle clamped to the
 * iris's travel, and the mirror, obstruction and struts are dropped.
 */
export function sanitizeConfig(c: Partial<TelescopeConfig>): TelescopeConfig {
  // A camera iris replaces the mirror, obstruction and struts.
  const iris = c.iris as { model?: unknown; rotor?: unknown } | undefined;
  if (iris && iris.model === 'iphone18' && typeof iris.rotor === 'number' && Number.isFinite(iris.rotor)) {
    return { iris: { model: 'iphone18', rotor: clampRotor(iris.rotor) }, obstruction: 0, struts: [] };
  }
  const obs = c.obstruction;
  const obstruction =
    typeof obs === 'number' && Number.isFinite(obs)
      ? clamp(obs, LIMITS.obstruction.min, LIMITS.obstruction.max)
      : DEFAULT_OBSTRUCTION;
  const struts = (Array.isArray(c.struts) ? c.struts : [])
    .map(sanitizeStrut)
    .filter((s): s is Strut => s !== null)
    .slice(0, LIMITS.maxStruts);
  return isApertureId(c.aperture) && c.aperture !== 'circle' ? { aperture: c.aperture, obstruction, struts } : { obstruction, struts };
}

function describe(v: unknown): string {
  return Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
}

function parseStrutEntry(v: unknown, i: number): Strut {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw new Error(`struts[${i}] must be an object like {"angle": 45, "width": 0.02}, got ${describe(v)}`);
  }
  const o = v as Record<string, unknown>;
  const num = (key: string, fallback?: number): number => {
    const x = o[key];
    if (x === undefined && fallback !== undefined) return fallback;
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      throw new Error(`struts[${i}].${key} must be a finite number, got ${JSON.stringify(x) ?? 'undefined'}`);
    }
    return x;
  };
  return { angle: num('angle'), width: num('width', DEFAULT_STRUT_WIDTH), offset: num('offset', 0) };
}

/**
 * Parse the JSON in a `struts` attribute: either Strut[] or {aperture?, obstruction?, struts}.
 * Missing width/offset default to 0.02 / 0. Values are not clamped here; pass
 * the result through sanitizeConfig. Throws a readable Error on bad input.
 */
export function parseStrutsAttribute(json: string): Partial<TelescopeConfig> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (e) {
    throw new Error(`struts attribute is not valid JSON: ${(e as Error).message}`);
  }
  let list: unknown;
  const result: Partial<TelescopeConfig> = {};
  if (Array.isArray(data)) {
    list = data;
  } else if (typeof data === 'object' && data !== null) {
    const o = data as Record<string, unknown>;
    if (!Array.isArray(o.struts)) {
      throw new Error('struts attribute object must have a "struts" array');
    }
    list = o.struts;
    if (o.obstruction !== undefined) {
      if (typeof o.obstruction !== 'number' || !Number.isFinite(o.obstruction)) {
        throw new Error('struts attribute "obstruction" must be a finite number');
      }
      result.obstruction = o.obstruction;
    }
    if (o.aperture !== undefined) {
      if (!isApertureId(o.aperture)) {
        throw new Error(`struts attribute "aperture" must be one of ${APERTURE_IDS.join(', ')}; got ${JSON.stringify(o.aperture)}`);
      }
      result.aperture = o.aperture;
    }
  } else {
    throw new Error(`struts attribute must be an array of struts or {"obstruction", "struts"}, got ${describe(data)}`);
  }
  result.struts = (list as unknown[]).map(parseStrutEntry);
  return result;
}
