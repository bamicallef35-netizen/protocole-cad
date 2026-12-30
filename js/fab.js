// Protocole — fabrication engine: structural frame analysis, buildability checks, bills of materials, exports.
import { v3, D2R, clamp, convexHull, pointInPoly, packBars, shelfPack, polyArea, polyPerimeter, segSegDist } from './core.js';

const { sub, mul, dot, dist, norm, cross } = v3;
const G = 9.81;
const PETG = 1.27e-6; // kg/mm³
const fmt = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');

export function section(mat) {
  const D = mat.D, d = mat.t ? D - 2 * mat.t : 0;
  const A = (Math.PI * (D * D - d * d)) / 4, I = (Math.PI * (D ** 4 - d ** 4)) / 64;
  return { D, d, A, I, J: 2 * I, c: D / 2 };
}

// ================================================================== 3D frame (direct stiffness, banded Cholesky)
function kLocal(E, Gm, A, I, J, L) {
  const k = new Float64Array(144);
  const s = (r, c, v) => { k[r * 12 + c] = v; k[c * 12 + r] = v; };
  const EA = (E * A) / L, GJ = (Gm * J) / L, a = (12 * E * I) / L ** 3, b = (6 * E * I) / L ** 2, c4 = (4 * E * I) / L, c2 = (2 * E * I) / L;
  s(0, 0, EA); s(6, 6, EA); s(0, 6, -EA);
  s(3, 3, GJ); s(9, 9, GJ); s(3, 9, -GJ);
  s(1, 1, a); s(7, 7, a); s(1, 7, -a); s(1, 5, b); s(1, 11, b); s(5, 7, -b); s(7, 11, -b); s(5, 5, c4); s(11, 11, c4); s(5, 11, c2);
  s(2, 2, a); s(8, 8, a); s(2, 8, -a); s(2, 4, -b); s(2, 10, -b); s(4, 8, b); s(8, 10, b); s(4, 4, c4); s(10, 10, c4); s(4, 10, c2);
  return k;
}
function rotation(pa, pb) {
  const ex = norm(sub(pb, pa));
  const ref = Math.abs(ex[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const ez = norm(cross(ex, ref)), ey = cross(ez, ex);
  return [ex, ey, ez];
}
function rcm(adj) {
  const n = adj.length, seen = new Uint8Array(n), order = [], deg = adj.map((a) => a.length);
  const bfsLast = (s) => {
    const mark = new Uint8Array(n); const q = [s]; mark[s] = 1; let last = s;
    for (let h = 0; h < q.length; h++) { const v = q[h]; last = v; for (const u of adj[v]) if (!mark[u] && !seen[u]) { mark[u] = 1; q.push(u); } }
    return last;
  };
  while (order.length < n) {
    let s = -1;
    for (let i = 0; i < n; i++) if (!seen[i] && (s < 0 || deg[i] < deg[s])) s = i;
    s = bfsLast(s);
    const q = [s]; seen[s] = 1;
    for (let h = 0; h < q.length; h++) {
      const v = q[h]; order.push(v);
      const nb = adj[v].filter((u) => !seen[u]).sort((a, b) => deg[a] - deg[b]);
      for (const u of nb) { seen[u] = 1; q.push(u); }
    }
  }
  return order.reverse();
}

export function solveFrame(P, edges, sec, E, F, support) {
  const n = P.length, Gm = E / 2.6;
  const adj = P.map(() => []);
  edges.forEach(([a, b]) => { adj[a].push(b); adj[b].push(a); });
  const order = rcm(adj);
  const dofIndex = new Int32Array(n * 6).fill(-1);
  let nd = 0;
  for (const node of order) if (!support[node]) for (let d = 0; d < 6; d++) dofIndex[node * 6 + d] = nd++;
  if (!nd) return { ok: false, reason: 'no free nodes' };
  let bw = 5;
  for (const [a, b] of edges) {
    const ia = dofIndex[a * 6], ib = dofIndex[b * 6];
    if (ia >= 0 && ib >= 0) bw = Math.max(bw, Math.abs(ia - ib) + 5);
  }
  const w = bw + 1;
  if (nd * w > 4e7) return { ok: false, reason: `model too large to analyse (${nd} DOF, band ${bw})` };
  const A = new Float64Array(nd * w);
  const Rs = [], Ks = [];
  for (const [a, b] of edges) {
    const L = dist(P[a], P[b]);
    const R = rotation(P[a], P[b]), k = kLocal(E, Gm, sec.A, sec.I, sec.J, L);
    Rs.push(R); Ks.push(k);
    const kg = new Float64Array(144);
    for (let bi = 0; bi < 4; bi++) for (let bj = 0; bj < 4; bj++) {
      for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) {
        let s = 0;
        for (let m = 0; m < 3; m++) { let t = 0; for (let l = 0; l < 3; l++) t += k[(bi * 3 + m) * 12 + bj * 3 + l] * R[l][q]; s += R[m][p] * t; }
        kg[(bi * 3 + p) * 12 + bj * 3 + q] = s;
      }
    }
    const map = new Int32Array(12);
    for (let l = 0; l < 12; l++) map[l] = dofIndex[(l < 6 ? a : b) * 6 + (l % 6)];
    for (let r = 0; r < 12; r++) { const gi = map[r]; if (gi < 0) continue;
      for (let c = 0; c < 12; c++) { const gj = map[c]; if (gj < 0 || gj > gi) continue; A[gi * w + (gi - gj)] += kg[r * 12 + c]; } }
  }
  const diag0 = new Float64Array(nd);
  for (let i = 0; i < nd; i++) diag0[i] = A[i * w];
  for (let i = 0; i < nd; i++) {
    const j0 = Math.max(0, i - bw);
    for (let j = j0; j <= i; j++) {
      let s = A[i * w + (i - j)];
      for (let k = j0; k < j; k++) s -= A[i * w + (i - k)] * A[j * w + (j - k)];
      if (i === j) { if (!(s > 1e-9 * diag0[i])) return { ok: false, reason: 'unstable: mechanism or disconnected part' }; A[i * w] = Math.sqrt(s); }
      else A[i * w + (i - j)] = s / A[j * w];
    }
  }
  const b = new Float64Array(nd);
  for (let i = 0; i < n * 6; i++) if (dofIndex[i] >= 0) b[dofIndex[i]] = F[i];
  for (let i = 0; i < nd; i++) { let s = b[i]; for (let k = Math.max(0, i - bw); k < i; k++) s -= A[i * w + (i - k)] * b[k]; b[i] = s / A[i * w]; }
  for (let i = nd - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k <= Math.min(nd - 1, i + bw); k++) s -= A[k * w + (k - i)] * b[k]; b[i] = s / A[i * w]; }
  const U = new Float64Array(n * 6);
  for (let i = 0; i < n * 6; i++) if (dofIndex[i] >= 0) U[i] = b[dofIndex[i]];
  const N = new Float64Array(edges.length), M = new Float64Array(edges.length);
  edges.forEach(([a, bb], e) => {
    const R = Rs[e], k = Ks[e], ul = new Float64Array(12);
    for (let blk = 0; blk < 4; blk++) { const node = blk < 2 ? a : bb, off = (blk % 2) * 3;
      for (let p = 0; p < 3; p++) { let s = 0; for (let q = 0; q < 3; q++) s += R[p][q] * U[node * 6 + off + q]; ul[blk * 3 + p] = s; } }
    const fl = new Float64Array(12);
    for (let r = 0; r < 12; r++) { let s = 0; for (let c = 0; c < 12; c++) s += k[r * 12 + c] * ul[c]; fl[r] = s; }
    N[e] = fl[6];
    M[e] = Math.max(Math.hypot(fl[4], fl[5]), Math.hypot(fl[10], fl[11]));
  });
  return { ok: true, U, N, M, dof: nd, band: bw };
}

