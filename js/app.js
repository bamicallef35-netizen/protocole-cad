// Protocole — application shell: state, viewport, sculpting, CAD chrome, fabrication analysis, exports.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildEnvelope, sampleGrid3, surfaceNets, MATERIALS, CUTTERS, PRINTERS, clamp } from './core.js';
import { genSecretion, genPilosity, genTubes, genStrata } from './protocols.js';
import * as FAB from './fab.js';

const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const fmt = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');

// ================================================================== icons (24px line set)
const CUBE = '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>';
const ICONS = {
  sphere: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="8" ry="3"/>',
  limb: '<rect x="3.5" y="8.5" width="17" height="7" rx="3.5" transform="rotate(-35 12 12)"/>',
  duplicate: '<rect x="8" y="8" width="11" height="11" rx="1.5"/><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H15"/>',
  trash: '<path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12M10.5 10.5v6M13.5 10.5v6"/>',
  undo: '<path d="M9 7L5 11l4 4"/><path d="M5 11h9a5 5 0 0 1 0 10h-2"/>',
  redo: '<path d="M15 7l4 4-4 4"/><path d="M19 11h-9a5 5 0 0 0 0 10h2"/>',
  open: '<path d="M3.5 7V18a1 1 0 0 0 1 1h15a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-8l-2-2.5H4.5a1 1 0 0 0-1 1z"/>',
  save: '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  package: `${CUBE}<path d="M8 5.2l8 4.6" />`,
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/>',
  top: `${CUBE}<path d="M12 3l8 4.5L12 12 4 7.5z" fill="currentColor" fill-opacity=".4"/>`,
  front: `${CUBE}<path d="M4 7.5L12 12v9l-8-4.5z" fill="currentColor" fill-opacity=".4"/>`,
  right: `${CUBE}<path d="M20 7.5L12 12v9l8-4.5z" fill="currentColor" fill-opacity=".4"/>`,
  ghost: '<path d="M5 15c-1.5-4 1-9 6-9.5 5-.5 9 3 8 8-.7 3.5-3.5 6-7.5 6S6 18 5 15z" stroke-dasharray="2.2 2.2"/>',
  handles: '<circle cx="12" cy="12" r="3"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
  figure: '<circle cx="12" cy="4.8" r="2"/><path d="M12 8v7M8 11h8M12 15l-3 6M12 15l3 6"/>',
  thick: '<path d="M6 18L18 6" stroke-width="4"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/><circle cx="9" cy="15" r="1.1" fill="currentColor"/>',
  regen: '<path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19 4v4.5h-4.5"/>',
  home: '<path d="M4 11l8-7 8 7M6.5 9v10h11V9"/>',
  file: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 15.5h7"/>',
  mesh: `${CUBE}<path d="M8 5.2v9.2M16 5.2v9.2" stroke-opacity=".5"/>`,
  sheet: '<rect x="3" y="6" width="18" height="12" rx="1"/><path d="M7 15c1-4 3-6 5-6s3 2 5 0" />',
  doc: '<path d="M6 3h12v18H6z"/><path d="M9 7h6M9 10.5h6M9 14h4"/>',
  hub: '<circle cx="12" cy="12" r="3.5"/><path d="M12 8.5V3M15 13.5l5 3M9 13.5l-5 3"/>',
};
function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return t.content.firstChild;
}

// ================================================================== presets & defaults
const PRESETS = {
  grotto: { label: 'Grotto', blobs: [
    { type: 'sphere', a: [0, 650, 0], r: 900 },
    { type: 'sphere', a: [750, 1250, 250], r: 620 },
    { type: 'sphere', a: [-650, 1150, -300], r: 560 },
    { type: 'capsule', a: [-1150, 0, 700], b: [-350, 1500, 250], r: 260 },
    { type: 'capsule', a: [1100, 0, -650], b: [400, 1650, -150], r: 240 },
  ] },
  arch: { label: 'Arch', blobs: [
    { type: 'capsule', a: [-1300, 0, 0], b: [-650, 1900, 0], r: 300 },
    { type: 'capsule', a: [-650, 1900, 0], b: [650, 1900, 0], r: 330 },
    { type: 'capsule', a: [650, 1900, 0], b: [1300, 0, 0], r: 300 },
    { type: 'sphere', a: [0, 2050, 0], r: 460 },
  ] },
  mound: { label: 'Mound', blobs: [
    { type: 'sphere', a: [0, -200, 0], r: 1450 },
    { type: 'sphere', a: [550, 800, 350], r: 560 },
    { type: 'sphere', a: [-450, 900, -300], r: 480 },
  ] },
  totem: { label: 'Totem', blobs: [
    { type: 'capsule', a: [0, 0, 0], b: [0, 2500, 0], r: 360 },
    { type: 'sphere', a: [0, 700, 0], r: 560 },
    { type: 'sphere', a: [180, 1650, 120], r: 470 },
    { type: 'sphere', a: [-120, 2350, -90], r: 380 },
  ] },
};

const DEFAULT = {
  v: 2, protocol: 'secretion', seed: 7, preset: 'grotto',
  env: { blobs: clone(PRESETS.grotto.blobs), blend: 380, humourAmp: 70, humourScale: 650, humourOct: 3, tunnels: 2, tunnelR: 260 },
  secretion: { seeds: 14, step: 360, maxNodes: 420, jitter: 0.5, upBias: 0.35, flow: 0.45, cling: 0.9, depth: 220, branch: 0.25, fuse: 0.75, fuseR: 400, brace: 0.55, braceR: 520, prune: 2, minLen: 200, maxLen: 640, minAngle: 24, maxValence: 6, clearance: 30, skinTol: 60, lenRound: 5, testKg: 25, joint: 'printed', rod: 'steel8', printer: 'p256' },
  pilosity: { count: 1800, spacing: 45, length: 320, lengthVar: 0.5, heightGrad: 0.5, coverage: 0.8, maskScale: 700, comb: 0.3, wind: 0, windAz: 0, jitter: 0.12, groundClear: 120, wall: 110, res: 10, split: true, pieceMax: 800, minArea: 2500, dowelD: 10, pruneFloating: true, embedK: 12, maxDroop: 15, lenRound: 10, hair: 'gfrp3', sheet: 'birch18', cutter: 'cnc' },
  tubes: { axis: 'x', shell: 300, gap: 0, minLen: 120, round: 5, bearing: 60, prune: true, strict: false, tube: 'glass50' },
  strata: { wall: 120, res: 10, split: true, pieceMax: 800, minArea: 2500, dowelD: 10, pruneFloating: true, sheet: 'birch18', cutter: 'cnc' },
  view: { ghost: true, handles: true, figure: true, thick: true, leftTab: 'model', rightTab: 'checks', color: { secretion: 'plain', pilosity: 'plain', tubes: 'support', strata: 'layer' } },
};

const PROTO = {
  secretion: { title: 'Secretion', sub: 'rods + printed hubs', desc: 'Agents climb from ground seeds secreting straight members, fuse into nearby nodes and brace into a reticulated lattice. A member is only admitted if its length, socket angles and clearance can be made.', colors: { plain: 'Material', util: 'Structural utilisation', length: 'Rod length class' } },
  pilosity: { title: 'Pilosity', sub: 'laminated core + hairs', desc: 'A hollow laminated core sprouts fibre hairs combed between the surface normal and gravity. Hairs are straight cut rods set into drilled sockets; their droop under self-weight is computed and drawn.', colors: { plain: 'Material', droop: 'Hair droop', length: 'Hair length' } },
  tubes: { title: 'Tube stack', sub: 'hex-packed cut tubes', desc: 'Stock tubes hex-packed through the envelope, carved by the tunnels and cut square. Every row is checked for a stable cradle on the row below.', colors: { support: 'Bearing', length: 'Tube length', plain: 'Material' } },
  strata: { title: 'Strata', sub: 'stacked laminations', desc: 'The envelope sliced at sheet thickness, split into sheet-sized pieces with staggered joints, registered with dowels and nested onto sheets for the cutter.', colors: { layer: 'Layers', contact: 'Bearing overlap', plain: 'Material' } },
};

