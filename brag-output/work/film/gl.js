// Small offline WebGL2 renderer: every output frame is the average of many sub-frames, each with its own
// moment in time, lens position, pixel offset, key-light point and sky direction. That gives real motion blur,
// depth of field, soft shadows and sky occlusion out of plain rasterisation.
'use strict';
const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]), norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k],
};
const M = {
  id: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
  t: (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
  s: (x, y = x, z = x) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
  rx: a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; },
  ry: a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; },
  rz: a => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; },
  chain: (...m) => m.reduce((a, b) => M.mul(a, b)),
  basis: (x, y, z) => [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, 0, 0, 0, 1], // world -> view rotation
  frustum: (l, r, b, t, n, f) => [2 * n / (r - l), 0, 0, 0, 0, 2 * n / (t - b), 0, 0, (r + l) / (r - l), (t + b) / (t - b), -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0],
  ortho: (w, h, n, f) => [2 / w, 0, 0, 0, 0, 2 / h, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1],
};

const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DShadow; precision highp sampler2DArray;
`;
// one centreline sample of the strip = 4 texels: (pos, front u) (ruling, half height up) (tangent, half height down) (segment, ink state, text scale, spare)
const STRIP = `
uniform sampler2D uStrip; uniform int uN; uniform float uThick;
struct SV { vec3 p; vec3 n; float s; float v; vec4 aux; int face; };
SV strip(int id) {
  int quad = id / 6, k = id % 6; int face = quad % 4, i = quad / 4;
  int a = (k == 1 || k == 2 || k == 4) ? 1 : 0;      // along
  int b = (k == 2 || k == 4 || k == 5) ? 1 : 0;      // across
  int c = i + a;
  vec4 P = texelFetch(uStrip, ivec2(c, 0), 0), R = texelFetch(uStrip, ivec2(c, 1), 0), T = texelFetch(uStrip, ivec2(c, 2), 0);
  vec3 N = normalize(cross(T.xyz, R.xyz));
  SV o; o.s = P.w; o.aux = texelFetch(uStrip, ivec2(c, 3), 0); o.face = face;
  float top = R.w, bot = -T.w, h = uThick * .5;
  if (face == 0) { o.v = b == 1 ? top : bot; o.p = P.xyz + R.xyz * o.v + N * h; o.n = N; }
  else if (face == 1) { o.v = b == 1 ? top : bot; o.p = P.xyz + R.xyz * o.v - N * h; o.n = -N; }
  else if (face == 2) { o.v = top; o.p = P.xyz + R.xyz * top + N * (b == 1 ? h : -h); o.n = R.xyz; }
  else { o.v = bot; o.p = P.xyz + R.xyz * bot + N * (b == 1 ? h : -h); o.n = -R.xyz; }
  return o;
}`;
const WORLD = `
uniform vec4 uW[6];      // colour, brightness of each world
uniform vec4 uWave[6];   // centre xz, radius, softness: world k covers what its wave has reached
uniform int uNW;
const float HZ = 24.;   // the wave's distance at the horizon; past it the wave climbs the sky
vec4 worldAt(vec3 p, float sky, out float crest) {
  vec4 w = uW[0]; crest = 0.;
  for (int k = 1; k < uNW; k++) {
    vec3 q = vec3(p.x - uWave[k].x, p.y * .8, p.z - uWave[k].y); float r = uWave[k].z, az = sin(atan(q.z, q.x) * 9.), d, wob, sf;
    if (sky < 0.) { float l = length(q); d = HZ * (1. - exp(-l / HZ)); wob = (az * .012 * min(r, 14.) + sin(d * 1.3) * .05) * exp(-max(p.y, 0.) * .5); sf = uWave[k].w * (1. + max(p.y - 1., 0.) * .35); }
    else { d = HZ + 75. * sky; wob = az * smoothstep(0., .08, sky); sf = uWave[k].w * (1. + 12. * smoothstep(0., .1, sky)); }
    float m = smoothstep(sf, -sf, d - r + wob);
    w = mix(w, uW[k], m); crest = max(crest * (1. - m), exp(-pow((d - r + wob) / (sf * 2.2 + .02), 2.)) * step(.01, r));
  }
  return w;
}
vec4 world(vec3 p, out float crest) { return worldAt(p, -1., crest); }
`;
const LIGHT = `
uniform sampler2DShadow uShK, uShS; uniform mat4 uMK, uMS; uniform vec3 uK, uS, uCam; uniform float uKey, uSky, uFill;
uniform vec4 uPt; uniform vec3 uPtC; uniform float uFog; uniform vec3 uFocus;
float shK(vec3 p) { vec4 q = uMK * vec4(p, 1.); vec3 c = q.xyz * .5 + .5; return (any(lessThan(c, vec3(.002))) || any(greaterThan(c, vec3(.998)))) ? 1. : texture(uShK, c); }
float shS(vec3 p) { vec4 q = uMS * vec4(p, 1.); vec3 c = q.xyz * .5 + .5; return (any(lessThan(c, vec3(.002))) || any(greaterThan(c, vec3(.998)))) ? 1. : texture(uShS, c); }
vec3 point(vec3 p, vec3 n, float wrap) { vec3 d = uPt.xyz - p; float r2 = dot(d, d); float l = max((dot(n, d) / sqrt(r2) + wrap) / (1. + wrap), 0.); return uPtC * uPt.w * l / (1. + r2 * .22); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float fibre(vec2 p) { return (noise(p * 38.) * .5 + noise(p * vec2(90., 21.)) * .3 + noise(p * 170.) * .2) - .5; }
// matte paper: key, sky, light thrown back by the coloured floor, light that shines through a thin sheet
vec3 paper(vec3 p, vec3 n, vec3 alb, vec4 w, float thin) {
  float nl = dot(n, uK);
  float k = max(nl, 0.) * shK(p + n * .02 + uK * .01);
  float through = thin * max(-nl, 0.) * shK(p - n * .06 + uK * .04);
  float ns = dot(n, uS);
  float s = (max(ns, 0.) + thin * .5 * max(-ns, 0.)) * shS(p + sign(ns) * n * .03 + uS * .02);
  float low = exp(-max(p.y, 0.) * .30);
  vec3 bounce = w.rgb * (.5 - .5 * n.y) * (.12 + .88 * low * low) * uFill * .8 + mix(vec3(1.), w.rgb, .5) * .13;
  vec3 c = alb * (vec3(1., .985, .96) * k * uKey * 1.22 + vec3(.95, .975, 1.) * s * uSky + bounce) * w.a;
  c += alb * mix(vec3(1.), w.rgb, .15) * through * uKey * w.a * vec3(1., .93, .84);
  return c + alb * point(p, n, .25 + thin * .9);
}`;

const BG = `
vec3 backdrop(vec4 w, vec3 dir) { return w.rgb * (1. - .10 * smoothstep(.0, .55, dir.y)) ; }`;
const VMESH = `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aU; uniform mat4 uModel, uVP; out vec3 vP, vN; out vec2 vU;
void main() { vec4 p = uModel * vec4(aP, 1.); vP = p.xyz; vN = mat3(uModel) * aN; vU = aU; gl_Position = uVP * p; }`;
const FDEPTH = COMMON + `out vec4 o; void main() { o = vec4(1.); }`;
const VFULL = COMMON + `out vec2 vQ; void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vQ = p; gl_Position = vec4(p * 2. - 1., .99999, 1.); }`;

const PROGS = {
  strip: [COMMON + STRIP + `uniform mat4 uVP; out vec3 vP, vN; out float vS, vV; out vec4 vAs; flat out int vSeg, vFace;
    void main() { SV s = strip(gl_VertexID); vP = s.p; vN = s.n; vS = s.s; vV = s.v; vAs = s.aux; vSeg = int(floor(s.aux.x + .5)); vFace = s.face; gl_Position = uVP * vec4(s.p, 1.); }`,
  COMMON + WORLD + LIGHT + `in vec3 vP, vN; in float vS, vV; in vec4 vAs; flat in int vSeg, vFace; uniform sampler2DArray uText; uniform vec4 uSeg[4]; uniform vec3 uInk[4]; uniform float uBias, uBack; uniform vec3 uBackC; out vec4 o;
    void main() {
      vec3 n = normalize(vN); float cr; vec4 w = world(vP, cr);
      vec3 alb = vec3(.96, .95, .93) * (1. + fibre(vec2(vS, vV)) * .045);
      if (vFace == 1) alb = mix(alb, uBackC, uBack);
      vec4 sg = uSeg[max(vSeg, 0)]; float u = (vS - sg.x) / sg.y, v = .5 - vV / vAs.z; bool arabic = sg.z > .5;
      vec3 t = texture(uText, vec3((arabic ? 1. - u : u) * sg.w, v, float(max(vSeg, 0))), uBias).rgb;
      if (vSeg >= 0 && (arabic ? vFace == 1 : vFace == 0) && u > 0. && u < 1. && v > .01 && v < .99) { float c = vAs.y; alb = mix(alb, mix(uInk[vSeg], vec3(.018, .016, .02), c), max(t.r, t.g * (1. - c))); }
      o = vec4(paper(vP, n, alb, w, .38), 1.);
    }`],
  stripD: [COMMON + STRIP + `uniform mat4 uVP; void main() { gl_Position = uVP * vec4(strip(gl_VertexID).p, 1.); }`, FDEPTH],
  mesh: [COMMON + VMESH, COMMON + WORLD + LIGHT + `in vec3 vP, vN; in vec2 vU; uniform sampler2D uAtlas; uniform float uTexOn, uThin, uBias; uniform vec3 uAlb, uEmit; out vec4 o;
    void main() { vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; float cr; vec4 w = world(vP, cr); vec3 a = uAlb;
      if (uTexOn > .5 && vU.x >= 0.) { a = texture(uAtlas, vU, uBias).rgb; a = mix(a / 12.92, pow((a + .055) / 1.055, vec3(2.4)), step(.04045, a)); }
      a *= 1. + fibre(vP.xy * .9 + vP.zx * .7) * .04;
      o = vec4(paper(vP, n, a, w, uThin) + uEmit * (uTexOn > .5 ? a : vec3(1.)), 1.); }`],
  meshD: [COMMON + VMESH, FDEPTH],
  ground: [COMMON + `uniform mat4 uVP; uniform vec3 uFocus; out vec3 vP; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vP = vec3(uFocus.x + q.x * 120., 0., uFocus.z + q.y * 120.); gl_Position = uVP * vec4(vP, 1.); }`,
  COMMON + WORLD + LIGHT + BG + `in vec3 vP; uniform sampler2D uDecal; uniform vec4 uDecR; uniform float uDecA; uniform vec2 uDecP; out vec4 o;
    void main() { float cr; vec4 w = world(vP, cr); vec3 n = vec3(0, 1, 0);
      float f = fibre(vP.xz * .6) * .5 + (noise(vP.xz * 1.7) - .5) * .25;
      n = normalize(n + vec3(f, 0., noise(vP.zx * 23.) - .5) * .05);
      vec3 q = vP + vec3(0, .012, 0); float lit = max(dot(n, uK), 0.) * uKey * shK(q) + max(dot(n, uS), 0.) * uSky * shS(q);
      vec3 a = w.rgb * (1. + f * .03);
      vec2 d = (vP.xz - uDecR.xy) / uDecR.zw; float ink = 0.;
      if (uDecA > 0. && all(greaterThan(d, vec2(0.))) && all(lessThan(d, vec2(1.)))) ink = texture(uDecal, d).r * uDecA * step(d.x, d.y < .42 ? uDecP.x : uDecP.y);
      vec3 c = mix(a, vec3(.97, .96, .94), ink) * lit;
      c += point(vP, n, 0.) * mix(w.rgb + .035, vec3(.9), ink);
      c += cr * .22 * mix(w.rgb, vec3(1.), .55);
      vec3 dir = normalize(vP - uCam); float dist = length(vP.xz - uFocus.xz);
      o = vec4(mix(c, backdrop(w, dir), smoothstep(uFog * .4, uFog, dist)), 1.); }`],
  back: [VFULL, COMMON + WORLD + BG + `in vec2 vQ; uniform vec3 uCam, uX, uY, uZ; uniform vec2 uTan; uniform float uFar; out vec4 o;
    void main() { vec2 q = vQ * 2. - 1.; vec3 d = normalize(uX * q.x * uTan.x + uY * q.y * uTan.y - uZ); float cr; vec4 w = worldAt(uCam + d * uFar, max(d.y, 0.), cr); o = vec4(backdrop(w, d) + cr * .22 * mix(w.rgb, vec3(1.), .55), 1.); }`],
  relief: [COMMON + `uniform mat4 uModel, uVP; uniform sampler2DArray uRel; uniform vec3 uFr; uniform float uDepth; uniform int uG; out vec3 vP; out vec2 vU; out mat3 vB;
    void main() { int q = gl_VertexID / 6, k = gl_VertexID % 6; ivec2 c = ivec2(q % uG, q / uG) + ivec2((k == 1 || k == 2 || k == 4) ? 1 : 0, (k == 2 || k == 4 || k == 5) ? 1 : 0);
      vec2 u = vec2(c) / float(uG); vU = vec2(u.x, 1. - u.y);
      float d = mix(textureLod(uRel, vec3(vU, uFr.x), 2.).g, textureLod(uRel, vec3(vU, uFr.y), 2.).g, uFr.z) * 1.1;
      vec2 e = smoothstep(vec2(0.), vec2(.12), u) * smoothstep(vec2(0.), vec2(.12), 1. - u);
      vec4 p = uModel * vec4(u - .5, d * uDepth * e.x * e.y, 1.); vP = p.xyz; vB = mat3(uModel); gl_Position = uVP * p; }`,
  COMMON + WORLD + LIGHT + BG + `in vec3 vP; in vec2 vU; in mat3 vB; uniform sampler2DArray uRel; uniform vec3 uFr; uniform float uVis, uLift, uBias, uGlow; out vec4 o;
    void main() { vec4 t = mix(texture(uRel, vec3(vU, uFr.x), uBias), texture(uRel, vec3(vU, uFr.y), uBias), uFr.z); float cr; vec4 w = world(vP, cr);
      float L = t.r * 1.35, d = t.g * 1.1; vec2 nn = t.ba * 2. - 1.; vec3 n = normalize(vec3(nn, sqrt(max(1. - dot(nn, nn), .05))));
      vec3 nx = normalize(vB[0]), ny = normalize(vB[1]), nz = normalize(vB[2]); vec3 N = normalize(nx * n.x + ny * n.y + nz * n.z);
      vec2 e = smoothstep(vec2(0.), vec2(.10), vU) * smoothstep(vec2(0.), vec2(.10), 1. - vU); float m = e.x * e.y * uVis;
      float body = smoothstep(.05, .30, d);
      float ratio = max(dot(N, uK), 0.) / max(dot(nz, uK), .15);
      float sh = mix(1., pow(L, 1.9) * mix(1., ratio, .55), body);
      vec3 base = mix(w.rgb, vec3(1., .96, .9), uLift * body * smoothstep(.55, 1.15, sh));
      vec3 c = base * mix(pow(w.rgb + .02, vec3(.45)), vec3(1.), clamp(sh, 0., 1.)) * sh;
      c += point(vP, N, .1) * vec3(.80, .76, .72) * pow(L, 1.6) * uGlow * smoothstep(.10, .42, d);
      vec3 dir = normalize(vP - uCam);
      o = vec4(c + cr * .22 * mix(w.rgb, vec3(1.), .55), m * smoothstep(.02, .16, d)); }`],
  down: [VFULL, COMMON + `in vec2 vQ; uniform sampler2D uT; uniform float uK, uTh; uniform vec2 uD; out vec4 o; void main() { vec3 c = vec3(0.); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += texture(uT, vQ + vec2(x, y) * uD).rgb; c *= uK / 9.; o = vec4(max(c - uTh, 0.), 1.); }`],
  copy: [VFULL, COMMON + `uniform sampler2D uT; out vec4 o; void main() { o = vec4(texelFetch(uT, ivec2(gl_FragCoord.xy), 0).rgb, 1.); }`],
  blur: [VFULL, COMMON + `in vec2 vQ; uniform sampler2D uT; uniform vec2 uD; out vec4 o; void main() { vec3 c = vec3(0.); float s = 0.; for (int i = -14; i <= 14; i++) { float g = exp(-float(i * i) / 70.); c += texture(uT, vQ + uD * float(i)).rgb * g; s += g; } o = vec4(c / s, 1.); }`],
  post: [VFULL, COMMON + `in vec2 vQ; uniform sampler2D uT, uB; uniform float uK, uTime, uBloom, uVig, uExp; out vec4 o;
    float h(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
    vec3 shoulder(vec3 x) { vec3 a = min(x, vec3(.8)); vec3 b = max(x - .8, 0.); return a + .2 * (1. - exp(-b / .2)); }
    void main() { vec3 c = texture(uT, vQ).rgb * uK * uExp + texture(uB, vQ).rgb * uBloom; vec2 q = vQ - .5; c *= 1. - uVig * smoothstep(.18, .75, length(q * vec2(1.1, 1.)));
      c = shoulder(c); c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, c));
      vec2 px = floor(gl_FragCoord.xy); float g = h(vec3(px, uTime * 60.)) + h(vec3(px + 71., uTime * 60. + 9.)) - 1.; o = vec4(c + g * .011, 1.); }`],
};

class Renderer {
  constructor(canvas, W, H) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: false });
    gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_float_blend'); gl.getExtension('OES_texture_float_linear');
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic'); this.W = W; this.H = H; canvas.width = W; canvas.height = H;
    this.p = {}; for (const k in PROGS) this.p[k] = this.prog(k, ...PROGS[k]);
    this.empty = gl.createVertexArray();
    this.SM = 2048; this.shK = this.shadow(); this.shS = this.shadow();
    this.acc = this.target(W, H, gl.RGBA32F, true); this.b1 = this.target(W >> 2, H >> 2, gl.RGBA16F); this.b2 = this.target(W >> 2, H >> 2, gl.RGBA16F);
    this.strip = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.strip); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 4096, 4); this.near(gl.TEXTURE_2D);
  }
  prog(name, v, f) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(name + ': ' + gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(name + ': ' + gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace('[0]', '')] = { l: gl.getUniformLocation(p, a.name), t: a.type }; }
    return { p, u, name };
  }
  use(name, vals) { const gl = this.gl, P = this.p[name]; if (this.cur !== P) { gl.useProgram(P.p); this.cur = P; } for (const k in vals) this.set(P, k, vals[k]); return P; }
  set(P, k, v) {
    const gl = this.gl, u = P.u[k]; if (!u || v === undefined) return;
    switch (u.t) {
      case gl.FLOAT: gl.uniform1f(u.l, v); break; case gl.INT: gl.uniform1i(u.l, v); break; case gl.FLOAT_VEC2: gl.uniform2fv(u.l, v); break;
      case gl.FLOAT_VEC3: gl.uniform3fv(u.l, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(u.l, v); break; case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.l, false, v); break;
      default: { const i = { uShK: 0, uShS: 1, uStrip: 2, uText: 3, uAtlas: 4, uRel: 5, uDecal: 6, uT: 7, uB: 8 }[k]; const tgt = u.t === gl.SAMPLER_2D_ARRAY ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D; gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(tgt, v); gl.uniform1i(u.l, i); }
    }
  }
  near(t) { const gl = this.gl; gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.NEAREST); this.clamp(t); }
  clamp(t) { const gl = this.gl; gl.texParameteri(t, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
  smooth(t) { const gl = this.gl; gl.generateMipmap(t); gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.LINEAR); this.clamp(t); if (this.aniso) gl.texParameterf(t, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4); }
  shadow() {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.SM, this.SM);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); this.clamp(gl.TEXTURE_2D);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.drawBuffers([gl.NONE]); return { t, f };
  }
  target(w, h, fmt, depth) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); this.clamp(gl.TEXTURE_2D);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  scratch() { // one sub-frame is drawn here with a depth buffer, then added to the sum
    if (!this.sub) { const gl = this.gl; this.sub = this.target(this.W, this.H, gl.RGBA16F); const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.W, this.H); gl.bindFramebuffer(gl.FRAMEBUFFER, this.sub.f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d); }
    return this.sub;
  }
  canvasTex(c) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c); this.smooth(gl.TEXTURE_2D); return t; }
  arrayTex(list, w, h) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h, list.length); list.forEach((d, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, d)); this.smooth(gl.TEXTURE_2D_ARRAY); return t; }
  mesh(g) { const gl = this.gl, v = gl.createVertexArray(); gl.bindVertexArray(v); const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.STATIC_DRAW); for (const [i, n, o] of [[0, 3, 0], [1, 3, 12], [2, 2, 24]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 32, o); } gl.bindVertexArray(null); return { v, n: g.length / 8 }; }

  // sc(i) gives the scene at sub-frame i
  frame(N, sc, post) {
    const gl = this.gl; const sub = this.scratch();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc.f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    for (let i = 0; i < N; i++) {
      const s = sc(i); this.upload(s);
      const mk = this.lightView(s.K, s.lc, s.lr), ms = this.lightView(s.S, s.lc, s.lr);
      this.depth(this.shK, mk, s); this.depth(this.shS, ms, s);
      const c = s.cam, z = V.norm(V.sub(c.eye, c.at)), x = V.norm(V.cross(c.up || [0, 1, 0], z)), y = V.cross(z, x);
      const n = .3, f = 400, th = Math.tan(c.fov * Math.PI / 360), tw = th * this.W / this.H, F = V.len(V.sub(c.eye, c.at)) * (c.focus || 1);
      const eye = V.add(c.eye, V.add(V.mul(x, c.lens[0] * c.ap), V.mul(y, c.lens[1] * c.ap)));
      const dx = -c.lens[0] * c.ap * n / F + (c.px[0] * 2 / this.W) * tw * n + (c.shift ? c.shift[0] : 0) * tw * n, dy = -c.lens[1] * c.ap * n / F + (c.px[1] * 2 / this.H) * th * n + (c.shift ? c.shift[1] : 0) * th * n;
      const P = M.frustum(-tw * n + dx, tw * n + dx, -th * n + dy, th * n + dy, n, f), VP = M.mul(P, M.mul(M.basis(x, y, z), M.t(-eye[0], -eye[1], -eye[2])));
      gl.bindFramebuffer(gl.FRAMEBUFFER, sub.f); gl.viewport(0, 0, this.W, this.H); gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND);
      const G = { uVP: VP, uCam: eye, uShK: this.shK.t, uShS: this.shS.t, uMK: mk, uMS: ms, uK: s.K, uS: s.S, uKey: s.key, uSky: s.sky * 2, uFill: s.fill, uPt: s.pt, uPtC: s.ptC, uW: s.W, uWave: s.wave, uNW: s.nW, uFog: s.fog, uFocus: s.focus, uBias: s.bias };
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(this.empty);
      if (s.strip) { this.use('strip', { ...G, uStrip: this.strip, uN: s.nS, uThick: s.thick, uText: s.text, uSeg: s.seg, uInk: s.ink, uBack: s.back, uBackC: s.backC }); gl.drawArrays(gl.TRIANGLES, 0, (s.nS - 1) * 24); }
      for (const m of s.meshes) { this.use('mesh', { ...G, uModel: m.m, uAtlas: s.atlas, uTexOn: m.tex ? 1 : 0, uThin: m.thin || 0, uAlb: m.alb || [.96, .95, .93], uEmit: m.emit || [0, 0, 0] }); gl.bindVertexArray(m.g.v); gl.drawArrays(gl.TRIANGLES, 0, m.g.n); }
      gl.bindVertexArray(this.empty);
      this.use('ground', { ...G, uDecal: s.decal, uDecR: s.decR, uDecA: s.decA, uDecP: s.decP }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      this.use('back', { uCam: eye, uX: x, uY: y, uZ: z, uTan: [tw, th], uFar: 45, uW: s.W, uWave: s.wave, uNW: s.nW }); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      for (const r of s.reliefs) { const gr = r.grid || 120; this.use('relief', { ...G, uModel: r.m, uRel: r.tex, uFr: r.fr, uDepth: 1, uG: gr, uVis: r.vis, uLift: r.lift, uGlow: r.glow || 0, uBias: s.bias + (r.bias || 0) }); gl.drawArrays(gl.TRIANGLES, 0, gr * gr * 6); }
      gl.depthMask(true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc.f); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      this.use('copy', { uT: sub.t }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(this.empty); const b1 = this.b1, b2 = this.b2; gl.viewport(0, 0, b1.w, b1.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, b1.f); this.use('down', { uT: this.acc.t, uK: 1 / N, uTh: post.th, uD: [1.3 / this.W, 1.3 / this.H] }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (let k = 0; k < 2; k++) { gl.bindFramebuffer(gl.FRAMEBUFFER, b2.f); this.use('blur', { uT: b1.t, uD: [(1 + k * 1.7) / b1.w, 0] }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindFramebuffer(gl.FRAMEBUFFER, b1.f); this.use('blur', { uT: b2.t, uD: [0, (1 + k * 1.7) / b1.h] }); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.W, this.H); this.use('post', { uT: this.acc.t, uB: b1.t, uK: 1 / N, uTime: post.t, uBloom: post.bloom, uVig: post.vig, uExp: post.exp }); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  upload(s) { const gl = this.gl; gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.strip); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4096, 4, gl.RGBA, gl.FLOAT, s.stripData); }
  lightView(d, c, r) { const z = d, x = V.norm(V.cross(Math.abs(z[1]) > .98 ? [0, 0, 1] : [0, 1, 0], z)), y = V.cross(z, x), e = V.add(c, V.mul(z, 60)); return M.mul(M.ortho(2 * r, 2 * r, 1, 120), M.mul(M.basis(x, y, z), M.t(-e[0], -e[1], -e[2]))); }
  depth(sh, m, s) {
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, sh.f); gl.viewport(0, 0, this.SM, this.SM); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2.);
    // a texture may not be read and written at once
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
    if (s.strip) { this.use('stripD', { uVP: m, uStrip: this.strip, uN: s.nS, uThick: s.thick }); gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLES, 0, (s.nS - 1) * 24); }
    for (const o of s.meshes) if (!o.noShadow) { this.use('meshD', { uVP: m, uModel: o.m }); gl.bindVertexArray(o.g.v); gl.drawArrays(gl.TRIANGLES, 0, o.g.n); }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
}