const check = (status, label, value, detail = '') => ({ status, label, value, detail });

function stabilityCheck(com, footprint, anchored) {
  const hull = convexHull(footprint);
  const inside = hull.length >= 3 && pointInPoly(com[0], com[2], hull);
  if (inside) return check('pass', 'Centre of mass over footprint', 'stable', 'The object stands under its own weight without anchors.');
  return check(anchored ? 'warn' : 'fail', 'Centre of mass over footprint', anchored ? 'anchor base' : 'tips over',
    anchored ? 'Centre of mass falls outside the support polygon; the anchored base must resist overturning.' : 'Centre of mass falls outside the base footprint. Widen the base or move mass inward.');
}

// ================================================================== SECRETION
export function evalSecretion(Gr, P, rod, printer) {
  const { nodes, edges } = Gr;
  const sec = section(rod);
  const printed = P.joint === 'printed';
  const ri = rod.D / 2 + 0.25, ro = ri + 2.4, Ls = Math.max(20, 2.5 * rod.D);
  const inc = nodes.map(() => []);
  edges.forEach(([a, b], e) => { const u = norm(sub(nodes[b].p, nodes[a].p)); inc[a].push({ e, u }); inc[b].push({ e, u: mul(u, -1) }); });
  const nodeInfo = nodes.map((nd, i) => {
    let minAng = 180;
    for (let x = 0; x < inc[i].length; x++) for (let y = x + 1; y < inc[i].length; y++) minAng = Math.min(minAng, Math.acos(clamp(dot(inc[i][x].u, inc[i][y].u), -1, 1)) / D2R);
    const val = inc[i].length;
    const hubR = printed ? Math.max(ro * 1.6, val >= 2 ? ro / Math.sin((minAng * D2R) / 2) + 1.5 : 0) : 0;
    const vol = printed ? (4 / 3) * Math.PI * hubR ** 3 * 0.45 + val * Math.PI * (ro * ro - ri * ri) * Ls : 0;
    return { val, minAng, hubR, extent: hubR + Ls, vol, support: nd.support };
  });
  const mem = edges.map(([a, b]) => {
    const L = dist(nodes[a].p, nodes[b].p);
    const cut = printed ? L - nodeInfo[a].hubR - nodeInfo[b].hubR : L - rod.D;
    const free = printed ? cut - 2 * Ls : cut;
    return { a, b, L, cut, free, cls: Math.round(cut / P.lenRound) * P.lenRound, N: 0, M: 0, util: 0 };
  });
  const n = nodes.length;
  const H = Math.max(1, ...nodes.map((nd) => nd.p[1]));

  // connectivity
  const adj = nodes.map(() => []);
  edges.forEach(([a, b]) => { adj[a].push(b); adj[b].push(a); });
  const reach = new Uint8Array(n); const q = [];
  nodes.forEach((nd, i) => { if (nd.support) { reach[i] = 1; q.push(i); } });
  for (let h = 0; h < q.length; h++) for (const u of adj[q[h]]) if (!reach[u]) { reach[u] = 1; q.push(u); }
  const floating = n - q.length;

  // loads
  const F = new Float64Array(n * 6);
  let massRod = 0, massHub = 0;
  const com = [0, 0, 0];
  const addMass = (kg, p) => { com[0] += kg * p[0]; com[1] += kg * p[1]; com[2] += kg * p[2]; };
  mem.forEach((m) => {
    const kg = rod.rho * 1e-9 * sec.A * m.L; massRod += rod.rho * 1e-9 * sec.A * Math.max(0, m.cut);
    F[m.a * 6 + 1] -= (kg * G) / 2; F[m.b * 6 + 1] -= (kg * G) / 2;
    addMass(kg, mul(v3.add(nodes[m.a].p, nodes[m.b].p), 0.5));
  });
  nodeInfo.forEach((ni, i) => { const kg = ni.vol * PETG; massHub += kg; F[i * 6 + 1] -= kg * G; addMass(kg, nodes[i].p); });
  const totalMass = massRod + massHub;
  if (totalMass > 0) for (let i = 0; i < 3; i++) com[i] /= totalMass;
  let crown = 0; nodes.forEach((nd, i) => { if (nd.p[1] > nodes[crown].p[1]) crown = i; });
  if (n) F[crown * 6 + 1] -= P.testKg * G;

  const t0 = performance.now();
  const fe = floating === 0 && n > 1 ? solveFrame(nodes.map((nd) => nd.p), edges, sec, rod.E, F, nodes.map((nd) => nd.support)) : { ok: false, reason: floating ? 'disconnected parts' : 'empty model' };
  const feMs = performance.now() - t0;
  const fyd = rod.fy / 1.5;
  const Mcap = (15 * rod.D * Ls * Ls) / 6, Tcap = 2 * Math.PI * rod.D * Ls;
  let maxUtil = 0, overStress = 0, overBuckle = 0, overJoint = 0, maxDisp = 0;
  if (fe.ok) {
    mem.forEach((m, e) => {
      m.N = fe.N[e]; m.M = fe.M[e];
      const us = (Math.abs(m.N) / sec.A + (m.M * sec.c) / sec.I) / fyd;
      const ub = m.N < 0 ? -m.N / ((Math.PI ** 2 * rod.E * sec.I) / (m.L * m.L) / 2) : 0;
      const uj = printed ? Math.max(m.M / Mcap, Math.max(m.N, 0) / Tcap) : 0;
      m.us = us; m.ub = ub; m.uj = uj;
      m.util = Math.max(us, ub, uj);
      maxUtil = Math.max(maxUtil, m.util);
      if (us > 1) overStress++; if (ub > 1) overBuckle++; if (uj > 1) overJoint++;
    });
    for (let i = 0; i < n; i++) maxDisp = Math.max(maxDisp, Math.hypot(fe.U[i * 6], fe.U[i * 6 + 1], fe.U[i * 6 + 2]));
  }

  // clash verification
  let minClear = Infinity;
  {
    const cs = Math.max(150, P.maxLen), H2 = new Map();
    const key = (p) => `${Math.floor(p[0] / cs)},${Math.floor(p[1] / cs)},${Math.floor(p[2] / cs)}`;
    const mids = edges.map(([a, b]) => mul(v3.add(nodes[a].p, nodes[b].p), 0.5));
    mids.forEach((m, e) => { const k = key(m); if (!H2.has(k)) H2.set(k, []); H2.get(k).push(e); });
    edges.forEach(([a, b], e) => {
      const m = mids[e], ix = Math.floor(m[0] / cs), iy = Math.floor(m[1] / cs), iz = Math.floor(m[2] / cs);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const f2 of H2.get(`${ix + dx},${iy + dy},${iz + dz}`) || []) {
          if (f2 <= e) continue;
          const [c, d] = edges[f2];
          if (c === a || c === b || d === a || d === b) continue;
          minClear = Math.min(minClear, segSegDist(nodes[a].p, nodes[b].p, nodes[c].p, nodes[d].p));
        }
      }
    });
  }

  const supports = nodes.filter((nd) => nd.support);
  const stock = packBars(mem.map((m, i) => ({ id: `M${i + 1}`, len: Math.max(0, m.cut) })), rod.stock, 3);
  const tooShort = mem.filter((m) => m.free < 5).length;
  const tooLong = mem.filter((m) => m.cut > rod.stock).length;
  const valid = nodeInfo.filter((ni) => ni.val >= 2);
  const minAngle = valid.length ? Math.min(...valid.map((ni) => ni.minAng)) : 180;
  const maxVal = Math.max(0, ...nodeInfo.map((ni) => ni.val));
  const bigHubs = printed ? nodeInfo.filter((ni) => 2 * ni.extent > printer.bed).length : 0;
  const unique = new Set(mem.map((m) => m.cls)).size;
  const limitDisp = H / 200;

  const checks = [
    floating ? check('fail', 'Every node reaches the ground', `${floating} floating`, 'Some nodes are not connected to a ground seed.') : check('pass', 'Every node reaches the ground', `${n} nodes`, 'Load path from every node to a footing.'),
    tooShort ? check('fail', 'Members long enough for sockets', `${tooShort} too short`, `Members need ${fmt(2 * Ls + 5)} mm between hub faces. Raise minimum length or angle.`) : check('pass', 'Members long enough for sockets', `min free ${fmt(Math.min(...mem.map((m) => m.free)))} mm`, `Socket depth ${fmt(Ls)} mm each end.`),
    tooLong ? check('fail', 'Members fit stock length', `${tooLong} over ${rod.stock} mm`) : check('pass', 'Members fit stock length', `max cut ${fmt(Math.max(0, ...mem.map((m) => m.cut)))} mm`, `Stock bars ${rod.stock} mm.`),
    minAngle + 1e-6 >= P.minAngle ? check('pass', 'Socket angles printable', `min ${fmt(minAngle, 1)}°`, `No two sockets closer than ${P.minAngle}°.`) : check('fail', 'Socket angles printable', `min ${fmt(minAngle, 1)}°`),
    check(maxVal <= P.maxValence ? 'pass' : 'fail', 'Node valence', `max ${maxVal}`, `Limit ${P.maxValence} sockets per hub.`),
    printed ? (bigHubs ? check('fail', 'Hubs fit the printer', `${bigHubs} too large`, `Bed ${printer.bed} mm.`) : check('pass', 'Hubs fit the printer', `max ${fmt(Math.max(0, ...nodeInfo.map((ni) => 2 * ni.extent)))} mm`, `Bed ${printer.bed} mm.`)) : check('info', 'Welded nodes', `${n} welds`, 'Steel only; weld after jigging nodes on a template.'),
    minClear >= Gr.stats.clearance - 1e-6 || !Number.isFinite(minClear) ? check('pass', 'Members clear each other', Number.isFinite(minClear) ? `≥ ${fmt(minClear)} mm` : 'n/a', 'No member passes through another.') : check('fail', 'Members clear each other', `${fmt(minClear, 1)} mm`),
  ];
  if (fe.ok) {
    checks.push(maxUtil > 1 ? check('fail', 'Member capacity (stress, buckling, joints)', `${fmt(maxUtil * 100)}%`, `${overStress} overstressed, ${overBuckle} buckle, ${overJoint} joints over capacity. Thicker rods, more bracing or shorter members.`)
      : check(maxUtil > 0.8 ? 'warn' : 'pass', 'Member capacity (stress, buckling, joints)', `${fmt(maxUtil * 100)}% max`, `Self-weight + ${P.testKg} kg at the crown. Linear-elastic estimate.`));
    checks.push(check(maxDisp <= limitDisp ? 'pass' : 'warn', 'Deflection', `${fmt(maxDisp, 1)} mm`, `Limit H/200 = ${fmt(limitDisp, 1)} mm.`));
  } else checks.push(check('fail', 'Structural analysis', 'not solved', fe.reason));
  checks.push(stabilityCheck(com, supports.map((s) => [s.p[0], s.p[2]]), true));
  checks.push(check('info', 'Distinct rod lengths', `${unique}`, `Cut lengths rounded to ${P.lenRound} mm.`));

  const filamentKg = massHub;
  const printH = nodeInfo.reduce((s, ni) => s + ni.vol, 0) / 9 / 3600;
  const rodCost = stock.bars.length * (rod.stock / 1000) * rod.price;
  const hubCost = printed ? filamentKg * 28 : n * 2.5;
  const glue = printed ? Math.ceil((edges.length * 2) / 60) : 0;
  const anchors = supports.length;
  const bom = [
    { item: rod.name, qty: `${stock.bars.length} × ${rod.stock} mm`, note: `${mem.length} members · ${fmt(mem.reduce((s, m) => s + Math.max(0, m.cut), 0) / 1000, 1)} m · waste ${fmt(stock.waste * 100)}%`, cost: rodCost },
    printed ? { item: 'PETG socket hubs (printed)', qty: `${n}`, note: `${fmt(filamentKg, 2)} kg filament · ~${fmt(printH)} h print`, cost: hubCost }
      : { item: 'Welded nodes', qty: `${n}`, note: 'MIG, on jig', cost: hubCost },
    ...(printed ? [{ item: 'Structural epoxy, 50 ml', qty: `${glue}`, note: '~60 sockets per cartridge', cost: glue * 14 }] : []),
    { item: 'Ground anchors + base plates', qty: `${anchors}`, note: 'M10 anchors, 80 mm plate', cost: anchors * 9 },
  ];
  const cost = bom.reduce((s, b) => s + b.cost, 0);
  return {
    checks, bom, cost, mass: totalMass,
    figures: [['Members', fmt(mem.length)], ['Hubs', fmt(n)], ['Mass', `${fmt(totalMass, 1)} kg`], ['Est. cost', `€${fmt(cost)}`]],
    data: { mem, nodeInfo, fe, feMs, Ls, ri, ro, stock, com, crown },
    status: `${fmt(n)} nodes · ${fmt(mem.length)} members${fe.ok ? ` · FEA ${fe.dof} DOF in ${fmt(feMs)} ms` : ''}`,
  };
}

