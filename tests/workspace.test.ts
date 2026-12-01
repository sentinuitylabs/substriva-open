/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Council pilot workspace - acceptance through the real router, real migrations (0002-0010) and
 * RS256-signed Access JWTs. Upstream GIS and imagery are the synthetic fixtures in tests/fixtures/pilot.
 * ALL DATA IS SYNTHETIC TEST DATA.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { openD1 } from './helpers/d1_sqlite';
import { markEnvironment } from './helpers/environment_marker';
import { handleInstitution, type InstitutionEnv } from '../src/institution/router';
import { gda94ToGda2020 } from '../src/spatial/crs';
import { BEDS, GIS_HOST, IMAGERY_SECRET_NAME, IMAGERY_SECRET_VALUE, LAYER_GDA2020, LAYER_GDA94, LAYER_IGNORES_SR, LAYER_REDIRECT,
         LAYER_UNKNOWN_CRS, LAYER_WEBMERC, PILOT_BBOX, REQUEST_LOG, fixtureFetch, seedPilot } from './fixtures/pilot/council';

export const MIGRATIONS = ['0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
  '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity', '0009_source_versions_policies',
  '0010_council_workspace'].map((m) => `migrations/${m}.sql`);
const TEAM = 'https://substriva-test.cloudflareaccess.com';
const AUD = 'aud-test-0123456789abcdef0123';
const ORIGIN = 'https://substriva.test';
const NOW_MS = Date.parse('2026-10-06T01:00:00.000Z');
const NOW_S = Math.floor(NOW_MS / 1000);
const ISO = new Date(NOW_MS).toISOString();
type Json = ReturnType<typeof JSON.parse>;

