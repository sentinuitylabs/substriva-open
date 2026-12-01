/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Staging hardening (6 Oct 2026): environment marker, deployment health, rate limits split by function,
 * sign-in reference for unprovisioned people, the /app gate, fixture-imagery gating, JWKS refresh throttle
 * and the community-evidence preflight. Real router, real migrations, RS256 Access JWTs. SYNTHETIC DATA ONLY.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { openD1 } from './helpers/d1_sqlite';
import { markEnvironment } from './helpers/environment_marker';
import { handleInstitution, type InstitutionEnv } from '../src/institution/router';
import { handleAppGate, workspaceCsp } from '../src/institution/appGate';
import { enforceRateLimit, institutionLimitClass, requireEnvironmentMarker } from '../src/institution/guards';
import { verifyAccessJwt } from '../src/institution/identity';
import { communityEvidencePreflight, MAX_COMMUNITY_EVIDENCE_BYTES } from '../src/security/communityEvidenceGuard';
import { IMAGERY_HOST, IMAGERY_SECRET_NAME, IMAGERY_SECRET_VALUE, fixtureFetch, seedPilot } from './fixtures/pilot/council';

const MIGRATIONS = ['0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
  '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity', '0009_source_versions_policies',
  '0010_council_workspace'].map((m) => `migrations/${m}.sql`);
const TEAM = 'https://substriva-guard-test.cloudflareaccess.com';
const AUD = 'aud-guard-test-0123456789abcdef';
const ORIGIN = 'https://staging.substriva.test';
const NOW_MS = Date.parse('2026-10-06T02:00:00.000Z');
const NOW_S = Math.floor(NOW_MS / 1000);
const ISO = new Date(NOW_MS).toISOString();
const b64u = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');