// ================================================================== STRATA
function polyCentroid(p) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[i], r = p[(i + 1) % n], c = q[0] * r[1] - r[0] * q[1];
    a += c; cx += (q[0] + r[0]) * c; cz += (q[1] + r[1]) * c;
  }
  return a ? [cx / (3 * a), cz / (3 * a)] : p[0];
}

/** Minimum-area bounding rectangle (rotating calipers on the hull). */
function minAreaRect(poly) {
  const hull = convexHull(poly);
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(-ang), s = Math.sin(-ang);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of hull) { const x = p[0] * c - p[1] * s, z = p[0] * s + p[1] * c; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    const area = (x1 - x0) * (z1 - z0);
    if (!best || area < best.area - 1e-6) best = { area, ang, x0, z0, w: x1 - x0, h: z1 - z0 };
  }
  return best;
}
/** Maps a piece's world (x,z) into sheet coordinates for its nest placement. */
export function sheetTransform(p, pl) {
  const { ang, x0, z0, w } = p.nest, c = Math.cos(-ang), s = Math.sin(-ang);
  return (q) => { const u = q[0] * c - q[1] * s - x0, v = q[0] * s + q[1] * c - z0; return pl.rot ? [pl.x + v, pl.y + (w - u)] : [pl.x + u, pl.y + v]; };
}

