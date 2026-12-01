/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Independent adversarial probe (2 Dec 2026, public-benefit release gate).
 *
 * Exercises the REAL institutional router and public handler over the real migrations, with attacks the
 * existing suite does not cover: unsigned and algorithm-confusion tokens, spoofed identity/organisation
 * headers and query parameters, cross-tenant id guessing on every id-bearing route, path tricks, and
 * public-API query manipulation. The demonstration's visibility toggle is NOT relied on anywhere here.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { openD1 } from './helpers/d1_sqlite';
import { handleInstitution, handlePublic, type InstitutionEnv } from '../src/institution/router';

const MIGRATIONS = ['0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
  '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity', '0009_source_versions_policies']
  .map((m) => `migrations/${m}.sql`);
const TEAM = 'https://probe-test.cloudflareaccess.com';
const AUD = 'aud-probe-0123456789abcdef0123';
const ORIGIN = 'https://substriva.test';
const NOW_MS = Date.parse('2026-12-02T00:00:00.000Z');
const NOW_S = Math.floor(NOW_MS / 1000);
const ISO = new Date(NOW_MS).toISOString();
type Json = ReturnType<typeof JSON.parse>;
const b64u = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');

let signKey: CryptoKey; let jwk: JsonWebKey & { kid: string }; let publicJwkText = '';
let env: InstitutionEnv; let raw: ReturnType<typeof openD1>['raw'];
const deps = { now: () => NOW_MS, fetchJwks: async () => ({ keys: [jwk] }) };

