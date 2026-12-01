/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Workspace export, Vicmap parcel search and the full council-officer journey through the real router:
 *   import file -> managed area from a feature -> record with evidence -> self-approval refused -> review ->
 *   publish refused without grant -> publish with grant -> export shows exactly what is published and unknown.
 * The Vicmap service is simulated: tests assert exactly what Substriva would send it. ALL DATA IS SYNTHETIC.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { pilotHarness } from './helpers/pilot_harness';
import { fixtureFetch, PILOT_BBOX } from './fixtures/pilot/council';
import { readShapefileZip } from '../src/import/shapefile';
import { suggestMapping } from '../src/import/schema';
import { buildUploadRequest } from '../src/import/upload';
import { sha256HexOf } from '../src/import/model';
import { parseParcelQuery, parcelFilter, VICMAP_WFS } from '../src/institution/parcels';
import { readGeoJson } from '../src/import/geojson';

const VICMAP_LOG: string[] = [];
let parcelMode: 'ok' | 'swapped' | 'wrong-crs' | 'redirect' = 'ok';
const PARCEL_RING = [[145.2140, -37.7781], [145.2146, -37.7781], [145.2146, -37.7786], [145.2140, -37.7786], [145.2140, -37.7781]];
async function fetcher(input: string, init?: RequestInit): Promise<Response> {
  if (!input.startsWith(VICMAP_WFS)) return fixtureFetch(input, init);
  VICMAP_LOG.push(input);
  if (parcelMode === 'redirect') return new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } });
  const ring = parcelMode === 'swapped' ? PARCEL_RING.map(([x, y]) => [y, x]) : PARCEL_RING;
  const body = {
    type: 'FeatureCollection', numberMatched: 1,
    crs: { type: 'name', properties: { name: parcelMode === 'wrong-crs' ? 'urn:ogc:def:crs:EPSG::3111' : 'urn:ogc:def:crs:EPSG::7844' } },
    features: [{ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[ring]] },
      properties: { parcel_spi: '12\\LP12345', parcel_lot_number: '12', parcel_plan_number: 'LP12345', parcel_pfi: '999001',
                    parcel_status: 'A', parcel_crown_status: 'F', parv_horiz_pos_uncertainty: 0.5, parcel_ufi_created: '2025-11-02T00:00:00Z' } }],
  };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json;charset=UTF-8' } });
}

let h: Awaited<ReturnType<typeof pilotHarness>>;
let connectionId = '';
beforeAll(async () => {
  h = await pilotHarness({ fetchUpstream: fetcher, env: { VICMAP_PARCEL_SEARCH: 'enabled' } });
  const bytes = new Uint8Array(readFileSync('tests/fixtures/import/beds_mga2020_z55.shp.zip'));
  const layer = await readShapefileZip(bytes);
  const body = buildUploadRequest(layer, { declaredWkid: 7855, fromFileMetadata: true, mapping: suggestMapping(layer), displayName: 'Garden beds (TEST)' },
    { name: 'beds.zip', bytes: bytes.length, sha256: await sha256HexOf(bytes) });
  const r = await h.call('POST', '/api/institution/connections/geojson', 'alpha_admin', body);
  expect(r.status, r.text).toBe(201);
  connectionId = r.body.id;
});

