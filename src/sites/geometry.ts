/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import type { GeometryClass, SiteGeoJSON } from './types';

/**
 * Geometry helpers for site records.
 *
 * Area and perimeter are approximations on a spherical Earth (mean radius
 * 6,371,008.8 m). They are shown as approximate. For a garden bed or reserve in
 * Victoria the spherical error is well under 1%; the source geometry's own
 * accuracy is the larger uncertainty and is stated separately.
 */

const R = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

type Ring = [number, number][];

export function geometryBbox(geometry: SiteGeoJSON): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const visit = (v: unknown): void => {
    if (!Array.isArray(v)) return;
    if (typeof v[0] === 'number') {
      const [x, y] = v as [number, number];
      w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
      return;
    }
    for (const item of v) visit(item);
  };
  visit(geometry.coordinates);
  if (!Number.isFinite(w)) throw new Error('geometry has no coordinates');
  return [w, s, e, n];
}

/** Haversine distance in metres. */
export function distanceM([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Signed spherical ring area in m² (Chamberlain & Duquette). */
function ringArea(ring: Ring): number {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [lon1, lat1] = ring[i], [lon2, lat2] = ring[i + 1];
    total += rad(lon2 - lon1) * (2 + Math.sin(rad(lat1)) + Math.sin(rad(lat2)));
  }
  return (total * R * R) / 2;
}

const ringLength = (ring: Ring) => ring.slice(1).reduce((sum, p, i) => sum + distanceM(ring[i], p), 0);

export function isClosedRing(ring: Ring): boolean {
  if (ring.length < 4) return false;
  const [a, b] = [ring[0], ring[ring.length - 1]];
  return a[0] === b[0] && a[1] === b[1];
}

/** Approximate area (m²) of a Polygon or MultiPolygon; null for points and lines. */
export function approximateAreaM2(geometry: SiteGeoJSON): number | null {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : null;
  if (!polygons) return null;
  let area = 0;
  for (const [outer, ...holes] of polygons) {
    area += Math.abs(ringArea(outer));
    for (const hole of holes) area -= Math.abs(ringArea(hole));
  }
  return Math.max(0, area);
}

/** Approximate perimeter (m) of polygon outer and inner rings, or the length of a line. */
export function approximatePerimeterM(geometry: SiteGeoJSON): number | null {
  if (geometry.type === 'LineString') return ringLength(geometry.coordinates);
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : null;
  if (!polygons) return null;
  return polygons.flat().reduce((sum, ring) => sum + ringLength(ring), 0);
}

/**
 * Public coordinate precision by geometry class (sign-off D2).
 *
 *   MANAGED_ASSET, PUBLIC_LAND_PARCEL  full source precision (null = no rounding).
 *     These describe public land, not people, and must be precise enough to
 *     draw a garden bed. They are published only by or against the responsible
 *     land manager, with provenance and revision retained.
 *   COMMUNITY_OBSERVER                 3 decimal places (~110 m), unchanged.
 *     Precise submitted positions stay private and encrypted.
 */
export const PUBLIC_DECIMALS: Record<GeometryClass, number | null> = {
  MANAGED_ASSET: null,
  PUBLIC_LAND_PARCEL: null,
  COMMUNITY_OBSERVER: 3,
};

export function publicCoordinate(value: number, geometryClass: GeometryClass): number {
  const decimals = PUBLIC_DECIMALS[geometryClass];
  if (decimals === null) return value;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function formatArea(m2: number | null): string {
  if (m2 === null) return 'not applicable';
  if (m2 >= 10_000) return `≈ ${(m2 / 10_000).toFixed(m2 >= 100_000 ? 0 : 1)} ha`;
  return `≈ ${Math.round(m2).toLocaleString('en-AU')} m²`;
}

export function formatLength(m: number | null): string {
  if (m === null) return 'not applicable';
  return m >= 1000 ? `≈ ${(m / 1000).toFixed(2)} km` : `≈ ${Math.round(m).toLocaleString('en-AU')} m`;
}