async function rs256(claims: Record<string, unknown>) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'probe-kid', typ: 'JWT' }));
  const p = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: NOW_S - 5, exp: NOW_S + 600, ...claims }));
  const s = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(new Uint8Array(s))}`;
}
const as = (u: string) => rs256({ sub: `sub-${u}`, email: `${u}@test.invalid` });

async function call(method: string, path: string, jwt: string | null, body?: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN, ...extra };
  if (jwt) headers['cf-access-jwt-assertion'] = jwt;
  const res = await handleInstitution(new Request(ORIGIN + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, deps);
  const text = await res.text();
  return { status: res.status, text, body: (() => { try { return JSON.parse(text) as Json; } catch { return null; } })() };
}
async function pubEvents(q = '') {
  const res = await handlePublic('events', new Request(`${ORIGIN}/api/public/events${q}`), env, deps);
  return { status: res.status, text: await res.text() };
}

function seed() {
  const org = raw.prepare(`INSERT INTO partner_organisations (organisation_id, organisation_name, organisation_type, organisation_slug, node_id,
     verification_status, verified_by, verified_at, verification_method, official_contact_source, created_at)
     VALUES (?, ?, 'COUNCIL', ?, ?, 'IDENTITY_VERIFIED', 'probe', ?, 'TEST', 'TEST', ?)`);
  org.run('org_probe_alpha', 'PROBE ALPHA', 'probe-alpha', 'node_probe_alpha', ISO, ISO);
  org.run('org_probe_beta', 'PROBE BETA', 'probe-beta', 'node_probe_beta', ISO, ISO);
  const user = raw.prepare(`INSERT INTO partner_users (user_id, organisation_id, email, role, status, created_at, auth_method)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?, 'MANAGED_ACCESS')`);
  const bind = raw.prepare(`INSERT INTO partner_identities (identity_id, user_id, provider, issuer, subject, verified_email, bound_by, bound_at)
     VALUES (?, ?, 'CLOUDFLARE_ACCESS', ?, ?, ?, 'probe', ?)`);
  for (const [u, o, role] of [['a_admin', 'org_probe_alpha', 'ORG_ADMIN'], ['a_ops', 'org_probe_alpha', 'CONTRIBUTOR'],
    ['a_rev', 'org_probe_alpha', 'REVIEWER'], ['b_admin', 'org_probe_beta', 'ORG_ADMIN'], ['b_ops', 'org_probe_beta', 'CONTRIBUTOR'],
    ['b_rev', 'org_probe_beta', 'REVIEWER']] as const) {
    user.run(`usr_${u}`, o, `${u}@test.invalid`, role, ISO);
    bind.run(`idn_${u}`, `usr_${u}`, TEAM, `sub-${u}`, `${u}@test.invalid`, ISO);
  }
  const grant = raw.prepare(`INSERT INTO partner_publisher_grants (grant_id, user_id, organisation_id, granted_by, granted_at, actor_kind)
     VALUES (?, ?, ?, 'probe', ?, 'HUMAN')`);
  grant.run('pgr_a_rev', 'usr_a_rev', 'org_probe_alpha', ISO);
  grant.run('pgr_b_rev', 'usr_b_rev', 'org_probe_beta', ISO);
  raw.prepare(`INSERT INTO source_licences VALUES ('lic_probe', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/', NULL, NULL,
     'ALLOWED', 'ALLOWED', 'ALLOWED', ?, 'probe', 'HUMAN', NULL)`).run(ISO);
  raw.prepare(`INSERT INTO source_registry (source_id, source_title, source_kind, publisher_name, canonical_url, jurisdiction, access_method,
     update_cadence, licence_id, rights_summary, source_status, first_registered_at, registered_by, actor_kind)
     VALUES ('src_probe', 'PROBE SOURCE', 'OFFICIAL_DATASET', 'PROBE', 'https://example.invalid/s', 'VIC', 'DOWNLOAD', 'ANNUAL',
     'lic_probe', 'CC BY 4.0', 'ACTIVE', ?, 'probe', 'HUMAN')`).run(ISO);
}
const draft = (siteId: string, summary: string) => ({
  site_id: siteId, event_type: 'MULCH_REPLACEMENT', summary, occurred_from: '2026-11-01', date_precision: 'MONTH',
  evidence_class: 'DOCUMENT', known: ['works order issued'], unknown: ['mulch source'], work_order_ref: 'WO-ALPHA-SECRET-9',
  sources: [{ source_id: 'src_probe', role: 'PRIMARY', title: 'probe works order', url: 'https://example.invalid/wo', content_sha256: 'b'.repeat(64), retrieved_at: ISO }],
  private: { notes: 'ALPHA-PRIVATE-NOTE-31', track: [[145.987654, -37.765432]], security_context: 'ALPHA-SEC-CTX' },
});
const ALPHA_SECRETS = ['ALPHA-PRIVATE-NOTE-31', 'WO-ALPHA-SECRET-9', 'ALPHA-SEC-CTX', '145.987654', 'ALPHA-DRAFT-UNPUBLISHED', 'usr_a_', '@test.invalid'];

let alphaSite = ''; let alphaDraft: Json; let alphaPublishedSub: Json; let alphaRecordKey = ''; let alphaEventId = '';

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  signKey = pair.privateKey;
  const pubJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  jwk = { ...pubJwk, kid: 'probe-kid', alg: 'RS256', use: 'sig' } as JsonWebKey & { kid: string };
  publicJwkText = JSON.stringify(pubJwk);
  const db = openD1(MIGRATIONS); raw = db.raw;
  env = { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, BUILD_REF: 'probe' };
  seed();
  // Alpha: one site, one PUBLISHED record (submit -> review -> publish) and one UNPUBLISHED draft.
  alphaSite = (await call('POST', '/api/institution/sites', await as('a_admin'), { slug: 'probe-alpha-reserve', name: 'PROBE ALPHA RESERVE', site_kind: 'RESERVE' })).body.site_id;
  alphaPublishedSub = (await call('POST', '/api/institution/submissions', await as('a_ops'), draft(alphaSite, 'ALPHA published record'))).body;
  alphaRecordKey = alphaPublishedSub.record_key;
  await call('POST', `/api/institution/submissions/${alphaPublishedSub.submission_id}/review`, await as('a_rev'), { decision: 'APPROVE' });
  alphaEventId = (await call('POST', `/api/institution/submissions/${alphaPublishedSub.submission_id}/publish`, await as('a_rev'))).body.event_id;
  alphaDraft = (await call('POST', '/api/institution/submissions', await as('a_ops'), draft(alphaSite, 'ALPHA-DRAFT-UNPUBLISHED'))).body;
});

describe('Probe 1: authentication cannot be forged', () => {
  it('setup produced a published Alpha event and an unpublished Alpha draft', () => {
    expect(alphaEventId).toMatch(/\S/);
    expect(alphaDraft.stage).toBe('SUBMITTED');
  });
  it('no token, and spoofed identity headers without a token, are refused', async () => {
    expect((await call('GET', '/api/institution/me', null)).status).toBe(401);
    const spoof = await call('GET', '/api/institution/sites', null, undefined, {
      'cf-access-authenticated-user-email': 'a_admin@test.invalid', 'x-organisation-id': 'org_probe_alpha', 'x-user-id': 'usr_a_admin' });
    expect(spoof.status).toBe(401);
    expect(spoof.text).not.toContain('PROBE ALPHA RESERVE');
  });
  it('an unsigned alg=none token is refused', async () => {
    const h = b64u(JSON.stringify({ alg: 'none', typ: 'JWT' }));
    const p = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: NOW_S, exp: NOW_S + 600, sub: 'sub-a_admin', email: 'a_admin@test.invalid' }));
    expect((await call('GET', '/api/institution/sites', `${h}.${p}.`)).status).toBe(401);
  });
  it('an HS256 token keyed with the public key (algorithm confusion) is refused', async () => {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(publicJwkText), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const h = b64u(JSON.stringify({ alg: 'HS256', kid: 'probe-kid', typ: 'JWT' }));
    const p = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: NOW_S, exp: NOW_S + 600, sub: 'sub-a_admin', email: 'a_admin@test.invalid' }));
    const s = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${h}.${p}`));
    expect((await call('GET', '/api/institution/sites', `${h}.${p}.${b64u(new Uint8Array(s))}`)).status).toBe(401);
  });
  it('a correctly signed token whose payload was edited afterwards is refused', async () => {
    const [h, , s] = (await as('b_admin')).split('.');
    const p = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], iat: NOW_S, exp: NOW_S + 600, sub: 'sub-a_admin', email: 'a_admin@test.invalid' }));
    expect((await call('GET', '/api/institution/sites', `${h}.${p}.${s}`)).status).toBe(401);
  });
});

