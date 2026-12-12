/**
 * Prepares NASA's 3D model of the Roman Space Telescope for the Roman model tab.
 *
 *   node scripts/roman-model.mjs
 *
 * Reads models/roman-nasa.glb (NASA 3D Resources, "Nancy Grace Roman Space
 * Telescope (A)", unchanged) and writes:
 *
 *  - src/assets/roman.gltf.json: the same triangles, regrouped into named parts
 *    (one node per part) so the page can hide each. NASA's file is one mesh
 *    with a primitive per material, and its materials cut across parts (one
 *    grey covers the truss, the spacecraft and the antenna), so every piece
 *    (a set of triangles joined by shared corners) is assigned by where it
 *    sits. Draco-compressed like the original, and written as glTF JSON with
 *    its binary data embedded (a data: URI), because the preview's artifact
 *    host serves .json but not .glb.
 *  - src/data/romanModel.ts: the struts as the model draws them, measured in
 *    the entrance pupil (seen from the star), for the tab's comparison with
 *    the Telescopes tab's Roman preset.
 *
 * Model frame: +x runs from the sky into the telescope (the sunshade's open
 * end is at -x, the spacecraft at +x), +y is towards the solar panels. Seen
 * from the star (looking along +x) with +y up, +z is to the right, so pupil
 * coordinates are (z, y).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = resolve(ROOT, 'models/roman-nasa.glb');
const OUT_GLTF = resolve(ROOT, 'src/assets/roman.gltf.json');
const OUT_TS = resolve(ROOT, 'src/data/romanModel.ts');

/** Parts, in the order the page lists them (outside in). */
const PARTS = ['sunshade', 'solar', 'spacecraft', 'frame', 'baffles', 'primary', 'secondary', 'struts'];

/** Corners closer than this (model units, ~0.1 mm at the model's scale) are one corner. */
const WELD = 1e-3;
/**
 * Pieces wholly behind this x (the back of the primary mirror) belong to the
 * instrument carrier and spacecraft; truss tubes that start in front of it are
 * the frame's.
 */
const MIRROR_BACK_X = 19.5;
/** The flat plates hanging under the front of the barrel (below this y, forward of FRONT_X) go with it. */
const UNDER_BARREL_Y = -40;
const FRONT_X = -25;
/** The secondary mirror's assembly sits forward of this x, within SECONDARY_R of the axis. */
const SECONDARY_X = -60;
const SECONDARY_R = 14;
/** A strut is a long, thin tube; the secondary's housing parts are short. */
const STRUT_MIN_LENGTH = 50;

// ------------------------------------------------------------------ read

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
  });
const doc = await io.readBinary(new Uint8Array(readFileSync(SOURCE)));
const root = doc.getRoot();
const sourceMeshes = root.listMeshes();
if (sourceMeshes.length !== 1) throw new Error(`expected one mesh, found ${sourceMeshes.length}`);
const sourceNode = root.listNodes().find((n) => n.getMesh() === sourceMeshes[0]);
for (const n of root.listNodes()) {
  // The model's two nodes are identity transforms; the measurements below assume so.
  const t = n.getTranslation(), r = n.getRotation(), s = n.getScale();
  const identity = t.every((v) => v === 0) && r[3] === 1 && s.every((v) => v === 1);
  if (!identity) throw new Error(`node ${n.getName()} is not an identity transform`);
}

// ------------------------------------------------------------------ pieces

/** Splits a primitive's triangles into pieces: triangles that share a corner (by position). */
function pieces(prim) {
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const vertexCount = pos.length / 3;
  // Weld by position.
  const weld = new Int32Array(vertexCount);
  const seen = new Map();
  for (let i = 0; i < vertexCount; i++) {
    const key = `${Math.round(pos[3 * i] / WELD)},${Math.round(pos[3 * i + 1] / WELD)},${Math.round(pos[3 * i + 2] / WELD)}`;
    const j = seen.get(key);
    if (j === undefined) {
      seen.set(key, i);
      weld[i] = i;
    } else weld[i] = j;
  }
  const parent = Int32Array.from({ length: vertexCount }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[a] = b;
  };
  for (let t = 0; t < idx.length; t += 3) {
    join(weld[idx[t]], weld[idx[t + 1]]);
    join(weld[idx[t]], weld[idx[t + 2]]);
  }
  const byRoot = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const r = find(weld[idx[t]]);
    let p = byRoot.get(r);
    if (!p) byRoot.set(r, (p = { triangles: [], vertices: new Set() }));
    p.triangles.push(t / 3);
    for (let k = 0; k < 3; k++) p.vertices.add(idx[t + k]);
  }
  return { idx, pieces: [...byRoot.values()].map((p) => ({ ...p, ...shape(pos, p.vertices) })) };
}