const opt = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.name]));
const SCHEMA = {
  secretion: [
    ['Growth', [['seeds', 'Ground seeds', 1, 24, 1], ['step', 'Member length', 150, 900, 10, 'mm'], ['maxNodes', 'Node budget', 40, 1200, 10], ['jitter', 'Wander', 0, 1.5, 0.05], ['upBias', 'Climb', 0, 1.5, 0.05], ['flow', 'Flow field', 0, 1.5, 0.05], ['cling', 'Skin affinity', 0, 2, 0.05], ['depth', 'Skin depth', 0, 1200, 10, 'mm'], ['branch', 'Branching', 0, 0.8, 0.01]]],
    ['Reticulation', [['fuse', 'Fusion', 0, 1, 0.01], ['fuseR', 'Fusion radius', 100, 1000, 10, 'mm'], ['brace', 'Bracing', 0, 1, 0.01], ['braceR', 'Brace reach', 200, 1200, 10, 'mm'], ['prune', 'Prune tips', 0, 6, 1, '×']]],
    ['Fabrication limits', [['minLen', 'Min member', 100, 600, 10, 'mm'], ['maxLen', 'Max member', 300, 1500, 10, 'mm'], ['minAngle', 'Socket angle', 10, 60, 1, '°'], ['maxValence', 'Max sockets', 3, 10, 1], ['clearance', 'Clearance', 5, 120, 1, 'mm'], ['skinTol', 'Skin tolerance', 0, 300, 5, 'mm'], ['lenRound', 'Length rounding', 1, 50, 1, 'mm'], ['testKg', 'Crown load', 0, 200, 1, 'kg']]],
    ['Material & machine', [['rod', 'Rod', 'mat', 'rods'], ['joint', 'Joints', 'select', { printed: '3D-printed PETG hubs', welded: 'Welded steel nodes' }], ['printer', 'Printer', 'select', opt(PRINTERS)]]],
  ],
  pilosity: [
    ['Hairs', [['count', 'Hair budget', 100, 6000, 50], ['spacing', 'Min spacing', 15, 200, 1, 'mm'], ['length', 'Length', 50, 1500, 10, 'mm'], ['lengthVar', 'Length noise', 0, 1, 0.01], ['heightGrad', 'Height gradient', -1, 1, 0.05], ['coverage', 'Coverage', 0, 1, 0.01], ['maskScale', 'Patch scale', 150, 3000, 10, 'mm'], ['comb', 'Comb to gravity', 0, 1, 0.01], ['wind', 'Wind', 0, 1.5, 0.05], ['windAz', 'Wind azimuth', 0, 360, 5, '°'], ['jitter', 'Disorder', 0, 0.6, 0.01], ['groundClear', 'Bare base', 0, 600, 10, 'mm']]],
    ['Core laminations', [['wall', 'Wall', 0, 500, 5, 'mm'], ['res', 'Resolution', 5, 20, 1, 'mm'], ['split', 'Split to sheet', 'toggle'], ['pieceMax', 'Max piece', 300, 2400, 10, 'mm'], ['dowelD', 'Dowel Ø', 4, 20, 1, 'mm'], ['minArea', 'Drop slivers <', 500, 20000, 100, 'mm²'], ['pruneFloating', 'Remove floating pieces', 'toggle']]],
    ['Fabrication limits', [['embedK', 'Embedment', 5, 30, 1, '×Ø'], ['maxDroop', 'Droop limit', 5, 60, 1, '%'], ['lenRound', 'Length rounding', 1, 50, 1, 'mm']]],
    ['Material & machine', [['hair', 'Hair', 'mat', 'hairs'], ['sheet', 'Core sheet', 'mat', 'sheets'], ['cutter', 'Cutter', 'select', opt(CUTTERS)]]],
  ],
  tubes: [
    ['Stack', [['axis', 'Tube axis', 'select', { x: 'Horizontal, along X', z: 'Horizontal, along Z', y: 'Standing (vertical)' }], ['shell', 'Wall depth', 0, 1500, 10, 'mm'], ['gap', 'Spacer gap', 0, 20, 0.5, 'mm'], ['minLen', 'Min tube', 20, 600, 5, 'mm'], ['round', 'Length rounding', 1, 50, 1, 'mm'], ['bearing', 'Min bearing', 10, 300, 5, 'mm'], ['prune', 'Remove unsupported', 'toggle'], ['strict', 'Remove glued too', 'toggle']]],
    ['Material', [['tube', 'Tube', 'mat', 'tubes']]],
  ],
  strata: [
    ['Laminations', [['wall', 'Wall (0 = solid)', 0, 600, 5, 'mm'], ['res', 'Resolution', 5, 20, 1, 'mm'], ['split', 'Split to sheet', 'toggle'], ['pieceMax', 'Max piece', 300, 2400, 10, 'mm'], ['dowelD', 'Dowel Ø', 4, 20, 1, 'mm'], ['minArea', 'Drop slivers <', 500, 20000, 100, 'mm²'], ['pruneFloating', 'Remove floating pieces', 'toggle']]],
    ['Material & machine', [['sheet', 'Sheet', 'mat', 'sheets'], ['cutter', 'Cutter', 'select', opt(CUTTERS)]]],
  ],
};
const ENV_SCHEMA = [['blend', 'Blend', 0, 900, 10, 'mm'], ['humourAmp', 'Humour depth', 0, 250, 1, 'mm'], ['humourScale', 'Humour scale', 150, 2500, 10, 'mm'], ['humourOct', 'Humour detail', 1, 5, 1], ['tunnels', 'Tunnels', 0, 8, 1], ['tunnelR', 'Tunnel radius', 100, 600, 5, 'mm']];

function mergeDefaults(def, src) {
  if (Array.isArray(def)) return Array.isArray(src) ? clone(src) : clone(def);
  if (def && typeof def === 'object') {
    const out = {};
    for (const k of Object.keys(def)) out[k] = src && k in src ? mergeDefaults(def[k], src[k]) : clone(def[k]);
    return out;
  }
  return typeof src === typeof def ? src : def;
}
function validState(s) {
  return s && s.env && Array.isArray(s.env.blobs) && s.env.blobs.length && s.env.blobs.every((b) => Array.isArray(b.a) && b.a.length === 3 && b.r > 0);
}

let state = clone(DEFAULT);
try {
  const saved = JSON.parse(localStorage.getItem('protocole.state') || 'null');
  if (validState(saved) && saved.v === DEFAULT.v) state = mergeDefaults(DEFAULT, saved);
} catch { /* storage unavailable */ }
let lastSnap = JSON.stringify(state);
const undoStack = [], redoStack = [];
let selected = -1;

function persist() { try { localStorage.setItem('protocole.state', JSON.stringify(state)); } catch { /* ignore */ } }
function commit() {
  const s = JSON.stringify(state);
  if (s === lastSnap) return;
  undoStack.push(lastSnap); if (undoStack.length > 80) undoStack.shift();
  redoStack.length = 0; lastSnap = s; persist(); syncUndo(); syncDoc();
}
function restore(json) { state = mergeDefaults(DEFAULT, JSON.parse(json)); lastSnap = JSON.stringify(state); selected = Math.min(selected, state.env.blobs.length - 1); persist(); buildAllUI(); regenerate(); }
function undo() { if (!undoStack.length) return; redoStack.push(JSON.stringify(state)); restore(undoStack.pop()); syncUndo(); cmd('Undo'); }
function redo() { if (!redoStack.length) return; undoStack.push(JSON.stringify(state)); restore(redoStack.pop()); syncUndo(); cmd('Redo'); }
function syncUndo() { $('#undo').disabled = !undoStack.length; $('#redo').disabled = !redoStack.length; }
function syncDoc() { $('#docname').textContent = `${state.preset === 'custom' ? 'Custom envelope' : PRESETS[state.preset].label} · seed ${state.seed}`; }
function cmd(msg) { $('#cmd').textContent = msg; }

// ================================================================== downloads
async function saveFile(name, data) {
  const blob = data instanceof Blob ? data : new Blob([data]);
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast(`Downloaded ${name}`); cmd(`Exported ${name} (${fmt(blob.size / 1024)} kB)`);
}
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600); }

// ================================================================== scene
const bench = $('#bench'), canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 20, 200000);
camera.position.set(5600, 3300, 6400);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.12; controls.target.set(0, 1000, 0);
controls.maxPolarAngle = Math.PI * 0.495;

scene.add(new THREE.HemisphereLight(0xf2f7ea, 0x5d6b55, 1.15));
const sun = new THREE.DirectionalLight(0xfff8ea, 2.3);
sun.position.set(3500, 7000, 2600); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -5000, right: 5000, top: 5000, bottom: -5000, near: 100, far: 20000 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 2;
scene.add(sun, sun.target);
const fillLight = new THREE.DirectionalLight(0xd8ecd2, 0.55); fillLight.position.set(-4000, 2200, -3000); scene.add(fillLight);
const groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), new THREE.ShadowMaterial({ opacity: 0.22 }));
groundPlane.rotation.x = -Math.PI / 2; groundPlane.receiveShadow = true; scene.add(groundPlane);
let grids = [];

const resultGroup = new THREE.Group(), ghostGroup = new THREE.Group(), handleGroup = new THREE.Group(), figureGroup = new THREE.Group(), markerGroup = new THREE.Group();
scene.add(resultGroup, ghostGroup, handleGroup, figureGroup, markerGroup);

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888';
const C = (hex) => new THREE.Color(hex);
const MAT = {
  rod: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.45, roughness: 0.45 }),
  hub: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.0, roughness: 0.6 }),
  plate: new THREE.MeshStandardMaterial({ color: 0x3c433d, metalness: 0.6, roughness: 0.45 }),
  ply: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }),
  hair: new THREE.LineBasicMaterial({ vertexColors: true }),
  tubeGlass: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.1, roughness: 0.1, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
  tubeSolid: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0, roughness: 0.7, side: THREE.DoubleSide }),
  figure: new THREE.MeshStandardMaterial({ color: 0x79847b, roughness: 0.9 }),
  ghost: new THREE.MeshStandardMaterial({ color: 0xa3c46c, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide, roughness: 1 }),
  ghostWire: new THREE.MeshBasicMaterial({ color: 0xa3c46c, wireframe: true, transparent: true, opacity: 0.035, depthWrite: false }),
  handle: new THREE.MeshBasicMaterial({ color: 0xa3c46c, depthTest: false, transparent: true, opacity: 0.95 }),
  handleSel: new THREE.MeshBasicMaterial({ color: 0xf0b347, depthTest: false }),
  ring: new THREE.MeshBasicMaterial({ color: 0xf0b347, wireframe: true, transparent: true, opacity: 0.22, depthWrite: false }),
  line: new THREE.LineBasicMaterial({ color: 0xa3c46c, depthTest: false, transparent: true, opacity: 0.7 }),
  marker: new THREE.MeshBasicMaterial({ color: 0xf0b347, wireframe: true, depthTest: false }),
};
// organic material palette for "Material" display
const PAL = {
  rod: C('#8b9866'), hub: C('#c3cf9c'), anchor: C('#2e352f'), moss: C('#7d9f49'), birch: [C('#d8c79c'), C('#c4ad80')],
  tube: { glass50: C('#b2dbbf'), acryl40: C('#d6ece2'), card76: C('#a8835a'), pvc32: C('#d4d8cc') },
  fail: C('#e0473a'), amber: C('#e7a93a'),
};

function applyTheme() {
  const acc = C(css('--accent')), sel = C(css('--select'));
  for (const m of [MAT.ghost, MAT.ghostWire, MAT.handle, MAT.line]) m.color.copy(acc);
  for (const m of [MAT.handleSel, MAT.ring, MAT.marker]) m.color.copy(sel);
  grids.forEach((g) => { scene.remove(g); g.geometry.dispose(); g.material.dispose(); });
  const major = new THREE.GridHelper(12000, 12, css('--grid-major'), css('--grid-major'));
  const minor = new THREE.GridHelper(12000, 120, css('--grid-minor'), css('--grid-minor'));
  major.position.y = 1; minor.position.y = 0.5;
  for (const g of [minor, major]) { g.material.transparent = true; g.material.opacity = g === major ? 0.95 : 0.7; g.material.depthWrite = false; scene.add(g); }
  grids = [minor, major];
}
applyTheme();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);
new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

const tc = new TransformControls(camera, canvas);
tc.setSize(0.8);
scene.add(tc.getHelper ? tc.getHelper() : tc);
let dragging = false;
tc.addEventListener('dragging-changed', (e) => {
  controls.enabled = !e.value; dragging = e.value;
  resultGroup.visible = !e.value;
  MAT.ghost.opacity = e.value ? 0.28 : 0.09;
  ghostGroup.visible = state.view.ghost || e.value;
  if (!e.value) { commit(); buildRail(); syncDoc(); regenerate(); cmd(`Moved ${blobName(selected)}`); }
});
let ghostDirty = false;
tc.addEventListener('objectChange', () => {
  const o = tc.object; if (!o) return;
  const b = state.env.blobs[o.userData.blob]; if (!b) return;
  b[o.userData.end] = [Math.round(o.position.x), Math.round(Math.max(-1500, o.position.y)), Math.round(o.position.z)];
  state.preset = 'custom';
  ghostDirty = true;
  drawHandleDecor();
  $('#coords').textContent = `x ${fmt(b[o.userData.end][0])} · y ${fmt(b[o.userData.end][1])} · z ${fmt(b[o.userData.end][2])}`;
});