describe('Probe 2: tenant isolation is enforced on the server', () => {
  it('Beta cannot widen scope with headers, query parameters or body fields', async () => {
    const beta = await as('b_admin');
    const viaHeader = await call('GET', '/api/institution/sites', beta, undefined, { 'x-organisation-id': 'org_probe_alpha' });
    const viaQuery = await call('GET', '/api/institution/sites?organisation_id=org_probe_alpha&org=org_probe_alpha', beta);
    const subs = await call('GET', '/api/institution/submissions?organisation_id=org_probe_alpha', beta);
    for (const r of [viaHeader, viaQuery, subs]) {
      expect(r.status).toBe(200);
      expect(r.text).not.toContain('PROBE ALPHA RESERVE');
      for (const secret of ALPHA_SECRETS) expect(r.text, secret).not.toContain(secret);
    }
  });
  it('Beta guessing Alpha ids on every id-bearing route gets nothing back', async () => {
    const beta = await as('b_admin');
    const probes: [string, string, unknown?][] = [
      ['GET', `/api/institution/sites/${alphaSite}`], ['GET', `/api/institution/sites/${alphaSite}/evidence`],
      ['GET', `/api/institution/submissions/${alphaDraft.submission_id}`], ['GET', `/api/institution/submissions/${alphaPublishedSub.submission_id}`],
      ['GET', `/api/institution/export/${alphaRecordKey}`], ['GET', `/api/institution/audit?record_id=${alphaRecordKey}`],
      ['POST', `/api/institution/submissions/${alphaDraft.submission_id}/review`, { decision: 'APPROVE' }],
      ['POST', `/api/institution/submissions/${alphaDraft.submission_id}/publish`],
      ['POST', `/api/institution/records/${alphaRecordKey}/versions`, draft(alphaSite, 'BETA HOSTILE VERSION')],
      ['POST', '/api/institution/submissions', draft(alphaSite, 'BETA HOSTILE ON ALPHA SITE')],
    ];
    for (const [m, path, body] of probes) {
      const r = await call(m, path, beta, body);
      if (path.startsWith('/api/institution/audit')) {
        // Audit reads are filtered to the caller's organisation: Beta gets an empty list, not Alpha's history.
        expect([r.status, Array.isArray(r.body) ? r.body.length : JSON.stringify(r.body)], path).toEqual([200, 0]);
      } else {
        expect(r.status, `${m} ${path}`).toBeGreaterThanOrEqual(400);
      }
      for (const secret of ALPHA_SECRETS) expect(r.text, `${m} ${path} leaks ${secret}`).not.toContain(secret);
    }
    // and nothing Beta tried was written against Alpha
    const alphaSubs = await call('GET', '/api/institution/submissions', await as('a_admin'));
    expect(alphaSubs.text).not.toContain('BETA HOSTILE');
    expect(alphaDraft.stage).toBe('SUBMITTED');
  });
  it('path tricks do not reach another route or tenant', async () => {
    const beta = await as('b_admin');
    for (const path of [`/api/institution/sites/..%2Fsubmissions`, `/api/institution/sites/%2e%2e/submissions/${alphaDraft.submission_id}`,
      `/api/institution//submissions/${alphaDraft.submission_id}`, `/api/institution/submissions/${alphaDraft.submission_id}%00`]) {
      const r = await call('GET', path, beta);
      for (const secret of ALPHA_SECRETS) expect(r.text, `${path} leaks ${secret}`).not.toContain(secret);
    }
  });
});