/** Centroid, bounds, radial extent and principal axis (a line fit) of a set of vertices. */
function shape(pos, vertexSet) {
  const vs = [...vertexSet];
  const mean = [0, 0, 0];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let rMin = Infinity;
  let rMax = 0;
  for (const i of vs) {
    for (let c = 0; c < 3; c++) {
      const v = pos[3 * i + c];
      mean[c] += v;
      min[c] = Math.min(min[c], v);
      max[c] = Math.max(max[c], v);
    }
    const r = Math.hypot(pos[3 * i + 1], pos[3 * i + 2]);
    rMin = Math.min(rMin, r);
    rMax = Math.max(rMax, r);
  }
  for (let c = 0; c < 3; c++) mean[c] /= vs.length;
  // Principal axis by power iteration on the covariance.
  const cov = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const i of vs) {
    const d = [pos[3 * i] - mean[0], pos[3 * i + 1] - mean[1], pos[3 * i + 2] - mean[2]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[3 * a + b] += d[a] * d[b];
  }
  let axis = [1, 0.5, 0.25];
  for (let k = 0; k < 100; k++) {
    const w = [0, 1, 2].map((a) => cov[3 * a] * axis[0] + cov[3 * a + 1] * axis[1] + cov[3 * a + 2] * axis[2]);
    const len = Math.hypot(...w) || 1;
    axis = w.map((v) => v / len);
  }
  let lo = Infinity;
  let hi = -Infinity;
  let radius = 0;
  for (const i of vs) {
    const d = [pos[3 * i] - mean[0], pos[3 * i + 1] - mean[1], pos[3 * i + 2] - mean[2]];
    const t = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
    radius = Math.max(radius, Math.hypot(d[0] - t * axis[0], d[1] - t * axis[1], d[2] - t * axis[2]));
  }
  const at = (t) => mean.map((m, c) => m + t * axis[c]);
  return { mean, min, max, rMin, rMax, length: hi - lo, radius, ends: [at(lo), at(hi)] };
}

/** Which part a piece of a material belongs to. */
function classify(material, p) {
  if (/solar/i.test(material)) return 'solar';
  if (/schnoozle/i.test(material)) return 'sunshade';
  if (material === 'Afta-hood') return 'baffles';
  if (material === 'Afta-black-sm') return p.length > STRUT_MIN_LENGTH && p.radius < 2 ? 'struts' : 'secondary';
  const nearSecondary = p.mean[0] < SECONDARY_X && p.rMax < SECONDARY_R;
  if (material === 'Afta-lens') return nearSecondary ? 'secondary' : 'primary';
  if (nearSecondary) return 'secondary';
  if (material === 'Afta-grey3-sm' && p.mean[0] < FRONT_X && p.max[1] < UNDER_BARREL_Y) return 'sunshade';
  return p.min[0] >= MIRROR_BACK_X ? 'spacecraft' : 'frame';
}

// ------------------------------------------------------------------ regroup

const partMeshes = new Map(PARTS.map((id) => [id, doc.createMesh(id)]));
const partPieces = new Map(PARTS.map((id) => [id, []]));
const counts = new Map(PARTS.map((id) => [id, 0]));
const buffer = root.listBuffers()[0];

/** A new primitive with the given triangles of `prim`, its vertices compacted. */
function subPrimitive(prim, idx, triangles) {
  const remap = new Map();
  const order = [];
  const indices = new Uint32Array(triangles.length * 3);
  triangles.forEach((t, k) => {
    for (let c = 0; c < 3; c++) {
      const v = idx[3 * t + c];
      let j = remap.get(v);
      if (j === undefined) {
        j = order.length;
        remap.set(v, j);
        order.push(v);
      }
      indices[3 * k + c] = j;
    }
  });
  const out = doc.createPrimitive().setMaterial(prim.getMaterial()).setMode(prim.getMode());
  for (const semantic of prim.listSemantics()) {
    const src = prim.getAttribute(semantic);
    const size = src.getElementSize();
    const from = src.getArray();
    const to = new from.constructor(order.length * size);
    order.forEach((v, j) => {
      for (let c = 0; c < size; c++) to[j * size + c] = from[v * size + c];
    });
    out.setAttribute(
      semantic,
      doc.createAccessor().setType(src.getType()).setArray(to).setNormalized(src.getNormalized()).setBuffer(buffer),
    );
  }
  const big = order.length > 65535;
  out.setIndices(doc.createAccessor().setType('SCALAR').setArray(big ? indices : Uint16Array.from(indices)).setBuffer(buffer));
  return out;
}

for (const prim of sourceMeshes[0].listPrimitives()) {
  const material = prim.getMaterial()?.getName() ?? '';
  const { idx, pieces: list } = pieces(prim);
  const byPart = new Map();
  for (const p of list) {
    const part = classify(material, p);
    if (!byPart.has(part)) byPart.set(part, []);
    byPart.get(part).push(...p.triangles);
    partPieces.get(part).push({ material, ...p, triangles: undefined, vertices: undefined });
  }
  for (const [part, triangles] of byPart) {
    partMeshes.get(part).addPrimitive(subPrimitive(prim, idx, triangles.sort((a, b) => a - b)));
    counts.set(part, counts.get(part) + triangles.length);
  }
}

