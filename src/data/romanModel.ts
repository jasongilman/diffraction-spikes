/**
 * Roman's struts as NASA's 3D model draws them (NASA 3D Resources, "Nancy
 * Grace Roman Space Telescope (A)"), measured by scripts/roman-model.mjs: do
 * not edit by hand. Pupil coordinates seen from the star, y up, angles
 * counter-clockwise from +x (the Telescopes tab's convention). Lengths are in
 * units of the primary mirror's radius as the model draws it (36.44 model units).
 * tilt is the tube's angle from the optical axis.
 */
export const ROMAN_MODEL = {
  primaryRadius: 36.439,
  /** Radius of the secondary mirror's housing, in units of the primary's radius. */
  secondary: 0.285,
  struts: [
    { angle: 17.6, offset: -0.181, width: 0.044, tilt: 25.4 },
    { angle: 42.47, offset: 0.182, width: 0.044, tilt: 25.4 },
    { angle: 137.6, offset: -0.184, width: 0.044, tilt: 25.4 },
    { angle: 162.47, offset: 0.179, width: 0.044, tilt: 25.4 },
    { angle: 257.6, offset: -0.183, width: 0.044, tilt: 25.4 },
    { angle: 282.47, offset: 0.181, width: 0.044, tilt: 25.4 },
  ],
  /** Triangles in each part of src/assets/roman.gltf.json. */
  triangles: { sunshade: 12070, solar: 77870, spacecraft: 171923, frame: 14972, baffles: 7926, primary: 1966, secondary: 13995, struts: 864 },
} as const;
