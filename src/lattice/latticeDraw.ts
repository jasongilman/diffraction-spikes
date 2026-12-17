/**
 * Draws the Springs tab's net with WebGL2: every visible body as a disc at
 * its displaced position, coloured by its speed, and every spring as a bar
 * between the displaced positions of its two bodies, coloured by how much it
 * is squeezed or stretched from the pre-tensioned rest length (1 spacing) and
 * darkened as it tilts away from its rest direction (shear). Clamped bodies
 * are square pins; a wall's pins get a lighter core the more it absorbs.
 *
 * The net is simulated on the CPU (net.ts); each frame the visible bodies and
 * the ring just outside them (the springs to the edge need it) are packed
 * into one small RGBA32F texture, x, y, speed and clamped (1 wall, 2 frame), which instanced
 * quads read. WebGL2 rather than Canvas2D: 96 × 96 discs and 18,000 springs a
 * frame is one upload and two draw calls here, against tens of thousands of
 * path operations.
 *
 * The small GL helpers (program, unsupportedReason) follow waves/gpuSim.ts.
 */
import type { SpringNet } from './net';

type RGB = [number, number, number];

export interface NetColors {
  background: RGB;
  /** A body at rest, and moving at full speed. */
  body: RGB;
  fast: RGB;
  rim: RGB;
  obstacle: RGB;
  /** A spring at rest, squeezed, stretched, and tilted. */
  spring: RGB;
  squeezed: RGB;
  stretched: RGB;
  tilted: RGB;
}

/**
 * Colour scales: speed (bodies per time unit), stretch (spacings) and tilt (radians) at full
 * colour with a colour boost of 1. The boost divides them; the shaders then take the square root
 * of the fraction, so a motion a quarter of full scale still gets half the colour.
 */
const SPEED_SCALE = 0.25;
const STRETCH_SCALE = 0.08;
const TILT_SCALE = 0.2;
/** Body radius, in spacings. */
const BODY_RADIUS = 0.27;

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

/** Position (in field units, 0..1 across) of texel (a, b) of the packed bodies. */
const FETCH = /* glsl */ `
uniform sampler2D uBodies;
uniform int uN;
vec4 body(ivec2 t) { return texelFetch(uBodies, t, 0); }
vec2 toClip(vec2 p) { return p * 2.0 / float(uN) - 1.0; }
`;

const BODY_VERT =
  HEADER +
  FETCH +
  /* glsl */ `
uniform float uRadius;
out vec2 vLocal;
flat out float vSpeed;
flat out float vClamped;
void main() {
  int i = gl_InstanceID % uN;
  int j = gl_InstanceID / uN;
  vec4 b = body(ivec2(i + 1, j + 1));
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vSpeed = b.z;
  vClamped = b.w;
  vLocal = corner;
  gl_Position = vec4(toClip(b.xy + corner * uRadius), 0.0, 1.0);
}
`;

const BODY_FRAG =
  HEADER +
  /* glsl */ `
uniform vec3 uBody;
uniform vec3 uFast;
uniform vec3 uRim;
uniform vec3 uObstacle;
uniform float uSpeedScale;
uniform float uPx;
uniform float uAbsorb;
in vec2 vLocal;
flat in float vSpeed;
flat in float vClamped;
out vec4 o;
void main() {
  if (vClamped > 0.5) {
    // A wall: a solid square when hard, with a core in the rim colour as its absorption goes up (a frame
    // pin, vClamped 2, stays solid).
    float core = vClamped < 1.5 && max(abs(vLocal.x), abs(vLocal.y)) < 0.5 ? uAbsorb : 0.0;
    o = vec4(mix(uObstacle, uRim, core), 1.0);
    return;
  }
  float r = length(vLocal);
  float aa = 1.0 / uPx;
  float alpha = 1.0 - smoothstep(1.0 - aa, 1.0, r);
  if (alpha <= 0.0) discard;
  vec3 col = mix(uBody, uFast, sqrt(clamp(vSpeed / uSpeedScale, 0.0, 1.0)));
  float rim = smoothstep(1.0 - 2.5 * aa, 1.0 - 1.2 * aa, r);
  o = vec4(mix(col, uRim, rim * 0.8), alpha);
}
`;

const SPRING_VERT =
  HEADER +
  FETCH +
  /* glsl */ `
uniform float uWidth;
out float vStretch;
out float vTilt;
void main() {
  // Instances: (n + 1) · n springs along x (from column −1), then as many along y.
  int n = uN;
  int h = (n + 1) * n;
  int id = gl_InstanceID;
  ivec2 a;
  ivec2 dir;
  if (id < h) {
    a = ivec2(id % (n + 1) - 1, id / (n + 1));
    dir = ivec2(1, 0);
  } else {
    id -= h;
    a = ivec2(id / (n + 1), id % (n + 1) - 1);
    dir = ivec2(0, 1);
  }
  vec2 pa = body(a + 1).xy;
  vec2 pb = body(a + dir + 1).xy;
  vec2 d = pb - pa;
  float L = max(length(d), 1e-6);
  vStretch = L - 1.0;
  vec2 rest = vec2(dir);
  vTilt = abs(atan(rest.x * d.y - rest.y * d.x, dot(rest, d)));
  vec2 along = d / L;
  vec2 side = vec2(-along.y, along.x);
  float t = float(gl_VertexID & 1);
  float s = float(gl_VertexID >> 1) * 2.0 - 1.0;
  gl_Position = vec4(toClip(pa + d * t + side * s * uWidth * 0.5), 0.0, 1.0);
}
`;

