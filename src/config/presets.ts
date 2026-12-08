import type { PairsSpec, Preset, PresetId, Strut } from './types';
import { expandPairs } from './parse';

const radial = (angles: number[], width: number): Strut[] =>
  angles.map((angle) => ({ angle, width, offset: 0 }));

const ROMAN_PAIRS: PairsSpec = { pairs: 3, splay: 16, separation: 0.2, rotation: 90, width: 0.025 };

export const PRESETS: Record<PresetId, Preset> = {
  hubble: {
    id: 'hubble',
    label: 'Hubble-like (4 vanes)',
    description:
      'Four thin radial vanes in a cross hold the secondary mirror, as on Hubble and many amateur ' +
      'Newtonians. Opposite vanes are parallel, so the two directions give 4 spikes.',
    approximate: false,
    config: { obstruction: 0.33, struts: radial([0, 90, 180, 270], 0.02) },
  },
  tri: {
    id: 'tri',
    label: 'Three vanes',
    description:
      'Three radial vanes 120° apart. No two are parallel, and each vane diffracts light both ways ' +
      'along its normal, so three vanes make 6 spikes.',
    approximate: false,
    config: { obstruction: 0.33, struts: radial([90, 210, 330], 0.02) },
  },
  roman: {
    id: 'roman',
    label: 'Roman-like (3 V-shaped pairs)',
    description:
      'Three spokes, each made of two vanes splayed into a V, loosely inspired by the Nancy Grace ' +
      'Roman Space Telescope. The strut angles and widths are not taken from Roman\'s published pupil ' +
      'mask, so this geometry is an approximation. Six distinct vane directions give 12 spikes.',
    approximate: true,
    config: { obstruction: 0.32, struts: expandPairs(ROMAN_PAIRS) },
    pairs: { ...ROMAN_PAIRS },
  },
  none: {
    id: 'none',
    label: 'No vanes',
    description:
      'Only the circular secondary obstruction, as in an off-axis or window-supported design. ' +
      'The image is an Airy-like pattern of rings with no spikes.',
    approximate: false,
    config: { obstruction: 0.33, struts: [] },
  },
};

/** Display order. */
export const PRESET_IDS: PresetId[] = ['hubble', 'tri', 'roman', 'none'];

export function getPreset(id: string): Preset | undefined {
  return Object.prototype.hasOwnProperty.call(PRESETS, id) ? PRESETS[id as PresetId] : undefined;
}