let key: CryptoKey; let jwk: JsonWebKey & { kid: string };
async function tokenFor(sub: string, kid = 'kid-g') {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const p = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: NOW_S - 5, exp: NOW_S + 600, sub, email: `${sub}@test.invalid` }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(new Uint8Array(sig))}`;
}

/** In-memory stand-in for a Workers rate-limit binding (fixed window, per key). */
function limiter(limit: number) {
  const counts = new Map<string, number>();
  return { calls: counts, async limit({ key }: { key: string }) { const n = (counts.get(key) ?? 0) + 1; counts.set(key, n); return { success: n <= limit }; } };
}

function freshDb(mark: 'staging' | 'local' | null) {
  const db = openD1(MIGRATIONS);
  seedPilot(db.raw, TEAM, ISO);
  if (mark) markEnvironment(db.raw, mark);
  return db;
}
const deps = () => ({ now: () => NOW_MS, fetchJwks: async () => ({ keys: [jwk] }), fetchUpstream: fixtureFetch });
async function call(env: InstitutionEnv, method: string, path: string, sub: string | null, body?: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN };
  if (sub) headers['cf-access-jwt-assertion'] = await tokenFor(sub);
  const res = await handleInstitution(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, deps());
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try { parsed = JSON.parse(text); } catch { /* binary tile */ }
  return { status: res.status, headers: res.headers, text, body: parsed };
}
const stagingEnv = (db: ReturnType<typeof openD1>, extra: Record<string, unknown> = {}): InstitutionEnv => ({
  PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, BUILD_REF: 'staging-test', SUBSTRIVA_ENV: 'staging',
  [IMAGERY_SECRET_NAME]: IMAGERY_SECRET_VALUE, ...extra,
});

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  key = pair.privateKey;
  jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'kid-g' };
});

describe('environment marker: staging can never run against an unmarked (production) database', () => {
  it('a staging deployment bound to an UNMARKED database refuses every data route', async () => {
    const env = stagingEnv(freshDb(null));
    for (const path of ['/api/institution/me', '/api/institution/workspace']) {
      const r = await call(env, 'GET', path, 'sub-alpha_admin');
      expect([r.status, r.body.error]).toEqual([503, 'ENVIRONMENT_MISMATCH']);
      expect(r.text).not.toContain('TEST PILOT COUNCIL');
    }
  });
  it('a staging deployment refuses a database marked for another environment', async () => {
    const env = stagingEnv(freshDb('local'));
    expect((await call(env, 'GET', '/api/institution/me', 'sub-alpha_admin')).body.error).toBe('ENVIRONMENT_MISMATCH');
  });
  it('a staging deployment with the staging marker works normally', async () => {
    const r = await call(stagingEnv(freshDb('staging')), 'GET', '/api/institution/me', 'sub-alpha_admin');
    expect([r.status, r.body.organisation_name]).toEqual([200, 'TEST PILOT COUNCIL']);
  });
  it('an undeclared deployment (today\'s production configuration) is unaffected by the marker', async () => {
    const db = freshDb(null);
    await expect(requireEnvironmentMarker({}, db.d1)).resolves.toBeUndefined();
  });
  it('an unrecognised SUBSTRIVA_ENV value fails closed', async () => {
    const db = freshDb('staging');
    await expect(requireEnvironmentMarker({ SUBSTRIVA_ENV: 'prod' }, db.d1)).rejects.toMatchObject({ code: 'ENVIRONMENT_MISMATCH' });
  });
  it('the marker row is immutable once written', () => {
    const db = freshDb('staging');
    expect(() => db.raw.exec("UPDATE _substriva_environment SET value = 'local'")).toThrow(/immutable/);
    expect(() => db.raw.exec('DELETE FROM _substriva_environment')).toThrow(/immutable/);
    expect(() => db.raw.exec("INSERT INTO _substriva_environment VALUES ('environment', 'production', 'x', 'y')")).toThrow();
  });
  it('public registry routes refuse too, rather than publishing from the wrong database', async () => {
    const { handlePublic } = await import('../src/institution/router');
    const res = await handlePublic('sources', new Request(`${ORIGIN}/api/sources`), stagingEnv(freshDb(null)));
    expect(res.status).toBe(503);
  });
});

describe('deployment health (unauthenticated, booleans only)', () => {
  it('reports readiness without revealing the audience, team domain, ids or secrets', async () => {
    const env = stagingEnv(freshDb('staging'), { RATE_LIMITS_REQUIRED: 'true', RL_INSTITUTION_READ: limiter(9), RL_INSTITUTION_WRITE: limiter(9),
      RL_IMAGERY_TILES: limiter(9), RL_COMMUNITY_EVIDENCE: limiter(9) });
    const r = await call(env, 'GET', '/api/institution/health', null);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ schema: 'substriva.health/1', environment: 'staging', ready: true,
      checks: { partners_db_bound: true, environment_marker: 'OK', access_configured: true, rate_limits_required: true } });
    for (const leak of [AUD, TEAM, 'substriva-guard-test', IMAGERY_SECRET_VALUE, IMAGERY_SECRET_NAME]) expect(r.text).not.toContain(leak);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('Access values set through a Windows pipe (trailing CR/LF) still work', async () => {
    const env = stagingEnv(freshDb('staging'), { ACCESS_TEAM_DOMAIN: `${TEAM}\r\n`, ACCESS_AUD: `${AUD}\r\n` });
    expect((await call(env, 'GET', '/api/institution/me', 'sub-alpha_admin')).status).toBe(200);
    expect((await call(env, 'GET', '/api/institution/health', null)).body).toMatchObject({ checks: { access_configured: true } });
  });
  it('is not ready when a required limiter or Access configuration is missing, or the marker is wrong', async () => {
    const noLimiters = await call(stagingEnv(freshDb('staging'), { RATE_LIMITS_REQUIRED: 'true' }), 'GET', '/api/institution/health', null);
    expect(noLimiters.body.ready).toBe(false);
    const noAccess = await call(stagingEnv(freshDb('staging'), { ACCESS_AUD: '' }), 'GET', '/api/institution/health', null);
    expect(noAccess.body).toMatchObject({ ready: false, checks: { access_configured: false } });
    const wrongDb = await call(stagingEnv(freshDb(null)), 'GET', '/api/institution/health', null);
    expect(wrongDb.body).toMatchObject({ ready: false, checks: { environment_marker: 'MISMATCH' } });
  });
});

describe('rate limits are split by function and keyed per person', () => {
  it('classifies tiles, reads and writes separately', () => {
    expect(institutionLimitClass('GET', ['imagery', 'img_x', '20', '1', '2'])).toBe('TILE');
    expect(institutionLimitClass('GET', ['workspace'])).toBe('READ');
    expect(institutionLimitClass('GET', ['connections', 'gis_1', 'features'])).toBe('READ');
    expect(institutionLimitClass('POST', ['connections', 'arcgis'])).toBe('WRITE');
    expect(institutionLimitClass('POST', ['submissions', 's', 'publish'])).toBe('WRITE');
  });
  it('exhausting the READ budget does not block imagery tiles, and vice versa', async () => {
    const read = limiter(2); const tiles = limiter(3); const write = limiter(5);
    const env = stagingEnv(freshDb('staging'), { RL_INSTITUTION_READ: read, RL_IMAGERY_TILES: tiles, RL_INSTITUTION_WRITE: write });
    expect((await call(env, 'GET', '/api/institution/me', 'sub-alpha_admin')).status).toBe(200);
    expect((await call(env, 'GET', '/api/institution/me', 'sub-alpha_admin')).status).toBe(200);
    const limited = await call(env, 'GET', '/api/institution/me', 'sub-alpha_admin');
    expect([limited.status, limited.body.error]).toEqual([429, 'RATE_LIMITED']);
    expect(limited.headers.get('retry-after')).toBe('10');
    const tile = await call(env, 'GET', '/api/institution/imagery/img_test_pilot_ortho/20/937325/643000', 'sub-alpha_admin');
    expect(tile.status).toBe(200);                                   // separate budget
    expect(tile.headers.get('content-type')).toMatch(/^image\//);
  });
  it('keys are per person: one officer hitting the limit does not block a colleague behind the same IP', async () => {
    const env = stagingEnv(freshDb('staging'), { RL_INSTITUTION_READ: limiter(1) });
    expect((await call(env, 'GET', '/api/institution/me', 'sub-alpha_admin')).status).toBe(200);
    expect((await call(env, 'GET', '/api/institution/me', 'sub-alpha_admin')).status).toBe(429);
    expect((await call(env, 'GET', '/api/institution/me', 'sub-alpha_ops')).status).toBe(200);
  });
  it('limits are applied only after identity: an anonymous flood never reaches a limiter or the database', async () => {
    const read = limiter(1);
    const env = stagingEnv(freshDb('staging'), { RL_INSTITUTION_READ: read });
    for (let i = 0; i < 3; i++) expect((await call(env, 'GET', '/api/institution/me', null)).status).toBe(401);
    expect(read.calls.size).toBe(0);
  });
  it('RATE_LIMITS_REQUIRED=true fails closed when a binding is missing; otherwise an absent binding is skipped', async () => {
    const required = await call(stagingEnv(freshDb('staging'), { RATE_LIMITS_REQUIRED: 'true' }), 'GET', '/api/institution/me', 'sub-alpha_admin');
    expect([required.status, required.body.error]).toEqual([503, 'RATE_LIMITER_UNAVAILABLE']);
    await expect(enforceRateLimit({}, 'READ', 'u')).resolves.toBeUndefined();
  });
  it('a limiter that throws fails closed only where limits are required', async () => {
    const broken = { limit: async () => { throw new Error('limiter down'); } };
    await expect(enforceRateLimit({ RL_INSTITUTION_READ: broken, RATE_LIMITS_REQUIRED: 'true' }, 'READ', 'u')).rejects.toMatchObject({ code: 'RATE_LIMITER_UNAVAILABLE' });
    await expect(enforceRateLimit({ RL_INSTITUTION_READ: broken }, 'READ', 'u')).resolves.toBeUndefined();
  });
});

describe('unprovisioned person: sign-in reference for provisioning (no guessing from email)', () => {
  it('UNKNOWN_PRINCIPAL returns the person\'s own verified issuer + subject, and nothing else', async () => {
    const r = await call(stagingEnv(freshDb('staging')), 'GET', '/api/institution/workspace', 'sub-new-land-manager');
    expect([r.status, r.body.error]).toEqual([403, 'UNKNOWN_PRINCIPAL']);
    expect(r.body.identity_reference).toEqual({ issuer: TEAM, subject: 'sub-new-land-manager', email: 'sub-new-land-manager@test.invalid' });
    expect(r.text).not.toContain('TEST PILOT COUNCIL');
  });
  it('other refusals never carry an identity reference', async () => {
    const env = stagingEnv(freshDb('staging'));
    const missing = await call(env, 'GET', '/api/institution/workspace', null);
    expect(missing.body.identity_reference).toBeUndefined();
    const db = freshDb('staging');
    db.raw.exec("UPDATE partner_organisations SET verification_status = 'SUSPENDED' WHERE organisation_id = 'org_test_alpha'");
    const suspended = await call(stagingEnv(db), 'GET', '/api/institution/workspace', 'sub-alpha_admin');
    expect([suspended.body.error, suspended.body.identity_reference]).toEqual(['ORGANISATION_SUSPENDED', undefined]);
  });
});

describe('request bodies are capped while reading (no Content-Length needed)', () => {
  it('a chunked JSON body larger than 64 kB is refused with 413 without being buffered whole', async () => {
    const env = stagingEnv(freshDb('staging'));
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { pulled++; if (pulled > 200) { c.close(); return; } c.enqueue(new TextEncoder().encode('x'.repeat(16_000))); } });
    const req = new Request(`${ORIGIN}/api/institution/sites`, { method: 'POST', body: stream, duplex: 'half',
      headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-access-jwt-assertion': await tokenFor('sub-alpha_admin') } } as RequestInit);
    const res = await handleInstitution(req, env, deps());
    expect([res.status, ((await res.json()) as { error: string }).error]).toEqual([413, 'BODY_TOO_LARGE']);
    expect(pulled).toBeLessThan(10);                                   // stopped at the cap, not after 3.2 MB
  });
});

describe('/app gate: the workspace shell is served only through Access', () => {
  const spa = async () => new Response('<!doctype html><div id="root"></div>', { status: 200, headers: { 'content-type': 'text/html' } });
  const gate = async (env: Record<string, unknown>, token: string | null, method = 'GET') => {
    let served = false;
    const res = await handleAppGate(new Request(`${ORIGIN}/app`, { method, headers: token ? { 'cf-access-jwt-assertion': token } : {} }),
      env, async () => { served = true; return spa(); }, { now: () => NOW_MS, fetchJwks: async () => ({ keys: [jwk] }) });
    return { res, served, text: await res.text() };
  };
  it('no Access token (e.g. the raw *.pages.dev URL): 403 page, SPA never served', async () => {
    const g = await gate(stagingEnv(freshDb('staging')) as Record<string, unknown>, null);
    expect([g.res.status, g.served]).toEqual([403, false]);
    expect(g.text).toContain('ACCESS_TOKEN_MISSING');
    expect(g.res.headers.get('cache-control')).toBe('no-store');
    expect(g.res.headers.get('x-robots-tag')).toContain('noindex');
  });
  it('a forged or foreign-audience token is refused', async () => {
    const g = await gate({ ...stagingEnv(freshDb('staging')), ACCESS_AUD: 'a-different-application-aud-000' } as Record<string, unknown>, await tokenFor('sub-alpha_admin'));
    expect([g.res.status, g.served]).toEqual([403, false]);
    expect(g.text).toContain('ACCESS_TOKEN_AUDIENCE');
  });
  it('Access not configured, or the wrong database: 503, SPA never served', async () => {
    expect((await gate({ ...stagingEnv(freshDb('staging')), ACCESS_AUD: undefined } as Record<string, unknown>, await tokenFor('sub-alpha_admin'))).res.status).toBe(503);
    const wrong = await gate(stagingEnv(freshDb(null)) as Record<string, unknown>, await tokenFor('sub-alpha_admin'));
    expect([wrong.res.status, wrong.served]).toEqual([503, false]);
  });
  it('a valid token serves the SPA with workspace headers; img-src lists only the org\'s approved imagery hosts', async () => {
    const g = await gate(stagingEnv(freshDb('staging')) as Record<string, unknown>, await tokenFor('sub-alpha_admin'));
    expect([g.res.status, g.served]).toEqual([200, true]);
    const csp = g.res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain(`img-src 'self' data: blob: https://${IMAGERY_HOST}`);
    expect(csp).not.toMatch(/img-src[^;]*https:(\s|;|$)/);           // no blanket https:
    expect(csp).toContain("connect-src 'self'");
    expect(g.res.headers.get('cache-control')).toBe('no-store');
  });
  it('another organisation\'s person gets no other organisation\'s hosts; an unprovisioned person still gets the SPA (to see the refusal)', async () => {
    const beta = await gate(stagingEnv(freshDb('staging')) as Record<string, unknown>, await tokenFor('sub-beta_admin'));
    expect(beta.res.headers.get('content-security-policy')).not.toContain(IMAGERY_HOST);
    const unknown = await gate(stagingEnv(freshDb('staging')) as Record<string, unknown>, await tokenFor('sub-nobody'));
    expect([unknown.res.status, unknown.served]).toEqual([200, true]);
    expect(unknown.res.headers.get('content-security-policy')).toContain("img-src 'self' data: blob:;");
  });
  it('refuses non-GET methods', async () => {
    expect((await gate(stagingEnv(freshDb('staging')) as Record<string, unknown>, await tokenFor('sub-alpha_admin'), 'POST')).res.status).toBe(405);
  });
  it('CSP host list ignores anything that is not a plain hostname', () => {
    expect(workspaceCsp(['tiles.example.com', "evil.com; script-src *", 'x y'])).toContain("img-src 'self' data: blob: https://tiles.example.com;");
  });
});

