/**
 * Shared types and coordinate conventions for the diffraction-spikes page.
 *
 * PUPIL COORDINATES (used everywhere: pupil mask, PSF image, 3D model):
 *   - Units: the primary aperture radius R = 1. The mirror fits exactly in the
 *     unit disc: a round mirror is the disc, other shapes (physics/aperture.ts)
 *     touch it at their farthest points, so D is the circumscribed diameter.
 *   - x to the right, y up, as seen looking from the star toward the telescope
 *     (i.e. looking down the optical axis in the direction light travels).
 *   - Angles in degrees, counter-clockwise from +x.
 *
 * RASTER CONVENTION (pupil mask and PSF arrays):
 *   - Row-major, row 0 is the TOP of the image (largest y), column 0 is the left.
 *   - Pupil pixel (ix, iy) of an n x n grid has centre
 *       x = ((ix + 0.5) / n) * 2 - 1,   y = 1 - ((iy + 0.5) / n) * 2
 *     so the grid covers exactly [-1, 1] x [-1, 1].
 *   - PSF arrays use the same convention, fftshifted so the optical axis sits
 *     at pixel (size/2, size/2). With this convention a strut at angle θ
 *     produces a spike at θ + 90° in the displayed PSF (verified by tests).
 */

/** One spider vane. */
export interface Strut {
  /** Direction the vane runs outward from the centre, degrees CCW from +x. */
  angle: number;
  /** Full width of the vane, in units of the aperture radius (e.g. 0.02). */
  width: number;
  /**
   * Perpendicular offset of the vane's centreline from the optical axis, in
   * units of the aperture radius. Positive moves it toward the left-hand normal
   * n = (-sin θ, cos θ). 0 means a radial vane.
   */
  offset: number;
}

/**
 * A vane is the half-strip
 *   { p : |p·n - offset| <= width/2,  p·u >= 0,  |p| <= 1 }
 * where u = (cos θ, sin θ), n = (-sin θ, cos θ). It starts at the foot point
 * offset·n (inside the secondary obstruction when |offset| < obstruction) and
 * runs out to the aperture edge.
 */
/** Primary-mirror shape (see physics/aperture.ts). */
export type ApertureId = 'circle' | 'square' | 'hexagon' | 'jwst' | 'keck';

/**
 * A camera's iris in place of a telescope's mirror and struts (see
 * physics/iris.ts and physics/irisModels.ts): the iPhone 18 Pro main
 * camera's, or a lens iris with 3 to 12 straight or curved blades.
 */
export type IrisConfig =
  | {
      model: 'iphone18';
      /** Ring angle, degrees: from the iris's rotorOpen (f/1.48) to rotorClosed (f/4). */
      rotor: number;
    }
  | {
      model: 'lens';
      /** Number of blades, 3 to 12. */
      blades: number;
      /** Curved (rounded) blade edges rather than straight ones. */
      curved: boolean;
      /** The blades' swing, degrees: from 0 (f/2) to the iris's rotorClosed (f/8). */
      rotor: number;
    };

export interface TelescopeConfig {
  /**
   * A camera iris. When present, the pupil is the iris's opening (the unit
   * disc is its round stop, seen from behind the lens), and aperture,
   * obstruction and struts are ignored (sanitizeConfig sets them to none).
   */
  iris?: IrisConfig;
  /** Primary-mirror shape. Absent means 'circle'. */
  aperture?: ApertureId;
  /** Secondary-mirror obstruction radius as a fraction of the aperture radius (0..0.9). */
  obstruction: number;
  /** 0..12 vanes. */
  struts: Strut[];
}

/** "Pairs" mode: N spokes, each carrying two vanes splayed around it. */
export interface PairsSpec {
  /** Number of pairs (spokes), 1..6 (so at most 12 struts). */
  pairs: number;
  /** Full angle between the two vanes of a pair, degrees. */
  splay: number;
  /**
   * Separation of the two vanes where they leave the centre, in units of the
   * aperture radius. Vane at spoke+splay/2 gets offset +separation/2, vane at
   * spoke-splay/2 gets offset -separation/2, so each pair opens into a V.
   * Negative values make the two lines cross out along the spoke at radius
   * |separation|/2 / sin(splay/2): a V whose point sits behind the secondary,
   * like Roman's bipods.
   */
  separation: number;
  /** Angle of the first spoke, degrees. Spokes are evenly spaced 360/pairs apart. */
  rotation: number;
  /** Width of every vane, units of aperture radius. */
  width: number;
}

export type PresetId = 'hubble' | 'tri' | 'roman' | 'jwst' | 'keck' | 'none';

export interface Preset {
  id: PresetId;
  label: string;
  description: string;
  /** True when geometry is an approximation (shown to the viewer). */
  approximate: boolean;
  config: TelescopeConfig;
  /** Present when the preset is defined in pairs mode. */
  pairs?: PairsSpec;
}

export type StretchMode = 'asinh' | 'log';
export type CameraPreset = 'default' | 'along' | 'across';
export type ThemeMode = 'light' | 'dark';
export type ViewsMode = 'both' | '3d' | 'sensor';

/** Options for the PSF computation (all have defaults). */
export interface PsfOptions {
  /** Pupil grid size in pixels across the diameter. Power of two. Default 256. */
  pupilSize?: number;
  /** Zero-padding factor (FFT size = pupilSize * pad). Power of two. Default 4. */
  pad?: number;
  /** Size of the central PSF crop returned, pixels. Default 512. */
  cropSize?: number;
  /** Supersampling per axis for anti-aliased mask edges. Default 4. */
  supersample?: number;
  /**
   * Fractional bandwidth Δλ/λ0 of the light (a flat spectrum from
   * λ0·(1 − b/2) to λ0·(1 + b/2)). 0, the default, is a single wavelength λ0.
   * At most 1.5. Angles (pixelScale, λ/D) are always in units of λ0/D.
   */
  bandwidth?: number;
  /** Wavelengths sampled across the band when bandwidth > 0. Default 15. */
  bandSamples?: number;
}

/** The page's light settings: fractional bandwidth Δλ/λ0. mono/filter/wide on the telescope tab, laser/green/white on the camera tab. */
export type LightId = 'mono' | 'filter' | 'wide' | 'laser' | 'green' | 'white';

/** Result of a PSF computation. */
export interface PsfResult {
  /** Crop size; data is size x size, row-major, raster convention above. */
  size: number;
  /** Intensity, normalised so the crop sums to 1. */
  data: Float32Array;
  /** Maximum value of data. */
  peak: number;
  /** Angular size of one PSF pixel in units of λ/D (= 1 / pad). */
  pixelScale: number;
  /** Pupil transmission 0..1, pupilSize x pupilSize, raster convention above. */
  pupil: Float32Array;
  pupilSize: number;
  /** Fraction of total PSF energy inside the crop (before renormalisation). */
  enclosedFraction: number;
}
