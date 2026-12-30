// The film: everything on screen as a pure function of time.
'use strict';
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, k) => a + (b - a) * k, sat = clamp;
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const E = {
  io: t => { t = clamp(t); return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }, o: t => 1 - Math.pow(1 - clamp(t), 3), o5: t => 1 - Math.pow(1 - clamp(t), 5), i: t => Math.pow(clamp(t), 3),
  back: t => { t = clamp(t); const c = 1.5; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
  spring: (t, f = 3.2, d = 5) => t <= 0 ? 0 : 1 - Math.exp(-d * t) * Math.cos(2 * Math.PI * f * t),
};
const lin = h => [1, 3, 5].map(i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); });
// smooth curve through keys [[t, v, v...], ...] (monotone cubic, so it never overshoots)
function keys(K) {
  const n = K.length, D = K[0].length - 1, m = [];
  for (let d = 1; d <= D; d++) {
    const s = [], g = []; for (let i = 0; i < n - 1; i++) s.push((K[i + 1][d] - K[i][d]) / (K[i + 1][0] - K[i][0]));
    for (let i = 0; i < n; i++) g.push(i === 0 || i === n - 1 ? 0 : s[i - 1] * s[i] <= 0 ? 0 : 2 * s[i - 1] * s[i] / (s[i - 1] + s[i])); m.push(g);
  }
  return t => {
    if (t <= K[0][0]) return K[0].slice(1); if (t >= K[n - 1][0]) return K[n - 1].slice(1);
    let i = 0; while (t > K[i + 1][0]) i++; const h = K[i + 1][0] - K[i][0], u = (t - K[i][0]) / h, u2 = u * u, u3 = u2 * u;
    return m.map((g, d) => K[i][d + 1] * (2 * u3 - 3 * u2 + 1) + g[i] * h * (u3 - 2 * u2 + u) + K[i + 1][d + 1] * (-2 * u3 + 3 * u2) + g[i + 1] * h * (u3 - u2));
  };
}

// ---------- meshes: position, normal, uv
function roundRect(w, h, r, n = 7) { const p = []; for (const [cx, cy, a] of [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 1], [-w / 2 + r, -h / 2 + r, 2], [w / 2 - r, -h / 2 + r, 3]]) for (let i = 0; i <= n; i++) { const t = (a + i / n) * Math.PI / 2; p.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); } return p; }
// a flat shape with thickness and a small bevel; its front looks to +z and carries the picture
function slab(poly, depth, bevel, uv) {
  const g = [], n = poly.length, push = (p, m, u) => g.push(...p, ...m, ...(u || [-1, -1]));
  const nrm = poly.map((p, i) => { const a = poly[(i + n - 1) % n], b = poly[(i + 1) % n]; const x = b[1] - a[1], y = a[0] - b[0], l = Math.hypot(x, y) || 1; return [x / l, y / l]; });
  const U = p => uv ? [uv[0] + (p[0] - uv[4]) / uv[6] * uv[2], uv[1] + (uv[5] - p[1]) / uv[7] * uv[3]] : [-1, -1];
  const inn = poly.map((p, i) => [p[0] - nrm[i][0] * bevel, p[1] - nrm[i][1] * bevel]); const zf = depth / 2, zb = -depth / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = inn[i], b = inn[j];
    push([0, 0, zf], [0, 0, 1], U([0, 0])); push([...a, zf], [0, 0, 1], U(a)); push([...b, zf], [0, 0, 1], U(b));
    push([0, 0, zb], [0, 0, -1]); push([...b, zb], [0, 0, -1]); push([...a, zb], [0, 0, -1]);
    const q = (pa, za, na, pb, zb2, nb) => { const A = [...pa[0], za], B = [...pa[1], za], C = [...pb[1], zb2], D = [...pb[0], zb2]; push(A, na[0]); push(D, nb[0]); push(C, nb[1]); push(A, na[0]); push(C, nb[1]); push(B, na[1]); };
    const side = [[...nrm[i], 0], [...nrm[j], 0]], tilt = [[...nrm[i], 1], [...nrm[j], 1]].map(V.norm);
    q([a, b], zf, tilt, [poly[i], poly[j]], zf - bevel, tilt); q([poly[i], poly[j]], zf - bevel, side, [poly[i], poly[j]], zb, side); q([poly[i], poly[j]], zb, side, [a, b], zb, side);
  }
  return g;
}
// a sculpted keycap: rings from the skirt to the dished top; y up, legend on top
function keycap(w, d, h, uv) {
  const N = 9, ring = (sx, sz, r, y) => roundRect(sx, sz, r, N).map(p => [p[0], y, -p[1]]), R = [];
  const pr = [[1, 1, .20, 0], [.995, .995, .20, .12], [.95, .94, .24, .55], [.905, .89, .28, .86], [.885, .865, .29, .95], [.855, .83, .29, 1]];
  for (const [a, b, r, y] of pr) R.push(ring(w * a, d * b, r, y * h));
  const top = R[R.length - 1]; for (const k of [.92, .8, .6, .4, .2, .001]) R.push(top.map(p => [p[0] * k, h - .055 * (1 - k * k) * (1 - Math.pow(k, 6) * .0), p[2] * k]));
  const n = top.length, nor = R.map((r, i) => r.map((p, j) => { const a = r[(j + n - 1) % n], b = r[(j + 1) % n], c = R[Math.max(0, i - 1)][j], e = R[Math.min(R.length - 1, i + 1)][j]; let m = V.cross(V.sub(b, a), V.sub(e, c)); if (V.len(m) < 1e-7) m = [0, 1, 0]; return V.norm(m); }));
  const g = [], tw = w * .855, td = d * .83, put = (i, j) => { j %= n; const p = R[i][j], m = i >= R.length - 2 ? [0, 1, 0] : nor[i][j]; g.push(...p, ...m, ...(i >= 5 ? [uv[0] + (p[0] / tw + .5) * uv[2], uv[1] + (p[2] / td + .5) * uv[3]] : [-1, -1])); };
  for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < n; j++) { put(i, j); put(i, j + 1); put(i + 1, j + 1); put(i, j); put(i + 1, j + 1); put(i + 1, j); }
  return g;
}
function blob(cs, n = 150) { // outline of a union of circles seen from the middle: a cut-out cloud
  const p = []; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); let best = .1; for (const [x, y, r] of cs) { const b = x * c + y * s, q = b * b - (x * x + y * y - r * r); if (q >= 0) best = Math.max(best, b + Math.sqrt(q)); } let y = best * s; if (y < -.62) { best = -.62 / s; } p.push([best * c, best * s]); } return p;
}