describe('synthetic imagery is never presented outside staging/local', () => {
  it('undeclared (production) deployment: fixture source is withheld, status is explicit, tile refused', async () => {
    const db = freshDb(null);
    const env: InstitutionEnv = { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, BUILD_REF: 'prod-like', [IMAGERY_SECRET_NAME]: IMAGERY_SECRET_VALUE };
    const ws = await call(env, 'GET', '/api/institution/workspace', 'sub-alpha_admin');
    expect(ws.status).toBe(200);
    expect(ws.body.imagery).toEqual([]);
    expect(ws.body.imagery_status).toBe('NO_USABLE_SOURCE');
    expect(JSON.stringify(ws.body.imagery_unavailable)).toContain('Synthetic test imagery is never served');
    expect(ws.body.deployment).toEqual({ environment: 'undeclared', build_ref: 'prod-like' });
    const tile = await call(env, 'GET', '/api/institution/imagery/img_test_pilot_ortho/20/937325/643000', 'sub-alpha_admin');
    expect([tile.status, tile.body.error]).toEqual([409, 'IMAGERY_SOURCE_INVALID']);
  });
  it('staging: fixture served but labelled TEST_FIXTURE_ONLY; an org with no source says NO_PROVIDER_SELECTED', async () => {
    const env = stagingEnv(freshDb('staging'));
    const alpha = await call(env, 'GET', '/api/institution/workspace', 'sub-alpha_admin');
    expect(alpha.body.imagery_status).toBe('TEST_FIXTURE_ONLY');
    expect(alpha.body.deployment).toEqual({ environment: 'staging', build_ref: 'staging-test' });
    const beta = await call(env, 'GET', '/api/institution/workspace', 'sub-beta_admin');
    expect(beta.body.imagery_status).toBe('NO_PROVIDER_SELECTED');
  });
});