function resize() {
  const r = bench.getBoundingClientRect();
  renderer.setSize(Math.max(1, r.width), Math.max(1, r.height), false);
  camera.aspect = Math.max(1, r.width) / Math.max(1, r.height); camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(bench);
resize();

// ---- ViewCube + axis triad (CSS, synced to the camera every frame)
const cubeEl = $('#cube');
for (const [k, lab, dir] of [['front', 'Front', 'front'], ['back', 'Back', 'back'], ['right', 'Right', 'right'], ['left', 'Left', 'left'], ['top', 'Top', 'top'], ['bottom', 'Bottom', null]]) {
  cubeEl.append(h('button', { class: `face ${k}`, title: dir ? `${lab} view` : 'Bottom (below ground plane)', disabled: !dir, onclick: () => dir && fitView(dir) }, lab));
}
$('#home').append(icon('home'));
$('#home').addEventListener('click', () => fitView('iso'));
const triad = $('#triad');
let lastCube = '';
function syncNav() {
  const e = camera.matrixWorldInverse.elements;
  const R = (r, c) => e[c * 4 + r];
  const S = [1, -1, 1];
  const m = [];
  for (let c = 0; c < 3; c++) { for (let r = 0; r < 3; r++) m.push((S[r] * R(r, c) * S[c]).toFixed(4)); m.push(0); }
  m.push(0, 0, 0, 1);
  const tf = `matrix3d(${m.join(',')})`;
  if (tf === lastCube) return;
  lastCube = tf;
  cubeEl.style.transform = tf;
  const axes = [['X', '#e2574c', 0], ['Y', '#7fbf4d', 1], ['Z', '#4f8fe0', 2]].map(([n, col, i]) => ({ n, col, x: R(0, i), y: -R(1, i), z: R(2, i) })).sort((a, b) => a.z - b.z);
  triad.innerHTML = axes.map((a) => `<line x1="32" y1="32" x2="${(32 + a.x * 20).toFixed(1)}" y2="${(32 + a.y * 20).toFixed(1)}" stroke="${a.col}" stroke-width="2" stroke-linecap="round"/><text x="${(32 + a.x * 27).toFixed(1)}" y="${(35 + a.y * 27).toFixed(1)}" fill="${a.col}" text-anchor="middle">${a.n}</text>`).join('');
}

let lastGhost = 0;
function loop(t) {
  requestAnimationFrame(loop);
  controls.update();
  if (ghostDirty && t - lastGhost > 70) { ghostDirty = false; lastGhost = t; updateGhost(buildEnvelope(state.env, state.seed), 'coarse'); }
  renderer.render(scene, camera);
  syncNav();
}
requestAnimationFrame(loop);

// ================================================================== envelope ghost + handles + figure
let ghostMesh = null, ghostWire = null;
function updateGhost(f, quality) {
  const B = f.bounds;
  const maxDim = Math.max(B.max[0] - B.min[0], B.max[1] - B.min[1], B.max[2] - B.min[2]);
  const mesh = surfaceNets(sampleGrid3(f, B.min, B.max, maxDim / (quality === 'fine' ? 84 : 44)));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  g.computeVertexNormals();
  if (ghostMesh) { ghostMesh.geometry.dispose(); ghostMesh.geometry = g; ghostWire.geometry = g; }
  else { ghostMesh = new THREE.Mesh(g, MAT.ghost); ghostWire = new THREE.Mesh(g, MAT.ghostWire); ghostMesh.renderOrder = 3; ghostGroup.add(ghostMesh, ghostWire); }
  ghostGroup.visible = state.view.ghost || dragging;
  g.computeBoundingBox();
  const bb = g.boundingBox;
  if (bb && Number.isFinite(bb.min.x)) $('#dims').textContent = `Extents ${fmt(bb.max.x - bb.min.x)} × ${fmt(bb.max.z - bb.min.z)} × ${fmt(bb.max.y)} mm`;
}

const blobName = (i) => { const b = state.env.blobs[i]; return b ? `${b.type === 'capsule' ? 'Limb' : 'Sphere'} ${i + 1}` : 'primitive'; };
const handleGeo = new THREE.SphereGeometry(48, 16, 12);
const ringGeo = new THREE.SphereGeometry(1, 28, 18);
function drawHandles() {
  for (const c of [...handleGroup.children]) { handleGroup.remove(c); if (c.geometry && c.geometry !== handleGeo && c.geometry !== ringGeo) c.geometry.dispose(); }
  const keep = tc.object && tc.object.userData;
  tc.detach();
  state.env.blobs.forEach((b, i) => {
    for (const end of b.type === 'capsule' ? ['a', 'b'] : ['a']) {
      const m = new THREE.Mesh(handleGeo, i === selected ? MAT.handleSel : MAT.handle);
      m.position.set(...b[end]); m.renderOrder = 10; m.userData = { blob: i, end, handle: true };
      handleGroup.add(m);
      if (keep && keep.blob === i && keep.end === end && i === selected) tc.attach(m);
    }
  });
  drawHandleDecor();
  handleGroup.visible = state.view.handles;
}
function drawHandleDecor() {
  for (const c of [...handleGroup.children]) if (c.userData.decor) { handleGroup.remove(c); if (c.geometry !== ringGeo) c.geometry.dispose(); }
  state.env.blobs.forEach((b, i) => {
    if (b.type === 'capsule') {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...b.a), new THREE.Vector3(...b.b)]);
      const l = new THREE.Line(g, MAT.line); l.renderOrder = 9; l.userData.decor = true; handleGroup.add(l);
    }
    if (i === selected) for (const end of b.type === 'capsule' ? ['a', 'b'] : ['a']) {
      const r = new THREE.Mesh(ringGeo, MAT.ring); r.position.set(...b[end]); r.scale.setScalar(b.r); r.userData.decor = true; handleGroup.add(r);
    }
  });
}
function drawFigure(B) {
  figureGroup.clear();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(140, 1170, 6, 14), MAT.figure);
  body.position.y = 725; body.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(112, 18, 12), MAT.figure);
  head.position.y = 1598; head.castShadow = true;
  figureGroup.add(body, head);
  figureGroup.position.set(B.max[0] + 350, 0, B.min[2] + 250);
  figureGroup.visible = state.view.figure;
}

// ================================================================== colour
const RAMP = [[0, '#2c5aa8'], [0.35, '#2a9d96'], [0.6, '#7dbb46'], [0.8, '#e5bf2a'], [1, '#d9412f']].map(([t, c]) => [t, C(c)]);
const RAMP_CSS = 'linear-gradient(90deg,#2c5aa8,#2a9d96 35%,#7dbb46 60%,#e5bf2a 80%,#d9412f)';
function ramp(t) {
  t = clamp(t, 0, 1);
  for (let i = 1; i < RAMP.length; i++) if (t <= RAMP[i][0]) { const [t0, c0] = RAMP[i - 1], [t1, c1] = RAMP[i]; return c0.clone().lerp(c1, (t - t0) / (t1 - t0)); }
  return RAMP[RAMP.length - 1][1].clone();
}
const cat = (k) => new THREE.Color().setHSL(((0.18 + k * 0.6180339) % 1 + 1) % 1, 0.45, 0.5);

function legend(mode, extra = {}) {
  const el = $('#legend'); el.replaceChildren();
  const sw = (col, lab) => h('div', { class: 'sw' }, h('i', { style: `background:#${col.getHexString()}` }), lab);
  const box = h('div', { class: 'legend' }, h('b', {}, PROTO[state.protocol].colors[mode] || ''));
  if (mode === 'util') box.append(h('div', { class: 'bar', style: `background:${RAMP_CSS}` }), h('div', { class: 'ticks' }, h('span', {}, '0%'), h('span', {}, '60%'), h('span', {}, '80%'), h('span', {}, '≥100%')));
  else if (mode === 'droop' || mode === 'length' || mode === 'contact') box.append(h('div', { class: 'bar', style: `background:${RAMP_CSS}` }), h('div', { class: 'ticks' }, h('span', {}, extra.lo ?? 'low'), h('span', {}, extra.hi ?? 'high')));
  else if (mode === 'support') box.append(sw(PAL.tube[state.tubes.tube], 'cradled / on ground'), sw(PAL.amber, 'needs adhesive'), sw(PAL.fail, 'floating'));
  else if (mode === 'layer') box.append(sw(PAL.birch[0], 'even layers'), sw(PAL.birch[1], 'odd layers'), sw(PAL.amber, 'thin bearing'), sw(PAL.fail, 'floating'));
  else if (mode === 'plain') {
    if (state.protocol === 'secretion') box.append(sw(PAL.rod, 'rod'), sw(PAL.hub, 'printed hub'), sw(PAL.anchor, 'ground anchor'), sw(PAL.fail, 'over capacity'));
    else if (state.protocol === 'pilosity') box.append(sw(PAL.moss, 'hair'), sw(PAL.birch[0], 'laminated core'), sw(PAL.fail, 'socket too shallow'));
    else return;
  } else return;
  el.append(box);
}

// ================================================================== pipeline
const current = { f: null, R: null, E: null, ms: 0 };
let genToken = 0, schedT = 0;
function schedule(delay = 250) { clearTimeout(schedT); schedT = setTimeout(regenerate, delay); }
function setBusy(on, msg) { const b = $('#busy'); b.hidden = !on; if (msg) b.textContent = msg; }
function regenerate() {
  const token = ++genToken;
  setBusy(true, `Computing ${PROTO[state.protocol].title.toLowerCase()}…`);
  setTimeout(() => {
    if (token !== genToken) return;
    try { runPipeline(); }
    catch (e) { console.error(e); $('#verdict').replaceChildren(h('div', { class: 'err' }, `Generation failed: ${e.message}`)); cmd(`Error: ${e.message}`); }
    setBusy(false);
  }, 30);
}

