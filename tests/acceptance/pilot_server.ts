/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * LOCAL PILOT ACCEPTANCE SERVER (test harness only; never deployed).
 *
 * Serves the built SPA from dist/ and routes /api/institution/* to the REAL router over a real
 * node:sqlite database built from the real migrations. Cloudflare Access is simulated exactly where
 * it sits in production: at the edge, before the app. /app and /api/institution/* require a session;
 * without one the browser is sent to a stand-in Access login page. With one, the harness injects an
 * RS256-signed cf-access-jwt-assertion header, which the router verifies like any other.
 * Upstream GIS and imagery are the synthetic fixtures; there is no other network.
 *
 * Staging emulation (6 Oct 2026): the harness runs as a STAGING deployment would - SUBSTRIVA_ENV=staging, a
 * staging-marked database, RATE_LIMITS_REQUIRED=true with the exact thresholds in deploy/staging/rate-limits.json
 * (fixed-window limiters per key, like the Workers binding), and /app served through the real /app gate.
 * A request carrying `x-harness-direct: 1` skips the simulated Access edge, modelling the raw *.pages.dev URL.
 *
 * Usage: node pilot_server.mjs <distDir> <port>
 */
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { openD1 } from '../helpers/d1_sqlite';
import { markEnvironment } from '../helpers/environment_marker';
import { handleInstitution, type InstitutionEnv } from '../../src/institution/router';
import { handleAppGate } from '../../src/institution/appGate';
import { BEDS, GIS_TOKEN_SECRET_NAME, GIS_TOKEN_VALUE, IMAGERY_SECRET_NAME, IMAGERY_SECRET_VALUE, LAYER_GDA2020, LAYER_SECURED,
         editBedGeometry, fixtureFetch, seedPilot } from '../fixtures/pilot/council';
import { VICMAP_WFS } from '../../src/institution/parcels';

const DIST = process.argv[2] ?? 'dist';
const PORT = Number(process.argv[3] ?? 4317);
const TEAM = 'https://substriva-pilot-test.cloudflareaccess.com';
const AUD = 'aud-pilot-acceptance-000000000000';
const ORIGIN = `http://127.0.0.1:${PORT}`;
const MIGRATIONS = ['0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth', '0006_sites_events',
  '0007_source_provenance_registry', '0008_managed_identity', '0009_source_versions_policies', '0010_council_workspace'].map((m) => `migrations/${m}.sql`);
// new_manager signs in at the IdP but has not been provisioned in Substriva.
const USERS = ['alpha_admin', 'alpha_ops', 'alpha_rev', 'alpha_ro', 'beta_admin', 'new_manager'];

const b64u = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');
const keyPair = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const pair = await keyPair();
const rogue = await keyPair();
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'pilot-kid' };
async function jwtFor(user: string, claims: Record<string, unknown> = {}, signer: CryptoKey = pair.privateKey, kid = 'pilot-kid') {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const p = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: now, exp: now + 3600, sub: `sub-${user}`, email: `${user}@test.invalid`, ...claims }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(new Uint8Array(sig))}`;
}

/** Fixed-window limiter per key, standing in for a Workers rate-limit binding. */
function limiter(limit: number, periodS: number) {
  const windows = new Map<string, { start: number; n: number }>();
  return {
    async limit({ key }: { key: string }) {
      const now = Date.now();
      const w = windows.get(key);
      if (!w || now - w.start >= periodS * 1000) { windows.set(key, { start: now, n: 1 }); return { success: true }; }
      w.n += 1;
      return { success: w.n <= limit };
    },
  };
}
const LIMITS = JSON.parse(readFileSync('deploy/staging/rate-limits.json', 'utf8')) as Record<string, { limit: number; period: number }>;
const limiters = Object.fromEntries(['RL_INSTITUTION_READ', 'RL_INSTITUTION_WRITE', 'RL_IMAGERY_TILES', 'RL_COMMUNITY_EVIDENCE']
  .map((name) => [name, limiter(LIMITS[name].limit, LIMITS[name].period)]));

const db = openD1(MIGRATIONS);
seedPilot(db.raw, TEAM, new Date().toISOString());
markEnvironment(db.raw, 'staging');
const env: InstitutionEnv = { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, BUILD_REF: 'staging-acceptance', SUBSTRIVA_ENV: 'staging',
  RATE_LIMITS_REQUIRED: 'true', ...limiters, [IMAGERY_SECRET_NAME]: IMAGERY_SECRET_VALUE, [GIS_TOKEN_SECRET_NAME]: GIS_TOKEN_VALUE };
// Simulated Vicmap Property service (SYNTHETIC parcel inside the synthetic pilot extent). The real host is a constant in
// src/institution/parcels.ts; only requests to it are answered here, so the adapter is exercised end to end.
const SYNTHETIC_PARCEL = [[145.21395, -37.77830], [145.21470, -37.77830], [145.21470, -37.77880], [145.21395, -37.77880], [145.21395, -37.77830]];
const harnessFetch = async (input: string, init?: RequestInit): Promise<Response> => {
  if (!input.startsWith(VICMAP_WFS)) return fixtureFetch(input, init);
  return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 1, crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::7844' } },
    features: [{ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[SYNTHETIC_PARCEL]] }, properties: {
      parcel_spi: '12\\TP999999', parcel_lot_number: '12', parcel_plan_number: 'TP999999', parcel_pfi: 'SYNTHETIC-1', parcel_status: 'A',
      parcel_crown_status: 'F', parv_horiz_pos_uncertainty: 0.5, parcel_ufi_created: '2025-11-02T00:00:00Z' } }] }), { headers: { 'content-type': 'application/json' } });
};
env.VICMAP_PARCEL_SEARCH = 'enabled';
const deps = { fetchJwks: async () => ({ keys: [jwk] }), fetchUpstream: harnessFetch };

async function api(user: string, method: string, path: string, body?: unknown) {
  const res = await handleInstitution(new Request(ORIGIN + path, { method, headers: { 'content-type': 'application/json', origin: ORIGIN,
    'cf-access-jwt-assertion': await jwtFor(user) }, body: body === undefined ? undefined : JSON.stringify(body) }), env, deps);
  const out = await res.json() as Record<string, unknown>;
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(out)}`);
  return out;
}