describe('parcel query parsing and filter construction', () => {
  it('recognises SPI, lot on plan and plan forms', () => {
    expect(parseParcelQuery('12\\LP12345')).toEqual({ kind: 'SPI', spi: '12\\LP12345' });
    expect(parseParcelQuery('12/lp12345')).toEqual({ kind: 'SPI', spi: '12\\LP12345' });
    expect(parseParcelQuery('CA12~3\\PP3456')).toEqual({ kind: 'SPI', spi: 'CA12~3\\PP3456' });
    expect(parseParcelQuery('Lot 12 LP12345')).toEqual({ kind: 'LOT_PLAN', lot: '12', plan: 'LP12345' });
    expect(parseParcelQuery('12 on PS 612345')).toEqual({ kind: 'LOT_PLAN', lot: '12', plan: 'PS612345' });
    expect(parseParcelQuery('LP12345 lot 12')).toEqual({ kind: 'LOT_PLAN', lot: '12', plan: 'LP12345' });
    expect(parseParcelQuery('PS612345')).toEqual({ kind: 'PLAN', plan: 'PS612345' });
  });
  it('refuses anything that could reach the filter as syntax', () => {
    for (const bad of ["12\\LP1' OR '1'='1", 'LP12345; DROP', "') OR 1=1--", 'INCLUDE', '12\\LP12345)', '<script>']) {
      expect(parseParcelQuery(bad), bad).toBeNull();
    }
    expect(parcelFilter({ kind: 'LOT_PLAN', lot: '12', plan: 'LP12345' })).toBe("parcel_plan_number='LP12345' AND parcel_lot_number='12'");
  });
});