export function evalStrata(S, P, sheet, cutter, prefix = '') {
  const pieces = S.layers.flatMap((l) => l.pieces);
  const W = Math.min(sheet.w, cutter.bedW), Hs = Math.min(sheet.h, cutter.bedH);
  for (const p of pieces) if (!p.nest) p.nest = minAreaRect(p.outer) || { ang: 0, x0: p.bbox.x0, z0: p.bbox.z0, w: p.bbox.w, h: p.bbox.h };
  const nest = shelfPack(pieces.map((p) => ({ w: p.nest.w, h: p.nest.h })), W, Hs, cutter.gap, cutter.margin);
  let mass = 0, area = 0, cut = 0, dowelHoles = 0;
  const com = [0, 0, 0];
  for (const p of pieces) {
    const kg = p.area * sheet.t * sheet.rho * 1e-9;
    const c = polyCentroid(p.outer);
    mass += kg; area += p.area;
    com[0] += kg * c[0]; com[1] += kg * (p.layer + 0.5) * sheet.t; com[2] += kg * c[1];
    cut += polyPerimeter(p.outer) + p.holes.reduce((s, h) => s + polyPerimeter(h), 0) + p.dowels.length * Math.PI * P.dowelD;
    dowelHoles += p.dowels.length;
  }
  if (mass) for (let i = 0; i < 3; i++) com[i] /= mass;
  const floating = pieces.filter((p) => p.floating).length;
  const low = pieces.filter((p) => p.layer > 0 && !p.floating && p.contact < 0.15).length;
  const noDowel = pieces.filter((p) => p.layer > 0 && !p.dowels.length).length;
  const base = S.layers.length ? S.layers[0].pieces.flatMap((p) => p.outer) : [];
  const util = nest.sheetCount ? area / (nest.sheetCount * W * Hs) : 0;
  const thickOK = sheet.t <= cutter.maxT && (!cutter.laser || sheet.laser);
  const passes = cutter.laser ? 1 : Math.ceil(sheet.t / cutter.tool);
  const minutes = cutter.laser ? cut / clamp(60 / sheet.t, 1.5, 25) / 60 : (cut * passes) / 2500;
  const checks = [
    floating ? check('fail', `${prefix}Every lamination bears on the one below`, `${floating} floating`, 'These pieces start in mid-air. Turn on pruning or reshape the overhang.')
      : check('pass', `${prefix}Every lamination bears on the one below`, `${pieces.length} pieces`, S.floatingRemoved ? `${S.floatingRemoved} floating pieces removed by pruning.` : 'Continuous load path to the ground.'),
    check(low ? 'warn' : 'pass', `${prefix}Bearing overlap ≥ 15%`, low ? `${low} thin` : 'all', 'Pieces with little overlap rely on glue alone.'),
    nest.oversize.length ? check('fail', `${prefix}Pieces fit the sheet`, `${nest.oversize.length} oversize`, 'Turn on splitting or lower max piece length.')
      : check('pass', `${prefix}Pieces fit the sheet`, `≤ ${fmt(S.pieceX)} × ${fmt(S.pieceZ)} mm`, S.layers.length > 1 && P.split ? 'Joints staggered layer to layer.' : ''),
    thickOK ? check('pass', `${prefix}Cutter can cut the sheet`, `${sheet.t} mm`, cutter.name)
      : check('fail', `${prefix}Cutter can cut the sheet`, `${sheet.t} mm`, cutter.laser && !sheet.laser ? 'This material is not laser-safe. Use the CNC router.' : `Max ${cutter.maxT} mm on this machine.`),
    check(noDowel ? 'warn' : 'pass', `${prefix}Registration dowels`, noDowel ? `${noDowel} without` : `${Math.round(dowelHoles / 2)} dowels`, `Ø${P.dowelD} × ${2 * sheet.t - 2} mm, shared between adjacent layers.`),
    stabilityCheck(com, base, false),
    check(util < 0.3 ? 'warn' : 'info', `${prefix}Sheet utilisation`, `${fmt(util * 100)}%`, `${nest.sheetCount} sheets of ${W} × ${Hs} mm.`),
  ];
  if (S.dropped) checks.push(check('info', `${prefix}Slivers dropped`, `${S.dropped}`, `Pieces under ${fmt(P.minArea)} mm².`));
  const glueKg = (area * 1e-6 * 0.18);
  const bom = [
    { item: sheet.name, qty: `${nest.sheetCount} sheets`, note: `${pieces.length} pieces · ${S.layers.length} layers · ${fmt(util * 100)}% used`, cost: nest.sheetCount * sheet.price },
    { item: `Beech dowel Ø${P.dowelD}`, qty: `${Math.ceil(dowelHoles / 2)}`, note: `cut to ${2 * sheet.t - 2} mm`, cost: Math.ceil(dowelHoles / 2) * 0.08 },
    { item: 'PVA wood glue', qty: `${fmt(Math.max(1, Math.ceil(glueKg)))} kg`, note: '180 g/m² per glue line', cost: Math.ceil(glueKg) * 9 },
    { item: cutter.laser ? 'Laser time' : 'CNC time', qty: `${fmt(minutes / 60, 1)} h`, note: `${fmt(cut / 1000)} m of cut${cutter.laser ? '' : ` · ${passes} passes`}`, cost: (minutes / 60) * (cutter.laser ? 45 : 65) },
  ];
  const cost = bom.reduce((s, b) => s + b.cost, 0);
  return {
    checks, bom, cost, mass,
    figures: [['Pieces', fmt(pieces.length)], ['Sheets', fmt(nest.sheetCount)], ['Mass', `${fmt(mass, 1)} kg`], ['Est. cost', `€${fmt(cost)}`]],
    data: { pieces, nest, W, H: Hs, com, cut },
    status: `${S.layers.length} layers · ${fmt(pieces.length)} pieces · ${nest.sheetCount} sheets`,
  };
}

