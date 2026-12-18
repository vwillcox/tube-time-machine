// A small Mapbox Vector Tile (protobuf) decoder: just what the cab ride's world needs from OpenFreeMap's tiles
// (OpenMapTiles schema: building, transportation, water, landcover, landuse, park). No dependencies.
//
//   const layers = decodeTile(new Uint8Array(await (await fetch(url)).arrayBuffer()));
//   layers.building → { extent, features: [{ type: 1|2|3, props: {…}, geom: [[x, y, x, y, …], …] }] }
//
// geom: one flat array of tile coordinates (0…extent, y down) per ring or line; polygons' rings come as the tile
// gives them (outer rings clockwise in tile space, holes anticlockwise: see ringArea).

function Reader(buf) { this.b = buf; this.p = 0; }
Reader.prototype.varint = function () {
  const b = this.b;
  let r = 0, s = 0, c;
  do {
    c = b[this.p++];
    if (s < 28) r |= (c & 0x7f) << s; else r += (c & 0x7f) * 2 ** s;
    s += 7;
  } while (c >= 0x80);
  return r >>> 0 === r ? r : r;   // (values here stay well under 2^53)
};
Reader.prototype.svarint = function () { const n = this.varint(); return n % 2 === 1 ? (n + 1) / -2 : n / 2; };
Reader.prototype.skip = function (wt) {
  if (wt === 0) this.varint();
  else if (wt === 1) this.p += 8;
  else if (wt === 2) this.p += this.varint();
  else if (wt === 5) this.p += 4;
  else throw new Error('mvt: wire type ' + wt);
};

const td = new TextDecoder();

function value(r, end) {
  let v = null;
  while (r.p < end) {
    const tag = r.varint(), f = tag >> 3, wt = tag & 7;
    if (f === 1) { const n = r.varint(); v = td.decode(r.b.subarray(r.p, r.p + n)); r.p += n; }
    else if (f === 2) { v = new DataView(r.b.buffer, r.b.byteOffset + r.p, 4).getFloat32(0, true); r.p += 4; }
    else if (f === 3) { v = new DataView(r.b.buffer, r.b.byteOffset + r.p, 8).getFloat64(0, true); r.p += 8; }
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = r.svarint();
    else if (f === 7) v = !!r.varint();
    else r.skip(wt);
  }
  return v;
}

function geometry(cmds) {
  const out = [];
  let x = 0, y = 0, cur = null;
  for (let i = 0; i < cmds.length;) {
    const ci = cmds[i++], id = ci & 7, n = ci >> 3;
    if (id === 1 || id === 2) {
      for (let k = 0; k < n; k++) {
        const dx = cmds[i++], dy = cmds[i++];
        x += (dx >> 1) ^ -(dx & 1); y += (dy >> 1) ^ -(dy & 1);
        if (id === 1) { cur = [x, y]; out.push(cur); } else cur.push(x, y);
      }
    } else if (id === 7 && cur) cur.push(cur[0], cur[1]);
  }
  return out;
}

/** Signed area of a ring in tile coordinates (y down): > 0 for an outer ring of a polygon. */
export function ringArea(r) {
  let a = 0;
  for (let i = 0, n = r.length - 2; i < n; i += 2) a += r[i] * r[i + 3] - r[i + 2] * r[i + 1];
  return a / 2;
}

/** Decode a tile. `want`: only these layers (a Set of names), or all. */
export function decodeTile(buf, want = null) {
  const r = new Reader(buf), layers = {};
  while (r.p < buf.length) {
    const tag = r.varint();
    if (tag >> 3 !== 3 || (tag & 7) !== 2) { r.skip(tag & 7); continue; }
    const end = r.varint() + r.p;
    let name = '', extent = 4096;
    const keys = [], vals = [], raw = [];
    while (r.p < end) {
      const t = r.varint(), f = t >> 3, wt = t & 7;
      if (f === 1) { const n = r.varint(); name = td.decode(buf.subarray(r.p, r.p + n)); r.p += n; }
      else if (f === 2) { const n = r.varint(); raw.push([r.p, r.p + n]); r.p += n; }
      else if (f === 3) { const n = r.varint(); keys.push(td.decode(buf.subarray(r.p, r.p + n))); r.p += n; }
      else if (f === 4) { const n = r.varint() + r.p; vals.push(value(r, n)); r.p = n; }
      else if (f === 5) extent = r.varint();
      else r.skip(wt);
    }
    if (want && !want.has(name)) continue;
    const features = raw.map(([a, b]) => {
      const fr = new Reader(buf); fr.p = a;
      let type = 0, tags = [], cmds = [];
      while (fr.p < b) {
        const t = fr.varint(), f = t >> 3, wt = t & 7;
        if (f === 2 || f === 4) {
          const e = fr.varint() + fr.p, arr = [];
          while (fr.p < e) arr.push(fr.varint());
          if (f === 2) tags = arr; else cmds = arr;
        } else if (f === 3) type = fr.varint();
        else fr.skip(wt);
      }
      const props = {};
      for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = vals[tags[i + 1]];
      return { type, props, geom: geometry(cmds) };
    });
    layers[name] = { extent, features };
  }
  return layers;
}