function runPipeline() {
  const t0 = performance.now();
  const pr = state.protocol, P = state[pr];
  const innerBand = pr === 'secretion' ? P.depth + 250 : pr === 'tubes' ? P.shell + 80 : (P.wall || 0) + 80;
  const f = buildEnvelope(state.env, state.seed, { innerBand });
  current.f = f;
  updateGhost(f, 'fine');
  drawFigure(f.bounds);
  let R, E;
  if (pr === 'secretion') {
    const rod = MATERIALS.rods[P.rod];
    R = genSecretion(f, P, state.seed, rod);
    E = FAB.evalSecretion(R, P, rod, PRINTERS[P.printer]);
  } else if (pr === 'pilosity') {
    const sheet = MATERIALS.sheets[P.sheet], cutter = CUTTERS[P.cutter], hair = MATERIALS.hairs[P.hair];
    const Pi = genPilosity(f, P, state.seed);
    const St = genStrata(f, P, sheet, cutter);
    R = { Pi, St };
    E = FAB.evalPilosity(Pi, St, P, hair, sheet, cutter, f);
  } else if (pr === 'tubes') {
    const tube = MATERIALS.tubes[P.tube];
    R = genTubes(f, P, tube);
    E = FAB.evalTubes(R, P, tube);
  } else {
    const sheet = MATERIALS.sheets[P.sheet], cutter = CUTTERS[P.cutter];
    R = genStrata(f, P, sheet, cutter);
    E = FAB.evalStrata(R, P, sheet, cutter);
  }
  current.R = R; current.E = E; current.ms = performance.now() - t0;
  clearMarker();
  drawResult();
  renderVerdict();
  renderRightPanel();
  $('#status').textContent = `${E.status}`;
  const fails = E.checks.filter((c) => c.status === 'fail').length;
  cmd(`Generated ${PROTO[pr].title.toLowerCase()} in ${fmt(current.ms)} ms · ${fails ? `${fails} blocking issue${fails > 1 ? 's' : ''}` : 'buildable'}`);
}

function disposeGroup(g) {
  g.traverse((o) => { if (o.geometry && o.geometry !== handleGeo && o.geometry !== ringGeo) o.geometry.dispose(); });
  g.clear();
}
function drawResult() {
  disposeGroup(resultGroup);
  const pr = state.protocol, mode = state.view.color[pr];
  if (pr === 'secretion') drawSecretion(mode);
  else if (pr === 'pilosity') drawPilosity(mode);
  else if (pr === 'tubes') drawTubes(mode);
  else drawStrata(current.R, state.strata, mode);
  resultGroup.visible = !dragging;
  $('#vplabel').innerHTML = `<b>Perspective</b> · ${PROTO[pr].colors[mode] === 'Material' ? 'Shaded' : 'Analysis'} · ${PROTO[pr].title}`;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function drawSecretion(mode) {
  const R = current.R, E = current.E, rod = MATERIALS.rods[state.secretion.rod];
  const { mem, nodeInfo } = E.data;
  const r = state.view.thick ? Math.max(rod.D * 0.9, 6) : rod.D / 2;
  const cls = [...new Set(mem.map((m) => m.cls))].sort((a, b) => a - b);
  const members = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1), MAT.rod, Math.max(1, mem.length));
  members.count = mem.length;
  mem.forEach((m, i) => {
    const a = new THREE.Vector3(...R.nodes[m.a].p), b = new THREE.Vector3(...R.nodes[m.b].p);
    const d = b.clone().sub(a); const L = d.length(); d.normalize();
    _q.setFromUnitVectors(UP, d); _p.copy(a).add(b).multiplyScalar(0.5); _s.set(r, L, r);
    members.setMatrixAt(i, _m.compose(_p, _q, _s));
    members.setColorAt(i, mode === 'util' ? ramp(m.util) : mode === 'length' ? cat(cls.indexOf(m.cls)) : m.util > 1 ? PAL.fail : PAL.rod);
  });
  members.castShadow = true; members.receiveShadow = true; members.userData.kind = 'member';
  if (members.instanceColor) members.instanceColor.needsUpdate = true;
  const hubs = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), MAT.hub, Math.max(1, R.nodes.length));
  hubs.count = R.nodes.length;
  R.nodes.forEach((n, i) => {
    const s = Math.max(nodeInfo[i].hubR, r * 1.6);
    hubs.setMatrixAt(i, _m.compose(_p.set(...n.p), _q.identity(), _s.set(s, s, s)));
    hubs.setColorAt(i, n.support ? PAL.anchor : PAL.hub);
  });
  hubs.castShadow = true; hubs.userData.kind = 'node';
  if (hubs.instanceColor) hubs.instanceColor.needsUpdate = true;
  const sup = R.nodes.filter((n) => n.support);
  const plates = new THREE.InstancedMesh(new THREE.CylinderGeometry(40, 40, 8, 20), MAT.plate, Math.max(1, sup.length));
  plates.count = sup.length;
  sup.forEach((n, i) => plates.setMatrixAt(i, _m.compose(_p.set(n.p[0], 4, n.p[2]), _q.identity(), _s.set(1, 1, 1))));
  plates.userData.noPick = true;
  resultGroup.add(members, hubs, plates);
  legend(mode);
}

function drawStrata(S, P, mode) {
  const geos = [], ranges = [];
  let vc = 0;
  for (const layer of S.layers) for (const p of layer.pieces) {
    const shape = new THREE.Shape(p.outer.map((q) => new THREE.Vector2(q[0], -q[1])));
    for (const hl of p.holes) shape.holes.push(new THREE.Path(hl.map((q) => new THREE.Vector2(q[0], -q[1]))));
    for (const d of p.dowels) { const path = new THREE.Path(); path.absarc(d[0], -d[1], P.dowelD / 2, 0, Math.PI * 2, true); shape.holes.push(path); }
    const g = new THREE.ExtrudeGeometry(shape, { depth: S.t * 0.96, bevelEnabled: false, curveSegments: 6 });
    g.rotateX(-Math.PI / 2); g.translate(0, layer.L * S.t, 0);
    g.deleteAttribute('uv');
    let c;
    if (p.floating) c = PAL.fail;
    else if (mode === 'contact') c = ramp(1 - clamp(p.contact / 0.6, 0, 1));
    else if (p.layer > 0 && p.contact < 0.15) c = PAL.amber;
    else if (mode === 'layer') c = PAL.birch[layer.L % 2].clone().offsetHSL(0, 0, ((p.layer * 7 + Number(p.id.split('-')[1])) % 5) * 0.008);
    else c = PAL.birch[0];
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geos.push(g); ranges.push([vc, p]); vc += n;
  }
  if (!geos.length) return;
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  const mesh = new THREE.Mesh(merged, MAT.ply);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.userData = { kind: 'piece', ranges };
  resultGroup.add(mesh);
  if (state.protocol === 'strata') legend(mode, { lo: 'full', hi: 'none' });
}

const HSEG = 5;
function drawPilosity(mode) {
  const { Pi, St } = current.R, E = current.E, P = state.pilosity;
  drawStrata(St, P, 'layer');
  const info = E.data.info, n = Pi.hairs.length;
  const pos = new Float32Array(n * HSEG * 6), col = new Float32Array(n * HSEG * 6);
  const maxL = Math.max(1, ...Pi.hairs.map((hh) => hh.L));
  Pi.hairs.forEach((hh, i) => {
    const d = hh.d, gp = [d[0] * d[1], -1 + d[1] * d[1], d[2] * d[1]];
    const gl = Math.hypot(gp[0], gp[1], gp[2]) || 1;
    const tip = info[i].droop;
    const pt = (s) => { const k = (s * s * (6 - 4 * s + s * s)) / 3; return [hh.p[0] + d[0] * hh.L * s + (gp[0] / gl) * tip * k, hh.p[1] + d[1] * hh.L * s + (gp[1] / gl) * tip * k, hh.p[2] + d[2] * hh.L * s + (gp[2] / gl) * tip * k]; };
    let c = mode === 'droop' ? ramp(tip / Math.max(1, (P.maxDroop / 100) * hh.L)) : mode === 'length' ? ramp(hh.L / maxL) : PAL.moss.clone().offsetHSL(0, 0, ((i * 37) % 9 - 4) * 0.012);
    if (!info[i].embedOK) c = PAL.fail;
    for (let s = 0; s < HSEG; s++) {
      const a = pt(s / HSEG), b = pt((s + 1) / HSEG), o = (i * HSEG + s) * 6;
      pos.set(a, o); pos.set(b, o + 3);
      const shade = mode === 'plain' ? 0.75 + 0.25 * (s / HSEG) : 1;
      for (let k = 0; k < 2; k++) { col[o + 3 * k] = c.r * shade; col[o + 3 * k + 1] = c.g * shade; col[o + 3 * k + 2] = c.b * shade; }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const lines = new THREE.LineSegments(g, MAT.hair);
  lines.userData.kind = 'hair';
  resultGroup.add(lines);
  legend(mode, mode === 'droop' ? { lo: '0', hi: `≥${P.maxDroop}% of L` } : { lo: 'short', hi: 'long' });
}

function drawTubes(mode) {
  const T = current.R, P = state.tubes;
  const glass = P.tube === 'glass50' || P.tube === 'acryl40';
  const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(T.r, T.r, 1, 18, 1, true), glass ? MAT.tubeGlass : MAT.tubeSolid, Math.max(1, T.tubes.length));
  im.count = T.tubes.length;
  const dir = T.axis === 'x' ? new THREE.Vector3(1, 0, 0) : T.axis === 'z' ? new THREE.Vector3(0, 0, 1) : UP;
  _q.setFromUnitVectors(UP, dir);
  const pos3 = current.E.data.pos3;
  const maxL = Math.max(1, ...T.tubes.map((t) => t.L));
  const base = PAL.tube[P.tube];
  T.tubes.forEach((t, i) => {
    im.setMatrixAt(i, _m.compose(_p.set(...pos3(t, t.a0 + t.L / 2)), _q, _s.set(1, t.L, 1)));
    let c = base;
    if (mode === 'support') c = t.status === 'glued' ? PAL.amber : t.status === 'floating' ? PAL.fail : base;
    else if (mode === 'length') c = ramp(t.L / maxL);
    im.setColorAt(i, c);
  });
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = true; im.receiveShadow = !glass; im.userData.kind = 'tube';
  resultGroup.add(im);
  legend(mode, { lo: `${P.minLen} mm`, hi: `${fmt(maxL)} mm` });
}

// ================================================================== picking, coordinates, properties
const ray = new THREE.Raycaster();
ray.params.Line.threshold = 8;
const groundMath = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _hit = new THREE.Vector3();
let downAt = null;
const ndc = (e) => { const r = canvas.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
canvas.addEventListener('pointerdown', (e) => { downAt = tc.axis ? null : [e.clientX, e.clientY]; });
canvas.addEventListener('pointermove', (e) => {
  if (dragging) return;
  ray.setFromCamera(ndc(e), camera);
  if (ray.ray.intersectPlane(groundMath, _hit)) $('#coords').textContent = `x ${fmt(_hit.x)} · z ${fmt(_hit.z)} mm`;
});
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || dragging) return;
  if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  ray.setFromCamera(ndc(e), camera);
  if (state.view.handles) {
    const hit = ray.intersectObjects(handleGroup.children.filter((c) => c.userData.handle), false)[0];
    if (hit) { selectBlob(hit.object.userData.blob, hit.object); return; }
  }
  const hits = ray.intersectObjects(resultGroup.children.filter((c) => !c.userData.noPick), false);
  if (hits.length) { inspect(hits[0]); return; }
  if (selected >= 0) selectBlob(-1);
  clearMarker();
});

