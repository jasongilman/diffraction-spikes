/**
 * iPhone 18 Pro / Pro Max main-camera iris: the traced blade outline and the
 * measured mechanism.
 *
 * Licence: this file's data (the blade outline, its holes and slot, and the
 * pin radii) is derived from photos in "Inside the Tiny Unfixable Eye: iPhone
 * 18 Pro and Pro Max Teardown", iFixit,
 * https://www.ifixit.com/News/119329/inside-the-tiny-unfixable-eye-iphone-18-pro-and-pro-max-teardown,
 * licensed CC BY-NC-SA 3.0 (https://creativecommons.org/licenses/by-nc-sa/3.0/).
 * Changes: outline traced, simplified and scaled. This file is therefore
 * licensed CC BY-NC-SA 3.0, not under the MIT licence of the rest of the code.
 *
 * How it was measured (December 2026):
 * - Blade outline traced from iFixit's microscope photo "Blade-next-to-2mm-screw.jpg"
 *   at 1 px = 0.00144 stop radii (3.3 µm), simplified to 0.007 stop radii except at
 *   the inner corner and the rounded tip. The straight edges are straight to within
 *   a 0.44 px bow, so they are modelled as straight.
 * - Mechanism from iFixit's single-blade GIF (Aperture-gif2-8x9-1.gif), corrected for
 *   the camera angle: each blade's round hole rides on a pin on the rotating ring, and
 *   its big curved slot rides on a pin fixed to the base plate. Turning the ring swings
 *   the blades in. The other slots hold no pin in the GIF.
 * - Pin radii from the GIF: ring pin 2.06 ± 0.04, fixed pin 1.59 stop radii.
 * - Blade scale 0.94 of the first estimate (inside the GIF fit's range; the 2 mm screw
 *   alone gives 0.963), so that each blade's two inner edges are equal at f/1.8, as
 *   in a photo at f/1.8 with 12 even spikes.
 * - Assumed: the round hole in the plate is the f/1.48 stop (radius 1 here, 2.3 mm on
 *   the phone). Its size from the GIF and the screw, 4.3 to 4.9 mm across, brackets
 *   iFixit's 4.6 mm.
 * - Orientation fitted to a photo of the sun at f/4 (6 spikes at 4°, 64° and 124°
 *   from horizontal in the upright portrait photo, ± 2°); a photo at f/1.8 agrees to 4°.
 *
 * Coordinates, as traced: stop radius = 1, origin on the optical axis, x right and
 * y DOWN, looking at the front of the phone. Blade coordinates are in the blade's own
 * frame, with the origin at the centre of its pivot hole. physics/iris.ts converts to
 * the page's convention.
 */

export type Pt = [number, number];

export interface BladeOutline {
  /** The blade's outline, in order. */
  outer: Pt[];
  /** Holes and slots in the blade (all stay outside the stop: they never pass light). */
  holes: Record<'straightSlot' | 'bigCurvedSlot' | 'smallCurvedSlot' | 'roundHole' | 'shortSlot', Pt[]>;
  /** Centre and radius of the big curved slot's centre-line circle, which the fixed pin follows. */
  slotCenter: Pt;
  slotRadius: number;
}

