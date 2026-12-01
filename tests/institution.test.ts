/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Institutional vertical slice - end to end through the real router, real
 * migrations (bootstrap chain incl. 0008/0009) and RS256-signed test JWTs.
 * ALL DATA HERE IS SYNTHETIC TEST DATA (org_test_*, *.test.invalid).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { openD1 } from './helpers/d1_sqlite';
import { handleInstitution, handlePublic, type InstitutionEnv } from '../src/institution/router';
import { canonical, sha256Hex } from '../src/institution/identity';

const MIGRATIONS = ['0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
  '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity', '0009_source_versions_policies']
  .map((m) => `migrations/${m}.sql`);
const TEAM = 'https://substriva-test.cloudflareaccess.com';
const AUD = 'aud-test-0123456789abcdef0123';
const ORIGIN = 'https://substriva.test';
const NOW_MS = Date.parse('2026-10-04T10:00:00.000Z');
const NOW_S = Math.floor(NOW_MS / 1000);
const ISO = new Date(NOW_MS).toISOString();

/** Untyped JSON payloads under test (what JSON.parse returns). */
type Json = ReturnType<typeof JSON.parse>;

const b64u = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64url');
let signKey: CryptoKey; let otherKey: CryptoKey; let jwk: JsonWebKey & { kid: string };
async function token(claims: Record<string, unknown>, opts: { key?: CryptoKey; kid?: string; alg?: string } = {}) {
  const header = b64u(JSON.stringify({ alg: opts.alg ?? 'RS256', kid: opts.kid ?? 'test-kid-1', typ: 'JWT' }));
  const payload = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: NOW_S - 10, exp: NOW_S + 600, ...claims }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', opts.key ?? signKey, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64u(new Uint8Array(sig))}`;
}
const as = (user: string) => token({ sub: `sub-${user}`, email: `${user}@test.invalid` });

let env: InstitutionEnv; let raw: ReturnType<typeof openD1>['raw'];
const deps = { now: () => NOW_MS, fetchJwks: async () => ({ keys: [jwk] }) };
async function call(method: string, path: string, jwt: string | null, body?: unknown, origin: string | null = ORIGIN) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (jwt) headers['cf-access-jwt-assertion'] = jwt;
  if (origin) headers.origin = origin;
  const res = await handleInstitution(new Request(ORIGIN + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, deps);
  return { status: res.status, body: await res.json() as Json, headers: res.headers };
}
const pub = async (kind: 'sources' | 'coverage' | 'events', q = '') => {
  const res = await handlePublic(kind, new Request(`${ORIGIN}/api/${kind === 'events' ? 'public/events' : kind}${q}`), env, deps);
  return { status: res.status, text: await res.clone().text(), body: await res.json() as Json, headers: res.headers };
};