function selectBlob(i, handleMesh) {
  selected = i;
  drawHandles();
  if (i >= 0 && state.view.handles) {
    const end = handleMesh ? handleMesh.userData.end : 'a';
    const target = handleGroup.children.find((c) => c.userData.handle && c.userData.blob === i && c.userData.end === end);
    if (target) tc.attach(target);
  } else tc.detach();
  if (i >= 0) { state.view.leftTab = 'model'; buildLeftTabs(); cmd(`Selected ${blobName(i)} · drag the gizmo arrows to move it`); }
  buildRail(); buildRibbon();
}

function clearMarker() { disposeGroup(markerGroup); }
function mark(p, r) {
  clearMarker();
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), MAT.marker);
  m.position.set(...p); m.scale.setScalar(r); m.renderOrder = 12; markerGroup.add(m);
}
function inspect(hit) {
  const kind = hit.object.userData.kind, E = current.E, R = current.R, box = $('#inspector');
  const rows = [];
  let title = '';
  if (kind === 'member') {
    const i = hit.instanceId, m = E.data.mem[i];
    title = `Member M${i + 1}`;
    rows.push(['Nodes', `N${m.a + 1} → N${m.b + 1}`], ['Centre to centre', `${fmt(m.L, 1)} mm`], ['Cut length', `${fmt(m.cut, 1)} mm`], ['Length class', `${fmt(m.cls)} mm`],
      ['Axial force', `${fmt(m.N / 1000, 3)} kN ${m.N < 0 ? 'C' : 'T'}`], ['End moment', `${fmt(m.M / 1000, 2)} N·m`], ['Stress util.', `${fmt((m.us || 0) * 100)}%`], ['Buckling util.', `${fmt((m.ub || 0) * 100)}%`], ['Joint util.', `${fmt((m.uj || 0) * 100)}%`]);
    mark(R.nodes[m.a].p.map((v, k) => (v + R.nodes[m.b].p[k]) / 2), m.L / 2);
  } else if (kind === 'node') {
    const i = hit.instanceId, n = R.nodes[i], ni = E.data.nodeInfo[i];
    title = `Hub N${i + 1}${n.support ? ' · ground anchor' : ''}`;
    rows.push(['Position', n.p.map((v) => fmt(v)).join(', ')], ['Sockets', ni.val], ['Tightest angle', `${fmt(ni.minAng, 1)}°`], ['Hub Ø', `${fmt(ni.hubR * 2, 1)} mm`], ['Print envelope', `${fmt(ni.extent * 2)} mm`], ['Filament', `${fmt(ni.vol * 1.27e-3, 1)} g`]);
    mark(n.p, Math.max(ni.hubR * 2.2, 40));
  } else if (kind === 'tube') {
    const t = R.tubes[hit.instanceId];
    title = `Tube ${t.id}`;
    const s = E.data.pos3(t, t.a0);
    rows.push(['Row · column', `${t.row} · ${t.col}`], ['Length', `${fmt(t.L)} mm`], ['Start', s.map((v) => fmt(v)).join(', ')], ['Bearing', t.bearing != null ? `${fmt(t.bearing)} mm` : '–'], ['Status', t.status]);
    mark(E.data.pos3(t, t.a0 + t.L / 2), Math.max(t.L / 2, R.D));
  } else if (kind === 'piece') {
    const vi = hit.face ? hit.face.a : 0, rg = hit.object.userData.ranges;
    let lo = 0, hi = rg.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (rg[m][0] <= vi) lo = m; else hi = m - 1; }
    const p = rg[lo][1];
    const pieces = E.data.core ? E.data.core.pieces : E.data.pieces, nest = E.data.core ? E.data.core.nest : E.data.nest;
    const pl = nest.place[pieces.indexOf(p)];
    title = `Lamination ${p.id}`;
    rows.push(['Layer', `${p.layer + 1}`], ['Area', `${fmt(p.area / 100)} cm²`], ['Bounding box', `${fmt(p.nest.w)} × ${fmt(p.nest.h)} mm`], ['Bearing overlap', `${fmt(p.contact * 100)}%`], ['Dowel holes', p.dowels.length], ['Holes', p.holes.length], ['Sheet', pl ? `#${pl.sheet + 1}, turned ${fmt(sheetAngle(p, pl), 1)}°` : 'oversize']);
    if (p.floating) rows.push(['Status', 'floating']);
    mark([p.label[0], (p.layer + 0.5) * (current.R.t || current.R.St.t), p.label[1]], Math.max(60, Math.min(p.bbox.w, p.bbox.h) / 2));
  } else if (kind === 'hair') {
    const i = Math.floor(hit.index / (HSEG * 2)), hh = R.Pi.hairs[i], inf = E.data.info[i];
    if (!hh) return;
    title = `Hair H${i + 1}`;
    const az = (Math.atan2(hh.d[2], hh.d[0]) * 180) / Math.PI, el = (Math.asin(clamp(hh.d[1], -1, 1)) * 180) / Math.PI;
    rows.push(['Entry', hh.p.map((v) => fmt(v)).join(', ')], ['Azimuth · elevation', `${fmt(az, 1)}° · ${fmt(el, 1)}°`], ['Visible length', `${fmt(hh.L)} mm`], ['Cut length', `${fmt(inf.cut)} mm`], ['Embedment', `${fmt(E.data.embed)} mm ${inf.embedOK ? 'ok' : 'too shallow'}`], ['Tip droop', `${fmt(inf.droop, 1)} mm`], ['Root stress', `${fmt(inf.sigma, 1)} MPa`], ['Core layer', inf.layer]);
    mark(hh.p, 30);
  } else return;
  box.replaceChildren(h('dl', { class: 'insp' }, h('h4', {}, title), ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, String(v))])));
  cmd(`Picked ${title}`);
}

// ================================================================== chrome: workspace switcher, ribbon
function setProtocol(k) {
  if (state.protocol === k) return;
  state.protocol = k; commit(); buildAllUI(); regenerate(); cmd(`Workspace: ${PROTO[k].title}`);
}
function buildTabs() {
  $('#tabs').replaceChildren(...Object.entries(PROTO).map(([k, p], i) => h('button', { 'aria-pressed': String(state.protocol === k), title: `${p.title}: ${p.sub} (${i + 1})`, onclick: () => setProtocol(k) }, p.title)));
}
function addBlob(type) {
  const B = current.f ? current.f.bounds : { min: [-1000, 0, -1000], max: [1000, 2000, 1000] };
  const c = [Math.round((B.min[0] + B.max[0]) / 2), Math.round(Math.max(600, B.max[1] * 0.6)), Math.round((B.min[2] + B.max[2]) / 2)];
  state.env.blobs.push(type === 'capsule' ? { type, a: [c[0] - 400, c[1], c[2]], b: [c[0] + 400, c[1] + 300, c[2]], r: 240 } : { type, a: c, r: 450 });
  state.preset = 'custom'; commit(); selectBlob(state.env.blobs.length - 1); regenerate();
  cmd(`Added ${blobName(state.env.blobs.length - 1)}`);
}
function duplicateBlob() {
  if (selected < 0) return;
  const b = clone(state.env.blobs[selected]); b.a[0] += 250; if (b.b) b.b[0] += 250;
  state.env.blobs.push(b); state.preset = 'custom'; commit(); selectBlob(state.env.blobs.length - 1); regenerate();
}
function deleteSelected() {
  if (selected < 0 || state.env.blobs.length < 2) return;
  const name = blobName(selected);
  state.env.blobs.splice(selected, 1); state.preset = 'custom'; tc.detach();
  commit(); selectBlob(-1); regenerate(); cmd(`Deleted ${name}`);
}
function reroll() { state.seed = 1 + Math.floor(Math.random() * 99999); commit(); buildRail(); regenerate(); cmd(`New seed ${state.seed}`); }