export const IPHONE18_BLADE: BladeOutline = {
  outer: [[1.61557, 0.84722], [0.40193, 0.82834], [0.26423, 0.78244], [0.19385, 0.70288], [-0.14581, 0.13372], [-0.16111, 0.03886], [-0.15499, -0.06212], [-0.08767, -0.19982], [-0.01423, -0.2702], [0.11123, -0.32834], [0.83033, -0.31916], [0.86399, -0.31304], [0.89153, -0.2855], [0.93131, -0.12026], [0.95273, -0.07742], [1.00475, -0.04682], [1.12715, -0.02846], [1.17611, -0.03152], [1.21895, -0.07436], [1.25261, -0.23348], [1.29545, -0.28244], [1.34135, -0.28856], [1.53413, -0.22736], [1.61675, -0.15086], [2.11553, 0.76714], [2.16143, 0.8314], [2.22615, 0.98042], [2.22783, 0.99419], [2.22493, 1.02143], [2.22141, 1.04254], [2.2136, 1.05769], [2.20764, 1.07743], [2.19815, 1.09074], [2.18821, 1.1091], [2.17719, 1.1221], [2.16755, 1.1397], [2.15653, 1.14872], [2.14154, 1.15668], [2.12624, 1.15775]],
  holes: {
    straightSlot: [[0.25199, -0.2396], [0.27341, -0.2396], [0.29483, -0.23042], [0.31013, -0.21206], [0.31319, -0.20288], [0.31319, -0.18758], [0.31625, -0.18452], [0.31319, -0.16922], [0.29789, -0.13556], [0.29789, -0.12638], [0.28565, -0.09272], [0.27953, -0.0866], [0.27953, -0.07436], [0.27341, -0.06518], [0.27035, -0.04682], [0.25811, -0.02846], [0.25505, -0.00704], [0.24281, 0.02356], [0.23669, 0.02968], [0.23669, 0.04498], [0.21833, 0.09088], [0.19079, 0.1123], [0.15713, 0.11536], [0.12959, 0.10006], [0.12347, 0.09088], [0.12041, 0.07252], [0.11429, 0.0664], [0.11735, 0.04192], [0.13571, -0.0101], [0.14489, -0.0254], [0.14489, -0.03764], [0.15101, -0.04376], [0.15407, -0.06212], [0.16325, -0.07436], [0.16325, -0.0866], [0.17549, -0.11108], [0.17549, -0.12026], [0.18161, -0.12638], [0.18773, -0.15392], [0.20303, -0.1784], [0.19997, -0.18758], [0.20609, -0.20594], [0.23057, -0.23654], [0.23975, -0.23348]],
    bigCurvedSlot: [[0.59471, -0.1784], [0.64673, -0.16922], [0.65591, -0.1631], [0.67121, -0.16004], [0.70793, -0.13862], [0.71405, -0.13862], [0.72935, -0.12332], [0.74465, -0.1172], [0.76301, -0.1019], [0.79055, -0.07436], [0.83645, -0.0101], [0.83645, -0.00398], [0.84869, 0.01132], [0.85175, 0.02356], [0.87317, 0.06028], [0.88541, 0.10006], [0.90071, 0.12148], [0.90071, 0.13066], [0.91295, 0.15514], [0.91601, 0.17656], [0.92825, 0.20104], [0.93131, 0.22246], [0.93743, 0.2347], [0.93743, 0.25], [0.94355, 0.25918], [0.94355, 0.27448], [0.95273, 0.3112], [0.94967, 0.31426], [0.95273, 0.33568], [0.94355, 0.3571], [0.92213, 0.37852], [0.90989, 0.38464], [0.88541, 0.38158], [0.87011, 0.3877], [0.84869, 0.37546], [0.83339, 0.36016], [0.81809, 0.31732], [0.82115, 0.31426], [0.79973, 0.2347], [0.77831, 0.18268], [0.77219, 0.15514], [0.75995, 0.13678], [0.75077, 0.11536], [0.75077, 0.10618], [0.74159, 0.097], [0.74159, 0.09088], [0.73241, 0.08476], [0.73241, 0.07864], [0.70487, 0.02968], [0.67121, -0.00704], [0.65897, -0.0101], [0.63143, -0.03458], [0.62225, -0.03458], [0.61001, -0.04682], [0.60083, -0.04376], [0.58247, -0.04682], [0.56411, -0.056], [0.54269, -0.07742], [0.53351, -0.10802], [0.54269, -0.14474], [0.54881, -0.1478], [0.54881, -0.15392], [0.56411, -0.16922]],
    smallCurvedSlot: [[0.36215, -0.07436], [0.36521, -0.06824], [0.36827, -0.07436], [0.37439, -0.06824], [0.38663, -0.0713], [0.39581, -0.06212], [0.40805, -0.06518], [0.41417, -0.05906], [0.42947, -0.056], [0.43559, -0.04988], [0.44477, -0.04988], [0.46619, -0.03458], [0.48761, -0.0254], [0.50597, -0.00704], [0.51209, -0.00704], [0.52433, 0.00214], [0.58553, 0.0664], [0.59471, 0.08476], [0.60389, 0.09394], [0.61001, 0.1123], [0.62225, 0.1276], [0.64061, 0.1735], [0.63755, 0.18268], [0.64367, 0.1888], [0.64979, 0.20716], [0.64673, 0.23164], [0.62531, 0.26224], [0.61307, 0.26836], [0.59165, 0.27142], [0.58859, 0.26836], [0.57329, 0.26836], [0.55799, 0.25918], [0.53963, 0.23164], [0.53963, 0.21634], [0.53045, 0.20104], [0.52739, 0.18574], [0.49067, 0.12454], [0.45395, 0.08782], [0.43865, 0.07864], [0.43559, 0.07252], [0.42947, 0.07252], [0.41723, 0.06334], [0.40805, 0.0511], [0.38357, 0.04498], [0.37439, 0.03886], [0.36215, 0.03886], [0.34073, 0.02662], [0.32849, 0.01132], [0.32237, -0.00092], [0.32237, -0.0101], [0.32849, -0.01316], [0.32237, -0.01928], [0.32543, -0.03764], [0.33767, -0.04988], [0.34073, -0.05906], [0.35603, -0.06518]],
    roundHole: [[-0.00199, -0.06824], [0.00107, -0.06518], [0.01943, -0.06518], [0.04697, -0.04988], [0.06533, -0.01928], [0.06533, -0.00398], [0.06839, -0.00092], [0.06227, 0.01438], [0.06533, 0.0205], [0.05615, 0.02968], [0.05003, 0.04498], [0.03779, 0.05722], [0.01943, 0.0664], [0.01637, 0.06334], [-0.01729, 0.0664], [-0.02341, 0.06028], [-0.03259, 0.06028], [-0.05707, 0.0358], [-0.06625, 0.01132], [-0.06625, -0.01316], [-0.06013, -0.01928], [-0.05707, -0.03458], [-0.04483, -0.04682], [-0.04177, -0.056], [-0.03871, -0.05294], [-0.03259, -0.05906], [-0.03259, -0.06518], [-0.02953, -0.05906], [-0.01729, -0.05906]],
    shortSlot: [[1.01699, 0.01132], [1.04147, 0.01438], [1.05371, 0.0205], [1.06901, 0.0358], [1.07819, 0.05416], [1.07819, 0.0664], [1.09349, 0.09394], [1.09349, 0.10618], [1.09961, 0.1123], [1.10879, 0.14596], [1.10879, 0.16432], [1.09655, 0.19492], [1.05677, 0.21328], [1.02923, 0.20716], [1.01393, 0.19492], [1.01393, 0.1888], [1.00169, 0.1735], [1.00169, 0.16432], [0.98027, 0.11536], [0.98027, 0.10312], [0.96803, 0.0817], [0.97109, 0.07864], [0.96803, 0.05416], [0.97415, 0.03886], [0.99557, 0.01744], [1.00169, 0.01438], [1.01087, 0.01744]]
  },
  slotCenter: [0.41188, 0.30135],
  slotRadius: 0.45923,
};

