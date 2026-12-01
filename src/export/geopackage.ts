/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Write a Substriva workspace export (GeoJSON from /api/institution/export/workspace) as an OGC GeoPackage 1.3,
 * in the browser, with sql.js. The SQL engine is injected so this stays testable.
 *
 * One feature table per storage CRS (a GeoPackage table has one CRS): managed_areas_gda2020 (EPSG:7844) and, only
 * if needed, managed_areas_wgs84 (EPSG:4326). Features without geometry keep a NULL geometry. Export metadata
 * (classification, demonstration notice, UNKNOWN semantics) goes in an attributes table, substriva_export.
 * Verified by GDAL in tests/gpkg_gdal_check.py.
 */
import type { SqlJsStatic } from 'sql.js';
import { bboxOf, type Geometry } from '../spatial/geometry';

const WKT: Record<number, { name: string; def: string }> = {
  7844: { name: 'GDA2020', def: 'GEOGCS["GDA2020",DATUM["Geocentric_Datum_of_Australia_2020",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","1168"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","7844"]]' },
  4326: { name: 'WGS 84', def: 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]' },
};

interface ExportFeature { geometry: Geometry | null; properties: Record<string, unknown> }
interface WorkspaceExport { type: 'FeatureCollection'; substriva_export: Record<string, unknown>; features: ExportFeature[] }

function wkb(g: Geometry): Uint8Array {
  const buf: ArrayBuffer[] = [];
  const u8 = (v: number) => { const b = new ArrayBuffer(1); new DataView(b).setUint8(0, v); buf.push(b); };
  const u32 = (v: number) => { const b = new ArrayBuffer(4); new DataView(b).setUint32(0, v, true); buf.push(b); };
  const f64 = (v: number) => { const b = new ArrayBuffer(8); new DataView(b).setFloat64(0, v, true); buf.push(b); };
  const pt = (p: number[]) => { f64(p[0]); f64(p[1]); };
  const path = (ps: number[][]) => { u32(ps.length); ps.forEach(pt); };
  const head = (t: number) => { u8(1); u32(t); };
  const write = (x: Geometry) => {
    switch (x.type) {
      case 'Point': head(1); pt(x.coordinates); break;
      case 'LineString': head(2); path(x.coordinates); break;
      case 'Polygon': head(3); u32(x.coordinates.length); x.coordinates.forEach(path); break;
      case 'MultiPoint': head(4); u32(x.coordinates.length); x.coordinates.forEach((c) => write({ type: 'Point', coordinates: c })); break;
      case 'MultiLineString': head(5); u32(x.coordinates.length); x.coordinates.forEach((c) => write({ type: 'LineString', coordinates: c })); break;
      case 'MultiPolygon': head(6); u32(x.coordinates.length); x.coordinates.forEach((c) => write({ type: 'Polygon', coordinates: c })); break;
    }
  };
  write(g);
  const total = buf.reduce((n, b) => n + b.byteLength, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const b of buf) { out.set(new Uint8Array(b), o); o += b.byteLength; }
  return out;
}

