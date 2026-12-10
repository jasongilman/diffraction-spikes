import type { LightId } from './types';

export interface LightInfo {
  id: LightId;
  /** Button label. */
  label: string;
  /** Fractional bandwidth Δλ/λ0 (0 = a single wavelength). */
  bandwidth: number;
  /** One-line description for the help text. */
  description: string;
}

/**
 * The page's light settings. Roman's filter edges (50% transmission, from
 * NASA's Roman WFI technical page and IPAC's Roman parameter database):
 * F087 0.760–0.977 µm, F106 0.927–1.192, F129 1.131–1.454, F158 1.380–1.774,
 * each about 25% of its centre wavelength wide, and the wide F146 (W146)
 * 0.927–2.000 µm: 1.073 µm wide around 1.464 µm, 73%.
 *
 * The camera tab's lights are centred on 550 nm: one wavelength, a green
 * pixel's band (about 500–600 nm) and white light (400–700 nm).
 */
export const LIGHTS: Record<LightId, LightInfo> = {
  mono: {
    id: 'mono',
    label: 'One wavelength',
    bandwidth: 0,
    description:
      'Light of one wavelength, as from a laser. Both edges of a strut diffract, and their light interferes: along the spike it cancels at regular distances, leaving dark gaps. For Roman’s 0.032 D struts they fall about 31 and 62 λ/D from the star.',
  },
  filter: {
    id: 'filter',
    label: 'Filter (25%)',
    bandwidth: 0.25,
    description:
      'A typical filter, passing wavelengths from 0.875 λ to 1.125 λ, like Roman’s F087 to F158 (each about 25% wide). The gaps sit at slightly different places for each wavelength, so they partly fill in.',
  },
  wide: {
    id: 'wide',
    label: 'Wide filter (73%)',
    bandwidth: 0.73,
    description:
      'A wide filter like Roman’s F146 (0.93 to 2.00 µm, 73% of its centre wavelength). The gaps of different wavelengths overlap and wash out, so the spikes fade smoothly, as in real Roman images.',
  },
  // The camera tab's lights, around λ0 = 550 nm (green, the middle of the visible).
  laser: {
    id: 'laser',
    label: 'One wavelength',
    bandwidth: 0,
    description:
      'Light of one wavelength, 550 nm (green), as from a laser. Where two edges of the opening are parallel (opposite edges, with an even number of blades), the light they diffract interferes, so their spike is a row of beads. An edge with no parallel partner makes a smooth spike.',
  },
  green: {
    id: 'green',
    label: 'Green pixels (18%)',
    bandwidth: 0.18,
    description:
      'What the sensor’s green pixels see: roughly 500 to 600 nm, 18% of 550 nm. The beads along each spike start to blur together.',
  },
  white: {
    id: 'white',
    label: 'White light (400–700 nm)',
    bandwidth: 0.545,
    description:
      'Sunlight or a white street light: all wavelengths from 400 to 700 nm, 55% of 550 nm. Longer wavelengths spread wider, so the beads wash out into smooth spikes. (The page shows the brightness, not the colours.)',
  },
};

/** The telescope tab's lights. */
export const LIGHT_IDS: LightId[] = ['mono', 'filter', 'wide'];
export const DEFAULT_LIGHT: LightId = 'filter';
/** The camera tab's lights. */
export const CAMERA_LIGHT_IDS: LightId[] = ['laser', 'green', 'white'];
export const DEFAULT_CAMERA_LIGHT: LightId = 'white';
/** Centre wavelength of the camera tab's lights, µm. */
export const CAMERA_WAVELENGTH_UM = 0.55;
