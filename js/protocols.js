// Protocole — the four machinic protocols. Each turns the envelope into buildable parts.
import {
  rng, v3, randUnit, makeNoise, fbm, gradient, segSegDist, pointSegDist, clamp, D2R,
  sampleGrid3, surfaceNets, slice2, marchingSquares, polyArea, simplifyLoop, bbox2,
} from './core.js';

const { add, sub, mul, madd, dot, dist, norm } = v3;

// ------------------------------------------------------------------ spatial hash
function makeHash(cs) {
  const H = new Map();
  const key = (ix, iy, iz) => (ix + 512) * 1048576 + (iy + 512) * 1024 + (iz + 512);
  return {
    put(p, id) { const k = key(Math.floor(p[0] / cs), Math.floor(p[1] / cs), Math.floor(p[2] / cs)); let a = H.get(k); if (!a) H.set(k, a = []); a.push(id); },
    query(p, r, out = []) {
      const n = Math.ceil(r / cs), ix = Math.floor(p[0] / cs), iy = Math.floor(p[1] / cs), iz = Math.floor(p[2] / cs);
      for (let dx = -n; dx <= n; dx++) for (let dy = -n; dy <= n; dy++) for (let dz = -n; dz <= n; dz++) {
        const a = H.get(key(ix + dx, iy + dy, iz + dz)); if (a) for (const id of a) out.push(id);
      }
      return out;
    },
  };
}

// ================================================================== SECRETION
/**
 * Stochastic rod growth. Agents start from ground seeds and secrete straight members,
 * steered by gravity, a noise flow field and a target depth below the skin. Agents fuse
 * with nearby nodes (anastomosis) and a bracing pass reticulates the lattice. Every
 * member is admitted only if it satisfies the fabrication constraints: length window,
 * valence, minimum angle between sockets at both ends and clearance to every other member.
 */
