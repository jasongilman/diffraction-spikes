import type { Preset, PresetId, Strut } from './types';

const radial = (angles: number[], width: number): Strut[] =>
  angles.map((angle) => ({ angle, width, offset: 0 }));

/**
 * Roman (Nancy Grace Roman Space Telescope) spider, measured from the Phase C
 * entrance-pupil ray-trace (A.J. Riggs, JPL, 2020-05-13, via IPAC's Roman
 * coronagraph pupil masks page) and checked against STPSF's WFI pupil for
 * detector WFI01: strut directions agree within about 1°. NASA's 3D model of
 * Roman (the Roman model tab; src/data/romanModel.ts) agrees too: directions
 * within 1.1°, offsets 0.175–0.179 R on the same sides (tests/romanCompare.test.ts).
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

/**
 * JWST, from STPSF's analytic pupil (spacetelescope/stpsf, stpsf/constants.py:
 * segment and strut vertices from Ball drawing 2220169 Rev B and the OTE
 * Cryogenic Optics ICD). Seen from the star with +V3 up: the hexagons have
 * flat tops (see the 'jwst' aperture) and the three struts are radial, at
 * 90° (straight up) and 240°/300° (each 30° either side of straight down,
 * parallel to segment edges). Widths 0.119 m (upper) and 0.122 m (lower), in
 * units of the 3.30 m circumscribed radius. The secondary (0.74 m across)
 * hides entirely in the missing central segment.
 */
const JWST_STRUTS: Strut[] = [
  { angle: 90, width: 0.036, offset: 0 },
  { angle: 240, width: 0.037, offset: 0 },
  { angle: 300, width: 0.037, offset: 0 },
];

/**
 * Keck I/II, following the hcipy make_keck_aperture layout (van Kooten et al.
 * 2022): flat-top segments, a central obscuration of about 2.6 m (0.237 R of
 * the 5.48 m circumscribed radius) and six radial vanes about 26 mm wide
 * (0.0047 R) at 0°, 60°, …, parallel to the segment edges. Keck is alt-az, so
 * on the sky the whole pupil turns; only its own geometry matters here.
 */
const KECK_STRUTS: Strut[] = radial([0, 60, 120, 180, 240, 300], 0.0047);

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
  jwst: {
    id: 'jwst',
    label: 'JWST (18 hexagonal segments, 3 struts)',
    description:
      'The James Webb Space Telescope: 18 hexagonal segments and three struts. The hexagons\' edges ' +
      'and the gaps between them run in three directions and make 6 big spikes. The two lower struts ' +
      'run parallel to segment edges, so they only strengthen those; the vertical strut adds the 2 ' +
      'small horizontal spikes, for 8 in all. Geometry from STPSF\'s JWST pupil.',
    approximate: true,
    config: { aperture: 'jwst', obstruction: 0.11, struts: JWST_STRUTS },
  },
  keck: {
    id: 'keck',
    label: 'Keck (36 hexagonal segments, 6 vanes)',
    description:
      'The W. M. Keck Observatory\'s 10 m telescopes: 36 hexagonal segments and six thin vanes. The ' +
      'vanes run parallel to the segment edges, so everything diffracts in the same three directions ' +
      'and the star has 6 spikes. Geometry follows the hcipy Keck pupil (van Kooten et al. 2022).',
    approximate: true,
    config: { aperture: 'keck', obstruction: 0.237, struts: KECK_STRUTS },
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
export const PRESET_IDS: PresetId[] = ['hubble', 'tri', 'roman', 'jwst', 'keck', 'none'];

export function getPreset(id: string): Preset | undefined {
  return Object.prototype.hasOwnProperty.call(PRESETS, id) ? PRESETS[id as PresetId] : undefined;
}
