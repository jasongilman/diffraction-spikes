/**
 * The Springs lattice on the GPU (WebGL2): the scheme of scheme.ts, step for
 * step as the CPU twin (stepper.ts) does it, in fragment shaders over float
 * textures, and drawn from the same context with no readback.
 *
 * Textures (nx × ny): state RGBA32F ping-pong, r = px, g = py (the body
 * velocity, split for the PML), b = sx, a = sy (spring stretches); u R32F
 * ping-pong (displacement); mask R8 (clamped bodies, the frame included).
 * Each step is three passes: u from p (before p changes), the springs, then p.
 *
 * Drawing: Few draws every body as a disc and every spring as a bar
 * (instanced quads); Many and Lots draw the displacement as an image.
 *
 * The small GL helpers (program, target, unsupportedReason, the full-screen
 * triangle) are copied from waves/gpuSim.ts, so the Diffraction tab is
 * untouched.
 */
import { PML, PML_POWER, PML_SIGMA_MAX, gridSize, hitKappa, hitReach, lineKappa } from './scheme';

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

const COMMON = /* glsl */ `
uniform ivec2 uN;
uniform float uDt;
const float P = ${PML.toFixed(1)};
const float SIGMA_MAX = ${PML_SIGMA_MAX.toFixed(6)};
const float POW = ${PML_POWER.toFixed(1)};
float pmlSigma(float x, float n) {
  float d = max(max(P + 1.0 - x, x - (n - P - 2.0)), 0.0);
  if (d <= 0.0) return 0.0;
  return SIGMA_MAX * pow(min(d / P, 1.0), POW);
}
`;

const VERT = /* glsl */ `#version 300 es
void main() {
  // One triangle covering the viewport.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

/** u += dt · p, with p from before this step's update. */
const U_PASS = HEADER + COMMON + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uU;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  o = vec4(texelFetch(uU, c, 0).r + uDt * (s.r + s.g), 0.0, 0.0, 0.0);
}
`;

const SPRING_PASS = HEADER + COMMON + /* glsl */ `
uniform sampler2D uState;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  float pc = s.r + s.g;
  float sx = s.b;
  float sy = s.a;
  if (c.x + 1 < uN.x) {
    vec4 r = texelFetch(uState, c + ivec2(1, 0), 0);
    float a = pmlSigma(float(c.x) + 0.5, float(uN.x)) * uDt * 0.5;
    sx = ((1.0 - a) * s.b + uDt * (r.r + r.g - pc)) / (1.0 + a);
  }
  if (c.y + 1 < uN.y) {
    vec4 t = texelFetch(uState, c + ivec2(0, 1), 0);
    float a = pmlSigma(float(c.y) + 0.5, float(uN.y)) * uDt * 0.5;
    sy = ((1.0 - a) * s.a + uDt * (t.r + t.g - pc)) / (1.0 + a);
  }
  o = vec4(s.r, s.g, sx, sy);
}
`;

const BODY_PASS = HEADER + COMMON + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uMask;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  if (texelFetch(uMask, c, 0).r > 0.5) {
    o = vec4(0.0, 0.0, s.b, s.a);
    return;
  }
  float ax = pmlSigma(float(c.x), float(uN.x)) * uDt * 0.5;
  float ay = pmlSigma(float(c.y), float(uN.y)) * uDt * 0.5;
  float dsx = s.b - (c.x > 0 ? texelFetch(uState, c - ivec2(1, 0), 0).b : 0.0);
  float dsy = s.a - (c.y > 0 ? texelFetch(uState, c - ivec2(0, 1), 0).a : 0.0);
  float px = ((1.0 - ax) * s.r + uDt * dsx) / (1.0 + ax);
  float py = ((1.0 - ay) * s.g + uDt * dsy) / (1.0 + ay);
  o = vec4(px, py, s.b, s.a);
}
`;

/**
 * Put clamped bodies at rest at u = 0 (after the mask changes): p = 0, and
 * each spring's stretch moves by the displacement taken off its ends. Two
 * passes: this one (state, reading the old u), then PIN_U_PASS.
 */
const PIN_STATE_PASS = HEADER + COMMON + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uU;
uniform sampler2D uMask;
out vec4 o;
float z(ivec2 c) { return texelFetch(uMask, c, 0).r > 0.5 ? texelFetch(uU, c, 0).r : 0.0; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  float zc = z(c);
  if (c.x + 1 < uN.x) s.b += zc - z(c + ivec2(1, 0));
  if (c.y + 1 < uN.y) s.a += zc - z(c + ivec2(0, 1));
  if (texelFetch(uMask, c, 0).r > 0.5) s.rg = vec2(0.0);
  o = s;
}
`;

