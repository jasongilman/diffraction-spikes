/**
 * Roman's struts as NASA's 3D model draws them (NASA 3D Resources, "Nancy
 * Grace Roman Space Telescope (A)"), measured by scripts/roman-model.mjs: do
 * not edit by hand. Pupil coordinates seen from the star, y up, angles
 * counter-clockwise from +x (the Telescopes tab's convention). Lengths are in
 * units of the primary mirror's radius as the model draws it (37.43 model units).
 * tilt is the tube's angle from the optical axis.
 */
export const ROMAN_MODEL = {
  primaryRadius: 37.432,
  /** Radius of the secondary mirror's housing, in units of the primary's radius. */
  secondary: 0.277,
  struts: [
    { angle: 17.6, offset: -0.176, width: 0.043, tilt: 25.4 },
    { angle: 42.47, offset: 0.178, width: 0.043, tilt: 25.4 },
    { angle: 137.6, offset: -0.179, width: 0.043, tilt: 25.4 },
    { angle: 162.47, offset: 0.175, width: 0.043, tilt: 25.4 },
    { angle: 257.6, offset: -0.178, width: 0.043, tilt: 25.4 },
    { angle: 282.47, offset: 0.177, width: 0.043, tilt: 25.4 },
  ],
  /** Triangles in each part of src/assets/roman.gltf.json. */
  triangles: { sunshade: 11214, solar: 77870, spacecraft: 174251, frame: 13500, baffles: 7926, primary: 1966, secondary: 13995, struts: 864 },
} as const;
