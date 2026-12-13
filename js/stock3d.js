// Rolling-stock models for the 3D views: models/stock/<id>.glb (close-up, LOD0) and <id>-lod1.glb
// (many trains, LOD1), built in Blender by tools/stock/. Nothing is fetched until a model is asked for.
//
//   const m = await loadStockModel('2009', { lod: 1 });
//   new THREE.InstancedMesh(m.cab.geometry, m.cab.material, n)        // and m.middle the same way
//   for (const c of trainLayout(m, 8)) …                               // where each car goes
//   releaseStockModel(m)                                                // when done (ref-counted)
//
// Geometry is in metres: +X forward (a cab car's cab end), +Y up, origin at rail-top level under the car's
// centre. Positions are plain Float32 (quantisation undone), colours are per vertex (RGB).
// LOD0: material is an array [paint, metal, glass, glow] matching the geometry's groups.
// LOD1: one material; lit windows and lamps carry a 'glow' attribute of 1. Materials are shared by every
// model and never need disposing; geometries belong to the cache, so call releaseStockModel, not dispose().
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadStock, stockFor } from './stock.js';

const BASE = new URL('../models/stock/', import.meta.url);

// data/stock.json train types -> model ids (nearest relative when a type has no model of its own)
const TYPE_MODEL = {
  '1972': '1972', '1973': '1973', '1992': '1992', '1995': '1995', '1996': '1996', '2009': '2009',
  S7: 'S7', S8: 'S8', '345': '345', '378': '378', '710/1': '710', '710/2': '710', '710/3': '710',
  B07: 'B07', B90: 'B07', B23: 'B07', '717': '378', '2024': '1973',
};
// when a model isn't built (yet), try these instead, in order
const FALLBACK = {
  '1992': ['1995', '2009'], '1973': ['1995', '1938'], '1972': ['1938', '1995'], '1995': ['1996', '2009'],
  '1996': ['1995', '2009'], '2009': ['1995', '1996'], S8: ['S7'], S7: ['S8', '2009'], '345': ['378', '710', 'S7'],
  '378': ['710', '345', 'S7'], '710': ['378', '345', 'S7'], B07: ['S7'], '1938': ['1995', '2009'],
  met1863: ['1938'], csl1890: ['1938'], A60: ['S8', 'S7'], C69: ['S7'], D78: ['S7'], OP: ['1938', 'S7'],
};
// before today's fleets: what ran on each line, roughly ([until year, model]); later fleets come from stock.json
// Sub-surface years are English Wikipedia's (checked 2026-11-18; the figures are in tools/stock/period.py). Fleets were
// phased in and out over months, so each switch is at the year the article gives for the new stock's first service:
//   A60  12 June 1961 ("London Underground A60 and A62 Stock"); East London line 1977 to 22 December 2007
//   C69  28 September 1970, Circle and Hammersmith & City ("C69 and C77 Stock")
//   D78  28 January 1980, District ("D78 Stock"); East London line April 1985 to May 1987 (whole years used here)
//   OP   O and P Stock ("London Underground O and P Stock"): H&C from 1937, Circle from 1947, District (as CO/CP) to
//        1981. It also stands in, approximately, for what came before it on these lines (1906-36: the District's and
//        Metropolitan's earlier electric stock and the Met's locomotive-hauled trains; the Met main line's T Stock
//        to 1960), for the District's R Stock (1949-83) and for the East London line's Q Stock (to the 1970s).
//   1938 East London line "during the 1970s" ("London Underground 1938 Stock"; no years given: 1970-76 here,
//        until the A60s came in 1977)
// The last entry is today's fleet, used only until data/stock.json has loaded.
// Services whose stock differed from the rest of their line's: a train of that line calling at `calls`, in those years.
// District, Wimbledon–Edgware Road (the D78 was too long for that branch, "District line"): C77 Stock, first in
// service December 1977, replacing CO/CP there, until the S7 took over (last C Stock 3 June 2014) ("C69 and C77
// Stock"; whole years here: 1978 to 2013). Every District train to Edgware Road was one of these.
const SERVICE_STOCK = [{ line: 'district', calls: 'Edgware Road', from: 1978, to: 2013, model: 'C69' }];
const ERAS = {
  metropolitan: [[1905, 'met1863'], [1960, 'OP'], [2009, 'A60'], [9999, 'S8']],
  district: [[1905, 'met1863'], [1979, 'OP'], [2012, 'D78'], [9999, 'S7']],
  circle: [[1905, 'met1863'], [1969, 'OP'], [2012, 'C69'], [9999, 'S7']],
  hammersmith: [[1905, 'met1863'], [1969, 'OP'], [2011, 'C69'], [9999, 'S7']],
  eastlondon: [[1913, 'met1863'], [1969, 'OP'], [1976, '1938'], [1984, 'A60'], [1987, 'D78'], [2007, 'A60'], [9999, '378']],
  csl: [[1923, 'csl1890'], [9999, '1938']],
  ccehr: [[9999, '1938']], gncr: [[2018, '1938']],
  northern: [[1923, 'csl1890'], [1977, '1938'], [1997, '1972']],
  bakerloo: [[1976, '1938']], piccadilly: [[1974, '1938']], central: [[1992, '1938']],
  waterloo: [[1992, '1938']], victoria: [[2008, '1972']], jubilee: [[1996, '1972']],
  dlr: [[9999, 'B07']], elizabeth: [[9999, '345']], tflrail: [[9999, '345']],
  overground: [[9999, '378']], mildmay: [[9999, '378']], windrush: [[9999, '378']], lioness: [[9999, '710']],
  liberty: [[9999, '710']], weaver: [[9999, '710']], suffragette: [[9999, '710']],
};