const b64u = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');
let key: CryptoKey; let jwk: JsonWebKey & { kid: string };
async function as(user: string) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }));
  const p = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: NOW_S - 5, exp: NOW_S + 600, sub: `sub-${user}`, email: `${user}@test.invalid` }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(new Uint8Array(sig))}`;
}

let env: InstitutionEnv; let raw: ReturnType<typeof openD1>['raw'];
const deps = { now: () => NOW_MS, fetchJwks: async () => ({ keys: [jwk] }), fetchUpstream: fixtureFetch };
async function req(method: string, path: string, user: string | null, body?: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN };
  if (user) headers['cf-access-jwt-assertion'] = await as(user);
  return handleInstitution(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, deps);
}
async function call(method: string, path: string, user: string | null, body?: unknown) {
  const res = await req(method, path, user, body);
  const text = await res.text();
  return { status: res.status, text, body: (text ? JSON.parse(text) : null) as Json };
}

let gda2020: Json; let gda94: Json;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  key = pair.privateKey;
  jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'kid-1' };
  const db = openD1(MIGRATIONS);
  raw = db.raw;
  seedPilot(raw, TEAM, ISO);
  // This suite serves SYNTHETIC fixture imagery, which is only ever served by a deployment that declares itself
  // non-production and whose database carries the matching marker (src/institution/guards.ts).
  markEnvironment(raw, 'local');
  env = { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, BUILD_REF: 'test', SUBSTRIVA_ENV: 'local',
          [IMAGERY_SECRET_NAME]: IMAGERY_SECRET_VALUE };
});

describe('1-4 sign-in lands in the organisation workspace', () => {
  it('refuses without an Access token and shows nothing', async () => {
    const r = await call('GET', '/api/institution/workspace', null);
    expect(r.status).toBe(401);
    expect(r.text).not.toContain('TEST PILOT COUNCIL');
  });
  it('fails closed when Access is not configured', async () => {
    const saved = env.ACCESS_AUD;
    env.ACCESS_AUD = undefined;
    expect((await call('GET', '/api/institution/workspace', 'alpha_ops')).status).toBe(503);
    env.ACCESS_AUD = saved;
  });
  it('returns organisation, individual identity, role, pilot extent and imagery metadata', async () => {
    const r = await call('GET', '/api/institution/workspace', 'alpha_ops');
    expect(r.status).toBe(200);
    expect(r.body.organisation.name).toBe('TEST PILOT COUNCIL');
    expect(r.body.user.email).toBe('alpha_ops@test.invalid');
    expect(r.body.user.role).toBe('CONTRIBUTOR');
    expect(r.body.user.capabilities).not.toContain('MANAGE_SOURCES');
    expect(r.body.pilot.bbox).toEqual(PILOT_BBOX);
    expect(r.body.generalised_public_geometry).toBe('NOT_SERVED_IN_WORKSPACE');
    const img = r.body.imagery[0];
    expect(img).toMatchObject({ id: 'img_test_pilot_ortho', native_gsd_m: 0.075, capture_date: '2026-03-12', tile_max_zoom: 21, delivery: 'PROXY', test_fixture: true });
    expect(img.tile_url).toBe('/api/institution/imagery/img_test_pilot_ortho/{z}/{x}/{y}');
  });
  it('never puts the provider URL, secret name or secret value in what the browser receives', async () => {
    const r = await call('GET', '/api/institution/workspace', 'alpha_admin');
    expect(r.text).not.toContain(IMAGERY_SECRET_VALUE);
    expect(r.text).not.toContain(IMAGERY_SECRET_NAME);
    expect(r.text).not.toContain('imagery.pilot-council.example');
  });
  it('audits workspace opening', () => {
    const n = raw.prepare(`SELECT count(*) AS n FROM partner_audit_log WHERE action = 'WORKSPACE_OPENED' AND actor_user_id = 'usr_alpha_ops'`).get() as { n: number };
    expect(n.n).toBeGreaterThan(0);
  });
});

describe('6-9 imagery through the server-side proxy', () => {
  it('serves a tile with the credential added server-side', async () => {
    REQUEST_LOG.length = 0;
    const res = await req('GET', '/api/institution/imagery/img_test_pilot_ortho/21/1874650/1286000', 'alpha_ro');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([137, 80, 78, 71]);
    expect(REQUEST_LOG[0].headers['x-api-key']).toBe(IMAGERY_SECRET_VALUE);   // upstream got it; browser did not
    expect(REQUEST_LOG[0].url).not.toContain(IMAGERY_SECRET_VALUE);
  });
  it('refuses zooms beyond the provider tiles (the browser enlarges instead, and says so)', async () => {
    expect((await req('GET', '/api/institution/imagery/img_test_pilot_ortho/22/3749300/2572000', 'alpha_ro')).status).toBe(404);
  });
  it('rejects malformed tile coordinates', async () => {
    expect((await req('GET', '/api/institution/imagery/img_test_pilot_ortho/21/abc/1', 'alpha_ro')).status).toBe(400);
  });
});

describe('10-13 read-only council GIS overlay', () => {
  it('only an organisation admin can connect a layer', async () => {
    const r = await call('POST', '/api/institution/connections/arcgis', 'alpha_ops', { url: LAYER_GDA2020 });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('CAPABILITY_REQUIRED');
  });
  it('connects a GDA2020 layer, reading its declared CRS', async () => {
    const r = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: `${LAYER_GDA2020}/`, display_name: 'Garden beds' });
    expect(r.status).toBe(201);
    gda2020 = r.body;
    expect(gda2020).toMatchObject({ kind: 'ARCGIS_FEATURE_LAYER', horizontal_datum: 'GDA2020', storage_crs: 'EPSG:7844',
      transform_method: 'PROJECTION_ONLY_SAME_DATUM', crs_declaration_basis: 'SOURCE_SERVICE_METADATA', access: 'READ_ONLY' });
    expect(gda2020.source_crs).toContain('EPSG:7855');
  });
  it('loads features for the viewport with source ids, edit dates and CRS provenance retained', async () => {
    const r = await call('GET', `/api/institution/connections/${gda2020.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
    expect(r.status).toBe(200);
    expect(r.body.features).toHaveLength(3);
    const f = r.body.features.find((x: Json) => x.substriva.source_feature_id === '101');
    expect(f.properties.ASSET_ID).toBe('GB-0101');
    expect(f.substriva).toMatchObject({ geometry_class: 'AUTHORITATIVE_SOURCE', source_global_id: BEDS[0].globalid,
      source_edited_at: '2026-08-14T03:00:00.000Z', horizontal_datum: 'GDA2020', positional_accuracy: 'NOT_STATED_BY_SOURCE' });
    expect(f.substriva.geometry_sha256).toMatch(/^[0-9a-f]{64}$/);
    // Esri clockwise ring -> GeoJSON polygon, coordinates unchanged (same datum).
    expect(f.geometry.type).toBe('Polygon');
    const ringIn = BEDS[0].ring.map((p) => p.map((v) => +v.toFixed(9)));
    const ringOut = (f.geometry.coordinates[0] as number[][]).map((p) => p.map((v) => +v.toFixed(9)));
    expect(new Set(ringOut.map(String))).toEqual(new Set(ringIn.map(String)));
  });
  it('transforms a GDA94 layer to GDA2020 by EPSG:8048 and says so', async () => {
    const c = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: LAYER_GDA94, display_name: 'Legacy beds' });
    expect(c.status).toBe(201);
    gda94 = c.body;
    expect(gda94).toMatchObject({ horizontal_datum: 'GDA94', storage_crs: 'EPSG:7844', transform_method: 'HELMERT_7P_EPSG_8048' });
    const r = await call('GET', `/api/institution/connections/${gda94.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
    const f = r.body.features.find((x: Json) => x.substriva.source_feature_id === '101');
    expect(f.substriva.horizontal_datum).toBe('GDA2020');
    expect(f.substriva.transform_note).toContain('EPSG:8048');
    // After the round trip GDA2020 -> GDA94 (fixture) -> GDA2020 (Substriva) the bed is back within 1 mm of truth.
    const truth = BEDS[0].ring[0];
    const got = (f.geometry.coordinates[0] as number[][]).reduce((best, p) => Math.min(best, Math.hypot((p[0] - truth[0]) * 88000, (p[1] - truth[1]) * 111000)), Infinity);
    expect(got).toBeLessThan(0.001);
  });
  it('keeps a Web Mercator layer as WGS 84 of unstated realisation, never relabelled GDA2020', async () => {
    const c = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: LAYER_WEBMERC });
    expect(c.body).toMatchObject({ horizontal_datum: 'WGS84_UNSPECIFIED_REALISATION', storage_crs: 'EPSG:4326' });
    const r = await call('GET', `/api/institution/connections/${c.body.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
    expect(r.body.features[0].substriva.horizontal_datum).toBe('WGS84_UNSPECIFIED_REALISATION');
    await call('POST', `/api/institution/connections/${c.body.id}/revoke`, 'alpha_admin', { reason: 'TEST: not needed' });
  });
  it('refuses a layer whose CRS it does not recognise rather than guessing', async () => {
    const r = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: LAYER_UNKNOWN_CRS });
    expect(r.body.error).toBe('SOURCE_CRS_UNRECOGNISED');
  });
  it('draws nothing when a service ignores the requested CRS', async () => {
    const c = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: LAYER_IGNORES_SR });
    const r = await call('GET', `/api/institution/connections/${c.body.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
    expect(r.status).toBe(502);
    expect(r.body.error).toBe('SOURCE_IGNORED_REQUESTED_CRS');
    await call('POST', `/api/institution/connections/${c.body.id}/revoke`, 'alpha_admin', { reason: 'TEST' });
  });
  it('refuses council-wide bounding boxes', async () => {
    const r = await call('GET', `/api/institution/connections/${gda2020.id}/features?bbox=144.5,-38.2,145.5,-37.5`, 'alpha_ro');
    expect(r.body.error).toBe('BBOX_TOO_LARGE');
  });
  it('only ever issued GET requests to the council service (read-only)', () => {
    const gis = REQUEST_LOG.filter((r) => r.url.includes(GIS_HOST));
    expect(gis.length).toBeGreaterThan(0);
    expect(gis.every((r) => r.method === 'GET')).toBe(true);
    expect(gis.some((r) => /applyEdits|addFeatures|updateFeatures|deleteFeatures/i.test(r.url))).toBe(false);
  });
  it('the database refuses any write-capable connection', () => {
    expect(() => raw.prepare(`UPDATE org_gis_connections SET access = 'READ_WRITE'`).run()).toThrow(/immutable/);
    expect(() => raw.prepare(`INSERT INTO org_gis_connections (connection_id, organisation_id, kind, display_name, layer_url, hostname,
      source_crs_label, crs_declaration_basis, horizontal_datum, storage_crs, transform_method, access, created_by, created_at, actor_kind)
      VALUES ('gis_x', 'org_test_alpha', 'ARCGIS_FEATURE_LAYER', 'x', 'https://${GIS_HOST}/a', '${GIS_HOST}', 'x', 'SOURCE_SERVICE_METADATA',
      'GDA2020', 'EPSG:7844', 'NONE_SAME_CRS', 'READ_WRITE', 'u', 'now', 'HUMAN')`).run()).toThrow(/CHECK/);
  });
});

describe('13-14 evidence against a council feature', () => {
  let siteId: string;
  it('a contributor cannot create a managed area', async () => {
    const r = await call('POST', '/api/institution/sites/from-feature', 'alpha_ops', { connection_id: gda2020.id, source_feature_id: '101', name: 'x', slug: 'x-bed', site_kind: 'GARDEN_BED' });
    expect(r.status).toBe(403);
  });
  it('an admin links a council feature to a managed area; the shape is referenced and fingerprinted, not copied', async () => {
    const r = await call('POST', '/api/institution/sites/from-feature', 'alpha_admin',
      { connection_id: gda2020.id, source_feature_id: '101', name: 'Entry garden bed', slug: 'test-entry-garden-bed', site_kind: 'GARDEN_BED' });
    expect(r.status).toBe(201);
    siteId = r.body.site_id;
    const geoms = raw.prepare('SELECT count(*) AS n FROM site_geometries WHERE site_id = ?').get(siteId) as { n: number };
    expect(geoms.n).toBe(0);
    const link = raw.prepare('SELECT * FROM org_site_feature_links WHERE site_id = ?').get(siteId) as Json;
    expect(link).toMatchObject({ source_feature_id: '101', source_global_id: BEDS[0].globalid, source_edited_at: '2026-08-14T03:00:00.000Z',
      storage_crs: 'EPSG:7844', geometry_sha256: r.body.geometry_sha256 });
    expect(() => raw.prepare('DELETE FROM org_site_feature_links').run()).toThrow(/append-only/);
  });
  it('evidence recorded through the existing capture -> review -> publish chain appears against that feature', async () => {
    const draft = { site_id: siteId, event_type: 'MULCH_REPLACEMENT', summary: 'TEST: mulch top-up, entry bed', occurred_from: '2026-09-01',
      date_precision: 'MONTH', evidence_class: 'DOCUMENT', known: ['works order issued'], unknown: ['mulch source', 'exact day'],
      sources: [{ source_id: 'src_test_wo', role: 'PRIMARY', title: 'TEST works order WO-1', retrieved_at: ISO }] };
    const sub = await call('POST', '/api/institution/submissions', 'alpha_ops', draft);
    expect(sub.status).toBe(201);
    expect((await call('POST', `/api/institution/submissions/${sub.body.submission_id}/review`, 'alpha_ops', { decision: 'APPROVE' })).status).toBe(403);
    expect((await call('POST', `/api/institution/submissions/${sub.body.submission_id}/review`, 'alpha_rev', { decision: 'APPROVE' })).status).toBe(201);
    expect((await call('POST', `/api/institution/submissions/${sub.body.submission_id}/publish`, 'alpha_rev')).status).toBe(201);
    const ev = await call('GET', `/api/institution/sites/${siteId}/evidence`, 'alpha_ro');
    expect(ev.body.events).toHaveLength(1);
    expect(ev.body.events[0]).toMatchObject({ event_type: 'MULCH_REPLACEMENT', provenance_class: 'LAND_MANAGER_SUPPLIED', unknown: ['mulch source', 'exact day'] });
    const ws = await call('GET', '/api/institution/workspace', 'alpha_ro');
    const site = ws.body.sites.find((s: Json) => s.site_id === siteId);
    expect(site.links[0]).toMatchObject({ connection_id: gda2020.id, source_feature_id: '101' });
    expect(site.geometries).toEqual([]);                          // no geometry copied, nothing generalised served
  });
});

describe('15 legacy and operational geometry keep honest CRS state', () => {
  it('a geometry stored before 0010 reads UNRECORDED, never assumed', async () => {
    const siteId = (raw.prepare(`SELECT site_id FROM sites WHERE slug = 'test-entry-garden-bed'`).get() as { site_id: string }).site_id;
    raw.prepare(`INSERT INTO site_geometries (geometry_id, site_id, geometry_class, provenance_class, geometry_type, geojson, bbox_west, bbox_south,
       bbox_east, bbox_north, source_id, published_at, published_by, publisher_kind, publisher_organisation_id, actor_kind)
       VALUES ('geom_test_legacy', ?, 'MANAGED_ASSET', 'LAND_MANAGER_SUPPLIED', 'Polygon', ?, 145.2146, -37.7784, 145.2148, -37.7782,
       'src_test', ?, 'usr_alpha_rev', 'ORGANISATION_PUBLISHER', 'org_test_alpha', 'HUMAN')`)
      .run(siteId, JSON.stringify({ type: 'Polygon', coordinates: [BEDS[0].ring] }), ISO);
    const ws = await call('GET', '/api/institution/workspace', 'alpha_ro');
    const g = ws.body.sites.find((s: Json) => s.site_id === siteId).geometries[0];
    expect(g.geometry_class).toBe('OPERATIONAL');
    expect(g.crs.state).toBe('UNRECORDED');
    expect(g.crs.horizontal_datum).toBeNull();
    expect(g.crs.transform_note).toMatch(/not recorded/i);
  });
});

describe('16-18 isolation, secrets and SSRF', () => {
  it('another organisation cannot see or use the first organisation\'s connections, imagery or records', async () => {
    const ws = await call('GET', '/api/institution/workspace', 'beta_admin');
    expect(ws.status).toBe(200);
    expect(ws.body.connections).toEqual([]);
    expect(ws.body.imagery).toEqual([]);
    expect(ws.body.sites).toEqual([]);
    expect(ws.text).not.toContain('TEST PILOT COUNCIL');
    expect((await call('GET', `/api/institution/connections/${gda2020.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'beta_admin')).status).toBe(404);
    expect((await req('GET', '/api/institution/imagery/img_test_pilot_ortho/21/1874650/1286000', 'beta_admin')).status).toBe(404);
    expect((await call('POST', `/api/institution/connections/${gda2020.id}/revoke`, 'beta_admin', { reason: 'hostile' })).status).toBe(404);
    const siteId = (raw.prepare(`SELECT site_id FROM sites WHERE slug = 'test-entry-garden-bed'`).get() as { site_id: string }).site_id;
    expect((await call('GET', `/api/institution/sites/${siteId}/evidence`, 'beta_admin')).status).toBe(404);
    expect((await call('POST', '/api/institution/sites/from-feature', 'beta_admin', { connection_id: gda2020.id, source_feature_id: '101', name: 'x', slug: 'hostile-x', site_kind: 'GARDEN_BED' })).status).toBe(404);
  });
  it('withdrawing a host approval stops existing connections on that host at once', async () => {
    raw.prepare(`DELETE FROM org_allowed_hosts WHERE organisation_id = 'org_test_alpha' AND hostname = ? AND purpose = 'GIS'`).run(GIS_HOST);
    const r = await call('GET', `/api/institution/connections/${gda2020.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
    expect(r.body.error).toBe('HOST_NOT_APPROVED_FOR_ORGANISATION');
    raw.prepare(`INSERT INTO org_allowed_hosts VALUES ('org_test_alpha', ?, 'GIS', 'test-provisioner', ?, 'TEST fixture host')`).run(GIS_HOST, ISO);
  });
  it('an organisation cannot connect to a host approved only for another organisation', async () => {
    const r = await call('POST', '/api/institution/connections/arcgis', 'beta_admin', { url: LAYER_GDA2020 });
    expect(r.body.error).toBe('HOST_NOT_APPROVED_FOR_ORGANISATION');
  });
  it.each([
    ['http://gis.pilot-council.example/arcgis/rest/services/A/FeatureServer/0', 'URL_HTTPS_REQUIRED'],
    ['https://169.254.169.254/arcgis/rest/services/A/FeatureServer/0', 'URL_HOST_NOT_ALLOWED'],
    ['https://127.0.0.1/arcgis/rest/services/A/FeatureServer/0', 'URL_HOST_NOT_ALLOWED'],
    ['https://[::1]/arcgis/rest/services/A/FeatureServer/0', 'URL_HOST_NOT_ALLOWED'],
    ['https://2130706433/arcgis/rest/services/A/FeatureServer/0', 'URL_HOST_NOT_ALLOWED'],
    ['https://localhost/arcgis/rest/services/A/FeatureServer/0', 'URL_HOST_NOT_ALLOWED'],
    ['https://gis.corp.internal/arcgis/rest/services/A/FeatureServer/0', 'URL_HOST_NOT_ALLOWED'],
    ['https://user:pw@gis.pilot-council.example/arcgis/rest/services/A/FeatureServer/0', 'URL_CREDENTIALS_NOT_ALLOWED'],
    ['https://gis.pilot-council.example:8443/arcgis/rest/services/A/FeatureServer/0', 'URL_PORT_NOT_ALLOWED'],
    ['https://gis.pilot-council.example/arcgis/rest/services/A/FeatureServer/0/query?where=1=1', 'URL_QUERY_NOT_ALLOWED'],
    ['https://gis.pilot-council.example/admin/secret', 'URL_NOT_AN_ARCGIS_LAYER'],
    ['https://evil.example/arcgis/rest/services/A/FeatureServer/0', 'HOST_NOT_APPROVED_FOR_ORGANISATION'],
  ])('refuses %s', async (url, code) => {
    REQUEST_LOG.length = 0;
    const r = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url });
    expect(r.body.error).toBe(code);
    expect(REQUEST_LOG).toHaveLength(0);                       // refused before any network request
  });
  it('refuses to follow a redirect from an approved host', async () => {
    const r = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: LAYER_REDIRECT });
    expect(r.body.error).toBe('UPSTREAM_REDIRECT_REFUSED');
    expect(REQUEST_LOG.some((x) => x.url.includes('169.254'))).toBe(false);
  });
  it('refuses a credential reference outside the organisation\'s own secret prefix', async () => {
    const r = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: LAYER_GDA2020, credential_secret_ref: 'ORGSECRET_ORG_TEST_BETA__TOKEN' });
    expect(r.body.error).toBe('CREDENTIAL_REFERENCE_INVALID');
  });
  it('rejects oversized request bodies', async () => {
    const r = await call('POST', '/api/institution/connections/arcgis', 'alpha_admin', { url: LAYER_GDA2020, pad: 'x'.repeat(70_000) });
    expect(r.status).toBe(413);
  });
});

describe('GeoJSON snapshot import', () => {
  const fc = { type: 'FeatureCollection', features: BEDS.map((b) => ({ type: 'Feature', properties: { ASSET_ID: b.asset, NAME: b.name }, geometry: { type: 'Polygon', coordinates: [b.ring] } })) };
  it('requires the uploader to declare the CRS', async () => {
    expect((await call('POST', '/api/institution/connections/geojson', 'alpha_admin', { geojson: fc })).body.error).toBe('DECLARED_CRS_REQUIRED');
  });
  it('refuses projected (MGA) coordinates instead of misplacing them', async () => {
    const mga = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [339000, 5818000] } }] };
    expect((await call('POST', '/api/institution/connections/geojson', 'alpha_admin', { geojson: mga, declared_crs: 'EPSG:7844' })).body.error).toBe('GEOJSON_NOT_LONLAT');
  });
  it('stores a declared GDA94 snapshot and serves it transformed with stable ids', async () => {
    const as94 = { ...fc, features: fc.features.map((f) => ({ ...f, geometry: { type: 'Polygon', coordinates: [f.geometry.coordinates[0].map(([x, y]) => {
      // invert the transform numerically so the served result can be compared with truth
      let gx = x, gy = y;
      for (let i = 0; i < 3; i++) { const [tx, ty] = gda94ToGda2020(gx, gy); gx += x - tx; gy += y - ty; }
      return [gx, gy];
    })] } })) };
    const c = await call('POST', '/api/institution/connections/geojson', 'alpha_admin', { geojson: as94, declared_crs: 'EPSG:4283', id_property: 'ASSET_ID', display_name: 'Beds export' });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ crs_declaration_basis: 'DECLARED_BY_UPLOADER', transform_method: 'HELMERT_7P_EPSG_8048', stable_ids: true });
    const r = await call('GET', `/api/institution/connections/${c.body.id}/features?bbox=${PILOT_BBOX.join(',')}`, 'alpha_ro');
    expect(r.body.features.map((f: Json) => f.substriva.source_feature_id).sort()).toEqual(['GB-0101', 'GB-0102', 'GB-0103']);
    const p = r.body.features.find((f: Json) => f.substriva.source_feature_id === 'GB-0101').geometry.coordinates[0][0];
    expect(Math.hypot((p[0] - BEDS[0].ring[0][0]) * 88000, (p[1] - BEDS[0].ring[0][1]) * 111000)).toBeLessThan(0.002);
  });
});

describe('migration twin', () => {
  it('the pending production copy is byte-identical to the bootstrap migration', () => {
    expect(readFileSync('migrations_pending/council_workspace.PROVISIONAL.sql', 'utf8')).toBe(readFileSync('migrations/0010_council_workspace.sql', 'utf8'));
  });
});