const scene = root.listScenes()[0];
const group = doc.createNode('roman');
for (const id of PARTS) group.addChild(doc.createNode(id).setMesh(partMeshes.get(id)));
for (const n of scene.listChildren()) scene.removeChild(n);
scene.addChild(group);
sourceNode?.dispose();
for (const n of root.listNodes()) if (n !== group && !PARTS.includes(n.getName())) n.dispose();
for (const p of sourceMeshes[0].listPrimitives()) {
  for (const s of p.listSemantics()) p.getAttribute(s).dispose();
  p.getIndices()?.dispose();
}
sourceMeshes[0].dispose();

doc
  .createExtension(KHRDracoMeshCompression)
  .setRequired(true)
  .setEncoderOptions({ method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER, encodeSpeed: 5, decodeSpeed: 5 });
mkdirSync(dirname(OUT_GLTF), { recursive: true });
{
  // One buffer, embedded, so the model is a single JSON file.
  const { json, resources } = await io.writeJSON(doc, { basename: 'roman' });
  if (json.buffers?.length !== 1) throw new Error(`expected one buffer, found ${json.buffers?.length}`);
  const data = resources[json.buffers[0].uri];
  json.buffers[0].uri = `data:application/octet-stream;base64,${Buffer.from(data).toString('base64')}`;
  writeFileSync(OUT_GLTF, JSON.stringify(json));
}

// ------------------------------------------------------------------ measure

const round = (v, d) => Number(v.toFixed(d));
// The mirror is the largest primary piece: a disc of radius 36.44 centred on the
// axis, with a crescent added at the top (to y = 37.43). Its half-width across
// (along z) is the circle's radius.
const primaryDisc = partPieces.get('primary').reduce((a, b) => (b.rMax > a.rMax ? b : a));
const R = (primaryDisc.max[2] - primaryDisc.min[2]) / 2;
const secondary = partPieces.get('secondary').filter((p) => p.material === 'Afta-black-sm');
const secondaryR = Math.max(...secondary.map((p) => p.rMax));
const struts = partPieces
  .get('struts')
  .map((p) => {
    // Inner end (at the secondary) first.
    const [a, b] = Math.hypot(p.ends[0][1], p.ends[0][2]) < Math.hypot(p.ends[1][1], p.ends[1][2]) ? p.ends : p.ends.reverse();
    // Pupil coordinates: u = z (right), v = y (up), seen from the star.
    const du = b[2] - a[2];
    const dv = b[1] - a[1];
    const theta = Math.atan2(dv, du);
    const offset = -a[2] * Math.sin(theta) + a[1] * Math.cos(theta);
    return {
      angle: round((((theta * 180) / Math.PI) % 360 + 360) % 360, 2),
      offset: round(offset / R, 3),
      width: round((2 * p.radius) / R, 3),
      tilt: round((Math.atan2(Math.hypot(du, dv), b[0] - a[0]) * 180) / Math.PI, 1),
    };
  })
  .sort((s, t) => s.angle - t.angle);
if (struts.length !== 6) throw new Error(`expected 6 struts, found ${struts.length}`);

const ts = `/**
 * Roman's struts as NASA's 3D model draws them (NASA 3D Resources, "Nancy
 * Grace Roman Space Telescope (A)"), measured by scripts/roman-model.mjs: do
 * not edit by hand. Pupil coordinates seen from the star, y up, angles
 * counter-clockwise from +x (the Telescopes tab's convention). Lengths are in
 * units of the primary mirror's radius as the model draws it (${round(R, 2)} model units).
 * tilt is the tube's angle from the optical axis.
 */
export const ROMAN_MODEL = {
  primaryRadius: ${round(R, 3)},
  /** Radius of the secondary mirror's housing, in units of the primary's radius. */
  secondary: ${round(secondaryR / R, 3)},
  struts: [
${struts.map((s) => `    { angle: ${s.angle}, offset: ${s.offset}, width: ${s.width}, tilt: ${s.tilt} },`).join('\n')}
  ],
  /** Triangles in each part of src/assets/roman.gltf.json. */
  triangles: { ${PARTS.map((id) => `${id}: ${counts.get(id)}`).join(', ')} },
} as const;
`;
mkdirSync(dirname(OUT_TS), { recursive: true });
writeFileSync(OUT_TS, ts);

console.log(`wrote ${OUT_GLTF}`);
console.log(`wrote ${OUT_TS}`);
for (const id of PARTS) console.log(`  ${id.padEnd(11)} ${String(counts.get(id)).padStart(7)} triangles`);
console.log('struts', struts);
if (process.argv.includes('--report')) {
  for (const id of PARTS) {
    const ps = partPieces.get(id).sort((a, b) => b.length - a.length);
    console.log(`\n${id}: ${ps.length} pieces; largest:`);
    for (const p of ps.slice(0, 8)) {
      console.log(`  ${p.material.padEnd(26)} x ${p.min[0].toFixed(0)}..${p.max[0].toFixed(0)} r ${p.rMin.toFixed(1)}..${p.rMax.toFixed(1)} len ${p.length.toFixed(1)}`);
    }
  }
}