function seed() {
  const org = raw.prepare(`INSERT INTO partner_organisations (organisation_id, organisation_name, organisation_type, organisation_slug, node_id,
     verification_status, verified_by, verified_at, verification_method, official_contact_source, created_at)
     VALUES (?, ?, 'COUNCIL', ?, ?, 'IDENTITY_VERIFIED', 'test-verifier', ?, 'TEST', 'TEST', ?)`);
  org.run('org_test_alpha', 'TEST ORGANISATION ALPHA', 'test-alpha', 'node_test_alpha', ISO, ISO);
  org.run('org_test_beta', 'TEST ORGANISATION BETA', 'test-beta', 'node_test_beta', ISO, ISO);
  const user = raw.prepare(`INSERT INTO partner_users (user_id, organisation_id, email, role, status, created_at, auth_method)
     VALUES (?, ?, ?, ?, ?, ?, 'MANAGED_ACCESS')`);
  const bind = raw.prepare(`INSERT INTO partner_identities (identity_id, user_id, provider, issuer, subject, verified_email, bound_by, bound_at)
     VALUES (?, ?, 'CLOUDFLARE_ACCESS', ?, ?, ?, 'test-provisioner', ?)`);
  const people: [string, string, string, string][] = [
    ['alpha_admin', 'org_test_alpha', 'ORG_ADMIN', 'ACTIVE'], ['alpha_ops', 'org_test_alpha', 'CONTRIBUTOR', 'ACTIVE'],
    ['alpha_rev', 'org_test_alpha', 'REVIEWER', 'ACTIVE'], ['alpha_ro', 'org_test_alpha', 'READ_ONLY', 'ACTIVE'],
    ['alpha_susp', 'org_test_alpha', 'CONTRIBUTOR', 'SUSPENDED'], ['alpha_gone', 'org_test_alpha', 'CONTRIBUTOR', 'ACTIVE'],
    ['beta_admin', 'org_test_beta', 'ORG_ADMIN', 'ACTIVE'], ['beta_ops', 'org_test_beta', 'CONTRIBUTOR', 'ACTIVE'],
    ['beta_rev', 'org_test_beta', 'REVIEWER', 'ACTIVE']];
  for (const [u, o, role, status] of people) {
    user.run(`usr_${u}`, o, `${u}@test.invalid`, role, status, ISO);
    bind.run(`idn_${u}`, `usr_${u}`, TEAM, `sub-${u}`, `${u}@test.invalid`, ISO);
  }
  raw.prepare(`INSERT INTO partner_identity_revocations VALUES ('idn_alpha_gone', 'test-provisioner', ?, 'TEST: left organisation')`).run(ISO);
  const grant = raw.prepare(`INSERT INTO partner_publisher_grants (grant_id, user_id, organisation_id, granted_by, granted_at, actor_kind)
     VALUES (?, ?, ?, 'test-provisioner', ?, 'HUMAN')`);
  grant.run('pgr_alpha_rev', 'usr_alpha_rev', 'org_test_alpha', ISO);
  grant.run('pgr_beta_rev', 'usr_beta_rev', 'org_test_beta', ISO);
  raw.prepare(`INSERT INTO source_licences VALUES ('lic_test_ccby', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/', NULL, NULL,
     'ALLOWED', 'ALLOWED', 'ALLOWED', ?, 'test', 'HUMAN', NULL)`).run(ISO);
  raw.prepare(`INSERT INTO source_registry (source_id, source_title, source_kind, publisher_name, canonical_url, jurisdiction, access_method,
     update_cadence, licence_id, rights_summary, source_status, first_registered_at, registered_by, actor_kind)
     VALUES ('src_test_lga', 'TEST LGA BOUNDARIES', 'OFFICIAL_DATASET', 'TEST CUSTODIAN', 'https://example.invalid/lga', 'VIC', 'DOWNLOAD', 'ANNUAL',
     'lic_test_ccby', 'CC BY 4.0', 'ACTIVE', ?, 'test', 'HUMAN')`).run(ISO);
  const ver = raw.prepare(`INSERT INTO source_versions (version_id, source_id, version_label, retrieved_at, supersedes_version_id, registered_by, registered_at, actor_kind)
     VALUES (?, 'src_test_lga', ?, ?, ?, 'test', ?, 'HUMAN')`);
  ver.run('srv_test_2025', '2025', ISO, null, ISO);
  ver.run('srv_test_2026', '2026', ISO, 'srv_test_2025', ISO);
  raw.prepare(`INSERT INTO source_policies (policy_id, source_id, share_alike, storage_policy, publication_policy, legal_truth_disclaimer, reviewed_at, reviewed_by, actor_kind)
     VALUES ('pol_test_lga', 'src_test_lga', 'NO', 'STORE_FULL', 'PUBLISH_DERIVED', 'Administrative boundary, not legal title or land manager.', ?, 'test', 'HUMAN')`).run(ISO);
}

const PRIVATE_MARKERS = ['PRIVATE-NOTE-7731', '145.123456', 'WO-PRIVATE-55', 'SECURITY-CTX-99', 'usr_alpha_ops', 'usr_alpha_rev',
                         'usr_alpha_admin', '@test.invalid', 'sub_', 'idn_', 'reviewed_by', 'submitted_by', 'published_by'];
