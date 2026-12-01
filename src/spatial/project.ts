/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Projected -> geographic on the SAME datum, for uploaded council files.
 *
 * Substriva never changes datum here. A GDA94 MGA file becomes GDA94 geographic (EPSG:4283); the separate,
 * recorded EPSG:8048 step in gis.ts takes it to GDA2020. A GDA2020 MGA file becomes GDA2020 geographic with
 * no datum change. Every projection step applied is named so the stored record says exactly what happened.
 *
 * Supported because councils in Victoria actually deliver them: MGA zones (GDA2020 and GDA94), Vicgrid
 * (GDA2020 EPSG:7899 and GDA94 EPSG:3111) and Web Mercator (ArcGIS Online exports). Anything else is refused.
 */
import { classifyWkid, type CrsInfo } from './crs';
import { mgaToGeographic, mgaZone } from './tm';
import { lccInverse, VICGRID } from './lcc';
import { mapPositions, type Geometry } from './geometry';

export type ProjectionStep = 'INVERSE_TM_MGA_KRUEGER' | 'INVERSE_LCC_VICGRID' | 'INVERSE_WEB_MERCATOR';

export const PROJECTION_STEP_NOTE: Record<ProjectionStep, string> = {
  INVERSE_TM_MGA_KRUEGER: 'MGA grid coordinates converted to geographic on the same datum by Substriva (Krueger n-series, sub-millimetre within the zone).',
  INVERSE_LCC_VICGRID: 'Vicgrid coordinates converted to geographic on the same datum by Substriva (Lambert conformal conic, 2 standard parallels).',
  INVERSE_WEB_MERCATOR: 'Web Mercator coordinates converted to geographic by Substriva (spherical inverse). WGS 84 realisation not stated.',
};

/** Every CRS an uploader may declare for a file. Geographic ones need no projection step. */
export const DECLARABLE_UPLOAD_WKIDS: readonly number[] = [
  7844, 4283, 4326, 3857, 7899, 3111,
  ...Array.from({ length: 14 }, (_, i) => 7846 + i),
  ...Array.from({ length: 11 }, (_, i) => 28348 + i),
];

/** Victorian practical subset, shown first in pickers. */
export const VICTORIAN_UPLOAD_WKIDS: readonly number[] = [7844, 7854, 7855, 7899, 4283, 28354, 28355, 3111, 4326, 3857];

export function projectionStepFor(info: CrsInfo): ProjectionStep | null {
  if (info.kind === 'GEOGRAPHIC') return null;
  if (mgaZone(info.wkid) !== null) return 'INVERSE_TM_MGA_KRUEGER';
  if (info.wkid === 7899 || info.wkid === 3111) return 'INVERSE_LCC_VICGRID';
  if (info.wkid === 3857) return 'INVERSE_WEB_MERCATOR';
  return null;
}

/** The geographic wkid on the same datum as a declared CRS. */
export function geographicOnSameDatum(info: CrsInfo): number {
  return info.datum === 'GDA2020' ? 7844 : info.datum === 'GDA94' ? 4283 : 4326;
}

const R_SPHERE = 6378137;

function inverse(info: CrsInfo, step: ProjectionStep): (p: [number, number]) => [number, number] {
  if (step === 'INVERSE_TM_MGA_KRUEGER') {
    const zone = mgaZone(info.wkid)!;
    return ([x, y]) => mgaToGeographic(x, y, zone);
  }
  if (step === 'INVERSE_LCC_VICGRID') return ([x, y]) => lccInverse(x, y, VICGRID);
  return ([x, y]) => [(x / R_SPHERE) * (180 / Math.PI), (2 * Math.atan(Math.exp(y / R_SPHERE)) - Math.PI / 2) * (180 / Math.PI)];
}

/** Plausibility of a declared projected CRS for the coordinates actually supplied (catches a wrong declaration). */
export function plausibleForProjected(info: CrsInfo, g: Geometry): boolean {
  const step = projectionStepFor(info);
  if (!step) return true;
  const ok = (x: number, y: number) => {
    if (step === 'INVERSE_TM_MGA_KRUEGER') return x > 100_000 && x < 900_000 && y > 4_000_000 && y < 9_000_000;
    if (step === 'INVERSE_LCC_VICGRID') return x > 1_800_000 && x < 3_300_000 && y > 1_900_000 && y < 3_100_000;
    return Math.abs(x) <= 20_037_509 && Math.abs(y) <= 20_037_509 && x > 10_000_000;   // east of 90 E
  };
  let all = true;
  mapPositions(g, (p) => { if (!ok(p[0], p[1])) all = false; return p; });
  return all;
}

/** Convert a geometry in its declared CRS to geographic on the same datum. */
export function toGeographicSameDatum(wkid: number, g: Geometry): { geometry: Geometry; step: ProjectionStep | null; info: CrsInfo } {
  const info = classifyWkid(wkid);
  if (!info || !DECLARABLE_UPLOAD_WKIDS.includes(info.wkid)) throw new Error(`CRS EPSG:${wkid} is not supported for upload`);
  const step = projectionStepFor(info);
  if (!step) return { geometry: g, step: null, info };
  const fn = inverse(info, step);
  return { geometry: mapPositions(g, (p) => fn(p)), step, info };
}
