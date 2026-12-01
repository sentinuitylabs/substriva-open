/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * PILOT ACCEPTANCE FIXTURE. ALL OF THIS IS SYNTHETIC TEST DATA.
 *
 * A fictional council ("TEST PILOT COUNCIL") has three garden beds inside the real PLM25 parcel
 * plm25.46147 (Park Orchards Pre School & Com Cntr, Manningham). The beds' "truth" is defined in
 * GDA2020. From that truth this module serves:
 *   - a mock ArcGIS FeatureServer layer in GDA2020 / MGA zone 55 (wkid 7855), answering outSR=7844
 *   - the SAME beds from a legacy GDA94 layer (wkid 28355), answering outSR=4283 with GDA94 coordinates
 *   - a Web Mercator layer (wkid 102100), answering outSR=4326
 *   - hostile endpoints: a redirect, an oversized body, a service that ignores outSR
 *   - synthetic 7.5 cm "imagery" tiles (beds drawn as mulch) behind a credential header
 * No real council data, imagery or credential is used anywhere.
 */
import { deflateSync } from 'node:zlib';
import { gda2020ToGda94 } from '../../../src/spatial/crs';
import { geographicToMga } from '../../../src/spatial/tm';

export const GIS_HOST = 'gis.pilot-council.example';
export const IMAGERY_HOST = 'imagery.pilot-council.example';
export const LAYER_GDA2020 = `https://${GIS_HOST}/arcgis/rest/services/OpenSpace/GardenBeds/FeatureServer/0`;
export const LAYER_GDA94 = `https://${GIS_HOST}/arcgis/rest/services/Legacy/GardenBeds94/FeatureServer/0`;
export const LAYER_WEBMERC = `https://${GIS_HOST}/arcgis/rest/services/Online/Trees/FeatureServer/0`;
export const LAYER_REDIRECT = `https://${GIS_HOST}/arcgis/rest/services/Bad/Redirect/FeatureServer/0`;
export const LAYER_IGNORES_SR = `https://${GIS_HOST}/arcgis/rest/services/Bad/IgnoresSR/FeatureServer/0`;
export const LAYER_UNKNOWN_CRS = `https://${GIS_HOST}/arcgis/rest/services/Bad/UnknownCRS/FeatureServer/0`;
export const IMAGERY_TEMPLATE = `https://${IMAGERY_HOST}/ortho/2026-03/{z}/{x}/{y}.png`;
/** Token-secured ArcGIS layer (staging acceptance): the token must never reach the browser. Beds offset 30 m east. */
export const LAYER_SECURED = `https://${GIS_HOST}/arcgis/rest/services/Secured/GardenBedsSecured/FeatureServer/0`;
export const GIS_TOKEN_SECRET_NAME = 'ORGSECRET_ORG_TEST_ALPHA__GIS_TOKEN';
export const GIS_TOKEN_VALUE = 'fixture-arcgis-token-NEVER-IN-BROWSER-91c2';
/** Simulated council edits to a bed's geometry (metres east/north), to exercise "source geometry CHANGED since linked". */
export const GEOMETRY_EDITS: Record<number, [number, number]> = {};
export function editBedGeometry(oid: number, dxMetres: number, dyMetres: number) { GEOMETRY_EDITS[oid] = [dxMetres, dyMetres]; }
export const IMAGERY_SECRET_NAME = 'ORGSECRET_ORG_TEST_ALPHA__PILOT_IMAGERY_KEY';
export const IMAGERY_SECRET_VALUE = 'fixture-imagery-key-NEVER-IN-BROWSER-7f3a';
export const PILOT_BBOX: [number, number, number, number] = [145.2137, -37.7792, 145.2159, -37.7779];
export const NATIVE_GSD_M = 0.075;

const LAT0 = -37.77835, LON0 = 145.21477;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180), MY = 110950;
const toLL = (dx: number, dy: number): [number, number] => [LON0 + dx / MX, LAT0 + dy / MY];
const rect = (cx: number, cy: number, w: number, h: number, rotDeg: number): [number, number][] => {
  const r = (rotDeg * Math.PI) / 180;
  const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) =>
    toLL(cx + x * Math.cos(r) - y * Math.sin(r), cy + x * Math.sin(r) + y * Math.cos(r)));
  return [...pts, pts[0]];
};
const ring = (cx: number, cy: number, radius: number, n = 12): [number, number][] => {
  const pts = Array.from({ length: n }, (_, i) => toLL(cx + radius * Math.cos((2 * Math.PI * i) / n), cy + radius * Math.sin((2 * Math.PI * i) / n)));
  return [...pts, pts[0]];
};

