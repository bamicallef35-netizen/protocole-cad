// Protocole — geometry kernel. All lengths in millimetres.

export const D2R = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  madd: (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
const { sub, dot, madd, dist } = v3;

export function randUnit(R) {
  const z = R() * 2 - 1, t = R() * Math.PI * 2, r = Math.sqrt(1 - z * z);
  return [r * Math.cos(t), z, r * Math.sin(t)];
}

// Ericson, closest points between two segments.
export function segSegDist(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s, t;
  if (a <= 1e-9 && e <= 1e-9) return dist(p1, p2);
  if (a <= 1e-9) { s = 0; t = clamp(f / e, 0, 1); }
  else {
    const c = dot(d1, r);
    if (e <= 1e-9) { t = 0; s = clamp(-c / a, 0, 1); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den !== 0 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  return dist(madd(p1, d1, s), madd(p2, d2, t));
}

export function pointSegDist(p, a, b) {
  const ab = sub(b, a);
  const t = clamp(dot(sub(p, a), ab) / (dot(ab, ab) || 1), 0, 1);
  return dist(p, madd(a, ab, t));
}

// ---------------------------------------------------------------- noise
export function makeNoise(seed) {
  const R = rng(seed);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  const p = new Uint8Array(512);
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const grad = (h, x, y, z) => {
    const hh = h & 15, u = hh < 8 ? x : y, v = hh < 4 ? y : (hh === 12 || hh === 14 ? x : z);
    return ((hh & 1) ? -u : u) + ((hh & 2) ? -v : v);
  };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  return function noise(x, y, z) {
    let X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    x -= X; y -= Y; z -= Z; X &= 255; Y &= 255; Z &= 255;
    const u = fade(x), v = fade(y), w = fade(z);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z, B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    return lerp(
      lerp(lerp(grad(p[AA], x, y, z), grad(p[BA], x - 1, y, z), u), lerp(grad(p[AB], x, y - 1, z), grad(p[BB], x - 1, y - 1, z), u), v),
      lerp(lerp(grad(p[AA + 1], x, y, z - 1), grad(p[BA + 1], x - 1, y, z - 1), u), lerp(grad(p[AB + 1], x, y - 1, z - 1), grad(p[BB + 1], x - 1, y - 1, z - 1), u), v),
      w);
  };
}

export function fbm(noise, x, y, z, oct) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

// ---------------------------------------------------------------- envelope SDF
export const smin = (a, b, k) => {
  if (k <= 0) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a, b, k) => -smin(-a, -b, k);

function sdCapsule(x, y, z, a, b, r) {
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const bb = bax * bax + bay * bay + baz * baz;
  let h = bb > 0 ? (pax * bax + pay * bay + paz * baz) / bb : 0;
  h = h < 0 ? 0 : h > 1 ? 1 : h;
  const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

/**
 * Builds the envelope: smooth union of spheres/limbs, displaced by fbm "humours",
 * carved by random-walk tunnels, clipped flat at the ground (y = 0).
 * Returns f(x,y,z) (negative inside) with f.bounds.
 */
export function buildEnvelope(env, seed, opts = {}) {
  const blobs = env.blobs.map((b) => ({ a: b.a, b: b.type === 'capsule' ? b.b : b.a, r: b.r }));
  const k = env.blend, amp = env.humourAmp, freq = 1 / Math.max(40, env.humourScale), oct = Math.max(1, env.humourOct | 0);
  const noise = makeNoise((seed * 2654435761) ^ 0x5bd1e995);
  const band = amp * 1.05 + 1, inner = (opts.innerBand || 0) + band;

  function base(x, y, z) {
    let d = 1e9;
    for (let i = 0; i < blobs.length; i++) { const b = blobs[i]; d = smin(d, sdCapsule(x, y, z, b.a, b.b, b.r), k); }
    return d;
  }

  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const b of blobs) for (const p of [b.a, b.b]) for (let i = 0; i < 3; i++) {
    mn[i] = Math.min(mn[i], p[i] - b.r); mx[i] = Math.max(mx[i], p[i] + b.r);
  }
  const pad = amp + k * 0.25 + 30;
  for (let i = 0; i < 3; i++) { mn[i] -= pad; mx[i] += pad; }
  mn[1] = -40; mx[1] = Math.max(mx[1], 120);

  // tunnels: random walks of capsules
  const tunnels = [];
  const nT = env.tunnels | 0, tr = env.tunnelR;
  if (nT > 0 && blobs.length) {
    const R = rng(seed * 7 + 101);
    for (let t = 0; t < nT; t++) {
      let p = null;
      for (let tries = 0; tries < 300 && !p; tries++) {
        const c = [lerp(mn[0], mx[0], R()), lerp(tr * 1.1, Math.max(tr * 1.2, mx[1] * 0.65), R()), lerp(mn[2], mx[2], R())];
        if (base(c[0], c[1], c[2]) < -tr * 0.4) p = c;
      }
      if (!p) continue;
      let d = v3.norm([R() - 0.5, (R() - 0.5) * 0.3, R() - 0.5]);
      for (let s = 0; s < 6; s++) {
        const q = madd(p, d, tr * 2.2);
        tunnels.push({ a: p, b: q, r: tr * (0.8 + 0.4 * R()) });
        p = q;
        d = v3.norm(madd(d, randUnit(R), 0.6));
        d[1] *= 0.5;
        if (p[1] < tr * 1.2) d[1] = Math.abs(d[1]) + 0.1;
        d = v3.norm(d);
      }
    }
  }
  const tk = tr * 0.35;

  function f(x, y, z) {
    let d = base(x, y, z);
    if (amp > 0 && d < band && d > -inner) d += amp * fbm(noise, x * freq, y * freq, z * freq, oct);
    for (let i = 0; i < tunnels.length; i++) {
      const t = tunnels[i];
      const dt = sdCapsule(x, y, z, t.a, t.b, t.r);
      if (dt + d < tk) d = smax(d, -dt, tk);
    }
    return d > -y ? d : -y;
  }
  f.bounds = { min: mn, max: mx };
  f.tunnels = tunnels;
  return f;
}

export function gradient(f, p, h = 2) {
  const gx = f(p[0] + h, p[1], p[2]) - f(p[0] - h, p[1], p[2]);
  const gy = f(p[0], p[1] + h, p[2]) - f(p[0], p[1] - h, p[2]);
  const gz = f(p[0], p[1], p[2] + h) - f(p[0], p[1], p[2] - h);
  const l = Math.hypot(gx, gy, gz) || 1;
  return [gx / l, gy / l, gz / l];
}

// ---------------------------------------------------------------- 3D meshing (naive surface nets)
export function sampleGrid3(f, mn, mx, cell) {
  const nx = Math.ceil((mx[0] - mn[0]) / cell) + 1, ny = Math.ceil((mx[1] - mn[1]) / cell) + 1, nz = Math.ceil((mx[2] - mn[2]) / cell) + 1;
  const v = new Float32Array(nx * ny * nz);
  let n = 0;
  for (let k = 0; k < nz; k++) { const z = mn[2] + k * cell;
    for (let j = 0; j < ny; j++) { const y = mn[1] + j * cell;
      for (let i = 0; i < nx; i++) v[n++] = f(mn[0] + i * cell, y, z); } }
  return { v, nx, ny, nz, mn, cell };
}

const CO = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const CE = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

export function surfaceNets(grid) {
  const { v, nx, ny, nz, mn, cell } = grid;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const val = new Float32Array(8);
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const o = CO[c];
      val[c] = v[(i + o[0]) + nx * ((j + o[1]) + ny * (k + o[2]))];
      if (val[c] < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let e = 0; e < 12; e++) {
      const a = CE[e][0], b = CE[e][1];
      if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
      const t = val[a] / (val[a] - val[b]);
      const A = CO[a], B = CO[b];
      sx += A[0] + t * (B[0] - A[0]); sy += A[1] + t * (B[1] - A[1]); sz += A[2] + t * (B[2] - A[2]); n++;
    }
    cellVert[i + cx * (j + cy * k)] = pos.length / 3;
    pos.push(mn[0] + (i + sx / n) * cell, mn[1] + (j + sy / n) * cell, mn[2] + (k + sz / n) * cell);
  }
  const idx = [];
  const C = (i, j, k) => cellVert[i + cx * (j + cy * k)];
  const quad = (a, b, c, d, inside) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (inside) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v0 = v[i + nx * (j + ny * k)], in0 = v0 < 0;
    if (i < cx && j > 0 && k > 0 && j < cy && k < cz) {
      if ((v[i + 1 + nx * (j + ny * k)] < 0) !== in0) quad(C(i, j - 1, k - 1), C(i, j, k - 1), C(i, j, k), C(i, j - 1, k), in0);
    }
    if (j < cy && i > 0 && k > 0 && i < cx && k < cz) {
      if ((v[i + nx * (j + 1 + ny * k)] < 0) !== in0) quad(C(i - 1, j, k - 1), C(i - 1, j, k), C(i, j, k), C(i, j, k - 1), in0);
    }
    if (k < cz && i > 0 && j > 0 && i < cx && j < cy) {
      if ((v[i + nx * (j + ny * (k + 1))] < 0) !== in0) quad(C(i - 1, j - 1, k), C(i, j - 1, k), C(i, j, k), C(i - 1, j, k), in0);
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

// ---------------------------------------------------------------- 2D slicing
/** Samples f on a horizontal plane. (nx-1) and (nz-1) must be multiples of 4. Far-field points are interpolated. */
export function slice2(f, y, x0, z0, nx, nz, cell) {
  const out = new Float32Array(nx * nz);
  const S = 4, cnx = (nx - 1) / S + 1, cnz = (nz - 1) / S + 1;
  const cv = new Float32Array(cnx * cnz);
  for (let cj = 0; cj < cnz; cj++) for (let ci = 0; ci < cnx; ci++) cv[ci + cnx * cj] = f(x0 + ci * S * cell, y, z0 + cj * S * cell);
  const thr = 2.2 * S * cell;
  for (let cj = 0; cj < cnz - 1; cj++) for (let ci = 0; ci < cnx - 1; ci++) {
    const a = cv[ci + cnx * cj], b = cv[ci + 1 + cnx * cj], c = cv[ci + 1 + cnx * (cj + 1)], d = cv[ci + cnx * (cj + 1)];
    const far = (a > thr && b > thr && c > thr && d > thr) || (a < -thr && b < -thr && c < -thr && d < -thr);
    for (let jj = 0; jj <= S; jj++) for (let ii = 0; ii <= S; ii++) {
      const i = ci * S + ii, j = cj * S + jj;
      if (far) { const u = ii / S, w = jj / S; out[i + nx * j] = (a * (1 - u) + b * u) * (1 - w) + (d * (1 - u) + c * u) * w; }
      else out[i + nx * j] = f(x0 + i * cell, y, z0 + j * cell);
    }
  }
  return out;
}

/** Marching squares → closed loops [[x,z],...]. Negative = inside. */
export function marchingSquares(vals, nx, nz, x0, z0, cell) {
  const adj = new Map();
  const link = (a, b) => {
    let A = adj.get(a); if (!A) adj.set(a, A = []); A.push(b);
    let B = adj.get(b); if (!B) adj.set(b, B = []); B.push(a);
  };
  const H = (i, j) => 2 * (i + nx * j), V = (i, j) => 2 * (i + nx * j) + 1;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = vals[i + nx * j], b = vals[i + 1 + nx * j], c = vals[i + 1 + nx * (j + 1)], d = vals[i + nx * (j + 1)];
    const m = (a < 0 ? 1 : 0) | (b < 0 ? 2 : 0) | (c < 0 ? 4 : 0) | (d < 0 ? 8 : 0);
    if (m === 0 || m === 15) continue;
    const e0 = H(i, j), e1 = V(i + 1, j), e2 = H(i, j + 1), e3 = V(i, j);
    switch (m) {
      case 1: case 14: link(e3, e0); break;
      case 2: case 13: link(e0, e1); break;
      case 3: case 12: link(e3, e1); break;
      case 4: case 11: link(e1, e2); break;
      case 6: case 9: link(e0, e2); break;
      case 7: case 8: link(e3, e2); break;
      // saddles: diagonal inside corners are kept separate, matching 4-connected labelling
      case 5: link(e3, e0); link(e1, e2); break;
      case 10: link(e0, e1); link(e2, e3); break;
    }
  }
  const point = (id) => {
    const vert = id & 1, base = id >> 1, i = base % nx, j = (base - i) / nx;
    if (!vert) { const va = vals[i + nx * j], vb = vals[i + 1 + nx * j]; const t = va / (va - vb); return [x0 + (i + t) * cell, z0 + j * cell]; }
    const va = vals[i + nx * j], vb = vals[i + nx * (j + 1)]; const t = va / (va - vb); return [x0 + i * cell, z0 + (j + t) * cell];
  };
  const insideIdx = (id) => {
    const vert = id & 1, base = id >> 1, i = base % nx, j = (base - i) / nx;
    const k0 = i + nx * j, k1 = vert ? i + nx * (j + 1) : i + 1 + nx * j;
    return vals[k0] < 0 ? k0 : k1;
  };
  const loops = [], seen = new Set();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop = [];
    loop.inside = insideIdx(start);
    let prev = -1, cur = start;
    for (let guard = 0; guard < 1e6; guard++) {
      seen.add(cur); loop.push(point(cur));
      const nb = adj.get(cur);
      const next = nb[0] !== prev ? nb[0] : nb[1];
      if (next === undefined || next === start || seen.has(next)) break;
      prev = cur; cur = next;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

export function polyArea(p) {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i++) { const q = p[i], r = p[(i + 1) % n]; a += q[0] * r[1] - r[0] * q[1]; }
  return a / 2;
}
export function polyPerimeter(p) {
  let s = 0;
  for (let i = 0, n = p.length; i < n; i++) { const q = p[i], r = p[(i + 1) % n]; s += Math.hypot(r[0] - q[0], r[1] - q[1]); }
  return s;
}
export function pointInPoly(x, z, p) {
  let inside = false;
  for (let i = 0, n = p.length, j = n - 1; i < n; j = i++) {
    const xi = p[i][0], zi = p[i][1], xj = p[j][0], zj = p[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}
export function bbox2(p) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
  return { x0, z0, x1, z1, w: x1 - x0, h: z1 - z0 };
}

function rdp(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]], t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0], az = pts[a][1], dx = pts[b][0] - ax, dz = pts[b][1] - az, L2 = dx * dx + dz * dz || 1e-12;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const t = clamp(((pts[i][0] - ax) * dx + (pts[i][1] - az) * dz) / L2, 0, 1);
      const px = ax + t * dx - pts[i][0], pz = az + t * dz - pts[i][1], d = px * px + pz * pz;
      if (d > md) { md = d; mi = i; }
    }
    if (md > t2 && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
export function simplifyLoop(loop, tol) {
  if (loop.length < 8) return loop;
  let far = 0, fd = 0;
  for (let i = 1; i < loop.length; i++) { const d = (loop[i][0] - loop[0][0]) ** 2 + (loop[i][1] - loop[0][1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const A = rdp(loop.slice(0, far + 1), tol), B = rdp(loop.slice(far).concat([loop[0]]), tol);
  const out = A.slice(0, -1).concat(B.slice(0, -1));
  return out.length >= 3 ? out : loop;
}

export function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// ---------------------------------------------------------------- nesting
/** First-fit-decreasing 1D cutting of items from stock bars. */
export function packBars(items, stock, kerf = 3) {
  const sorted = items.slice().sort((a, b) => b.len - a.len);
  const bars = [], oversize = [];
  for (const it of sorted) {
    if (it.len > stock) { oversize.push(it); continue; }
    let bar = bars.find((b) => b.used + it.len + kerf <= stock + 1e-6);
    if (!bar) { bar = { items: [], used: 0 }; bars.push(bar); }
    bar.items.push(it); bar.used += it.len + kerf;
  }
  const used = items.reduce((s, it) => s + (it.len <= stock ? it.len : 0), 0);
  return { bars, oversize, waste: bars.length ? 1 - used / (bars.length * stock) : 0 };
}

/** Shelf nesting of rectangles onto sheets. parts: {w,h,...}. Returns placements with sheet index, x, y, rot. */
export function shelfPack(parts, W, H, gap, margin) {
  const uw = W - 2 * margin, uh = H - 2 * margin;
  const items = parts.map((p, i) => {
    let w = p.w, h = p.h, rot = false;
    if (h > w && h <= uw && w <= uh) { [w, h] = [h, w]; rot = true; }
    if (w > uw && h <= uw && w <= uh) { [w, h] = [h, w]; rot = !rot; }
    return { i, w, h, rot };
  }).sort((a, b) => b.h - a.h);
  const sheets = [], place = new Array(parts.length), oversize = [];
  for (const it of items) {
    if (it.w > uw + 1e-6 || it.h > uh + 1e-6) { oversize.push(it.i); continue; }
    let done = false;
    for (let s = 0; s < sheets.length && !done; s++) {
      const sh = sheets[s];
      for (const row of sh.rows) {
        if (it.h <= row.h && row.x + it.w <= uw + 1e-6) { place[it.i] = { sheet: s, x: margin + row.x, y: margin + row.y, rot: it.rot, w: it.w, h: it.h }; row.x += it.w + gap; done = true; break; }
      }
      if (!done && sh.top + it.h <= uh + 1e-6) {
        const row = { y: sh.top, h: it.h, x: it.w + gap };
        sh.rows.push(row); place[it.i] = { sheet: s, x: margin, y: margin + row.y, rot: it.rot, w: it.w, h: it.h };
        sh.top += it.h + gap; done = true;
      }
    }
    if (!done) {
      const sh = { rows: [{ y: 0, h: it.h, x: it.w + gap }], top: it.h + gap, area: 0 };
      sheets.push(sh); place[it.i] = { sheet: sheets.length - 1, x: margin, y: margin, rot: it.rot, w: it.w, h: it.h };
    }
  }
  return { sheetCount: sheets.length, place, oversize };
}

// ---------------------------------------------------------------- material library (prices are rough EUR estimates)
export const MATERIALS = {
  rods: {
    steel8: { name: 'Steel rod Ø8 (S235)', D: 8, t: 0, E: 210000, rho: 7850, fy: 235, stock: 3000, price: 1.8 },
    steel10: { name: 'Steel rod Ø10 (S235)', D: 10, t: 0, E: 210000, rho: 7850, fy: 235, stock: 3000, price: 2.6 },
    ss12: { name: 'Stainless tube Ø12×1', D: 12, t: 1, E: 193000, rho: 8000, fy: 205, stock: 3000, price: 5.5 },
    alu16: { name: 'Aluminium tube Ø16×1.5', D: 16, t: 1.5, E: 69000, rho: 2700, fy: 160, stock: 3000, price: 4.2 },
    oak16: { name: 'Hardwood dowel Ø16', D: 16, t: 0, E: 11000, rho: 700, fy: 35, stock: 2400, price: 2.2 },
    gfrp10: { name: 'GFRP rod Ø10', D: 10, t: 0, E: 40000, rho: 1900, fy: 400, stock: 3000, price: 3.4 },
  },
  sheets: {
    birch18: { name: 'Birch plywood 18 mm', t: 18, w: 2440, h: 1220, rho: 680, price: 96, laser: false },
    birch12: { name: 'Birch plywood 12 mm', t: 12, w: 2440, h: 1220, rho: 680, price: 72, laser: false },
    ply9: { name: 'Poplar plywood 9 mm', t: 9, w: 2440, h: 1220, rho: 450, price: 38, laser: true },
    mdf18: { name: 'MDF 18 mm', t: 18, w: 2440, h: 1220, rho: 750, price: 34, laser: false },
    acryl10: { name: 'Cast acrylic 10 mm', t: 10, w: 2050, h: 1520, rho: 1190, price: 210, laser: true },
    cork25: { name: 'Expanded cork 25 mm', t: 25, w: 1000, h: 500, rho: 120, price: 14, laser: false },
  },
  tubes: {
    glass50: { name: 'Borosilicate tube Ø50×2.5', D: 50, t: 2.5, rho: 2230, stock: 1500, price: 22 },
    acryl40: { name: 'Acrylic tube Ø40×3', D: 40, t: 3, rho: 1190, stock: 2000, price: 9 },
    card76: { name: 'Cardboard tube Ø76×4', D: 76, t: 4, rho: 700, stock: 1500, price: 3 },
    pvc32: { name: 'PVC pipe Ø32×1.8', D: 32, t: 1.8, rho: 1400, stock: 3000, price: 1.6 },
  },
  hairs: {
    gfrp3: { name: 'GFRP rod Ø3', D: 3, E: 40000, rho: 1900, fy: 500, stock: 2000, price: 0.45 },
    gfrp5: { name: 'GFRP rod Ø5', D: 5, E: 40000, rho: 1900, fy: 500, stock: 2000, price: 0.9 },
    wire2: { name: 'Spring steel wire Ø2', D: 2, E: 200000, rho: 7850, fy: 1400, stock: 1000, price: 0.35 },
    rattan6: { name: 'Rattan core Ø6', D: 6, E: 6000, rho: 600, fy: 45, stock: 1800, price: 0.25 },
    carbon2: { name: 'Carbon rod Ø2', D: 2, E: 130000, rho: 1600, fy: 1500, stock: 1000, price: 1.1 },
  },
};
export const CUTTERS = {
  cnc: { name: 'CNC router · 2500×1250 bed', bedW: 2500, bedH: 1250, maxT: 60, gap: 14, margin: 15, tool: 6, laser: false },
  laser: { name: 'CO₂ laser · 1300×900 bed', bedW: 1300, bedH: 900, maxT: 12, gap: 4, margin: 8, tool: 0.2, laser: true },
};
export const PRINTERS = {
  p220: { name: 'Printer · 220 mm cube', bed: 220 },
  p256: { name: 'Printer · 256 mm cube', bed: 256 },
  p350: { name: 'Printer · 350 mm cube', bed: 350 },
};