const PIN_U_PASS = HEADER + COMMON + /* glsl */ `
uniform sampler2D uU;
uniform sampler2D uMask;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  o = vec4(texelFetch(uMask, c, 0).r > 0.5 ? 0.0 : texelFetch(uU, c, 0).r, 0.0, 0.0, 0.0);
}
`;

/** A zero-mean kick to the body velocities: a hit at uCenter, or (uLine) a line source along column uCenter.x. */
const KICK_PASS = HEADER + COMMON + /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uMask;
uniform ivec2 uCenter;
uniform float uSigma;
uniform float uKappa;
uniform float uAmp;
uniform float uReach;
uniform bool uLine;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0);
  vec2 d = vec2(c - uCenter);
  if (uLine) d.y = 0.0;
  float k = 0.0;
  if (abs(d.x) <= uReach && abs(d.y) <= uReach && texelFetch(uMask, c, 0).r < 0.5) {
    float q = dot(d, d) / (2.0 * uSigma * uSigma);
    // 2D hat: (1 − q − κ)e^(−q); 1D: (1 − 2q − κ)e^(−q), with q = x²/2σ².
    k = uAmp * ((uLine ? 1.0 - 2.0 * q : 1.0 - q) - uKappa) * exp(-q);
  }
  o = uLine ? vec4(s.r + k, s.g, s.b, s.a) : vec4(s.r + 0.5 * k, s.g + 0.5 * k, s.b, s.a);
}
`;

const FIELD_DRAW = HEADER + COMMON + /* glsl */ `
uniform sampler2D uU;
uniform sampler2D uMask;
uniform vec2 uCanvas;
uniform float uVisible;   // n
uniform float uLo;        // first visible node
uniform vec3 uZero;
uniform vec3 uCrest;
uniform vec3 uTrough;
uniform vec3 uObstacle;
uniform float uScale;
out vec4 o;
float uAt(ivec2 c) { return texelFetch(uU, clamp(c, ivec2(0), uN - 1), 0).r; }
float mAt(ivec2 c) { return texelFetch(uMask, clamp(c, ivec2(0), uN - 1), 0).r; }
void main() {
  vec2 g = uLo + gl_FragCoord.xy / uCanvas * uVisible - 0.5;
  ivec2 i0 = ivec2(floor(g));
  vec2 t = g - vec2(i0);
  float u = mix(mix(uAt(i0), uAt(i0 + ivec2(1, 0)), t.x), mix(uAt(i0 + ivec2(0, 1)), uAt(i0 + ivec2(1, 1)), t.x), t.y);
  float m = mix(mix(mAt(i0), mAt(i0 + ivec2(1, 0)), t.x), mix(mAt(i0 + ivec2(0, 1)), mAt(i0 + ivec2(1, 1)), t.x), t.y);
  float v = clamp(u / uScale, -1.0, 1.0);
  vec3 col = v >= 0.0 ? mix(uZero, uCrest, v) : mix(uZero, uTrough, -v);
  col = mix(col, uObstacle, smoothstep(0.25, 0.75, m));
  o = vec4(col, 1.0);
}
`;

const BODY_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uU;
uniform sampler2D uMask;
uniform int uVisibleN;
uniform int uLo;
uniform float uRadius;    // in node spacings
out vec2 vLocal;
flat out float vU;
flat out float vClamped;
void main() {
  int i = gl_InstanceID % uVisibleN;
  int j = gl_InstanceID / uVisibleN;
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  ivec2 c = ivec2(uLo + i, uLo + j);
  vU = texelFetch(uU, c, 0).r;
  vClamped = texelFetch(uMask, c, 0).r;
  vLocal = corner;
  vec2 centre = (vec2(float(i), float(j)) + 0.5) / float(uVisibleN);
  vec2 pos = centre + corner * uRadius / float(uVisibleN);
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const BODY_FRAG = HEADER + /* glsl */ `
uniform vec3 uZero;
uniform vec3 uCrest;
uniform vec3 uTrough;
uniform vec3 uObstacle;
uniform vec3 uRim;
uniform float uScale;
uniform float uPx;        // radius in pixels
in vec2 vLocal;
flat in float vU;
flat in float vClamped;
out vec4 o;
void main() {
  if (vClamped > 0.5) {
    // A pin: a square in the obstacle colour.
    o = vec4(uObstacle, 1.0);
    return;
  }
  float r = length(vLocal);
  float aa = 1.0 / uPx;
  float alpha = 1.0 - smoothstep(1.0 - aa, 1.0, r);
  if (alpha <= 0.0) discard;
  float v = clamp(vU / uScale, -1.0, 1.0);
  vec3 col = v >= 0.0 ? mix(uZero, uCrest, v) : mix(uZero, uTrough, -v);
  float rim = smoothstep(1.0 - 2.5 * aa, 1.0 - 1.5 * aa, r);
  o = vec4(mix(col, uRim, rim), alpha);
}
`;

const SPRING_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uU;
uniform int uVisibleN;
uniform int uLo;
uniform float uWidth;     // in node spacings
out float vStretch;
void main() {
  int n = uVisibleN;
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
  ivec2 b = a + dir;
  vStretch = texelFetch(uU, b + uLo, 0).r - texelFetch(uU, a + uLo, 0).r;
  vec2 along = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1) * 2.0 - 1.0);
  vec2 pa = vec2(a) + 0.5;
  vec2 pd = vec2(dir);
  vec2 side = vec2(-pd.y, pd.x);
  vec2 p = (pa + pd * along.x + side * along.y * uWidth * 0.5) / float(n);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const SPRING_FRAG = HEADER + /* glsl */ `