export function genSecretion(f, P, seed, rod) {
  const R = rng(seed * 977 + 13);
  const B = f.bounds;
  const noise = makeNoise(seed * 131 + 5);
  const nodes = [], inc = [], edges = [];
  const cs = Math.max(120, P.maxLen);
  const nH = makeHash(cs), eH = makeHash(cs);
  const clear = Math.max(P.clearance, rod.D * 2.5);
  const cosMin = Math.cos(P.minAngle * D2R);
  const minNode = P.minLen * 0.9;

  const addNode = (p, support) => { const id = nodes.length; nodes.push({ p, support: !!support }); inc.push([]); nH.put(p, id); return id; };
  const connected = (a, b) => inc[a].some((e) => e.o === b);
  const angleOK = (a, u) => { for (const e of inc[a]) if (dot(u, e.u) > cosMin) return false; return true; };
  const inside = (p, margin) => f(p[0], p[1], p[2]) < -margin;

  function collides(pa, pb, a, b) {
    const mid = mul(add(pa, pb), 0.5), L = dist(pa, pb);
    for (const ei of eH.query(mid, L / 2 + P.maxLen / 2 + clear)) {
      const [i, j] = edges[ei];
      if (i === a || i === b || j === a || j === b) continue;
      if (segSegDist(pa, pb, nodes[i].p, nodes[j].p) < clear) return true;
    }
    for (const ni of nH.query(mid, L / 2 + clear)) {
      if (ni === a || ni === b) continue;
      if (pointSegDist(nodes[ni].p, pa, pb) < clear) return true;
    }
    return false;
  }
  function canLink(a, b) {
    if (a === b || connected(a, b)) return false;
    if (inc[a].length >= P.maxValence || inc[b].length >= P.maxValence) return false;
    if (nodes[a].support && nodes[b].support) return false;
    const pa = nodes[a].p, pb = nodes[b].p, L = dist(pa, pb);
    if (L < P.minLen || L > P.maxLen) return false;
    const u = mul(sub(pb, pa), 1 / L);
    if (!angleOK(a, u) || !angleOK(b, mul(u, -1))) return false;
    if (!inside(mul(add(pa, pb), 0.5), -P.skinTol)) return false;
    return !collides(pa, pb, a, b);
  }
  function link(a, b) {
    const pa = nodes[a].p, pb = nodes[b].p, u = norm(sub(pb, pa)), e = edges.length;
    edges.push([a, b]);
    inc[a].push({ e, o: b, u }); inc[b].push({ e, o: a, u: mul(u, -1) });
    eH.put(mul(add(pa, pb), 0.5), e);
  }
  function canGrow(a, q) {
    if (q[1] < P.minLen * 0.5) return false;
    if (!inside(q, rod.D * 2)) return false;
    if (inc[a].length >= P.maxValence) return false;
    const pa = nodes[a].p, L = dist(pa, q);
    if (L < P.minLen || L > P.maxLen) return false;
    if (!angleOK(a, mul(sub(q, pa), 1 / L))) return false;
    for (const ni of nH.query(q, minNode)) if (dist(nodes[ni].p, q) < minNode) return false;
    return !collides(pa, q, a, -1);
  }

  // ground seeds, Poisson-spaced inside the footprint
  const fx = B.max[0] - B.min[0], fz = B.max[2] - B.min[2];
  const spacing = Math.max(P.minLen * 1.5, Math.sqrt((fx * fz) / Math.max(1, P.seeds)) * 0.55);
  const seeds = [];
  for (let t = 0; t < 6000 && seeds.length < P.seeds; t++) {
    const x = B.min[0] + R() * fx, z = B.min[2] + R() * fz;
    if (f(x, P.minLen * 0.6, z) > -P.minLen * 0.25) continue;
    if (seeds.some((s) => Math.hypot(nodes[s].p[0] - x, nodes[s].p[2] - z) < spacing)) continue;
    seeds.push(addNode([x, 0, z], true));
  }

  const fs = 1 / 900;
  const flow = (p) => [noise(p[0] * fs, p[1] * fs, p[2] * fs), noise(p[0] * fs + 31.4, p[1] * fs - 7.1, p[2] * fs + 11.7), noise(p[0] * fs - 17.9, p[1] * fs + 23.3, p[2] * fs - 5.5)];

  let agents = seeds.map((n) => ({ n, d: norm([(R() - 0.5) * 0.6, 1, (R() - 0.5) * 0.6]) }));
  let gen = 0, fused = 0, stall = 0;
  while (seeds.length && nodes.length < P.maxNodes && gen < 600 && stall < 25) {
    gen++;
    // re-secretion: when agents die out, new ones sprout from existing nodes
    const want = Math.max(2, seeds.length);
    for (let s = 0; s < want * 3 && agents.length < want; s++) {
      const id = Math.floor(R() * nodes.length);
      if (inc[id].length >= P.maxValence - 1) continue;
      let d = [0, 0, 0];
      for (const e of inc[id]) d = madd(d, e.u, -1);
      agents.push({ n: id, d: norm(madd(madd(d, randUnit(R), 0.9), [0, 1, 0], P.upBias)) });
    }
    const before = nodes.length + edges.length;
    const next = [];
    for (let i = agents.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = agents[i]; agents[i] = agents[j]; agents[j] = t; }
    for (const ag of agents) {
      if (nodes.length >= P.maxNodes) break;
      const p = nodes[ag.n].p;
      let done = false;
      for (let attempt = 0; attempt < 10 && !done; attempt++) {
        let d = madd(ag.d, randUnit(R), P.jitter * (1 + attempt * 0.3));
        d = madd(d, [0, 1, 0], P.upBias);
        d = madd(d, flow(p), P.flow);
        if (P.cling > 0) {
          const fp = f(p[0], p[1], p[2]);
          const g = gradient(f, p, 4);
          d = madd(d, g, -P.cling * clamp((fp + P.depth) / Math.max(P.step, 1), -1.5, 1.5));
        }
        d = norm(d);
        const q = madd(p, d, P.step * (0.85 + 0.3 * R()));
        if (R() < P.fuse) {
          const cand = nH.query(q, P.fuseR).filter((id) => id !== ag.n && dist(nodes[id].p, q) < P.fuseR)
            .sort((a, b) => dist(nodes[a].p, q) - dist(nodes[b].p, q));
          for (const c of cand.slice(0, 6)) if (canLink(ag.n, c)) {
            link(ag.n, c); fused++; done = true;
            if (R() < 0.35) next.push({ n: c, d });
            break;
          }
          if (done) break;
        }
        if (canGrow(ag.n, q)) {
          const id = addNode(q, false); link(ag.n, id); done = true;
          next.push({ n: id, d });
          if (R() < P.branch) next.push({ n: ag.n, d: norm(madd(d, randUnit(R), 1.4)) });
        }
      }
    }
    agents = next;
    stall = nodes.length + edges.length === before ? stall + 1 : 0;
  }

  // reticulation: bracing members to near neighbours
  const order = nodes.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
  let braces = 0;
  for (const i of order) {
    if (nodes[i].support) continue;
    const want = Math.floor(P.brace * 3 + R());
    if (!want) continue;
    const pi = nodes[i].p;
    const cand = nH.query(pi, P.braceR).filter((j) => j !== i && dist(nodes[j].p, pi) <= P.braceR && !connected(i, j))
      .sort((a, b) => dist(nodes[a].p, pi) - dist(nodes[b].p, pi));
    let added = 0;
    for (const j of cand) { if (added >= want) break; if (canLink(i, j)) { link(i, j); added++; braces++; } }
  }

  // prune dangling tips
  const alive = new Uint8Array(nodes.length).fill(1), eAlive = new Uint8Array(edges.length).fill(1);
  const deg = inc.map((a) => a.length);
  for (let pass = 0; pass < P.prune; pass++) {
    const leaves = [];
    for (let i = 0; i < nodes.length; i++) if (alive[i] && !nodes[i].support && deg[i] <= 1) leaves.push(i);
    if (!leaves.length) break;
    for (const i of leaves) { alive[i] = 0; for (const e of inc[i]) if (eAlive[e.e]) { eAlive[e.e] = 0; deg[e.o]--; } }
  }
  for (let i = 0; i < nodes.length; i++) if (deg[i] <= 0) alive[i] = 0;
  const remap = new Int32Array(nodes.length).fill(-1), outN = [], outE = [];
  for (let i = 0; i < nodes.length; i++) if (alive[i]) { remap[i] = outN.length; outN.push(nodes[i]); }
  edges.forEach(([a, b], e) => { if (eAlive[e] && remap[a] >= 0 && remap[b] >= 0) outE.push([remap[a], remap[b]]); });
  return { nodes: outN, edges: outE, stats: { generations: gen, fused, braces, clearance: clear } };
}