class Film {
  constructor(R, T, letters) {
    this.R = R; this.T = T; this.B = T.beats; this.dur = T.dur; this.letters = letters;
    this.C = { en: lin('#ff4a1c'), fr: lin('#2740ff'), ar: lin('#008a5e'), dark: lin('#15110f'), end: lin('#ff4a1c') };
    this.text(); this.path(); this.atlas(); this.camera();
  }
  // ---------- words -> places on the strip
  text() {
    const H = 256, W = 6144, FS = 166, S = this.T.segs; this.H = H; let s = .55; const gap = [6.4, 6.4, 6.6, 0]; this.seg = []; const layers = [];
    S.forEach((g, k) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
      const font = `700 ${FS}px Kufam`; x.font = font; x.textBaseline = 'alphabetic'; const ar = g.lang === 'ar'; x.direction = ar ? 'rtl' : 'ltr'; x.textAlign = ar ? 'right' : 'left'; x.letterSpacing = ar ? '0px' : '1px';
      const w = x.measureText(g.text).width, pad = 40, by = ar ? 168 : 176, left = ar ? w + 2 * pad - pad : pad;
      x.globalCompositeOperation = 'lighter'; x.fillStyle = '#f00'; x.fillText(g.text, ar ? w + pad : pad, by);
      x.fillStyle = '#0f0'; x.fillRect(pad, by + (ar ? 44 : 38), w, 9);
      const len = (w + 2 * pad) / H; layers.push(new Uint8Array(x.getImageData(0, 0, W, H).data.buffer));
      let at = 0; const words = g.words.map(q => { const i = g.text.indexOf(q.text, at); at = i + q.text.length; const a = x.measureText(g.text.slice(0, i)).width, b = x.measureText(g.text.slice(0, at)).width; return { ...q, s0: s + (pad + a) / H, s1: s + (pad + b) / H }; });
      this.seg.push({ ...g, k, ar, s0: s, len, s1: s + len, words, uScale: (w + 2 * pad) / W }); s += len + gap[k];
    });
    this.sEnd = s + 3.4; this.textTex = this.R.arrayTex(layers, W, H);
    // the caret: where the strip ends at every moment
    const K = [[0, S0(this)]]; function S0(f) { return f.seg[0].s0 + .1; }
    this.seg.forEach((g, k) => {
      K.push([g.press + .06, g.s0 + .1]);
      g.words.forEach((w, i) => { const nx = g.words[i + 1]; const end = Math.min(nx ? nx.t0 - .02 : g.end - .04, w.t0 + .12 + w.text.length * .055); K.push([w.t0 + .05, w.s0 + .02]); K.push([Math.max(end, w.t0 + .13) + .05, w.s1 + .04]); });
      K.push([Math.max(g.release - .02, K[K.length - 1][0] + .05), g.s1 - .06]); const nx = this.seg[k + 1]; if (!nx) { K.push([g.release + .12, g.s1]); K.push([this.B.pw - .28, this.sEnd]); }
    });
    const k2 = [K[0]]; for (const q of K.slice(1)) { const p = k2[k2.length - 1]; if (q[0] > p[0] + .012) k2.push([q[0], Math.max(q[1], p[1])]); }
    const f = keys(k2), dt = 1 / 240, n = Math.ceil(this.dur / dt) + 2, raw = Float64Array.from({ length: n }, (_, i) => f(i * dt)[0]), sg = .035 / dt, h = Math.ceil(sg * 3); this.head = new Float64Array(n); this.hdt = dt;
    for (let i = 0; i < n; i++) { let a = 0, b = 0; for (let j = -h; j <= h; j++) { const g = Math.exp(-.5 * (j / sg) ** 2); a += raw[clamp(i + j, 0, n - 1)] * g; b += g; } this.head[i] = a / b; }
    const lag = .30 / dt, h2 = Math.ceil(lag * 2.6); this.soft = new Float64Array(n); // a lazy version for the camera
    for (let i = 0; i < n; i++) { let a = 0, b = 0; for (let j = -h2; j <= h2; j += 3) { const g = Math.exp(-.5 * (j / lag) ** 2); a += raw[clamp(i + j, 0, n - 1)] * g; b += g; } this.soft[i] = a / b; }
  }
  at(a, t) { const x = clamp(t / this.hdt, 0, a.length - 1.001), i = Math.floor(x); return mix(a[i], a[i + 1], x - i); }
  env(t, k) { const g = this.T.segs[k]; if (k !== undefined && (t < g.voice - .05 || t > g.end + .1)) return 0; const x = t * 100, i = Math.floor(x), e = this.T.env; return i < 0 || i + 1 >= e.length ? 0 : mix(e[i], e[i + 1], x - i); }

  // ---------- the way the strip runs, and the word it folds into
  path() {
    const N = this.N = 3400, L = this.L = this.sEnd, ds = this.ds = L / (N - 1); const s7 = this.seg[0].s0 + 6.6;
    this.jx = new Float64Array(N); this.jz = new Float64Array(N); this.jth = new Float64Array(N); let x = 0, z = 0;
    for (let i = 0; i < N; i++) { const s = i * ds, a = .30 * Math.sin((s - s7) / 15.5 * 2 * Math.PI) * ss(s7, s7 + 7, s) * ss(L - .5, L - 6, s); this.jth[i] = a; this.jx[i] = x; this.jz[i] = z; x += Math.cos(a) * ds; z -= Math.sin(a) * ds; }
    // when the caret passed each point
    this.tOf = new Float64Array(N); let j = 0; for (let i = 0; i < N; i++) { const s = i * ds; while (j < this.head.length - 2 && this.head[j + 1] < s) j++; const a = this.head[j], b = this.head[j + 1]; this.tOf[i] = (j + (b > a ? clamp((s - a) / (b - a)) : 0)) * this.hdt; }
    // paper edges cut by the voice
    const cut = a => { const o = new Float64Array(N); for (let i = 0; i < N; i++) { const t0 = this.tOf[i], t1 = this.tOf[Math.min(i + 1, N - 1)]; let m = 0; const p = Math.floor(t0 * this.T.rate), q = Math.max(p, Math.ceil(t1 * this.T.rate)); for (let k = p; k <= q && k < p + 40; k++) m = Math.max(m, a[k] || 0); o[i] = m; } const w = new Float64Array(N); for (let i = 0; i < N; i++) { let c = 0, d = 0; for (let k = -3; k <= 3; k++) { const g = Math.exp(-.5 * (k / 1.35) ** 2); c += o[clamp(i + k, 0, N - 1)] * g; d += g; } w[i] = c / d; } return w; };
    this.up = cut(this.T.up); this.dn = cut(this.T.dn);
    this.segOf = new Int8Array(N).fill(-1); this.seg.forEach((g, k) => { for (let i = Math.ceil(g.s0 / ds); i <= Math.min(N - 1, g.s1 / ds); i++) this.segOf[i] = k; });
    // lettering
    const P = this.letters, n = 9000, d = [0]; for (let i = 1; i < P.length; i++) d.push(d[i - 1] + Math.pow(Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]), .6));
    const sp = c => { const y = P.map(p => p[c]), m = y.length, a = new Array(m).fill(0), b = [...a], cc = [...a], r = [...a], M2 = [...a]; b[0] = b[m - 1] = 1; for (let i = 1; i < m - 1; i++) { a[i] = d[i] - d[i - 1]; b[i] = 2 * (d[i + 1] - d[i - 1]); cc[i] = d[i + 1] - d[i]; r[i] = 6 * ((y[i + 1] - y[i]) / (d[i + 1] - d[i]) - (y[i] - y[i - 1]) / (d[i] - d[i - 1])); } for (let i = 1; i < m; i++) { const w = a[i] / b[i - 1]; b[i] -= w * cc[i - 1]; r[i] -= w * r[i - 1]; } M2[m - 1] = r[m - 1] / b[m - 1]; for (let i = m - 2; i >= 0; i--) M2[i] = (r[i] - cc[i] * M2[i + 1]) / b[i]; return u => { let i = 0; while (i < m - 2 && u > d[i + 1]) i++; const h = d[i + 1] - d[i], A = (d[i + 1] - u) / h, B = (u - d[i]) / h; return A * y[i] + B * y[i + 1] + ((A ** 3 - A) * M2[i] + (B ** 3 - B) * M2[i + 1]) * h * h / 6; }; };
    const fx = sp(0), fy = sp(1), q = [], len = [0]; for (let i = 0; i < n; i++) { const u = d[d.length - 1] * i / (n - 1); q.push([fx(u), fy(u)]); if (i) len.push(len[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1])); }
    const tot = len[n - 1], K = this.K = L / tot; this.hx = new Float64Array(N); this.hz = new Float64Array(N); let k = 0; let x0 = 1e9, x1 = -1e9;
    for (let i = 0; i < N; i++) { const v = tot * i / (N - 1); while (k < n - 2 && len[k + 1] < v) k++; const u = clamp((v - len[k]) / (len[k + 1] - len[k])); this.hx[i] = mix(q[k][0], q[k + 1][0], u) * K; this.hz[i] = -mix(q[k][1], q[k + 1][1], u) * K; x0 = Math.min(x0, this.hx[i]); x1 = Math.max(x1, this.hx[i]); }
    const ex = this.jx[N - 1] - 12, ez = this.jz[N - 1] + 1.5; this.logo = [ex, 0, ez]; const cx = (x0 + x1) / 2, cz = -1.12 * K; this.logoW = x1 - x0; for (let i = 0; i < N; i++) { this.hx[i] += ex - cx; this.hz[i] += ez - cz; }
    this.data = new Float32Array(4096 * 16);
  }
  jAt(s) { const x = clamp(s / this.ds, 0, this.N - 1.001), i = Math.floor(x), u = x - i; return [mix(this.jx[i], this.jx[i + 1], u), 0, mix(this.jz[i], this.jz[i + 1], u), mix(this.jth[i], this.jth[i + 1], u)]; }
  yAt(s) { return 1.06 + .52 * ss(this.L - 6.5, this.L - .8, s) + .13 * Math.sin(s * .33 + 1.2) * ss(7, 13, s) * ss(this.L - 1, this.L - 8, s); }
  commit(k, s, t) { const g = this.seg[k]; return ss(0, .16, t - g.release - .02 - (s - g.s0) / g.len * .34); }
  strip(t) { // fills the 4 x N table the shaders read
    const N = this.N, ds = this.ds, D = this.data, S = this.at(this.head, t), lift = this.B.lift, W = 4096 * 4; let n = Math.min(N, Math.max(2, Math.floor(S / ds) + 2));
    const i0 = Math.max(0, Math.floor((this.seg[0].s0 - .12) / ds)); const X = this.X || (this.X = [0, 1, 2].map(() => new Float64Array(N))), F = this.F || (this.F = new Float64Array(N)), G = this.G || (this.G = new Float64Array(N));
    const nib = [Math.cos(.733), 0, -Math.sin(.733)]; let c = 0; const step = 1; const first = i0;
    for (let i = first; i < n; i++) {
      const s = Math.min(i * ds, S), u = s / this.L, w = t < lift ? 0 : E.io((t - lift - .06 - (1 - u) * .84) / .84); F[i] = w; const r = 1 - w;
      const back = S - s, calm = ss(6.2, 9, s) * ss(this.L - .8, this.L - 5, s) * r, fl = .17 * calm * Math.exp(-back / 4.5) * Math.sin(s * 1.25 - t * 8.5) + .045 * calm * Math.sin(s * .7 - t * 2.1);
      let hop = 0; const k = this.segOf[i]; for (let q = 0; q < 4; q++) { const g = this.seg[q]; const f = (t - g.release - .02) * g.len / .34 - (s - g.s0); if (s > g.s0 - 2 && s < g.s1 + 3 && f > -2 && f < 14) hop += .30 * Math.exp(-(((f - .8) / 1.1) ** 2)) * (s > 6.4 ? 1 : .0); }
      const f = i * ds - s, th = this.jth[i], a = [this.jx[i] + Math.sin(th) * fl - Math.cos(th) * f, this.yAt(s) + hop, this.jz[i] + Math.cos(th) * fl + Math.sin(th) * f];
      const arc = Math.sin(Math.PI * w) * (1.6 + 1.2 * Math.sin(s * .21)); const yh = .16 + s * .016;
      X[0][i] = mix(a[0], this.hx[i], w); X[1][i] = mix(a[1], yh, w) + arc; X[2][i] = mix(a[2], this.hz[i], w); G[i] = .16 * calm * Math.exp(-back / 5) * Math.sin(s * .9 - t * 7 + 1);
    }
    for (let i = first; i < n; i++, c++) {
      const a = Math.max(first, i - 1), b = Math.min(n - 1, i + 1); let T = [X[0][b] - X[0][a], X[1][b] - X[1][a], X[2][b] - X[2][a]]; if (V.len(T) < 1e-6) T = [1, 0, 0]; T = V.norm(T);
      const w = F[i], phi = w * 1.36, nh = V.norm([-T[2], 0, T[0]]), g = G[i]; let R = [nib[0] * Math.sin(phi) + nh[0] * g, Math.cos(phi), nib[2] * Math.sin(phi) + nh[2] * g]; R = V.norm(R);
      const s = Math.min(i * ds, S), k = this.segOf[i], cm = k < 0 ? 1 : this.commit(k, s, t), live = 1 - cm, sc = mix(1, .84, w), tip = ss(0, .10, S - s) * .0 + 1;
      const A = .46 * live * ss(0, .25, S - s), hu = (.5 + A * this.up[i]) * sc * tip, hd = (.5 + A * this.dn[i] * .8) * sc * tip, o = c * 4;
      D[o] = X[0][i]; D[o + 1] = X[1][i]; D[o + 2] = X[2][i]; D[o + 3] = s; D[W + o] = R[0]; D[W + o + 1] = R[1]; D[W + o + 2] = R[2]; D[W + o + 3] = hu; D[2 * W + o] = T[0]; D[2 * W + o + 1] = T[1]; D[2 * W + o + 2] = T[2]; D[2 * W + o + 3] = hd; D[3 * W + o] = k; D[3 * W + o + 1] = cm; D[3 * W + o + 2] = sc; D[3 * W + o + 3] = 0;
    }
    const e = n - 1; this.tip = { p: [X[0][e], X[1][e], X[2][e]], S }; return c;
  }

  // ---------- things made of paper
  atlas() {
    const A = 4096, c = document.createElement('canvas'); c.width = c.height = A; const x = c.getContext('2d'); x.fillStyle = '#f6f3ee'; x.fillRect(0, 0, A, A); const R = this.R;
    const rr = (a, b, w, h, r, f) => { x.beginPath(); x.roundRect(a, b, w, h, r); x.fillStyle = f; x.fill(); }, tx = (s, a, b, f, col, al = 'left') => { x.font = f; x.fillStyle = col; x.textAlign = al; x.textBaseline = 'alphabetic'; x.fillText(s, a, b); };
    // chat window: 230 px per unit
    { const W = 1978, H = 1127, o = '#ff4a1c'; x.save(); x.translate(0, 0); x.fillStyle = '#fbf8f3'; x.fillRect(0, 0, W, H); x.fillStyle = '#f0e9e1'; x.fillRect(0, 0, W, 150);
      tx('Messages', 80, 98, '700 62px Kufam', '#1a1614'); for (let i = 0; i < 3; i++) { x.beginPath(); x.arc(W - 90 - i * 66, 76, 19, 0, 7); x.fillStyle = ['#ff4a1c', '#cfc5bb', '#cfc5bb'][i]; x.fill(); }
      x.beginPath(); x.arc(140, 330, 62, 0, 7); x.fillStyle = '#ffb49d'; x.fill(); rr(240, 232, 1010, 196, 60, '#eee6dd'); tx('Wait, how do you type so fast?', 300, 352, '500 58px Kufam', '#1a1614');
      const fy = H - 368, fh = 262; rr(66, fy, W - 132, fh, 46, '#e4dad0'); rr(72, fy + 8, W - 144, fh - 12, 42, '#ece3da'); x.restore(); this.card1 = [8.6, 4.9, [0, 0, W / A, H / A]]; }
    { const y0 = 1200, W = 1610, H = 1104; x.save(); x.translate(0, y0); x.fillStyle = '#fbf8f3'; x.fillRect(0, 0, W, H); tx('Sign in', 110, 190, '700 104px Kufam', '#1a1614'); tx('Email', 110, 320, '500 44px Kufam', '#7d736b'); rr(110, 350, W - 220, 150, 36, '#ece3da'); tx('you@example.com', 160, 446, '500 56px Kufam', '#1a1614');
      tx('Password', 110, 596, '500 44px Kufam', '#7d736b'); rr(104, 630, W - 208, 254, 44, '#ff4a1c'); rr(114, 640, W - 228, 234, 36, '#f7f2ec'); rr(110, 930, 420, 120, 60, '#d9cec4'); tx('Continue', 320, 1008, '700 50px Kufam', '#fbf8f3', 'center'); x.restore(); this.card2 = [7, 4.8, [0, y0 / A, W / A, H / A]]; }
    const key = (s, a, b, w, h, fs = 96) => { x.fillStyle = '#f6f3ee'; x.fillRect(a, b, w, h); tx(s, a + w * .10, b + h * .47, `700 ${fs}px Kufam`, '#1a1614'); return [a / A, b / A, w / A, h / A]; };
    this.uvCtrl = key('Right Ctrl', 2050, 0, 760, 420, 116); this.uvShift = key('Shift', 2050, 440, 900, 420, 124); this.uvAlt = key('Alt', 2050, 880, 560, 420, 124);
    { const X0 = 2050, Y0 = 1340, W = 1500, H = 330; x.fillStyle = '#fbf8f3'; x.fillRect(X0, Y0, W, H); x.beginPath(); x.arc(X0 + 165, Y0 + 165, 86, 0, 7); x.fillStyle = '#ff4a1c'; x.fill(); rr(X0 + 156, Y0 + 116, 18, 98, 6, '#fbf8f3'); tx('Hark', X0 + 300, Y0 + 118, '500 50px Kufam', '#8a7f76'); tx('Hark does not write passwords', X0 + 300, Y0 + 212, '700 70px Kufam', '#1a1614'); this.note = [6.2, 6.2 * H / W, [X0 / A, Y0 / A, W / A, H / A]]; }
    this.atlasTex = R.canvasTex(c); this.atlasCanvas = c;
    const card = ([w, h, uv], r) => R.mesh(slab(roundRect(w, h, r, 8), .12, .025, [...uv, -w / 2, h / 2, w, h]));
    this.g = { card1: card(this.card1, .34), card2: card(this.card2, .34), note: card(this.note, .36), ctrl: R.mesh(keycap(2.05, 1.24, .8, this.uvCtrl)), shift: R.mesh(keycap(2.42, 1.24, .8, this.uvShift)), alt: R.mesh(keycap(1.55, 1.24, .8, this.uvAlt)), caret: R.mesh(slab(roundRect(.075, 1.42, .03, 3), .09, .012)), bar: R.mesh(slab(roundRect(1, 1, .02, 2), 1, .001)) };
    const cl = [[-1.15, -.18, .62], [-.45, .30, .78], [.42, .18, .92], [1.2, -.16, .60], [0, -.2, .7]]; this.g.cloud = [1, .86, .7, .5].map((k, i) => R.mesh(slab(blob(cl.map(([a, b, r]) => [a * (1 - i * .03), b, r * k + (1 - k) * .12])), .07, .012)));
    this.g.chip = R.mesh(slab([[0, .1], [-.09, -.06], [.08, -.05]].map(p => p), .012, .001));
    // the lettering on the floor
    const dw = 2048, dh = 512, e = document.createElement('canvas'); e.width = dw; e.height = dh; this.dx = e.getContext('2d'); this.decC = e; const d = this.dx; d.fillStyle = '#000'; d.fillRect(0, 0, dw, dh); d.fillStyle = '#fff'; d.textAlign = 'left'; d.font = '700 118px Kufam'; this.w1 = d.measureText('Local dictation for Linux').width; d.fillText('Local dictation for Linux', 20, 130); d.font = '500 118px Kufam'; d.fillText('github.com/NidAll/hark', 20, 330); this.w2 = d.measureText('github.com/NidAll/hark').width; this.decTex = R.canvasTex(e);
  }

  // ---------- where we stand
  camera() {
    const s = this.seg, B = this.B, r = i => s[i].release, p = i => s[i].press, D2 = Math.PI / 180;
    // t, look-ahead along the strip, height of target, distance, yaw, elevation, field of view, focus shift
    this.cam = keys([
      [0, 3.5, 2.15, 11.6, -15, 5, 32], [p(0), 3.4, 2.1, 11.4, -13, 5, 32], [p(0) + 1.5, .9, 2.0, 11.8, -3, 7, 32], [p(0) + 3.0, -1.8, 2.05, 12.2, 11, 8, 32], [r(0) - .15, -3.4, 2.05, 12.2, 17, 7, 32],
      [r(0) + .5, .9, 1.75, 11.8, 4, 11, 32], [p(1) + .3, -.4, 1.85, 11.4, -10, 7, 32], [r(1) - .15, -2.9, 2.0, 11.8, 8, 6, 32], [r(1) + .45, .4, 1.55, 8.2, 84, 15, 38], [p(2) + .12, .2, 1.7, 11.4, 164, 9, 32],
      [p(2) + 1.2, -1.2, 1.95, 11.8, 173, 7, 32], [r(2) - .1, -2.7, 2.0, 12.0, 190, 7, 32], [r(2) + .72, 1.6, 1.35, 8.6, 268, 21, 38], [p(3) + .1, -.2, 1.8, 12, 340, 9, 32], [p(3) + 2.0, -1.5, 2.1, 12, 352, 7, 32],
      [r(3) - .15, -3.3, 2.1, 12.4, 369, 7, 32], [B.pw - .12, 3.5, 2.75, 12.6, 354, 5, 32], [B.lift - .05, 3.8, 2.95, 11.9, 359, 5, 32],
    ]);
    this.D2 = D2;
    this.arX = keys([[8.7, -4.1], [9.7, -3.9], [10.9, -1.2]]);
    this.enX = keys([[1.25, -1.7], [2.3, -2.9], [2.9, -2.9], [4.12, 0]]); // keeps the speaking mouth in the frame
  }
  scene(t, i, N, q) {
    const s = this.seg, B = this.B, D2 = this.D2, R = this.R, nS = this.strip(t), S = this.tip.S, lift = B.lift, end = t - lift;
    // ---- camera
    const k = this.cam(Math.min(t, lift - .1)), sf = t < 2.4 ? mix(4.05 + .12 * t, this.at(this.soft, t) + k[0], ss(1.3, 2.4, t)) : this.at(this.soft, t) + k[0], b = this.jAt(sf), th = this.jAt(this.at(this.soft, t))[3] * .6; let yaw = k[3] * D2, el = k[4] * D2, dist = k[2], fov = k[5]; let at = [b[0], k[1], b[2]];
    if (sf > this.L) at[0] += sf - this.L;
    const up = E.io((end + .05) / 1.8), hold = E.o((t - B.logo) / 3.4);
    const lt = [this.logo[0] + .2, 0, this.logo[2] + 1.55]; at = V.lerp(at, lt, up); el = mix(el, (80 - 4 * hold) * D2, up); yaw = mix(yaw, 360 * D2, up) - .055 * Math.sin(Math.PI * up) * 6 * .5; dist = mix(dist, 35.6 - 1.2 * hold, E.io((end + .05) / 1.75)); fov = mix(fov, 30, up);
    const sway = 1 - up, br = [Math.sin(t * 1.1) * .012, Math.sin(t * .83 + 2) * .010]; yaw += br[0] * sway; el += br[1] * sway;
    const side = [-Math.sin(-th), 0, Math.cos(th)], fw = [Math.cos(th), 0, -Math.sin(th)], ce = Math.cos(el), dir = V.add(V.add(V.mul(side, ce * Math.cos(yaw)), V.mul(fw, ce * Math.sin(yaw))), [0, Math.sin(el), 0]);
    const eye = V.add(at, V.mul(dir, dist));
    // key hits push the camera a hair
    let kick = 0; for (const g of s) { kick += -.05 * Math.exp(-Math.max(0, t - g.press) * 14) * (t > g.press ? 1 : 0) * Math.sin((t - g.press) * 60); } eye[1] += kick; at[1] += kick;
    const cam = { eye, at, fov, ap: mix(.075, .16, up), lens: q.lens, px: q.px, focus: 1 };
    // ---- worlds and the waves that carry them in
    const keyPos = i2 => { const o = this.station(i2); return [o[0], o[2]]; }; const rad = (t0, f = 1) => t < t0 ? 0 : 70 * Math.pow((t - t0) / .62 / f, 1.9) + 1.2 * (1 - Math.exp(-(t - t0) * 30));
    const C = this.C, w5 = [this.logo[0] + this.logoW * .5, this.logo[2]]; const Wd = [[...C.en, 1], [...C.fr, 1], [...C.ar, 1], [...C.dark, .10], [...C.end, 1]], tw = [0, s[1].press, s[2].press, s[3].press, lift + .5], cs = [[0, 0], keyPos(1), keyPos(2), keyPos(3), [this.tip.p[0], this.tip.p[2]]];
    const wave = []; Wd.forEach((_, j) => wave.push(cs[j][0], cs[j][1], j ? rad(tw[j], j === 4 ? 1.5 : 1) : 0, .10)); let nW = 1; for (let j = 1; j < 5; j++) if (t > tw[j]) nW = j + 1; while (Wd.length < 6) { Wd.push([0, 0, 0, 0]); wave.push(0, 0, 0, 1); }
    // skip worlds that are fully covered
    let base = 0; for (let j = 1; j < nW; j++) if (wave[j * 4 + 2] > 160) base = j; const W2 = [], v2 = []; for (let j = base; j < nW; j++) { W2.push(...Wd[j]); v2.push(...wave.slice(j * 4, j * 4 + 4)); } const nW2 = nW - base; while (W2.length < 24) { W2.push(0, 0, 0, 0); v2.push(0, 0, 0, 1); }
    // ---- light: a rig that turns with the camera
    const ya = Math.atan2(dir[0], dir[2]), la = ya - (mix(36, 66, up) - 5.5 * Math.max(0, t - B.logo)) * D2, le = mix(43, 34, up) * D2, L0 = [Math.sin(la) * Math.cos(le), Math.sin(le), Math.cos(la) * Math.cos(le)];
    const lx = V.norm(V.cross([0, 1, 0], L0)), ly = V.cross(L0, lx), sz = .105, K = V.norm(V.add(L0, V.add(V.mul(lx, q.disc[0] * sz), V.mul(ly, q.disc[1] * sz))));
    const key = .92, sky = 1 - key * L0[1]; const dark = this.darkness(t);
    const pwA = ss(this.B.pw - .5, this.B.pw + .1, t), tipG = this.tip.p, caretGlow = dark * (1 - .0) * (this.caretOn(t) ? 1 : .55);
    // ---- meshes
    const ms = []; this.keysAt(t, ms); this.cards(t, ms); this.cloud(t, ms); this.chips(t, ms); const cp = this.caret(t, ms, dark, up);
    const lc = up > 0 ? V.lerp([at[0], 1, at[2]], [this.logo[0], 1, this.logo[2]], up) : [at[0], 1, at[2]], lr = mix(13, 23, up);
    return {
      cam, K, S: q.sky, key, sky, fill: .62, W: W2, wave: v2, nW: nW2, pt: [...V.add(cp, [0, .1, mix(.9, 2.6, pwA)]), mix(2.3, 1.5, pwA) * caretGlow], ptC: [1., .80, .62], fog: mix(46, 120, up), focus: [at[0], 0, at[2]], bias: q.bias,
      strip: nS > 3, nS, thick: .028, stripData: this.data, text: this.textTex, seg: s.flatMap(g => [g.s0, g.len, g.ar ? 1 : 0, g.uScale]), ink: [...C.en, ...C.fr, ...C.ar, ...lin('#d9401a')], back: ss(.3, 1.3, end), backC: lin('#ffc3b0'),
      meshes: ms, atlas: this.atlasTex, reliefs: this.reliefs(t, at, dark, up), decal: this.decTex, decR: this.decR(), decA: up > .5 ? 1 : 0, decP: this.decP(t), lc, lr,
    };
  }
  darkness(t) { const p = this.seg[3].press; return ss(p + .02, p + .30, t) * (1 - ss(this.B.lift + .45, this.B.lift + 1.0, t)); }
  station(k) { // where the keys of dictation k lie: in front of the strip, on the camera's side
    const g = this.seg[k], b = this.jAt(g.s0 + (k === 0 ? 2.3 : 1.2)), sgn = g.ar ? -1 : 1; return [b[0], 0, b[2] + sgn * (k === 0 ? 2.05 : 2.15), sgn];
  }
  down(t, k) { const g = this.seg[k]; const a = t - g.press, b = t - g.release; if (a < 0) return 0; if (b < 0) return a < .05 ? E.o(a / .05) : 1 - .06 * Math.exp(-(a - .05) * 18) * Math.cos((a - .05) * 70); return 1 - E.spring(b, 5.5, 13); }
  keysAt(t, ms) {
    const sets = [['ctrl'], ['ctrl', 'shift'], ['ctrl', 'alt'], ['ctrl'], ['ctrl']], wd = { ctrl: 2.05, shift: 2.42, alt: 1.55 }, up = ss(this.B.lift, this.B.lift + .5, t);
    for (let k = 0; k < 5; k++) {
      const pw = k === 4; const o = pw ? [this.jAt(this.L)[0] + 1.6, 0, this.jAt(this.L)[2] + 2.05, 1] : this.station(k); const t0 = pw ? this.B.pw - 1.4 : k ? this.seg[k - 1].release - .9 : -9, t1 = pw ? this.B.lift + .1 : this.seg[k].release + 1.5; if (t < t0 || t > t1 + .6) continue;
      const list = sets[k], tot = list.reduce((a, n) => a + wd[n], 0) + .16 * (list.length - 1); let x = -tot / 2;
      list.forEach((n, i) => {
        const w = wd[n], cx = x + w / 2; x += w + .16; const born = k === 0 ? 1 : E.back((t - t0 - i * .10) / .45), gone = pw ? E.i((t - t1) / .4) : 0;
        let d = pw ? this.pwDown(t) : this.down(t, k); if (!pw && n !== 'ctrl') { const g = this.seg[k]; d = t < g.press - .10 ? 0 : t < g.release ? E.o((t - g.press + .10) / .05) : 1 - E.spring(t - g.release - .04, 5.5, 13); }
        if (!pw && k > 0 && n === 'ctrl' && t < this.seg[k - 1].release + .001 && t > this.seg[k - 1].press) d = 1; else if (!pw && k > 0 && n === 'ctrl' && t < this.seg[k].press - .02) d = 1 - E.spring(t - this.seg[k - 1].release, 5.5, 13);
        const y = -.40 * d - 1.4 * (1 - born) - 2 * gone; ms.push({ g: this.g[n], m: M.chain(M.t(o[0], y, o[2]), M.ry(o[3] < 0 ? Math.PI : 0), M.t(cx, 0, 0), M.rx(.30)), tex: 1, alb: [.93, .91, .88] });
      });
    }
  }
  pwDown(t) { const p = this.B.pw, a = t - p, r = this.B.lift - .35 - p; return a < 0 ? 0 : a < r ? E.o(a / .05) : 1 - E.spring(a - r, 5.5, 13); }
  cards(t, ms) {
    const [w, h] = this.card1, s0 = this.seg[0].s0, cx = s0 - .62 + w / 2, y = this.yAt(0) - (-h / 2 + (368 - 131) / 230); // the field's middle sits behind the strip
    const e = t - this.seg[0].release; if (e < 1.2) ms.push({ g: this.g.card1, m: M.t(cx, y, -.14), tex: 1 });
    const [w2, h2] = this.card2, L = this.jAt(this.L), born = E.back((t - this.B.pw + 1.25) / .6), up = E.i((t - this.B.lift) / .45); if (t > this.B.pw - 1.3 && up < 1) {
      const y2 = this.yAt(this.L) - (h2 / 2 - (757 / 230)), x2 = L[0] - .72 + w2 / 2 + .12, tilt = (1 - born) * -1.5 + up * -1.4; ms.push({ g: this.g.card2, m: M.chain(M.t(x2, -.0, L[2] - .16), M.rx(tilt), M.t(0, y2, 0)), tex: 1, emit: V.mul([.20, .185, .165], born * (1 - up)) }); this.pwX = L[0] + .05;
      const a = t - this.B.pw - .10; if (a > 0) { const d = E.spring(a, 1.9, 6.5), [nw, nh] = this.note; ms.push({ g: this.g.note, m: M.chain(M.t(x2 + 2.0, mix(8.4, y2 + h2 / 2 + .12, d) + up * 6, L[2] + .55), M.rx(-.05 + .5 * Math.exp(-a * 5) * Math.sin(a * 13)), M.rz(-.035 + .10 * Math.exp(-a * 5) * Math.cos(a * 12))), tex: 1, emit: [.52, .49, .45] }); }
    }
  }
  cloud(t, ms) {
    const g = this.seg[3], w = g.words.find(x => /cloud/i.test(x.text)); if (!w || t < g.press - .2 || t > this.B.pw) return; const c = this.jAt((w.s0 + w.s1) / 2 + .5), cut = this.cloudCut = w.t1 + .06, a = t - cut, z = c[2] + 2.5, Y = 4.05, G = 19, lo = .62; let y = Y + .05 * Math.sin(t * 1.6), rz = .03 * Math.sin(t * 1.3), rx = 0, fall = 0;
    const tf = this.cloudFall = Math.sqrt(2 * (Y - lo) / G);
    if (a > 0) { rz = .10 * Math.min(a, tf) / tf; if (a < tf) y = Y - .5 * G * a * a; else { const b = a - tf, v = 2.6, t2 = 2 * v / G; y = lo + (b < t2 ? v * b - .5 * G * b * b : 0); rz = .10 * Math.exp(-b * 7) * Math.cos(b * 22); const q = Math.max(0, b - .10); fall = Math.min(1, 1.6 * q * q + 6.5 * q * q * q); if (fall >= 1) { const u = q - .455; fall = 1 - .05 * Math.exp(-Math.max(0, u) * 9) * Math.abs(Math.sin(Math.max(0, u) * 17)); } } }
    // it turns about its lower edge
    this.g.cloud.forEach((m, i) => ms.push({ g: m, m: M.chain(M.t(c[0], y - lo, z), M.rx(fall * (Math.PI / 2 - .06)), M.t(0, lo, 0), M.rz(rz), M.t(0, -i * .045, i * .15)), thin: .9, emit: [.30, .268, .23] }));
    for (const dx of [-.75, .8]) { const top = 12, yy = a > 0 ? 4.7 + E.o(a / .5) * 7 : y + .55, l = top - yy + 4; ms.push({ g: this.g.bar, m: M.chain(M.t(c[0] + dx + (a > 0 ? Math.sin(a * 18) * .15 * Math.exp(-a * 3) : 0), yy + l / 2, z), M.s(.018, l, .018)), noShadow: 1, emit: [.05, .045, .04] }); }
  }
  chips(t, ms) { // the voice cuts the paper: scraps fly off the caret
    const h = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
    this.seg.forEach((g, k) => {
      const n = Math.floor((g.end - g.voice) * 34); for (let i = 0; i < n; i++) {
        const t0 = g.voice + (i + h(i, k)) / 34, a = t - t0; if (a < 0 || a > 1.6 || t > this.B.lift) continue; const e = this.env(t0); if (e < .35 || h(i, 9 + k) > e) continue; const S = this.at(this.head, t0); if (S < 6.4) continue; const b = this.jAt(S), up = h(i, 3) > .4 ? 1 : -1, sg = h(i, 4) > .5 ? 1 : -1;
        const v = [2.2 + 3.4 * h(i, 5), up > 0 ? 2.2 + 3 * h(i, 6) : .4 + h(i, 6), sg * (.6 + 2.2 * h(i, 7))], G = 7.5, dr = 1.5, f = (1 - Math.exp(-dr * a)) / dr; let p = [b[0] + v[0] * f, this.yAt(S) + up * .62 + v[1] * f - G * (a - f) / dr, b[2] + v[2] * f]; let rot = a * (6 + 9 * h(i, 8)); if (p[1] < .02) { p[1] = .02; } const sc = (.55 + .8 * h(i, 11)) * (1 - ss(1.2, 1.6, a));
        ms.push({ g: this.g.chip, m: M.chain(M.t(...p), M.ry(rot * .7), M.rx(p[1] <= .021 ? Math.PI / 2 : rot), M.s(sc)), thin: .4, noShadow: 1 });
      }
    });
  }
  caretOn(t) { const s = this.seg; if (t > s[3].press && t < this.B.lift) return true; if (s.some(g => t > g.press - .02 && t < g.release + .1)) return true; if (t > this.B.lift - .2 && t < this.B.logo + 1.8) return true; return t < this.B.lift || (t % 1) < .5; }
  decR() { const u = this.logo, w = 18.5, h = w / 4; return [u[0] - w * .5 * (this.w1 / 2048) - .2, u[2] + 5.35, w, h]; }
  decP(t) { const L = this.B.logo; return [(6 + (this.w1 + 26) * E.io((t - L - .10) / .65)) / 2048 * (t > L + .1 ? 1 : 0), (6 + (this.w2 + 26) * E.io((t - L - 1.0) / .65)) / 2048 * (t > L + 1 ? 1 : 0)]; }
  caret(t, ms, dark, up) {
    const S = this.tip.S, on = this.caretOn(t), i = this.jAt(S); let p = [i[0], this.yAt(S), i[2]], m; if (this.tip && S > this.seg[0].s0 + .2) p = [...this.tip.p];
    const pw = this.B.pw, hopT = (t - (pw - .28)) / .26; const px = this.jAt(this.L)[0] + .28;
    if (t > pw - .28 && t < this.B.lift) { const a = clamp(hopT); p = [mix(p[0], px, E.io(a)), this.yAt(this.L) + .5 * Math.sin(Math.PI * a), p[2] + mix(0, .02, a)]; }
    const col = V.lerp([.018, .016, .02], [1, .62, .38], dark * (1 - .0)), pwc = ss(pw - .3, pw, t) * (1 - ss(this.B.lift - .1, this.B.lift + .1, t)), em = V.mul(V.lerp([1, .52, .26], [.36, .055, .012], pwc), dark * 2.6);
    if (t >= this.B.lift) { // follows the end of the strip, then types on the floor
      const r = this.decR(), L = this.B.logo, u2 = r[2] / 2048, px1 = 118 * u2, line = (n, w, a, b) => [r[0] + (20 + w * E.io((t - a) / (b - a))) * u2, .05, r[1] + (n ? 330 : 130) * u2 - px1 * .34]; const fl = E.io((t - this.B.lift - .9) / .6), q = [this.tip.p[0], this.tip.p[1], this.tip.p[2]];
      const l1 = line(0, this.w1 + 26, L + .10, L + .75), l2 = line(1, this.w2 + 26, L + 1.0, L + 1.65), j = E.io((t - L + .28) / .34), j2 = E.io((t - L - .80) / .16); let f = V.lerp(q, l1, j); f[1] += 2.4 * Math.sin(Math.PI * j); f = V.lerp(f, l2, j2);
      const sc = mix(1, .82, j); if (on) ms.push({ g: this.g.caret, m: M.chain(M.t(...f), M.rx(-Math.PI / 2 * fl), M.s(sc * mix(1, 1.35, fl), sc, sc)), alb: V.lerp(col, [.97, .96, .94], j), emit: em }); return f;
    }
    const e = t < this.seg[0].press ? 1 : 1, sq = 1 + .10 * this.env(t); if (on) ms.push({ g: this.g.caret, m: M.chain(M.t(...p), M.ry(i[3]), M.s(1, sq * e, 1)), alb: col, emit: em }); return p;
  }
  reliefs(t, at, dark, up) {
    const o = [], s = this.seg, fr = (k, n, m) => { const e = clamp(this.env(t, k) * m) * (n - 1), i = Math.min(n - 2, Math.floor(e)); return [i, i + 1, e - i]; };
    const put = (name, n, k, x, y, z, size, face, t0, t1, follow, a0, o2 = {}) => { if (t < t0 - .1 || t > t1 + .1) return; const vis = ss(t0, t0 + .35, t) * (1 - ss(t1 - .35, t1, t)) * (o2.v || 1); const X = x + (at[0] - a0) * follow; o.push({ tex: this.tex[name], m: M.chain(M.t(X, y, z), M.ry(face < 0 ? Math.PI : 0), M.s(size, size, size * (o2.dz || .16))), fr: n > 1 ? fr(k, n, 1.08) : [0, 0, 0], vis, lift: .16, bias: -.2, ...o2 }); };
    const g = i => this.jAt(s[i].s0), b = g(1), c = g(2), d = g(3);
    put('en', 7, 0, 13.4 + this.enX(t)[0], 3.15, -8.2, 10.4, 1, -9, s[1].press + .40, .50, 4.4);
    put('fr', 7, 1, b[0] + 5.0, 3.15, b[2] - 8.2, 10.4, 1, s[1].press + .10, s[2].press - .38, .40, b[0]);
    put('ar', 7, 2, c[0] + 5.6 + this.arX(t)[0], 3.25, c[2] + 8.2, 10.6, -1, s[2].press + .02, s[2].release + .72, .30, c[0]);
    put('ear', 1, 3, d[0] + 4.6, 3.75, d[2] - 6.4, 8.8, 1, s[3].press + .1, this.B.pw - .3, .62, d[0], { glow: 7 * ss(s[3].press + .22, s[3].press + .8, t), lift: .02, dz: .095, grid: 220 });
    return o;
  }
}
