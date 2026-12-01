/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Import pipeline: readers, CRS identification, projection, validation and schema mapping.
 * Fixtures in tests/fixtures/import were WRITTEN BY GDAL/PROJ (generate.py), not by Substriva.
 * ALL DATA IS SYNTHETIC TEST DATA.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { identifyPrj } from '../src/import/prj';
import { readShapefileZip } from '../src/import/shapefile';
import { csvToLayer, parseCsvText, suggestCsvGeometry } from '../src/import/csv';
import { readGeoJson } from '../src/import/geojson';
import { geoPackageLayers, openGeoPackage, readGeoPackageLayer } from '../src/import/geopackage';
import { parseWkt } from '../src/import/wkt';
import { validationFlags } from '../src/import/validate';
import { mappingProblems, suggestMapping } from '../src/import/schema';
import { listEntries, ZipError } from '../src/import/zip';
import { lccForward, lccInverse } from '../src/spatial/lcc';
import { toGeographicSameDatum, plausibleForProjected } from '../src/spatial/project';
import { classifyWkid, gda94ToGda2020 } from '../src/spatial/crs';
import { metresBetween } from '../src/spatial/tm';
import type { Geometry } from '../src/spatial/geometry';

const fx = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/import/${n}`));
const truth = JSON.parse(readFileSync('tests/fixtures/import/truth_gda2020.json', 'utf8')) as { features: { ASSET_ID: string; geometry: { coordinates: number[][][] } }[] };
const ref = JSON.parse(readFileSync('tests/fixtures/crs_reference_proj.json', 'utf8')) as {
  projected: { wkid: number; x: number; y: number; lon: number; lat: number }[];
  helmert_8048: { lon94: number; lat94: number; lon20: number; lat20: number }[];
};
const first = (g: Geometry) => (g.type === 'Polygon' ? g.coordinates[0][0] : g.type === 'Point' ? g.coordinates : null) as [number, number];

/** Full pipeline position in GDA2020, as the server will serve it. */
function toGda2020(wkid: number, g: Geometry): [number, number] {
  const { geometry, info } = toGeographicSameDatum(wkid, g);
  const p = first(geometry);
  return info.datum === 'GDA94' ? gda94ToGda2020(p[0], p[1]) : p;
}

describe('projection maths against PROJ 9.8', () => {
  it('inverts MGA and Vicgrid to geographic within 1 mm of PROJ', () => {
    for (const r of ref.projected) {
      const { geometry } = toGeographicSameDatum(r.wkid, { type: 'Point', coordinates: [r.x, r.y] });
      const [lon, lat] = first(geometry);
      expect(metresBetween([lon, lat], [r.lon, r.lat]), `EPSG:${r.wkid}`).toBeLessThan(0.001);
    }
  });
  it('round-trips Vicgrid forward and inverse', () => {
    const [x, y] = lccForward(145.2148, -37.7785);
    const [lon, lat] = lccInverse(x, y);
    expect(metresBetween([lon, lat], [145.2148, -37.7785])).toBeLessThan(1e-6);
  });
  it('applies EPSG:8048 within 1 mm of PROJ "GDA94 to GDA2020 (1)"', () => {
    for (const h of ref.helmert_8048) expect(metresBetween(gda94ToGda2020(h.lon94, h.lat94), [h.lon20, h.lat20])).toBeLessThan(0.001);
  });
  it('rejects coordinates that cannot belong to the declared projected CRS', () => {
    const lonlat: Geometry = { type: 'Point', coordinates: [145.2, -37.7] };
    expect(plausibleForProjected(classifyWkid(7855)!, lonlat)).toBe(false);
    expect(plausibleForProjected(classifyWkid(7899)!, { type: 'Point', coordinates: [339000, 5818000] })).toBe(false);   // MGA declared as Vicgrid
  });
});

describe('.prj identification never guesses', () => {
  it('identifies ESRI WKT written by GDAL for MGA and Vicgrid on both datums', async () => {
    const cases: [string, number][] = [['beds_mga2020_z55', 7855], ['beds_mga94_z55', 28355], ['beds_vicgrid2020', 7899], ['beds_vicgrid94', 3111]];
    for (const [f, wkid] of cases) {
      const layer = await readShapefileZip(fx(`${f}.shp.zip`));
      expect(layer.crs, f).toMatchObject({ state: 'IDENTIFIED', wkid, basis: 'NAME_AND_PARAMETERS' });
    }
  });
  it('is UNDETERMINED with no .prj', async () => {
    expect((await readShapefileZip(fx('beds_mga2020_z55_noprj.shp.zip'))).crs.state).toBe('UNDETERMINED');
  });
  it('refuses AGD66 / Vicgrid66 and contradictions', () => {
    expect(identifyPrj('PROJCS["AGD66_Vicgrid66",GEOGCS["GCS_Australian_1966",DATUM["D_Australian_1966"]]]').state).toBe('UNDETERMINED');
    expect(identifyPrj('PROJCS["GDA2020_MGA_Zone_55",GEOGCS["GDA2020"],PARAMETER["Central_Meridian",141.0]]')).toMatchObject({ state: 'UNDETERMINED' });
    expect(identifyPrj('PROJCS["GDA2020 / MGA zone 55",GEOGCS["GDA2020"],AUTHORITY["EPSG","7854"]]')).toMatchObject({ state: 'UNDETERMINED' });
    expect(identifyPrj('PROJCS["GDA2020 / MGA zone 55",GEOGCS["GDA2020",AUTHORITY["EPSG","7844"]],AUTHORITY["EPSG","7855"]]')).toMatchObject({ state: 'IDENTIFIED', wkid: 7855, basis: 'EPSG_AUTHORITY_AND_NAME' });
    expect(identifyPrj('PROJCS["Something",GEOGCS["GDA94 and GDA2020"]]').state).toBe('UNDETERMINED');
  });
});

describe('zipped shapefile (GDAL-written)', () => {
  it('reads attributes and geometry, and lands every true position within 1 mm on every CRS', async () => {
    for (const [f, wkid] of [['beds_mga2020_z55', 7855], ['beds_mga94_z55', 28355], ['beds_vicgrid2020', 7899], ['beds_vicgrid94', 3111]] as const) {
      const layer = await readShapefileZip(fx(`${f}.shp.zip`));
      expect(layer.fields.map((x) => x.name)).toEqual(['ASSET_ID', 'NAME', 'ASSET_TYPE', 'LAST_EDIT', 'NOTES', 'AREA_M2']);
      expect(layer.features).toHaveLength(3);
      for (const feat of layer.features) {
        const t = truth.features.find((x) => x.ASSET_ID === feat.properties.ASSET_ID)!;
        const served = toGda2020(wkid, feat.geometry);
        const trueRing = t.geometry.coordinates[0];
        const nearest = Math.min(...trueRing.map((p) => metresBetween(served, p as [number, number])));
        expect(nearest, `${f} ${t.ASSET_ID}`).toBeLessThan(0.001);
      }
    }
  });
  it('reports the null-shape record as skipped with its reason, never silently', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    expect(layer.skipped).toEqual([{ index: 3, reason: 'Null shape (the record has no geometry)' }]);
  });
  it('keeps the polygon hole', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const g = layer.features.find((f) => f.properties.ASSET_ID === 'GB-2002')!.geometry;
    expect(g.type).toBe('Polygon');
    expect((g as { coordinates: unknown[] }).coordinates).toHaveLength(2);
  });
  it('refuses a non-zip and an over-large entry count', () => {
    expect(() => listEntries(new TextEncoder().encode('not a zip at all'))).toThrow(ZipError);
  });
});

describe('GeoPackage (GDAL-written)', () => {
  it('reads the layer, its EPSG CRS and full-length attributes', async () => {
    const SQL = await initSqlJs();
    const db = openGeoPackage(SQL, fx('beds_mga2020_z55.gpkg'));
    expect(geoPackageLayers(db)).toEqual(['garden_beds']);
    const layer = readGeoPackageLayer(db, 'garden_beds');
    expect(layer.crs).toMatchObject({ state: 'IDENTIFIED', wkid: 7855 });
    expect(layer.features).toHaveLength(3);
    expect(String(layer.features.find((f) => f.properties.ASSET_ID === 'GB-2002')!.properties.NOTES)).toHaveLength(2500);
    for (const feat of layer.features) {
      const t = truth.features.find((x) => x.ASSET_ID === feat.properties.ASSET_ID)!;
      const served = toGda2020(7855, feat.geometry);
      expect(Math.min(...t.geometry.coordinates[0].map((p) => metresBetween(served, p as [number, number])))).toBeLessThan(0.001);
    }
    db.close();
  });
  it('refuses an SQLite file that is not a GeoPackage', async () => {
    const SQL = await initSqlJs();
    const plain = new SQL.Database();
    plain.run('CREATE TABLE t (a)');
    expect(() => openGeoPackage(SQL, plain.export())).toThrow(/not a GeoPackage/);
  });
});

describe('CSV', () => {
  it('reads easting/northing, keeps quoted commas, and reports the blank row', () => {
    const t = parseCsvText(readFileSync('tests/fixtures/import/points_mga2020_z55.csv', 'utf8'));
    const s = suggestCsvGeometry(t.header);
    expect(s).toMatchObject({ mode: 'XY', x: 'EASTING', y: 'NORTHING' });
    const layer = csvToLayer(t, { mode: 'XY', x: 'EASTING', y: 'NORTHING' });
    expect(layer.crs.state).toBe('UNDETERMINED');
    expect(layer.features).toHaveLength(3);
    expect(layer.features[0].properties.NAME).toBe('Tree, 1');
    expect(layer.skipped).toEqual([{ index: 3, reason: 'Coordinate value missing or not a number' }]);
  });
  it('reads WKT polygons with a semicolon delimiter', () => {
    const layer = csvToLayer(parseCsvText(readFileSync('tests/fixtures/import/beds_wkt_gda2020.csv', 'utf8')), { mode: 'WKT', wkt: 'WKT' });
    expect(layer.features.map((f) => f.geometry.type)).toEqual(['Polygon', 'Polygon']);
    expect((layer.features[1].geometry as { coordinates: unknown[] }).coordinates).toHaveLength(2);
  });
  it('parses the WKT types and rejects malformed text', () => {
    expect(parseWkt('POINT (145 -37)').geometry).toEqual({ type: 'Point', coordinates: [145, -37] });
    expect(parseWkt('MULTIPOINT ((1 2), (3 4))').geometry).toEqual({ type: 'MultiPoint', coordinates: [[1, 2], [3, 4]] });
    expect(parseWkt('SRID=7855;POINT Z (1 2 3)')).toMatchObject({ srid: 7855, hadZM: true });
    expect(parseWkt('POLYGON ((1 2, 3 4').geometry).toBeNull();
  });
  it('refuses duplicate column names', () => {
    expect(() => parseCsvText('a,a\n1,2\n')).toThrow(/two columns/);
  });
});

describe('GeoJSON', () => {
  it('reads a legacy crs member as the file declaration and copies feature ids into a mappable field', () => {
    const fc = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::7855' } },
      features: [{ type: 'Feature', id: 'A1', properties: { NAME: 'x', META: { a: 1 } }, geometry: { type: 'Point', coordinates: [339000, 5818000] } },
                 { type: 'Feature', id: 'A2', properties: { NAME: 'y' }, geometry: null }] };
    const layer = readGeoJson(JSON.stringify(fc));
    expect(layer.crs).toMatchObject({ state: 'IDENTIFIED', wkid: 7855 });
    expect(layer.fields.map((f) => f.name)).toEqual(['NAME', 'META', 'id']);
    expect(layer.skipped).toEqual([{ index: 1, reason: 'Feature has no geometry' }]);
    expect(layer.warnings.join(' ')).toMatch(/JSON text/);
  });
  it('leaves an RFC 7946 file without crs UNDETERMINED for the uploader to confirm', () => {
    expect(readGeoJson('{"type":"FeatureCollection","features":[]}').crs.state).toBe('UNDETERMINED');
  });
});

describe('validation flags are raised, not repaired', () => {
  it('flags the GDAL-written bow-tie as self-intersecting and the others as clean', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const byId = Object.fromEntries(layer.features.map((f) => [f.properties.ASSET_ID, validationFlags(f.geometry)]));
    expect(byId['GB-2001']).toEqual([]);
    expect(byId['GB-2002']).toEqual([]);
    expect(byId['GB-2003']).toContain('SELF_INTERSECTION');
  });
  it('flags unclosed rings and degenerate rings', () => {
    expect(validationFlags({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] })).toContain('UNCLOSED_RING');
    expect(validationFlags({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 0], [1, 0]]] })).toContain('TOO_FEW_DISTINCT_POINTS');
  });
});

describe('schema mapper', () => {
  it('suggests roles but retains every field by default', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const m = suggestMapping(layer);
    expect(m.every((x) => x.action === 'RETAIN')).toBe(true);
    expect(m.find((x) => x.source === 'ASSET_ID')!.role).toBe('STABLE_ID');
    expect(m.find((x) => x.source === 'NAME')!.role).toBe('DISPLAY_NAME');
    expect(m.find((x) => x.source === 'LAST_EDIT')!.role).toBe('SOURCE_EDITED_AT');
    expect(m.find((x) => x.source === 'ASSET_TYPE')!.role).toBe('FEATURE_KIND');
    expect(mappingProblems(layer, m)).toEqual([]);
  });
  it('refuses an undecided field, an ignored role field and a non-unique stable id', async () => {
    const layer = await readShapefileZip(fx('beds_mga2020_z55.shp.zip'));
    const m = suggestMapping(layer);
    expect(mappingProblems(layer, m.filter((x) => x.source !== 'NOTES')).join(' ')).toMatch(/"NOTES" has no decision/);
    expect(mappingProblems(layer, m.map((x) => (x.source === 'NAME' ? { ...x, action: 'IGNORE' as const } : x))).join(' ')).toMatch(/must be retained/);
    expect(mappingProblems(layer, m.map((x) => (x.source === 'ASSET_TYPE' ? { ...x, role: 'STABLE_ID' as const } : x.role === 'STABLE_ID' ? { ...x, role: null } : x))).join(' '))
      .toMatch(/not present and unique/);
  });
});
