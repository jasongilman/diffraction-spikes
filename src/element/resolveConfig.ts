/**
 * DOM-free mapping from <spike-telescope> attributes to a TelescopeConfig
 * (and the other element options). Kept separate from the element so it can
 * be unit-tested in Node.
 *
 * Geometry precedence (highest first):
 *   1. `struts`  JSON (Strut[] or {obstruction?, struts})
 *   2. pairs attributes (`pairs`, `splay`, `pair-separation`, `pair-rotation`)
 *   3. `preset` (default "hubble")
 * Modifiers applied on top of whichever source won:
 *   - `obstruction` overrides the obstruction from any source.
 *   - `strut-width` sets the vane width for presets and pairs mode (a `struts`
 *     JSON specifies its own widths, so it is not overridden there).
 * Invalid values are reported in `errors` and the next source is used.
 */
import type {
  PairsSpec,
  PresetId,
  StretchMode,
  Strut,
  TelescopeConfig,
  ThemeMode,
  ViewsMode,
} from '../config/types';
import { LIMITS, expandPairs, parseStrutsAttribute, sanitizeConfig } from '../config/parse';
import { PRESETS, getPreset } from '../config/presets';

/** Attribute lookup, e.g. `(n) => el.getAttribute(n)`. Returns null when absent. */
export type AttributeGetter = (name: string) => string | null;

export type GeometryMode = 'struts' | 'pairs';
export type ThemeSetting = 'auto' | ThemeMode;

/** Attributes that affect the telescope geometry. */
export const GEOMETRY_ATTRIBUTES = [
  'preset',
  'struts',
  'obstruction',
  'pairs',
  'splay',
  'pair-separation',
  'pair-rotation',
  'strut-width',
] as const;

const PAIR_ATTRIBUTES = ['pairs', 'splay', 'pair-separation', 'pair-rotation'] as const;

/** Pairs spec used when pairs attributes are given without a pairs-mode preset. */
export const DEFAULT_PAIRS: PairsSpec = { pairs: 3, splay: 16, separation: 0.2, rotation: 90, width: 0.025 };

/**
 * Maximum photon rate (photons per second) the exposure ramps up to. Each
 * exposure starts with a short burst and grows geometrically (×10 per second)
 * until it reaches this rate; the element also caps the per-frame work.
 */
export const DEFAULT_PHOTON_RATE = 4_000_000;
export const PHOTON_RATE_LIMITS = { min: 100, max: 20_000_000 } as const;