const draft = (siteId: string, summary = 'TEST: mulch replaced along path verge') => ({
  site_id: siteId, event_type: 'MULCH_REPLACEMENT', summary, occurred_from: '2026-09-01', date_precision: 'MONTH',
  evidence_class: 'DOCUMENT', known: ['work order issued'], unknown: ['mulch source', 'exact dates'],
  quantity_value: 12, quantity_unit: 'm3', work_order_ref: 'WO-PRIVATE-55',
  sources: [{ source_id: 'src_test_lga', role: 'PRIMARY', title: 'TEST work order', url: 'https://example.invalid/wo',
              content_sha256: 'a'.repeat(64), retrieved_at: ISO }],
  private: { notes: 'PRIVATE-NOTE-7731 gate code', track: [[145.123456, -37.81234]], security_context: 'SECURITY-CTX-99' },
  organisation_id: 'org_test_beta',                      // hostile: must be ignored
});

let alphaSite: string; let betaSite: string; let sub1: Json; let published1: Json; let recordKey: string; let published2: Json;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  signKey = pair.privateKey; otherKey = other.privateKey;
  jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'test-kid-1', alg: 'RS256', use: 'sig' } as JsonWebKey & { kid: string };
  const db = openD1(MIGRATIONS); raw = db.raw;
  env = { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, BUILD_REF: 'test-build' };
  seed();
});

describe('Access verification (deterministic signed test JWTs)', () => {
  it('accepts a valid identity and maps it to its organisation', async () => {
    const r = await call('GET', '/api/institution/me', await as('alpha_admin'));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ user_id: 'usr_alpha_admin', organisation_id: 'org_test_alpha', role: 'ORG_ADMIN', can_publish: false });
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it.each([
    ['missing token', null, 401, 'ACCESS_TOKEN_MISSING'],
    ['malformed token', 'abc.def', 401, 'ACCESS_TOKEN_MALFORMED'],
  ])('refuses %s', async (_l, jwt, status, code) => {
    const r = await call('GET', '/api/institution/me', jwt as string | null);
    expect([r.status, r.body.error]).toEqual([status, code]);
  });
  it('refuses an invalid signature', async () => {
    const r = await call('GET', '/api/institution/me', await token({ sub: 'sub-alpha_admin' }, { key: otherKey }));
    expect(r.body.error).toBe('ACCESS_TOKEN_SIGNATURE');
  });
  it('refuses wrong audience, wrong issuer, expired, not-yet-valid, unknown key, non-RS256, service token', async () => {
    const cases: [Promise<string>, string][] = [
      [token({ sub: 'sub-alpha_admin', aud: ['some-other-application-aud'] }), 'ACCESS_TOKEN_AUDIENCE'],
      [token({ sub: 'sub-alpha_admin', iss: 'https://evil.cloudflareaccess.com' }), 'ACCESS_TOKEN_ISSUER'],
      [token({ sub: 'sub-alpha_admin', exp: NOW_S - 120 }), 'ACCESS_TOKEN_EXPIRED'],
      [token({ sub: 'sub-alpha_admin', nbf: NOW_S + 600 }), 'ACCESS_TOKEN_NOT_YET_VALID'],
      [token({ sub: 'sub-alpha_admin' }, { kid: 'rotated-away' }), 'ACCESS_TOKEN_UNKNOWN_KEY'],
      [token({ sub: 'sub-alpha_admin' }, { alg: 'HS256' }), 'ACCESS_TOKEN_ALG'],
      [token({ sub: '', common_name: 'service-token.test' }), 'ACCESS_TOKEN_NOT_A_PERSON'],
    ];
    for (const [t, code] of cases) {
      const r = await call('GET', '/api/institution/me', await t);
      expect([r.status, r.body.error]).toEqual([401, code]);
    }
  });
  it('fails closed with EXTERNAL_CONFIGURATION_REQUIRED when Access or the DB binding is not configured', async () => {
    const t = await as('alpha_admin');
    for (const broken of [{ ...env, ACCESS_AUD: undefined }, { ...env, ACCESS_TEAM_DOMAIN: 'http://not-access.example' }, { ...env, PARTNERS_DB: undefined }]) {
      const res = await handleInstitution(new Request(ORIGIN + '/api/institution/me', { headers: { 'cf-access-jwt-assertion': t } }), broken, deps);
      expect([res.status, (await res.json() as Json).error]).toEqual([503, 'EXTERNAL_CONFIGURATION_REQUIRED']);
    }
  });
  it('refuses an unknown principal, a suspended membership and a revoked identity binding', async () => {
    expect((await call('GET', '/api/institution/me', await token({ sub: 'sub-nobody' }))).body.error).toBe('UNKNOWN_PRINCIPAL');
    expect((await call('GET', '/api/institution/me', await as('alpha_susp'))).body.error).toBe('MEMBERSHIP_NOT_ACTIVE');
    expect((await call('GET', '/api/institution/me', await as('alpha_gone'))).body.error).toBe('UNKNOWN_PRINCIPAL');
  });
  it('does not trust an email claim: a valid token for an unbound subject with a member email is refused', async () => {
    const r = await call('GET', '/api/institution/me', await token({ sub: 'sub-attacker', email: 'alpha_admin@test.invalid' }));
    expect(r.body.error).toBe('UNKNOWN_PRINCIPAL');
  });
  it('refuses cross-origin writes', async () => {
    const r = await call('POST', '/api/institution/sites', await as('alpha_admin'), { slug: 'x', name: 'x', site_kind: 'RESERVE' }, 'https://evil.example');
    expect(r.body.error).toBe('CROSS_ORIGIN_REFUSED');
  });
});