// ================================================================== PILOSITY
export function evalPilosity(Pi, S, P, hair, sheet, cutter, f) {
  const core = evalStrata(S, P, sheet, cutter, 'Core · ');
  const sec = section(hair);
  const wall = P.wall;
  const g = wall > 0 ? (x, y, z) => { const d = f(x, y, z); const s = -(d + wall); return d > s ? d : s; } : f;
  const embed = Math.max(25, P.embedK * hair.D);
  const fyd = hair.fy / 1.5;
  const q = hair.rho * 1e-9 * sec.A * G;
  let shallow = 0, broken = 0, sag = 0, grounded = 0, total = 0, maxDroop = 0;
  const info = Pi.hairs.map((h) => {
    let ok = true;
    for (let s = 0.3; s <= 1.001; s += 0.233) { const p = v3.madd(h.p, h.d, -embed * s); if (g(p[0], p[1], p[2]) >= 0) { ok = false; break; } }
    if (!ok) shallow++;
    const sinT = Math.sqrt(Math.max(0, 1 - h.d[1] * h.d[1]));
    const qp = q * sinT;
    const droop = (qp * h.L ** 4) / (8 * hair.E * sec.I);
    const sigma = ((qp * h.L * h.L) / 2) * sec.c / sec.I;
    if (sigma > fyd) broken++;
    if (droop > (P.maxDroop / 100) * h.L) sag++;
    const tipY = h.p[1] + h.d[1] * h.L - droop;
    if (tipY < 20) grounded++;
    maxDroop = Math.max(maxDroop, droop);
    const cut = Math.ceil((h.L + embed) / P.lenRound) * P.lenRound;
    total += cut;
    return { embedOK: ok, droop, sigma, cut, layer: Math.floor(h.p[1] / sheet.t) + 1 };
  });
  const tooLong = info.filter((i) => i.cut > hair.stock).length;
  const stock = packBars(info.map((i, k) => ({ id: k, len: i.cut })), hair.stock, 1);
  const unique = new Set(info.map((i) => i.cut)).size;
  const n = Pi.hairs.length;
  const checks = [
    check(n ? 'pass' : 'fail', 'Hairs placed', `${fmt(n)}`, `Drill spacing ≥ ${P.spacing} mm (≥ 3× hole Ø recommended: ${fmt(3 * (hair.D + 0.5), 1)} mm).`),
    shallow ? check(shallow > n * 0.05 ? 'fail' : 'warn', 'Embedment in the core', `${shallow} shallow`, `Each hair needs ${fmt(embed)} mm of solid behind it. Thicken the wall.`) : check('pass', 'Embedment in the core', `${fmt(embed)} mm`, 'Every hole lands in solid core.'),
    broken ? check('fail', 'Hair root stress', `${broken} overstressed`, 'Hairs would yield at the root under self-weight. Shorten or thicken.') : check('pass', 'Hair root stress', 'within limit', `${hair.name}, cantilever under self-weight.`),
    check(sag ? 'warn' : 'pass', `Droop ≤ ${P.maxDroop}% of length`, `max ${fmt(maxDroop, 1)} mm`, sag ? `${sag} hairs sag beyond the limit (shown as drawn).` : ''),
    check(grounded ? 'warn' : 'pass', 'Tips clear the ground', grounded ? `${grounded} touch` : 'clear'),
    tooLong ? check('fail', 'Hairs fit stock length', `${tooLong} too long`) : check('pass', 'Hairs fit stock length', `${hair.stock} mm stock`),
    check('info', 'Distinct hair lengths', `${unique}`, `Rounded up to ${P.lenRound} mm.`),
    ...core.checks,
  ];
  const hairCost = stock.bars.length * (hair.stock / 1000) * hair.price;
  const bom = [
    { item: hair.name, qty: `${stock.bars.length} × ${hair.stock} mm`, note: `${fmt(n)} hairs · ${fmt(total / 1000)} m`, cost: hairCost },
    { item: 'Epoxy for hair sockets', qty: `${Math.ceil(n / 250)} × 50 ml`, note: `Ø${fmt(hair.D + 0.5, 1)} mm drill`, cost: Math.ceil(n / 250) * 14 },
    ...core.bom,
  ];
  const hairMass = total * sec.A * hair.rho * 1e-9;
  const cost = bom.reduce((s, b) => s + b.cost, 0);
  return {
    checks, bom, cost, mass: core.mass + hairMass,
    figures: [['Hairs', fmt(n)], ['Core pieces', fmt(core.data.pieces.length)], ['Mass', `${fmt(core.mass + hairMass, 1)} kg`], ['Est. cost', `€${fmt(cost)}`]],
    data: { info, embed, core: core.data },
    status: `${fmt(n)} hairs · ${core.status}`,
  };
}