/** GDA2020 truth, counter-clockwise outer rings (GeoJSON winding). */
export const BEDS = [
  { oid: 101, globalid: '{5E0C1A10-0000-4000-8000-000000000101}', name: 'Entry garden bed', asset: 'GB-0101', ring: rect(-6, 4, 7, 1.6, 28), edited: Date.parse('2026-08-14T03:00:00Z') },
  { oid: 102, globalid: '{5E0C1A10-0000-4000-8000-000000000102}', name: 'Mulch ring - tree T14', asset: 'GB-0102', ring: ring(8, -6, 1.3), edited: Date.parse('2026-07-02T03:00:00Z') },
  { oid: 103, globalid: '{5E0C1A10-0000-4000-8000-000000000103}', name: 'Fence-line bed', asset: 'GB-0103', ring: rect(2, -16, 12, 1.2, -8), edited: Date.parse('2026-05-20T03:00:00Z') },
];

const clockwise = (r: [number, number][]) => [...r].reverse();          // Esri outer rings are clockwise

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

const FIELDS = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'GlobalID', type: 'esriFieldTypeGlobalID' },
  { name: 'BED_NAME', type: 'esriFieldTypeString' }, { name: 'ASSET_ID', type: 'esriFieldTypeString' },
  { name: 'last_edited_date', type: 'esriFieldTypeDate' },
];

function layerMeta(name: string, wkid: number, latestWkid?: number) {
  return {
    currentVersion: 11.1, id: 0, name, type: 'Feature Layer', geometryType: 'esriGeometryPolygon', capabilities: 'Query',
    objectIdField: 'OBJECTID', globalIdField: 'GlobalID', displayField: 'BED_NAME', fields: FIELDS, maxRecordCount: 2000,
    editFieldsInfo: { editDateField: 'last_edited_date' }, copyrightText: 'TEST PILOT COUNCIL (synthetic fixture)',
    extent: { xmin: 0, ymin: 0, xmax: 1, ymax: 1, spatialReference: { wkid, ...(latestWkid ? { latestWkid } : {}) } },
  };
}

/** Requests the mock received, so tests can assert read-only behaviour (GET only, no edit endpoints). */
export const REQUEST_LOG: { method: string; url: string; headers: Record<string, string> }[] = [];

function bedsFeatures(transform: (p: [number, number]) => [number, number], filterOids?: number[], offsetEastM = 0) {
  return BEDS.filter((b) => !filterOids || filterOids.includes(b.oid)).map((b) => {
    const [dx, dy] = GEOMETRY_EDITS[b.oid] ?? [0, 0];
    const shift = ([x, y]: [number, number]): [number, number] => [x + (dx + offsetEastM) / MX, y + dy / MY];
    return {
      attributes: { OBJECTID: b.oid, GlobalID: b.globalid, BED_NAME: b.name, ASSET_ID: b.asset,
                    last_edited_date: GEOMETRY_EDITS[b.oid] ? Date.parse('2026-10-06T00:00:00Z') : b.edited },
      geometry: { rings: [clockwise(b.ring).map(shift).map(transform)] },
    };
  });
}

