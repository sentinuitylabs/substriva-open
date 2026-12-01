/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Coordinate reference system provenance.
 *
 * Rules (pinned by tests/crs.test.ts):
 *   - A CRS is only ever named from what a source DECLARED. Nothing is inferred from coordinate values.
 *   - "WGS 84" from a web service is an unspecified realisation (NSW Spatial Services: suitable for about
 *     3 m work only). It is never relabelled GDA2020.
 *   - GDA94 -> GDA2020 uses EPSG:8048 (ICSM 7-parameter conformal, coordinate-frame convention). It does
 *     NOT model local distortion in the GDA94 network; the method is recorded so a later pass can re-run
 *     the conformal + distortion grid where councils need it.
 *   - A legacy row with no recorded CRS reads UNRECORDED. It is never backfilled.
 */

export type Datum = 'GDA2020' | 'GDA94' | 'WGS84_UNSPECIFIED_REALISATION';
export type StorageCrs = 'EPSG:7844' | 'EPSG:4283' | 'EPSG:4326';
export type TransformMethod =
  | 'NONE_SAME_CRS'                 // delivered in the storage CRS as published
  | 'PROJECTION_ONLY_SAME_DATUM'    // e.g. MGA2020 zone 55 -> GDA2020 geographic by the source server
  | 'HELMERT_7P_EPSG_8048'          // GDA94 -> GDA2020 conformal, applied by Substriva
  | 'SERVER_SIDE_UNRECORDED'        // a remote server reprojected by a method it did not state
  | 'UNKNOWN';

export interface CrsInfo { wkid: number; label: string; datum: Datum; kind: 'GEOGRAPHIC' | 'PROJECTED' }

const GDA2020_MGA = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [7846 + i, `GDA2020 / MGA zone ${46 + i}`]));
const GDA94_MGA = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [28348 + i, `GDA94 / MGA zone ${48 + i}`]));

const KNOWN: Record<number, Omit<CrsInfo, 'wkid'>> = {
  7844: { label: 'GDA2020 (geographic)', datum: 'GDA2020', kind: 'GEOGRAPHIC' },
  7899: { label: 'GDA2020 / Vicgrid', datum: 'GDA2020', kind: 'PROJECTED' },
  9473: { label: 'GDA2020 / Australian Albers', datum: 'GDA2020', kind: 'PROJECTED' },
  7845: { label: 'GDA2020 / GA LCC', datum: 'GDA2020', kind: 'PROJECTED' },
  4283: { label: 'GDA94 (geographic)', datum: 'GDA94', kind: 'GEOGRAPHIC' },
  3111: { label: 'GDA94 / Vicgrid', datum: 'GDA94', kind: 'PROJECTED' },
  3577: { label: 'GDA94 / Australian Albers', datum: 'GDA94', kind: 'PROJECTED' },
  3112: { label: 'GDA94 / Geoscience Australia Lambert', datum: 'GDA94', kind: 'PROJECTED' },
  4326: { label: 'WGS 84 (realisation not stated)', datum: 'WGS84_UNSPECIFIED_REALISATION', kind: 'GEOGRAPHIC' },
  3857: { label: 'WGS 84 / Pseudo-Mercator (realisation not stated)', datum: 'WGS84_UNSPECIFIED_REALISATION', kind: 'PROJECTED' },
};
for (const [k, v] of Object.entries(GDA2020_MGA)) KNOWN[Number(k)] = { label: v, datum: 'GDA2020', kind: 'PROJECTED' };
for (const [k, v] of Object.entries(GDA94_MGA)) KNOWN[Number(k)] = { label: v, datum: 'GDA94', kind: 'PROJECTED' };
/** Esri aliases for Web Mercator. */
const ALIASES: Record<number, number> = { 102100: 3857, 102113: 3857, 900913: 3857, 104199: 7844 };

/** Classify a declared wkid. Unknown wkids return null: the caller must refuse, not guess. */
export function classifyWkid(wkid: number | null | undefined): CrsInfo | null {
  if (typeof wkid !== 'number' || !Number.isInteger(wkid)) return null;
  const w = ALIASES[wkid] ?? wkid;
  const k = KNOWN[w];
  return k ? { wkid: w, ...k } : null;
}

/** The geographic CRS a source should be asked to return, staying on its own datum. */
export function requestCrsFor(info: CrsInfo): { requestWkid: number; storage: StorageCrs; method: TransformMethod } {
  if (info.datum === 'GDA2020') return { requestWkid: 7844, storage: 'EPSG:7844', method: info.wkid === 7844 ? 'NONE_SAME_CRS' : 'PROJECTION_ONLY_SAME_DATUM' };
  if (info.datum === 'GDA94') return { requestWkid: 4283, storage: 'EPSG:7844', method: 'HELMERT_7P_EPSG_8048' };
  return { requestWkid: 4326, storage: 'EPSG:4326', method: info.wkid === 4326 ? 'NONE_SAME_CRS' : 'PROJECTION_ONLY_SAME_DATUM' };
}