/** GeoPackage geometry blob: "GP", version 0, flags (little-endian, xy envelope), srs_id, envelope, WKB. */
export function gpkgBlob(g: Geometry, srsId: number): Uint8Array {
  const body = wkb(g);
  const [minx, miny, maxx, maxy] = bboxOf(g);
  const head = new ArrayBuffer(8 + 32);
  const d = new DataView(head);
  d.setUint8(0, 0x47); d.setUint8(1, 0x50); d.setUint8(2, 0); d.setUint8(3, 0b0000_0011);
  d.setInt32(4, srsId, true);
  [minx, maxx, miny, maxy].forEach((v, i) => d.setFloat64(8 + i * 8, v, true));
  const out = new Uint8Array(head.byteLength + body.byteLength);
  out.set(new Uint8Array(head), 0);
  out.set(body, head.byteLength);
  return out;
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const GEOM_NAME: Record<Geometry['type'], string> = { Point: 'POINT', LineString: 'LINESTRING', Polygon: 'POLYGON', MultiPoint: 'MULTIPOINT',
  MultiLineString: 'MULTILINESTRING', MultiPolygon: 'MULTIPOLYGON' };

export function workspaceToGeoPackage(SQL: SqlJsStatic, data: WorkspaceExport): Uint8Array {
  const db = new SQL.Database();
  try {
    db.run('PRAGMA application_id = 1196444487; PRAGMA user_version = 10300;');
    db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY, organization TEXT NOT NULL,
              organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
            CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '',
              last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE,
              srs_id INTEGER, CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));
            CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL,
              z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name),
              CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name), CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id));`);
    const srs = db.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES (?, ?, ?, ?, ?, ?)');
    srs.run(['Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined cartesian coordinate reference system']);
    srs.run(['Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system']);
    for (const [id, w] of Object.entries(WKT)) srs.run([w.name, Number(id), 'EPSG', Number(id), w.def, null]);
    srs.free();

    const groups = new Map<number, ExportFeature[]>();
    for (const f of data.features) {
      const id = f.properties.storage_crs === 'EPSG:4326' ? 4326 : 7844;
      groups.set(id, [...(groups.get(id) ?? []), f]);
    }
    if (groups.size === 0) groups.set(7844, []);
    const cols = [...new Set(data.features.flatMap((f) => Object.keys(f.properties)))];
    const colType = (c: string) => {
      const vals = data.features.map((f) => f.properties[c]).filter((v) => v !== null && v !== undefined);
      if (vals.length && vals.every((v) => typeof v === 'number' && Number.isInteger(v))) return 'INTEGER';
      if (vals.length && vals.every((v) => typeof v === 'number')) return 'REAL';
      return 'TEXT';
    };
    for (const [srsId, feats] of groups) {
      const table = srsId === 4326 ? 'managed_areas_wgs84' : 'managed_areas_gda2020';
      const types = new Set(feats.filter((f) => f.geometry).map((f) => GEOM_NAME[f.geometry!.type]));
      const gtype = types.size === 1 ? [...types][0] : 'GEOMETRY';
      db.run(`CREATE TABLE ${ident(table)} (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom ${gtype}${cols.map((c) => `, ${ident(c)} ${colType(c)}`).join('')})`);
      const boxes = feats.filter((f) => f.geometry).map((f) => bboxOf(f.geometry!));
      const ext = boxes.length ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))] : [null, null, null, null];
      db.run('INSERT INTO gpkg_contents (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [table, 'features', table, `Substriva managed areas (${WKT[srsId].name}). ${String(data.substriva_export.classification ?? '')}`, ...ext, srsId]);
      db.run('INSERT INTO gpkg_geometry_columns VALUES (?, ?, ?, ?, 0, 0)', [table, 'geom', gtype, srsId]);
      const ins = db.prepare(`INSERT INTO ${ident(table)} (geom${cols.map((c) => `, ${ident(c)}`).join('')}) VALUES (?${cols.map(() => ', ?').join('')})`);
      for (const f of feats) {
        ins.run([f.geometry ? gpkgBlob(f.geometry, srsId) : null, ...cols.map((c) => {
          const v = f.properties[c];
          return v === null || v === undefined ? null : typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'string' ? v : JSON.stringify(v);
        })]);
      }
      ins.free();
    }
    db.run('CREATE TABLE substriva_export (key TEXT PRIMARY KEY, value TEXT)');
    db.run("INSERT INTO gpkg_contents (table_name, data_type, identifier, description) VALUES ('substriva_export', 'attributes', 'substriva_export', 'Export provenance and meaning')");
    const meta = db.prepare('INSERT INTO substriva_export VALUES (?, ?)');
    for (const [k, v] of Object.entries(data.substriva_export)) meta.run([k, typeof v === 'string' ? v : JSON.stringify(v)]);
    meta.free();
    return db.export();
  } finally { db.close(); }
}
