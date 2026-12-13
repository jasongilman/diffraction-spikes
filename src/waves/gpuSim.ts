/**
 * The ripple tank on the GPU (WebGL2): the scheme of scheme.ts, step for
 * step as the CPU reference (stepper.ts) does it, in fragment shaders over
 * float textures.
 *
 * State texture (RGBA32F, nx × ny, ping-pong): r = px, g = py (scattered p,
 * split for the PML), b = vx at (i+½, j), a = vy at (i, j+½). Each step is a
 * velocity pass and a pressure pass. Glass (the excess index n − 1 per cell)
 * is its own R32F texture; a bounding box lets cells outside it skip the
 * lookup, so the tank without a lens runs as before. The screen's intensity is accumulated in
 * a 1-row texture (one texel per visible row) and read back once a period.
 */
import {
  COURANT,
  IncidentWave,
  MAX_COMPONENTS,
  OBSTACLE_SIGMA,
  PML_CELLS,
  PML_POWER,
  PML_SIGMA_MAX,
  nonzeroBox,
  type ComponentUniform,
} from './scheme';

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

const COMMON = /* glsl */ `
uniform ivec2 uN;
uniform float uDt;
uniform vec4 uComp[${MAX_COMPONENTS}];   // phase0, k, sOn, sOff
uniform float uTr[${MAX_COMPONENTS}];
uniform int uCompN;
const float P = ${PML_CELLS.toFixed(1)};
const float SIGMA_MAX = ${PML_SIGMA_MAX.toFixed(6)};
const float POW = ${PML_POWER.toFixed(1)};
const float OBS = ${OBSTACLE_SIGMA.toFixed(6)};
const float PI = 3.14159265358979;

float ramp(float s, float tr) {
  if (s <= 0.0) return 0.0;
  if (s >= tr) return 1.0;
  return 0.5 - 0.5 * cos(PI * s / tr);
}
float incident(float x) {
  float p = 0.0;
  for (int c = 0; c < ${MAX_COMPONENTS}; c++) {
    if (c >= uCompN) break;
    vec4 u = uComp[c];
    float env = ramp(u.z - x, uTr[c]) - ramp(u.w - x, uTr[c]);
    if (env != 0.0) p += env * sin(u.x - u.y * x);
  }
  return p;
}
float pmlSigma(float d) {
  if (d <= 0.0) return 0.0;
  return SIGMA_MAX * pow(min(d / P, 1.0), POW);
}
float pmlDepth(float pos, float n) {
  return max(max(P - pos, pos - (n - P)), 0.0);
}
`;

/** Glass lookup, for the velocity and pressure passes. Outside uGlassBox there is none. */
const GLASS = /* glsl */ `
uniform sampler2D uGlass;
uniform ivec4 uGlassBox;   // i0, j0, i1, j1 (inclusive)
float glassAt(ivec2 c) {
  return (c.x >= uGlassBox.x && c.y >= uGlassBox.y && c.x <= uGlassBox.z && c.y <= uGlassBox.w) ? texelFetch(uGlass, c, 0).r : 0.0;
}
`;

const VERT = /* glsl */ `#version 300 es
void main() {
  // One triangle covering the viewport.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const VELOCITY = HEADER + COMMON + GLASS + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uMask;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  float pc = s.r + s.g;
  float mc = texelFetch(uMask, c, 0).r;
  float gc = glassAt(c);
  float vx = 0.0;
  float vy = 0.0;
  if (c.x + 1 < uN.x) {
    vec4 sr = texelFetch(uState, c + ivec2(1, 0), 0);
    float mr = texelFetch(uMask, c + ivec2(1, 0), 0).r;
    float so = OBS * (mc + mr) * 0.5;
    float a = (pmlSigma(pmlDepth(float(c.x + 1), float(uN.x))) + so) * uDt * 0.5;
    float src = so != 0.0 ? so * incident(float(c.x + 1)) : 0.0;
    float e = 0.5 * (gc + glassAt(c + ivec2(1, 0)));
    float dp = sr.r + sr.g - pc;
    if (e != 0.0) {
      float b = 1.0 / (1.0 + e);
      dp = b * dp + (b - 1.0) * (incident(float(c.x) + 1.5) - incident(float(c.x) + 0.5));
    }
    vx = ((1.0 - a) * s.b - uDt * (dp + src)) / (1.0 + a);
  }
  if (c.y + 1 < uN.y) {
    vec4 su = texelFetch(uState, c + ivec2(0, 1), 0);
    float mu = texelFetch(uMask, c + ivec2(0, 1), 0).r;
    float so = OBS * (mc + mu) * 0.5;
    float a = (pmlSigma(pmlDepth(float(c.y + 1), float(uN.y))) + so) * uDt * 0.5;
    float ey = 0.5 * (gc + glassAt(c + ivec2(0, 1)));
    float dpy = su.r + su.g - pc;
    if (ey != 0.0) dpy /= 1.0 + ey;
    vy = ((1.0 - a) * s.a - uDt * dpy) / (1.0 + a);
  }
  o = vec4(s.r, s.g, vx, vy);
}
`;