/**
 * Indices of the outline's edges (edge i runs from outer[i] to outer[i + 1]) that can
 * bound the opening. Edges 26 to 37 trace the rounded tip between them.
 */
export const IPHONE18_EDGES = { long: 0, nub: 38, tipFirst: 26, tipLast: 37 } as const;

export const IPHONE18_MECHANISM = {
  blades: 6,
  /** Radius of the ring pins that the blades pivot on (stop radii). */
  rotorPinRadius: 2.06,
  /** Radius of the fixed pins, each in a blade's big curved slot (stop radii). */
  fixedPinRadius: 1.587,
  /**
   * Polar angle (degrees, as traced: y down) of blade 0's fixed pin. It turns the whole
   * iris; -2.5 matches the photo of the sun at f/4.
   */
  orientationDeg: -2.5,
  /** Multiplies the traced blade outline. */
  bladeScale: 0.94,
  /**
   * Ring angle = (polar angle of a blade's ring pin) - (polar angle of its fixed pin),
   * degrees, as traced. Open: the fixed pin is at the far end of the big curved slot
   * (as in the most-open GIF frame). Closed: f/4, the Camera app's limit, as the page
   * computes the opening; the slot itself would let the iris close much further.
   */
  rotorOpen: -23.3,
  rotorClosed: -16.243,
} as const;

/** The camera, from iFixit's teardown and Apple's specifications. */
export const IPHONE18_CAMERA = {
  /** f-number with the opening at the full round stop. */
  fullOpenF: 1.48,
  /** The Camera app's apertures. */
  stops: [1.48, 1.8, 2.8, 4] as const,
  /** Diameter of the stop at f/1.48, mm. */
  stopDiameterMm: 4.6,
  /** Focal length, mm (iFixit; Phototrend gives 6.93). */
  focalLengthMm: 6.8,
  /** Sensor pixel pitch, µm. */
  pixelPitchUm: 1.22,
} as const;