// ================================================================== PILOSITY
/**
 * Hairs sprout from the envelope surface: Poisson-spaced, masked into patches by noise,
 * combed between surface normal and gravity, trimmed where they would re-enter the body.
 */
export function genPilosity(f, P, seed) {
  const R = rng(seed * 733 + 3);
  const noise = makeNoise(seed * 17 + 911);
  const B = f.bounds;
  const maxDim = Math.max(B.max[0] - B.min[0], B.max[1] - B.min[1], B.max[2] - B.min[2]);
  const mesh = surfaceNets(sampleGrid3(f, B.min, B.max, maxDim / 90));
  const pos = mesh.positions, idx = mesh.indices, nt = idx.length / 3;
  const cum = new Float64Array(nt);
  let total = 0;
  const vtx = (i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
  for (let t = 0; t < nt; t++) {
    const a = vtx(idx[3 * t]), b = vtx(idx[3 * t + 1]), c = vtx(idx[3 * t + 2]);
    let area = v3.len(v3.cross(sub(b, a), sub(c, a))) / 2;
    if (Math.min(a[1], b[1], c[1]) < P.groundClear) area = 0;
    total += area; cum[t] = total;
  }
  const H = Math.max(1, B.max[1]);
  const hash = makeHash(Math.max(10, P.spacing));
  const hairs = [];
  const wind = [Math.cos(P.windAz * D2R), 0, Math.sin(P.windAz * D2R)];
  const mf = 1 / Math.max(50, P.maskScale);
  const thr = 0.75 - 1.5 * P.coverage;
  let tries = 0;
  while (total > 0 && hairs.length < P.count && tries < P.count * 14) {
    tries++;
    const r = R() * total;
    let lo = 0, hi = nt - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
    const a = vtx(idx[3 * lo]), b = vtx(idx[3 * lo + 1]), c = vtx(idx[3 * lo + 2]);
    let u = R(), w = R(); if (u + w > 1) { u = 1 - u; w = 1 - w; }
    const p = madd(madd(a, sub(b, a), u), sub(c, a), w);
    if (fbm(noise, p[0] * mf, p[1] * mf, p[2] * mf, 2) * 1.6 < thr) continue;
    let crowded = false;
    for (const id of hash.query(p, P.spacing)) if (dist(hairs[id].p, p) < P.spacing) { crowded = true; break; }
    if (crowded) continue;
    const n = gradient(f, p, 3);
    const lv = noise(p[0] * mf * 2.3 + 40, p[1] * mf * 2.3, p[2] * mf * 2.3 - 12) * 1.6;
    let L = P.length * (1 + P.lengthVar * lv) * (1 + P.heightGrad * (p[1] / H - 0.5));
    L = clamp(L, P.length * 0.15, P.length * 2.5);
    let d = mul(n, 1 - P.comb);
    d = madd(d, [0, -1, 0], P.comb);
    d = madd(d, wind, P.wind);
    d = norm(madd(d, randUnit(R), P.jitter));
    const dn = dot(d, n);
    if (dn < 0.25) d = norm(madd(d, n, 0.35 - dn));
    let Lt = L;
    for (let s = 1; s <= 10; s++) {
      const q = madd(p, d, (L * s) / 10);
      if (f(q[0], q[1], q[2]) < 0 || q[1] < P.groundClear * 0.5) { Lt = (L * (s - 1)) / 10; break; }
    }
    if (Lt < Math.max(30, P.length * 0.15)) continue;
    hash.put(p, hairs.length);
    hairs.push({ p, n, d, L: Lt });
  }
  return { hairs, mesh, tries };
}

// ================================================================== TUBE STACK
function lineIntervals(fl, a0, a1, minStep) {
  const out = [];
  let a = a0, v = fl(a), inS = v < 0, start = a;
  while (a < a1) {
    const an = Math.min(a1, a + Math.max(minStep, Math.abs(v) * 0.7));
    const vn = fl(an);
    if ((vn < 0) !== inS) {
      let lo = a, hi = an, vlo = v;
      for (let it = 0; it < 16; it++) { const m = (lo + hi) / 2, vm = fl(m); if ((vm < 0) === (vlo < 0)) { lo = m; vlo = vm; } else hi = m; }
      const x = (lo + hi) / 2;
      if (!inS) { start = x; inS = true; } else { out.push([start, x]); inS = false; }
    }
    a = an; v = vn;
  }
  if (inS) out.push([start, a1]);
  return out;
}

/**
 * Hex-packed tubes cut to the envelope. Horizontal stacks are checked row by row:
 * a tube must rest in the cradle of two tubes below with its centre of mass over the
 * bearing; tubes with no bearing are removed when pruning is on.
 */
export function genTubes(f, P, tube) {
  const B = f.bounds, D = tube.D, r = D / 2;
  const pitch = D + P.gap, rowH = (pitch * Math.sqrt(3)) / 2;
  const g = P.shell > 0 ? (x, y, z) => { const d = f(x, y, z); const s = -(d + P.shell); return d > s ? d : s; } : f;
  const axis = P.axis;
  const tubes = [];
  let dropped = 0, split = 0;
  const pushSeg = (row, col, a0, a1, cross) => {
    const L = a1 - a0;
    if (L < P.minLen) { dropped++; return; }
    const pieces = Math.ceil(L / tube.stock);
    if (pieces > 1) split += pieces - 1;
    const pl = L / pieces;
    for (let k = 0; k < pieces; k++) {
      const Lr = Math.floor(pl / P.round) * P.round;
      if (Lr < P.minLen) { dropped++; continue; }
      const s0 = a0 + k * pl + (pl - Lr) / 2;
      tubes.push({ row, col, a0: s0, L: Lr, cross, status: 'ok' });
    }
  };
  if (axis === 'y') {
    const zs = B.min[2], xs = B.min[0];
    for (let k = 0; ; k++) {
      const z = zs + r + k * rowH; if (z > B.max[2]) break;
      for (let c = 0; ; c++) {
        const x = xs + r + (c + (k % 2) * 0.5) * pitch; if (x > B.max[0]) break;
        for (const [a0, a1] of lineIntervals((y) => g(x, y, z), 0.5, B.max[1], 4)) pushSeg(k, c, a0 < 2 ? 0 : a0, a1, [x, z]);
      }
    }
    for (const t of tubes) t.status = t.a0 <= 1 ? 'ground' : 'floating';
  } else {
    const along = axis === 'x' ? 0 : 2, lat = axis === 'x' ? 2 : 0;
    const l0 = B.min[lat] + r;
    for (let k = 0; ; k++) {
      const y = r + k * rowH; if (y > B.max[1]) break;
      for (let c = 0; ; c++) {
        const l = l0 + (c + (k % 2) * 0.5) * pitch; if (l > B.max[lat]) break;
        const fl = axis === 'x' ? (a) => g(a, y, l) : (a) => g(l, y, a);
        for (const [a0, a1] of lineIntervals(fl, B.min[along], B.max[along], 4)) pushSeg(k, c, a0, a1, [y, l]);
      }
    }
    // support analysis, bottom-up
    const byRow = new Map();
    for (const t of tubes) { let m = byRow.get(t.row); if (!m) byRow.set(t.row, m = new Map()); let a = m.get(t.col); if (!a) m.set(t.col, a = []); a.push(t); }
    const rows = [...byRow.keys()].sort((a, b) => a - b);
    for (const k of rows) {
      for (const [c, list] of byRow.get(k)) for (const t of list) {
        if (k === 0) { t.status = 'ground'; continue; }
        const below = byRow.get(k - 1);
        const cols = k % 2 === 1 ? [c, c + 1] : [c - 1, c];
        const side = cols.map((cc) => {
          let ov = 0, lo = Infinity, hi = -Infinity;
          for (const s of (below && below.get(cc)) || []) {
            if (s.status === 'removed') continue;
            const a = Math.max(t.a0, s.a0), b = Math.min(t.a0 + t.L, s.a0 + s.L);
            if (b > a) { ov += b - a; lo = Math.min(lo, a); hi = Math.max(hi, b); }
          }
          return { ov, lo, hi };
        });
        const cm = t.a0 + t.L / 2;
        const lo = Math.min(side[0].lo, side[1].lo), hi = Math.max(side[0].hi, side[1].hi);
        if (side[0].ov <= 0 && side[1].ov <= 0) t.status = 'floating';
        else if (side[0].ov >= P.bearing && side[1].ov >= P.bearing && cm >= lo && cm <= hi) t.status = 'cradled';
        else t.status = 'glued';
        t.bearing = side[0].ov + side[1].ov;
        if (P.prune && (t.status === 'floating' || (P.strict && t.status === 'glued'))) t.status = 'removed';
      }
    }
  }
  if (axis === 'y' && P.prune) for (const t of tubes) if (t.status === 'floating') t.status = 'removed';
  const kept = tubes.filter((t) => t.status !== 'removed');
  const removed = tubes.length - kept.length;
  kept.forEach((t, i) => { t.id = `T${String(i + 1).padStart(4, '0')}`; });
  return { tubes: kept, axis, D, r, pitch, rowH, dropped, removed, split };
}

// ================================================================== STRATA
/**
 * Slices the envelope into sheet-thickness laminations (optionally a hollow wall),
 * splits every layer into sheet-sized pieces with joints staggered layer to layer,
 * checks each piece bears on the layer below and places two registration dowels per piece.
 */
export function genStrata(f, P, sheet, cutter) {
  const B = f.bounds, t = sheet.t, wall = P.wall;
  const g = wall > 0 ? (x, y, z) => { const d = f(x, y, z); const s = -(d + wall); return d > s ? d : s; } : f;
  const effW = Math.min(sheet.w, cutter.bedW) - 2 * cutter.margin, effH = Math.min(sheet.h, cutter.bedH) - 2 * cutter.margin;
  const pieceX = Math.max(200, Math.min(P.pieceMax, effW)), pieceZ = Math.max(200, Math.min(P.pieceMax, effH));
  let cell = P.res, nS = 0, nSz = 0;
  if (P.split) {
    nS = Math.max(4, 2 * Math.round(pieceX / cell / 2));
    cell = pieceX / nS;
    nSz = Math.max(4, 2 * Math.floor(pieceZ / cell / 2));
  }
  const x0 = B.min[0] - 2 * cell, z0 = B.min[2] - 2 * cell;
  let nx = Math.ceil((B.max[0] - B.min[0]) / cell) + 5, nz = Math.ceil((B.max[2] - B.min[2]) / cell) + 5;
  nx = 4 * Math.ceil((nx - 1) / 4) + 1; nz = 4 * Math.ceil((nz - 1) / 4) + 1;
  const icx = Math.round(((B.min[0] + B.max[0]) / 2 - x0) / cell), icz = Math.round(((B.min[2] + B.max[2]) / 2 - z0) / cell);
  const offX = (L) => (((icx + (L % 2 ? 0 : nS / 2)) % nS) + nS) % nS;
  const offZ = (L) => (((icz + (L % 2 ? nSz / 2 : 0)) % nSz) + nSz) % nSz;
  const m = P.dowelD * 1.2 + 4;
  const nearCut = (i, j, L) => {
    if (!P.split) return false;
    const di = (((i - offX(L)) % nS) + nS) % nS, dj = (((j - offZ(L)) % nSz) + nSz) % nSz;
    return Math.min(di, nS - di) * cell < m || Math.min(dj, nSz - dj) * cell < m;
  };

  const layers = [];
  const N = nx * nz;
  let prevIn = null, prevVals = null, prevLab = null, prevPieceOf = null, prevPieces = null;
  let dropped = 0, floatingRemoved = 0;
  const stack = new Int32Array(N);
  const nL = Math.max(1, Math.floor(B.max[1] / t));
  for (let L = 0; L < nL; L++) {
    const y = (L + 0.5) * t;
    const vals = slice2(g, y, x0, z0, nx, nz, cell);
    if (P.split) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const di = (((i - offX(L)) % nS) + nS) % nS, dj = (((j - offZ(L)) % nSz) + nSz) % nSz;
      if (di === 0 || dj === 0) { const k = i + nx * j; if (vals[k] < 1e-3) vals[k] = 1e-3; }
    }
    const lab = new Int32Array(N).fill(-1);
    const comps = [];
    for (let s = 0; s < N; s++) {
      if (vals[s] >= 0 || lab[s] >= 0) continue;
      const id = comps.length, comp = { id, n: 0, contact: 0, deep: s, cand: [], loops: [] };
      let sp = 0; stack[sp++] = s; lab[s] = id;
      while (sp) {
        const k = stack[--sp];
        comp.n++;
        if (vals[k] < vals[comp.deep]) comp.deep = k;
        const i = k % nx, j = (k - i) / nx;
        if (prevIn && prevIn[k]) {
          comp.contact++;
          if (vals[k] <= -m && prevVals[k] <= -m && !nearCut(i, j, L) && !nearCut(i, j, L - 1)) comp.cand.push(k);
        }
        if (i > 0 && vals[k - 1] < 0 && lab[k - 1] < 0) { lab[k - 1] = id; stack[sp++] = k - 1; }
        if (i < nx - 1 && vals[k + 1] < 0 && lab[k + 1] < 0) { lab[k + 1] = id; stack[sp++] = k + 1; }
        if (j > 0 && vals[k - nx] < 0 && lab[k - nx] < 0) { lab[k - nx] = id; stack[sp++] = k - nx; }
        if (j < nz - 1 && vals[k + nx] < 0 && lab[k + nx] < 0) { lab[k + nx] = id; stack[sp++] = k + nx; }
      }
      comps.push(comp);
    }
    for (const loop of marchingSquares(vals, nx, nz, x0, z0, cell)) {
      const c = comps[lab[loop.inside]];
      if (!c) continue;
      const s = simplifyLoop(loop, cell * 0.12);
      s.area = Math.abs(polyArea(s));
      c.loops.push(s);
    }
    const pieces = [], pieceOf = new Int32Array(comps.length).fill(-1);
    const inside = new Uint8Array(N);
    for (const c of comps) {
      if (!c.loops.length) continue;
      c.loops.sort((a, b) => b.area - a.area);
      const outer = c.loops[0], holes = c.loops.slice(1);
      const area = outer.area - holes.reduce((s, h) => s + h.area, 0);
      if (area < P.minArea) { dropped++; continue; }
      const floating = L > 0 && c.contact === 0;
      if (floating && P.pruneFloating) { floatingRemoved++; continue; }
      const di = c.deep % nx, dj = (c.deep - di) / nx;
      const piece = {
        id: `L${String(L + 1).padStart(3, '0')}-${pieces.length + 1}`, layer: L, outer, holes, dowels: [], area,
        label: [x0 + di * cell, z0 + dj * cell], contact: L === 0 ? 1 : c.contact / c.n, floating, bbox: bbox2(outer),
      };
      pieceOf[c.id] = pieces.length;
      pieces.push(piece);
      c.keep = true;
      // dowels: two, as far apart as possible, shared with the piece(s) below
      if (L > 0 && c.cand.length && prevPieces) {
        const P2 = (k) => { const i = k % nx; return [x0 + i * cell, z0 + ((k - i) / nx) * cell]; };
        const far = (from) => { let best = c.cand[0], bd = -1; for (const k of c.cand) { const p = P2(k), d = (p[0] - from[0]) ** 2 + (p[1] - from[1]) ** 2; if (d > bd) { bd = d; best = k; } } return best; };
        const s0 = c.cand[(c.cand.length / 2) | 0];
        const b = far(P2(s0)), a = far(P2(b));
        const picks = Math.hypot(P2(a)[0] - P2(b)[0], P2(a)[1] - P2(b)[1]) > P.dowelD * 4 ? [a, b] : [b];
        for (const k of picks) {
          const pt = P2(k);
          piece.dowels.push(pt);
          const lowerIdx = prevPieceOf[prevLab[k]];
          if (lowerIdx >= 0) prevPieces[lowerIdx].dowels.push(pt);
        }
      }
    }
    for (let k = 0; k < N; k++) if (lab[k] >= 0 && comps[lab[k]].keep) inside[k] = 1;
    layers.push({ L, y: L * t, pieces });
    prevIn = inside; prevVals = vals; prevLab = lab; prevPieceOf = pieceOf; prevPieces = pieces;
  }
  while (layers.length && !layers[layers.length - 1].pieces.length) layers.pop();
  return { layers, t, cell, pieceX, pieceZ: nSz ? nSz * cell : pieceZ, dropped, floatingRemoved, wall };
}