let indexP = null;
let index = null;
/** models/stock/index.json (fetched once): { stocks: { id: { name, years, lines, cars, length, nodes, lod0, lod1, … } } } */
export function stockIndex() {
  if (!indexP) {
    indexP = fetch(new URL('index.json', BASE)).then((r) => (r.ok ? r.json() : null))
      .then((d) => { index = d && d.stocks ? d : null; if (!index) indexP = null; return index; })
      .catch(() => { indexP = null; return null; });
  }
  return indexP;
}

const has = (id) => !index || !!index.stocks[id];
function resolve(id) {
  if (!index) return id;
  if (index.stocks[id]) return index.stocks[id].model || id;
  for (const f of FALLBACK[id] || []) if (index.stocks[f]) return index.stocks[f].model || f;
  return Object.keys(index.stocks)[0] || null;
}

/** The model to draw for a line in a year ('2009', 'S7', '1938', 'met1863' …), or null for an unknown line.
 *  Uses data/stock.json for today's fleets once loadStock() has run; falls back to related models.
 *  `calls` (optional): the names of the stations the train calls at, for services with stock of their own. */
export function modelIdFor(lineId, year = 2026, { calls } = {}) {
  const y = Number(year) || 2026;
  const own = calls && SERVICE_STOCK.find((x) => x.line === lineId && y >= x.from && y <= x.to && calls.includes(x.calls));
  let id = own ? own.model : null;
  const s = id ? null : stockFor(lineId, y);
  if (s && s.fleets.length) id = TYPE_MODEL[s.fleets[0].type] || null;
  if (!id) {
    const eras = ERAS[lineId];
    if (!eras) return null;
    id = (eras.find(([until]) => y <= until) || eras[eras.length - 1])[1];
  }
  if (index && !has(id)) id = resolve(id);
  return id;
}

// Lines that had their own stock within the years of the model drawn for them: 1940 and earlier stock on the Waterloo &
// City, Standard and then 1959/62 Stock on the Central, 1967 Stock on the Victoria (the 1972 Stock's near twin).
const OTHER_STOCK = { 1938: ['central', 'waterloo'], 1972: ['victoria'] };
/** True where the model drawn for a line in a year isn't what ran there: shown outside its real years (the 1938 Stock
 *  for the 1906 tubes, the 345 for TfL Rail), or on a line that had other stock. Needs stockIndex() loaded. */
export function standsIn(id, lineId, year) {
  const s = index?.stocks[id];
  if (!s) return false;
  const [from, to] = s.years;
  return year < from || (to != null && year > to) || !!OTHER_STOCK[id]?.includes(lineId);
}

let loader = null;
function gltfLoader() {
  if (!loader) { loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder); }
  return loader;
}