function arcgis(url: URL): Response {
  const path = url.pathname;
  const isQuery = path.endsWith('/query');
  const base = `https://${url.hostname}${isQuery ? path.slice(0, -'/query'.length) : path}`;
  const outSR = Number(url.searchParams.get('outSR'));
  const oids = url.searchParams.get('objectIds')?.split(',').map(Number);
  if (base === LAYER_REDIRECT) return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
  if (base === LAYER_UNKNOWN_CRS && !isQuery) return json(layerMeta('Unknown CRS beds', 999999));
  if (base === LAYER_GDA2020) {
    if (!isQuery) return json(layerMeta('Garden beds (GDA2020)', 7855));
    // Native MGA2020 zone 55 metres (used by the alignment acceptance tool only).
    if (outSR === 7855) return json({ spatialReference: { wkid: 7855, latestWkid: 7855 }, features: bedsFeatures(([x, y]) => geographicToMga(x, y, 55), oids) });
    if (outSR !== 7844) return json({ error: { code: 400, message: 'fixture expects outSR=7844' } });
    return json({ spatialReference: { wkid: 7844, latestWkid: 7844 }, features: bedsFeatures((p) => p, oids) });
  }
  if (base === LAYER_SECURED) {
    if (url.searchParams.get('token') !== GIS_TOKEN_VALUE) return json({ error: { code: 499, message: 'Token Required' } });
    if (!isQuery) return json(layerMeta('Garden beds (token-secured)', 7855));
    if (outSR !== 7844) return json({ error: { code: 400, message: 'fixture expects outSR=7844' } });
    return json({ spatialReference: { wkid: 7844, latestWkid: 7844 }, features: bedsFeatures((p) => p, oids, 30) });
  }
  if (base === LAYER_GDA94) {
    if (!isQuery) return json(layerMeta('Garden beds (legacy GDA94)', 28355));
    if (outSR === 28355) return json({ spatialReference: { wkid: 28355 }, features: bedsFeatures(([x, y]) => geographicToMga(...gda2020ToGda94(x, y), 55), oids) });
    // A server with NO GDA94->GDA2020 transformation configured: GDA94 numbers labelled 7844 (a real-world failure mode).
    if (outSR === 7844) return json({ spatialReference: { wkid: 7844, latestWkid: 7844 }, features: bedsFeatures(([x, y]) => gda2020ToGda94(x, y), oids) });
    if (outSR !== 4283) return json({ error: { code: 400, message: 'fixture expects outSR=4283' } });
    return json({ spatialReference: { wkid: 4283 }, features: bedsFeatures(([x, y]) => gda2020ToGda94(x, y), oids) });
  }
  if (base === LAYER_WEBMERC) {
    if (!isQuery) return json(layerMeta('Street trees (hosted, Web Mercator)', 102100, 3857));
    return json({ spatialReference: { wkid: 4326 }, features: bedsFeatures((p) => p, oids).slice(0, 1) });
  }
  if (base === LAYER_IGNORES_SR) {
    if (!isQuery) return json(layerMeta('Ignores outSR', 7855));
    return json({ spatialReference: { wkid: 7855 }, features: [{ attributes: { OBJECTID: 1 }, geometry: { rings: [[[339000, 5818000], [339010, 5818000], [339010, 5818010], [339000, 5818000]]] } }] });
  }
  return json({ error: { code: 404, message: 'not found' } }, 200);
}

// ------------------------------------------------------------------ synthetic imagery tiles
function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
export function encodePng(w: number, h: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1); }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function inRing([x, y]: [number, number], r: [number, number][]) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const hash = (a: number, b: number) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };

/** One 256 px tile. Each 7.5 cm source cell gets one colour, so enlargement beyond z21 visibly shows blocks. */
export function renderTile(z: number, x: number, y: number): Uint8Array {
  const rgb = new Uint8Array(256 * 256 * 3);
  const n = 2 ** z;
  for (let py = 0; py < 256; py++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (py + 0.5) / 256)) / n))) * 180) / Math.PI;
    for (let px = 0; px < 256; px++) {
      const lon = ((x + (px + 0.5) / 256) / n) * 360 - 180;
      const cx = Math.floor(((lon - LON0) * MX) / NATIVE_GSD_M), cy = Math.floor(((lat - LAT0) * MY) / NATIVE_GSD_M);
      const centre: [number, number] = [LON0 + ((cx + 0.5) * NATIVE_GSD_M) / MX, LAT0 + ((cy + 0.5) * NATIVE_GSD_M) / MY];
      const noise = hash(cx, cy);
      const bed = BEDS.some((b) => inRing(centre, b.ring));
      const path = Math.abs(((centre[1] - LAT0) * MY) + 10) < 0.9;
      const [r, g, bl] = bed ? [92 + noise * 40, 58 + noise * 25, 34 + noise * 15]
        : path ? [170 + noise * 30, 166 + noise * 30, 156 + noise * 30]
        : [62 + noise * 35, 104 + noise * 45, 48 + noise * 25];
      const i = (py * 256 + px) * 3;
      rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = bl;
    }
  }
  return encodePng(256, 256, rgb);
}

function imagery(url: URL, init?: RequestInit): Response {
  const headers = new Headers(init?.headers);
  if (headers.get('x-api-key') !== IMAGERY_SECRET_VALUE) return new Response('denied', { status: 403 });
  const m = /^\/ortho\/2026-03\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url.pathname);
  if (!m) return new Response('no', { status: 404 });
  if (url.search) return new Response('unexpected query', { status: 400 });
  return new Response(renderTile(+m[1], +m[2], +m[3]) as BodyInit, { status: 200, headers: { 'content-type': 'image/png' } });
}