describe('Delivery gate: identity -> org -> site -> event -> review -> publisher -> public derivative -> export', () => {
  it('creates tenant-owned sites; a body organisation_id is ignored', async () => {
    const a = await call('POST', '/api/institution/sites', await as('alpha_admin'),
      { slug: 'test-alpha-reserve', name: 'TEST ALPHA RESERVE', site_kind: 'RESERVE', organisation_id: 'org_test_beta' });
    expect(a.status).toBe(201);
    expect(a.body.manager_organisation_id).toBe('org_test_alpha');
    alphaSite = a.body.site_id;
    const b = await call('POST', '/api/institution/sites', await as('beta_admin'), { slug: 'test-beta-park', name: 'TEST BETA PARK', site_kind: 'PARK' });
    betaSite = b.body.site_id;
    expect(b.body.manager_organisation_id).toBe('org_test_beta');
  });
  it('role denial: contributor cannot create sites, read-only cannot capture, reviewer cannot capture', async () => {
    expect((await call('POST', '/api/institution/sites', await as('alpha_ops'), { slug: 'y', name: 'y', site_kind: 'RESERVE' })).body.error).toBe('CAPABILITY_REQUIRED');
    expect((await call('POST', '/api/institution/submissions', await as('alpha_ro'), draft(alphaSite))).body.error).toBe('CAPABILITY_REQUIRED');
    expect((await call('POST', '/api/institution/submissions', await as('alpha_rev'), draft(alphaSite))).body.error).toBe('CAPABILITY_REQUIRED');
  });
  it('operator records an event; it enters review and is not public', async () => {
    const r = await call('POST', '/api/institution/submissions', await as('alpha_ops'), draft(alphaSite));
    expect(r.status).toBe(201);
    sub1 = r.body; recordKey = sub1.record_key;
    expect([sub1.stage, sub1.organisation_id, sub1.record_version]).toEqual(['SUBMITTED', 'org_test_alpha', 1]);
    expect((await pub('events')).body.count).toBe(0);
  });
  it('separation of duties: a capturer cannot review their own submission', async () => {
    const own = await call('POST', '/api/institution/submissions', await as('alpha_admin'), draft(alphaSite, 'TEST: admin capture'));
    const r = await call('POST', `/api/institution/submissions/${own.body.submission_id}/review`, await as('alpha_admin'), { decision: 'APPROVE' });
    expect([r.status, r.body.error]).toEqual([403, 'SEPARATION_OF_DUTIES']);
    expect((await call('POST', `/api/institution/submissions/${sub1.submission_id}/review`, await as('alpha_ops'), { decision: 'APPROVE' })).body.error).toBe('CAPABILITY_REQUIRED');
  });
  it('a different permitted actor reviews it', async () => {
    const r = await call('POST', `/api/institution/submissions/${sub1.submission_id}/review`, await as('alpha_rev'), { decision: 'APPROVE' });
    expect([r.status, r.body.stage, r.body.reviewed_by]).toEqual([201, 'REVIEW', 'usr_alpha_rev']);
  });
  it('publisher authority is checked independently of role', async () => {
    const r = await call('POST', `/api/institution/submissions/${sub1.submission_id}/publish`, await as('alpha_admin'));
    expect([r.status, r.body.error]).toEqual([403, 'PUBLISHER_GRANT_REQUIRED']);
  });
  it('the granted publisher releases it; the public derivative carries no private material', async () => {
    const r = await call('POST', `/api/institution/submissions/${sub1.submission_id}/publish`, await as('alpha_rev'));
    expect(r.status).toBe(201);
    published1 = r.body;
    const p = await pub('events');
    expect(p.status).toBe(200);
    expect(p.headers.get('access-control-allow-origin')).toBe('*');
    expect(p.body.count).toBe(1);
    expect(p.body.events[0]).toMatchObject({ event_id: published1.event_id, publisher: { organisation: 'TEST ORGANISATION ALPHA' },
                                             unknown: ['mulch source', 'exact dates'] });
    for (const marker of PRIVATE_MARKERS) {
      expect(p.text, `public payload leaks ${marker}`).not.toContain(marker);
      expect(JSON.stringify(published1.public), `publish response leaks ${marker}`).not.toContain(marker);
    }
  });
  it('published events are immutable in the database', () => {
    expect(() => raw.prepare("UPDATE events SET summary = 'tampered'").run()).toThrow(/immutable/);
    expect(() => raw.prepare('DELETE FROM events').run()).toThrow(/immutable/);
    expect(() => raw.prepare(`UPDATE partner_submissions SET title = 'tampered' WHERE submission_id = ?`).run(sub1.submission_id)).toThrow(/immutable/);
  });
  it('a correction supersedes the earlier event; public shows only the current one', async () => {
    const v2 = await call('POST', `/api/institution/records/${recordKey}/versions`, await as('alpha_ops'), draft(alphaSite, 'TEST: corrected quantity'));
    expect([v2.body.record_version, v2.body.supersedes_version]).toEqual([2, 1]);
    await call('POST', `/api/institution/submissions/${v2.body.submission_id}/review`, await as('alpha_rev'), { decision: 'APPROVE' });
    const r = await call('POST', `/api/institution/submissions/${v2.body.submission_id}/publish`, await as('alpha_rev'));
    published2 = r.body;
    const p = await pub('events');
    expect(p.body.events.map((e: Json) => e.event_id)).toEqual([published2.event_id]);
    expect(p.body.events[0].supersedes_event_id).toBe(published1.event_id);
  });
  it('unpublished records never appear in the public API', async () => {
    await call('POST', '/api/institution/submissions', await as('alpha_ops'), draft(alphaSite, 'TEST: UNPUBLISHED-DRAFT-42'));
    expect((await pub('events')).text).not.toContain('UNPUBLISHED-DRAFT-42');
  });
  it('the diligence export reconstructs the full chain and its hashes verify', async () => {
    const r = await call('GET', `/api/institution/export/${recordKey}`, await as('alpha_rev'));
    expect(r.status).toBe(200);
    const x = r.body;
    expect(x.manifest.schema).toBe('substriva.diligence-export/1');
    expect(x.manifest.build).toBe('test-build');
    expect(x.organisation.organisation_id).toBe('org_test_alpha');
    expect(x.requested_by).toMatchObject({ user_id: 'usr_alpha_rev', can_publish: true, identity_id: 'idn_alpha_rev' });
    expect(x.submissions.map((s: Json) => [s.record_version, s.stage])).toEqual([[1, 'PUBLISHED'], [2, 'PUBLISHED']]);
    expect(x.events.map((e: Json) => e.event_id)).toEqual([published1.event_id, published2.event_id]);
    expect(x.site.revisions.map((v: Json) => v.change_kind)).toEqual(['PUBLISHED', 'SUPERSEDED']);
    expect(x.site.revisions[1].previous_hash).toBe(x.site.revisions[0].new_hash);
    expect(x.source_registry[0].versions.map((v: Json) => v.version_label)).toEqual(['2025', '2026']);
    expect(x.actors.map((a: Json) => a.user_id)).toEqual(expect.arrayContaining(['usr_alpha_ops', 'usr_alpha_rev']));
    expect(x.actors.every((a: Json) => a.auth_method === 'MANAGED_ACCESS' && a.identities.length === 1)).toBe(true);
    expect(x.publisher_grants.map((g: Json) => g.grant_id)).toContain('pgr_alpha_rev');
    expect(x.audit.map((a: Json) => a.action)).toEqual(expect.arrayContaining(
      ['SUBMISSION_CREATED', 'SUBMISSION_APPROVED', 'EVENT_PUBLISHED', 'SUBMISSION_CORRECTED']));
    expect(x.public_derivative).toHaveLength(2);
    for (const [name, digest] of Object.entries(x.manifest.section_sha256)) {
      expect(await sha256Hex(canonical(x[name])), `section ${name}`).toBe(digest);
    }
    const { manifest_sha256, ...manifest } = x.manifest;
    expect(await sha256Hex(canonical(manifest))).toBe(manifest_sha256);
  });
  it('publisher revocation removes publication authority', async () => {
    const s = await call('POST', '/api/institution/submissions', await as('alpha_ops'), draft(alphaSite, 'TEST: after revocation'));
    await call('POST', `/api/institution/submissions/${s.body.submission_id}/review`, await as('alpha_rev'), { decision: 'APPROVE' });
    raw.prepare(`INSERT INTO partner_publisher_revocations VALUES ('pgr_alpha_rev', 'test-provisioner', ?, 'TEST: rotation', 'HUMAN')`).run(ISO);
    const r = await call('POST', `/api/institution/submissions/${s.body.submission_id}/publish`, await as('alpha_rev'));
    expect([r.status, r.body.error]).toEqual([403, 'PUBLISHER_GRANT_REQUIRED']);
  });
});

