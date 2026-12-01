/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Geometry normalisation for council sources: Esri JSON -> GeoJSON, coordinate validation,
 * datum transformation and a canonical geometry hash. Pure functions; no I/O.
 */
export type Position = [number, number];
export type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };

const AU = { w: 96, s: -56, e: 169, n: -8 };

const ringArea = (r: Position[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[i][0] - r[j][0]) * (r[i][1] + r[j][1]);
  return a / 2; // > 0 = clockwise in lon/lat (Esri outer ring)
};

function pointInRing([x, y]: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function cleanPos(p: unknown): Position | null {
  if (!Array.isArray(p) || p.length < 2) return null;
  const x = Number(p[0]), y = Number(p[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function cleanPath(path: unknown, min: number): Position[] | null {
  if (!Array.isArray(path)) return null;
  const out: Position[] = [];
  for (const p of path) { const c = cleanPos(p); if (!c) return null; out.push(c); }
  return out.length >= min ? out : null;
}

/** Esri JSON geometry -> GeoJSON. Rings are grouped into polygons by orientation and containment. */
export function esriToGeoJson(g: unknown): Geometry | null {
  if (!g || typeof g !== 'object') return null;
  const o = g as Record<string, unknown>;
  if (typeof o.x === 'number' && typeof o.y === 'number') return { type: 'Point', coordinates: [o.x, o.y] };
  if (Array.isArray(o.points)) {
    const pts = cleanPath(o.points, 1);
    return pts ? { type: 'MultiPoint', coordinates: pts } : null;
  }
  if (Array.isArray(o.paths)) {
    const paths = (o.paths as unknown[]).map((p) => cleanPath(p, 2));
    if (paths.some((p) => !p) || paths.length === 0) return null;
    return paths.length === 1 ? { type: 'LineString', coordinates: paths[0]! } : { type: 'MultiLineString', coordinates: paths as Position[][] };
  }
  if (Array.isArray(o.rings)) {
    const rings = (o.rings as unknown[]).map((r) => cleanPath(r, 4));
    if (rings.some((r) => !r) || rings.length === 0) return null;
    const outers: Position[][][] = [];
    const holes: Position[][] = [];
    for (const r of rings as Position[][]) { if (ringArea(r) > 0) outers.push([r]); else holes.push(r); }
    if (outers.length === 0) return null; // all counter-clockwise: malformed for Esri
    for (const h of holes) {
      const host = outers.find((poly) => pointInRing(h[0], poly[0]));
      if (host) host.push(h);
    }
    // GeoJSON (RFC 7946) winding: outer counter-clockwise, holes clockwise.
    const polys = outers.map((poly) => poly.map((r, i) => ((i === 0) === (ringArea(r) > 0) ? [...r].reverse() : r)));
    return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
  }
  return null;
}

/** Validate a GeoJSON geometry structurally. Returns null when malformed. */
export function validateGeoJsonGeometry(g: unknown): Geometry | null {
  if (!g || typeof g !== 'object') return null;
  const o = g as { type?: unknown; coordinates?: unknown };
  const c = o.coordinates;
  switch (o.type) {
    case 'Point': { const p = cleanPos(c); return p ? { type: 'Point', coordinates: p } : null; }
    case 'MultiPoint': { const p = cleanPath(c, 1); return p ? { type: 'MultiPoint', coordinates: p } : null; }
    case 'LineString': { const p = cleanPath(c, 2); return p ? { type: 'LineString', coordinates: p } : null; }
    case 'MultiLineString': {
      if (!Array.isArray(c)) return null;
      const ls = c.map((p) => cleanPath(p, 2)); return ls.every(Boolean) && ls.length ? { type: 'MultiLineString', coordinates: ls as Position[][] } : null;
    }
    case 'Polygon': {
      if (!Array.isArray(c)) return null;
      const rs = c.map((r) => cleanPath(r, 4)); return rs.every(Boolean) && rs.length ? { type: 'Polygon', coordinates: rs as Position[][] } : null;
    }
    case 'MultiPolygon': {
      if (!Array.isArray(c)) return null;
      const ps = c.map((p) => (Array.isArray(p) ? p.map((r) => cleanPath(r, 4)) : [null]));
      return ps.length && ps.every((p) => p.length && p.every(Boolean)) ? { type: 'MultiPolygon', coordinates: ps as Position[][][] } : null;
    }
    default: return null;
  }
}

export function mapPositions(g: Geometry, fn: (p: Position) => Position): Geometry {
  switch (g.type) {
    case 'Point': return { type: 'Point', coordinates: fn(g.coordinates) };
    case 'MultiPoint': case 'LineString': return { type: g.type, coordinates: g.coordinates.map(fn) } as Geometry;
    case 'MultiLineString': case 'Polygon': return { type: g.type, coordinates: g.coordinates.map((r) => r.map(fn)) } as Geometry;
    case 'MultiPolygon': return { type: 'MultiPolygon', coordinates: g.coordinates.map((p) => p.map((r) => r.map(fn))) };
  }
}

export function allPositions(g: Geometry): Position[] {
  switch (g.type) {
    case 'Point': return [g.coordinates];
    case 'MultiPoint': case 'LineString': return g.coordinates;
    case 'MultiLineString': case 'Polygon': return g.coordinates.flat();
    case 'MultiPolygon': return g.coordinates.flat(2);
  }
}

/** True when every coordinate is plausible lon/lat inside Australia's extent (catches projected metres and swapped axes). */
export function isAustralianLonLat(g: Geometry): boolean {
  return allPositions(g).every(([x, y]) => x >= AU.w && x <= AU.e && y >= AU.s && y <= AU.n);
}

export function bboxOf(g: Geometry): [number, number, number, number] {
  const ps = allPositions(g);
  return [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
}

/** Round to 1e-8 degrees (about 1 mm). Storage precision, never display precision. */
export const round8 = (p: Position): Position => [Math.round(p[0] * 1e8) / 1e8, Math.round(p[1] * 1e8) / 1e8];

/** Canonical text of a geometry for hashing: fixed key order, 8 dp. */
export function canonicalGeometry(g: Geometry): string {
  return JSON.stringify({ type: g.type, coordinates: (mapPositions(g, round8) as { coordinates: unknown }).coordinates });
}