// ================================================================== TUBES
export function evalTubes(T, P, tube) {
  const sec = section(tube);
  const kgPerMm = sec.A * tube.rho * 1e-9;
  let mass = 0, len = 0;
  const com = [0, 0, 0];
  const pos3 = (t, a) => (T.axis === 'y' ? [t.cross[0], a, t.cross[1]] : T.axis === 'x' ? [a, t.cross[0], t.cross[1]] : [t.cross[1], t.cross[0], a]);
  const foot = [];
  for (const t of T.tubes) {
    const kg = kgPerMm * t.L; mass += kg; len += t.L;
    const c = pos3(t, t.a0 + t.L / 2);
    com[0] += kg * c[0]; com[1] += kg * c[1]; com[2] += kg * c[2];
    if (t.status === 'ground') {
      if (T.axis === 'y') foot.push([c[0], c[2]]);
      else { const a = pos3(t, t.a0), b = pos3(t, t.a0 + t.L); foot.push([a[0], a[2]], [b[0], b[2]]); }
    }
  }
  if (mass) for (let i = 0; i < 3; i++) com[i] /= mass;
  const by = (s) => T.tubes.filter((t) => t.status === s).length;
  const floating = by('floating'), glued = by('glued'), cradled = by('cradled'), ground = by('ground');
  const stock = packBars(T.tubes.map((t) => ({ id: t.id, len: t.L })), tube.stock, 2);
  const unique = new Set(T.tubes.map((t) => t.L)).size;
  const bottomLen = T.tubes.filter((t) => t.status === 'ground').reduce((s, t) => s + t.L, 0);
  const checks = [
    check(T.tubes.length ? 'pass' : 'fail', 'Tubes cut to envelope', `${fmt(T.tubes.length)}`, `${T.dropped} offcuts under ${P.minLen} mm skipped${T.split ? `, ${T.split} butt joints where a run exceeds stock` : ''}.`),
    floating ? check('fail', 'Every tube bears on tubes below', `${floating} floating`, 'Turn on pruning to remove tubes with no bearing.')
      : check('pass', 'Every tube bears on tubes below', T.axis === 'y' ? `${ground} standing` : `${cradled + ground} cradled`, T.removed ? `${T.removed} unsupported tubes removed.` : ''),
    T.axis === 'y' ? check('warn', 'Standing tubes bonded', `${ground} columns`, 'Vertical tubes must be bonded to their neighbours or a base plate.')
      : check(glued ? 'warn' : 'pass', 'Tubes seated in a cradle', glued ? `${glued} need adhesive` : 'all', `Cradle: two supports ≥ ${P.bearing} mm and centre of mass over the bearing.`),
    ...(P.gap > 0 && T.axis !== 'y' ? [check('info', 'Spacer gap', `${P.gap} mm`, 'Rows only touch through spacer beads or rings of this thickness.')] : []),
    stabilityCheck(com, foot, false),
    check('info', 'Distinct tube lengths', `${unique}`, `Lengths rounded down to ${P.round} mm.`),
    check('info', 'Bottom row line load', `${fmt((mass * G) / Math.max(1, bottomLen / 1000))} N/m`, 'Total weight over the length of tube on the ground.'),
  ];
  const tubeCost = stock.bars.length * (tube.stock / 1000) * tube.price;
  const bom = [
    { item: tube.name, qty: `${stock.bars.length} × ${tube.stock} mm`, note: `${fmt(T.tubes.length)} tubes · ${fmt(len / 1000)} m · waste ${fmt(stock.waste * 100)}%`, cost: tubeCost },
    { item: 'Square cuts', qty: `${fmt(T.tubes.length * 2)}`, note: tube.name.startsWith('Boro') ? 'diamond saw + edge fire-polish' : 'mitre saw', cost: T.tubes.length * 2 * (tube.name.startsWith('Boro') ? 0.6 : 0.1) },
    { item: 'Clear silicone / adhesive', qty: `${Math.max(1, Math.ceil((glued + (T.axis === 'y' ? ground : 0)) / 25))} cartridges`, note: 'bond lines where tubes are not cradled', cost: Math.max(1, Math.ceil((glued + (T.axis === 'y' ? ground : 0)) / 25)) * 8 },
  ];
  const cost = bom.reduce((s, b) => s + b.cost, 0);
  return {
    checks, bom, cost, mass,
    figures: [['Tubes', fmt(T.tubes.length)], ['Stock bars', fmt(stock.bars.length)], ['Mass', `${fmt(mass, 1)} kg`], ['Est. cost', `€${fmt(cost)}`]],
    data: { stock, com, pos3 },
    status: `${fmt(T.tubes.length)} tubes · ${fmt(len / 1000)} m · ${stock.bars.length} stock bars`,
  };
}