describe('Tenant isolation: Tenant B cannot reach Tenant A (horizontal privilege escalation)', () => {
  it('cannot list Tenant A sites or submissions', async () => {
    const sites = await call('GET', '/api/institution/sites', await as('beta_admin'));
    expect(sites.body.map((s: Json) => s.site_id)).toEqual([betaSite]);
    const subs = await call('GET', '/api/institution/submissions', await as('beta_admin'));
    expect(subs.body).toEqual([]);
  });
  it('cannot fetch Tenant A records by guessed id (404, not 403)', async () => {
    for (const path of [`/api/institution/sites/${alphaSite}`, `/api/institution/submissions/${sub1.submission_id}`, `/api/institution/export/${recordKey}`]) {
      const r = await call('GET', path, await as(path.includes('export') ? 'beta_rev' : 'beta_admin'));
      expect([path, r.status, r.body.error]).toEqual([path, 404, 'NOT_FOUND']);
    }
  });
  it('cannot create records against a Tenant A site, even naming Tenant A in the body', async () => {
    const r = await call('POST', '/api/institution/submissions', await as('beta_ops'), { ...draft(alphaSite), organisation_id: 'org_test_alpha' });
    expect([r.status, r.body.error]).toEqual([404, 'NOT_FOUND']);
  });
  it('cannot correct, review or publish Tenant A records', async () => {
    expect((await call('POST', `/api/institution/records/${recordKey}/versions`, await as('beta_ops'), draft(betaSite))).status).toBe(404);
    expect((await call('POST', `/api/institution/submissions/${sub1.submission_id}/review`, await as('beta_rev'), { decision: 'APPROVE' })).status).toBe(404);
    expect((await call('POST', `/api/institution/submissions/${sub1.submission_id}/publish`, await as('beta_rev'))).status).toBe(404);
  });
  it('cannot read Tenant A audit history', async () => {
    const all = await call('GET', '/api/institution/audit', await as('beta_admin'));
    expect(all.body.every((a: Json) => a.organisation_id === 'org_test_beta')).toBe(true);
    const targeted = await call('GET', `/api/institution/audit?record_id=${sub1.submission_id}`, await as('beta_admin'));
    expect(targeted.body).toEqual([]);
  });
  it('the database refuses a Tenant B publisher publishing onto a Tenant A site even if the app were bypassed', () => {
    expect(() => raw.prepare(`INSERT INTO events (event_id, site_id, event_type, summary, date_precision, evidence_class, provenance_class,
       known_json, unknown_json, published_at, published_by, publisher_kind, publisher_organisation_id, actor_kind)
       VALUES ('evt_attack', ?, 'OTHER', 'x', 'UNKNOWN', 'DOCUMENT', 'LAND_MANAGER_SUPPLIED', '[]', '["x"]', ?, 'usr_beta_rev',
       'ORGANISATION_PUBLISHER', 'org_test_beta', 'HUMAN')`).run(alphaSite, ISO)).toThrow(/PUBLISHER/);
  });
});

