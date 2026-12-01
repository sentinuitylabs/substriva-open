/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Server half of the import pipeline, through the real router: projected CRS conversion with a recorded method,
 * field-by-field accountability, validation flags, tenant isolation and role checks.
 * Fixtures were written by GDAL (tests/fixtures/import/generate.py). ALL DATA IS SYNTHETIC TEST DATA.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { pilotHarness } from './helpers/pilot_harness';
import { readShapefileZip } from '../src/import/shapefile';
import { openGeoPackage, readGeoPackageLayer } from '../src/import/geopackage';
import { suggestMapping, type FieldMapping } from '../src/import/schema';
import { buildUploadRequest } from '../src/import/upload';
import { sha256HexOf, type ParsedLayer } from '../src/import/model';
import { metresBetween } from '../src/spatial/tm';
import { PILOT_BBOX } from './fixtures/pilot/council';

const fx = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/import/${n}`));
const truth = JSON.parse(readFileSync('tests/fixtures/import/truth_gda2020.json', 'utf8')) as { features: { ASSET_ID: string; geometry: { coordinates: number[][][] } }[] };
let h: Awaited<ReturnType<typeof pilotHarness>>;
beforeAll(async () => { h = await pilotHarness(); });

async function upload(fileName: string, layer: ParsedLayer, wkid: number, mapping?: FieldMapping[], user = 'alpha_admin') {
  const bytes = fx(fileName);
  const body = buildUploadRequest(layer, { declaredWkid: wkid, fromFileMetadata: layer.crs.state === 'IDENTIFIED', mapping: mapping ?? suggestMapping(layer), displayName: fileName },
    { name: fileName, bytes: bytes.length, sha256: await sha256HexOf(bytes) });
  return { body, res: await h.call('POST', '/api/institution/connections/geojson', user, body) };
}

function nearestToTruth(id: string, p: [number, number]) {
  return Math.min(...truth.features.find((t) => t.ASSET_ID === id)!.geometry.coordinates[0].map((q) => metresBetween(p, q as [number, number])));
}

describe('projected council files land where they belong', () => {
  for (const [file, wkid, method] of [
    ['beds_mga2020_z55.shp.zip', 7855, 'PROJECTION_ONLY_SAME_DATUM'], ['beds_mga94_z55.shp.zip', 28355, 'HELMERT_7P_EPSG_8048'],
    ['beds_vicgrid2020.shp.zip', 7899, 'PROJECTION_ONLY_SAME_DATUM'], ['beds_vicgrid94.shp.zip', 3111, 'HELMERT_7P_EPSG_8048'],
  ] as const) {
    it(`${file}: stored with its conversion recorded and served within 1 mm of truth`, async () => {
      const layer = await readShapefileZip(fx(file));
      const { res } = await upload(file, layer, wkid);
      expect(res.status, res.text).toBe(201);
      expect(res.body).toMatchObject({ kind: 'GEOJSON_SNAPSHOT', transform_method: method, stable_ids: true, display_field: 'NAME' });
      expect(res.body.source_crs).toMatch(new RegExp(`^EPSG:${wkid} .*declared by the file, confirmed by uploader`));
      expect(res.body.import_record).toMatchObject({ state: 'RECORDED', source_format: 'SHAPEFILE', skipped_total: 1, crs_evidence: 'FILE_METADATA_CONFIRMED_BY_UPLOADER' });
      expect(res.body.transform_note).toMatch(wkid === 7855 || wkid === 28355 ? /MGA grid coordinates/ : /Vicgrid coordinates/);
      expect(res.body.transform_note).toMatch(method === 'HELMERT_7P_EPSG_8048' ? /EPSG:8048/ : /No datum change/);
      const f = await h.call('GET', `/api/institution/connections/${res.body.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
      expect(f.status).toBe(200);
      expect(f.body.features).toHaveLength(3);
      for (const feat of f.body.features) {
        expect(nearestToTruth(feat.substriva.source_feature_id, feat.geometry.coordinates[0][0])).toBeLessThan(0.001);
        expect(feat.substriva.horizontal_datum).toBe('GDA2020');
      }
      const bowtie = f.body.features.find((x: { substriva: { source_feature_id: string } }) => x.substriva.source_feature_id === 'GB-2003');
      expect(bowtie.substriva.validation_flags).toContain('SELF_INTERSECTION');
      expect(f.body.features.find((x: { properties: { LAST_EDIT: string } }) => x.properties.LAST_EDIT === '2026-03-02').substriva.source_edited_at).toBe('2026-03-02');
    });
  }

  it('GeoPackage keeps full-length text attributes', async () => {
    const SQL = await initSqlJs();
    const layer = readGeoPackageLayer(openGeoPackage(SQL, fx('beds_mga2020_z55.gpkg')), 'garden_beds');
    const { res } = await upload('beds_mga2020_z55.gpkg', layer, 7855);
    expect(res.status, res.text).toBe(201);
    const f = await h.call('GET', `/api/institution/connections/${res.body.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
    const bed = f.body.features.find((x: { substriva: { source_feature_id: string } }) => x.substriva.source_feature_id === 'GB-2002');
    expect(String(bed.properties.NOTES)).toHaveLength(2000);           // display cap
    expect(bed.substriva.attribute_values_shortened).toBe(1);           // ... and it says so
  });

  it('refuses a declared CRS the coordinates cannot belong to', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const { res } = await upload('beds_mga2020_z55.shp.zip', layer, 7899);
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('GEOJSON_COORDINATES_IMPLAUSIBLE');
  });

  it('records an uploader-only declaration as such when the file had no .prj', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55_noprj.shp.zip'));
    expect(layer.crs.state).toBe('UNDETERMINED');
    const { res } = await upload('beds_mga2020_z55_noprj.shp.zip', layer, 7855);
    expect(res.status, res.text).toBe(201);
    expect(res.body.source_crs).toMatch(/\(declared by uploader\)$/);
    expect(res.body.import_record.crs_evidence).toBe('UPLOADER_DECLARATION');
  });
});

describe('no attribute is dropped silently', () => {
  it('stores ignored fields as a decision, and never sends them', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const mapping = suggestMapping(layer).map((m) => (m.source === 'NOTES' ? { ...m, action: 'IGNORE' as const } : m));
    const { body, res } = await upload('beds_mga2020_z55.shp.zip', layer, 7855, mapping);
    expect(res.status, res.text).toBe(201);
    expect(body.geojson.features.every((f) => !('NOTES' in f.properties))).toBe(true);
    expect(res.body.import_record.ignored_fields).toEqual(['NOTES']);
  });
  it('refuses an attribute the manifest does not account for', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const bytes = fx('beds_mga2020_z55.shp.zip');
    const body = buildUploadRequest(layer, { declaredWkid: 7855, fromFileMetadata: true, mapping: suggestMapping(layer), displayName: 'x' },
      { name: 'x.zip', bytes: bytes.length, sha256: await sha256HexOf(bytes) });
    (body.geojson.features[0].properties as Record<string, unknown>).SMUGGLED = 'x';
    const r = await h.call('POST', '/api/institution/connections/geojson', 'alpha_admin', body);
    expect(r.status).toBe(422);
    expect(r.body.detail).toMatch(/SMUGGLED/);
  });
  it('refuses an ignored field that was sent anyway', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const mapping = suggestMapping(layer).map((m) => (m.source === 'NOTES' ? { ...m, action: 'IGNORE' as const } : m));
    const bytes = fx('beds_mga2020_z55.shp.zip');
    const body = buildUploadRequest(layer, { declaredWkid: 7855, fromFileMetadata: true, mapping, displayName: 'x' },
      { name: 'x.zip', bytes: bytes.length, sha256: await sha256HexOf(bytes) });
    (body.geojson.features[0].properties as Record<string, unknown>).NOTES = 'should not be here';
    const r = await h.call('POST', '/api/institution/connections/geojson', 'alpha_admin', body);
    expect(r.status).toBe(422);
    expect(r.body.detail).toMatch(/NOTES.*ignored/);
  });
});

describe('roles and tenants', () => {
  it('a contributor cannot add a source', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const { res } = await upload('beds_mga2020_z55.shp.zip', layer, 7855, undefined, 'alpha_ops');
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('CAPABILITY_REQUIRED');
  });
  it("another organisation cannot see or read an organisation's upload", async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const { res } = await upload('beds_mga2020_z55.shp.zip', layer, 7855);
    const other = await h.call('GET', `/api/institution/connections/${res.body.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'beta_admin');
    expect(other.status).toBe(404);
    const list = await h.call('GET', '/api/institution/connections', 'beta_admin');
    expect(list.text).not.toContain(res.body.id);
  });
  it('audits the upload with the file fingerprint and mapping counts', async () => {
    const layer = await readShapefileZip(fx('beds_vicgrid94.shp.zip'));
    const { res } = await upload('beds_vicgrid94.shp.zip', layer, 3111);
    const a = h.sql.prepare("SELECT security_context FROM partner_audit_log WHERE action = 'GIS_SNAPSHOT_UPLOADED' AND record_id = ?").get(res.body.id) as { security_context: string };
    const ctx = JSON.parse(a.security_context);
    expect(ctx).toMatchObject({ source_format: 'SHAPEFILE', projection_step: 'INVERSE_LCC_VICGRID', fields_retained: 6, fields_ignored: 0, skipped_in_browser: 1 });
    expect(ctx.file_sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('import record read path', () => {
  it('reads the import record from the snapshot prefix, identical to a full parse', async () => {
    const { snapshotImportRecord } = await import('../src/institution/gis');
    const row = h.sql.prepare("SELECT * FROM org_gis_connections WHERE kind = 'GEOJSON_SNAPSHOT' AND snapshot_geojson LIKE '{\"type\":\"FeatureCollection\",\"substriva_import\":%' LIMIT 1").get() as Record<string, unknown>;
    const fast = snapshotImportRecord(row as never);
    const full = (JSON.parse(String(row.snapshot_geojson)) as { substriva_import: unknown }).substriva_import;
    expect(fast).toEqual(full);
    expect(snapshotImportRecord({ ...(row as object), snapshot_geojson: '{"type":"FeatureCollection","features":[]}' } as never)).toBeNull();
  });
});