function buildRibbon() {
  const pr = state.protocol, v = state.view;
  const tool = (ic, label, onclick, o = {}) => h('button', { class: `tool${o.primary ? ' primary' : ''}`, title: o.title || label, 'aria-pressed': o.pressed == null ? null : String(o.pressed), disabled: !!o.disabled, onclick }, icon(ic), label);
  const group = (label, ...tools) => h('div', { class: 'rgroup', role: 'group', 'aria-label': label }, h('div', { class: 'tools' }, ...tools), h('div', { class: 'gl' }, label));
  const toggle = (key, ic, label, fn) => tool(ic, label, () => { v[key] = !v[key]; persist(); fn(); buildRibbon(); }, { pressed: !!v[key], title: `Show ${label.toLowerCase()}` });
  const presetSel = h('select', { id: 'preset', 'aria-label': 'Envelope preset' }, ...Object.entries(PRESETS).map(([k, p]) => h('option', { value: k, selected: state.preset === k }, p.label)), h('option', { value: 'custom', selected: state.preset === 'custom', disabled: true }, 'Custom'));
  presetSel.addEventListener('change', () => { state.preset = presetSel.value; state.env.blobs = clone(PRESETS[presetSel.value].blobs); selected = -1; tc.detach(); commit(); drawHandles(); buildRail(); regenerate(); setTimeout(() => fitView(), 60); cmd(`Preset ${PRESETS[presetSel.value].label}`); });
  const colSel = h('select', { 'aria-label': 'Colour by' }, ...Object.entries(PROTO[pr].colors).map(([k, lab]) => h('option', { value: k, selected: v.color[pr] === k }, lab)));
  colSel.addEventListener('change', () => { v.color[pr] = colSel.value; persist(); drawResult(); cmd(`Display: ${PROTO[pr].colors[colSel.value]}`); });
  $('#ribbon').replaceChildren(
    group('Envelope',
      tool('sphere', 'Sphere', () => addBlob('sphere'), { title: 'Add a sphere primitive' }),
      tool('limb', 'Limb', () => addBlob('capsule'), { title: 'Add a limb (capsule) primitive' }),
      tool('duplicate', 'Duplicate', duplicateBlob, { disabled: selected < 0 }),
      tool('trash', 'Delete', deleteSelected, { disabled: selected < 0 || state.env.blobs.length < 2, title: 'Delete selected primitive (Del)' }),
      h('label', { class: 'rsel' }, 'Preset', presetSel)),
    group('Protocol',
      tool('dice', 'Reroll', reroll, { title: 'New random seed' }),
      tool('regen', 'Rebuild', () => regenerate(), { title: 'Regenerate and re-check' })),
    group('View',
      tool('fit', 'Fit', () => fitView('iso'), { title: 'Zoom to fit (F)' }),
      tool('top', 'Top', () => fitView('top')),
      tool('front', 'Front', () => fitView('front')),
      tool('right', 'Right', () => fitView('right'))),
    group('Display',
      toggle('ghost', 'ghost', 'Envelope', () => { ghostGroup.visible = v.ghost; }),
      toggle('handles', 'handles', 'Handles', () => { handleGroup.visible = v.handles; if (!v.handles) tc.detach(); }),
      toggle('figure', 'figure', 'Figure', () => { figureGroup.visible = v.figure; }),
      pr === 'secretion' ? toggle('thick', 'thick', 'Thicken', () => drawResult()) : null,
      h('label', { class: 'rsel' }, 'Colour by', colSel)),
    group('Output',
      tool('package', 'Package', exportPackage, { primary: true, title: 'Download the full fabrication package (.zip)' }),
      tool('mesh', 'STL', async () => saveFile('model.stl', FAB.stlBinary(modelTris())), { title: '3D model, 1:1 in mm' }),
      tool('doc', 'Dossier', () => saveFile('dossier.md', dossier()), { title: 'Fabrication dossier (Markdown)' })),
  );
}

// ================================================================== left pane: browser (Model | Protocol)
let uid = 0;
function sliderRow(obj, key, label, min, max, step, unit, live = true) {
  const id = `f${uid++}`;
  const range = h('input', { type: 'range', id, min, max, step, value: obj[key] });
  const num = h('input', { type: 'number', class: 'num', id: `${id}n`, min, max, step, value: obj[key], 'aria-label': `${label} value` });
  range.addEventListener('input', () => { obj[key] = +range.value; num.value = range.value; if (live) schedule(320); });
  range.addEventListener('change', () => { commit(); schedule(30); cmd(`${label} = ${obj[key]}${unit ? ` ${unit}` : ''}`); });
  num.addEventListener('change', () => { const v = clamp(+num.value || 0, min, max); obj[key] = v; range.value = v; num.value = v; commit(); schedule(30); cmd(`${label} = ${v}${unit ? ` ${unit}` : ''}`); });
  return h('div', { class: 'row' }, h('label', { for: id, title: label }, label), range, h('span', { class: 'val' }, num, h('span', { class: 'unit' }, unit || '')));
}
function selectRow(obj, key, label, options, onChange) {
  const id = `f${uid++}`;
  const s = h('select', { class: 'sel', id }, ...Object.entries(options).map(([k, v]) => h('option', { value: k, selected: obj[key] === k }, v)));
  s.addEventListener('change', () => { obj[key] = s.value; commit(); if (onChange) onChange(); else schedule(30); cmd(`${label}: ${options[s.value]}`); });
  return h('div', { class: 'row wide' }, h('label', { for: id }, label), s);
}
function toggleRow(obj, key, label) {
  const id = `f${uid++}`;
  const c = h('input', { type: 'checkbox', id, checked: !!obj[key] });
  c.addEventListener('change', () => { obj[key] = c.checked; commit(); schedule(30); cmd(`${label}: ${c.checked ? 'on' : 'off'}`); });
  return h('label', { class: 'toggle', for: id }, c, label);
}
function matNote(cat, m) {
  if (cat === 'rods') return `E ${fmt(m.E / 1000)} GPa · fy ${m.fy} MPa · ρ ${m.rho} · stock ${m.stock} mm · €${m.price}/m`;
  if (cat === 'hairs') return `E ${fmt(m.E / 1000)} GPa · fy ${m.fy} MPa · stock ${m.stock} mm · €${m.price}/m`;
  if (cat === 'sheets') return `${m.w} × ${m.h} × ${m.t} mm · ρ ${m.rho} · €${m.price}/sheet${m.laser ? ' · laser-safe' : ''}`;
  return `Ø${m.D} × ${m.t} wall · stock ${m.stock} mm · €${m.price}/m`;
}
function section(title, open, ...body) {
  return h('details', { class: 'sec', open }, h('summary', {}, title), h('div', { class: 'sec-body' }, ...body));
}

function buildLeftTabs() {
  const t = state.view.leftTab;
  $('#ltabs').replaceChildren(...[['model', 'Model'], ['protocol', `${PROTO[state.protocol].title}`]].map(([k, lab]) => h('button', { class: 'ptab', role: 'tab', 'aria-selected': String(t === k), onclick: () => { state.view.leftTab = k; persist(); buildLeftTabs(); buildRail(); } }, lab)));
}
const openMemo = {};
function buildRail() {
  const rail = $('#rail'), pane = $('#left'), scroll = pane.scrollTop;
  rail.querySelectorAll('details').forEach((d) => { openMemo[d.dataset.k] = d.open; });
  rail.replaceChildren();
  const sec = (k, title, defOpen, ...body) => { const d = section(title, openMemo[k] ?? defOpen, ...body); d.dataset.k = k; return d; };
  const env = state.env;
  if (state.view.leftTab === 'model') {
    const tree = h('div', { class: 'tree' },
      h('div', { class: 'node root' }, icon('ghost'), 'Envelope', h('span', { class: 'r' }, `${env.blobs.length} primitives`)),
      ...env.blobs.map((b, i) => h('button', { class: 'node', 'aria-pressed': String(i === selected), onclick: () => selectBlob(i === selected ? -1 : i) },
        icon(b.type === 'capsule' ? 'limb' : 'sphere'), blobName(i), h('span', { class: 'r' }, `r ${b.r}`))));
    const parts = [tree];
    if (selected >= 0 && env.blobs[selected]) {
      const b = env.blobs[selected];
      const xyz = (end, lab) => {
        const ins = [0, 1, 2].map((k) => { const i = h('input', { type: 'number', step: 10, value: b[end][k], 'aria-label': `${lab} ${'xyz'[k]}` }); i.addEventListener('change', () => { b[end][k] = Math.round(+i.value || 0); state.preset = 'custom'; commit(); drawHandles(); schedule(30); }); return i; });
        return h('div', { class: 'xyz' }, h('label', {}, lab), ...ins);
      };
      const typeSel = selectRow(b, 'type', 'Type', { sphere: 'Sphere', capsule: 'Limb (capsule)' }, () => { if (b.type === 'capsule' && !b.b) b.b = [b.a[0] + 500, b.a[1] + 300, b.a[2]]; state.preset = 'custom'; commit(); drawHandles(); buildRail(); regenerate(); });
      const rr = sliderRow(b, 'r', 'Radius', 60, 1800, 10, 'mm', false);
      rr.querySelector('input[type=range]').addEventListener('input', () => { ghostDirty = true; drawHandleDecor(); });
      parts.push(h('div', { class: 'editor' }, h('p', { class: 'hint' }, `${blobName(selected)} · drag the gizmo in the viewport or type coordinates in mm.`), typeSel, rr, xyz('a', b.type === 'capsule' ? 'End A' : 'Centre'), b.type === 'capsule' ? xyz('b', 'End B') : null));
    }
    rail.append(sec('env', 'Envelope primitives', true, ...parts));
    const field = ENV_SCHEMA.map(([k, lab, mn, mx, st, u]) => sliderRow(env, k, lab, mn, mx, st, u));
    const seedIn = h('input', { type: 'number', class: 'num', id: 'seed', value: state.seed, min: 1, max: 99999, step: 1 });
    seedIn.addEventListener('change', () => { state.seed = clamp(Math.round(+seedIn.value || 1), 1, 99999); commit(); regenerate(); });
    field.push(h('div', { class: 'row' }, h('label', { for: 'seed' }, 'Seed'), h('span', {}), h('span', { class: 'val' }, seedIn)));
    rail.append(sec('field', 'Field · humours & tunnels', true, ...field));
    rail.append(sec('keys', 'Shortcuts', false, h('p', { class: 'hint' }, h('span', { class: 'kbd' }, '⌘Z'), ' undo  ', h('span', { class: 'kbd' }, '⇧⌘Z'), ' redo  ', h('span', { class: 'kbd' }, 'F'), ' fit  ', h('span', { class: 'kbd' }, 'Del'), ' delete  ', h('span', { class: 'kbd' }, 'Esc'), ' deselect  ', h('span', { class: 'kbd' }, '1–4'), ' workspace')));
  } else {
    const pr = state.protocol, P = state[pr];
    rail.append(h('div', { class: 'sec-body', style: 'padding-top:10px' }, h('p', { class: 'desc' }, PROTO[pr].desc)));
    SCHEMA[pr].forEach(([gname, rows], gi) => {
      const items = rows.map((row) => {
        const [k, lab, a, b, c, u] = row;
        if (a === 'select') return selectRow(P, k, lab, b);
        if (a === 'toggle') return toggleRow(P, k, lab);
        if (a === 'mat') {
          const r = selectRow(P, k, lab, opt(MATERIALS[b]), () => { buildRail(); schedule(30); });
          r.append(h('div', { class: 'matnote' }, matNote(b, MATERIALS[b][P[k]])));
          return r;
        }
        return sliderRow(P, k, lab, a, b, c, u);
      });
      rail.append(sec(`${pr}-${gi}`, gname, true, ...items));
    });
  }
  pane.scrollTop = scroll;
}

function fitView(kind = 'iso') {
  const f = current.f || buildEnvelope(state.env, state.seed);
  const B = f.bounds;
  const c = new THREE.Vector3((B.min[0] + B.max[0]) / 2, Math.max(0, B.max[1]) * 0.42, (B.min[2] + B.max[2]) / 2);
  const size = Math.max(B.max[0] - B.min[0], B.max[1], B.max[2] - B.min[2]);
  const vf = Math.tan((camera.fov * Math.PI) / 360), hf = vf * Math.max(0.3, camera.aspect);
  const d = (size / (2 * Math.min(vf, hf))) * 1.5;
  const dirs = { iso: [0.62, 0.42, 0.66], front: [0, 0.06, 1], back: [0, 0.06, -1], right: [1, 0.06, 0], left: [-1, 0.06, 0], top: [0.0005, 1, 0.001] };
  const v = new THREE.Vector3(...(dirs[kind] || dirs.iso)).normalize().multiplyScalar(d);
  camera.position.copy(c).add(v); controls.target.copy(c); controls.update();
}