export interface ResolvedGeometry {
  config: TelescopeConfig;
  /** Which attribute source won. */
  source: 'struts' | 'pairs' | 'preset';
  /** Preset the geometry came from, or null when it was customised by attributes. */
  presetId: PresetId | null;
  mode: GeometryMode;
  /** Pairs spec (always present so the controls have sensible values to show). */
  pairs: PairsSpec;
  /** True when the shown geometry is an approximation (e.g. the Roman preset). */
  approximate: boolean;
  /** Human-readable problems with attribute values (ignored values). */
  errors: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Parse a finite number; null for absent/blank, NaN for unparsable. */
function num(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const v = Number(raw.trim());
  return Number.isFinite(v) ? v : NaN;
}

function numberAttr(get: AttributeGetter, name: string, errors: string[]): number | null {
  const v = num(get(name));
  if (v !== null && Number.isNaN(v)) {
    errors.push(`${name}="${get(name)}" is not a number; ignored`);
    return null;
  }
  return v;
}

export function resolveGeometry(get: AttributeGetter): ResolvedGeometry {
  const errors: string[] = [];

  const presetRaw = get('preset');
  let preset = PRESETS.hubble;
  if (presetRaw !== null && presetRaw.trim() !== '') {
    const p = getPreset(presetRaw.trim().toLowerCase());
    if (p) preset = p;
    else errors.push(`preset="${presetRaw}" is unknown; using "hubble"`);
  }

  const obstructionAttr = numberAttr(get, 'obstruction', errors);
  const widthAttr = numberAttr(get, 'strut-width', errors);
  const width =
    widthAttr === null ? null : clamp(widthAttr, LIMITS.width.min, LIMITS.width.max);

  // Pairs spec shown in the controls: the preset's if it has one, else defaults,
  // then any pairs attributes on top.
  const pairs: PairsSpec = { ...(preset.pairs ?? DEFAULT_PAIRS) };
  if (width !== null) pairs.width = width;
  const pairsCount = numberAttr(get, 'pairs', errors);
  const splay = numberAttr(get, 'splay', errors);
  const separation = numberAttr(get, 'pair-separation', errors);
  const rotation = numberAttr(get, 'pair-rotation', errors);
  if (pairsCount !== null) pairs.pairs = clamp(Math.round(pairsCount), 1, LIMITS.maxPairs);
  if (splay !== null) pairs.splay = clamp(splay, LIMITS.splay.min, LIMITS.splay.max);
  if (separation !== null) pairs.separation = clamp(separation, LIMITS.separation.min, LIMITS.separation.max);
  if (rotation !== null) pairs.rotation = rotation;

  const withObstruction = (c: Partial<TelescopeConfig>): TelescopeConfig =>
    sanitizeConfig(obstructionAttr === null ? c : { ...c, obstruction: obstructionAttr });

  // 1. struts JSON
  const strutsRaw = get('struts');
  if (strutsRaw !== null && strutsRaw.trim() !== '') {
    try {
      const parsed = parseStrutsAttribute(strutsRaw);
      const config = withObstruction({ obstruction: preset.config.obstruction, ...parsed });
      return { config, source: 'struts', presetId: null, mode: 'struts', pairs, approximate: false, errors };
    } catch (e) {
      errors.push((e as Error).message);
    }
  }

  // 2. pairs attributes
  if (PAIR_ATTRIBUTES.some((n) => num(get(n)) !== null && !Number.isNaN(num(get(n))))) {
    const config = withObstruction({ obstruction: preset.config.obstruction, struts: expandPairs(pairs) });
    return { config, source: 'pairs', presetId: null, mode: 'pairs', pairs, approximate: false, errors };
  }

  // 3. preset
  const struts: Strut[] = preset.pairs
    ? expandPairs(pairs)
    : preset.config.struts.map((s) => (width === null ? { ...s } : { ...s, width }));
  const config = withObstruction({ obstruction: preset.config.obstruction, struts });
  const customised = obstructionAttr !== null || width !== null;
  return {
    config,
    source: 'preset',
    presetId: customised ? null : preset.id,
    mode: preset.pairs ? 'pairs' : 'struts',
    pairs,
    approximate: preset.approximate,
    errors,
  };
}

/** Boolean attribute that defaults to true; only "false" / "0" / "off" / "no" turn it off. */
export function parseBoolAttr(raw: string | null, fallback = true): boolean {
  if (raw === null) return fallback;
  const v = raw.trim().toLowerCase();
  if (v === 'false' || v === '0' || v === 'off' || v === 'no') return false;
  return true; // presence (including "") means true
}

export function parseViews(raw: string | null): ViewsMode {
  const v = raw?.trim().toLowerCase();
  return v === '3d' || v === 'sensor' ? v : 'both';
}

export function parseStretch(raw: string | null): StretchMode {
  return raw?.trim().toLowerCase() === 'log' ? 'log' : 'asinh';
}

export function parseTheme(raw: string | null): ThemeSetting {
  const v = raw?.trim().toLowerCase();
  return v === 'light' || v === 'dark' ? v : 'auto';
}

export function parsePhotonRate(raw: string | null): number {
  const v = num(raw);
  if (v === null || Number.isNaN(v)) return DEFAULT_PHOTON_RATE;
  return clamp(v, PHOTON_RATE_LIMITS.min, PHOTON_RATE_LIMITS.max);
}
