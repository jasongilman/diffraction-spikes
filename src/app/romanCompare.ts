/**
 * Compares the struts of NASA's Roman model (src/data/romanModel.ts) with the
 * Telescopes tab's Roman preset: each preset strut is paired with the model
 * strut nearest in direction.
 */
import type { Strut } from '../config/types';

export interface StrutComparison {
  presetAngle: number;
  modelAngle: number;
  /** Model minus preset, degrees, in (−180, 180]. */
  angleDiff: number;
  presetOffset: number;
  modelOffset: number;
}

const wrap180 = (deg: number) => {
  const d = (((deg + 180) % 360) + 360) % 360 - 180;
  return d === -180 ? 180 : d;
};

export function compareStruts(preset: readonly Strut[], model: readonly { angle: number; offset: number }[]): StrutComparison[] {
  const unused = [...model];
  return [...preset]
    .sort((a, b) => a.angle - b.angle)
    .map((p) => {
      let best = 0;
      for (let i = 1; i < unused.length; i++) {
        if (Math.abs(wrap180(unused[i].angle - p.angle)) < Math.abs(wrap180(unused[best].angle - p.angle))) best = i;
      }
      const m = unused.splice(best, 1)[0];
      if (!m) throw new Error('more preset struts than model struts');
      return {
        presetAngle: p.angle,
        modelAngle: m.angle,
        angleDiff: wrap180(m.angle - p.angle),
        presetOffset: p.offset,
        modelOffset: m.offset,
      };
    });
}