// ================================================================== exports
export const csv = (rows) => rows.map((r) => r.map((c) => {
  const s = typeof c === 'number' ? (Number.isInteger(c) ? String(c) : c.toFixed(2)) : String(c ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(',')).join('\n');

export function stlBinary(tris, scale = 1) {
  const n = tris.length / 9;
  const buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = 'Protocole CAD binary STL, units mm';
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const b = t * 9;
    const ax = tris[b], ay = tris[b + 1], az = tris[b + 2];
    const e1 = [tris[b + 3] - ax, tris[b + 4] - ay, tris[b + 5] - az], e2 = [tris[b + 6] - ax, tris[b + 7] - ay, tris[b + 8] - az];
    const nn = norm(cross(e1, e2));
    dv.setFloat32(o, nn[0], true); dv.setFloat32(o + 4, nn[1], true); dv.setFloat32(o + 8, nn[2], true); o += 12;
    for (let k = 0; k < 9; k++) { dv.setFloat32(o, tris[b + k] * scale, true); o += 4; }
    o += 2;
  }
  return new Uint8Array(buf);
}

function sphereTris(out, r, nLat = 10, nLon = 16) {
  const P = (i, j) => { if (i === 0) return [0, r, 0]; if (i === nLat) return [0, -r, 0]; const ph = (Math.PI * i) / nLat, la = (2 * Math.PI * (j % nLon)) / nLon; return [r * Math.sin(ph) * Math.cos(la), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(la)]; };
  for (let i = 0; i < nLat; i++) for (let j = 0; j < nLon; j++) {
    const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j + 1), d = P(i + 1, j);
    if (i > 0) out.push(...a, ...b, ...c);
    if (i < nLat - 1) out.push(...a, ...c, ...d);
  }
}
export function sphereAt(out, c, r, nLat = 8, nLon = 12) {
  const tmp = [];
  sphereTris(tmp, r, nLat, nLon);
  for (let i = 0; i < tmp.length; i += 3) out.push(tmp[i] + c[0], tmp[i + 1] + c[1], tmp[i + 2] + c[2]);
}
/** Closed prism between two points (a solid rod). */
export function rodTris(out, a, b, r, seg = 8) {
  const d = sub(b, a), L = Math.hypot(d[0], d[1], d[2]);
  if (L < 1e-6) return;
  const u = mul(d, 1 / L), ref = Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const v = norm(cross(u, ref)), w = cross(u, v);
  const ring = (p) => Array.from({ length: seg }, (_, i) => { const t = (2 * Math.PI * i) / seg; return [p[0] + r * (Math.cos(t) * v[0] + Math.sin(t) * w[0]), p[1] + r * (Math.cos(t) * v[1] + Math.sin(t) * w[1]), p[2] + r * (Math.cos(t) * v[2] + Math.sin(t) * w[2])]; });
  const A = ring(a), B = ring(b);
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    out.push(...A[i], ...A[j], ...B[j], ...A[i], ...B[j], ...B[i]);
    out.push(...a, ...A[j], ...A[i]);
    out.push(...b, ...B[i], ...B[j]);
  }
}
/** Annular tube solid along unit vector u from s0 to s1, offset by origin. */
export function sleeveTris(out, u, ri, ro, s0, s1, seg = 18, origin = [0, 0, 0]) {
  const ref = Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const v = norm(cross(u, ref)), w = cross(u, v);
  const pt = (rad, th, s) => [origin[0] + u[0] * s + rad * (Math.cos(th) * v[0] + Math.sin(th) * w[0]), origin[1] + u[1] * s + rad * (Math.cos(th) * v[1] + Math.sin(th) * w[1]), origin[2] + u[2] * s + rad * (Math.cos(th) * v[2] + Math.sin(th) * w[2])];
  for (let i = 0; i < seg; i++) {
    const t0 = (2 * Math.PI * i) / seg, t1 = (2 * Math.PI * (i + 1)) / seg;
    const o0 = pt(ro, t0, s0), o1 = pt(ro, t1, s0), O0 = pt(ro, t0, s1), O1 = pt(ro, t1, s1);
    const i0 = pt(ri, t0, s0), i1 = pt(ri, t1, s0), I0 = pt(ri, t0, s1), I1 = pt(ri, t1, s1);
    out.push(...o0, ...o1, ...O1, ...o0, ...O1, ...O0);
    out.push(...i0, ...I1, ...i1, ...i0, ...I0, ...I1);
    out.push(...O0, ...O1, ...I1, ...O0, ...I1, ...I0);
    out.push(...o0, ...i1, ...o1, ...o0, ...i0, ...i1);
  }
}
/** One socket hub, centred on the origin, sockets aimed at the neighbouring nodes. */
export function connectorTris(node, info, dirs, ri, ro, Ls) {
  const out = [];
  sphereTris(out, info.hubR);
  for (const u of dirs) sleeveTris(out, u, ri, ro, info.hubR * 0.55, info.hubR + Ls);
  return out;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const pathOf = (loop, tf) => loop.map((p, i) => { const q = tf(p); return `${i ? 'L' : 'M'}${q[0].toFixed(2)} ${q[1].toFixed(2)}`; }).join('') + 'Z';

export function strataSheetsSVG(E, P, sheetName) {
  const { pieces, nest, W, H } = E.data;
  const sheets = Array.from({ length: nest.sheetCount }, () => []);
  pieces.forEach((p, i) => { const pl = nest.place[i]; if (pl) sheets[pl.sheet].push([p, pl]); });
  return sheets.map((list, s) => {
    let cut = '', eng = '';
    let arrows = '';
    for (const [p, pl] of list) {
      const tf = sheetTransform(p, pl);
      cut += `<path d="${pathOf(p.outer, tf)}${p.holes.map((h) => pathOf(h, tf)).join('')}"/>`;
      for (const d of p.dowels) { const q = tf(d); cut += `<circle cx="${q[0].toFixed(2)}" cy="${q[1].toFixed(2)}" r="${(P.dowelD / 2 + 0.1).toFixed(2)}"/>`; }
      const fs = clamp(Math.min(p.nest.w, p.nest.h) * 0.12, 6, 28);
      const L = tf(p.label);
      eng += `<text x="${L[0].toFixed(1)}" y="${(L[1] - fs * 0.4).toFixed(1)}" font-size="${fs.toFixed(1)}" text-anchor="middle">${esc(p.id)}</text>`;
      // orientation mark: arrow pointing to world +X
      const a0 = tf([p.label[0] - fs * 1.2, p.label[1] + fs * 0.6]), a1 = tf([p.label[0] + fs * 1.2, p.label[1] + fs * 0.6]);
      const hx = a1[0] - a0[0], hy = a1[1] - a0[1], hl = Math.hypot(hx, hy) || 1, ux = hx / hl, uy = hy / hl, k = fs * 0.45;
      arrows += `<path d="M${a0[0].toFixed(1)} ${a0[1].toFixed(1)}L${a1[0].toFixed(1)} ${a1[1].toFixed(1)}M${(a1[0] - ux * k - uy * k * 0.6).toFixed(1)} ${(a1[1] - uy * k + ux * k * 0.6).toFixed(1)}L${a1[0].toFixed(1)} ${a1[1].toFixed(1)}L${(a1[0] - ux * k + uy * k * 0.6).toFixed(1)} ${(a1[1] - uy * k - ux * k * 0.6).toFixed(1)}"/>`;
    }
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">
<!-- Protocole CAD · sheet ${s + 1}/${sheets.length} · ${esc(sheetName)} · red = through cut, blue = engrave/mark (ID + arrow pointing to model +X), grey = sheet edge. Engraved face up when stacking. -->
<g id="SHEET" fill="none" stroke="#999999" stroke-width="0.3"><rect x="0" y="0" width="${W}" height="${H}"/></g>
<g id="CUT" fill="none" stroke="#ff0000" stroke-width="0.2">${cut}</g>
<g id="ENGRAVE" fill="#0000ff" font-family="Helvetica, Arial, sans-serif">${eng}<g fill="none" stroke="#0000ff" stroke-width="0.6">${arrows}</g></g>
</svg>`;
    return { name: `sheet_${String(s + 1).padStart(2, '0')}.svg`, svg };
  });
}

export function strataAssemblySVG(S, title) {
  const L = S.layers.filter((l) => l.pieces.length);
  if (!L.length) return '';
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const l of L) for (const p of l.pieces) { x0 = Math.min(x0, p.bbox.x0); z0 = Math.min(z0, p.bbox.z0); x1 = Math.max(x1, p.bbox.x1); z1 = Math.max(z1, p.bbox.z1); }
  const cw = 220, s = (cw - 20) / Math.max(x1 - x0, z1 - z0), ch = (z1 - z0) * s + 46;
  const cols = Math.max(1, Math.min(10, Math.ceil(Math.sqrt(L.length * 1.4))));
  const rows = Math.ceil(L.length / cols);
  let body = '';
  L.forEach((l, i) => {
    const ox = (i % cols) * cw, oy = Math.floor(i / cols) * ch + 40;
    const tf = (q) => [ox + 10 + (q[0] - x0) * s, oy + 26 + (q[1] - z0) * s];
    body += `<text x="${ox + 10}" y="${oy + 16}" font-size="11" font-weight="700">Layer ${l.L + 1} · y ${l.y.toFixed(0)}–${(l.y + S.t).toFixed(0)}</text>`;
    for (const p of l.pieces) {
      body += `<path d="${pathOf(p.outer, tf)}${p.holes.map((h) => pathOf(h, tf)).join('')}" fill="#e7dcc4" fill-rule="evenodd" stroke="#333" stroke-width="0.6"/>`;
      for (const d of p.dowels) { const q = tf(d); body += `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="1.6" fill="#c0262d"/>`; }
      const q = tf(p.label); body += `<text x="${q[0].toFixed(1)}" y="${q[1].toFixed(1)}" font-size="7" text-anchor="middle">${esc(p.id.split('-')[1])}</text>`;
    }
  });
  const W = cols * cw, H = rows * ch + 50;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<text x="10" y="24" font-size="16" font-weight="700">${esc(title)} · stacking sequence (plan view, +x right, +z down) · red dots = dowels</text>
${body}
</svg>`;
}

export function tubeSectionSVG(T) {
  if (!T.tubes.length) return '';
  const lines = new Map();
  for (const t of T.tubes) { const k = `${t.row}:${t.col}`; const e = lines.get(k); if (e) e.n++; else lines.set(k, { t, n: 1 }); }
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const { t } of lines.values()) { a0 = Math.min(a0, t.cross[1]); a1 = Math.max(a1, t.cross[1]); b0 = Math.min(b0, t.cross[0]); b1 = Math.max(b1, t.cross[0]); }
  const s = 900 / Math.max(a1 - a0 + T.D, b1 - b0 + T.D), pad = 50;
  const W = (a1 - a0 + T.D) * s + pad * 2, H = (b1 - b0 + T.D) * s + pad * 2;
  let body = '';
  for (const { t, n } of lines.values()) {
    const x = pad + (t.cross[1] - a0 + T.D / 2) * s, y = T.axis === 'y' ? pad + (t.cross[0] - b0 + T.D / 2) * s : H - pad - (t.cross[0] - b0 + T.D / 2) * s;
    body += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${((T.D / 2) * s * 0.92).toFixed(1)}" fill="${n > 1 ? '#bcd3e6' : '#e6eef5'}" stroke="#334" stroke-width="0.5"/>`;
    if (T.D * s > 14) body += `<text x="${x.toFixed(1)}" y="${(y + 2.5).toFixed(1)}" font-size="${Math.min(8, T.D * s * 0.28).toFixed(1)}" text-anchor="middle">${t.row}.${t.col}</text>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(0)}" height="${H.toFixed(0)}" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" font-family="Helvetica, Arial, sans-serif">
<rect width="100%" height="100%" fill="#ffffff"/>
<text x="${pad}" y="28" font-size="14" font-weight="700">Tube section map · axis ${T.axis.toUpperCase()} · Ø${T.D} · labels row.column · darker = several tubes on that line (see tubes.csv)</text>
${body}
</svg>`;
}

export function reportMD(ctx) {
  const { name, protocol, E, state, materialLines, assembly } = ctx;
  const icon = { pass: '[pass]', warn: '[warn]', fail: '[FAIL]', info: '[info]' };
  const fails = E.checks.filter((c) => c.status === 'fail').length, warns = E.checks.filter((c) => c.status === 'warn').length;
  return `# ${name} — fabrication dossier

Protocol: **${protocol}** · seed ${state.seed} · generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC
Verdict: **${fails ? 'NOT BUILDABLE' : warns ? 'BUILDABLE WITH ATTENTION' : 'BUILDABLE'}** (${fails} fail, ${warns} warning)

All dimensions in millimetres. Model origin at ground level, +Y up.

## Materials
${materialLines.map((l) => `- ${l}`).join('\n')}

## Checks
| | Check | Value | Detail |
|---|---|---|---|
${E.checks.map((c) => `| ${icon[c.status]} | ${c.label} | ${c.value} | ${c.detail || ''} |`).join('\n')}

## Bill of materials (prices are rough estimates)
| Item | Qty | Notes | Est. € |
|---|---|---|---|
${E.bom.map((b) => `| ${b.item} | ${b.qty} | ${b.note} | ${Math.round(b.cost)} |`).join('\n')}
| **Total** | | | **${Math.round(E.cost)}** |

Total mass ≈ ${E.mass.toFixed(1)} kg.

## Assembly
${assembly}

## Limits of this dossier
- Structural numbers come from a linear-elastic frame model with simplified joint and buckling rules. Have a structural engineer review anything people will enter, climb or sit under.
- Prices are placeholders for budgeting; get quotes.
- Glass, steel and CNC work need the usual PPE and machine-specific feeds and speeds.
`;
}