// ================================================================== right pane: verdict + Checks | BOM | Export
function renderVerdict() {
  const E = current.E;
  const fails = E.checks.filter((c) => c.status === 'fail').length, warns = E.checks.filter((c) => c.status === 'warn').length;
  const cls = fails ? 'fail' : warns ? 'warn' : 'pass';
  $('#verdict').replaceChildren(
    h('div', { class: 'vhead' }, h('span', { class: `vpill ${cls}` }, fails ? 'Not buildable' : warns ? 'Buildable · review' : 'Buildable'),
      h('span', { class: 'vsub' }, fails ? `${fails} blocking issue${fails > 1 ? 's' : ''}${warns ? `, ${warns} warning${warns > 1 ? 's' : ''}` : ''}` : warns ? `${warns} item${warns > 1 ? 's' : ''} to review` : 'All fabrication checks pass')),
    h('div', { class: 'figs' }, ...E.figures.map(([k, v]) => h('div', { class: 'fig' }, h('b', {}, v), h('span', {}, k)))));
}
function renderRightPanel() {
  const t = state.view.rightTab, E = current.E;
  if (!E) return;
  const fails = E.checks.filter((c) => c.status === 'fail').length, warns = E.checks.filter((c) => c.status === 'warn').length;
  $('#rtabs').replaceChildren(...[['checks', `Checks${fails + warns ? ` (${fails + warns})` : ''}`], ['bom', 'Materials'], ['export', 'Export']].map(([k, lab]) => h('button', { class: 'ptab', role: 'tab', 'aria-selected': String(t === k), onclick: () => { state.view.rightTab = k; persist(); renderRightPanel(); } }, lab)));
  const panel = $('#rpanel');
  if (t === 'checks') {
    const icn = { pass: '✓', warn: '!', fail: '✕', info: 'i' }, order = { fail: 0, warn: 1, pass: 2, info: 3 };
    panel.replaceChildren(h('ul', { class: 'checks', style: 'padding-top:6px' }, ...E.checks.slice().sort((a, b) => order[a.status] - order[b.status]).map((c) => h('li', { class: `ck ${c.status}` },
      h('span', { class: 'ic', 'aria-label': c.status }, icn[c.status]), h('span', { class: 'lb' }, c.label), h('span', { class: 'vl' }, c.value), c.detail ? h('span', { class: 'dt' }, c.detail) : null))));
  } else if (t === 'bom') {
    panel.replaceChildren(h('div', { class: 'sec-body', style: 'padding-top:6px' }, h('table', { class: 'bom' },
      ...E.bom.map((b) => h('tr', {}, h('td', {}, b.item, h('span', { class: 'n' }, h('span', { class: 'q' }, b.qty), ` · ${b.note}`)), h('td', {}, `€${fmt(b.cost)}`))),
      h('tr', { class: 'total' }, h('td', {}, 'Estimated total'), h('td', {}, `€${fmt(E.cost)}`))),
      h('p', { class: 'hint' }, 'Prices are rough budget figures; get quotes before ordering.')));
  } else {
    const list = h('div', { class: 'exports' }, h('button', { class: 'xbtn primary', onclick: exportPackage }, icon('package'), 'Fabrication package', h('small', {}, `${baseName()}.zip`)));
    for (const [lab, file, fn, ic] of exportList()) list.append(h('button', { class: 'xbtn', onclick: async () => { try { const data = await fn(); await saveFile(file, data); } catch (e) { console.error(e); toast(`Export failed: ${e.message}`); } } }, icon(ic), lab, h('small', {}, file)));
    panel.replaceChildren(h('div', { class: 'sec-body', style: 'padding-top:8px' }, list, h('p', { class: 'hint' }, 'The package bundles every file below with the project file. Sheets: red = cut, blue = engrave, arrow = model +X.')));
  }
}

// ================================================================== exports
const baseName = () => `protocole-${state.protocol}-s${state.seed}`;
function exportList() {
  const pr = state.protocol, L = [];
  if (pr === 'secretion') {
    L.push(['Rod cut list', 'members.csv', () => membersCSV(), 'file'], ['Hub table', 'nodes.csv', () => nodesCSV(), 'file']);
    if (state.secretion.joint === 'printed') L.push(['Socket hubs (printable STL)', 'hubs.zip', async () => zipOf(connectorFiles()), 'hub']);
  } else if (pr === 'tubes') L.push(['Tube cut list', 'tubes.csv', () => tubesCSV(), 'file'], ['Section map', 'section_map.svg', () => FAB.tubeSectionSVG(current.R), 'sheet']);
  else if (pr === 'strata') L.push(['Cutting sheets (SVG)', 'sheets.zip', async () => zipOf(sheetFiles(current.E, state.strata, state.strata.sheet)), 'sheet'], ['Stacking guide', 'stacking.svg', () => FAB.strataAssemblySVG(current.R, 'Strata'), 'sheet'], ['Piece list', 'pieces.csv', () => piecesCSV(current.E), 'file']);
  else L.push(['Drill map + hair cut list', 'hairs.csv', () => hairsCSV(), 'file'], ['Core cutting sheets (SVG)', 'core_sheets.zip', async () => zipOf(sheetFiles({ data: current.E.data.core }, state.pilosity, state.pilosity.sheet)), 'sheet'], ['Core stacking guide', 'core_stacking.svg', () => FAB.strataAssemblySVG(current.R.St, 'Pilosity core'), 'sheet']);
  L.push(['3D model (1:1, mm)', 'model.stl', () => FAB.stlBinary(modelTris()), 'mesh'], ['Fabrication dossier', 'dossier.md', () => dossier(), 'doc'], ['Project file', `${baseName()}.json`, () => JSON.stringify(state, null, 2), 'save']);
  return L;
}
async function zipOf(files) {
  if (!window.JSZip) throw new Error('zip library did not load');
  const z = new window.JSZip();
  for (const f of files) z.file(f.name, f.data);
  return z.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
async function exportPackage() {
  if (!window.JSZip) { toast('Zip library unavailable; use the individual exports'); return; }
  setBusy(true, 'Packing files…');
  try {
    const z = new window.JSZip(), root = z.folder(baseName()), pr = state.protocol;
    root.file('dossier.md', dossier());
    root.file('project.json', JSON.stringify(state, null, 2));
    root.file('model.stl', FAB.stlBinary(modelTris()));
    if (pr === 'secretion') {
      root.file('members.csv', membersCSV()); root.file('nodes.csv', nodesCSV()); root.file('rod_cutting_plan.csv', barsCSV(current.E.data.stock));
      if (state.secretion.joint === 'printed') { const d = root.folder('hubs'); for (const f of connectorFiles()) d.file(f.name, f.data); }
    } else if (pr === 'tubes') {
      root.file('tubes.csv', tubesCSV()); root.file('tube_cutting_plan.csv', barsCSV(current.E.data.stock)); root.file('section_map.svg', FAB.tubeSectionSVG(current.R));
    } else if (pr === 'strata') {
      const d = root.folder('sheets'); for (const f of sheetFiles(current.E, state.strata, state.strata.sheet)) d.file(f.name, f.data);
      root.file('stacking.svg', FAB.strataAssemblySVG(current.R, 'Strata')); root.file('pieces.csv', piecesCSV(current.E));
    } else {
      root.file('hairs.csv', hairsCSV());
      const d = root.folder('core_sheets'); for (const f of sheetFiles({ data: current.E.data.core }, state.pilosity, state.pilosity.sheet)) d.file(f.name, f.data);
      root.file('core_stacking.svg', FAB.strataAssemblySVG(current.R.St, 'Pilosity core')); root.file('core_pieces.csv', piecesCSV({ data: current.E.data.core }));
    }
    const blob = await z.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    setBusy(false);
    await saveFile(`${baseName()}.zip`, blob);
  } catch (e) { console.error(e); setBusy(false); toast(`Packaging failed: ${e.message}`); }
}

function membersCSV() {
  const { mem } = current.E.data;
  return FAB.csv([['member', 'node_a', 'node_b', 'centre_to_centre_mm', 'cut_length_mm', 'length_class_mm', 'axial_kN', 'end_moment_Nm', 'utilisation_pct'],
    ...mem.map((m, i) => [`M${i + 1}`, `N${m.a + 1}`, `N${m.b + 1}`, m.L, m.cut, m.cls, m.N / 1000, m.M / 1000, m.util * 100])]);
}
function nodesCSV() {
  const R = current.R, { nodeInfo, mem } = current.E.data;
  const sockets = R.nodes.map(() => []);
  mem.forEach((m, i) => { sockets[m.a].push(`M${i + 1}>N${m.b + 1}`); sockets[m.b].push(`M${i + 1}>N${m.a + 1}`); });
  const order = R.nodes.map((_, i) => i).sort((a, b) => R.nodes[a].p[1] - R.nodes[b].p[1]);
  return FAB.csv([['node', 'x_mm', 'y_mm', 'z_mm', 'ground_anchor', 'sockets', 'min_angle_deg', 'hub_diameter_mm', 'sockets_to'],
    ...order.map((i) => [`N${i + 1}`, R.nodes[i].p[0], R.nodes[i].p[1], R.nodes[i].p[2], R.nodes[i].support ? 'yes' : 'no', nodeInfo[i].val, nodeInfo[i].minAng, nodeInfo[i].hubR * 2, sockets[i].join(' ')])]);
}
function barsCSV(stock) {
  return FAB.csv([['bar', 'pieces', 'used_mm', 'cuts'], ...stock.bars.map((b, i) => [i + 1, b.items.length, b.used, b.items.map((it) => `${it.id}:${Math.round(it.len)}`).join(' ')])]);
}
function connectorFiles() {
  const R = current.R, { nodeInfo, ri, ro, Ls } = current.E.data;
  const dirs = R.nodes.map(() => []);
  for (const [a, b] of R.edges) {
    const d = [0, 1, 2].map((k) => R.nodes[b].p[k] - R.nodes[a].p[k]), l = Math.hypot(...d);
    dirs[a].push(d.map((v) => v / l)); dirs[b].push(d.map((v) => -v / l));
  }
  return R.nodes.map((n, i) => ({ name: `N${String(i + 1).padStart(4, '0')}${n.support ? '_anchor' : ''}.stl`, data: FAB.stlBinary(FAB.connectorTris(n, nodeInfo[i], dirs[i], ri, ro, Ls)) }));
}
function tubesCSV() {
  const T = current.R, pos3 = current.E.data.pos3;
  const rows = T.tubes.slice().sort((a, b) => a.row - b.row || a.col - b.col || a.a0 - b.a0);
  return FAB.csv([['tube', 'row', 'column', 'axis', 'start_x_mm', 'start_y_mm', 'start_z_mm', 'length_mm', 'status', 'bearing_mm'],
    ...rows.map((t) => { const s = pos3(t, t.a0); return [t.id, t.row, t.col, T.axis, s[0], s[1], s[2], t.L, t.status, t.bearing ?? '']; })]);
}
function sheetFiles(E, P, sheetKey) { return FAB.strataSheetsSVG(E, P, MATERIALS.sheets[sheetKey].name).map((s) => ({ name: s.name, data: s.svg })); }
function sheetAngle(p, pl) { const a = ((-p.nest.ang * 180) / Math.PI + (pl.rot ? 90 : 0)) % 360; return a < 0 ? a + 360 : a; }
function piecesCSV(E) {
  const { pieces, nest } = E.data;
  return FAB.csv([['piece', 'layer', 'base_y_mm', 'area_cm2', 'bbox_w_mm', 'bbox_d_mm', 'bearing_pct', 'dowels', 'sheet', 'sheet_x_mm', 'sheet_y_mm', 'rotation_deg'],
    ...pieces.map((p, i) => { const pl = nest.place[i]; return [p.id, p.layer + 1, p.layer * (current.R.t || current.R.St.t), p.area / 100, p.bbox.w, p.bbox.h, p.contact * 100, p.dowels.length, pl ? pl.sheet + 1 : 'oversize', pl ? pl.x : '', pl ? pl.y : '', pl ? sheetAngle(p, pl) : '']; })]);
}
function hairsCSV() {
  const { Pi } = current.R, { info, embed } = current.E.data;
  return FAB.csv([['hair', 'entry_x_mm', 'entry_y_mm', 'entry_z_mm', 'dir_x', 'dir_y', 'dir_z', 'azimuth_deg', 'elevation_deg', 'visible_mm', 'embed_mm', 'cut_mm', 'core_layer', 'tip_droop_mm', 'embed_ok'],
    ...Pi.hairs.map((hh, i) => [`H${i + 1}`, hh.p[0], hh.p[1], hh.p[2], hh.d[0].toFixed(4), hh.d[1].toFixed(4), hh.d[2].toFixed(4), (Math.atan2(hh.d[2], hh.d[0]) * 180) / Math.PI, (Math.asin(clamp(hh.d[1], -1, 1)) * 180) / Math.PI, hh.L, embed, info[i].cut, info[i].layer, info[i].droop, info[i].embedOK ? 'yes' : 'no'])]);
}

function meshTris(obj, out) {
  obj.updateMatrixWorld(true);
  const v = new THREE.Vector3(), mi = new THREE.Matrix4(), mw = new THREE.Matrix4();
  const g = obj.geometry, pos = g.attributes.position, idx = g.index, n = idx ? idx.count : pos.count;
  const emit = (M) => { for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(M); out.push(v.x, v.y, v.z); } };
  if (obj.isInstancedMesh) for (let j = 0; j < obj.count; j++) { obj.getMatrixAt(j, mi); mw.multiplyMatrices(obj.matrixWorld, mi); emit(mw); }
  else emit(obj.matrixWorld);
}
function modelTris() {
  const out = [], pr = state.protocol, R = current.R;
  if (pr === 'secretion') {
    const rod = MATERIALS.rods[state.secretion.rod], { nodeInfo } = current.E.data;
    for (const [a, b] of R.edges) FAB.rodTris(out, R.nodes[a].p, R.nodes[b].p, rod.D / 2, 8);
    R.nodes.forEach((n, i) => FAB.sphereAt(out, n.p, Math.max(nodeInfo[i].hubR, rod.D)));
  } else if (pr === 'tubes') {
    const pos3 = current.E.data.pos3, tube = MATERIALS.tubes[state.tubes.tube];
    const u = R.axis === 'x' ? [1, 0, 0] : R.axis === 'z' ? [0, 0, 1] : [0, 1, 0];
    for (const t of R.tubes) FAB.sleeveTris(out, u, tube.D / 2 - tube.t, tube.D / 2, 0, t.L, 16, pos3(t, t.a0));
  } else {
    const mesh = resultGroup.children.find((c) => c.userData.kind === 'piece');
    if (mesh) meshTris(mesh, out);
    if (pr === 'pilosity') { const hair = MATERIALS.hairs[state.pilosity.hair]; for (const hh of R.Pi.hairs) FAB.rodTris(out, hh.p, hh.p.map((v, k) => v + hh.d[k] * hh.L), hair.D / 2, 6); }
  }
  return out;
}