// Pilot state, built through the real API: the admin connects the council layer (and a token-secured layer); bed 101 is
// tracked and has one reviewed, published treatment record. Beds 102 and 103 have no Substriva record.
const conn = await api('alpha_admin', 'POST', '/api/institution/connections/arcgis', { url: LAYER_GDA2020, display_name: 'Open space - garden beds' });
await api('alpha_admin', 'POST', '/api/institution/connections/arcgis', { url: LAYER_SECURED, display_name: 'Garden beds (token-secured)',
  credential_secret_ref: GIS_TOKEN_SECRET_NAME });
const site = await api('alpha_admin', 'POST', '/api/institution/sites/from-feature', { connection_id: conn.id, source_feature_id: String(BEDS[0].oid),
  name: BEDS[0].name, slug: 'test-entry-garden-bed', site_kind: 'GARDEN_BED' });
const sub = await api('alpha_ops', 'POST', '/api/institution/submissions', { site_id: site.site_id, event_type: 'MULCH_REPLACEMENT',
  summary: 'TEST: mulch top-up to the entry bed under works order WO-TEST-1', occurred_from: '2026-09-01', date_precision: 'MONTH',
  evidence_class: 'DOCUMENT', known: ['works order issued'], unknown: ['mulch source', 'exact day of work'],
  sources: [{ source_id: 'src_test_wo1', role: 'PRIMARY', title: 'TEST works order WO-TEST-1', retrieved_at: new Date().toISOString() }] });
await api('alpha_rev', 'POST', `/api/institution/submissions/${sub.submission_id}/review`, { decision: 'APPROVE' });
await api('alpha_rev', 'POST', `/api/institution/submissions/${sub.submission_id}/publish`);

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.geojson': 'application/geo+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.pmtiles': 'application/octet-stream',
  '.wasm': 'application/wasm', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8' };

function cookieUser(req: http.IncomingMessage): string | null {
  const m = /(?:^|;\s*)pilot_access_session=([a-z_]+)/.exec(req.headers.cookie ?? '');
  return m && USERS.includes(m[1]) ? m[1] : null;
}

const accessLoginPage = (next: string) => `<!doctype html><meta charset="utf-8"><title>Sign in (simulated Cloudflare Access)</title>
<style>body{font:15px system-ui;max-width:520px;margin:10vh auto;padding:0 16px}a{display:block;margin:8px 0;padding:10px;border:1px solid #999;border-radius:6px;text-decoration:none;color:#111}</style>
<h1>Sign in to Substriva</h1><p>SIMULATED Cloudflare Access login for local acceptance testing. In production this page is your organisation's identity provider (for example Microsoft Entra ID), not Substriva.</p>
${USERS.map((u) => `<a id="login-${u}" href="/__access/callback?user=${u}&next=${encodeURIComponent(next)}">${u}@test.invalid</a>`).join('')}`;