describe('Probe 3: public / private boundary cannot be bypassed through the public API', () => {
  it('the public feed lists only the published Alpha event, and no private material', async () => {
    const p = await pubEvents();
    expect(p.status).toBe(200);
    expect(p.text).toContain(alphaEventId);
    for (const secret of ALPHA_SECRETS) expect(p.text, secret).not.toContain(secret);
  });
  it('query-string manipulation cannot surface drafts, submissions or private fields', async () => {
    for (const q of [`?event_id=${alphaDraft.submission_id}`, `?id=${alphaDraft.submission_id}`, `?submission_id=${alphaDraft.submission_id}`,
      '?include_unpublished=1', '?include_superseded=1&stage=SUBMITTED', `?record_key=${alphaRecordKey}&private=1`, '?fields=private,work_order_ref,submitted_by',
      "?site_id=' OR 1=1 --", '?limit=100000']) {
      const p = await pubEvents(q);
      for (const secret of ALPHA_SECRETS) expect(p.text, `${q} leaks ${secret}`).not.toContain(secret);
    }
  });
  it('the public payload carries no geometry or coordinates at all', async () => {
    const p = await pubEvents();
    expect(p.text).not.toMatch(/"(geometry|geojson|coordinates|track|lat|lng|lon)"/i);
  });
  it('write methods on the public endpoint change nothing', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = await handlePublic('events', new Request(`${ORIGIN}/api/public/events`, { method, body: method === 'DELETE' ? undefined : '{"summary":"x"}' }), env, deps);
      expect(res.status, method).toBeGreaterThanOrEqual(400);
    }
    expect((await pubEvents()).text).not.toContain('"summary":"x"');
  });
});