// ------------------------------------------------------------------------------------ materials
let mats0 = null, mat1 = null;
const glowUniform = { value: 1.0 };
/** Shared materials: [paint, metal, glass, glow] for LOD0. Glow shows the vertex colour as light behind glass. */
export function stockMaterials() {
  if (!mats0) {
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.05, name: 'stock-paint' });
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.85, name: 'stock-metal' });
    const glass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.1, name: 'stock-glass' });
    const glow = new THREE.MeshStandardMaterial({ color: 0x000000, vertexColors: true, roughness: 0.1, metalness: 0, name: 'stock-glow' });
    glow.onBeforeCompile = (sh) => {
      sh.uniforms.glowStrength = glowUniform;
      sh.fragmentShader = 'uniform float glowStrength;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vColor.rgb * glowStrength;');
    };
    glow.customProgramCacheKey = () => 'stock-glow';
    mats0 = [paint, metal, glass, glow];
  }
  return mats0;
}
/** The one LOD1 material: vertex colours, plus light where the 'glow' attribute is 1. */
export function stockLod1Material() {
  if (!mat1) {
    mat1 = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05, name: 'stock-lod1' });
    mat1.onBeforeCompile = (sh) => {
      sh.uniforms.glowStrength = glowUniform;
      sh.vertexShader = 'attribute float glow;\nvarying float vGlow;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n\tvGlow = glow;');
      sh.fragmentShader = 'uniform float glowStrength;\nvarying float vGlow;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vColor.rgb * vGlow * glowStrength;');
    };
    mat1.customProgramCacheKey = () => 'stock-lod1';
  }
  return mat1;
}
/** How bright lit windows and lamps are (1 = as built; raise it for night scenes). */
export function setStockGlow(v) { glowUniform.value = v; }

// ------------------------------------------------------------------------------------- geometry
// what getComponent divides a normalized value by (negative: signed, and then never below -1), as three's denormalize
const NORM = new Map([[Uint8Array, 255], [Uint16Array, 65535], [Uint32Array, 4294967295], [Int8Array, -127], [Int16Array, -32767], [Int32Array, -2147483647]]);
/** The first `size` components of each item as plain floats: the very numbers attr.getComponent gives, straight off the
 *  (possibly interleaved, quantized) array, several times faster than calling it per component. */
function toFloat(attr, size = attr.itemSize) {
  const n = attr.count, out = new Float32Array(n * size), a = attr.array;
  const il = attr.isInterleavedBufferAttribute, st = il ? attr.data.stride : attr.itemSize, off = il ? attr.offset : 0;
  const d = attr.normalized ? NORM.get(a.constructor) || 0 : 0;
  for (let i = 0, o = 0; i < n; i++) {
    for (let k = 0, j = i * st + off; k < size; k++, j++, o++) {
      const v = a[j];
      out[o] = d === 0 ? v : d > 0 ? v / d : Math.max(v / -d, -1);
    }
  }
  return new THREE.BufferAttribute(out, size);
}

/** One car's meshes as a single geometry in car space (groups per material for LOD0). */
function carGeometry(root, name, lod) {
  const node = root.getObjectByName(name);
  if (!node) throw new Error(`stock model has no node ${name}`);
  root.updateMatrixWorld(true);
  const order = ['paint', 'metal', 'glass', 'glow'];
  const parts = [];
  node.traverse((o) => { if (o.isMesh) parts.push(o); });
  const geos = [];
  for (const m of parts) {
    const src = m.geometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', toFloat(src.getAttribute('position')));
    g.setAttribute('normal', toFloat(src.getAttribute('normal')));
    if (src.getAttribute('color')) g.setAttribute('color', toFloat(src.getAttribute('color'), 3));
    else g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(src.getAttribute('position').count * 3).fill(0.8), 3));
    if (lod === 1) {
      const gl = src.getAttribute('_glow');
      g.setAttribute('glow', gl ? toFloat(gl, 1) : new THREE.BufferAttribute(new Float32Array(src.getAttribute('position').count), 1));
    }
    if (src.index) g.setIndex(src.index);                      // mergeGeometries reads it into a new index anyway
    g.applyMatrix4(m.matrixWorld);
    const mname = (Array.isArray(m.material) ? m.material[0] : m.material)?.name || 'paint';
    geos.push({ g, slot: Math.max(0, order.findIndex((k) => mname.endsWith(k))) });
  }
  geos.sort((a, b) => a.slot - b.slot);
  const merged = mergeGeometries(geos.map((x) => x.g), lod === 0);
  geos.forEach((x) => x.g.dispose());
  if (lod === 0) merged.groups.forEach((gr, i) => { gr.materialIndex = geos[i].slot; });
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

