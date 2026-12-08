import type { Preset, PresetId, Strut } from './types';

const radial = (angles: number[], width: number): Strut[] =>
  angles.map((angle) => ({ angle, width, offset: 0 }));

/**
 * Roman (Nancy Grace Roman Space Telescope) spider, measured from the Phase C
 * entrance-pupil ray-trace (A.J. Riggs, JPL, 2020-05-13, via IPAC's Roman
 * coronagraph pupil masks page) and checked against STPSF's WFI pupil for
 * detector WFI01: strut directions agree within about 1°.
 *
 * Three bipod pairs, each a V in projection with its point behind the
 * secondary. Spikes depend only on the tubes' directions, so those are set
 * directly. Each pair's bisector and splay:
 *   tubes 2+3: axis  90.0° (12:00), splay 93.4°
 *   tubes 4+5: axis 209.5° ( 8:01), splay 96.1°
 *   tubes 6+1: axis 330.5° ( 3:59), splay 96.1°
 * The pairs sit almost exactly 120° apart; the asymmetry is the top pair's
 * narrower splay, which gives spike gaps of 24.7°, 34.2°, 25.0°, 34.2°, 24.7°
 * and 37.2° (loose pairs).
 *
 * Each tube's line misses the optical axis by 0.17–0.20 R (offset, not
 * radial: that is why Roman has 12 spikes rather than 6). The preset uses
 * 0.18 R for all six, which puts each pair's crossing point on its bisector;
 * offsets move where the lines cross but not the spike angles. Obscuration
 * diameter 0.3 D and strut width 0.032 D are from Krist et al. 2023 (JATIS
 * 9(4), 045002); in units of R that is 0.30 and 0.064.
 */
const ROMAN_OFFSET = 0.18;
const ROMAN_WIDTH = 0.064;
/** [counter-clockwise tube, clockwise tube] of each pair, degrees. */
const ROMAN_PAIRS: [number, number][] = [
  [136.7, 43.3],
  [257.5, 161.4],
  [18.6, 282.5],
];

function romanStruts(): Strut[] {
  // The tube splayed counter-clockwise of its pair's axis lies on the clockwise
  // side of the optical axis (negative offset) and vice versa, so each pair's
  // lines cross out along the axis, behind the secondary.
  return ROMAN_PAIRS.flatMap(([ccw, cw]) => [
    { angle: ccw, width: ROMAN_WIDTH, offset: -ROMAN_OFFSET },
    { angle: cw, width: ROMAN_WIDTH, offset: ROMAN_OFFSET },
  ]);
}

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
    label: 'Roman (3 bipod pairs)',
    description:
      'Six tubes in three V-shaped bipod pairs hold the secondary of the Nancy Grace Roman Space ' +
      'Telescope. The tubes are offset from the centre rather than radial, so their six directions ' +
      'give 12 spikes, in loose pairs. Strut geometry measured from the Roman Phase C pupil ' +
      '(Riggs/JPL 2020, via IPAC) and checked against the STPSF WFI pupil; widths per Krist et al. ' +
      '2023. Angles are good to about 1°; the published pupils do not say whether they are seen ' +
      'from the front or the back.',
    approximate: true,
    config: { obstruction: 0.3, struts: romanStruts() },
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
