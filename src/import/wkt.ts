/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Well-Known Text and Well-Known Binary geometry readers (2D; Z/M ordinates are read and discarded).
 * Returns null for anything malformed. Only the six simple-feature types are accepted.
 */
import { validateGeoJsonGeometry, type Geometry, type Position } from '../spatial/geometry';

// ------------------------------------------------------------------ WKT
export function parseWkt(text: string): { geometry: Geometry | null; srid: number | null; hadZM: boolean } {
  let s = text.trim();
  let srid: number | null = null;
  const e = /^SRID=(\d+);/i.exec(s);
  if (e) { srid = Number(e[1]); s = s.slice(e[0].length); }
  const m = /^(POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON)\s*(ZM|Z|M)?\s*(\(.*\)|EMPTY)$/is.exec(s);
  if (!m) return { geometry: null, srid, hadZM: false };
  const type = m[1].toUpperCase();
  const hadZM = Boolean(m[2]);
  if (/^EMPTY$/i.test(m[3])) return { geometry: null, srid, hadZM };
  let body = m[3];
  // Turn the coordinate syntax into JSON arrays: "(1 2, 3 4)" -> "[[1,2],[3,4]]"
  const pos = (chunk: string): Position | null => {
    const n = chunk.trim().split(/\s+/).map(Number);
    return n.length >= 2 && n.slice(0, 2).every(Number.isFinite) ? [n[0], n[1]] : null;
  };
  try {
    body = body.replace(/\(\s*([-+0-9.eE\s,]+?)\s*\)/g, (_all, inner: string) => `[${inner.split(',').map((c) => JSON.stringify(pos(c))).join(',')}]`);
    body = body.replace(/\(/g, '[').replace(/\)/g, ']');
    // MULTIPOINT may be written (1 2, 3 4) or ((1 2), (3 4)); both end up as nested arrays.
    let coords = JSON.parse(body) as unknown;
    if (type === 'POINT') coords = (coords as unknown[])[0];
    if (type === 'MULTIPOINT') coords = (coords as unknown[]).map((c) => (Array.isArray(c) && Array.isArray(c[0]) ? c[0] : c));
    const geoType = { POINT: 'Point', LINESTRING: 'LineString', POLYGON: 'Polygon', MULTIPOINT: 'MultiPoint',
                      MULTILINESTRING: 'MultiLineString', MULTIPOLYGON: 'MultiPolygon' }[type];
    return { geometry: validateGeoJsonGeometry({ type: geoType, coordinates: coords }), srid, hadZM };
  } catch {
    return { geometry: null, srid, hadZM };
  }
}

// ------------------------------------------------------------------ WKB (ISO and EWKB-style Z/M flags)
export function parseWkb(bytes: Uint8Array): { geometry: Geometry | null; hadZM: boolean } {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  let hadZM = false;
  const read = (): Geometry | null => {
    const le = d.getUint8(p) === 1; p += 1;
    let t = d.getUint32(p, le); p += 4;
    let dims = 2;
    if (t & 0x80000000) { dims++; hadZM = true; }       // EWKB Z
    if (t & 0x40000000) { dims++; hadZM = true; }       // EWKB M
    if (t & 0x20000000) p += 4;                          // EWKB SRID
    t &= 0x0fffffff;
    if (t >= 3000) { dims = 4; t -= 3000; hadZM = true; } else if (t >= 2000) { dims = 3; t -= 2000; hadZM = true; } else if (t >= 1000) { dims = 3; t -= 1000; hadZM = true; }
    const pt = (): Position => { const x = d.getFloat64(p, le), y = d.getFloat64(p + 8, le); p += 8 * dims; return [x, y]; };
    const path = (): Position[] => { const n = d.getUint32(p, le); p += 4; return Array.from({ length: n }, pt); };
    const multi = <T>(one: () => T): T[] => { const n = d.getUint32(p, le); p += 4; return Array.from({ length: n }, one); };
    switch (t) {
      case 1: { const c = pt(); return Number.isNaN(c[0]) ? null : { type: 'Point', coordinates: c }; }
      case 2: return { type: 'LineString', coordinates: path() };
      case 3: return { type: 'Polygon', coordinates: multi(path) };
      case 4: return { type: 'MultiPoint', coordinates: multi(() => (read() as { coordinates: Position }).coordinates) };
      case 5: return { type: 'MultiLineString', coordinates: multi(() => (read() as { coordinates: Position[] }).coordinates) };
      case 6: return { type: 'MultiPolygon', coordinates: multi(() => (read() as { coordinates: Position[][] }).coordinates) };
      default: return null;
    }
  };
  try {
    const g = read();
    return { geometry: g ? validateGeoJsonGeometry(g) : null, hadZM };
  } catch {
    return { geometry: null, hadZM };
  }
}