describe('JWKS refresh is throttled (forged kids cannot force a fetch per request)', () => {
  it('fetches at most once per 30 s for unknown kids while the cache is fresh, and still accepts real rotation after', async () => {
    let fetches = 0;
    const team = 'https://jwks-throttle-test.cloudflareaccess.com';
    const fetchJwks = async () => { fetches++; return { keys: [jwk] }; };
    const forged = async (kid: string) => {
      const h = b64u(JSON.stringify({ alg: 'RS256', kid })); const p = b64u(JSON.stringify({ iss: team, aud: [AUD], exp: NOW_S + 60, sub: 'x' }));
      return `${h}.${p}.${b64u('sig')}`;
    };
    const cfg = { teamDomain: team, audience: AUD };
    for (const kid of ['r1', 'r2', 'r3', 'r4']) {
      await expect(verifyAccessJwt(await forged(kid), cfg, { now: NOW_MS, fetchJwks })).rejects.toMatchObject({ code: 'ACCESS_TOKEN_UNKNOWN_KEY' });
    }
    expect(fetches).toBe(1);
    await expect(verifyAccessJwt(await forged('r5'), cfg, { now: NOW_MS + 31_000, fetchJwks })).rejects.toMatchObject({ code: 'ACCESS_TOKEN_UNKNOWN_KEY' });
    expect(fetches).toBe(2);
  });
});

