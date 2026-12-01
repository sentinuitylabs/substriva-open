/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * The common shape every importer produces, before any CRS conversion or schema mapping.
 * Coordinates are exactly as the file holds them (source CRS). Nothing here is dropped silently:
 * a feature that cannot be read is listed in `skipped` with its reason.
 */
import type { Geometry } from '../spatial/geometry';
import type { PrjResult } from './prj';

export type ImportFormat = 'GEOJSON' | 'SHAPEFILE' | 'GEOPACKAGE' | 'CSV';

export interface SourceField { name: string; type: string }

export interface ParsedFeature { index: number; geometry: Geometry; properties: Record<string, unknown> }

export interface ParsedLayer {
  format: ImportFormat;
  layerName: string;
  fields: SourceField[];
  features: ParsedFeature[];
  skipped: { index: number; reason: string }[];
  /** What the file itself says about its CRS. UNDETERMINED means the uploader must declare it. */
  crs: PrjResult;
  warnings: string[];
}

export class ImportError extends Error {}

/** Attribute values are kept as JSON scalars. Anything else becomes text, and that is reported, not hidden. */
export function scalar(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Date) return v.toISOString();
  return JSON.stringify(v);
}

export async function sha256HexOf(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
