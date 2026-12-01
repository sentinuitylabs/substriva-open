/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { canonicalGeometry, esriToGeoJson, isAustralianLonLat, validateGeoJsonGeometry, type Position } from '../src/spatial/geometry';

const sq = (x: number, y: number, s: number, cw: boolean): Position[] => {
  const r: Position[] = [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
  return cw ? r.reverse() : r;
};

describe('Esri JSON -> GeoJSON', () => {
  it('turns a clockwise Esri ring into a counter-clockwise GeoJSON outer ring and keeps holes', () => {
    const g = esriToGeoJson({ rings: [sq(145, -37, 1, true), sq(145.25, -36.75, 0.25, false)] });
    expect(g?.type).toBe('Polygon');
    const coords = (g as { coordinates: Position[][] }).coordinates;
    expect(coords).toHaveLength(2);
    const signed = (r: Position[]) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + (p[0] * q[1] - q[0] * p[1]); }, 0);
    expect(signed(coords[0])).toBeGreaterThan(0);              // CCW outer
    expect(signed(coords[1])).toBeLessThan(0);                 // CW hole
  });
  it('makes a MultiPolygon from two outer rings', () => {
    expect(esriToGeoJson({ rings: [sq(145, -37, 1, true), sq(147, -37, 1, true)] })?.type).toBe('MultiPolygon');
  });
  it('rejects malformed geometry instead of repairing it', () => {
    expect(esriToGeoJson({ rings: [[[145, -37], [146, -37]]] })).toBeNull();
    expect(esriToGeoJson({ rings: [[[145, -37], ['x', -37], [146, -36], [145, -37]]] })).toBeNull();
    expect(esriToGeoJson({ rings: [sq(145, -37, 1, false)] })).toBeNull();   // only holes
    expect(esriToGeoJson(null)).toBeNull();
  });
});

describe('coordinate sanity', () => {
  it('detects projected metres and swapped axes', () => {
    expect(isAustralianLonLat({ type: 'Point', coordinates: [339000, 5818000] })).toBe(false);
    expect(isAustralianLonLat({ type: 'Point', coordinates: [-37.8, 145.2] })).toBe(false);
    expect(isAustralianLonLat({ type: 'Point', coordinates: [145.2, -37.8] })).toBe(true);
  });
  it('validates GeoJSON structure', () => {
    expect(validateGeoJsonGeometry({ type: 'Polygon', coordinates: [sq(145, -37, 1, false)] })).not.toBeNull();
    expect(validateGeoJsonGeometry({ type: 'Polygon', coordinates: [[[145, -37]]] })).toBeNull();
    expect(validateGeoJsonGeometry({ type: 'GeometryCollection', geometries: [] })).toBeNull();
  });
  it('hashes at 8 dp: sub-millimetre noise does not change the fingerprint, a 1 cm move does', () => {
    const a = canonicalGeometry({ type: 'Point', coordinates: [145.123456781, -37.1] });
    expect(canonicalGeometry({ type: 'Point', coordinates: [145.1234567812, -37.1] })).toBe(a);
    expect(canonicalGeometry({ type: 'Point', coordinates: [145.12345690, -37.1] })).not.toBe(a);
  });
});