describe('community evidence preflight runs before the body is read', () => {
  const req = (headers: Record<string, string>) => new Request(`${ORIGIN}/api/community-evidence`, { method: 'POST', headers });
  const env = (extra: Record<string, unknown> = {}) => ({
    PUBLIC_CANONICAL_HOST: new URL(ORIGIN).hostname,
    TURNSTILE_SECRET: "test-secret-value",
    ...extra,
  });
  it('refuses cross-origin and origin-less posts', async () => {
    expect((await communityEvidencePreflight(req({ origin: 'https://evil.example', 'content-length': '100' }), env(), null))?.status).toBe(403);
    expect((await communityEvidencePreflight(req({ 'content-length': '100' }), env(), null))?.status).toBe(403);
  });
  it('requires and caps the declared size', async () => {
    expect((await communityEvidencePreflight(req({ origin: ORIGIN }), env(), null))?.status).toBe(411);
    expect((await communityEvidencePreflight(req({ origin: ORIGIN, 'content-length': String(MAX_COMMUNITY_EVIDENCE_BYTES + 1) }), env(), null))?.status).toBe(413);
    expect(await communityEvidencePreflight(req({ origin: ORIGIN, 'content-length': '5000' }), env(), null)).toBeNull();
  });
  it('limits per client IP with its own budget, and fails closed on staging without a limiter or marker', async () => {
    const rl = limiter(2);
    const e = env({ RL_COMMUNITY_EVIDENCE: rl });
    const h = { origin: ORIGIN, 'content-length': '5000', 'cf-connecting-ip': '203.0.113.9' };
    expect(await communityEvidencePreflight(req(h), e, null)).toBeNull();
    expect(await communityEvidencePreflight(req(h), e, null)).toBeNull();
    expect((await communityEvidencePreflight(req(h), e, null))?.status).toBe(429);
    expect(await communityEvidencePreflight(req({ ...h, 'cf-connecting-ip': '203.0.113.10' }), e, null)).toBeNull();
    const staging = freshDb('staging');
    expect((await communityEvidencePreflight(req(h), env({ SUBSTRIVA_ENV: 'staging', RATE_LIMITS_REQUIRED: 'true' }), staging.d1))?.status).toBe(503);
    expect((await communityEvidencePreflight(req(h), env({ SUBSTRIVA_ENV: 'staging', RL_COMMUNITY_EVIDENCE: limiter(5) }), freshDb(null).d1))?.body.code).toBe('ENVIRONMENT_MISMATCH');
  });
});

