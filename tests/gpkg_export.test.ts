/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * GeoPackage export: written by Substriva's browser writer, read back by Substriva's reader, and saved to
 * tests/.artifacts/ so tests/gpkg_gdal_check.py can open it with GDAL. ALL DATA IS SYNTHETIC TEST DATA.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { pilotHarness } from './helpers/pilot_harness';
import { readShapefileZip } from '../src/import/shapefile';
import { suggestMapping } from '../src/import/schema';
import { buildUploadRequest } from '../src/import/upload';
import { sha256HexOf } from '../src/import/model';
import { workspaceToGeoPackage } from '../src/export/geopackage';
import { openGeoPackage, geoPackageLayers, readGeoPackageLayer } from '../src/import/geopackage';

describe('GeoPackage export', () => {
  it('round-trips managed areas with provenance, CRS and the demonstration notice', async () => {
    const h = await pilotHarness();
    const bytes = new Uint8Array(readFileSync('tests/fixtures/import/beds_vicgrid94.shp.zip'));
    const layer = await readShapefileZip(bytes);
    const up = await h.call('POST', '/api/institution/connections/geojson', 'alpha_admin', buildUploadRequest(layer,
      { declaredWkid: 3111, fromFileMetadata: true, mapping: suggestMapping(layer), displayName: 'Beds (TEST)' }, { name: 'b.zip', bytes: bytes.length, sha256: await sha256HexOf(bytes) }));
    expect(up.status, up.text).toBe(201);
    for (const [fid, slug] of [['GB-2001', 'gb-a'], ['GB-2002', 'gb-b']]) {
      const s = await h.call('POST', '/api/institution/sites/from-feature', 'alpha_admin', { connection_id: up.body.id, source_feature_id: fid, name: `Bed ${fid}`, slug, site_kind: 'GARDEN_BED' });
      expect(s.status, s.text).toBe(201);
    }
    await h.call('POST', '/api/institution/sites', 'alpha_admin', { slug: 'no-geom', name: 'Area without geometry', site_kind: 'RESERVE' });
    const exp = await h.call('GET', '/api/institution/export/workspace?format=geojson', 'alpha_rev');
    const SQL = await initSqlJs();
    const gpkg = workspaceToGeoPackage(SQL, exp.body);
    mkdirSync('tests/.artifacts', { recursive: true });
    writeFileSync('tests/.artifacts/workspace_export.gpkg', gpkg);
    const db = openGeoPackage(SQL, gpkg);
    expect(geoPackageLayers(db)).toEqual(['managed_areas_gda2020']);
    const back = readGeoPackageLayer(db, 'managed_areas_gda2020');
    expect(back.crs).toMatchObject({ state: 'IDENTIFIED', wkid: 7844 });
    expect(back.features).toHaveLength(2);
    expect(back.skipped.map((s) => s.reason)).toEqual(['No geometry']);       // the area without geometry is kept, with NULL geometry
    const p = back.features[0].properties;
    expect(p).toMatchObject({ geometry_class: 'LINKED_UPLOADED_FEATURE', evidence_status: 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD',
      demonstration_notice: 'REPRESENTATIVE DEMONSTRATION — NOT AN OFFICIAL COUNCIL RECORD', transform_method: 'HELMERT_7P_EPSG_8048' });
    const meta = db.exec('SELECT key, value FROM substriva_export')[0].values;
    expect(Object.fromEntries(meta)).toMatchObject({ classification: 'CONFIDENTIAL - ORGANISATION INTERNAL' });
    const app = db.exec('PRAGMA application_id')[0].values[0][0];
    expect(app).toBe(1196444487);
    db.close();
  });
});