describe('parcel search through the API', () => {
  it('is off unless the deployment enables it', async () => {
    const off = await pilotHarness({ fetchUpstream: fetcher });
    const r = await off.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_ro');
    expect(r.status).toBe(503);
    expect(r.body.error).toBe('PARCEL_SEARCH_NOT_ENABLED');
  });
  it('queries only the fixed Vicmap layer, GDA2020, with a quoted filter', async () => {
    VICMAP_LOG.length = 0;
    parcelMode = 'ok';
    const r = await h.call('GET', '/api/institution/parcels?q=Lot%2012%20LP12345', 'alpha_ro');
    expect(r.status, r.text).toBe(200);
    expect(VICMAP_LOG).toHaveLength(1);
    const u = new URL(VICMAP_LOG[0]);
    expect(`${u.origin}${u.pathname}`).toBe(VICMAP_WFS);
    expect(u.searchParams.get('typeNames')).toBe('open-data-platform:v_parcel_mp');
    expect(u.searchParams.get('srsName')).toBe('EPSG:7844');
    expect(u.searchParams.get('cql_filter')).toBe("parcel_plan_number='LP12345' AND parcel_lot_number='12'");
  });
  it('returns the parcel with its source, and management as UNKNOWN', async () => {
    const r = await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_ro');
    expect(r.body.dataset).toMatchObject({ licence: 'CC BY 4.0', layer: 'open-data-platform:v_parcel_mp' });
    const p = r.body.parcels[0];
    expect(p).toMatchObject({ spi: '12\\LP12345', lot: '12', plan: 'LP12345', horizontal_uncertainty_m: 0.5, source_version_at: '2025-11-02T00:00:00Z' });
    expect(p.management.state).toBe('UNKNOWN');
    expect(p.management.statement).toMatch(/does not establish who manages the land/);
    expect(p.geometry_sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('refuses swapped axes, an unrequested CRS and redirects rather than drawing them', async () => {
    parcelMode = 'swapped';
    expect((await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_ro')).body.parcels).toEqual([]);
    parcelMode = 'wrong-crs';
    expect((await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_ro')).body.error).toBe('SOURCE_IGNORED_REQUESTED_CRS');
    parcelMode = 'redirect';
    expect((await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_ro')).body.error).toBe('UPSTREAM_REDIRECT_REFUSED');
    parcelMode = 'ok';
  });
  it('finds the parcel containing a point, and refuses points outside Victoria', async () => {
    const r = await h.call('GET', '/api/institution/parcels/at?lon=145.2143&lat=-37.7783', 'alpha_ro');
    expect(r.body.parcels).toHaveLength(1);
    const miss = await h.call('GET', '/api/institution/parcels/at?lon=145.2160&lat=-37.7783', 'alpha_ro');
    expect(miss.body.parcels).toHaveLength(0);
    expect((await h.call('GET', '/api/institution/parcels/at?lon=151.2&lat=-33.8', 'alpha_ro')).status).toBe(422);
  });
  it('requires sign-in', async () => {
    expect((await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', null)).status).toBe(401);
  });
  it('address search stays off until its layer is verified', async () => {
    expect((await h.call('GET', '/api/institution/addresses?q=10%20Example%20St', 'alpha_ro')).body.error).toBe('ADDRESS_SEARCH_NOT_ENABLED');
  });
});

describe('council officer journey, end to end', () => {
  let siteId = '';
  let submissionId = '';
  it('turns an imported feature into a managed area without redrawing it', async () => {
    const r = await h.call('POST', '/api/institution/sites/from-feature', 'alpha_admin',
      { connection_id: connectionId, source_feature_id: 'GB-2001', name: 'Front bed (TEST)', slug: 'front-bed-test', site_kind: 'GARDEN_BED' });
    expect(r.status, r.text).toBe(201);
    siteId = r.body.site_id;
  });
  it('the parcel search now reports the organisation record nearby, still with management UNKNOWN', async () => {
    const r = await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_ro');
    expect(r.body.parcels[0].substriva_records).toMatchObject({ state: 'ORGANISATION_RECORDS_NEARBY', sites: [{ site_id: siteId, basis: 'LINKED_UPLOADED_FEATURE' }] });
    expect(r.body.parcels[0].management.state).toBe('UNKNOWN');
  });
  it('before any record, the export says UNKNOWN / NO CURRENT EVIDENCE and carries the demonstration notice', async () => {
    const r = await h.call('GET', '/api/institution/export/workspace?format=geojson', 'alpha_rev');
    expect(r.status, r.text).toBe(200);
    expect(r.headers.get('content-disposition')).toMatch(/attachment; filename="substriva-workspace-2026-10-06\.geojson"/);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const site = r.body.features.find((f: { properties: { substriva_site_id: string } }) => f.properties.substriva_site_id === siteId);
    expect(site.properties).toMatchObject({ evidence_status: 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD', geometry_class: 'LINKED_UPLOADED_FEATURE',
      demonstration_notice: 'REPRESENTATIVE DEMONSTRATION — NOT AN OFFICIAL COUNCIL RECORD', storage_crs: 'EPSG:7844', classification: 'CONFIDENTIAL - ORGANISATION INTERNAL' });
    expect(site.properties.evidence_status_meaning).toMatch(/never means safe, clear, untreated/);
    expect(site.geometry.type).toBe('Polygon');
    expect(r.body.substriva_export.coordinates).toMatch(/Not RFC 7946/);
  });
  it('a contributor records an activity with an evidence fingerprint; it stays private', async () => {
    const r = await h.call('POST', '/api/institution/submissions', 'alpha_ops', {
      site_id: siteId, event_type: 'MULCH_REPLACEMENT', summary: 'Mulch replaced across the front bed (TEST)', occurred_from: '2026-09-30',
      date_precision: 'DAY', evidence_class: 'DOCUMENT', known: ['Works order records mulch replacement'], unknown: ['Depth of mulch applied'],
      sources: [{ source_id: 'src_test_wo_1', role: 'PRIMARY', title: 'Works order WO-123 (TEST)', content_sha256: 'a'.repeat(64), retrieved_at: '2026-10-01T00:00:00Z' }] });
    expect(r.status, r.text).toBe(201);
    submissionId = r.body.submission_id;
    const pub = await h.call('GET', '/api/institution/sites/' + siteId + '/evidence', 'beta_admin');
    expect(pub.status).toBe(404);
  });
  it('the contributor cannot approve their own record', async () => {
    const r = await h.call('POST', `/api/institution/submissions/${submissionId}/review`, 'alpha_ops', { decision: 'APPROVE' });
    expect(r.status).toBe(403);
  });
  it('an admin reviews it, but cannot publish without a publisher grant', async () => {
    expect((await h.call('POST', `/api/institution/submissions/${submissionId}/review`, 'alpha_admin', { decision: 'APPROVE' })).status).toBe(201);
    const p = await h.call('POST', `/api/institution/submissions/${submissionId}/publish`, 'alpha_admin', {});
    expect(p.status).toBe(403);
    expect(p.body.error).toBe('PUBLISHER_GRANT_REQUIRED');
  });
  it('the granted publisher publishes; the export now shows the published record', async () => {
    expect((await h.call('POST', `/api/institution/submissions/${submissionId}/publish`, 'alpha_rev', {})).status).toBe(201);
    const r = await h.call('GET', '/api/institution/export/workspace?format=geojson', 'alpha_rev');
    const site = r.body.features.find((f: { properties: { substriva_site_id: string } }) => f.properties.substriva_site_id === siteId);
    expect(site.properties).toMatchObject({ evidence_status: 'PUBLISHED_RECORDS', published_record_count: 1, latest_record_type: 'MULCH_REPLACEMENT',
      latest_record_provenance: 'LAND_MANAGER_SUPPLIED', evidence_status_meaning: null });
  });
  it('the export re-imports through Substriva’s own reader (round trip)', async () => {
    const r = await h.call('GET', '/api/institution/export/workspace?format=geojson', 'alpha_rev');
    const layer = readGeoJson(r.text);
    expect(layer.features.length).toBeGreaterThan(0);
    expect(layer.fields.map((f) => f.name)).toContain('evidence_status');
  });
});

describe('export: format, roles, tenants, injection', () => {
  it('CSV carries WKT, classification and the demonstration notice on every row', async () => {
    const r = await h.call('GET', '/api/institution/export/workspace?format=csv', 'alpha_rev');
    expect(r.headers.get('content-type')).toMatch(/text\/csv/);
    const rows = r.text.trim().split('\r\n');
    expect(rows[0]).toMatch(/,wkt$/);
    for (const row of rows.slice(1)) {
      expect(row).toContain('CONFIDENTIAL - ORGANISATION INTERNAL');
      expect(row).toContain('REPRESENTATIVE DEMONSTRATION');
    }
    expect(r.text).toMatch(/POLYGON \(\(145\.21/);
  });
  it('neutralises spreadsheet formulas in text but not in numbers', async () => {
    await h.call('POST', '/api/institution/sites', 'alpha_admin', { slug: 'formula-test', name: '=HYPERLINK("http://x.invalid")', site_kind: 'RESERVE' });
    const r = await h.call('GET', '/api/institution/export/workspace?format=csv', 'alpha_rev');
    expect(r.text).toContain(`"'=HYPERLINK(""http://x.invalid"")"`);
    expect(r.text).not.toMatch(/'-37\./);
  });
  it('requires the EXPORT capability', async () => {
    const r = await h.call('GET', '/api/institution/export/workspace', 'alpha_ro');
    expect(r.status).toBe(403);
  });
  it("never includes another organisation's areas", async () => {
    const r = await h.call('GET', '/api/institution/export/workspace?format=geojson', 'beta_admin');
    expect(r.status).toBe(200);
    expect(r.text).not.toContain('Front bed (TEST)');
    expect(r.body.substriva_export.organisation.id).toBe('org_test_beta');
  });
  it('is audited', () => {
    const n = h.sql.prepare("SELECT COUNT(*) AS n FROM partner_audit_log WHERE action = 'WORKSPACE_EXPORTED' AND organisation_id = 'org_test_alpha'").get() as { n: number };
    expect(n.n).toBeGreaterThan(0);
  });
  it('a production deployment does not label real records as demonstration', async () => {
    const prod = await pilotHarness({ fetchUpstream: fetcher, environment: null });
    const r = await prod.call('GET', '/api/institution/export/workspace?format=geojson', 'alpha_rev');
    expect(r.body.substriva_export.demonstration_notice).toBeNull();
    void PILOT_BBOX;
  });
});