const PRESSURE = HEADER + COMMON + GLASS + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uMask;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  float so = OBS * texelFetch(uMask, c, 0).r;
  float ax = (pmlSigma(pmlDepth(float(c.x) + 0.5, float(uN.x))) + so) * uDt * 0.5;
  float ay = (pmlSigma(pmlDepth(float(c.y) + 0.5, float(uN.y))) + so) * uDt * 0.5;
  float dvx = s.b - (c.x > 0 ? texelFetch(uState, c - ivec2(1, 0), 0).b : 0.0);
  float dvy = s.a - (c.y > 0 ? texelFetch(uState, c - ivec2(0, 1), 0).a : 0.0);
  float g = glassAt(c);
  if (g != 0.0) {
    float b = 1.0 / (1.0 + g);
    dvx = b * dvx + (b - 1.0) * (incident(float(c.x) + 1.0) - incident(float(c.x)));
    dvy *= b;
  }
  float src = so != 0.0 ? so * incident(float(c.x) + 0.5) : 0.0;
  float px = ((1.0 - ax) * s.r - uDt * (dvx + src)) / (1.0 + ax);
  float py = ((1.0 - ay) * s.g - uDt * dvy) / (1.0 + ay);
  o = vec4(px, py, s.b, s.a);
}
`;

const ACCUMULATE = HEADER + COMMON + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uAcc;
uniform int uCol;
uniform float uWeight;
out vec4 o;
void main() {
  int k = int(gl_FragCoord.x);
  vec4 s = texelFetch(uState, ivec2(uCol, k + int(P)), 0);
  float p = incident(float(uCol) + 0.5) + s.r + s.g;
  o = texelFetch(uAcc, ivec2(k, 0), 0) + vec4(uWeight * p * p, 0.0, 0.0, 0.0);
}
`;

