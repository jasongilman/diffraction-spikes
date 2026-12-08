/**
 * Animated wavefronts.
 *
 * Plane wavefronts from the star are discs moving toward −z. Above the spider
 * plane they are complete; below it they carry the shadow of the secondary and
 * the vanes (the pupil mask). Each time a wavefront passes the spider plane the
 * highlighted vane launches a cylindrical wave coaxial with it: by Huygens'
 * principle its radius is the distance the plane wave has travelled since, so
 * every shell stays tangent to its parent plane wavefront.
 */
import {
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three';
import type { Strut } from '../config/types';
import { strutFrame, vaneSpan } from './telescope';

/** Shells cover ±HALF_ARC around −z: the downstream side of the vane. */
const HALF_ARC = (65 * Math.PI) / 180;
const SPEED = 0.3; // scene units per second
const COUNT = 5; // wavefronts in flight (few, so they do not hide the optics)

export interface WaveLayout {
  zTop: number; // wavefronts appear here (near the star)
  zSpider: number; // spider plane: the mask applies below it
  zBottom: number; // wavefronts vanish here (just above the primary)
}

export interface WaveStyle {
  wave: Color;
  waveOpacity: number;
  shell: Color;
  shellOpacity: number;
}

interface Shell {
  group: Group;
  fill: MeshBasicMaterial;
  edge: LineBasicMaterial;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Open unit-radius, unit-length cylinder arc along local y, bulging toward local −z. */
function shellGeometries(): { fill: BufferGeometry; edge: BufferGeometry } {
  const fill = new CylinderGeometry(1, 1, 1, 40, 1, true, Math.PI - HALF_ARC, 2 * HALF_ARC);
  const pos: number[] = [];
  const n = 40;
  for (const y of [-0.5, 0.5]) {
    for (let i = 0; i < n; i++) {
      const a0 = Math.PI - HALF_ARC + (2 * HALF_ARC * i) / n;
      const a1 = Math.PI - HALF_ARC + (2 * HALF_ARC * (i + 1)) / n;
      pos.push(Math.sin(a0), y, Math.cos(a0), Math.sin(a1), y, Math.cos(a1));
    }
  }
  const edge = new BufferGeometry();
  edge.setAttribute('position', new Float32BufferAttribute(pos, 3));
  return { fill, edge };
}

export class WaveField {
  readonly group = new Group();
  private readonly discGeometry = new CircleGeometry(1, 96);
  private readonly shellFill: BufferGeometry;
  private readonly shellEdge: BufferGeometry;
  private readonly discs: Mesh<CircleGeometry, MeshBasicMaterial>[] = [];
  private readonly shells: Shell[] = [];
  private layout: WaveLayout = { zTop: 2, zSpider: 1, zBottom: 0 };
  private style: WaveStyle;
  /** Where the highlighted vane is: its centre, orientation and length. */
  private strut: { centre: Vector3; quat: Quaternion; length: number } | null = null;

  constructor(
    private readonly openTexture: CanvasTexture,
    private readonly maskTexture: CanvasTexture,
    style: WaveStyle,
  ) {
    this.style = style;
    const g = shellGeometries();
    this.shellFill = g.fill;
    this.shellEdge = g.edge;
    for (let i = 0; i < COUNT; i++) {
      const mat = new MeshBasicMaterial({ map: openTexture, transparent: true, depthWrite: false, side: DoubleSide });
      const disc = new Mesh(this.discGeometry, mat);
      disc.renderOrder = 2;
      this.discs.push(disc);
      this.group.add(disc);

      const fill = new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
      const edge = new LineBasicMaterial({ transparent: true, depthWrite: false });
      const sg = new Group();
      const fillMesh = new Mesh(this.shellFill, fill);
      const edgeLines = new LineSegments(this.shellEdge, edge);
      fillMesh.renderOrder = edgeLines.renderOrder = 3;
      sg.add(fillMesh, edgeLines);
      sg.visible = false;
      this.shells.push({ group: sg, fill, edge });
      this.group.add(sg);
    }
    this.setStyle(style);
  }

  setLayout(layout: WaveLayout): void {
    this.layout = layout;
  }

  setStyle(style: WaveStyle): void {
    this.style = style;
    for (const d of this.discs) d.material.color.copy(style.wave);
    for (const s of this.shells) {
      s.fill.color.copy(style.shell);
      s.edge.color.copy(style.shell);
    }
  }

  /** Highlighted vane (null hides the cylindrical waves). */
  setStrut(strut: Strut | null, housingRadius: number): void {
    const span = strut ? vaneSpan(strut, housingRadius) : null;
    if (!strut || !span) {
      this.strut = null;
      return;
    }
    const { ux, uy, nx, ny } = strutFrame(strut);
    const mid = (span.s0 + span.s1) / 2;
    // Local axes of the shell: x → −n, y → u (vane axis), z → optical axis.
    // (−n, u, z) is right-handed because n × u = −z.
    const basis = new Matrix4().makeBasis(new Vector3(-nx, -ny, 0), new Vector3(ux, uy, 0), new Vector3(0, 0, 1));
    this.strut = {
      centre: new Vector3(strut.offset * nx + mid * ux, strut.offset * ny + mid * uy, 0),
      quat: new Quaternion().setFromRotationMatrix(basis),
      length: span.s1 - span.s0,
    };
  }

  /** Pose everything for animation time `t` (seconds). */
  update(t: number): void {
    const { zTop, zSpider, zBottom } = this.layout;
    const span = zTop - zBottom;
    const spacing = span / COUNT;
    // Stop the shells before they sweep out through the tube wall.
    const maxRadius = 0.75 * (zSpider - zBottom);
    for (let i = 0; i < COUNT; i++) {
      const travelled = (((t * SPEED + i * spacing) % span) + span) % span;
      const z = zTop - travelled;
      const disc = this.discs[i];
      disc.position.set(0, 0, z);
      const masked = z < zSpider;
      if (masked !== (disc.material.map === this.maskTexture)) {
        disc.material.map = masked ? this.maskTexture : this.openTexture;
      }
      const fade = smoothstep(0, 0.35, travelled) * smoothstep(0, 0.25, z - zBottom);
      disc.material.opacity = this.style.waveOpacity * fade;
      disc.visible = fade > 0.001;

      const shell = this.shells[i];
      const radius = zSpider - z;
      if (!this.strut || radius <= 0.005 || radius >= maxRadius) {
        shell.group.visible = false;
        continue;
      }
      // Fade as the wave spreads out and its energy is shared over a larger arc.
      const k = this.style.shellOpacity * smoothstep(0, 0.06, radius) * (1 - radius / maxRadius) ** 0.8;
      shell.fill.opacity = 0.6 * k;
      shell.edge.opacity = k;
      shell.group.visible = true;
      shell.group.position.set(this.strut.centre.x, this.strut.centre.y, zSpider);
      shell.group.quaternion.copy(this.strut.quat);
      shell.group.scale.set(radius, this.strut.length, radius);
    }
  }

  dispose(): void {
    this.discGeometry.dispose();
    this.shellFill.dispose();
    this.shellEdge.dispose();
    for (const d of this.discs) d.material.dispose();
    for (const s of this.shells) {
      s.fill.dispose();
      s.edge.dispose();
    }
  }
}