describe('Public machine-readable registry', () => {
  it('/api/sources exposes provenance, licence, current version, policy and explicit unknowns', async () => {
    const r = await pub('sources');
    expect(r.body.schema).toBe('substriva.sources/1');
    expect(r.body.note).toMatch(/never infers who manages land from an LGA/);
    const s = r.body.sources[0];
    expect(s).toMatchObject({ source_id: 'src_test_lga', custodian: 'TEST CUSTODIAN', jurisdiction: 'VIC',
      licence: { name: 'CC BY 4.0' }, current_version: { label: '2026', supersedes_version_id: 'srv_test_2025' },
      policy: { storage: 'STORE_FULL', publication: 'PUBLISH_DERIVED' }, last_checked: null });
    expect(s.unknowns).toContain('health');
  });
  it('/api/coverage reports ledger state and the unknown statement without implying LGA = manager', async () => {
    const r = await pub('coverage');
    expect(r.body.schema).toBe('substriva.coverage/1');
    expect(r.body.ledger).toMatchObject({ published_events: 1, sites_with_published_events: 1, publishing_organisations: 1 });
    expect(r.body.unknown_statement).toMatch(/UNKNOWN is not safe/);
    expect(r.body.jurisdictions[0]).toMatchObject({ jurisdiction: 'VIC', sources_registered: 1, sources_never_checked: 1 });
    // Gate repair 20 Oct 2026: per-layer rows come from the registry; an unmapped source is listed, not folded in.
    expect(r.body.layers).toEqual([]);
    expect(r.body.unmapped_sources).toEqual(['src_test_lga']);
  });
  it('public endpoints are read-only and degrade without the registry binding', async () => {
    const post = await handlePublic('sources', new Request(ORIGIN + '/api/sources', { method: 'POST' }), env, deps);
    expect(post.status).toBe(405);
    const off = await handlePublic('coverage', new Request(ORIGIN + '/api/coverage'), { ...env, PARTNERS_DB: undefined }, deps);
    expect(off.status).toBe(503);
  });
});
