import type { Preset, PresetId, Strut } from './types';

const radial = (angles: number[], width: number): Strut[] =>
  angles.map((angle) => ({ angle, width, offset: 0 }));

/**
 * Roman (Nancy Grace Roman Space Telescope) spider, measured from the Phase C
 * entrance-pupil ray-trace (A.J. Riggs, JPL, 2020-05-13, via IPAC's Roman
 * coronagraph pupil masks page) and checked against STPSF's WFI pupil for
 * detector WFI01: strut directions agree within about 1°.
 *
 * Three bipod pairs. Seen in projection each pair is a V whose point sits behind
 * the secondary: the two tube lines are about 94.5° apart and cross 0.245 R
 * (0.12 D) from the centre on the pair's spoke. Each line misses the optical
 * axis by 0.18 R, so the struts are offset, not radial, which is why Roman has
 * 12 spikes rather than 6. Spokes point at 12:00, about 7:55 and about 4:05
 * (90°, 212.5°, 327.5°): mirror-symmetric about the vertical, but about 2.5°
 * off exact three-fold symmetry, so pairs mode (evenly spaced spokes) cannot
 * reproduce it. Obscuration diameter 0.3 D and strut width 0.032 D are from
 * Krist et al. 2023 (JATIS 9(4), 045002); in units of R that is 0.30 and 0.064.
 */
const ROMAN_SPOKES = [90, 212.5, 327.5];
const ROMAN_HALF_SPLAY = 47.25;
const ROMAN_OFFSET = 0.18;
const ROMAN_WIDTH = 0.064;

function romanStruts(): Strut[] {
  const struts: Strut[] = [];
  for (const phi of ROMAN_SPOKES) {
    // The vane splayed counter-clockwise of the spoke lies on the clockwise side
    // of the axis (negative offset) and vice versa, so the pair crosses on the spoke.
    struts.push({ angle: (phi + ROMAN_HALF_SPLAY) % 360, width: ROMAN_WIDTH, offset: -ROMAN_OFFSET });
    struts.push({ angle: (phi - ROMAN_HALF_SPLAY + 360) % 360, width: ROMAN_WIDTH, offset: ROMAN_OFFSET });
  }
  return struts;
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