uniform vec3 uRest;
uniform vec3 uTaut;
uniform float uScale;
in float vStretch;
out vec4 o;
void main() {
  o = vec4(mix(uRest, uTaut, clamp(abs(vStretch) / uScale, 0.0, 1.0)), 1.0);
}
`;

export interface LatticeColors {
  zero: [number, number, number];
  crest: [number, number, number];
  trough: [number, number, number];
  obstacle: [number, number, number];
  rim: [number, number, number];
  springRest: [number, number, number];
  springTaut: [number, number, number];
}

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
}

type Program = { prog: WebGLProgram; loc: Map<string, WebGLUniformLocation | null> };

/** Why the lattice can't run here, or null if it can. */
export function unsupportedReason(gl: WebGL2RenderingContext | null): string | null {
  if (!gl) return 'This tab needs WebGL2, which this browser does not offer.';
  if (!gl.getExtension('EXT_color_buffer_float')) return 'This tab needs WebGL2 float rendering (EXT_color_buffer_float), which this browser does not offer.';
  return null;
}

export class LatticeGpu {
  readonly gl: WebGL2RenderingContext;
  /** Visible bodies per side, and the simulated grid. */
  n = 0;
  nx = 0;
  dt = 0.5;
  steps = 0;
  private state: Target[] = [];
  private u: Target[] = [];
  private mask: WebGLTexture | null = null;
  private cur = 0;
  private uCur = 0;
  private readonly uPass: Program;
  private readonly springPass: Program;
  private readonly bodyPass: Program;
  private readonly kickPass: Program;
  private readonly pinStatePass: Program;
  private readonly pinUPass: Program;
  private readonly fieldDraw: Program;
  private readonly bodyDraw: Program;
  private readonly springDraw: Program;
  private readonly vao: WebGLVertexArrayObject;

  constructor(gl: WebGL2RenderingContext, n: number, dt: number) {
    this.gl = gl;
    gl.getExtension('EXT_color_buffer_float');
    this.uPass = this.program(VERT, U_PASS);
    this.springPass = this.program(VERT, SPRING_PASS);
    this.bodyPass = this.program(VERT, BODY_PASS);
    this.kickPass = this.program(VERT, KICK_PASS);
    this.pinStatePass = this.program(VERT, PIN_STATE_PASS);
    this.pinUPass = this.program(VERT, PIN_U_PASS);
    this.fieldDraw = this.program(VERT, FIELD_DRAW);
    this.bodyDraw = this.program(BODY_VERT, BODY_FRAG);
    this.springDraw = this.program(SPRING_VERT, SPRING_FRAG);
    this.vao = gl.createVertexArray()!;
    this.resize(n, dt);
  }

  get time(): number {
    return this.steps * this.dt;
  }

  /** First visible node on each axis. */
  get lo(): number {
    return PML + 1;
  }

  /** Rebuild for n × n visible bodies; the field starts calm. */
  resize(n: number, dt: number): void {
    const gl = this.gl;
    this.n = n;
    this.dt = dt;
    this.nx = gridSize(n);
    for (const t of [...this.state, ...this.u]) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
    if (this.mask) gl.deleteTexture(this.mask);
    this.state = [this.target(gl.RGBA32F, gl.RGBA), this.target(gl.RGBA32F, gl.RGBA)];
    this.u = [this.target(gl.R32F, gl.RED), this.target(gl.R32F, gl.RED)];
    this.mask = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.nx, this.nx, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(this.nx * this.nx));
    this.nearest();
    this.steps = 0;
    this.calm();
  }

  /** Zero every body's displacement and velocity and every spring's stretch. */
  calm(): void {
    const gl = this.gl;
    for (const t of [...this.state, ...this.u]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  /**
   * Clamped bodies over the whole grid (frame included), nx × nx, row-major
   * from the bottom: 255 clamped, 0 free. Bodies that become clamped are put
   * at rest at u = 0 (as CpuLattice.pin does), so a body clamped while it
   * moves is not held wherever it happened to be.
   */
  setMask(mask: Uint8Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.nx, this.nx, gl.RED, gl.UNSIGNED_BYTE, mask);
    this.pin();
  }

  private pin(): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    this.pass(this.pinStatePass, () => this.bindTex(this.pinStatePass, 'uU', 2, this.u[this.uCur].tex));
    const pu = this.pinUPass;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.u[1 - this.uCur].fbo);
    gl.useProgram(pu.prog);
    this.common(pu);
    this.bindTex(pu, 'uU', 0, this.u[this.uCur].tex);
    this.bindTex(pu, 'uMask', 1, this.mask!);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.uCur = 1 - this.uCur;
  }

  step(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.nx, this.nx);
    gl.disable(gl.BLEND);
    // u first: it needs p from before the update.
    const pu = this.uPass;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.u[1 - this.uCur].fbo);
    gl.useProgram(pu.prog);
    this.common(pu);
    this.bindTex(pu, 'uState', 0, this.state[this.cur].tex);
    this.bindTex(pu, 'uU', 1, this.u[this.uCur].tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.uCur = 1 - this.uCur;
    this.pass(this.springPass);
    this.pass(this.bodyPass);
    this.steps++;
  }

  /** Hit grid node (gi, gj): a zero-mean kick of amplitude a and width σ. */
  hit(gi: number, gj: number, a: number, sigma: number): void {
    this.kick(gi, gj, a, sigma, false);
  }

  /** A straight pulse from grid column gi, spanning every row (through the PML). */
  lineSource(gi: number, a: number, sigma: number): void {
    this.kick(gi, 0, a, sigma, true);
  }

  private kick(gi: number, gj: number, a: number, sigma: number, isLine: boolean): void {
    const gl = this.gl;
    const p = this.kickPass;
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.nx, this.nx);
    gl.disable(gl.BLEND);
    this.pass(p, () => {
      gl.uniform2i(this.loc(p, 'uCenter'), gi, gj);
      gl.uniform1f(this.loc(p, 'uSigma'), sigma);
      gl.uniform1f(this.loc(p, 'uKappa'), isLine ? lineKappa(sigma) : hitKappa(sigma));
      gl.uniform1f(this.loc(p, 'uAmp'), a);
      gl.uniform1f(this.loc(p, 'uReach'), hitReach(sigma));
      gl.uniform1i(this.loc(p, 'uLine'), isLine ? 1 : 0);
    });
  }

  /** Draw the visible field as an image, w × h pixels. */
  drawField(w: number, h: number, colors: LatticeColors, scale: number): void {
    const gl = this.gl;
    const p = this.fieldDraw;
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(p.prog);
    this.common(p);
    this.bindTex(p, 'uU', 0, this.u[this.uCur].tex);
    this.bindTex(p, 'uMask', 1, this.mask!);
    gl.uniform2f(this.loc(p, 'uCanvas'), w, h);
    gl.uniform1f(this.loc(p, 'uVisible'), this.n);
    gl.uniform1f(this.loc(p, 'uLo'), this.lo);
    gl.uniform3fv(this.loc(p, 'uZero'), colors.zero);
    gl.uniform3fv(this.loc(p, 'uCrest'), colors.crest);
    gl.uniform3fv(this.loc(p, 'uTrough'), colors.trough);
    gl.uniform3fv(this.loc(p, 'uObstacle'), colors.obstacle);
    gl.uniform1f(this.loc(p, 'uScale'), scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Draw every visible body as a disc (a square pin if clamped) and every spring as a bar. */
  drawBodies(w: number, h: number, colors: LatticeColors, scale: number): void {
    const gl = this.gl;
    const n = this.n;
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(colors.zero[0], colors.zero[1], colors.zero[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const spacing = Math.min(w, h) / n;

    const s = this.springDraw;
    gl.disable(gl.BLEND);
    gl.useProgram(s.prog);
    this.bindTex(s, 'uU', 0, this.u[this.uCur].tex);
    gl.uniform1i(this.loc(s, 'uVisibleN'), n);
    gl.uniform1i(this.loc(s, 'uLo'), this.lo);
    gl.uniform1f(this.loc(s, 'uWidth'), Math.max(0.1, 2 / spacing));
    gl.uniform3fv(this.loc(s, 'uRest'), colors.springRest);
    gl.uniform3fv(this.loc(s, 'uTaut'), colors.springTaut);
    gl.uniform1f(this.loc(s, 'uScale'), scale * 0.5);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2 * (n + 1) * n);

    const b = this.bodyDraw;
    const radius = 0.34;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(b.prog);
    this.bindTex(b, 'uU', 0, this.u[this.uCur].tex);
    this.bindTex(b, 'uMask', 1, this.mask!);
    gl.uniform1i(this.loc(b, 'uVisibleN'), n);
    gl.uniform1i(this.loc(b, 'uLo'), this.lo);
    gl.uniform1f(this.loc(b, 'uRadius'), radius);
    gl.uniform1f(this.loc(b, 'uPx'), Math.max(1, radius * spacing));
    gl.uniform3fv(this.loc(b, 'uZero'), colors.zero);
    gl.uniform3fv(this.loc(b, 'uCrest'), colors.crest);
    gl.uniform3fv(this.loc(b, 'uTrough'), colors.trough);
    gl.uniform3fv(this.loc(b, 'uObstacle'), colors.obstacle);
    gl.uniform3fv(this.loc(b, 'uRim'), colors.rim);
    gl.uniform1f(this.loc(b, 'uScale'), scale);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n * n);
    gl.disable(gl.BLEND);
  }

  // ---------------------------------------------------------------- GL plumbing (copied from waves/gpuSim.ts)

  /** Run a full-grid pass from the current state into the other, then swap. */
  private pass(p: Program, extra?: () => void): void {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.nx, this.nx);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.state[1 - this.cur].fbo);
    gl.useProgram(p.prog);
    this.common(p);
    this.bindTex(p, 'uState', 0, this.state[this.cur].tex);
    this.bindTex(p, 'uMask', 1, this.mask!);
    extra?.();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.cur = 1 - this.cur;
  }

  private common(p: Program): void {
    const gl = this.gl;
    gl.uniform2i(this.loc(p, 'uN'), this.nx, this.nx);
    gl.uniform1f(this.loc(p, 'uDt'), this.dt);
  }

  private loc(p: Program, name: string): WebGLUniformLocation | null {
    return p.loc.get(name) ?? null;
  }

  private bindTex(p: Program, name: string, unit: number, tex: WebGLTexture): void {
    const gl = this.gl;
    const l = this.loc(p, name);
    if (l === null) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(l, unit);
  }

  private nearest(): void {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private target(internal: number, format: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, this.nx, this.nx, 0, format, gl.FLOAT, null);
    this.nearest();
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Float render target is not supported');
    return { tex, fbo };
  }

  private program(vert: string, frag: string): Program {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(s)}`);
      return s;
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