/** Upstream fetch for tests and the local demo server. Anything not on the two fixture hosts fails. */
export const fixtureFetch = async (input: string, init?: RequestInit): Promise<Response> => {
  const url = new URL(input);
  REQUEST_LOG.push({ method: init?.method ?? 'GET', url: input, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
  if (url.hostname === GIS_HOST) return arcgis(url);
  if (url.hostname === IMAGERY_HOST) return imagery(url, init);
  throw new TypeError(`fixture network: ${url.hostname} is not reachable`);
};

// ------------------------------------------------------------------ database seed
export interface SqlRaw { prepare(sql: string): { run(...v: unknown[]): unknown } }

export function seedPilot(raw: SqlRaw, team: string, iso: string) {
  const org = raw.prepare(`INSERT INTO partner_organisations (organisation_id, organisation_name, organisation_type, organisation_slug, node_id,
     verification_status, verified_by, verified_at, verification_method, official_contact_source, created_at)
     VALUES (?, ?, 'COUNCIL', ?, ?, 'IDENTITY_VERIFIED', 'test-verifier', ?, 'TEST', 'TEST', ?)`);
  org.run('org_test_alpha', 'TEST PILOT COUNCIL', 'test-pilot-council', 'node_test_alpha', iso, iso);
  org.run('org_test_beta', 'TEST OTHER COUNCIL', 'test-other-council', 'node_test_beta', iso, iso);
  const user = raw.prepare(`INSERT INTO partner_users (user_id, organisation_id, email, role, status, created_at, auth_method)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?, 'MANAGED_ACCESS')`);
  const bind = raw.prepare(`INSERT INTO partner_identities (identity_id, user_id, provider, issuer, subject, verified_email, bound_by, bound_at)
     VALUES (?, ?, 'CLOUDFLARE_ACCESS', ?, ?, ?, 'test-provisioner', ?)`);
  for (const [u, o, role] of [['alpha_admin', 'org_test_alpha', 'ORG_ADMIN'], ['alpha_ops', 'org_test_alpha', 'CONTRIBUTOR'],
    ['alpha_rev', 'org_test_alpha', 'REVIEWER'], ['alpha_ro', 'org_test_alpha', 'READ_ONLY'], ['beta_admin', 'org_test_beta', 'ORG_ADMIN']]) {
    user.run(`usr_${u}`, o, `${u}@test.invalid`, role, iso);
    bind.run(`idn_${u}`, `usr_${u}`, team, `sub-${u}`, `${u}@test.invalid`, iso);
  }
  raw.prepare(`INSERT INTO partner_publisher_grants (grant_id, user_id, organisation_id, granted_by, granted_at, actor_kind)
     VALUES ('pgr_alpha_rev', 'usr_alpha_rev', 'org_test_alpha', 'test-provisioner', ?, 'HUMAN')`).run(iso);
  raw.prepare(`INSERT INTO org_workspaces VALUES ('org_test_alpha', 'Park Orchards community centre grounds (TEST)', ?, ?, ?, ?, 'test-provisioner', ?)`)
    .run(...PILOT_BBOX, iso);
  const host = raw.prepare(`INSERT INTO org_allowed_hosts VALUES (?, ?, ?, 'test-provisioner', ?, 'TEST fixture host')`);
  host.run('org_test_alpha', GIS_HOST, 'GIS', iso);
  host.run('org_test_alpha', IMAGERY_HOST, 'IMAGERY', iso);
  raw.prepare(`INSERT INTO org_imagery_sources (source_id, organisation_id, label, provider, service_type, url_template, access_mode,
       credential_secret_ref, credential_placement, credential_name, tile_min_zoom, tile_max_zoom, native_gsd_m, capture_date,
       capture_date_basis, positional_accuracy_m, accuracy_basis, source_crs, horizontal_datum, coverage_west, coverage_south,
       coverage_east, coverage_north, attribution, licence_basis, limitations, is_test_fixture, registered_by, registered_at)
     VALUES ('img_test_pilot_ortho', 'org_test_alpha', 'Council orthophoto March 2026 (TEST)', 'TEST PILOT COUNCIL aerial program',
       'XYZ', ?, 'PROXY', ?, 'HEADER', 'X-Api-Key', 15, 21, ?, '2026-03-12', 'PROVIDER_METADATA', 0.225, '3 px RMSE stated by provider',
       'GDA2020 / Web Mercator tiles', 'GDA2020', 145.20, -37.79, 145.23, -37.77,
       'Synthetic fixture imagery. Not a real capture.', 'TEST: no licence exists; synthetic imagery generated for acceptance testing.',
       '["Synthetic tiles generated from fixture geometry; they demonstrate the pipeline, not ground truth."]', 1, 'test-provisioner', ?)`)
    .run(IMAGERY_TEMPLATE, IMAGERY_SECRET_NAME, NATIVE_GSD_M, iso);
}
