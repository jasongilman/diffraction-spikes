/**
 * The camera tab's irises, by config: the iPhone 18 Pro's traced iris, or a
 * lens iris with N straight or curved blades. Each design is built once.
 */
import type { IrisConfig } from '../config/types';
import { Iris } from './iris';
import { IPHONE18_IRIS } from './iphone18Iris';
import { LENS_BLADES, lensIris } from './lensIris';

const irises = new Map<string, Iris>();

/** The iris a config names (its rotor is not part of it). */
export function irisFor(config: IrisConfig): Iris {
  const key = config.model === 'lens' ? `lens:${config.blades}:${config.curved}` : 'iphone18';
  let iris = irises.get(key);
  if (!iris) {
    iris = new Iris(config.model === 'lens' ? lensIris(config.blades, config.curved) : IPHONE18_IRIS);
    irises.set(key, iris);
  }
  return iris;
}

/** The iPhone 18 Pro's iris. */
export const IPHONE18 = irisFor({ model: 'iphone18', rotor: 0 });

/**
 * A valid iris config from untrusted input, with its rotor clamped to the
 * iris's travel, or null if it names no known iris.
 */
export function sanitizeIris(raw: unknown): IrisConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as { model?: unknown; rotor?: unknown; blades?: unknown; curved?: unknown };
  if (typeof c.rotor !== 'number' || !Number.isFinite(c.rotor)) return null;
  if (c.model === 'iphone18') return { model: 'iphone18', rotor: IPHONE18.clampRotor(c.rotor) };
  if (c.model === 'lens' && typeof c.blades === 'number' && Number.isFinite(c.blades)) {
    const blades = Math.min(LENS_BLADES.max, Math.max(LENS_BLADES.min, Math.round(c.blades)));
    const curved = c.curved === true;
    return { model: 'lens', blades, curved, rotor: irisFor({ model: 'lens', blades, curved, rotor: 0 }).clampRotor(c.rotor) };
  }
  return null;
}