const DISPLAY = HEADER + COMMON + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uMask;
uniform vec2 uCanvas;    // canvas size in pixels
uniform vec2 uVisible;   // visible field in cells
uniform vec3 uZero;
uniform vec3 uCrest;
uniform vec3 uTrough;
uniform vec3 uObstacle;
uniform float uScale;    // field value at full colour
out vec4 o;
float scat(ivec2 c) {
  c = clamp(c, ivec2(0), uN - 1);
  vec4 s = texelFetch(uState, c, 0);
  return s.r + s.g;
}
float maskAt(ivec2 c) {
  c = clamp(c, ivec2(0), uN - 1);
  return texelFetch(uMask, c, 0).r;
}
void main() {
  vec2 cell = gl_FragCoord.xy / uCanvas * uVisible + P;   // continuous, cell centres at i + 0.5
  vec2 f = cell - 0.5;
  ivec2 i0 = ivec2(floor(f));
  vec2 t = f - vec2(i0);
  float s = mix(mix(scat(i0), scat(i0 + ivec2(1, 0)), t.x), mix(scat(i0 + ivec2(0, 1)), scat(i0 + ivec2(1, 1)), t.x), t.y);
  float m = mix(mix(maskAt(i0), maskAt(i0 + ivec2(1, 0)), t.x), mix(maskAt(i0 + ivec2(0, 1)), maskAt(i0 + ivec2(1, 1)), t.x), t.y);
  float p = incident(cell.x) + s;
  float v = clamp(p / uScale, -1.0, 1.0);
  vec3 col = v >= 0.0 ? mix(uZero, uCrest, v) : mix(uZero, uTrough, -v);
  col = mix(col, uObstacle, smoothstep(0.25, 0.75, m));
  o = vec4(col, 1.0);
}
`;

export interface FieldColors {
  zero: [number, number, number];
  crest: [number, number, number];
  trough: [number, number, number];
  obstacle: [number, number, number];
}

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
}

type Program = { prog: WebGLProgram; loc: Map<string, WebGLUniformLocation | null> };

/** Why the tank can't run here, or null if it can. */
export function unsupportedReason(gl: WebGL2RenderingContext | null): string | null {
  if (!gl) return 'This tab needs WebGL2, which this browser does not offer.';
  if (!gl.getExtension('EXT_color_buffer_float')) return 'This tab needs WebGL2 float rendering (EXT_color_buffer_float), which this browser does not offer.';
  return null;
}

export class GpuTank {
  readonly gl: WebGL2RenderingContext;
  width = 0;
  height = 0;
  nx = 0;
  ny = 0;
  steps = 0;
  incident: IncidentWave;
  private state: Target[] = [];
  private acc: Target[] = [];
  private mask: WebGLTexture | null = null;
  private glass: WebGLTexture | null = null;
  private glassBox: [number, number, number, number] = [1, 1, 0, 0];
  private cur = 0;
  private accCur = 0;
  private readonly velocity: Program;
  private readonly pressure: Program;
  private readonly accumulate: Program;
  private readonly display: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readBuf = new Float32Array(0);

  constructor(gl: WebGL2RenderingContext, width: number, height: number, lambdaCells: number) {
    this.gl = gl;
    gl.getExtension('EXT_color_buffer_float');
    this.velocity = this.program(VELOCITY);
    this.pressure = this.program(PRESSURE);
    this.accumulate = this.program(ACCUMULATE);
    this.display = this.program(DISPLAY);
    this.vao = gl.createVertexArray()!;
    this.incident = new IncidentWave(lambdaCells);
    this.resize(width, height);
  }

  get time(): number {
    return this.steps * COURANT;
  }

  /** Rebuild the grid for a visible field of width × height cells; restarts the waves. */
  resize(width: number, height: number): void {
    const gl = this.gl;
    this.width = width;
    this.height = height;
    this.nx = width + 2 * PML_CELLS;
    this.ny = height + 2 * PML_CELLS;
    for (const t of [...this.state, ...this.acc]) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
    if (this.mask) gl.deleteTexture(this.mask);
    if (this.glass) gl.deleteTexture(this.glass);
    this.state = [this.target(this.nx, this.ny), this.target(this.nx, this.ny)];
    this.acc = [this.target(height, 1), this.target(height, 1)];
    this.mask = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, this.nx, this.ny, 0, gl.RED, gl.FLOAT, new Float32Array(this.nx * this.ny));
    this.nearest();
    this.glass = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.glass);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, this.nx, this.ny, 0, gl.RED, gl.FLOAT, new Float32Array(this.nx * this.ny));
    this.nearest();
    this.glassBox = [1, 1, 0, 0];
    this.readBuf = new Float32Array(height * 4);
    this.restart();
  }

  /** Clear the field and send the first wavefront in again. */
  restart(): void {
    const gl = this.gl;
    this.steps = 0;
    this.incident.restart();
    for (const t of this.state) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    this.clearAccum();
  }

  /** Change the wavelength (cells); the new wave sweeps in from the left. Restarts if too many are in flight. */
  setLambda(lambdaCells: number): void {
    if (!this.incident.setLambda(lambdaCells, this.time, this.nx)) {
      this.incident = new IncidentWave(lambdaCells);
      this.restart();
    }
  }

  /** Obstruction coverage, nx × ny, row-major from the bottom. */
  setMask(mask: Float32Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.nx, this.ny, gl.RED, gl.FLOAT, mask);
  }

  /** Glass, nx × ny like the mask: the excess index n − 1 per cell (0 = none). */
  setGlass(glass: Float32Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.glass);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.nx, this.ny, gl.RED, gl.FLOAT, glass);
    this.glassBox = nonzeroBox(glass, this.nx, this.ny);
  }

  /** One full time step. */
  step(): void {
    const gl = this.gl;
    const t = this.time;
    this.incident.prune(t, this.nx);
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.nx, this.ny);
    this.pass(this.velocity, this.incident.uniforms(t));
    this.pass(this.pressure, this.incident.uniforms(t + COURANT / 2));
    this.steps++;
  }

  private pass(p: Program, comps: ComponentUniform[]): void {
    const gl = this.gl;
    const src = this.state[this.cur];
    const dst = this.state[1 - this.cur];
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.useProgram(p.prog);
    this.common(p, comps);
    this.bindTex(p, 'uState', 0, src.tex);
    this.bindTex(p, 'uMask', 1, this.mask!);
    this.bindTex(p, 'uGlass', 2, this.glass!);
    gl.uniform4i(this.u(p, 'uGlassBox'), ...this.glassBox);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.cur = 1 - this.cur;
  }

  /** Add weight · p² at column `col` (grid cells) to the screen accumulator, for every visible row. */
  accumulateScreen(col: number, weight: number): void {
    const gl = this.gl;
    const p = this.accumulate;
    const src = this.acc[this.accCur];
    const dst = this.acc[1 - this.accCur];
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, this.height, 1);
    gl.useProgram(p.prog);
    this.common(p, this.incident.uniforms(this.time));
    this.bindTex(p, 'uState', 0, this.state[this.cur].tex);
    this.bindTex(p, 'uAcc', 1, src.tex);
    gl.uniform1i(this.u(p, 'uCol'), col);
    gl.uniform1f(this.u(p, 'uWeight'), weight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.accCur = 1 - this.accCur;
  }

  /** The accumulated sums, one per visible row from the bottom (a fresh array). */
  readAccum(): Float32Array {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc[this.accCur].fbo);
    gl.readPixels(0, 0, this.height, 1, gl.RGBA, gl.FLOAT, this.readBuf);
    const out = new Float32Array(this.height);
    for (let k = 0; k < this.height; k++) out[k] = this.readBuf[4 * k];
    return out;
  }

  clearAccum(): void {
    const gl = this.gl;
    for (const t of this.acc) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  /** Draw the visible field to the default framebuffer (the canvas), w × h pixels. */
  render(w: number, h: number, colors: FieldColors, scale: number): void {
    const gl = this.gl;
    const p = this.display;
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
    this.common(p, this.incident.uniforms(this.time));
    this.bindTex(p, 'uState', 0, this.state[this.cur].tex);
    this.bindTex(p, 'uMask', 1, this.mask!);
    gl.uniform2f(this.u(p, 'uCanvas'), w, h);
    gl.uniform2f(this.u(p, 'uVisible'), this.width, this.height);
    gl.uniform3fv(this.u(p, 'uZero'), colors.zero);
    gl.uniform3fv(this.u(p, 'uCrest'), colors.crest);
    gl.uniform3fv(this.u(p, 'uTrough'), colors.trough);
    gl.uniform3fv(this.u(p, 'uObstacle'), colors.obstacle);
    gl.uniform1f(this.u(p, 'uScale'), scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------------------------------------------------------------- GL plumbing

  private common(p: Program, comps: ComponentUniform[]): void {
    const gl = this.gl;
    gl.uniform2i(this.u(p, 'uN'), this.nx, this.ny);
    gl.uniform1f(this.u(p, 'uDt'), COURANT);
    const a = new Float32Array(4 * MAX_COMPONENTS);
    const tr = new Float32Array(MAX_COMPONENTS);
    comps.slice(0, MAX_COMPONENTS).forEach((c, k) => {
      a.set([c.phase0, c.k, c.sOn, c.sOff], 4 * k);
      tr[k] = c.tr;
    });
    gl.uniform4fv(this.u(p, 'uComp[0]'), a);
    gl.uniform1fv(this.u(p, 'uTr[0]'), tr);
    gl.uniform1i(this.u(p, 'uCompN'), Math.min(comps.length, MAX_COMPONENTS));
  }

  private u(p: Program, name: string): WebGLUniformLocation | null {
    return p.loc.get(name) ?? null;
  }

  private bindTex(p: Program, name: string, unit: number, tex: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.u(p, name), unit);
  }

  private nearest(): void {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private target(w: number, h: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    this.nearest();
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Float render target is not supported');
    return { tex, fbo };
  }

  private program(frag: string): Program {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program: ${gl.getProgramInfoLog(prog)}`);
    const loc = new Map<string, WebGLUniformLocation | null>();
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    for (let k = 0; k < n; k++) {
      const info = gl.getActiveUniform(prog, k);
      if (info) loc.set(info.name, gl.getUniformLocation(prog, info.name));
    }
    return { prog, loc };
  }
}