function dossier() {
  const pr = state.protocol, P = state[pr];
  const mats = [];
  let assembly = '';
  if (pr === 'secretion') {
    const rod = MATERIALS.rods[P.rod];
    mats.push(`${rod.name}, stock ${rod.stock} mm`, P.joint === 'printed' ? `PETG socket hubs, sockets Ø${(rod.D + 0.5).toFixed(1)} × ${current.E.data.Ls.toFixed(0)} mm deep, ${PRINTERS[P.printer].name}` : 'Welded steel nodes');
    assembly = [
      P.joint === 'printed' ? '1. Print every hub in hubs/ (file name = node ID). PETG, 4 perimeters, 40–50% gyroid. Write the ID on each hub.' : '1. Build a node jig from nodes.csv coordinates.',
      '2. Cut rods to members.csv cut lengths (rod_cutting_plan.csv nests them into stock bars). Deburr, label with member ID.',
      '3. Set out the ground anchors (nodes.csv rows with ground_anchor = yes) on a level slab; fix base plates.',
      '4. Assemble bottom-up: nodes.csv is sorted by height. The sockets_to column lists, for every hub, which member goes to which neighbouring node.',
      P.joint === 'printed' ? '5. Bond each rod into both sockets with structural epoxy; prop until cured (24 h).' : '5. Tack-weld, check geometry against the model, then finish welds.',
      `6. Proof-load: hang ${P.testKg} kg at the crown node N${current.E.data.crown + 1} before public use.`,
    ].join('\n');
  } else if (pr === 'tubes') {
    const tube = MATERIALS.tubes[P.tube];
    mats.push(`${tube.name}, stock ${tube.stock} mm`);
    assembly = [
      '1. Cut every tube square to tubes.csv length (tube_cutting_plan.csv nests them into stock). Glass: diamond wheel, then fire-polish or arris the ends.',
      `2. Snap a datum line on the floor along the ${P.axis.toUpperCase()} axis through the model origin; start positions in tubes.csv are absolute coordinates in mm.`,
      '3. Lay row 0 on a level, padded base. Build row by row; each tube sits in the cradle of the two tubes below.',
      '4. Bond every tube with status "glued" (and every standing tube) with clear silicone or UV adhesive.',
    ].join('\n');
  } else {
    const sheet = MATERIALS.sheets[P.sheet];
    mats.push(`${sheet.name}, sheet ${sheet.w} × ${sheet.h} mm`, `Cutter: ${CUTTERS[P.cutter].name}`, `Beech dowels Ø${P.dowelD}`);
    if (pr === 'pilosity') { const hair = MATERIALS.hairs[P.hair]; mats.push(`${hair.name}, stock ${hair.stock} mm`); }
    assembly = [
      `1. Cut the ${pr === 'pilosity' ? 'core_sheets' : 'sheets'}/*.svg files. Red = through cut, blue = engrave the piece ID and the +X arrow, grey = sheet edge (do not cut). Units are mm at 1:1.`,
      '2. Sort pieces by layer (the first number of the ID). The stacking SVG shows each layer in plan; turn each piece so its arrow points to +X.',
      '3. Lay layer 1 on a level plinth. For each next layer: dowels into the holes below, dry-fit, then glue and press. Joints are staggered so every butt joint is bridged by the layer above.',
      '4. Fair the stepped edges with a flap disc or leave them as contour lines.',
      pr === 'pilosity' ? `5. Drill every hair socket from hairs.csv: entry point, azimuth and elevation, Ø${(MATERIALS.hairs[P.hair].D + 0.5).toFixed(1)} mm, ${current.E.data.embed.toFixed(0)} mm deep. A printed angle guide speeds this up. Cut hairs to cut_mm and set them in epoxy.` : '',
    ].filter(Boolean).join('\n');
  }
  return FAB.reportMD({ name: `Protocole · ${PROTO[pr].title}`, protocol: PROTO[pr].title, E: current.E, state, materialLines: mats, assembly });
}

// ================================================================== title-bar actions, keys, boot
for (const [id, ic] of [['undo', 'undo'], ['redo', 'redo'], ['open', 'open'], ['save', 'save']]) $(`#${id}`).append(icon(ic));
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#save').addEventListener('click', () => saveFile(`${baseName()}.json`, JSON.stringify(state, null, 2)));
$('#open').addEventListener('click', () => $('#file').click());
$('#file').addEventListener('change', (e) => {
  const file = e.target.files[0]; if (!file) return;
  const rd = new FileReader();
  rd.onload = () => {
    try { const s = JSON.parse(rd.result); if (!validState(s)) throw new Error('not a Protocole project'); undoStack.push(JSON.stringify(state)); restore(JSON.stringify(s)); syncUndo(); setTimeout(() => fitView(), 60); toast(`Opened ${file.name}`); cmd(`Opened ${file.name}`); }
    catch (err) { toast(`Could not open ${file.name}: ${err.message}`); }
  };
  rd.readAsText(file); e.target.value = '';
});
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea')) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { if (selected >= 0) { e.preventDefault(); deleteSelected(); } }
  else if (e.key === 'Escape') { selectBlob(-1); clearMarker(); }
  else if (e.key === 'f' || e.key === 'F') fitView();
  else if (['1', '2', '3', '4'].includes(e.key)) setProtocol(Object.keys(PROTO)[+e.key - 1]);
});

function buildAllUI() { buildTabs(); buildRibbon(); buildLeftTabs(); buildRail(); drawHandles(); syncDoc(); }
buildAllUI();
syncUndo();
regenerate();
setTimeout(() => fitView(), 60);