// ------------------------------------------------------------------ EPSG:8048 (GDA94 -> GDA2020)
// Coordinate Frame rotation. Parameters from EPSG:8048 / ICSM GDA2020 Technical Manual.
const A = 6378137;                 // GRS80
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const MAS = Math.PI / (180 * 3600 * 1000);
const P8048 = { tx: 0.06155, ty: -0.01087, tz: -0.04019, rx: -39.4924 * MAS, ry: -32.7221 * MAS, rz: -32.8979 * MAS, s: -9.994e-9 };

function toEcef(lon: number, lat: number, h = 0): [number, number, number] {
  const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180;
  const n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  return [(n + h) * Math.cos(p) * Math.cos(l), (n + h) * Math.cos(p) * Math.sin(l), (n * (1 - E2) + h) * Math.sin(p)];
}

function fromEcef(x: number, y: number, z: number): [number, number] {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - E2));
  for (let i = 0; i < 6; i++) {
    const n = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
    const h = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (E2 * n) / (n + h)));
  }
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

function helmert([x, y, z]: [number, number, number], sign: 1 | -1): [number, number, number] {
  const { tx, ty, tz, rx, ry, rz, s } = P8048;
  const k = 1 + sign * s;
  // Coordinate-frame rotation matrix (small-angle form), applied with the sign for forward/inverse.
  const R = sign;
  return [
    sign * tx + k * (x + R * rz * y - R * ry * z),
    sign * ty + k * (-R * rz * x + y + R * rx * z),
    sign * tz + k * (R * ry * x - R * rx * y + z),
  ];
}

/** GDA94 geographic -> GDA2020 geographic (EPSG:8048). Heights ignored (2D data). */
export function gda94ToGda2020(lon: number, lat: number): [number, number] {
  const [x, y, z] = helmert(toEcef(lon, lat), 1);
  return fromEcef(x, y, z);
}

/** Inverse (approximate to sub-millimetre). Used by test fixtures only. */
export function gda2020ToGda94(lon: number, lat: number): [number, number] {
  const [x, y, z] = helmert(toEcef(lon, lat), -1);
  return fromEcef(x, y, z);
}

// ------------------------------------------------------------------ provenance record
export interface GeometryCrsProvenance {
  state: 'RECORDED' | 'UNRECORDED';
  storage_crs: StorageCrs | null;
  horizontal_datum: Datum | null;
  source_crs: string | null;
  transform_method: TransformMethod | null;
  transform_note: string;
  display_note: string;
}

export const TRANSFORM_NOTE: Record<TransformMethod, string> = {
  NONE_SAME_CRS: 'Delivered in the storage CRS; no transformation applied.',
  PROJECTION_ONLY_SAME_DATUM: 'Projected to geographic coordinates on the same datum by the source server; no datum change.',
  HELMERT_7P_EPSG_8048: 'GDA94 to GDA2020 by EPSG:8048 7-parameter conformal transformation (Substriva). Local GDA94 network distortion is not modelled; NSW Spatial Services reports such distortion up to 0.3 m.',
  SERVER_SIDE_UNRECORDED: 'Reprojected by the remote server using a method it did not state. Treat as metre-level until confirmed.',
  UNKNOWN: 'Transformation unknown.',
};

const DISPLAY_NOTE: Record<Datum, string> = {
  GDA2020: 'Shown on Web Mercator imagery without further shift. GDA2020-based imagery should align to its stated accuracy.',
  GDA94: 'GDA94 coordinates differ from GDA2020 by about 1.8 m.',
  WGS84_UNSPECIFIED_REALISATION: 'WGS 84 realisation not stated by the source: treat position as about 3 m (NSW Spatial Services guidance).',
};

/** Map a stored row's CRS columns to a provenance record. Nulls stay UNRECORDED; nothing is assumed. */
export function crsProvenance(row: { storage_crs?: unknown; horizontal_datum?: unknown; source_crs?: unknown; transform_method?: unknown }): GeometryCrsProvenance {
  const storage = (typeof row.storage_crs === 'string' ? row.storage_crs : null) as StorageCrs | null;
  const datum = (typeof row.horizontal_datum === 'string' ? row.horizontal_datum : null) as Datum | null;
  const method = (typeof row.transform_method === 'string' ? row.transform_method : null) as TransformMethod | null;
  if (!storage || !datum || !method) {
    return { state: 'UNRECORDED', storage_crs: storage, horizontal_datum: datum, source_crs: typeof row.source_crs === 'string' ? row.source_crs : null,
             transform_method: method, transform_note: 'CRS, datum or transformation was not recorded when this geometry was stored. It has not been assumed.',
             display_note: 'Position relative to imagery cannot be assessed.' };
  }
  return { state: 'RECORDED', storage_crs: storage, horizontal_datum: datum, source_crs: typeof row.source_crs === 'string' ? row.source_crs : null,
           transform_method: method, transform_note: TRANSFORM_NOTE[method] ?? 'Transformation unknown.', display_note: DISPLAY_NOTE[datum] };
}
