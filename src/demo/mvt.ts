/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Minimal Mapbox Vector Tile (v2) decoder: polygons and attributes only.
 *
 * Written here rather than adding a dependency because the Atlas only needs polygon outlines
 * from one layer, and every extra package is something a buyer has to audit. It follows the
 * MVT 2.1 specification (protobuf wire format, zig-zag geometry commands, ring winding) and is
 * pinned by tests/demo_tiles.test.ts against tiles written by tools/spatial/build_tiles.py.
 */
export interface MvtFeature { type: number; properties: Record<string, string | number | boolean>; rings: [number, number][][] }
export interface MvtLayer { name: string; extent: number; features: MvtFeature[] }

class Pbf {
  pos = 0;
  constructor(public buf: Uint8Array) {}
  varint(): number {
    let result = 0, shift = 0, b: number;
    do {
      if (this.pos >= this.buf.length) throw new Error('MVT: truncated varint');
      b = this.buf[this.pos++];
      result += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80);
    return result;
  }
  bytes(): Uint8Array {
    const len = this.varint();
    if (this.pos + len > this.buf.length) throw new Error('MVT: truncated field');
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.pos += this.varint();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`MVT: unsupported wire type ${wire}`);
  }
  packed(): number[] {
    const end = this.varint() + this.pos;
    const out: number[] = [];
    while (this.pos < end) out.push(this.varint());
    return out;
  }
}

const zz = (n: number) => (n % 2 === 1 ? -(n + 1) / 2 : n / 2);
const utf8 = new TextDecoder();

function readValue(buf: Uint8Array): string | number | boolean {
  const p = new Pbf(buf);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  while (p.pos < buf.length) {
    const tag = p.varint();
    const field = tag >> 3, wire = tag & 7;
    if (field === 1) return utf8.decode(p.bytes());
    if (field === 2) { const v = view.getFloat32(p.pos, true); p.pos += 4; return v; }
    if (field === 3) { const v = view.getFloat64(p.pos, true); p.pos += 8; return v; }
    if (field === 4 || field === 5) return p.varint();
    if (field === 6) return zz(p.varint());
    if (field === 7) return p.varint() !== 0;
    p.skip(wire);
  }
  return '';
}

function decodeGeometry(cmds: number[]): [number, number][][] {
  const rings: [number, number][][] = [];
  let x = 0, y = 0, i = 0, ring: [number, number][] = [];
  while (i < cmds.length) {
    const c = cmds[i++];
    const id = c & 7, count = c >> 3;
    if (id === 1 || id === 2) {
      for (let k = 0; k < count; k++) {
        x += zz(cmds[i++]); y += zz(cmds[i++]);
        if (id === 1) { if (ring.length) rings.push(ring); ring = []; }
        ring.push([x, y]);
      }
    } else if (id === 7) {
      if (ring.length) { ring.push(ring[0]); rings.push(ring); ring = []; }
    } else throw new Error(`MVT: bad command ${id}`);
  }
  if (ring.length) rings.push(ring);
  return rings;
}

export function decodeMvt(data: Uint8Array): MvtLayer[] {
  const tile = new Pbf(data);
  const layers: MvtLayer[] = [];
  while (tile.pos < data.length) {
    const tag = tile.varint();
    if (tag >> 3 !== 3 || (tag & 7) !== 2) { tile.skip(tag & 7); continue; }
    const lp = new Pbf(tile.bytes());
    let name = '', extent = 4096;
    const keys: string[] = [], values: (string | number | boolean)[] = [], raw: Uint8Array[] = [];
    while (lp.pos < lp.buf.length) {
      const t = lp.varint();
      const f = t >> 3;
      if (f === 1) name = utf8.decode(lp.bytes());
      else if (f === 2) raw.push(lp.bytes());
      else if (f === 3) keys.push(utf8.decode(lp.bytes()));
      else if (f === 4) values.push(readValue(lp.bytes()));
      else if (f === 5) extent = lp.varint();
      else lp.skip(t & 7);
    }
    const features = raw.map((fb) => {
      const fp = new Pbf(fb);
      let type = 0, tags: number[] = [], geom: number[] = [];
      while (fp.pos < fb.length) {
        const t = fp.varint();
        const f = t >> 3;
        if (f === 2) tags = fp.packed();
        else if (f === 3) type = fp.varint();
        else if (f === 4) geom = fp.packed();
        else fp.skip(t & 7);
      }
      const properties: Record<string, string | number | boolean> = {};
      for (let k = 0; k + 1 < tags.length; k += 2) {
        if (keys[tags[k]] === undefined || values[tags[k + 1]] === undefined) throw new Error('MVT: tag index out of range');
        properties[keys[tags[k]]] = values[tags[k + 1]];
      }
      return { type, properties, rings: decodeGeometry(geom) };
    });
    layers.push({ name, extent, features });
  }
  return layers;
}

/** Signed area in tile coordinates (y down). Per the spec, exterior rings are positive. */
export function ringArea(r: [number, number][]): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] * r[i][1]) - (r[i][0] * r[j][1]);
  return s / 2;
}

/** Group rings into polygons (exterior followed by its holes), in tile coordinates. */
export function toPolygons(rings: [number, number][][]): [number, number][][][] {
  const polys: [number, number][][][] = [];
  for (const r of rings) {
    const a = ringArea(r);
    if (a === 0) continue;
    if (a > 0 || polys.length === 0) polys.push([r]);
    else polys[polys.length - 1].push(r);
  }
  return polys;
}