const SPRING_FRAG =
  HEADER +
  /* glsl */ `
uniform vec3 uSpring;
uniform vec3 uSqueezed;
uniform vec3 uStretched;
uniform vec3 uTilted;
uniform float uStretchScale;
uniform float uTiltScale;
in float vStretch;
in float vTilt;
out vec4 o;
void main() {
  vec3 col = mix(uSpring, uTilted, sqrt(clamp(vTilt / uTiltScale, 0.0, 1.0)));
  float s = clamp(vStretch / uStretchScale, -1.0, 1.0);
  s = sign(s) * sqrt(abs(s));
  col = s < 0.0 ? mix(col, uSqueezed, -s) : mix(col, uStretched, s);
  o = vec4(col, 1.0);
}
`;

type Program = { prog: WebGLProgram; loc: Map<string, WebGLUniformLocation | null> };

/** Why the net can't be drawn here, or null if it can. */
export function unsupportedReason(gl: WebGL2RenderingContext | null): string | null {
  if (!gl) return 'This tab needs WebGL2, which this browser does not offer.';
  return null;
}

export class NetDraw {
  private readonly bodyProg: Program;
  private readonly springProg: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly tex: WebGLTexture;
  private data = new Float32Array(0);
  private side = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.bodyProg = this.program(BODY_VERT, BODY_FRAG);
    this.springProg = this.program(SPRING_VERT, SPRING_FRAG);
    this.vao = gl.createVertexArray()!;
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /** Pack the visible bodies and the ring around them: x, y (field units), speed, clamped. */
  private pack(net: SpringNet): void {
    const n = net.n;
    const side = n + 2;
    const gl = this.gl;
    if (side !== this.side) {
      this.side = side;
      this.data = new Float32Array(side * side * 4);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, side, side, 0, gl.RGBA, gl.FLOAT, null);
    }
    const { ux, uy, vx, vy, mask, nx, lo } = net;
    const d = this.data;
    let k = 0;
    for (let b = -1; b <= n; b++) {
      const row = (b + lo) * nx + lo;
      for (let a = -1; a <= n; a++) {
        const c = row + a;
        d[k] = a + 0.5 + ux[c];
        d[k + 1] = b + 0.5 + uy[c];
        d[k + 2] = Math.hypot(vx[c], vy[c]);
        d[k + 3] = mask[c] ? (net.wall[c] ? 1 : 2) : 0;
        k += 4;
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, side, side, gl.RGBA, gl.FLOAT, d);
  }

  draw(net: SpringNet, w: number, h: number, colors: NetColors, boost = 1): void {
    const gl = this.gl;
    const n = net.n;
    this.pack(net);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    const bg = colors.background;
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const spacing = Math.min(w, h) / n;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);

    const s = this.springProg;
    gl.disable(gl.BLEND);
    gl.useProgram(s.prog);
    gl.uniform1i(this.loc(s, 'uBodies'), 0);
    gl.uniform1i(this.loc(s, 'uN'), n);
    // About 2 device pixels, and never more than a sixth of a spacing.
    gl.uniform1f(this.loc(s, 'uWidth'), Math.min(Math.max(2, spacing * 0.1) / spacing, 1 / 6));
    gl.uniform3fv(this.loc(s, 'uSpring'), colors.spring);
    gl.uniform3fv(this.loc(s, 'uSqueezed'), colors.squeezed);
    gl.uniform3fv(this.loc(s, 'uStretched'), colors.stretched);
    gl.uniform3fv(this.loc(s, 'uTilted'), colors.tilted);
    gl.uniform1f(this.loc(s, 'uStretchScale'), STRETCH_SCALE / boost);
    gl.uniform1f(this.loc(s, 'uTiltScale'), TILT_SCALE / boost);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2 * (n + 1) * n);

    const b = this.bodyProg;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(b.prog);
    gl.uniform1i(this.loc(b, 'uBodies'), 0);
    gl.uniform1i(this.loc(b, 'uN'), n);
    gl.uniform1f(this.loc(b, 'uRadius'), BODY_RADIUS);
    gl.uniform1f(this.loc(b, 'uPx'), Math.max(1, BODY_RADIUS * spacing));
    gl.uniform3fv(this.loc(b, 'uBody'), colors.body);
    gl.uniform3fv(this.loc(b, 'uFast'), colors.fast);
    gl.uniform3fv(this.loc(b, 'uRim'), colors.rim);
    gl.uniform3fv(this.loc(b, 'uObstacle'), colors.obstacle);
    gl.uniform1f(this.loc(b, 'uSpeedScale'), SPEED_SCALE / boost);
    gl.uniform1f(this.loc(b, 'uAbsorb'), net.absorb);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n * n);
    gl.disable(gl.BLEND);
  }

  private loc(p: Program, name: string): WebGLUniformLocation | null {
    return p.loc.get(name) ?? null;
  }

  private program(vert: string, frag: string): Program {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(sh)}`);
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vert));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program: ${gl.getProgramInfoLog(prog)}`);
    const loc = new Map<string, WebGLUniformLocation | null>();
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    for (let k = 0; k < count; k++) {
      const info = gl.getActiveUniform(prog, k);
      if (info) loc.set(info.name, gl.getUniformLocation(prog, info.name));
    }
    return { prog, loc };
  }
}