const cache = new Map();     // key -> { promise, refs, value }
/** A moment's pause between two chunks of work: the next idle period (at most ~100 ms away), so frames go on between. */
const breathe = () => new Promise((r) => (globalThis.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 100 }) : setTimeout(r, 0)));

/** Load a model: a cached promise of { id, requested, lod, cab: {geometry, material}, middle: {…}, length,
 *  cabLength, middleLength, width, height, formation, info }. `length` is the middle car's length.
 *  Unknown ids fall back to a related model (see `id`). Rejects only if nothing could be loaded. */
export function loadStockModel(requested, { lod = 1 } = {}) {
  lod = lod ? 1 : 0;
  const run = async () => {
    await stockIndex();
    if (!index) throw new Error('models/stock/index.json missing');
    const id = resolve(requested);
    if (!id) throw new Error('no stock models');
    const key = `${id}@${lod}`;
    let c = cache.get(key);
    if (!c) {
      const info = index.stocks[id];
      const file = info[`lod${lod}`].file;
      c = { refs: 0, value: null };
      c.promise = gltfLoader().loadAsync(new URL(file, BASE).href).then(async (gltf) => {
        const material = lod === 0 ? stockMaterials() : stockLod1Material();
        // each car in a task of its own, in idle time if there is any: a phone takes tens of ms over a full-detail car
        await breathe();
        const cab = carGeometry(gltf.scene, info.nodes.cab, lod);
        await breathe();
        const v = {
          id, lod, info,
          cab: { geometry: cab, material },
          middle: { geometry: carGeometry(gltf.scene, info.nodes.middle, lod), material },
          cabLength: info.length.cab, middleLength: info.length.middle, length: info.length.middle,
          width: info.width, height: info.height, formation: info.formation || 'cabs',
        };
        gltf.scene.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
        c.value = v;
        return v;
      });
      c.promise.catch(() => cache.delete(key));
      cache.set(key, c);
    }
    c.refs++;
    const v = await c.promise;
    return { ...v, requested };
  };
  return run();
}

/** Done with a model from loadStockModel: when nobody holds it any more its geometry is freed. Safe to call twice. */
export function releaseStockModel(m) {
  if (!m || m._released) return;
  m._released = true;
  const key = `${m.id}@${m.lod}`;
  const c = cache.get(key);
  if (!c || --c.refs > 0) return;
  cache.delete(key);
  c.value?.cab.geometry.dispose();
  c.value?.middle.geometry.dispose();
}

/** Where each car of an n-car train goes: [{ part: 'cab'|'middle', x, flip }], x = car centre in metres behind the
 *  front of the train (0 = the leading cab's nose, so x is negative); flip = turned round (rear cab). */
export function trainLayout(m, cars) {
  const n = Math.max(1, cars | 0);
  const Lc = m.cabLength, Lm = m.middleLength;
  const out = [];
  let x = 0;
  const put = (part, L, flip) => { out.push({ part, x: x - L / 2, flip }); x -= L; };
  if (m.formation === 'units') {                       // DLR: two-section units, each section a 'cab'
    for (let i = 0; i < n; i++) put('cab', Lc, i % 2 === 1);
  } else if (m.formation === 'loco') {                 // a locomotive hauling carriages
    put('cab', Lc, false);
    for (let i = 1; i < n; i++) put('middle', Lm, false);
  } else {
    put('cab', Lc, false);
    for (let i = 1; i < n - 1; i++) put('middle', Lm, false);
    if (n > 1) put('cab', Lc, true);
  }
  return out;
}

/** Load data/stock.json too, so modelIdFor can use today's fleets. Resolves when both are in. */
export function stockReady() { return Promise.all([stockIndex(), loadStock()]); }
