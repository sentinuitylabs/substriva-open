/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * OGC GeoPackage (vector features) reader, on sql.js (SQLite compiled to WebAssembly). The SQL engine is
 * injected so this module stays pure and testable; the workspace loads sql.js lazily, only when a .gpkg is chosen.
 *
 * CRS comes from gpkg_spatial_ref_sys for the layer's srs_id. An EPSG organisation code is the file's own
 * declaration; srs_id 0 / -1 ("undefined") or any other organisation leaves the CRS UNDETERMINED.
 */
import type { Database, SqlJsStatic } from 'sql.js';
import { identifyPrj, type PrjResult } from './prj';
import { ImportError, scalar, type ParsedFeature, type ParsedLayer, type SourceField } from './model';
import { parseWkb } from './wkt';
import { DECLARABLE_UPLOAD_WKIDS } from '../spatial/project';

export const MAX_GPKG_FEATURES = 20_000;
const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;

function rows(db: Database, sql: string, params: (string | number)[] = []): Record<string, unknown>[] {
  const st = db.prepare(sql);
  try {
    st.bind(params);
    const out: Record<string, unknown>[] = [];
    while (st.step()) out.push(st.getAsObject());
    return out;
  } finally { st.free(); }
}

/** Decode a GeoPackage geometry blob (GP header + WKB). */
export function decodeGpkgGeometry(blob: Uint8Array): { geometry: ReturnType<typeof parseWkb>['geometry']; empty: boolean; srsId: number | null; hadZM: boolean } {
  if (blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) return { geometry: null, empty: false, srsId: null, hadZM: false };
  const flags = blob[3];
  const le = (flags & 1) === 1;
  const envelope = [0, 32, 48, 48, 64][(flags >> 1) & 7] ?? -1;
  if (envelope < 0) return { geometry: null, empty: false, srsId: null, hadZM: false };
  const empty = ((flags >> 4) & 1) === 1;
  const srsId = new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getInt32(4, le);
  if (empty) return { geometry: null, empty: true, srsId, hadZM: false };
  const w = parseWkb(blob.subarray(8 + envelope));
  return { geometry: w.geometry, empty: false, srsId, hadZM: w.hadZM };
}

export function openGeoPackage(SQL: SqlJsStatic, bytes: Uint8Array): Database {
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 15)) !== 'SQLite format 3') throw new ImportError('The file is not a GeoPackage (not an SQLite database).');
  const db = new SQL.Database(bytes);
  const ok = rows(db, "SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name IN ('gpkg_contents','gpkg_geometry_columns','gpkg_spatial_ref_sys')");
  if (ok.length !== 3) { db.close(); throw new ImportError('The file is an SQLite database but not a GeoPackage (gpkg tables missing).'); }
  return db;
}

export function geoPackageLayers(db: Database): string[] {
  return rows(db, "SELECT c.table_name AS t FROM gpkg_contents c JOIN gpkg_geometry_columns g ON g.table_name = c.table_name WHERE c.data_type = 'features' ORDER BY c.table_name")
    .map((r) => String(r.t));
}

function crsFor(db: Database, srsId: number): PrjResult {
  if (srsId === 0 || srsId === -1) return { state: 'UNDETERMINED', name: null, reason: 'The GeoPackage layer uses an undefined coordinate system (srs_id 0 or -1).' };
  const s = rows(db, 'SELECT srs_name, organization, organization_coordsys_id, definition FROM gpkg_spatial_ref_sys WHERE srs_id = ?', [srsId])[0];
  if (!s) return { state: 'UNDETERMINED', name: null, reason: `srs_id ${srsId} is not defined in the GeoPackage.` };
  const name = String(s.srs_name ?? '');
  if (String(s.organization ?? '').toUpperCase() === 'EPSG') {
    const code = Number(s.organization_coordsys_id);
    if (!DECLARABLE_UPLOAD_WKIDS.includes(code)) return { state: 'UNDETERMINED', name, reason: `The layer declares EPSG:${code}, which is not supported for upload.` };
    const def = identifyPrj(String(s.definition ?? ''));
    if (def.state === 'IDENTIFIED' && def.wkid !== code) return { state: 'UNDETERMINED', name, reason: `The layer's EPSG code (${code}) contradicts its definition (EPSG:${def.wkid}).` };
    return { state: 'IDENTIFIED', wkid: code, name, basis: def.state === 'IDENTIFIED' ? 'EPSG_AUTHORITY_AND_NAME' : 'EPSG_AUTHORITY' };
  }
  const def = identifyPrj(String(s.definition ?? ''));
  return def.state === 'IDENTIFIED' ? def : { state: 'UNDETERMINED', name, reason: def.reason };
}

export function readGeoPackageLayer(db: Database, layer: string): ParsedLayer {
  const gc = rows(db, 'SELECT column_name, geometry_type_name, srs_id FROM gpkg_geometry_columns WHERE table_name = ?', [layer])[0];
  if (!gc) throw new ImportError(`"${layer}" is not a feature layer in this GeoPackage.`);
  const geomCol = String(gc.column_name);
  const info = rows(db, `PRAGMA table_info(${quoteIdent(layer)})`);
  const fields: SourceField[] = info.filter((c) => c.name !== geomCol).map((c) => ({ name: String(c.name), type: String(c.type || 'value').toLowerCase() }));
  const count = Number(rows(db, `SELECT COUNT(*) AS n FROM ${quoteIdent(layer)}`)[0]?.n ?? 0);
  if (count > MAX_GPKG_FEATURES) throw new ImportError(`"${layer}" has ${count} features; at most ${MAX_GPKG_FEATURES} are accepted in one upload.`);
  const features: ParsedFeature[] = [];
  const skipped: { index: number; reason: string }[] = [];
  const srsIds = new Set<number>();
  let zm = false;
  rows(db, `SELECT * FROM ${quoteIdent(layer)}`).forEach((r, i) => {
    const blob = r[geomCol];
    const properties: Record<string, unknown> = {};
    for (const f of fields) {
      const v = r[f.name];
      properties[f.name] = v instanceof Uint8Array ? `[binary ${v.length} bytes]` : scalar(v);
    }
    if (!(blob instanceof Uint8Array)) { skipped.push({ index: i, reason: 'No geometry' }); return; }
    const g = decodeGpkgGeometry(blob);
    if (g.srsId !== null) srsIds.add(g.srsId);
    zm ||= g.hadZM;
    if (g.empty) { skipped.push({ index: i, reason: 'Geometry is empty' }); return; }
    if (!g.geometry) { skipped.push({ index: i, reason: 'Geometry could not be read' }); return; }
    features.push({ index: i, geometry: g.geometry, properties });
  });
  const declared = Number(gc.srs_id);
  const warnings: string[] = [];
  let crs = crsFor(db, declared);
  if ([...srsIds].some((s) => s !== declared)) {
    crs = { state: 'UNDETERMINED', name: null, reason: 'Some geometries carry a different srs_id from the layer definition.' };
  }
  if (zm) warnings.push('Some geometries carry Z or M values; only horizontal coordinates are kept.');
  if (fields.some((f) => f.type === 'blob')) warnings.push('Binary attribute columns are kept as a size note, not their bytes.');
  return { format: 'GEOPACKAGE', layerName: layer, fields, features, skipped, crs, warnings };
}