const send = (res: http.ServerResponse, r: Response, body: Buffer) => { res.writeHead(r.status, Object.fromEntries(r.headers.entries())); res.end(body); };
const staticFile = (path: string) => {
  const file = normalize(join(DIST, decodeURIComponent(path)));
  if (file.startsWith(normalize(DIST)) && existsSync(file) && statSync(file).isFile()) return file;
  const dir = join(file, 'index.html');                                  // pre-rendered public route (Pages pretty URLs)
  if (file.startsWith(normalize(DIST)) && existsSync(dir)) return dir;
  return existsSync(join(DIST, 'shell.html')) ? join(DIST, 'shell.html') : join(DIST, 'index.html');   // client-only route
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', ORIGIN);
    const direct = req.headers['x-harness-direct'] === '1';         // models the raw *.pages.dev URL: no Access edge
    // ---------------------------------------------------------------- harness-only control and inspection routes
    if (url.pathname === '/__harness/forged') {
      const kind = url.searchParams.get('kind');
      const token = kind === 'aud' ? await jwtFor('alpha_admin', { aud: ['some-other-application'] })
        : kind === 'iss' ? await jwtFor('alpha_admin', { iss: 'https://attacker.cloudflareaccess.com' })
        : kind === 'expired' ? await jwtFor('alpha_admin', { exp: Math.floor(Date.now() / 1000) - 600 })
        : kind === 'signature' ? await jwtFor('alpha_admin', {}, rogue.privateKey)
        : await jwtFor('alpha_admin', {}, rogue.privateKey, 'unknown-kid');
      const r = await handleInstitution(new Request(`${ORIGIN}/api/institution/me`, { headers: { 'cf-access-jwt-assertion': token } }), env, deps);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ kind, status: r.status, body: await r.json() }));
      return;
    }
    if (url.pathname === '/__harness/edit-bed') {
      editBedGeometry(Number(url.searchParams.get('oid')), Number(url.searchParams.get('dx') ?? 0.4), 0);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"edited":true}');
      return;
    }
    if (url.pathname === '/__harness/schema') {
      const objects = db.raw.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name IN ('org_workspaces','org_allowed_hosts',
        'org_imagery_sources','org_gis_connections','org_site_feature_links','active_imagery_sources','active_gis_connections') ORDER BY name`).all();
      const cols = db.raw.prepare(`SELECT name FROM pragma_table_info('site_geometries') WHERE name IN ('storage_crs','horizontal_datum','source_crs',
        'transform_method','transform_grid','geometry_sha256') ORDER BY name`).all();
      const marker = db.raw.prepare("SELECT value FROM _substriva_environment WHERE key = 'environment'").get();
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ migrations: MIGRATIONS, objects, cols, marker }));
      return;
    }
    if (url.pathname === '/__access/callback') {
      const u = url.searchParams.get('user') ?? '';
      if (!USERS.includes(u)) { res.writeHead(400).end('unknown'); return; }
      res.writeHead(302, { 'set-cookie': `pilot_access_session=${u}; Path=/; HttpOnly; SameSite=Lax`, location: url.searchParams.get('next') || '/app' }).end();
      return;
    }
    if (url.pathname === '/cdn-cgi/access/logout') {
      res.writeHead(302, { 'set-cookie': 'pilot_access_session=; Path=/; Max-Age=0', location: '/' }).end();
      return;
    }
    // ---------------------------------------------------------------- simulated Access edge
    const isApp = url.pathname === '/app' || url.pathname.startsWith('/app/');
    const protectedPath = isApp || url.pathname.startsWith('/api/institution/');
    const user = cookieUser(req);
    if (protectedPath && !user && !direct) {
      if (url.pathname.startsWith('/api/')) { res.writeHead(302, { location: `${TEAM}/cdn-cgi/access/login` }).end(); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(accessLoginPage(url.pathname));
      return;
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && k !== 'cf-access-jwt-assertion') headers.set(k, v);
    if (user && !direct) headers.set('cf-access-jwt-assertion', await jwtFor(user));    // what Access injects at the edge
    // ---------------------------------------------------------------- /app through the real gate (the Pages Function)
    if (isApp) {
      const r = await handleAppGate(new Request(ORIGIN + url.pathname, { method: req.method, headers }), env as Record<string, unknown>,
        async () => new Response(readFileSync(existsSync(join(DIST, 'shell.html')) ? join(DIST, 'shell.html') : join(DIST, 'index.html')),
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }), deps);
      send(res, r, Buffer.from(await r.arrayBuffer()));
      return;
    }
    if (url.pathname.startsWith('/api/institution/')) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const r = await handleInstitution(new Request(ORIGIN + url.pathname + url.search, { method: req.method, headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined }), env, deps);
      send(res, r, Buffer.from(await r.arrayBuffer()));
      return;
    }
    if (url.pathname.startsWith('/api/')) { res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"NOT_IN_HARNESS"}'); return; }
    const target = staticFile(url.pathname);
    res.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream' });
    res.end(readFileSync(target));
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`PILOT_SERVER_READY ${ORIGIN}`));
